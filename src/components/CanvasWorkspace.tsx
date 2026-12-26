import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AnchorPoint,
  AppPreferences,
  BrushSettings,
  CropPendingState,
  DocumentState,
  Layer,
  PixelBuffer,
  ShapeKind,
  TextData,
  ToolId,
} from '../engine/types';
import {
  buildPhotoshopContextLayerList,
  clonePixelBuffer,
  defaultTransform,
  drawTextOnContext,
  getLayerBounds,
  hitTestAllLayersAtPoint,
  hitTestLayerAtPoint,
  LayerDragCanvases,
  mapCanvasPointToLayerLocal,
  markPixelBufferDirty,
  prepareLayerDragCanvases,
  prepareMultiLayerDragCanvases,
  renderDocumentRegionToCanvas,
  renderDocumentToCanvas,
  renderLayerThumbnail,
  solveLayerPositionForVisualCenter,
} from '../engine/compositor';
import {
  computeRotatedBoundingRect,
  expandRect,
  PixelRect,
  shouldUsePartialBlit,
  tileTelemetry,
  unionRects,
} from '../engine/tileRenderer';
import {
  strokeBrushLine,
  stampBrushDab,
  floodFillBuffer,
  drawGradientBuffer,
  smoothPointerPoint,
} from '../engine/brushEngine';
import { fitFreeformPenPath } from '../engine/cropAndVector';
import { fromPixels } from '../engine/units';
import {
  createEllipseSelection,
  createPolygonSelection,
  createRectSelection,
  featherSelection,
  isRectangularSelection,
  magicWandSelect,
  objectSelectInBox,
  snapToNearestEdge,
} from '../engine/selection';
import {
  applyBackgroundEraser,
  applyCloneStamp,
  applyContentAwareFillSelection,
  applyHealBrush,
  applyLocalToolBrush,
  applyRedEyeRemoval,
  applySpotHeal,
  createSmudgeCarry,
  SmudgeCarryState,
  strokeBackgroundEraserLine,
  strokeCloneStampLine,
  strokeHealBrushLine,
  strokeLocalToolLine,
  strokeRedEyeLine,
  strokeSpotHealLine,
} from '../engine/retouching';
import { hexToRgb, rgbToHex } from '../engine/color';
import { ensureFontLoaded } from '../engine/textWarp';
import { getCustomShapeById } from '../engine/customShapes';
import { getShapeBaseLabel, nextNumberedLayerName } from '../engine/layerNaming';
import {
  computeAdaptivePreviewScale,
  displaySyncMonitor,
  getProfileBudget,
  perfMetrics,
  resolveEffectiveProfile,
  resolveEffectiveRamTier,
} from '../engine/performanceEngine';
import {
  computePyramidLevel,
  computeVisibleWorldRect,
  getVisibleTilesForViewport,
  MAX_ZOOM,
  MIN_ZOOM,
  pyramidTileCache,
  selectOptimalTileSize,
} from '../engine/largeFormatEngine';
import { BackgroundTaskHandle, backgroundTaskManager } from '../engine/taskManager';
import { ToolOptionsState } from './ToolOptionsBar';

const ContextLayerThumbnail: React.FC<{ layer: Layer; docWidth: number; docHeight: number }> = ({
  layer,
  docWidth,
  docHeight,
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) {
      renderLayerThumbnail(layer, docWidth, docHeight, ref.current);
    }
  }, [layer, docWidth, docHeight]);

  if (layer.type === 'text' || layer.type === 'adjustment' || layer.type === 'group') {
    const badge = layer.type === 'text' ? 'T' : layer.type === 'adjustment' ? '◐' : '▤';
    return (
      <span className="w-6 h-[18px] rounded-[2px] bg-[#16181c] border border-[#4a4f5a] inline-flex items-center justify-center text-[10px] font-mono text-[#e5e7eb] shrink-0">
        {badge}
      </span>
    );
  }
  return (
    <canvas
      ref={ref}
      width={26}
      height={18}
      data-context-layer-thumb={layer.id}
      className="w-[26px] h-[18px] rounded-[2px] bg-checkerboard border border-[#4a4f5a] shrink-0"
    />
  );
};

function buildSvgPathD(points: AnchorPoint[], closed: boolean): string {
  if (points.length === 0) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    d += ` C ${prev.outX} ${prev.outY}, ${curr.inX} ${curr.inY}, ${curr.x} ${curr.y}`;
  }
  if (closed && points.length > 2) {
    const last = points[points.length - 1];
    const first = points[0];
    d += ` C ${last.outX} ${last.outY}, ${first.inX} ${first.inY}, ${first.x} ${first.y} Z`;
  }
  return d;
}

function distPointToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function evalCubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function distPointToCubic(px: number, py: number, a: AnchorPoint, b: AnchorPoint, steps = 16): number {
  let minD = Infinity;
  let lx = a.x;
  let ly = a.y;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = evalCubic(a.x, a.outX, b.inX, b.x, t);
    const y = evalCubic(a.y, a.outY, b.inY, b.y, t);
    const d = distPointToSegment(px, py, lx, ly, x, y);
    if (d < minD) minD = d;
    lx = x;
    ly = y;
  }
  return minD;
}

function hitTestPathInteriorOrStroke(
  px: number,
  py: number,
  points: AnchorPoint[],
  closed: boolean,
  threshold: number
): boolean {
  if (points.length === 0) return false;
  if (points.length === 1) return Math.hypot(px - points[0].x, py - points[0].y) <= threshold;
  const segCount = closed && points.length > 2 ? points.length : points.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (distPointToCubic(px, py, a, b) <= threshold) return true;
  }
  if (closed && points.length >= 3) {
    // Ray-cast flattened polygon approximation
    const poly: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      for (let s = 0; s < 10; s++) {
        const t = s / 10;
        poly.push({
          x: evalCubic(a.x, a.outX, b.inX, b.x, t),
          y: evalCubic(a.y, a.outY, b.inY, b.y, t),
        });
      }
    }
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

function snapAnglePoint(x0: number, y0: number, x1: number, y1: number): { x: number; y: number } {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1) return { x: x1, y: y1 };
  const angle = Math.atan2(dy, dx);
  const step = Math.PI / 4; // 45-degree increments
  const snapped = Math.round(angle / step) * step;
  return { x: x0 + Math.cos(snapped) * len, y: y0 + Math.sin(snapped) * len };
}

export interface CanvasNudgeHandle {
  nudge: (dx: number, dy: number) => boolean;
  flush: () => void;
}

interface CanvasWorkspaceProps {
  doc: DocumentState;
  activeTool: ToolId;
  brush: BrushSettings;
  toolOptions: ToolOptionsState;
  foregroundColor: string;
  backgroundColor: string;
  preferences: AppPreferences;
  freeTransformActive: boolean;
  beforeAfter: boolean;
  splitView: boolean;
  onUpdateDocument: (updater: (d: DocumentState) => DocumentState, historyLabel?: string) => void;
  onCommitPixelEdit: (layerId: string, newBuffer: PixelBuffer, isMask: boolean, historyLabel: string) => void;
  onEnsureEditableLayer?: (kind: 'paint' | 'edit') => { layerId: string; buffer: PixelBuffer; isMask: boolean; offsetX: number; offsetY: number } | null;
  onSampleColor: (hex: string) => void;
  onCursorMove: (x: number, y: number, sampled?: { r: number; g: number; b: number; a: number }) => void;
  onCompositeReady?: (canvas: HTMLCanvasElement) => void;
  onSetCropPending: (rect: CropPendingState | null) => void;
  cropPending: CropPendingState | null;
  onApplyCrop?: () => void;
  onUpdateToolOptions?: (patch: Partial<ToolOptionsState>) => void;
  onDropFiles: (files: FileList) => void;
  onContextAction: (action: string) => void;
  defaultTextStyle: TextData;
  textCommitSignal?: { action: 'commit' | 'cancel'; seq: number };
  onEditingTextChange?: (editing: boolean) => void;
  infoPanelOpen?: boolean;
  nudgeRef?: React.MutableRefObject<CanvasNudgeHandle | null>;
}

type TransformHandle =
  | 'move'
  | 'rotate'
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w';

type CropHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'q0' | 'q1' | 'q2' | 'q3';

function makeSvgCursor(svgBody: string, hotspotX: number, hotspotY: number, fallback = 'crosshair'): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${svgBody}</svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}") ${hotspotX} ${hotspotY}, ${fallback}`;
}

const PS_CURSORS = {
  preciseCrosshair: makeSvgCursor(
    '<path d="M12 2v7M12 15v7M2 12h7M15 12h7" stroke="#000" stroke-width="3" stroke-linecap="square"/><path d="M12 2v7M12 15v7M2 12h7M15 12h7" stroke="#fff" stroke-width="1.4" stroke-linecap="square"/><circle cx="12" cy="12" r="1.2" fill="#fff" stroke="#000" stroke-width="0.6"/>',
    12,
    12,
    'crosshair'
  ),
  crop: makeSvgCursor(
    '<path d="M6 2v14h14M2 6h14v14" fill="none" stroke="#000" stroke-width="3.2" stroke-linecap="square"/><path d="M6 2v14h14M2 6h14v14" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="square"/>',
    6,
    6,
    'crosshair'
  ),
  eyedropper: makeSvgCursor(
    '<path d="M3 21l4.5-1.5L18 9l-3-3L4.5 16.5 3 21zM14 5l5 5 2-2-5-5-2 2z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/>',
    3,
    21,
    'crosshair'
  ),
  bucket: makeSvgCursor(
    '<path d="M4 13l7-7 6 6-7 7-6-6zM15 15c2 2 3 4 1.5 5.5S13 20 13 18c0-1 .8-2 2-3z" fill="#fff" stroke="#000" stroke-width="1.3" stroke-linejoin="round"/>',
    15,
    19,
    'crosshair'
  ),
  wand: makeSvgCursor(
    '<path d="M4 20L15 9M15 4v2M15 12v2M10 9h2M18 9h2M11.5 5.5l1.4 1.4M17.1 11.1l1.4 1.4M18.5 5.5l-1.4 1.4" stroke="#000" stroke-width="3" stroke-linecap="round"/><path d="M4 20L15 9M15 4v2M15 12v2M10 9h2M18 9h2M11.5 5.5l1.4 1.4M17.1 11.1l1.4 1.4M18.5 5.5l-1.4 1.4" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/>',
    15,
    9,
    'crosshair'
  ),
  pen: makeSvgCursor(
    '<path d="M4 20l3-10L16 3l5 5-7 9-10 3z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/><circle cx="11" cy="13" r="1.4" fill="#000"/>',
    4,
    20,
    'crosshair'
  ),
};

const CanvasWorkspaceInner: React.FC<CanvasWorkspaceProps> = ({
  doc,
  activeTool,
  brush,
  toolOptions,
  foregroundColor,
  backgroundColor,
  preferences,
  freeTransformActive,
  beforeAfter,
  splitView,
  onUpdateDocument,
  onCommitPixelEdit,
  onEnsureEditableLayer,
  onSampleColor,
  onCursorMove,
  onCompositeReady,
  onSetCropPending,
  cropPending,
  onApplyCrop,
  onUpdateToolOptions,
  onDropFiles,
  onContextAction,
  defaultTextStyle,
  textCommitSignal,
  onEditingTextChange,
  infoPanelOpen = false,
  nudgeRef,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement>(null);
  const splitCanvasRef = useRef<HTMLCanvasElement>(null);
  const selectionCanvasRef = useRef<HTMLCanvasElement>(null);
  const tileOverlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const tileRenderRafRef = useRef<number | null>(null);
  const tileLayerVersionRef = useRef<number>(1);
  const brushCursorGroupRef = useRef<SVGGElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const isDraggingRef = useRef(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [altPressed, setAltPressed] = useState(false);
  const [pointerInsideCanvas, setPointerInsideCanvas] = useState(false);
  const [wipePct, setWipePct] = useState(50);
  const [polyPoints, setPolyPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [hoverPt, setHoverPt] = useState<{ x: number; y: number } | null>(null);
  const [cloneOrigin, setCloneOrigin] = useState<{ x: number; y: number } | null>(null);
  const [selectedSliceId, setSelectedSliceId] = useState<string | null>(null);
  const [selectedAnchor, setSelectedAnchor] = useState<{ pathId: string; idx: number } | null>(null);

  // Zero-React-re-render DOM overlay refs for draw-rect / shape / marquee / gradient dragging
  const dragPreviewRectRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const linePreviewRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const gradientLineRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const dragOverlayGroupRef = useRef<SVGGElement>(null);
  const dragLineGroupRef = useRef<SVGGElement>(null);
  const dragLineBackRef = useRef<SVGLineElement>(null);
  const dragLineFrontRef = useRef<SVGLineElement>(null);
  const dragEllipseGroupRef = useRef<SVGGElement>(null);
  const dragEllipseBackRef = useRef<SVGEllipseElement>(null);
  const dragEllipseDashRef = useRef<SVGEllipseElement>(null);
  const dragCustomGroupRef = useRef<SVGSVGElement>(null);
  const dragCustomBackRef = useRef<SVGPathElement>(null);
  const dragCustomDashRef = useRef<SVGPathElement>(null);
  const dragBoxGroupRef = useRef<SVGGElement>(null);
  const dragRectBackRef = useRef<SVGRectElement>(null);
  const dragRectDashRef = useRef<SVGRectElement>(null);
  const dragDimGroupRef = useRef<SVGGElement>(null);
  const dragDimTextRef = useRef<SVGTextElement>(null);
  const gradientOverlayGroupRef = useRef<SVGGElement>(null);
  const gradLineBackRef = useRef<SVGLineElement>(null);
  const gradLineFrontRef = useRef<SVGLineElement>(null);
  const gradStartDotRef = useRef<SVGCircleElement>(null);
  const gradEndDotRef = useRef<SVGCircleElement>(null);

  // Readback cache tied to composite generation (prevents GPU->CPU stalls & avoids willReadFrequently on main canvas)
  const compositeGenRef = useRef(0);
  const readbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cachedCompositeReadbackRef = useRef<{ gen: number; buf: PixelBuffer } | null>(null);
  const preferLowEndRef = useRef(false);
  const effectiveProfile = resolveEffectiveProfile(preferences);
  preferLowEndRef.current = effectiveProfile === 'low-end';
  perfMetrics.setPreferences(preferences);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    canvasX: number;
    canvasY: number;
    hitLayers: Layer[];
  } | null>(null);
  const [rulerDragGuide, setRulerDragGuide] = useState<{
    orientation: 'horizontal' | 'vertical';
    position: number;
    clientX: number;
    clientY: number;
    guideId?: string;
  } | null>(null);
  const rulerDragGuideRef = useRef(rulerDragGuide);
  rulerDragGuideRef.current = rulerDragGuide;
  const [guideContextMenu, setGuideContextMenu] = useState<{
    guideId: string;
    orientation: 'horizontal' | 'vertical';
    position: number;
    locked?: boolean;
    x: number;
    y: number;
  } | null>(null);
  const [straightenLine, setStraightenLine] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const smoothedPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!contextMenu && !guideContextMenu) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target?.closest('[data-canvas-context-menu="true"]') ||
        target?.closest('[data-guide-context-menu="true"]')
      ) {
        return;
      }
      setContextMenu(null);
      setGuideContextMenu(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setContextMenu(null);
        setGuideContextMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [contextMenu, guideContextMenu]);

  const startGuideDrag = (
    orientation: 'horizontal' | 'vertical',
    e: React.PointerEvent<HTMLElement>,
    existingGuideId?: string,
    initialPosition?: number
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    flushNudgeSession();
    setContextMenu(null);
    setGuideContextMenu(null);

    const mapClientToCanvas = (clientX: number, clientY: number): { x: number; y: number } => {
      const canvas = canvasRef.current;
      const curDoc = docRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const rad = (-curDoc.rotation * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rx = dx * cos - dy * sin;
      const ry = dx * sin + dy * cos;
      const zoom = Math.max(0.01, curDoc.zoom);
      return {
        x: curDoc.width / 2 + rx / zoom,
        y: curDoc.height / 2 + ry / zoom,
      };
    };

    const startPt = mapClientToCanvas(e.clientX, e.clientY);
    const initPos =
      initialPosition !== undefined
        ? initialPosition
        : orientation === 'horizontal'
        ? Math.round(startPt.y)
        : Math.round(startPt.x);
    const initGuide = {
      orientation,
      position: initPos,
      clientX: e.clientX,
      clientY: e.clientY,
      guideId: existingGuideId,
    };
    rulerDragGuideRef.current = initGuide;
    setRulerDragGuide(initGuide);

    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = orientation === 'horizontal' ? 'row-resize' : 'col-resize';

    const cleanup = () => {
      document.body.style.cursor = prevCursor;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('keydown', onKeyDown);
    };

    const onMove = (ev: PointerEvent) => {
      const cur = rulerDragGuideRef.current;
      if (!cur) return;
      ev.preventDefault();
      const pt = mapClientToCanvas(ev.clientX, ev.clientY);
      const nextPos = cur.orientation === 'horizontal' ? Math.round(pt.y) : Math.round(pt.x);
      const nextGuide = {
        orientation: cur.orientation,
        position: nextPos,
        clientX: ev.clientX,
        clientY: ev.clientY,
        guideId: cur.guideId,
      };
      rulerDragGuideRef.current = nextGuide;
      setRulerDragGuide(nextGuide);
    };

    const onUp = () => {
      const g = rulerDragGuideRef.current;
      rulerDragGuideRef.current = null;
      setRulerDragGuide(null);
      cleanup();
      if (!g) return;
      const curDoc = docRef.current;
      const extent = g.orientation === 'horizontal' ? curDoc.height : curDoc.width;

      if (g.position < 0 || g.position > extent) {
        // Dragged off-canvas onto rulers: delete existing guide
        if (g.guideId) {
          onUpdateDocumentRef.current(
            (d) => ({
              ...d,
              guides: d.guides.filter((item) => item.id !== g.guideId),
            }),
            'Delete Guide'
          );
        }
      } else {
        // Positioned inside canvas bounds
        if (g.guideId) {
          onUpdateDocumentRef.current(
            (d) => ({
              ...d,
              guides: d.guides.map((item) =>
                item.id === g.guideId ? { ...item, position: g.position } : item
              ),
            }),
            'Move Guide'
          );
        } else {
          onUpdateDocumentRef.current(
            (d) => ({
              ...d,
              guides: [
                ...d.guides,
                {
                  id: `guide_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
                  orientation: g.orientation,
                  position: g.position,
                },
              ],
            }),
            'Add Guide'
          );
        }
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        rulerDragGuideRef.current = null;
        setRulerDragGuide(null);
        cleanup();
      }
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('keydown', onKeyDown);
  };

  const startRulerGuideDrag = (
    orientation: 'horizontal' | 'vertical',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    startGuideDrag(orientation, e);
  };

  // Inline on-canvas typography editor
  const [inlineTextEdit, setInlineTextEdit] = useState<{
    layerId: string | null;
    x: number;
    y: number;
    value: string;
    isMask: boolean;
    vertical: boolean;
  } | null>(null);

  const workingBufferRef = useRef<PixelBuffer | null>(null);
  const workingSourceRef = useRef<PixelBuffer | null>(null);
  const workingHistorySourceRef = useRef<PixelBuffer | null>(null);
  const workingLayerIdRef = useRef<string | null>(null);
  const workingOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const workingTransformRef = useRef<Layer['transform'] | null>(null);
  const workingIsMaskRef = useRef(false);
  const strokeLockPixelsRef = useRef(false);
  const bgEraserRgbRef = useRef<{ r: number; g: number; b: number } | null>(null);
  const smudgeCarryRef = useRef<SmudgeCarryState | null>(null);
  const belowCacheCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const belowCacheStartIndexRef = useRef<number>(0);
  const strokeFastBlitRef = useRef<{
    belowCanvas: HTMLCanvasElement | null;
    aboveCanvas: HTMLCanvasElement | null;
    activeCanvas: HTMLCanvasElement;
    activeImageData: ImageData;
    opacity: number;
    transform: Layer['transform'];
  } | null>(null);
  const dirtyStrokeRectRef = useRef<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null);
  const liveRafRef = useRef<number | null>(null);
  const brushQueueRafRef = useRef<number | null>(null);
  const pendingBrushSamplesRef = useRef<Array<{ x: number; y: number; pressure: number; tiltX: number }>>([]);
  const gpuStrokeRef = useRef<{
    kind: 'brush' | 'pencil' | 'eraser' | 'clone-stamp';
    lockedPixels?: boolean;
    activeCtx: CanvasRenderingContext2D;
    tipCanvas: HTMLCanvasElement;
    origCanvas: HTMLCanvasElement | null;
    stampScratch: HTMLCanvasElement | null;
    baseCanvas: HTMLCanvasElement | null;
    accumCanvas: HTMLCanvasElement | null;
    dirtyMinX: number;
    dirtyMinY: number;
    dirtyMaxX: number;
    dirtyMaxY: number;
  } | null>(null);
  const gpuTipCacheRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const activeStrokeTaskRef = useRef<BackgroundTaskHandle | null>(null);
  const strokeSampleCountRef = useRef(0);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragFlushRef = useRef<(() => void) | null>(null);
  const wheelRafRef = useRef<number | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const wheelLiveStateRef = useRef<{ zoom: number; panX: number; panY: number } | null>(null);
  const pendingWheelFactorRef = useRef<number>(1);
  const pendingWheelClientRef = useRef<{ x: number; y: number } | null>(null);
  const pendingWheelPanRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const hoverRafRef = useRef<number | null>(null);
  const pendingHoverPtRef = useRef<{ x: number; y: number } | null>(null);
  const lastSampleTsRef = useRef(0);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const startPtRef = useRef<{ x: number; y: number } | null>(null);
  const viewportWrapRef = useRef<HTMLDivElement>(null);
  const transformBoxGroupRef = useRef<SVGGElement>(null);
  const viewportDragResultRef = useRef<{ panX?: number; panY?: number; rotation?: number; zoom?: number } | null>(null);
  const transformDragCacheRef = useRef<{
    layerId: string;
    layerSnapshot: Layer;
    canvases: LayerDragCanvases | null;
    initT: Layer['transform'];
    initBounds: { x: number; y: number; width: number; height: number };
    lastResult: Layer['transform'] | null;
    lastDirtyRect: PixelRect | null;
  } | null>(null);

  const beginTransformDragCache = (
    layer: Layer,
    bounds: { x: number; y: number; width: number; height: number },
    groupIds?: string[]
  ) => {
    const canvas = canvasRef.current;
    const previewScale = canvas
      ? Math.min(1, canvas.width / Math.max(1, docRef.current.width))
      : 1;
    const opts = {
      preferDownscaledProxy: preferLowEndRef.current || Math.max(docRef.current.width, docRef.current.height) > 2048,
      previewScale,
    };
    const canvases =
      groupIds && groupIds.length > 1
        ? prepareMultiLayerDragCanvases(docRef.current, groupIds, opts)
        : prepareLayerDragCanvases(docRef.current, layer.id, opts);
    const pad = Math.max(32, Math.round(Math.max(bounds.width, bounds.height) * 0.12));
    transformDragCacheRef.current = {
      layerId: layer.id,
      layerSnapshot: layer,
      canvases,
      initT: { ...layer.transform },
      initBounds: { ...bounds },
      lastResult: null,
      lastDirtyRect: expandRect(computeRotatedBoundingRect(bounds, layer.transform.rotation, pad), 8, docRef.current.width, docRef.current.height),
    };
  };

  const paintTransformDragPreview = (
    nextT: Layer['transform'],
    handle: TransformHandle,
    nextBounds: { x: number; y: number; width: number; height: number }
  ) => {
    const cache = transformDragCacheRef.current;
    const canvas = canvasRef.current;
    if (!cache) return;
    cache.lastResult = nextT;

    if (cache.canvases && canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const tBlit0 = performance.now();
        compositeGenRef.current++;
        const docW = Math.max(1, docRef.current.width);
        const docH = Math.max(1, docRef.current.height);
        const { belowCanvas, movingCanvas, movingOffsetX, movingOffsetY, movingScale, aboveCanvas, opacity, blendMode } = cache.canvases;
        const { initT, initBounds } = cache;
        const invScale = movingScale > 0 && movingScale !== 1 ? 1 / movingScale : 1;
        const drawW = movingCanvas.width * invScale;
        const drawH = movingCanvas.height * invScale;

        // Compute tight dirty region covering previous + next transformed bounds (partial-canvas repaint!)
        const movingBoxAtNext: PixelRect =
          handle === 'move'
            ? {
                x: movingOffsetX + (nextT.x - initT.x),
                y: movingOffsetY + (nextT.y - initT.y),
                width: drawW,
                height: drawH,
              }
            : nextBounds;
        const pad = 28;
        const nextDirty = expandRect(
          computeRotatedBoundingRect(movingBoxAtNext, nextT.rotation, pad),
          8,
          docW,
          docH
        );
        const dirtyUnion = unionRects(cache.lastDirtyRect, nextDirty, docW, docH);
        const usePartial = Boolean(dirtyUnion && shouldUsePartialBlit(dirtyUnion, docW, docH));
        cache.lastDirtyRect = nextDirty;

        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'low';
        const sx = canvas.width / docW;
        const sy = canvas.height / docH;
        ctx.setTransform(sx, 0, 0, sy, 0, 0);

        if (usePartial && dirtyUnion) {
          ctx.beginPath();
          ctx.rect(dirtyUnion.x, dirtyUnion.y, dirtyUnion.width, dirtyUnion.height);
          ctx.clip();
          ctx.clearRect(dirtyUnion.x, dirtyUnion.y, dirtyUnion.width, dirtyUnion.height);
        } else {
          ctx.clearRect(0, 0, docW, docH);
        }

        if (belowCanvas) {
          if (usePartial && dirtyUnion) {
            const bSx = belowCanvas.width / docW;
            const bSy = belowCanvas.height / docH;
            ctx.drawImage(
              belowCanvas,
              dirtyUnion.x * bSx,
              dirtyUnion.y * bSy,
              dirtyUnion.width * bSx,
              dirtyUnion.height * bSy,
              dirtyUnion.x,
              dirtyUnion.y,
              dirtyUnion.width,
              dirtyUnion.height
            );
          } else {
            ctx.drawImage(belowCanvas, 0, 0, docW, docH);
          }
        }

        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.globalCompositeOperation = blendMode;
        if (handle === 'move') {
          ctx.drawImage(movingCanvas, movingOffsetX + (nextT.x - initT.x), movingOffsetY + (nextT.y - initT.y), drawW, drawH);
        } else if (handle === 'rotate') {
          const cx = initBounds.x + initBounds.width / 2;
          const cy = initBounds.y + initBounds.height / 2;
          const rad = ((nextT.rotation - initT.rotation) * Math.PI) / 180;
          ctx.translate(cx, cy);
          ctx.rotate(rad);
          ctx.drawImage(movingCanvas, movingOffsetX - cx, movingOffsetY - cy, drawW, drawH);
        } else {
          const rsx = nextBounds.width / Math.max(1, initBounds.width);
          const rsy = nextBounds.height / Math.max(1, initBounds.height);
          const icx = initBounds.x + initBounds.width / 2;
          const icy = initBounds.y + initBounds.height / 2;
          const ncx = nextBounds.x + nextBounds.width / 2;
          const ncy = nextBounds.y + nextBounds.height / 2;
          const rad = (nextT.rotation * Math.PI) / 180;
          const initRad = (initT.rotation * Math.PI) / 180;
          ctx.translate(ncx, ncy);
          ctx.rotate(rad);
          ctx.scale(rsx, rsy);
          ctx.rotate(-initRad);
          ctx.drawImage(movingCanvas, movingOffsetX - icx, movingOffsetY - icy, drawW, drawH);
        }
        ctx.restore();

        if (aboveCanvas) {
          if (usePartial && dirtyUnion) {
            const aSx = aboveCanvas.width / docW;
            const aSy = aboveCanvas.height / docH;
            ctx.drawImage(
              aboveCanvas,
              dirtyUnion.x * aSx,
              dirtyUnion.y * aSy,
              dirtyUnion.width * aSx,
              dirtyUnion.height * aSy,
              dirtyUnion.x,
              dirtyUnion.y,
              dirtyUnion.width,
              dirtyUnion.height
            );
          } else {
            ctx.drawImage(aboveCanvas, 0, 0, docW, docH);
          }
        }
        ctx.restore();

        const blitMs = performance.now() - tBlit0;
        if (usePartial && dirtyUnion) {
          tileTelemetry.recordPartialBlit(docW, docH, dirtyUnion, blitMs);
        } else {
          tileTelemetry.recordFullBlit(docW, docH, blitMs);
        }
      }
    }

    // Move SVG Free-Transform bounding box smoothly in DOM without React re-render
    if (transformBoxGroupRef.current) {
      const { initT, initBounds } = cache;
      if (handle === 'move') {
        const dx = nextT.x - initT.x;
        const dy = nextT.y - initT.y;
        const cx = initBounds.x + initBounds.width / 2;
        const cy = initBounds.y + initBounds.height / 2;
        transformBoxGroupRef.current.setAttribute(
          'transform',
          `translate(${dx} ${dy}) rotate(${initT.rotation} ${cx} ${cy})`
        );
      } else if (handle === 'rotate') {
        const cx = initBounds.x + initBounds.width / 2;
        const cy = initBounds.y + initBounds.height / 2;
        transformBoxGroupRef.current.setAttribute('transform', `rotate(${nextT.rotation} ${cx} ${cy})`);
      } else {
        const rsx = nextBounds.width / Math.max(1, initBounds.width);
        const rsy = nextBounds.height / Math.max(1, initBounds.height);
        const icx = initBounds.x + initBounds.width / 2;
        const icy = initBounds.y + initBounds.height / 2;
        const ncx = nextBounds.x + nextBounds.width / 2;
        const ncy = nextBounds.y + nextBounds.height / 2;
        transformBoxGroupRef.current.setAttribute(
          'transform',
          `translate(${ncx} ${ncy}) rotate(${nextT.rotation}) scale(${rsx} ${rsy}) translate(${-icx} ${-icy})`
        );
      }
    }
  };

  const dragModeRef = useRef<
    | { kind: 'pan'; initPanX: number; initPanY: number }
    | { kind: 'rotate-view'; initRot: number }
    | { kind: 'scrub-zoom'; initZoom: number; moved: boolean }
    | { kind: 'eyedropper' }
    | { kind: 'quick-select'; buf: PixelBuffer }
    | { kind: 'patch-lasso' }
    | { kind: 'slice-move'; sliceId: string; init: { x: number; y: number } }
    | { kind: 'pen-handle'; pathId: string; pointIdx: number }
    | { kind: 'path-move'; pathId: string; initPoints: AnchorPoint[] }
    | { kind: 'anchor-move'; pathId: string; idx: number; initPoints: AnchorPoint[] }
    | { kind: 'anchor-handle'; pathId: string; idx: number; which: 'in' | 'out'; initPoints: AnchorPoint[] }
    | { kind: 'segment-move'; pathId: string; idxA: number; idxB: number; initPoints: AnchorPoint[] }
    | { kind: 'shape-move'; layerId: string; initX: number; initY: number }
    | { kind: 'transform'; handle: TransformHandle; layerSnapshot: Layer; init: Layer['transform']; bounds: { x: number; y: number; width: number; height: number }; groupIds?: string[]; groupInits?: Record<string, Layer['transform']> }
    | { kind: 'crop-adjust'; handle: CropHandle; initRect: CropPendingState }
    | { kind: 'straighten' }
    | { kind: 'brush' }
    | { kind: 'draw-rect' }
    | { kind: 'lasso' }
    | { kind: 'gradient' }
    | null
  >(null);

  const cloneDeltaRef = useRef<{ dx: number; dy: number } | null>(null);
  const onCompositeReadyRef = useRef(onCompositeReady);
  onCompositeReadyRef.current = onCompositeReady;
  const onUpdateDocumentRef = useRef(onUpdateDocument);
  onUpdateDocumentRef.current = onUpdateDocument;
  const docRef = useRef(doc);
  docRef.current = doc;
  const activeLayer = doc.layers.find((l) => l.id === doc.activeLayerId) ?? null;

  // Zero-React-re-render GPU-blit keyboard nudge session (silky 60fps Arrow / Shift+Arrow nudging)
  const nudgeSessionRef = useRef<{
    docId: string;
    layerId: string;
    canvases: LayerDragCanvases | null;
    initT: Layer['transform'];
    initBounds: { x: number; y: number; width: number; height: number };
    dx: number;
    dy: number;
    baseDx: number;
    baseDy: number;
    pendingCommitDx: number;
    pendingCommitDy: number;
    commitTimer: number | null;
    rafId: number | null;
  } | null>(null);

  const paintNudgePreview = () => {
    const s = nudgeSessionRef.current;
    const canvas = canvasRef.current;
    if (!s) return;
    s.rafId = null;

    if (s.canvases && canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        compositeGenRef.current++;
        const { belowCanvas, movingCanvas, movingOffsetX, movingOffsetY, movingScale, aboveCanvas, opacity, blendMode } = s.canvases;
        const invScale = movingScale > 0 && movingScale !== 1 ? 1 / movingScale : 1;
        const docW = Math.max(1, docRef.current.width);
        const docH = Math.max(1, docRef.current.height);
        ctx.save();
        const sx = canvas.width / docW;
        const sy = canvas.height / docH;
        ctx.setTransform(sx, 0, 0, sy, 0, 0);
        ctx.clearRect(0, 0, docW, docH);
        if (belowCanvas) ctx.drawImage(belowCanvas, 0, 0, docW, docH);
        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.globalCompositeOperation = blendMode;
        ctx.drawImage(movingCanvas, movingOffsetX + s.dx, movingOffsetY + s.dy, movingCanvas.width * invScale, movingCanvas.height * invScale);
        ctx.restore();
        if (aboveCanvas) ctx.drawImage(aboveCanvas, 0, 0, docW, docH);
        ctx.restore();
      }
    }

    if (transformBoxGroupRef.current) {
      const relX = s.dx - s.baseDx;
      const relY = s.dy - s.baseDy;
      const cx = s.initBounds.x + s.initBounds.width / 2;
      const cy = s.initBounds.y + s.initBounds.height / 2;
      transformBoxGroupRef.current.setAttribute(
        'transform',
        `translate(${relX} ${relY}) rotate(${s.initT.rotation} ${cx} ${cy})`
      );
    }
  };

  const flushNudgeSession = () => {
    const s = nudgeSessionRef.current;
    if (!s) return;
    if (s.commitTimer !== null) {
      window.clearTimeout(s.commitTimer);
      s.commitTimer = null;
    }
    if (s.rafId !== null) {
      window.cancelAnimationFrame(s.rafId);
      s.rafId = null;
      paintNudgePreview();
    }
    if (s.dx !== s.pendingCommitDx || s.dy !== s.pendingCommitDy) {
      const targetLayerId = s.layerId;
      const targetX = s.initT.x + s.dx;
      const targetY = s.initT.y + s.dy;
      s.pendingCommitDx = s.dx;
      s.pendingCommitDy = s.dy;
      s.baseDx = s.dx;
      s.baseDy = s.dy;
      onUpdateDocumentRef.current(
        (d) => ({
          ...d,
          layers: d.layers.map((l) =>
            l.id === targetLayerId ? { ...l, transform: { ...l.transform, x: targetX, y: targetY } } : l
          ),
        }),
        'Nudge Layer'
      );
    }
  };

  const nudgeActiveLayer = (dx: number, dy: number): boolean => {
    const curDoc = docRef.current;
    const layer = curDoc.layers.find((l) => l.id === curDoc.activeLayerId);
    if (!layer || layer.locked || layer.lockedPosition) return false;
    if (layer.type === 'group' || layer.type === 'adjustment') return false;

    let s = nudgeSessionRef.current;
    if (!s || s.docId !== curDoc.id || s.layerId !== layer.id) {
      if (s) flushNudgeSession();
      const pScale = canvasRef.current
        ? Math.min(1, canvasRef.current.width / Math.max(1, curDoc.width))
        : 1;
      const canvases = prepareLayerDragCanvases(curDoc, layer.id, {
        preferDownscaledProxy: preferLowEndRef.current || Math.max(curDoc.width, curDoc.height) > 2048,
        previewScale: pScale,
      });
      if (!canvases) {
        return false;
      }
      const bounds = getLayerBounds(layer, curDoc.width, curDoc.height);
      s = {
        docId: curDoc.id,
        layerId: layer.id,
        canvases,
        initT: { ...layer.transform },
        initBounds: { ...bounds },
        dx: 0,
        dy: 0,
        baseDx: 0,
        baseDy: 0,
        pendingCommitDx: 0,
        pendingCommitDy: 0,
        commitTimer: null,
        rafId: null,
      };
      nudgeSessionRef.current = s;
    }

    s.dx += dx;
    s.dy += dy;

    if (s.rafId === null) {
      s.rafId = window.requestAnimationFrame(paintNudgePreview);
    }
    if (s.commitTimer !== null) {
      window.clearTimeout(s.commitTimer);
    }
    s.commitTimer = window.setTimeout(() => {
      const cur = nudgeSessionRef.current;
      if (!cur) return;
      cur.commitTimer = null;
      flushNudgeSession();
    }, 180);

    return true;
  };

  const nudgeActiveLayerRef = useRef(nudgeActiveLayer);
  nudgeActiveLayerRef.current = nudgeActiveLayer;
  const flushNudgeSessionRef = useRef(flushNudgeSession);
  flushNudgeSessionRef.current = flushNudgeSession;

  useEffect(() => {
    if (!nudgeRef) return;
    nudgeRef.current = {
      nudge: (dx, dy) => nudgeActiveLayerRef.current(dx, dy),
      flush: () => flushNudgeSessionRef.current(),
    };
    return () => {
      flushNudgeSessionRef.current();
      nudgeRef.current = null;
    };
  }, [nudgeRef]);

  // Reset cached nudge session once React commits the matching transform or active layer changes
  useEffect(() => {
    const s = nudgeSessionRef.current;
    if (!s) return;
    if (s.docId !== doc.id || s.layerId !== doc.activeLayerId) {
      if (s.commitTimer !== null) window.clearTimeout(s.commitTimer);
      if (s.rafId !== null) window.cancelAnimationFrame(s.rafId);
      nudgeSessionRef.current = null;
      return;
    }
    const layer = doc.layers.find((l) => l.id === s.layerId);
    if (
      layer &&
      s.commitTimer === null &&
      s.dx === s.pendingCommitDx &&
      s.dy === s.pendingCommitDy &&
      layer.transform.x === s.initT.x + s.dx &&
      layer.transform.y === s.initT.y + s.dy
    ) {
      nudgeSessionRef.current = null;
    } else if (layer && s.commitTimer === null && (layer.transform.x !== s.initT.x + s.pendingCommitDx || layer.transform.y !== s.initT.y + s.pendingCommitDy)) {
      // External transform edit (e.g. Undo, Properties panel, drag) superseded the nudge session
      nudgeSessionRef.current = null;
    }
  }, [doc.id, doc.activeLayerId, doc.layers]);

  const textPathDeps = useMemo(
    () => (doc.layers.some((l) => l.text?.pathId) ? doc.paths : null),
    [doc.layers, doc.paths]
  );

  // Render composite document ONLY when visual layer/document pixels change (never on zoom, pan, rotation, selection, guides, or active layer switch)
  useEffect(() => {
    const canvas = canvasRef.current;
    const currentDoc = docRef.current;
    if (!canvas) return;
    const editingLayerId = inlineTextEdit?.layerId ?? null;
    const renderDoc = editingLayerId
      ? {
          ...currentDoc,
          layers: currentDoc.layers.map((l) => (l.id === editingLayerId ? { ...l, visible: false } : l)),
        }
      : currentDoc;
    const smoothingEnabled = preferences.tools.interpolation !== 'nearest';
    const effectiveQuality =
      preferLowEndRef.current && preferences.performance.previewQuality === 'high'
        ? 'balanced'
        : preferences.performance.previewQuality;
    const smoothingQuality: ImageSmoothingQuality =
      effectiveQuality === 'draft' || preferences.tools.interpolation === 'nearest'
        ? 'low'
        : effectiveQuality === 'balanced' || preferences.tools.interpolation === 'bilinear'
          ? 'medium'
          : 'high';
    const tRender0 = performance.now();
    const previewScale = computeAdaptivePreviewScale(renderDoc.width, renderDoc.height, preferences);
    const budget = getProfileBudget(resolveEffectiveProfile(preferences), preferences);
    pyramidTileCache.setBudgetMb(budget.tileCacheBudgetMb);
    const useGpuColorMode = preferences.performance.gpuAcceleration !== false;
    tileTelemetry.configure(
      renderDoc.width,
      renderDoc.height,
      perfMetrics.getSnapshot(null).hardware.deviceMemoryGb ?? (preferLowEndRef.current ? 2 : 8)
    );
    renderDocumentToCanvas(renderDoc, canvas, {
      imageSmoothingEnabled: smoothingEnabled,
      imageSmoothingQuality: smoothingQuality,
      useGpuColorMode,
      previewScale,
    });
    const renderElapsed = performance.now() - tRender0;
    tileTelemetry.recordFullBlit(renderDoc.width, renderDoc.height, renderElapsed);
    perfMetrics.recordRender(
      renderElapsed,
      canvas.width,
      canvas.height,
      canvas.width / Math.max(1, renderDoc.width)
    );
    tileLayerVersionRef.current++;
    pyramidTileCache.invalidateDocument(renderDoc.id);
    compositeGenRef.current++;
    onCompositeReadyRef.current?.(canvas);

    if (beforeAfter && beforeCanvasRef.current && currentDoc.history.length > 0) {
      const initial = currentDoc.history[0];
      const beforeDoc: DocumentState = {
        ...currentDoc,
        width: initial.canvasWidth,
        height: initial.canvasHeight,
        layers: initial.layers,
      };
      renderDocumentToCanvas(beforeDoc, beforeCanvasRef.current, {
        imageSmoothingEnabled: smoothingEnabled,
        imageSmoothingQuality: smoothingQuality,
        previewScale,
      });
    }

    if (splitView && splitCanvasRef.current) {
      renderDocumentToCanvas(renderDoc, splitCanvasRef.current, {
        skipColorMode: true,
        imageSmoothingEnabled: smoothingEnabled,
        imageSmoothingQuality: smoothingQuality,
        previewScale,
      });
    }
  }, [
    doc.layers,
    doc.width,
    doc.height,
    doc.colorMode,
    doc.softProofing,
    textPathDeps,
    beforeAfter,
    splitView,
    inlineTextEdit?.layerId,
    preferences.performance.previewQuality,
    preferences.performance.performanceMode,
    preferences.performance.tileSize,
    preferences.performance.tileCacheBudgetMb,
    preferences.performance.lowMemoryMode,
    preferences.tools.interpolation,
  ]);

  // Progressive Multi-Resolution Pyramid Tile Sharpening for large-format docs (> 4096px)
  // Renders ONLY visible viewport tiles into a small viewport-sized overlay canvas.
  useEffect(() => {
    const overlay = tileOverlayCanvasRef.current;
    const container = containerRef.current;
    if (!overlay || !container) return;

    if (tileRenderRafRef.current !== null) {
      cancelAnimationFrame(tileRenderRafRef.current);
      tileRenderRafRef.current = null;
    }

    const clearOverlay = () => {
      const ctx = overlay.getContext('2d');
      if (ctx && overlay.width > 0 && overlay.height > 0) {
        ctx.clearRect(0, 0, overlay.width, overlay.height);
      }
    };

    const isLargeFormat = Math.max(doc.width, doc.height) > 4096;
    const bgTilesEnabled = preferences.performance.backgroundTileRendering !== false;
    const previewScale = computeAdaptivePreviewScale(doc.width, doc.height, preferences);
    const needsSharpTiles =
      isLargeFormat &&
      bgTilesEnabled &&
      !isDragging &&
      doc.rotation === 0 &&
      doc.zoom > previewScale * 1.15;

    if (!needsSharpTiles) {
      pyramidTileCache.setViewportMeta(
        computePyramidLevel(doc.zoom, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1),
        0,
        selectOptimalTileSize(resolveEffectiveRamTier(preferences), preferences.performance.tileSize ?? 'auto', doc.width, doc.height)
      );
      clearOverlay();
      return;
    }

    let cancelled = false;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const rect = container.getBoundingClientRect();
    const vw = Math.max(1, Math.round(rect.width));
    const vh = Math.max(1, Math.round(rect.height));

    const ramTier = resolveEffectiveRamTier(preferences);
    const tileSize = selectOptimalTileSize(ramTier, preferences.performance.tileSize ?? 'auto', doc.width, doc.height);
    const level = computePyramidLevel(doc.zoom, dpr);
    const tileScale = 1 / Math.pow(2, level);
    const visWorld = computeVisibleWorldRect(doc.width, doc.height, vw, vh, doc.zoom, doc.panX, doc.panY);
    const tiles = getVisibleTilesForViewport(doc.id, doc.width, doc.height, level, tileSize, visWorld, 0);
    pyramidTileCache.setViewportMeta(level, tiles.length, tileSize);

    if (tiles.length === 0 || visWorld.width <= 0 || visWorld.height <= 0) {
      clearOverlay();
      return;
    }

    const overlayW = Math.max(1, Math.min(4096, Math.round(visWorld.width * doc.zoom * dpr)));
    const overlayH = Math.max(1, Math.min(4096, Math.round(visWorld.height * doc.zoom * dpr)));
    if (overlay.width !== overlayW) overlay.width = overlayW;
    if (overlay.height !== overlayH) overlay.height = overlayH;
    overlay.style.left = `${visWorld.x}px`;
    overlay.style.top = `${visWorld.y}px`;
    overlay.style.width = `${visWorld.width}px`;
    overlay.style.height = `${visWorld.height}px`;

    const ctx = overlay.getContext('2d');
    if (!ctx) return;

    const scaleX = overlayW / Math.max(1, visWorld.width);
    const scaleY = overlayH / Math.max(1, visWorld.height);
    const drawTileToOverlay = (tileCanvas: HTMLCanvasElement, worldX: number, worldY: number, worldW: number, worldH: number) => {
      const sx = (worldX - visWorld.x) * scaleX;
      const sy = (worldY - visWorld.y) * scaleY;
      const sw = worldW * scaleX;
      const sh = worldH * scaleY;
      ctx.drawImage(tileCanvas, sx, sy, sw + 0.5, sh + 0.5);
    };

    const version = tileLayerVersionRef.current;
    const pending: typeof tiles = [];

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlayW, overlayH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';

    for (const t of tiles) {
      const cached = pyramidTileCache.get(t.key, version);
      if (cached && cached.width > 0) {
        drawTileToOverlay(cached, t.worldX, t.worldY, t.worldW, t.worldH);
      } else {
        pending.push(t);
      }
    }

    const renderNextBatch = () => {
      if (cancelled || pending.length === 0) return;
      const tStart = performance.now();
      let rendered = 0;
      while (pending.length > 0 && rendered < 2 && performance.now() - tStart < 10) {
        const t = pending.shift()!;
        const tileCanvas = document.createElement('canvas');
        renderDocumentRegionToCanvas(
          doc,
          tileCanvas,
          { x: t.worldX, y: t.worldY, width: t.worldW, height: t.worldH },
          tileScale,
          { imageSmoothingQuality: 'high' }
        );
        pyramidTileCache.set({
          key: t.key,
          docId: doc.id,
          level: t.level,
          worldX: t.worldX,
          worldY: t.worldY,
          worldW: t.worldW,
          worldH: t.worldH,
          bytes: tileCanvas.width * tileCanvas.height * 4,
          version,
          payload: tileCanvas,
        });
        if (!cancelled) {
          drawTileToOverlay(tileCanvas, t.worldX, t.worldY, t.worldW, t.worldH);
        }
        rendered++;
      }
      if (!cancelled && pending.length > 0) {
        tileRenderRafRef.current = requestAnimationFrame(renderNextBatch);
      } else {
        tileRenderRafRef.current = null;
      }
    };

    if (pending.length > 0) {
      tileRenderRafRef.current = requestAnimationFrame(renderNextBatch);
    }

    return () => {
      cancelled = true;
      if (tileRenderRafRef.current !== null) {
        cancelAnimationFrame(tileRenderRafRef.current);
        tileRenderRafRef.current = null;
      }
    };
  }, [
    doc.id,
    doc.width,
    doc.height,
    doc.layers,
    doc.zoom,
    doc.panX,
    doc.panY,
    doc.rotation,
    doc.colorMode,
    doc.softProofing,
    isDragging,
    preferences.performance.backgroundTileRendering,
    preferences.performance.tileSize,
    preferences.performance.tileCacheBudgetMb,
    preferences.performance.performanceMode,
    preferences.performance.lowMemoryMode,
  ]);

  const rectSelectionBounds = React.useMemo(() => {
    if (!doc.selection || !doc.selection.bounds) return null;
    return isRectangularSelection(doc.selection) ? doc.selection.bounds : null;
  }, [doc.selection]);

  // Render selection outline scanned strictly inside bounds (avoids O(W*H) loop and skips zoom rescans)
  useEffect(() => {
    const selCanvas = selectionCanvasRef.current;
    if (!selCanvas) return;
    // Rectangular selections (including Ctrl+A Select All) use crisp vector SVG marching ants.
    // Collapse the overlay backing store to 0x0 when idle to save 34MB–138MB+ on large banners/billboards.
    if (!doc.selection || !doc.selection.bounds || rectSelectionBounds) {
      if (selCanvas.width !== 0) selCanvas.width = 0;
      if (selCanvas.height !== 0) selCanvas.height = 0;
      return;
    }
    const selMaxDim = 4096;
    const selScale = Math.max(doc.width, doc.height) > selMaxDim ? selMaxDim / Math.max(doc.width, doc.height) : 1;
    const selW = Math.max(1, Math.round(doc.width * selScale));
    const selH = Math.max(1, Math.round(doc.height * selScale));
    if (selCanvas.width !== selW) selCanvas.width = selW;
    if (selCanvas.height !== selH) selCanvas.height = selH;
    const ctx = selCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, selW, selH);
    const { width, height, data, bounds } = doc.selection;
    const x0 = Math.max(0, Math.floor(bounds.x) - 1);
    const y0 = Math.max(0, Math.floor(bounds.y) - 1);
    const x1 = Math.min(width - 1, Math.ceil(bounds.x + bounds.width) + 1);
    const y1 = Math.min(height - 1, Math.ceil(bounds.y + bounds.height) + 1);
    const bw = Math.max(1, x1 - x0 + 1);
    const bh = Math.max(1, y1 - y0 + 1);
    const img = ctx.createImageData(bw, bh);
    const dashShift = 4;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * width + x;
        if (data[idx] > 127) {
          const isEdge =
            x === 0 ||
            x === width - 1 ||
            y === 0 ||
            y === height - 1 ||
            data[idx - 1] <= 127 ||
            data[idx + 1] <= 127 ||
            data[idx - width] <= 127 ||
            data[idx + width] <= 127;
          if (isEdge) {
            const p = ((y - y0) * bw + (x - x0)) * 4;
            const dash = ((x + y) >> 2) % 2 === 0;
            img.data[p] = dash ? 255 : 0;
            img.data[p + 1] = dash ? 255 : 0;
            img.data[p + 2] = dash ? 255 : 0;
            img.data[p + 3] = dashShift > 0 ? 255 : 255;
          }
        }
      }
    }
    ctx.putImageData(img, x0, y0);
  }, [doc.selection, doc.width, doc.height, rectSelectionBounds]);

  // Spacebar Hand pan, Alt modifier tracking + Enter to apply Crop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey) setAltPressed(true);
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
      } else if (e.key === 'Enter' && cropPending && (activeTool === 'crop' || activeTool === 'perspective-crop')) {
        e.preventDefault();
        onApplyCrop?.();
      } else if (e.key === 'Escape' && cropPending) {
        onSetCropPending(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && activeTool === 'direct-select' && selectedAnchor) {
        const target = docRef.current.paths.find((p) => p.id === selectedAnchor.pathId);
        if (target && target.points.length > 1 && selectedAnchor.idx < target.points.length) {
          e.preventDefault();
          const { pathId, idx } = selectedAnchor;
          setSelectedAnchor(null);
          onUpdateDocumentRef.current(
            (d) => ({
              ...d,
              paths: d.paths.map((p) =>
                p.id === pathId ? { ...p, points: p.points.filter((_, i) => i !== idx) } : p
              ),
            }),
            'Delete Anchor Point'
          );
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
      if (!e.altKey) setAltPressed(false);
    };
    const onBlur = () => {
      setSpacePressed(false);
      setAltPressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [activeTool, cropPending, onApplyCrop, onSetCropPending, selectedAnchor]);

  // Native non-passive wheel listener:
  // - Alt/Ctrl/Cmd + Mouse Scroll zooms smoothly at pointer
  // - Mouse Scroll Up/Down pans the image & design page up/down
  // - Shift + Mouse Scroll (or horizontal wheel/trackpad) pans left/right
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onNativeWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('select')) return;
      const ta = target?.closest('textarea') as HTMLTextAreaElement | null;
      if (ta && ta.scrollHeight > ta.clientHeight + 2) return;

      e.preventDefault();
      e.stopPropagation();

      const isZoomModifier = e.altKey || e.ctrlKey || e.metaKey;
      const unitScale = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? Math.max(320, el.clientHeight * 0.8) : 1;

      if (isZoomModifier) {
        const rawDelta = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * unitScale;
        if (rawDelta === 0) return;

        const clampedDelta = Math.max(-140, Math.min(140, rawDelta));
        const factor = Math.pow(0.9986, clampedDelta);
        pendingWheelFactorRef.current *= factor;
        pendingWheelClientRef.current = { x: e.clientX, y: e.clientY };
      } else {
        let moveX = e.deltaX * unitScale;
        let moveY = e.deltaY * unitScale;
        if (e.shiftKey && Math.abs(moveY) > 0 && Math.abs(moveX) < Math.abs(moveY)) {
          moveX = moveY;
          moveY = 0;
        }
        if (moveX === 0 && moveY === 0) return;
        pendingWheelPanRef.current.dx -= moveX;
        pendingWheelPanRef.current.dy -= moveY;
      }

      if (wheelRafRef.current === null) {
        wheelRafRef.current = requestAnimationFrame(() => {
          wheelRafRef.current = null;
          const totalFactor = pendingWheelFactorRef.current;
          const clientPt = pendingWheelClientRef.current;
          const panDx = pendingWheelPanRef.current.dx;
          const panDy = pendingWheelPanRef.current.dy;
          pendingWheelFactorRef.current = 1;
          pendingWheelClientRef.current = null;
          pendingWheelPanRef.current = { dx: 0, dy: 0 };

          const d = docRef.current;
          const rect = el.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;

          const cur = wheelLiveStateRef.current ?? { zoom: d.zoom, panX: d.panX, panY: d.panY };
          let nextZoom = cur.zoom;
          let nextPanX = cur.panX;
          let nextPanY = cur.panY;

          if (totalFactor !== 1) {
            nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cur.zoom * totalFactor));
            if (clientPt && cur.zoom !== 0 && nextZoom !== cur.zoom) {
              const dx = clientPt.x - cx;
              const dy = clientPt.y - cy;
              const ratio = nextZoom / cur.zoom;
              nextPanX = dx - (dx - nextPanX) * ratio;
              nextPanY = dy - (dy - nextPanY) * ratio;
            }
          }

          if (panDx !== 0 || panDy !== 0) {
            const maxPanX = Math.max(rect.width * 0.65, (d.width * nextZoom) / 2 + rect.width * 0.35);
            const maxPanY = Math.max(rect.height * 0.65, (d.height * nextZoom) / 2 + rect.height * 0.35);
            nextPanX = Math.max(-maxPanX, Math.min(maxPanX, nextPanX + panDx));
            nextPanY = Math.max(-maxPanY, Math.min(maxPanY, nextPanY + panDy));
          }

          if (nextZoom === cur.zoom && nextPanX === cur.panX && nextPanY === cur.panY) {
            return;
          }

          wheelLiveStateRef.current = { zoom: nextZoom, panX: nextPanX, panY: nextPanY };
          if (viewportWrapRef.current) {
            viewportWrapRef.current.style.transform = `translate3d(${nextPanX}px, ${nextPanY}px, 0) scale(${nextZoom}) rotate(${d.rotation}deg)`;
          }

          if (wheelCommitTimerRef.current !== null) {
            window.clearTimeout(wheelCommitTimerRef.current);
          }
          wheelCommitTimerRef.current = window.setTimeout(() => {
            wheelCommitTimerRef.current = null;
            const settled = wheelLiveStateRef.current;
            wheelLiveStateRef.current = null;
            if (!settled) return;
            onUpdateDocumentRef.current((prev) => ({
              ...prev,
              zoom: settled.zoom,
              panX: settled.panX,
              panY: settled.panY,
            }));
          }, 90);
        });
      }
    };

    el.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onNativeWheel);
    };
  }, []);

  // Cleanup any pending animation frames
  useEffect(() => {
    return () => {
      if (liveRafRef.current !== null) cancelAnimationFrame(liveRafRef.current);
      if (brushQueueRafRef.current !== null) cancelAnimationFrame(brushQueueRafRef.current);
      if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
      if (wheelRafRef.current !== null) cancelAnimationFrame(wheelRafRef.current);
      if (wheelCommitTimerRef.current !== null) window.clearTimeout(wheelCommitTimerRef.current);
      if (hoverRafRef.current !== null) cancelAnimationFrame(hoverRafRef.current);
    };
  }, []);

  const scheduleDragFlush = (fn: () => void) => {
    pendingDragFlushRef.current = fn;
    if (dragRafRef.current !== null) return;
    dragRafRef.current = requestAnimationFrame(() => {
      dragRafRef.current = null;
      const run = pendingDragFlushRef.current;
      pendingDragFlushRef.current = null;
      run?.();
    });
  };

  const flushPendingDragUpdate = () => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    const run = pendingDragFlushRef.current;
    pendingDragFlushRef.current = null;
    run?.();
  };

  const snapPoint = (x: number, y: number): { x: number; y: number } => {
    if (!preferences.guidesAndGrids.snapEnabled) return { x, y };
    let sx = x;
    let sy = y;
    const threshold = preferences.tools.snapStrength;
    if (preferences.guidesAndGrids.showGrid) {
      const subDiv = Math.max(1, preferences.guidesAndGrids.gridSubdivisions || 1);
      const gs = preferences.guidesAndGrids.gridSpacing / subDiv;
      const gx = Math.round(x / gs) * gs;
      const gy = Math.round(y / gs) * gs;
      if (Math.abs(x - gx) < threshold) sx = gx;
      if (Math.abs(y - gy) < threshold) sy = gy;
    }
    for (const g of doc.guides) {
      if (g.orientation === 'vertical' && Math.abs(x - g.position) < threshold) sx = g.position;
      if (g.orientation === 'horizontal' && Math.abs(y - g.position) < threshold) sy = g.position;
    }
    return { x: sx, y: sy };
  };

  const clientToCanvas = (clientX: number, clientY: number): { x: number; y: number } => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const rad = (-doc.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    const zoom = Math.max(0.01, doc.zoom);
    return {
      x: doc.width / 2 + rx / zoom,
      y: doc.height / 2 + ry / zoom,
    };
  };

  const expandStrokeDirtyRect = (lx: number, ly: number, radius: number, buf: PixelBuffer) => {
    const pad = Math.ceil(radius) + 4;
    const x0 = Math.max(0, Math.floor(lx - pad));
    const y0 = Math.max(0, Math.floor(ly - pad));
    const x1 = Math.min(buf.width, Math.ceil(lx + pad));
    const y1 = Math.min(buf.height, Math.ceil(ly + pad));
    if (x0 >= x1 || y0 >= y1) return;
    const prev = dirtyStrokeRectRef.current;
    if (!prev) {
      dirtyStrokeRectRef.current = { minX: x0, minY: y0, maxX: x1, maxY: y1 };
    } else {
      if (x0 < prev.minX) prev.minX = x0;
      if (y0 < prev.minY) prev.minY = y0;
      if (x1 > prev.maxX) prev.maxX = x1;
      if (y1 > prev.maxY) prev.maxY = y1;
    }
  };

  const mapCanvasToWorkingLocal = (
    ptX: number,
    ptY: number,
    bufW: number,
    bufH: number,
    offsetX: number,
    offsetY: number,
    isMask: boolean,
    t?: Layer['transform'] | null
  ): { x: number; y: number } => {
    if (isMask) return { x: ptX, y: ptY };
    if (
      !t ||
      (t.scaleX === 1 && t.scaleY === 1 && t.rotation === 0 && t.skewX === 0 && t.skewY === 0 && !t.flipH && !t.flipV)
    ) {
      return { x: ptX - offsetX, y: ptY - offsetY };
    }
    return mapCanvasPointToLayerLocal(ptX, ptY, t, bufW / 2, bufH / 2);
  };

  const resolveHistorySource = (layerId: string, isMask: boolean): PixelBuffer | null => {
    const currentDoc = docRef.current;
    if (!currentDoc.history || currentDoc.history.length === 0) return null;
    const initial = currentDoc.history[0];
    const histLayer = initial.layers.find((l) => l.id === layerId);
    if (!histLayer) return null;
    return isMask ? histLayer.mask ?? null : histLayer.pixels ?? null;
  };

  const getCachedGpuTipCanvas = (
    size: number,
    hardness: number,
    colorHex: string,
    mode: 'brush' | 'pencil' | 'eraser' | 'clone-stamp',
    isBlock: boolean,
    lockedEraserBgHex?: string
  ): HTMLCanvasElement => {
    const dim = isBlock ? 64 : Math.max(32, Math.min(512, Math.ceil(size)));
    const effectiveHex =
      mode === 'eraser'
        ? lockedEraserBgHex ?? '#ffffff'
        : mode === 'clone-stamp'
          ? '#ffffff'
          : colorHex;
    const key = `${dim}|${Math.round(hardness)}|${effectiveHex}|${mode}|${isBlock ? 1 : 0}`;
    if (gpuTipCacheRef.current && gpuTipCacheRef.current.key === key) {
      return gpuTipCacheRef.current.canvas;
    }
    const tip = document.createElement('canvas');
    tip.width = dim;
    tip.height = dim;
    const ctx = tip.getContext('2d')!;
    const fillHex = effectiveHex;
    const rgb = hexToRgb(fillHex);

    if (isBlock) {
      ctx.fillStyle = `rgb(${rgb.r},${rgb.g},${rgb.b})`;
      ctx.fillRect(0, 0, dim, dim);
    } else if (mode === 'pencil' || hardness >= 98) {
      ctx.fillStyle = `rgb(${rgb.r},${rgb.g},${rgb.b})`;
      ctx.beginPath();
      ctx.arc(dim / 2, dim / 2, dim / 2 - 0.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const half = dim / 2;
      const innerR = half * Math.max(0, Math.min(0.96, hardness / 100)) * 0.9;
      const grad = ctx.createRadialGradient(half, half, innerR, half, half, half);
      grad.addColorStop(0, `rgba(${rgb.r},${rgb.g},${rgb.b},1)`);
      if (hardness < 85) {
        const midStop = Math.min(0.98, 0.5 + (hardness / 100) * 0.45);
        grad.addColorStop(midStop, `rgba(${rgb.r},${rgb.g},${rgb.b},0.35)`);
      }
      grad.addColorStop(1, `rgba(${rgb.r},${rgb.g},${rgb.b},0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, dim, dim);
    }
    gpuTipCacheRef.current = { key, canvas: tip };
    return tip;
  };

  const compositeFastBlitFrame = (fast: NonNullable<typeof strokeFastBlitRef.current>, currentDoc: DocumentState) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const mainCtx = canvas.getContext('2d');
    if (!mainCtx) return;
    compositeGenRef.current++;
    const sx = canvas.width / Math.max(1, currentDoc.width);
    const sy = canvas.height / Math.max(1, currentDoc.height);
    mainCtx.save();
    mainCtx.setTransform(sx, 0, 0, sy, 0, 0);
    mainCtx.clearRect(0, 0, currentDoc.width, currentDoc.height);
    if (fast.belowCanvas) mainCtx.drawImage(fast.belowCanvas, 0, 0);
    mainCtx.save();
    mainCtx.globalAlpha = fast.opacity;
    const t = fast.transform;
    const isIdentity =
      t.scaleX === 1 && t.scaleY === 1 && t.rotation === 0 && t.skewX === 0 && t.skewY === 0 && !t.flipH && !t.flipV;
    if (isIdentity) {
      mainCtx.drawImage(fast.activeCanvas, t.x, t.y);
    } else {
      const cx = fast.activeCanvas.width / 2;
      const cy = fast.activeCanvas.height / 2;
      mainCtx.translate(t.x + cx, t.y + cy);
      mainCtx.rotate((t.rotation * Math.PI) / 180);
      if (t.skewX || t.skewY) {
        mainCtx.transform(1, Math.tan((t.skewY * Math.PI) / 180), Math.tan((t.skewX * Math.PI) / 180), 1, 0, 0);
      }
      mainCtx.scale(t.scaleX * (t.flipH ? -1 : 1), t.scaleY * (t.flipV ? -1 : 1));
      mainCtx.drawImage(fast.activeCanvas, -cx, -cy);
    }
    mainCtx.restore();
    if (fast.aboveCanvas) mainCtx.drawImage(fast.aboveCanvas, 0, 0);
    mainCtx.restore();
  };

  const stampGpuBrushSegment = (lx0: number, ly0: number, lx1: number, ly1: number) => {
    const gpu = gpuStrokeRef.current;
    const fast = strokeFastBlitRef.current;
    const workBuf = workingBufferRef.current;
    if (!gpu || !fast || !workBuf) return false;

    const size = Math.max(1, brush.size);
    const radius = size / 2;
    const dx = lx1 - lx0;
    const dy = ly1 - ly0;
    const dist = Math.hypot(dx, dy);
    const baseStep = Math.max(size >= 600 ? 12 : size >= 200 ? 6 : 2, (size * Math.max(5, brush.spacing)) / 100);
    const maxSteps = size >= 1200 ? 4 : size >= 500 ? 6 : size >= 200 ? 10 : 20;
    const steps = dist < 0.5 ? 1 : Math.min(maxSteps, Math.max(1, Math.ceil(dist / baseStep)));

    const dabAlpha =
      gpu.kind === 'pencil'
        ? Math.max(0.01, Math.min(1, brush.opacity / 100))
        : Math.max(0.01, Math.min(1, (brush.opacity / 100) * (brush.flow / 100)));

    if (gpu.kind === 'clone-stamp' && gpu.origCanvas && gpu.stampScratch) {
      const delta = cloneDeltaRef.current ?? { dx: -40, dy: -40 };
      const sc = gpu.stampScratch;
      const scDim = sc.width;
      const sCtx = sc.getContext('2d')!;
      const scaleToBuf = size / scDim;
      for (let i = 0; i <= steps; i++) {
        if (dist < 0.5 && i > 0) break;
        const t = steps <= 1 ? 1 : i / steps;
        const cx = lx0 + dx * t;
        const cy = ly0 + dy * t;
        const sx = cx + delta.dx;
        const sy = cy + delta.dy;
        const left = cx - radius;
        const top = cy - radius;

        sCtx.save();
        sCtx.setTransform(1, 0, 0, 1, 0, 0);
        sCtx.globalCompositeOperation = 'source-over';
        sCtx.globalAlpha = 1;
        sCtx.clearRect(0, 0, scDim, scDim);
        sCtx.drawImage(gpu.tipCanvas, 0, 0, scDim, scDim);
        sCtx.globalCompositeOperation = 'source-in';
        sCtx.drawImage(
          gpu.origCanvas,
          sx - radius,
          sy - radius,
          size,
          size,
          0,
          0,
          scDim,
          scDim
        );
        sCtx.restore();

        gpu.activeCtx.save();
        gpu.activeCtx.globalCompositeOperation = 'source-over';
        gpu.activeCtx.globalAlpha = Math.max(0.01, Math.min(1, brush.opacity / 100));
        gpu.activeCtx.drawImage(sc, left, top, scDim * scaleToBuf, scDim * scaleToBuf);
        gpu.activeCtx.restore();
      }
    } else if (gpu.accumCanvas && gpu.baseCanvas) {
      const aCtx = gpu.accumCanvas.getContext('2d')!;
      aCtx.save();
      aCtx.globalCompositeOperation = 'source-over';
      aCtx.globalAlpha = Math.max(0.02, Math.min(1, brush.flow / 100));
      for (let i = 0; i <= steps; i++) {
        if (dist < 0.5 && i > 0) break;
        const t = steps <= 1 ? 1 : i / steps;
        const cx = lx0 + dx * t;
        const cy = ly0 + dy * t;
        aCtx.drawImage(gpu.tipCanvas, cx - radius, cy - radius, size, size);
      }
      aCtx.restore();

      const minX = Math.max(0, Math.floor(Math.min(lx0, lx1) - radius - 3));
      const minY = Math.max(0, Math.floor(Math.min(ly0, ly1) - radius - 3));
      const maxX = Math.min(workBuf.width, Math.ceil(Math.max(lx0, lx1) + radius + 3));
      const maxY = Math.min(workBuf.height, Math.ceil(Math.max(ly0, ly1) + radius + 3));
      const w = maxX - minX;
      const h = maxY - minY;
      if (w > 0 && h > 0) {
        gpu.activeCtx.save();
        gpu.activeCtx.globalCompositeOperation = 'copy';
        gpu.activeCtx.drawImage(gpu.baseCanvas, minX, minY, w, h, minX, minY, w, h);
        gpu.activeCtx.globalCompositeOperation = gpu.lockedPixels ? 'source-atop' : 'source-over';
        gpu.activeCtx.globalAlpha = Math.max(0.01, Math.min(1, brush.opacity / 100));
        gpu.activeCtx.drawImage(gpu.accumCanvas, minX, minY, w, h, minX, minY, w, h);
        gpu.activeCtx.restore();
      }
    } else {
      gpu.activeCtx.save();
      gpu.activeCtx.globalCompositeOperation = gpu.lockedPixels
        ? 'source-atop'
        : gpu.kind === 'eraser'
          ? 'destination-out'
          : 'source-over';
      gpu.activeCtx.globalAlpha = gpu.kind === 'eraser' ? Math.max(0.01, Math.min(1, brush.opacity / 100)) : dabAlpha;
      for (let i = 0; i <= steps; i++) {
        if (dist < 0.5 && i > 0) break;
        const t = steps <= 1 ? 1 : i / steps;
        const cx = lx0 + dx * t;
        const cy = ly0 + dy * t;
        gpu.activeCtx.drawImage(gpu.tipCanvas, cx - radius, cy - radius, size, size);
      }
      gpu.activeCtx.restore();
    }

    const pad = Math.ceil(radius) + 4;
    gpu.dirtyMinX = Math.min(gpu.dirtyMinX, Math.max(0, Math.floor(Math.min(lx0, lx1) - pad)));
    gpu.dirtyMinY = Math.min(gpu.dirtyMinY, Math.max(0, Math.floor(Math.min(ly0, ly1) - pad)));
    gpu.dirtyMaxX = Math.max(gpu.dirtyMaxX, Math.min(workBuf.width, Math.ceil(Math.max(lx0, lx1) + pad)));
    gpu.dirtyMaxY = Math.max(gpu.dirtyMaxY, Math.min(workBuf.height, Math.ceil(Math.max(ly0, ly1) + pad)));
    return true;
  };

  // Schedule 1 incremental composite render per animation frame during rapid strokes (0 React re-renders!)
  const scheduleLiveRedraw = (buf: PixelBuffer, isMask: boolean) => {
    workingBufferRef.current = buf;
    workingIsMaskRef.current = isMask;
    if (liveRafRef.current !== null) return;
    liveRafRef.current = requestAnimationFrame(() => {
      liveRafRef.current = null;
      const activeBuf = workingBufferRef.current;
      const currentDoc = docRef.current;
      const targetLayerId = workingLayerIdRef.current ?? currentDoc.activeLayerId;
      if (!activeBuf || !canvasRef.current || !targetLayerId) return;

      const fast = strokeFastBlitRef.current;
      if (fast && gpuStrokeRef.current) {
        compositeFastBlitFrame(fast, currentDoc);
        return;
      }

      const dirty = dirtyStrokeRectRef.current;
      dirtyStrokeRectRef.current = null;

      // Ultra-fast GPU-blit path for erasing/painting on pixel layers without re-compositing layers above/below
      if (fast && !workingIsMaskRef.current && fast.activeCanvas.width === activeBuf.width && fast.activeCanvas.height === activeBuf.height) {
        const actCtx = fast.activeCanvas.getContext('2d');
        const mainCtx = canvasRef.current.getContext('2d');
        if (actCtx && mainCtx) {
          const dst = fast.activeImageData.data;
          const src = activeBuf.data;
          if (dirty) {
            const dx = Math.max(0, Math.floor(dirty.minX));
            const dy = Math.max(0, Math.floor(dirty.minY));
            const dx2 = Math.min(activeBuf.width, Math.ceil(dirty.maxX));
            const dy2 = Math.min(activeBuf.height, Math.ceil(dirty.maxY));
            const dw = dx2 - dx;
            const dh = dy2 - dy;
            if (dw > 0 && dh > 0) {
              const stride = activeBuf.width * 4;
              const rowBytes = dw * 4;
              const colOffset = dx * 4;
              for (let row = dy; row < dy2; row++) {
                const start = row * stride + colOffset;
                dst.set(src.subarray(start, start + rowBytes), start);
              }
              actCtx.putImageData(fast.activeImageData, 0, 0, dx, dy, dw, dh);
            }
          } else {
            dst.set(src);
            actCtx.putImageData(fast.activeImageData, 0, 0);
          }

          compositeFastBlitFrame(fast, currentDoc);
          return;
        }
      }

      if (dirty) {
        markPixelBufferDirty(activeBuf, {
          x: dirty.minX,
          y: dirty.minY,
          width: dirty.maxX - dirty.minX,
          height: dirty.maxY - dirty.minY,
        });
      } else {
        markPixelBufferDirty(activeBuf);
      }

      const previewDoc: DocumentState = {
        ...currentDoc,
        layers: currentDoc.layers.map((l) =>
          l.id === targetLayerId
            ? workingIsMaskRef.current
              ? { ...l, mask: activeBuf, maskEnabled: true }
              : { ...l, pixels: activeBuf }
            : l
        ),
      };

      const startIdx = belowCacheStartIndexRef.current;
      if (startIdx > 0 && belowCacheCanvasRef.current) {
        renderDocumentToCanvas(previewDoc, canvasRef.current, {
          startLayerIndex: startIdx,
          baseCanvas: belowCacheCanvasRef.current,
        });
      } else {
        renderDocumentToCanvas(previewDoc, canvasRef.current);
      }
      compositeGenRef.current++;
    });
  };

  const sampleCanvasPixel = (x: number, y: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const px = Math.max(0, Math.min(doc.width - 1, Math.round(x)));
    const py = Math.max(0, Math.min(doc.height - 1, Math.round(y)));
    const cached = cachedCompositeReadbackRef.current;
    if (cached && cached.gen === compositeGenRef.current && cached.buf.width === doc.width && cached.buf.height === doc.height) {
      const idx = (py * doc.width + px) * 4;
      const data = cached.buf.data;
      return { r: data[idx], g: data[idx + 1], b: data[idx + 2], a: data[idx + 3] };
    }
    if (!readbackCanvasRef.current) {
      readbackCanvasRef.current = document.createElement('canvas');
    }
    const rb = readbackCanvasRef.current;
    if (rb.width < 1 || rb.height < 1) {
      rb.width = 1;
      rb.height = 1;
    }
    const ctx = rb.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.clearRect(0, 0, 1, 1);
    const sx = canvas.width / Math.max(1, doc.width);
    const sy = canvas.height / Math.max(1, doc.height);
    const readX = Math.max(0, Math.min(canvas.width - 1, Math.round(px * sx)));
    const readY = Math.max(0, Math.min(canvas.height - 1, Math.round(py * sy)));
    ctx.drawImage(canvas, readX, readY, 1, 1, 0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3] };
  };

  const commitInlineText = () => {
    if (!inlineTextEdit) return;
    const { layerId, x, y, value, isMask, vertical } = inlineTextEdit;
    const trimmed = value.trim();
    setInlineTextEdit(null);
    if (!trimmed) return;

    const baseStyle =
      layerId
        ? doc.layers.find((l) => l.id === layerId)?.text ?? defaultTextStyle
        : defaultTextStyle;

    if (isMask) {
      const tmp = document.createElement('canvas');
      tmp.width = doc.width;
      tmp.height = doc.height;
      const ctx = tmp.getContext('2d')!;
      ctx.save();
      ctx.translate(x, y);
      drawTextOnContext(
        ctx,
        {
          ...baseStyle,
          text: trimmed,
          orientation: vertical ? 'vertical' : baseStyle.orientation,
          color: '#FFFFFF',
          gradientEnabled: false,
        },
        doc.paths
      );
      ctx.restore();
      const img = ctx.getImageData(0, 0, doc.width, doc.height);
      const maskData = new Uint8ClampedArray(doc.width * doc.height);
      for (let i = 0; i < maskData.length; i++) maskData[i] = img.data[i * 4 + 3];
      const sel = featherSelection({ width: doc.width, height: doc.height, data: maskData, bounds: null }, 1);
      onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }), 'Text Mask Selection');
      return;
    }

    if (layerId) {
      onUpdateDocument(
        (d) => ({
          ...d,
          layers: d.layers.map((l) =>
            l.id === layerId && l.text
              ? { ...l, name: trimmed.slice(0, 22), text: { ...l.text, text: trimmed } }
              : l
          ),
        }),
        'Edit Text'
      );
    } else {
      const newLayer: Layer = {
        id: `layer_text_${Date.now()}`,
        name: trimmed.slice(0, 22),
        type: 'text',
        visible: true,
        locked: false,
        opacity: 100,
        fillOpacity: 100,
        blendMode: 'normal',
        parentId: null,
        clippingMask: false,
        transform: { ...defaultTransform(), x: Math.round(x), y: Math.round(y) },
        text: {
          ...baseStyle,
          text: trimmed,
          orientation: vertical ? 'vertical' : baseStyle.orientation,
        },
        styles: {},
      };
      onUpdateDocument(
        (d) => ({ ...d, layers: [...d.layers, newLayer], activeLayerId: newLayer.id }),
        'Add Text Layer'
      );
    }
  };

  useEffect(() => {
    onEditingTextChange?.(Boolean(inlineTextEdit));
  }, [inlineTextEdit, onEditingTextChange]);

  const commitInlineTextRef = useRef(commitInlineText);
  commitInlineTextRef.current = commitInlineText;
  const lastTextCommitSeqRef = useRef(textCommitSignal?.seq ?? 0);
  useEffect(() => {
    if (!textCommitSignal || textCommitSignal.seq === lastTextCommitSeqRef.current) return;
    lastTextCommitSeqRef.current = textCommitSignal.seq;
    if (textCommitSignal.action === 'commit') {
      commitInlineTextRef.current();
    } else {
      setInlineTextEdit(null);
    }
  }, [textCommitSignal]);

  const computeConstrainedRect = (
    sx: number,
    sy: number,
    px: number,
    py: number,
    shiftKey: boolean,
    altKey: boolean
  ): { x: number; y: number; w: number; h: number } => {
    const aspectMap: Record<string, number> = {
      '1:1': 1,
      '4:5': 4 / 5,
      '4:3': 4 / 3,
      '3:2': 3 / 2,
      '16:9': 16 / 9,
    };
    const isCropTool = activeTool === 'crop' || activeTool === 'perspective-crop';
    const ratio = isCropTool
      ? shiftKey
        ? 1
        : aspectMap[toolOptions.cropAspect] ?? null
      : shiftKey
      ? 1
      : null;

    let dx = px - sx;
    let dy = py - sy;

    if (ratio && ratio > 0) {
      const signX = dx >= 0 ? 1 : -1;
      const signY = dy >= 0 ? 1 : -1;
      const absW = Math.abs(dx);
      const absH = Math.abs(dy);
      if (absW / ratio >= absH) {
        dy = signY * (absW / ratio);
      } else {
        dx = signX * (absH * ratio);
      }
    }

    if (altKey) {
      const hw = Math.abs(dx);
      const hh = Math.abs(dy);
      return { x: sx - hw, y: sy - hh, w: hw * 2, h: hh * 2 };
    }

    const x = dx >= 0 ? sx : sx + dx;
    const y = dy >= 0 ? sy : sy + dy;
    return { x, y, w: Math.abs(dx), h: Math.abs(dy) };
  };

  const showTransformOverlay =
    activeLayer &&
    (freeTransformActive || (activeTool === 'move' && toolOptions.showTransformControls));
  const activeBounds = activeLayer ? getLayerBounds(activeLayer, doc.width, doc.height) : null;

  useLayoutEffect(() => {
    if (!transformBoxGroupRef.current || !activeLayer || !activeBounds) return;
    if (isDraggingRef.current || nudgeSessionRef.current || transformDragCacheRef.current) return;
    const cx = activeBounds.x + activeBounds.width / 2;
    const cy = activeBounds.y + activeBounds.height / 2;
    transformBoxGroupRef.current.setAttribute(
      'transform',
      `rotate(${activeLayer.transform.rotation} ${cx} ${cy})`
    );
  });

  const startTransformHandle = (handle: TransformHandle, e: React.PointerEvent) => {
    e.stopPropagation();
    if (!activeLayer || activeLayer.locked || activeLayer.lockedPosition || !activeBounds) return;
    const rawPt = clientToCanvas(e.clientX, e.clientY);
    startPtRef.current = rawPt;
    dragModeRef.current = {
      kind: 'transform',
      handle,
      layerSnapshot: activeLayer,
      init: { ...activeLayer.transform },
      bounds: activeBounds,
    };
    beginTransformDragCache(activeLayer, activeBounds);
    setIsDragging(true);
  };

  const startCropHandle = (handle: CropHandle, e: React.PointerEvent) => {
    e.stopPropagation();
    if (!cropPending) return;
    const rawPt = clientToCanvas(e.clientX, e.clientY);
    startPtRef.current = rawPt;
    dragModeRef.current = {
      kind: 'crop-adjust',
      handle,
      initRect: { ...cropPending },
    };
    setIsDragging(true);
  };

  const getCompositedPixelBuffer = (): PixelBuffer | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const cached = cachedCompositeReadbackRef.current;
    if (cached && cached.gen === compositeGenRef.current && cached.buf.width === doc.width && cached.buf.height === doc.height) {
      return cached.buf;
    }
    if (!readbackCanvasRef.current) {
      readbackCanvasRef.current = document.createElement('canvas');
    }
    const rb = readbackCanvasRef.current;
    if (rb.width !== doc.width) rb.width = doc.width;
    if (rb.height !== doc.height) rb.height = doc.height;
    const ctx = rb.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, doc.width, doc.height);
    ctx.drawImage(canvas, 0, 0);
    const img = ctx.getImageData(0, 0, doc.width, doc.height);
    const buf: PixelBuffer = { width: doc.width, height: doc.height, data: img.data };
    cachedCompositeReadbackRef.current = { gen: compositeGenRef.current, buf };
    return buf;
  };

  const updateDragOverlayDom = () => {
    const group = dragOverlayGroupRef.current;
    const rect = dragPreviewRectRef.current;
    if (!group) return;
    if (!rect) {
      group.setAttribute('display', 'none');
      return;
    }
    group.setAttribute('display', 'inline');
    const curZoom = Math.max(0.05, docRef.current.zoom || 1);
    const lineSnap = linePreviewRef.current;
    const isLine = activeTool === 'shape-line' && lineSnap;
    const isEllipse = activeTool === 'marquee-ellipse' || activeTool === 'shape-ellipse';
    const isCustom = activeTool === 'shape-custom';

    if (dragLineGroupRef.current) dragLineGroupRef.current.setAttribute('display', isLine ? 'inline' : 'none');
    if (dragEllipseGroupRef.current) dragEllipseGroupRef.current.setAttribute('display', !isLine && isEllipse ? 'inline' : 'none');
    if (dragCustomGroupRef.current) dragCustomGroupRef.current.setAttribute('display', !isLine && !isEllipse && isCustom ? 'inline' : 'none');
    if (dragBoxGroupRef.current) dragBoxGroupRef.current.setAttribute('display', !isLine && !isEllipse && !isCustom ? 'inline' : 'none');

    if (isLine && lineSnap && dragLineBackRef.current && dragLineFrontRef.current) {
      for (const el of [dragLineBackRef.current, dragLineFrontRef.current]) {
        el.setAttribute('x1', String(lineSnap.x0));
        el.setAttribute('y1', String(lineSnap.y0));
        el.setAttribute('x2', String(lineSnap.x1));
        el.setAttribute('y2', String(lineSnap.y1));
      }
      dragLineBackRef.current.setAttribute('stroke-width', String(Math.max(3, toolOptions.shapeStrokeWidth + 1.5)));
      dragLineFrontRef.current.setAttribute('stroke', toolOptions.shapeStrokeColor);
      dragLineFrontRef.current.setAttribute('stroke-width', String(Math.max(2, toolOptions.shapeStrokeWidth)));
    } else if (isEllipse && dragEllipseBackRef.current && dragEllipseDashRef.current) {
      const cx = String(rect.x + rect.w / 2);
      const cy = String(rect.y + rect.h / 2);
      const rx = String(Math.max(1, rect.w / 2));
      const ry = String(Math.max(1, rect.h / 2));
      for (const el of [dragEllipseBackRef.current, dragEllipseDashRef.current]) {
        el.setAttribute('cx', cx);
        el.setAttribute('cy', cy);
        el.setAttribute('rx', rx);
        el.setAttribute('ry', ry);
      }
      dragEllipseBackRef.current.setAttribute('stroke-width', String(2.5 / curZoom));
      dragEllipseDashRef.current.setAttribute('stroke-width', String(1.25 / curZoom));
      dragEllipseDashRef.current.setAttribute('stroke-dasharray', `${5 / curZoom} ${4 / curZoom}`);
    } else if (isCustom && dragCustomGroupRef.current && dragCustomBackRef.current && dragCustomDashRef.current) {
      const preset = getCustomShapeById(toolOptions.customShapeId);
      dragCustomGroupRef.current.setAttribute('x', String(rect.x));
      dragCustomGroupRef.current.setAttribute('y', String(rect.y));
      dragCustomGroupRef.current.setAttribute('width', String(Math.max(1, rect.w)));
      dragCustomGroupRef.current.setAttribute('height', String(Math.max(1, rect.h)));
      dragCustomBackRef.current.setAttribute('d', preset.svgPath);
      dragCustomBackRef.current.setAttribute('fill', toolOptions.shapeFillColor);
      dragCustomBackRef.current.setAttribute('fill-rule', preset.fillRule ?? 'evenodd');
      dragCustomBackRef.current.setAttribute('stroke-width', String(2.5 / curZoom));
      dragCustomDashRef.current.setAttribute('d', preset.svgPath);
      dragCustomDashRef.current.setAttribute('stroke-width', String(1.25 / curZoom));
      dragCustomDashRef.current.setAttribute('stroke-dasharray', `${5 / curZoom} ${4 / curZoom}`);
    } else if (dragRectBackRef.current && dragRectDashRef.current) {
      for (const el of [dragRectBackRef.current, dragRectDashRef.current]) {
        el.setAttribute('x', String(rect.x));
        el.setAttribute('y', String(rect.y));
        el.setAttribute('width', String(rect.w));
        el.setAttribute('height', String(rect.h));
      }
      dragRectBackRef.current.setAttribute('stroke-width', String(2.5 / curZoom));
      dragRectDashRef.current.setAttribute('stroke-width', String(1.25 / curZoom));
      dragRectDashRef.current.setAttribute('stroke-dasharray', `${5 / curZoom} ${4 / curZoom}`);
    }

    if (dragDimGroupRef.current && dragDimTextRef.current) {
      if (rect.w > 2) {
        dragDimGroupRef.current.setAttribute('display', 'inline');
        dragDimGroupRef.current.setAttribute(
          'transform',
          `translate(${rect.x + rect.w + 8 / curZoom}, ${rect.y + rect.h + 8 / curZoom}) scale(${1 / curZoom})`
        );
        dragDimTextRef.current.textContent = `${Math.round(rect.w)} × ${Math.round(rect.h)} px`;
      } else {
        dragDimGroupRef.current.setAttribute('display', 'none');
      }
    }
  };

  const updateGradientOverlayDom = () => {
    const group = gradientOverlayGroupRef.current;
    const gl = gradientLineRef.current;
    if (!group) return;
    if (!gl) {
      group.setAttribute('display', 'none');
      return;
    }
    group.setAttribute('display', 'inline');
    const curZoom = Math.max(0.05, docRef.current.zoom || 1);
    if (gradLineBackRef.current && gradLineFrontRef.current) {
      for (const el of [gradLineBackRef.current, gradLineFrontRef.current]) {
        el.setAttribute('x1', String(gl.x0));
        el.setAttribute('y1', String(gl.y0));
        el.setAttribute('x2', String(gl.x1));
        el.setAttribute('y2', String(gl.y1));
      }
      gradLineBackRef.current.setAttribute('stroke-width', String(3.5 / curZoom));
      gradLineFrontRef.current.setAttribute('stroke-width', String(1.6 / curZoom));
    }
    if (gradStartDotRef.current) {
      gradStartDotRef.current.setAttribute('cx', String(gl.x0));
      gradStartDotRef.current.setAttribute('cy', String(gl.y0));
      gradStartDotRef.current.setAttribute('r', String(4.2 / curZoom));
      gradStartDotRef.current.setAttribute('stroke-width', String(1.2 / curZoom));
    }
    if (gradEndDotRef.current) {
      gradEndDotRef.current.setAttribute('cx', String(gl.x1));
      gradEndDotRef.current.setAttribute('cy', String(gl.y1));
      gradEndDotRef.current.setAttribute('r', String(4.2 / curZoom));
      gradEndDotRef.current.setAttribute('stroke-width', String(1.2 / curZoom));
    }
  };

  const resolveEditableBuffer = (kind: 'paint' | 'edit') => {
    if (activeLayer && !activeLayer.locked) {
      if ((activeLayer.editingMask || activeLayer.type === 'adjustment' || activeLayer.type === 'fill') && activeLayer.mask) {
        return {
          layerId: activeLayer.id,
          buffer: activeLayer.mask,
          isMask: true,
          offsetX: 0,
          offsetY: 0,
          transform: null as Layer['transform'] | null,
          lockedPixels: false,
        };
      }
      if (activeLayer.pixels) {
        return {
          layerId: activeLayer.id,
          buffer: activeLayer.pixels,
          isMask: false,
          offsetX: activeLayer.transform.x,
          offsetY: activeLayer.transform.y,
          transform: activeLayer.transform,
          lockedPixels: Boolean(activeLayer.lockedPixels),
        };
      }
    }
    const ensured = onEnsureEditableLayer ? onEnsureEditableLayer(kind) : null;
    if (!ensured) return null;
    return {
      ...ensured,
      transform: null as Layer['transform'] | null,
      lockedPixels: false,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    flushNudgeSession();
    setContextMenu(null);
    if (inlineTextEdit) {
      commitInlineText();
    }
    if (e.button === 2) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);

    const rawPt = clientToCanvas(e.clientX, e.clientY);
    const pt = snapPoint(rawPt.x, rawPt.y);
    startPtRef.current = pt;
    lastPtRef.current = pt;

    // Navigation tools or Spacebar pan
    if (spacePressed || activeTool === 'hand' || e.button === 1) {
      dragModeRef.current = { kind: 'pan', initPanX: doc.panX, initPanY: doc.panY };
      startPtRef.current = { x: e.clientX, y: e.clientY };
      setIsDragging(true);
      return;
    }

    if (activeTool === 'rotate-view') {
      dragModeRef.current = { kind: 'rotate-view', initRot: doc.rotation };
      startPtRef.current = { x: e.clientX, y: e.clientY };
      setIsDragging(true);
      return;
    }

    if (activeTool === 'zoom') {
      dragModeRef.current = { kind: 'scrub-zoom', initZoom: doc.zoom, moved: false };
      startPtRef.current = { x: e.clientX, y: e.clientY };
      setIsDragging(true);
      return;
    }

    // Alt+Click quick Eyedropper or explicit Eyedropper tool (supports continuous drag sampling)
    if (
      activeTool === 'eyedropper' ||
      (e.altKey && ['brush', 'pencil', 'gradient', 'paint-bucket', 'color-replace', 'mixer-brush'].includes(activeTool))
    ) {
      const sampled = sampleCanvasPixel(pt.x, pt.y);
      if (sampled) onSampleColor(rgbToHex({ r: sampled.r, g: sampled.g, b: sampled.b }));
      dragModeRef.current = { kind: 'eyedropper' };
      setIsDragging(true);
      return;
    }

    // Slice Select tool: pick & drag export slices
    if (activeTool === 'slice-select') {
      const hitSlice = [...doc.slices].reverse().find(
        (s) => pt.x >= s.x && pt.x <= s.x + s.width && pt.y >= s.y && pt.y <= s.y + s.height
      );
      if (hitSlice) {
        setSelectedSliceId(hitSlice.id);
        dragModeRef.current = { kind: 'slice-move', sliceId: hitSlice.id, init: { x: hitSlice.x, y: hitSlice.y } };
        setIsDragging(true);
      } else {
        setSelectedSliceId(null);
      }
      return;
    }

    // Move or Free Transform
    if (activeTool === 'move' || freeTransformActive) {
      let targetLayer = activeLayer;
      let resolvedGroupId: string | null = targetLayer?.type === 'group' ? targetLayer.id : null;
      if (activeTool === 'move' && toolOptions.autoSelectLayer && !freeTransformActive) {
        const hit = hitTestLayerAtPoint(doc, pt.x, pt.y);
        if (hit) {
          if (toolOptions.autoSelectTarget === 'group' && hit.parentId) {
            resolvedGroupId = hit.parentId;
            const grp = doc.layers.find((l) => l.id === hit.parentId) ?? hit;
            targetLayer = grp;
            if (grp.id !== doc.activeLayerId) {
              onUpdateDocument((d) => ({ ...d, activeLayerId: grp.id }));
            }
          } else {
            targetLayer = hit;
            if (hit.id !== doc.activeLayerId) {
              onUpdateDocument((d) => ({ ...d, activeLayerId: hit.id }));
            }
          }
        }
      } else if (activeTool === 'move' && toolOptions.autoSelectTarget === 'group' && targetLayer?.parentId) {
        resolvedGroupId = targetLayer.parentId;
      }

      if (!targetLayer || targetLayer.locked || targetLayer.lockedPosition) return;

      const groupChildren = resolvedGroupId
        ? doc.layers.filter((l) => l.parentId === resolvedGroupId && !l.locked && !l.lockedPosition)
        : [];
      const groupIds = groupChildren.length > 0 ? [resolvedGroupId!, ...groupChildren.map((c) => c.id)] : undefined;
      const groupInits: Record<string, Layer['transform']> | undefined = groupIds
        ? Object.fromEntries(
            doc.layers
              .filter((l) => groupIds.includes(l.id))
              .map((l) => [l.id, { ...l.transform }])
          )
        : undefined;

      const bounds = getLayerBounds(targetLayer, doc.width, doc.height);
      dragModeRef.current = {
        kind: 'transform',
        handle: e.shiftKey && freeTransformActive ? 'rotate' : 'move',
        layerSnapshot: targetLayer,
        init: { ...targetLayer.transform },
        bounds,
        groupIds,
        groupInits,
      };
      beginTransformDragCache(targetLayer, bounds, groupIds);
      isDraggingRef.current = true;
      setIsDragging(true);
      return;
    }

    // Inline On-Canvas Type Editing (click existing text layer edits & selects it, otherwise creates new)
    if (activeTool === 'type-horizontal' || activeTool === 'type-vertical' || activeTool === 'type-mask') {
      const hitText = activeTool !== 'type-mask' ? hitTestLayerAtPoint(doc, pt.x, pt.y) : null;
      if (hitText && hitText.type === 'text' && hitText.text) {
        if (hitText.id !== doc.activeLayerId) {
          onUpdateDocument((d) => ({ ...d, activeLayerId: hitText.id }));
        }
        setInlineTextEdit({
          layerId: hitText.id,
          x: hitText.transform.x,
          y: hitText.transform.y,
          value: hitText.text.text,
          isMask: false,
          vertical: hitText.text.orientation === 'vertical',
        });
      } else {
        setInlineTextEdit({
          layerId: null,
          x: Math.max(8, Math.round(pt.x)),
          y: Math.max(8, Math.round(pt.y)),
          value: '',
          isMask: activeTool === 'type-mask',
          vertical: activeTool === 'type-vertical' || defaultTextStyle.orientation === 'vertical',
        });
      }
      return;
    }

    // Pen & Vector Path Tools (split accurately per Photoshop tool behavior)
    if (['pen', 'curvature-pen', 'add-anchor', 'delete-anchor', 'convert-point', 'path-select', 'direct-select'].includes(activeTool)) {
      const activePath = doc.paths.find((p) => p.id === doc.activePathId);

      if (activeTool === 'path-select') {
        const threshold = Math.max(8, 12 / Math.max(0.1, doc.zoom));
        // Hit-test all vector paths (topmost first)
        for (let i = doc.paths.length - 1; i >= 0; i--) {
          const candidate = doc.paths[i];
          if (hitTestPathInteriorOrStroke(pt.x, pt.y, candidate.points, candidate.closed, threshold)) {
            setSelectedAnchor(null);
            if (doc.activePathId !== candidate.id) {
              onUpdateDocument((d) => ({ ...d, activePathId: candidate.id }));
            }
            dragModeRef.current = {
              kind: 'path-move',
              pathId: candidate.id,
              initPoints: candidate.points.map((p) => ({ ...p })),
            };
            setIsDragging(true);
            return;
          }
        }
        // Fallback: select and move shape layers like Photoshop's Path Selection tool
        const shapeHit = hitTestAllLayersAtPoint(doc, pt.x, pt.y).find((l) => l.type === 'shape' && !l.locked);
        if (shapeHit) {
          setSelectedAnchor(null);
          onUpdateDocument((d) => ({ ...d, activeLayerId: shapeHit.id }));
          const shapeBounds = getLayerBounds(shapeHit, doc.width, doc.height);
          dragModeRef.current = {
            kind: 'shape-move',
            layerId: shapeHit.id,
            initX: shapeHit.transform.x,
            initY: shapeHit.transform.y,
          };
          beginTransformDragCache(shapeHit, shapeBounds);
          isDraggingRef.current = true;
          setIsDragging(true);
          return;
        }
        setSelectedAnchor(null);
        return;
      }

      if (activeTool === 'direct-select') {
        const handleThresh = Math.max(6, 12 / Math.max(0.1, doc.zoom));
        const anchorThresh = Math.max(8, 14 / Math.max(0.1, doc.zoom));
        const segThresh = Math.max(6, 10 / Math.max(0.1, doc.zoom));
        const orderedPaths = activePath
          ? [activePath, ...doc.paths.filter((p) => p.id !== activePath.id).reverse()]
          : [...doc.paths].reverse();

        for (const p of orderedPaths) {
          if (p.points.length === 0) continue;
          // 1. Check Bezier tangent handles first on active path
          if (p.id === activePath?.id) {
            for (let i = 0; i < p.points.length; i++) {
              const ap = p.points[i];
              if (ap.inX !== ap.x || ap.inY !== ap.y) {
                if (Math.hypot(ap.inX - pt.x, ap.inY - pt.y) <= handleThresh) {
                  setSelectedAnchor({ pathId: p.id, idx: i });
                  dragModeRef.current = {
                    kind: 'anchor-handle',
                    pathId: p.id,
                    idx: i,
                    which: 'in',
                    initPoints: p.points.map((pt0) => ({ ...pt0 })),
                  };
                  setIsDragging(true);
                  return;
                }
              }
              if (ap.outX !== ap.x || ap.outY !== ap.y) {
                if (Math.hypot(ap.outX - pt.x, ap.outY - pt.y) <= handleThresh) {
                  setSelectedAnchor({ pathId: p.id, idx: i });
                  dragModeRef.current = {
                    kind: 'anchor-handle',
                    pathId: p.id,
                    idx: i,
                    which: 'out',
                    initPoints: p.points.map((pt0) => ({ ...pt0 })),
                  };
                  setIsDragging(true);
                  return;
                }
              }
            }
          }

          // 2. Check anchor points
          let closestIdx = -1;
          let minDist = anchorThresh;
          p.points.forEach((ap, i) => {
            const d = Math.hypot(ap.x - pt.x, ap.y - pt.y);
            if (d < minDist) {
              minDist = d;
              closestIdx = i;
            }
          });
          if (closestIdx >= 0) {
            if (doc.activePathId !== p.id) {
              onUpdateDocument((d) => ({ ...d, activePathId: p.id }));
            }
            setSelectedAnchor({ pathId: p.id, idx: closestIdx });
            dragModeRef.current = {
              kind: 'anchor-move',
              pathId: p.id,
              idx: closestIdx,
              initPoints: p.points.map((pt0) => ({ ...pt0 })),
            };
            setIsDragging(true);
            return;
          }

          // 3. Check curve segments (drags both endpoints of clicked segment)
          const segCount = p.closed && p.points.length > 2 ? p.points.length : p.points.length - 1;
          for (let i = 0; i < segCount; i++) {
            const idxA = i;
            const idxB = (i + 1) % p.points.length;
            if (distPointToCubic(pt.x, pt.y, p.points[idxA], p.points[idxB]) <= segThresh) {
              if (doc.activePathId !== p.id) {
                onUpdateDocument((d) => ({ ...d, activePathId: p.id }));
              }
              setSelectedAnchor(null);
              dragModeRef.current = {
                kind: 'segment-move',
                pathId: p.id,
                idxA,
                idxB,
                initPoints: p.points.map((pt0) => ({ ...pt0 })),
              };
              setIsDragging(true);
              return;
            }
          }
        }
        setSelectedAnchor(null);
        return;
      }

      if (activeTool === 'delete-anchor') {
        if (activePath && activePath.points.length > 1) {
          let closestIdx = -1;
          let minDist = 24;
          activePath.points.forEach((ap, i) => {
            const d = Math.hypot(ap.x - pt.x, ap.y - pt.y);
            if (d < minDist) {
              minDist = d;
              closestIdx = i;
            }
          });
          if (closestIdx >= 0) {
            onUpdateDocument(
              (d) => ({
                ...d,
                paths: d.paths.map((p) =>
                  p.id === activePath.id ? { ...p, points: p.points.filter((_, i) => i !== closestIdx) } : p
                ),
              }),
              'Delete Anchor Point'
            );
          }
        }
        return;
      }

      if (activeTool === 'add-anchor') {
        if (activePath && activePath.points.length >= 2) {
          let bestIdx = activePath.points.length - 1;
          let bestDist = Infinity;
          for (let i = 0; i < activePath.points.length - 1; i++) {
            const a = activePath.points[i];
            const b = activePath.points[i + 1];
            const segD = distPointToSegment(pt.x, pt.y, a.x, a.y, b.x, b.y);
            if (segD < bestDist) {
              bestDist = segD;
              bestIdx = i;
            }
          }
          const inserted: AnchorPoint = { x: pt.x, y: pt.y, inX: pt.x, inY: pt.y, outX: pt.x, outY: pt.y };
          onUpdateDocument(
            (d) => ({
              ...d,
              paths: d.paths.map((p) => {
                if (p.id !== activePath.id) return p;
                const nextPts = [...p.points];
                nextPts.splice(bestIdx + 1, 0, inserted);
                return { ...p, points: nextPts };
              }),
            }),
            'Insert Path Anchor'
          );
        }
        return;
      }

      if (activeTool === 'convert-point') {
        if (activePath && activePath.points.length > 0) {
          let closestIdx = -1;
          let minDist = 24;
          activePath.points.forEach((ap, i) => {
            const d = Math.hypot(ap.x - pt.x, ap.y - pt.y);
            if (d < minDist) {
              minDist = d;
              closestIdx = i;
            }
          });
          if (closestIdx >= 0) {
            onUpdateDocument(
              (d) => ({
                ...d,
                paths: d.paths.map((p) => {
                  if (p.id !== activePath.id) return p;
                  const nextPts = p.points.map((ap, i) => {
                    if (i !== closestIdx) return ap;
                    const hasHandles = Math.hypot(ap.outX - ap.x, ap.outY - ap.y) > 2;
                    return hasHandles
                      ? { ...ap, inX: ap.x, inY: ap.y, outX: ap.x, outY: ap.y }
                      : { ...ap, inX: ap.x - 32, inY: ap.y, outX: ap.x + 32, outY: ap.y };
                  });
                  return { ...p, points: nextPts };
                }),
              }),
              'Convert Point'
            );
            dragModeRef.current = { kind: 'pen-handle', pathId: activePath.id, pointIdx: closestIdx };
            setIsDragging(true);
          }
        }
        return;
      }

      // Pen or Curvature Pen: close path if clicking near first anchor
      if (activePath && !activePath.closed && activePath.points.length >= 3) {
        const first = activePath.points[0];
        if (Math.hypot(first.x - pt.x, first.y - pt.y) < 14 / Math.max(0.25, doc.zoom)) {
          onUpdateDocument(
            (d) => ({
              ...d,
              paths: d.paths.map((p) => (p.id === activePath.id ? { ...p, closed: true } : p)),
            }),
            'Close Vector Path'
          );
          return;
        }
      }

      const newPt: AnchorPoint = {
        x: pt.x,
        y: pt.y,
        inX: pt.x - (activeTool === 'curvature-pen' ? 28 : 0),
        inY: pt.y,
        outX: pt.x + (activeTool === 'curvature-pen' ? 28 : 0),
        outY: pt.y,
      };

      if (!activePath || activePath.closed) {
        const pathId = `path_${Date.now()}`;
        onUpdateDocument(
          (d) => ({
            ...d,
            paths: [...d.paths, { id: pathId, name: `Path ${d.paths.length + 1}`, points: [newPt], closed: false }],
            activePathId: pathId,
          }),
          'Start Vector Path'
        );
        if (activeTool === 'pen') {
          dragModeRef.current = { kind: 'pen-handle', pathId, pointIdx: 0 };
          setIsDragging(true);
        }
      } else {
        const nextIndex = activePath.points.length;
        onUpdateDocument(
          (d) => ({
            ...d,
            paths: d.paths.map((p) => (p.id === activePath.id ? { ...p, points: [...p.points, newPt] } : p)),
          }),
          'Add Path Anchor'
        );
        if (activeTool === 'pen') {
          dragModeRef.current = { kind: 'pen-handle', pathId: activePath.id, pointIdx: nextIndex };
          setIsDragging(true);
        }
      }
      return;
    }

    // Polygonal & Magnetic Lasso click plotting
    if (activeTool === 'lasso-poly' || activeTool === 'lasso-magnetic') {
      let plotPt = pt;
      if (activeTool === 'lasso-magnetic') {
        const compBuf = getCompositedPixelBuffer();
        if (compBuf) plotPt = snapToNearestEdge(compBuf, pt.x, pt.y, 12);
      }
      if (polyPoints.length >= 3 && Math.hypot(polyPoints[0].x - plotPt.x, polyPoints[0].y - plotPt.y) < 14 / Math.max(0.25, doc.zoom)) {
        let sel = createPolygonSelection(doc.width, doc.height, polyPoints, toolOptions.selectionMode, doc.selection);
        if (toolOptions.feather > 0) sel = featherSelection(sel, toolOptions.feather);
        setPolyPoints([]);
        onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }), 'Lasso Selection');
        return;
      }
      setPolyPoints((prev) => [...prev, plotPt]);
      return;
    }

    // Single Row / Single Column Marquee
    if (activeTool === 'marquee-row' || activeTool === 'marquee-col') {
      const sel =
        activeTool === 'marquee-row'
          ? createRectSelection(doc.width, doc.height, 0, Math.round(pt.y), doc.width, 1, toolOptions.selectionMode, doc.selection)
          : createRectSelection(doc.width, doc.height, Math.round(pt.x), 0, 1, doc.height, toolOptions.selectionMode, doc.selection);
      onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }), 'Row/Col Selection');
      return;
    }

    // Magic Wand / Quick Select (always uses composited document buffer for accurate coordinates)
    if (activeTool === 'magic-wand' || activeTool === 'quick-select') {
      const compBuf = getCompositedPixelBuffer();
      if (!compBuf) return;
      let sel = magicWandSelect(
        compBuf,
        pt.x,
        pt.y,
        toolOptions.tolerance,
        toolOptions.contiguous,
        activeTool === 'quick-select' && toolOptions.selectionMode === 'replace' ? 'add' : toolOptions.selectionMode,
        doc.selection
      );
      if (toolOptions.feather > 0) sel = featherSelection(sel, toolOptions.feather);
      onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }), activeTool === 'quick-select' ? 'Quick Selection' : 'Magic Wand Selection');
      if (activeTool === 'quick-select') {
        dragModeRef.current = { kind: 'quick-select', buf: compBuf };
        setIsDragging(true);
      }
      return;
    }

    // Paint Bucket & Magic Eraser
    if (activeTool === 'paint-bucket' || activeTool === 'magic-eraser') {
      const isMagicEraser = activeTool === 'magic-eraser';
      const resolved = resolveEditableBuffer(isMagicEraser ? 'edit' : 'paint');
      if (!resolved) return;
      const buf = clonePixelBuffer(resolved.buffer);
      const localPt = mapCanvasToWorkingLocal(
        pt.x,
        pt.y,
        buf.width,
        buf.height,
        resolved.offsetX,
        resolved.offsetY,
        resolved.isMask,
        resolved.transform
      );
      const sampleAll = isMagicEraser ? toolOptions.magicEraserSampleAllLayers : toolOptions.paintBucketAllLayers;
      const sampleBuf = sampleAll && !resolved.isMask ? getCompositedPixelBuffer() : null;
      floodFillBuffer(
        buf,
        localPt.x,
        localPt.y,
        foregroundColor,
        toolOptions.tolerance,
        isMagicEraser,
        doc.selection,
        resolved.offsetX,
        resolved.offsetY,
        isMagicEraser
          ? {
              contiguous: toolOptions.contiguous,
              antiAlias: toolOptions.magicEraserAntiAlias,
              opacity: toolOptions.magicEraserOpacity,
              maskOnly: resolved.isMask,
              lockedPixels: resolved.lockedPixels,
              sampleBuffer: sampleBuf,
              sampleOffsetX: resolved.offsetX,
              sampleOffsetY: resolved.offsetY,
            }
          : {
              contiguous: toolOptions.contiguous,
              antiAlias: toolOptions.paintBucketAntiAlias,
              opacity: toolOptions.paintBucketOpacity,
              maskOnly: resolved.isMask,
              lockedPixels: resolved.lockedPixels,
              sampleBuffer: sampleBuf,
              sampleOffsetX: resolved.offsetX,
              sampleOffsetY: resolved.offsetY,
            }
      );
      onCommitPixelEdit(resolved.layerId, buf, resolved.isMask, isMagicEraser ? 'Magic Eraser' : 'Paint Bucket Fill');
      return;
    }

    // Clone Stamp / Healing Brush Alt+Click source set
    if ((activeTool === 'clone-stamp' || activeTool === 'heal-brush') && e.altKey) {
      setCloneOrigin({ x: pt.x, y: pt.y });
      return;
    }

    isDraggingRef.current = true;
    setIsDragging(true);

    if (activeTool === 'lasso' || activeTool === 'freeform-pen') {
      dragModeRef.current = { kind: 'lasso' };
      setPolyPoints([pt]);
      return;
    }

    if (activeTool === 'patch') {
      dragModeRef.current = { kind: 'patch-lasso' };
      setPolyPoints([pt]);
      return;
    }

    if (activeTool === 'crop' && toolOptions.straightenMode) {
      dragModeRef.current = { kind: 'straighten' };
      setStraightenLine({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y });
      return;
    }

    if (['marquee-rect', 'marquee-ellipse', 'object-select', 'crop', 'perspective-crop', 'slice'].includes(activeTool) || activeTool.startsWith('shape-')) {
      dragModeRef.current = { kind: 'draw-rect' };
      dragPreviewRectRef.current = { x: pt.x, y: pt.y, w: 0, h: 0 };
      linePreviewRef.current = activeTool === 'shape-line' ? { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y } : null;
      updateDragOverlayDom();
      return;
    }

    if (activeTool === 'gradient') {
      dragModeRef.current = { kind: 'gradient' };
      gradientLineRef.current = { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
      updateGradientOverlayDom();
      return;
    }

    // Pixel Brush / Retouch / Eraser tools (auto-creates or rasterizes layer if needed)
    const isPaintMode = ['brush', 'pencil', 'color-replace', 'mixer-brush', 'pattern-stamp'].includes(activeTool);
    const resolved = resolveEditableBuffer(isPaintMode ? 'paint' : 'edit');
    if (!resolved) {
      setIsDragging(false);
      return;
    }

    smoothedPtRef.current = pt;
    dragModeRef.current = { kind: 'brush' };
    const workBuf = clonePixelBuffer(resolved.buffer);
    workingBufferRef.current = workBuf;
    workingSourceRef.current = resolved.buffer;
    workingHistorySourceRef.current =
      activeTool === 'eraser' && toolOptions.eraseToHistory
        ? resolveHistorySource(resolved.layerId, resolved.isMask)
        : null;
    workingLayerIdRef.current = resolved.layerId;
    workingOffsetRef.current = { x: resolved.offsetX, y: resolved.offsetY };
    workingTransformRef.current = resolved.transform;
    workingIsMaskRef.current = resolved.isMask;
    strokeLockPixelsRef.current = resolved.lockedPixels;
    dirtyStrokeRectRef.current = null;

    // Pre-cache layers below & above once per stroke for 60fps GPU-blit live preview during erasing/brushing
    strokeFastBlitRef.current = null;
    const layerIdx = doc.layers.findIndex((l) => l.id === resolved.layerId);
    const targetLayerObj = layerIdx >= 0 ? doc.layers[layerIdx] : null;
    const hasEnabledLayerStyle = Boolean(
      targetLayerObj?.styles &&
        Object.values(targetLayerObj.styles).some((st) => st && typeof st === 'object' && 'enabled' in st && Boolean((st as { enabled?: boolean }).enabled))
    );
    const canTryFastBlit = Boolean(
      targetLayerObj &&
        !resolved.isMask &&
        targetLayerObj.type === 'pixel' &&
        targetLayerObj.blendMode === 'normal' &&
        !targetLayerObj.maskEnabled &&
        !targetLayerObj.vectorMask &&
        !targetLayerObj.clippingMask &&
        !hasEnabledLayerStyle &&
        (doc.colorMode ?? 'RGB') === 'RGB' &&
        !doc.softProofing
    );
    if (canTryFastBlit && targetLayerObj) {
      const splitCanvases = prepareLayerDragCanvases(doc, targetLayerObj.id);
      if (splitCanvases) {
        const activeCanvas = document.createElement('canvas');
        activeCanvas.width = workBuf.width;
        activeCanvas.height = workBuf.height;
        const actCtx = activeCanvas.getContext('2d');
        if (actCtx) {
          const activeImageData = actCtx.createImageData(workBuf.width, workBuf.height);
          activeImageData.data.set(workBuf.data);
          actCtx.putImageData(activeImageData, 0, 0);
          strokeFastBlitRef.current = {
            belowCanvas: splitCanvases.belowCanvas,
            aboveCanvas: splitCanvases.aboveCanvas,
            activeCanvas,
            activeImageData,
            opacity: (targetLayerObj.opacity / 100) * (targetLayerObj.fillOpacity / 100),
            transform: { ...targetLayerObj.transform },
          };
        }
      }
    }

    if (!strokeFastBlitRef.current && layerIdx > 0) {
      if (!belowCacheCanvasRef.current) {
        belowCacheCanvasRef.current = document.createElement('canvas');
      }
      renderDocumentToCanvas(doc, belowCacheCanvasRef.current, {
        skipColorMode: true,
        maxLayerIndex: layerIdx - 1,
      });
      belowCacheStartIndexRef.current = layerIdx;
    } else {
      belowCacheStartIndexRef.current = 0;
    }

    gpuStrokeRef.current = null;
    pendingBrushSamplesRef.current = [];
    if (brushQueueRafRef.current !== null) {
      cancelAnimationFrame(brushQueueRafRef.current);
      brushQueueRafRef.current = null;
    }
    strokeSampleCountRef.current = 1;
    if (activeStrokeTaskRef.current) {
      activeStrokeTaskRef.current.complete();
      activeStrokeTaskRef.current = null;
    }
    if (brush.size >= 400) {
      activeStrokeTaskRef.current = backgroundTaskManager.startTask(
        activeTool === 'eraser' ? 'eraser' : 'brush',
        activeTool === 'eraser' ? `Giant Eraser (${Math.round(brush.size)}px)` : `Giant Brush (${Math.round(brush.size)}px)`,
        {
          cancellable: false,
          detail: `${workBuf.width}×${workBuf.height}`,
        }
      );
    }
    if (strokeFastBlitRef.current && !resolved.isMask && !doc.selection) {
      const fast = strokeFastBlitRef.current;
      const actCtx = fast.activeCanvas.getContext('2d');
      const hasScatter = (brush.scattering?.scatter ?? 0) > 0;
      const hasJitter = (brush.shapeDynamics?.sizeJitter ?? 0) > 0 || (brush.shapeDynamics?.angleJitter ?? 0) > 0;
      const gpuMode: 'brush' | 'pencil' | 'eraser' | 'clone-stamp' | null =
        activeTool === 'clone-stamp' && !resolved.lockedPixels
          ? 'clone-stamp'
          : activeTool === 'eraser' &&
              !toolOptions.eraseToHistory &&
              (toolOptions.eraserMode === 'brush' || toolOptions.eraserMode === 'pencil' || toolOptions.eraserMode === 'block')
            ? 'eraser'
            : activeTool === 'pencil' && !hasScatter && !hasJitter
              ? 'pencil'
              : activeTool === 'brush' &&
                  brush.blendMode === 'normal' &&
                  !hasScatter &&
                  !hasJitter &&
                  !brush.texture?.enabled &&
                  !brush.dualBrush?.enabled &&
                  brush.wetness === 0 &&
                  (brush.roundness ?? 100) >= 98 &&
                  (brush.angle ?? 0) === 0
                ? 'brush'
                : null;
      if (actCtx && gpuMode) {
        const isBlock = gpuMode === 'eraser' && toolOptions.eraserMode === 'block';
        const tipCanvas = getCachedGpuTipCanvas(
          brush.size,
          brush.hardness,
          foregroundColor,
          gpuMode,
          isBlock,
          resolved.lockedPixels ? backgroundColor : undefined
        );
        let origCanvas: HTMLCanvasElement | null = null;
        let stampScratch: HTMLCanvasElement | null = null;
        let baseCanvas: HTMLCanvasElement | null = null;
        let accumCanvas: HTMLCanvasElement | null = null;
        if (gpuMode === 'clone-stamp') {
          origCanvas = document.createElement('canvas');
          origCanvas.width = workBuf.width;
          origCanvas.height = workBuf.height;
          origCanvas.getContext('2d')!.putImageData(fast.activeImageData, 0, 0);
          stampScratch = document.createElement('canvas');
          const scDim = Math.max(32, Math.min(256, Math.ceil(brush.size)));
          stampScratch.width = scDim;
          stampScratch.height = scDim;
        } else if (gpuMode === 'brush' && brush.opacity < 99 && brush.shape !== 'airbrush') {
          baseCanvas = document.createElement('canvas');
          baseCanvas.width = workBuf.width;
          baseCanvas.height = workBuf.height;
          baseCanvas.getContext('2d')!.drawImage(fast.activeCanvas, 0, 0);
          accumCanvas = document.createElement('canvas');
          accumCanvas.width = workBuf.width;
          accumCanvas.height = workBuf.height;
        }
        gpuStrokeRef.current = {
          kind: gpuMode,
          lockedPixels: resolved.lockedPixels,
          activeCtx: actCtx,
          tipCanvas,
          origCanvas,
          stampScratch,
          baseCanvas,
          accumCanvas,
          dirtyMinX: workBuf.width,
          dirtyMinY: workBuf.height,
          dirtyMaxX: 0,
          dirtyMaxY: 0,
        };
      }
    }

    const localPt = mapCanvasToWorkingLocal(
      pt.x,
      pt.y,
      workBuf.width,
      workBuf.height,
      resolved.offsetX,
      resolved.offsetY,
      resolved.isMask,
      resolved.transform
    );
    const lx = localPt.x;
    const ly = localPt.y;

    if (activeTool === 'clone-stamp' || activeTool === 'heal-brush') {
      const origin = cloneOrigin ?? { x: Math.max(0, pt.x - 40), y: Math.max(0, pt.y - 40) };
      cloneDeltaRef.current = { dx: origin.x - pt.x, dy: origin.y - pt.y };
    }

    if (gpuStrokeRef.current && stampGpuBrushSegment(lx, ly, lx, ly)) {
      scheduleLiveRedraw(workBuf, resolved.isMask);
      return;
    }

    if (activeTool === 'clone-stamp' || activeTool === 'heal-brush') {
      const origin = cloneOrigin ?? { x: Math.max(0, pt.x - 40), y: Math.max(0, pt.y - 40) };
      cloneDeltaRef.current = { dx: origin.x - pt.x, dy: origin.y - pt.y };
      if (activeTool === 'heal-brush') {
        applyHealBrush(workBuf, resolved.buffer, lx, ly, lx + cloneDeltaRef.current.dx, ly + cloneDeltaRef.current.dy, brush.size / 2, brush.opacity, brush.hardness);
      } else {
        applyCloneStamp(workBuf, resolved.buffer, lx, ly, lx + cloneDeltaRef.current.dx, ly + cloneDeltaRef.current.dy, brush.size / 2, brush.opacity, brush.hardness);
      }
      expandStrokeDirtyRect(lx, ly, brush.size / 2, workBuf);
    } else if (activeTool === 'bg-eraser') {
      const rx = Math.max(0, Math.min(workBuf.width - 1, Math.round(lx)));
      const ry = Math.max(0, Math.min(workBuf.height - 1, Math.round(ly)));
      const pIdx = (ry * workBuf.width + rx) * 4;
      const bgRgb = hexToRgb(backgroundColor);
      const fgRgb = hexToRgb(foregroundColor);
      const targetRgb =
        toolOptions.bgEraserSampling === 'background' || workBuf.data[pIdx + 3] === 0
          ? bgRgb
          : { r: workBuf.data[pIdx], g: workBuf.data[pIdx + 1], b: workBuf.data[pIdx + 2] };
      bgEraserRgbRef.current = targetRgb;
      applyBackgroundEraser(
        workBuf,
        lx,
        ly,
        brush.size / 2,
        targetRgb,
        toolOptions.tolerance,
        brush.opacity,
        brush.hardness,
        doc.selection,
        resolved.offsetX,
        resolved.offsetY,
        {
          limits: toolOptions.bgEraserLimits,
          protectForeground: toolOptions.protectForeground,
          foregroundRgb: fgRgb,
          strokeBase: resolved.buffer,
        }
      );
      expandStrokeDirtyRect(lx, ly, brush.size / 2, workBuf);
    } else if (activeTool === 'spot-heal' || activeTool === 'content-aware-remove') {
      applySpotHeal(workBuf, lx, ly, brush.size / 2);
      expandStrokeDirtyRect(lx, ly, brush.size / 2 + 6, workBuf);
    } else if (activeTool === 'red-eye') {
      applyRedEyeRemoval(workBuf, lx, ly, brush.size / 2);
      expandStrokeDirtyRect(lx, ly, brush.size / 2, workBuf);
    } else if (['dodge', 'burn', 'sponge', 'blur-tool', 'sharpen-tool', 'smudge-tool'].includes(activeTool)) {
      const modeMap: Record<string, 'dodge' | 'burn' | 'sponge' | 'blur' | 'sharpen' | 'smudge'> = {
        dodge: 'dodge',
        burn: 'burn',
        sponge: 'sponge',
        'blur-tool': 'blur',
        'sharpen-tool': 'sharpen',
        'smudge-tool': 'smudge',
      };
      const localMode = modeMap[activeTool];
      const fgRgb = hexToRgb(foregroundColor);
      if (localMode === 'smudge') {
        smudgeCarryRef.current = createSmudgeCarry(
          workBuf,
          lx,
          ly,
          brush.size / 2,
          toolOptions.smudgeFingerPainting,
          fgRgb
        );
      } else {
        smudgeCarryRef.current = null;
      }
      applyLocalToolBrush(workBuf, localMode, lx, ly, brush.size / 2, toolOptions.retouchStrength, undefined, undefined, {
        hardness: brush.hardness,
        selection: doc.selection,
        selectionOffsetX: resolved.offsetX,
        selectionOffsetY: resolved.offsetY,
        range: toolOptions.toneRange,
        spongeMode: toolOptions.spongeMode,
        fingerPainting: toolOptions.smudgeFingerPainting,
        fingerRgb: fgRgb,
        smudgeCarry: smudgeCarryRef.current,
      });
      expandStrokeDirtyRect(lx, ly, brush.size / 2 + 4, workBuf);
    } else {
      stampBrushDab(workBuf, lx, ly, brush, foregroundColor, {
        eraser: activeTool === 'eraser',
        eraserMode: activeTool === 'eraser' ? toolOptions.eraserMode : undefined,
        eraseToHistory: activeTool === 'eraser' ? toolOptions.eraseToHistory : false,
        historySource: workingHistorySourceRef.current,
        strokeBase: activeTool === 'eraser' ? resolved.buffer : null,
        lockedPixels: resolved.lockedPixels,
        backgroundHex: backgroundColor,
        pencil: activeTool === 'pencil',
        colorReplace: activeTool === 'color-replace',
        mixer: activeTool === 'mixer-brush',
        patternStamp: activeTool === 'pattern-stamp',
        pressure: e.pressure || 1,
        tiltX: e.tiltX,
        selection: doc.selection,
        selectionOffsetX: resolved.offsetX,
        selectionOffsetY: resolved.offsetY,
        maskOnly: resolved.isMask,
      });
      expandStrokeDirtyRect(lx, ly, brush.size / 2 + 2, workBuf);
    }

    scheduleLiveRedraw(workBuf, resolved.isMask);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rawPt = clientToCanvas(e.clientX, e.clientY);
    const pt = snapPoint(rawPt.x, rawPt.y);

    // Update SVG brush cursor group directly in DOM with zero React re-renders
    if (brushCursorGroupRef.current) {
      brushCursorGroupRef.current.setAttribute('transform', `translate(${pt.x}, ${pt.y})`);
      brushCursorGroupRef.current.setAttribute('opacity', '1');
    }

    const needPolyHover = (activeTool === 'lasso-poly' || activeTool === 'lasso-magnetic') && polyPoints.length > 0;
    const now = performance.now();
    const draggingNow = isDraggingRef.current || isDragging;
    const shouldSampleInfo = !draggingNow && (infoPanelOpen || activeTool === 'eyedropper') && now - lastSampleTsRef.current > 160;
    if (shouldSampleInfo) {
      lastSampleTsRef.current = now;
      const sampled = sampleCanvasPixel(pt.x, pt.y);
      onCursorMove(Math.round(pt.x), Math.round(pt.y), sampled);
    } else if (!draggingNow && infoPanelOpen) {
      onCursorMove(Math.round(pt.x), Math.round(pt.y), undefined);
    }

    if (needPolyHover) {
      pendingHoverPtRef.current = pt;
      if (hoverRafRef.current === null) {
        hoverRafRef.current = requestAnimationFrame(() => {
          hoverRafRef.current = null;
          if (pendingHoverPtRef.current) setHoverPt(pendingHoverPtRef.current);
        });
      }
    }

    // Ruler-to-Canvas drag guide is handled globally via window pointer listeners
    if (rulerDragGuideRef.current) return;

    if (!draggingNow || !startPtRef.current || !dragModeRef.current) return;
    const mode = dragModeRef.current;

    if (mode.kind === 'pan') {
      const nextPanX = Math.round(mode.initPanX + (e.clientX - startPtRef.current.x));
      const nextPanY = Math.round(mode.initPanY + (e.clientY - startPtRef.current.y));
      viewportDragResultRef.current = { panX: nextPanX, panY: nextPanY };
      scheduleDragFlush(() => {
        if (viewportWrapRef.current) {
          const d = docRef.current;
          viewportWrapRef.current.style.transform = `translate(${nextPanX}px, ${nextPanY}px) scale(${d.zoom}) rotate(${d.rotation}deg)`;
        }
      });
      return;
    }

    if (mode.kind === 'rotate-view') {
      const nextRot = (mode.initRot + (e.clientX - startPtRef.current.x) * 0.4) % 360;
      viewportDragResultRef.current = { rotation: nextRot };
      scheduleDragFlush(() => {
        if (viewportWrapRef.current) {
          const d = docRef.current;
          viewportWrapRef.current.style.transform = `translate(${d.panX}px, ${d.panY}px) scale(${d.zoom}) rotate(${nextRot}deg)`;
        }
      });
      return;
    }

    if (mode.kind === 'scrub-zoom') {
      const dx = e.clientX - startPtRef.current.x;
      if (Math.abs(dx) > 4) mode.moved = true;
      const nextZ = Number(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, mode.initZoom * Math.pow(1.005, dx))).toFixed(4));
      viewportDragResultRef.current = { zoom: nextZ };
      scheduleDragFlush(() => {
        if (viewportWrapRef.current) {
          const d = docRef.current;
          viewportWrapRef.current.style.transform = `translate(${d.panX}px, ${d.panY}px) scale(${nextZ}) rotate(${d.rotation}deg)`;
        }
      });
      return;
    }

    if (mode.kind === 'eyedropper') {
      if (now - lastSampleTsRef.current > 45) {
        lastSampleTsRef.current = now;
        const cur = sampleCanvasPixel(pt.x, pt.y);
        if (cur) onSampleColor(rgbToHex({ r: cur.r, g: cur.g, b: cur.b }));
      }
      return;
    }

    if (mode.kind === 'quick-select') {
      const px = pt.x;
      const py = pt.y;
      scheduleDragFlush(() => {
        let sel = magicWandSelect(
          mode.buf,
          px,
          py,
          toolOptions.tolerance,
          toolOptions.contiguous,
          toolOptions.selectionMode === 'subtract' ? 'subtract' : 'add',
          docRef.current.selection
        );
        if (toolOptions.feather > 0) sel = featherSelection(sel, toolOptions.feather);
        onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }));
      });
      return;
    }

    if (mode.kind === 'slice-move') {
      const dx = Math.round(pt.x - startPtRef.current.x);
      const dy = Math.round(pt.y - startPtRef.current.y);
      scheduleDragFlush(() => {
        onUpdateDocument((d) => ({
          ...d,
          slices: d.slices.map((s) =>
            s.id === mode.sliceId
              ? {
                  ...s,
                  x: Math.max(0, Math.min(d.width - s.width, mode.init.x + dx)),
                  y: Math.max(0, Math.min(d.height - s.height, mode.init.y + dy)),
                }
              : s
          ),
        }));
      });
      return;
    }

    if (mode.kind === 'pen-handle') {
      const px = pt.x;
      const py = pt.y;
      scheduleDragFlush(() => {
        onUpdateDocument((d) => ({
          ...d,
          paths: d.paths.map((p) => {
            if (p.id !== mode.pathId) return p;
            const nextPts = p.points.map((ap, i) => {
              if (i !== mode.pointIdx) return ap;
              const dx = px - ap.x;
              const dy = py - ap.y;
              return { ...ap, outX: ap.x + dx, outY: ap.y + dy, inX: ap.x - dx, inY: ap.y - dy };
            });
            return { ...p, points: nextPts };
          }),
        }));
      });
      return;
    }

    if (mode.kind === 'path-move') {
      const dx = pt.x - startPtRef.current.x;
      const dy = pt.y - startPtRef.current.y;
      scheduleDragFlush(() => {
        onUpdateDocument((d) => ({
          ...d,
          paths: d.paths.map((p) =>
            p.id === mode.pathId
              ? {
                  ...p,
                  points: mode.initPoints.map((ap) => ({
                    x: ap.x + dx,
                    y: ap.y + dy,
                    inX: ap.inX + dx,
                    inY: ap.inY + dy,
                    outX: ap.outX + dx,
                    outY: ap.outY + dy,
                  })),
                }
              : p
          ),
        }));
      });
      return;
    }

    if (mode.kind === 'anchor-move') {
      const dx = pt.x - startPtRef.current.x;
      const dy = pt.y - startPtRef.current.y;
      scheduleDragFlush(() => {
        onUpdateDocument((d) => ({
          ...d,
          paths: d.paths.map((p) =>
            p.id === mode.pathId
              ? {
                  ...p,
                  points: mode.initPoints.map((ap, i) =>
                    i === mode.idx
                      ? {
                          x: ap.x + dx,
                          y: ap.y + dy,
                          inX: ap.inX + dx,
                          inY: ap.inY + dy,
                          outX: ap.outX + dx,
                          outY: ap.outY + dy,
                        }
                      : ap
                  ),
                }
              : p
          ),
        }));
      });
      return;
    }

    if (mode.kind === 'anchor-handle') {
      const px = pt.x;
      const py = pt.y;
      const breakTangent = e.altKey;
      scheduleDragFlush(() => {
        onUpdateDocument((d) => ({
          ...d,
          paths: d.paths.map((p) => {
            if (p.id !== mode.pathId) return p;
            return {
              ...p,
              points: mode.initPoints.map((ap, i) => {
                if (i !== mode.idx) return ap;
                const vx = px - ap.x;
                const vy = py - ap.y;
                if (mode.which === 'in') {
                  if (breakTangent) return { ...ap, inX: px, inY: py };
                  const outLen = Math.hypot(ap.outX - ap.x, ap.outY - ap.y);
                  const inLen = Math.max(1e-4, Math.hypot(vx, vy));
                  const scale = outLen > 0.5 ? outLen / inLen : 1;
                  return { ...ap, inX: px, inY: py, outX: ap.x - vx * scale, outY: ap.y - vy * scale };
                } else {
                  if (breakTangent) return { ...ap, outX: px, outY: py };
                  const inLen = Math.hypot(ap.inX - ap.x, ap.inY - ap.y);
                  const outLen = Math.max(1e-4, Math.hypot(vx, vy));
                  const scale = inLen > 0.5 ? inLen / outLen : 1;
                  return { ...ap, outX: px, outY: py, inX: ap.x - vx * scale, inY: ap.y - vy * scale };
                }
              }),
            };
          }),
        }));
      });
      return;
    }

    if (mode.kind === 'segment-move') {
      const dx = pt.x - startPtRef.current.x;
      const dy = pt.y - startPtRef.current.y;
      scheduleDragFlush(() => {
        onUpdateDocument((d) => ({
          ...d,
          paths: d.paths.map((p) =>
            p.id === mode.pathId
              ? {
                  ...p,
                  points: mode.initPoints.map((ap, i) =>
                    i === mode.idxA || i === mode.idxB
                      ? {
                          x: ap.x + dx,
                          y: ap.y + dy,
                          inX: ap.inX + dx,
                          inY: ap.inY + dy,
                          outX: ap.outX + dx,
                          outY: ap.outY + dy,
                        }
                      : ap
                  ),
                }
              : p
          ),
        }));
      });
      return;
    }

    if (mode.kind === 'shape-move') {
      const dx = Math.round(pt.x - startPtRef.current.x);
      const dy = Math.round(pt.y - startPtRef.current.y);
      const cache = transformDragCacheRef.current;
      if (cache?.canvases) {
        const nextT: Layer['transform'] = {
          ...cache.initT,
          x: Math.round(mode.initX + dx),
          y: Math.round(mode.initY + dy),
        };
        const nextB = { ...cache.initBounds, x: cache.initBounds.x + dx, y: cache.initBounds.y + dy };
        scheduleDragFlush(() => {
          paintTransformDragPreview(nextT, 'move', nextB);
        });
      } else {
        scheduleDragFlush(() => {
          onUpdateDocument((d) => ({
            ...d,
            layers: d.layers.map((l) =>
              l.id === mode.layerId
                ? { ...l, transform: { ...l.transform, x: Math.round(mode.initX + dx), y: Math.round(mode.initY + dy) } }
                : l
            ),
          }));
        });
      }
      return;
    }

    if (mode.kind === 'straighten') {
      const px = pt.x;
      const py = pt.y;
      scheduleDragFlush(() => {
        setStraightenLine((prev) => (prev ? { ...prev, x1: px, y1: py } : null));
      });
      return;
    }

    if (mode.kind === 'crop-adjust' && cropPending) {
      const dx = pt.x - startPtRef.current.x;
      const dy = pt.y - startPtRef.current.y;
      const { x, y, width, height, quad } = mode.initRect;
      if ((mode.handle === 'q0' || mode.handle === 'q1' || mode.handle === 'q2' || mode.handle === 'q3') && quad) {
        const idx = Number(mode.handle.slice(1));
        const nextQuad: NonNullable<CropPendingState['quad']> = [
          { ...quad[0] },
          { ...quad[1] },
          { ...quad[2] },
          { ...quad[3] },
        ];
        nextQuad[idx] = {
          x: Math.round(Math.max(0, Math.min(doc.width, quad[idx].x + dx))),
          y: Math.round(Math.max(0, Math.min(doc.height, quad[idx].y + dy))),
        };
        const minX = Math.min(...nextQuad.map((q) => q.x));
        const maxX = Math.max(...nextQuad.map((q) => q.x));
        const minY = Math.min(...nextQuad.map((q) => q.y));
        const maxY = Math.max(...nextQuad.map((q) => q.y));
        const nextCrop: CropPendingState = {
          x: minX,
          y: minY,
          width: Math.max(16, maxX - minX),
          height: Math.max(16, maxY - minY),
          quad: nextQuad,
        };
        scheduleDragFlush(() => {
          onSetCropPending(nextCrop);
        });
        return;
      }

      let nx = x, ny = y, nw = width, nh = height;
      let nextQuad = quad
        ? (quad.map((q) => ({ ...q })) as NonNullable<CropPendingState['quad']>)
        : undefined;
      if (mode.handle === 'move') {
        nx = Math.max(-width + 16, Math.min(doc.width - 16, x + dx));
        ny = Math.max(-height + 16, Math.min(doc.height - 16, y + dy));
        if (nextQuad) {
          const adx = Math.round(nx - x);
          const ady = Math.round(ny - y);
          nextQuad = nextQuad.map((q) => ({ x: q.x + adx, y: q.y + ady })) as NonNullable<CropPendingState['quad']>;
        }
      } else {
        if (mode.handle.includes('e')) nw = Math.max(16, width + dx);
        if (mode.handle.includes('s')) nh = Math.max(16, height + dy);
        if (mode.handle.includes('w')) {
          const ddx = Math.min(width - 16, dx);
          nx = x + ddx;
          nw = width - ddx;
        }
        if (mode.handle.includes('n')) {
          const ddy = Math.min(height - 16, dy);
          ny = y + ddy;
          nh = height - ddy;
        }
        const aspectMap: Record<string, number> = {
          '1:1': 1,
          '4:5': 4 / 5,
          '4:3': 4 / 3,
          '3:2': 3 / 2,
          '16:9': 16 / 9,
        };
        const ratio = e.shiftKey ? 1 : aspectMap[toolOptions.cropAspect] ?? null;
        if (ratio && ['nw', 'ne', 'se', 'sw'].includes(mode.handle)) {
          const targetH = Math.max(16, Math.round(nw / ratio));
          if (mode.handle.includes('n')) {
            ny = ny + (nh - targetH);
          }
          nh = targetH;
        }
        if (nextQuad) {
          nextQuad = [
            { x: Math.round(nx), y: Math.round(ny) },
            { x: Math.round(nx + nw), y: Math.round(ny) },
            { x: Math.round(nx + nw), y: Math.round(ny + nh) },
            { x: Math.round(nx), y: Math.round(ny + nh) },
          ];
        }
      }
      const nextCrop: CropPendingState = {
        x: Math.round(nx),
        y: Math.round(ny),
        width: Math.round(nw),
        height: Math.round(nh),
        ...(nextQuad ? { quad: nextQuad } : {}),
      };
      scheduleDragFlush(() => {
        onSetCropPending(nextCrop);
      });
      return;
    }

    if (mode.kind === 'transform') {
      const dx = pt.x - startPtRef.current.x;
      const dy = pt.y - startPtRef.current.y;
      const startX = startPtRef.current.x;
      const startY = startPtRef.current.y;
      const px = pt.x;
      const py = pt.y;
      const shiftPressed = e.shiftKey;
      const altKeyDown = e.altKey;
      const initT = mode.init;
      const initB = mode.bounds;
      const dragLayer = mode.layerSnapshot;
      const cache = transformDragCacheRef.current;

      let nextT: Layer['transform'];
      let nextB = { ...initB };
      const icx = initB.x + initB.width / 2;
      const icy = initB.y + initB.height / 2;

      if (mode.handle === 'move') {
        const ndx = Math.round(dx);
        const ndy = Math.round(dy);
        nextT = { ...initT, x: Math.round(initT.x + ndx), y: Math.round(initT.y + ndy) };
        nextB = { ...initB, x: initB.x + ndx, y: initB.y + ndy };
      } else if (mode.handle === 'rotate') {
        const a0 = Math.atan2(startY - icy, startX - icx);
        const a1 = Math.atan2(py - icy, px - icx);
        const deg = ((a1 - a0) * 180) / Math.PI;
        const rawRot = initT.rotation + deg;
        const snappedRot = shiftPressed ? Math.round(rawRot / 15) * 15 : Math.round(rawRot);
        nextT = solveLayerPositionForVisualCenter(
          dragLayer,
          { ...initT, rotation: snappedRot },
          icx,
          icy,
          doc.width,
          doc.height
        );
      } else {
        const minDim = 12;
        const rad = ((initT.rotation || 0) * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const ldx = dx * cos + dy * sin;
        const ldy = -dx * sin + dy * cos;

        const bw0 = Math.max(1, initB.width);
        const bh0 = Math.max(1, initB.height);
        let nw = bw0;
        let nh = bh0;
        const mult = altKeyDown ? 2 : 1;

        if (mode.handle.includes('e')) {
          nw = Math.max(minDim, bw0 + mult * ldx);
        } else if (mode.handle.includes('w')) {
          nw = Math.max(minDim, bw0 - mult * ldx);
        }
        if (mode.handle.includes('s')) {
          nh = Math.max(minDim, bh0 + mult * ldy);
        } else if (mode.handle.includes('n')) {
          nh = Math.max(minDim, bh0 - mult * ldy);
        }

        let rsx = nw / bw0;
        let rsy = nh / bh0;
        if (shiftPressed && ['nw', 'ne', 'se', 'sw'].includes(mode.handle)) {
          const minScale = Math.max(0.02, minDim / Math.min(bw0, bh0));
          const uniform = Math.max(
            minScale,
            Math.abs(rsx - 1) >= Math.abs(rsy - 1) ? rsx : rsy
          );
          rsx = uniform;
          rsy = uniform;
          nw = bw0 * uniform;
          nh = bh0 * uniform;
        }

        const shiftLocalX = altKeyDown
          ? 0
          : mode.handle.includes('e')
            ? (nw - bw0) / 2
            : mode.handle.includes('w')
              ? -(nw - bw0) / 2
              : 0;
        const shiftLocalY = altKeyDown
          ? 0
          : mode.handle.includes('s')
            ? (nh - bh0) / 2
            : mode.handle.includes('n')
              ? -(nh - bh0) / 2
              : 0;
        const ncx = icx + shiftLocalX * cos - shiftLocalY * sin;
        const ncy = icy + shiftLocalX * sin + shiftLocalY * cos;

        nextB = { x: ncx - nw / 2, y: ncy - nh / 2, width: nw, height: nh };
        const candidateT: Layer['transform'] = {
          ...initT,
          scaleX: Number(Math.max(0.02, initT.scaleX * rsx).toFixed(4)),
          scaleY: Number(Math.max(0.02, initT.scaleY * rsy).toFixed(4)),
        };
        nextT = solveLayerPositionForVisualCenter(dragLayer, candidateT, ncx, ncy, doc.width, doc.height);
      }

      if (cache?.canvases) {
        scheduleDragFlush(() => {
          paintTransformDragPreview(nextT, mode.handle, nextB);
        });
      } else if (mode.handle === 'move' && mode.groupIds && mode.groupInits && mode.groupIds.length > 1) {
        const deltaX = nextT.x - initT.x;
        const deltaY = nextT.y - initT.y;
        if (cache) cache.lastResult = nextT;
        const groupIds = mode.groupIds;
        const groupInits = mode.groupInits;
        scheduleDragFlush(() => {
          onUpdateDocument((d) => ({
            ...d,
            layers: d.layers.map((l) =>
              groupIds.includes(l.id) && groupInits[l.id]
                ? { ...l, transform: { ...groupInits[l.id], x: groupInits[l.id].x + deltaX, y: groupInits[l.id].y + deltaY } }
                : l
            ),
          }));
        });
      } else {
        const targetLayerId = cache?.layerId ?? activeLayer?.id;
        if (targetLayerId) {
          if (cache) cache.lastResult = nextT;
          scheduleDragFlush(() => {
            onUpdateDocument((d) => ({
              ...d,
              layers: d.layers.map((l) => (l.id === targetLayerId ? { ...l, transform: nextT } : l)),
            }));
          });
        }
      }
      return;
    }

    if (mode.kind === 'lasso' || mode.kind === 'patch-lasso') {
      setPolyPoints((prev) => {
        const last = prev[prev.length - 1];
        if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 2) return prev;
        return [...prev, pt];
      });
      return;
    }

    if (mode.kind === 'draw-rect') {
      const finalRect = computeConstrainedRect(
        startPtRef.current.x,
        startPtRef.current.y,
        pt.x,
        pt.y,
        e.shiftKey,
        e.altKey
      );
      const sx = startPtRef.current.x;
      const sy = startPtRef.current.y;
      const px = pt.x;
      const py = pt.y;
      const isLineTool = activeTool === 'shape-line';
      dragPreviewRectRef.current = finalRect;
      if (isLineTool) {
        linePreviewRef.current = { x0: sx, y0: sy, x1: px, y1: py };
      }
      scheduleDragFlush(updateDragOverlayDom);
      return;
    }

    if (mode.kind === 'gradient') {
      const snapped = e.shiftKey && startPtRef.current
        ? snapAnglePoint(startPtRef.current.x, startPtRef.current.y, pt.x, pt.y)
        : pt;
      if (gradientLineRef.current) {
        gradientLineRef.current.x1 = snapped.x;
        gradientLineRef.current.y1 = snapped.y;
      }
      scheduleDragFlush(updateGradientOverlayDom);
      return;
    }

    if (mode.kind === 'brush' && workingBufferRef.current && lastPtRef.current) {
      displaySyncMonitor.recordInputEvent();
      const nativeEv = e.nativeEvent as PointerEvent;
      const coalescedEvents = typeof nativeEv.getCoalescedEvents === 'function' ? nativeEv.getCoalescedEvents() : [];
      if (coalescedEvents.length > 1) {
        for (const ce of coalescedEvents) {
          const cRaw = clientToCanvas(ce.clientX, ce.clientY);
          const cPt = snapPoint(cRaw.x, cRaw.y);
          pendingBrushSamplesRef.current.push({
            x: cPt.x,
            y: cPt.y,
            pressure: ce.pressure || e.pressure || 1,
            tiltX: ce.tiltX || 0,
          });
        }
      } else {
        pendingBrushSamplesRef.current.push({
          x: pt.x,
          y: pt.y,
          pressure: e.pressure || 1,
          tiltX: e.tiltX || 0,
        });
      }
      scheduleBrushQueueFlush();
    }
  };

  const processBrushSamples = (flushAll = false) => {
    const samples = pendingBrushSamplesRef.current;
    if (samples.length === 0) return;
    const queued = samples.splice(0, samples.length);
    const workBuf = workingBufferRef.current;
    if (!workBuf || !lastPtRef.current) return;

    const origBuf = workingSourceRef.current ?? workBuf;
    const isMask = workingIsMaskRef.current;
    const { x: offX, y: offY } = workingOffsetRef.current;
    const sliceStartMs = performance.now();

    // Coalesce overly dense pointer events from 1000Hz mice to at most 2-3 clean sub-segments per frame
    const condensed =
      queued.length > 3 && brush.size >= 350
        ? [queued[Math.floor(queued.length / 2)], queued[queued.length - 1]]
        : queued.length > 4 && brush.size >= 120
          ? [queued[Math.floor(queued.length / 2)], queued[queued.length - 1]]
          : queued.length > 8
            ? [queued[Math.floor(queued.length / 3)], queued[Math.floor((queued.length * 2) / 3)], queued[queued.length - 1]]
            : queued;

    const fgRgbOnce = hexToRgb(foregroundColor);
    const bgRgbOnce = hexToRgb(backgroundColor);

    for (let sIdx = 0; sIdx < condensed.length; sIdx++) {
      if (!flushAll && sIdx > 0 && brush.size >= 350 && !gpuStrokeRef.current && performance.now() - sliceStartMs >= 12) {
        pendingBrushSamplesRef.current.unshift(...condensed.slice(sIdx));
        scheduleBrushQueueFlush();
        break;
      }
      const sample = condensed[sIdx];
      strokeSampleCountRef.current += 1;
      if (activeStrokeTaskRef.current && strokeSampleCountRef.current % 3 === 0) {
        activeStrokeTaskRef.current.update({
          progress: Math.min(95, 10 + strokeSampleCountRef.current * 4),
          detail: `${strokeSampleCountRef.current} segments (${Math.round(brush.size)}px)`,
        });
      }
      const rawSamplePt = { x: sample.x, y: sample.y };
      const stepPt =
        activeTool === 'brush' || activeTool === 'mixer-brush'
          ? smoothPointerPoint(smoothedPtRef.current ?? rawSamplePt, rawSamplePt, brush.smoothing)
          : rawSamplePt;
      smoothedPtRef.current = stepPt;

      const localPrev = mapCanvasToWorkingLocal(
        lastPtRef.current.x,
        lastPtRef.current.y,
        workBuf.width,
        workBuf.height,
        offX,
        offY,
        isMask,
        workingTransformRef.current
      );
      const localCurr = mapCanvasToWorkingLocal(
        stepPt.x,
        stepPt.y,
        workBuf.width,
        workBuf.height,
        offX,
        offY,
        isMask,
        workingTransformRef.current
      );
      const lx0 = localPrev.x;
      const ly0 = localPrev.y;
      const lx1 = localCurr.x;
      const ly1 = localCurr.y;

      if (gpuStrokeRef.current && stampGpuBrushSegment(lx0, ly0, lx1, ly1)) {
        lastPtRef.current = stepPt;
        continue;
      }

      if (activeTool === 'clone-stamp') {
        const delta = cloneDeltaRef.current ?? { dx: -40, dy: -40 };
        strokeCloneStampLine(workBuf, origBuf, lx0, ly0, lx1, ly1, delta.dx, delta.dy, brush.size / 2, brush.opacity, brush.hardness, brush.spacing);
        expandStrokeDirtyRect(lx0, ly0, brush.size / 2, workBuf);
        expandStrokeDirtyRect(lx1, ly1, brush.size / 2, workBuf);
      } else if (activeTool === 'heal-brush') {
        const delta = cloneDeltaRef.current ?? { dx: -40, dy: -40 };
        strokeHealBrushLine(workBuf, origBuf, lx0, ly0, lx1, ly1, delta.dx, delta.dy, brush.size / 2, brush.opacity, brush.hardness, brush.spacing);
        expandStrokeDirtyRect(lx0, ly0, brush.size / 2, workBuf);
        expandStrokeDirtyRect(lx1, ly1, brush.size / 2, workBuf);
      } else if (activeTool === 'bg-eraser' && bgEraserRgbRef.current) {
        const activeTarget =
          toolOptions.bgEraserSampling === 'background' ? bgRgbOnce : bgEraserRgbRef.current;
        const nextSampledRgb = strokeBackgroundEraserLine(
          workBuf,
          lx0,
          ly0,
          lx1,
          ly1,
          brush.size / 2,
          brush.spacing,
          toolOptions.bgEraserSampling,
          activeTarget,
          toolOptions.tolerance,
          brush.opacity,
          brush.hardness,
          doc.selection,
          offX,
          offY,
          {
            limits: toolOptions.bgEraserLimits,
            protectForeground: toolOptions.protectForeground,
            foregroundRgb: fgRgbOnce,
            strokeBase: workingSourceRef.current,
          }
        );
        if (toolOptions.bgEraserSampling === 'continuous') {
          bgEraserRgbRef.current = nextSampledRgb;
        }
        expandStrokeDirtyRect(lx0, ly0, brush.size / 2, workBuf);
        expandStrokeDirtyRect(lx1, ly1, brush.size / 2, workBuf);
      } else if (activeTool === 'spot-heal' || activeTool === 'content-aware-remove') {
        strokeSpotHealLine(workBuf, lx0, ly0, lx1, ly1, brush.size / 2, brush.spacing);
        expandStrokeDirtyRect(lx0, ly0, brush.size / 2 + 6, workBuf);
        expandStrokeDirtyRect(lx1, ly1, brush.size / 2 + 6, workBuf);
      } else if (activeTool === 'red-eye') {
        strokeRedEyeLine(workBuf, lx0, ly0, lx1, ly1, brush.size / 2);
        expandStrokeDirtyRect(lx0, ly0, brush.size / 2, workBuf);
        expandStrokeDirtyRect(lx1, ly1, brush.size / 2, workBuf);
      } else if (['dodge', 'burn', 'sponge', 'blur-tool', 'sharpen-tool', 'smudge-tool'].includes(activeTool)) {
        const modeMap: Record<string, 'dodge' | 'burn' | 'sponge' | 'blur' | 'sharpen' | 'smudge'> = {
          dodge: 'dodge',
          burn: 'burn',
          sponge: 'sponge',
          'blur-tool': 'blur',
          'sharpen-tool': 'sharpen',
          'smudge-tool': 'smudge',
        };
        strokeLocalToolLine(
          workBuf,
          modeMap[activeTool],
          lx0,
          ly0,
          lx1,
          ly1,
          brush.size / 2,
          toolOptions.retouchStrength,
          Math.max(10, brush.spacing),
          {
            hardness: brush.hardness,
            selection: doc.selection,
            selectionOffsetX: offX,
            selectionOffsetY: offY,
            range: toolOptions.toneRange,
            spongeMode: toolOptions.spongeMode,
            fingerPainting: toolOptions.smudgeFingerPainting,
            fingerRgb: fgRgbOnce,
            smudgeCarry: smudgeCarryRef.current,
          }
        );
        expandStrokeDirtyRect(lx0, ly0, brush.size / 2 + 4, workBuf);
        expandStrokeDirtyRect(lx1, ly1, brush.size / 2 + 4, workBuf);
      } else {
        strokeBrushLine(workBuf, lx0, ly0, lx1, ly1, brush, foregroundColor, {
          eraser: activeTool === 'eraser',
          eraserMode: activeTool === 'eraser' ? toolOptions.eraserMode : undefined,
          eraseToHistory: activeTool === 'eraser' ? toolOptions.eraseToHistory : false,
          historySource: workingHistorySourceRef.current,
          strokeBase: activeTool === 'eraser' ? workingSourceRef.current : null,
          lockedPixels: strokeLockPixelsRef.current,
          backgroundHex: backgroundColor,
          pencil: activeTool === 'pencil',
          colorReplace: activeTool === 'color-replace',
          mixer: activeTool === 'mixer-brush',
          patternStamp: activeTool === 'pattern-stamp',
          pressure: sample.pressure || 1,
          tiltX: sample.tiltX,
          selection: doc.selection,
          selectionOffsetX: offX,
          selectionOffsetY: offY,
          maskOnly: isMask,
        });
        expandStrokeDirtyRect(lx0, ly0, brush.size / 2 + 2, workBuf);
        expandStrokeDirtyRect(lx1, ly1, brush.size / 2 + 2, workBuf);
      }

      lastPtRef.current = stepPt;
    }

    if (gpuStrokeRef.current && strokeFastBlitRef.current) {
      compositeFastBlitFrame(strokeFastBlitRef.current, docRef.current);
    } else {
      scheduleLiveRedraw(workBuf, isMask);
    }
  };

  const scheduleBrushQueueFlush = () => {
    if (brushQueueRafRef.current !== null) return;
    brushQueueRafRef.current = requestAnimationFrame(() => {
      brushQueueRafRef.current = null;
      processBrushSamples();
    });
  };

  const handlePointerUp = (e?: React.PointerEvent<HTMLDivElement>) => {
    if (e) {
      try {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore if not captured
      }
    }
    if (rulerDragGuideRef.current) return;

    if ((!isDraggingRef.current && !isDragging) || !dragModeRef.current) return;
    flushPendingDragUpdate();
    if (brushQueueRafRef.current !== null) {
      cancelAnimationFrame(brushQueueRafRef.current);
      brushQueueRafRef.current = null;
    }
    if (pendingBrushSamplesRef.current.length > 0) {
      processBrushSamples(true);
    }
    if (activeStrokeTaskRef.current) {
      activeStrokeTaskRef.current.complete(`${strokeSampleCountRef.current} segments`);
      activeStrokeTaskRef.current = null;
    }
    const mode = dragModeRef.current;
    dragModeRef.current = null;
    smoothedPtRef.current = null;
    isDraggingRef.current = false;
    setIsDragging(false);

    if (mode.kind === 'straighten') {
      const line = straightenLine;
      setStraightenLine(null);
      if (line) {
        const dx = line.x1 - line.x0;
        const dy = line.y1 - line.y0;
        if (Math.hypot(dx, dy) >= 6) {
          let deg = -Math.atan2(dy, dx) * (180 / Math.PI);
          if (deg > 90) deg -= 180;
          if (deg < -90) deg += 180;
          deg = Math.max(-45, Math.min(45, Number(deg.toFixed(1))));
          onUpdateToolOptions?.({ straightenAngle: deg, straightenMode: false });
        }
      }
      return;
    }

    if (mode.kind === 'scrub-zoom') {
      const vp = viewportDragResultRef.current;
      viewportDragResultRef.current = null;
      if (!mode.moved) {
        const factor = e?.altKey ? 0.8 : 1.25;
        onUpdateDocument((d) => ({ ...d, zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((d.zoom * factor).toFixed(4)))) }));
      } else if (vp) {
        onUpdateDocument((d) => ({ ...d, ...vp }));
      }
      return;
    }

    if (mode.kind === 'eyedropper' || mode.kind === 'quick-select') {
      return;
    }

    if (mode.kind === 'slice-move') {
      onUpdateDocument((d) => ({ ...d }), 'Move Slice');
      return;
    }

    if (
      mode.kind === 'pen-handle' ||
      mode.kind === 'path-move' ||
      mode.kind === 'anchor-move' ||
      mode.kind === 'anchor-handle' ||
      mode.kind === 'segment-move'
    ) {
      onUpdateDocument((d) => ({ ...d }), 'Edit Vector Path');
      return;
    }

    if (mode.kind === 'shape-move') {
      const cache = transformDragCacheRef.current;
      transformDragCacheRef.current = null;
      if (cache?.lastResult) {
        const res = cache.lastResult;
        const targetLayerId = mode.layerId;
        if (res.x !== mode.initX || res.y !== mode.initY) {
          onUpdateDocument(
            (d) => ({
              ...d,
              layers: d.layers.map((l) => (l.id === targetLayerId ? { ...l, transform: res } : l)),
            }),
            'Move Shape'
          );
        }
      } else {
        onUpdateDocument((d) => ({ ...d }), 'Move Shape');
      }
      return;
    }

    if (mode.kind === 'transform') {
      const cache = transformDragCacheRef.current;
      transformDragCacheRef.current = null;
      if (cache?.lastResult) {
        const res = cache.lastResult;
        const initT = cache.initT;
        const changed =
          res.x !== initT.x ||
          res.y !== initT.y ||
          res.scaleX !== initT.scaleX ||
          res.scaleY !== initT.scaleY ||
          res.rotation !== initT.rotation;
        if (changed) {
          if (transformBoxGroupRef.current) {
            const cx = cache.initBounds.x + cache.initBounds.width / 2;
            const cy = cache.initBounds.y + cache.initBounds.height / 2;
            transformBoxGroupRef.current.setAttribute(
              'transform',
              `rotate(${res.rotation} ${cx} ${cy})`
            );
          }
          if (mode.handle === 'move' && mode.groupIds && mode.groupInits && mode.groupIds.length > 1) {
            const deltaX = res.x - initT.x;
            const deltaY = res.y - initT.y;
            const groupIds = mode.groupIds;
            const groupInits = mode.groupInits;
            onUpdateDocument(
              (d) => ({
                ...d,
                layers: d.layers.map((l) =>
                  groupIds.includes(l.id) && groupInits[l.id]
                    ? { ...l, transform: { ...groupInits[l.id], x: groupInits[l.id].x + deltaX, y: groupInits[l.id].y + deltaY } }
                    : l
                ),
              }),
              'Move Group'
            );
          } else {
            const targetLayerId = cache.layerId;
            onUpdateDocument(
              (d) => ({
                ...d,
                layers: d.layers.map((l) => (l.id === targetLayerId ? { ...l, transform: res } : l)),
              }),
              'Transform Layer'
            );
          }
        } else if (transformBoxGroupRef.current) {
          const b = cache.initBounds;
          transformBoxGroupRef.current.setAttribute(
            'transform',
            `rotate(${initT.rotation} ${b.x + b.width / 2} ${b.y + b.height / 2})`
          );
        }
      }
      return;
    }

    if (mode.kind === 'pan' || mode.kind === 'rotate-view') {
      const vp = viewportDragResultRef.current;
      viewportDragResultRef.current = null;
      if (vp) {
        onUpdateDocument((d) => ({ ...d, ...vp }));
      }
      return;
    }

    if (mode.kind === 'crop-adjust') {
      return;
    }

    if (mode.kind === 'patch-lasso') {
      const pts = polyPoints;
      setPolyPoints([]);
      const resolved = resolveEditableBuffer('edit');
      if (!resolved) return;
      let patchSel = doc.selection;
      if (pts.length >= 4) {
        patchSel = createPolygonSelection(doc.width, doc.height, pts, 'replace');
        onUpdateDocument((d) => ({ ...d, selection: patchSel }));
      }
      if (patchSel) {
        const healed = applyContentAwareFillSelection(resolved.buffer, patchSel);
        onCommitPixelEdit(resolved.layerId, healed, resolved.isMask, 'Patch Tool');
      }
      return;
    }

    if (activeTool === 'lasso' && polyPoints.length >= 3) {
      let sel = createPolygonSelection(doc.width, doc.height, polyPoints, toolOptions.selectionMode, doc.selection);
      if (toolOptions.feather > 0) sel = featherSelection(sel, toolOptions.feather);
      setPolyPoints([]);
      onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }), 'Lasso Selection');
      return;
    }

    if (activeTool === 'freeform-pen' && polyPoints.length >= 2) {
      const fitted = fitFreeformPenPath(polyPoints, 3.5);
      const pathId = `path_${Date.now()}`;
      setPolyPoints([]);
      onUpdateDocument(
        (d) => ({
          ...d,
          paths: [...d.paths, { id: pathId, name: `Freeform Path ${d.paths.length + 1}`, points: fitted.points, closed: fitted.closed }],
          activePathId: pathId,
        }),
        'Freeform Pen Path'
      );
      return;
    }

    if (dragPreviewRectRef.current) {
      const { x, y, w, h } = dragPreviewRectRef.current;
      const lineSnap = linePreviewRef.current;
      dragPreviewRectRef.current = null;
      linePreviewRef.current = null;
      updateDragOverlayDom();
      if (w < 2 && h < 2 && !(activeTool === 'shape-line' && lineSnap && Math.hypot(lineSnap.x1 - lineSnap.x0, lineSnap.y1 - lineSnap.y0) >= 3)) {
        if (['marquee-rect', 'marquee-ellipse', 'object-select'].includes(activeTool) && toolOptions.selectionMode === 'replace' && doc.selection) {
          onUpdateDocument((d) => ({ ...d, selection: null }), 'Deselect');
        }
        return;
      }

      if (activeTool === 'marquee-rect') {
        let sel = createRectSelection(doc.width, doc.height, x, y, w, h, toolOptions.selectionMode, doc.selection);
        if (toolOptions.feather > 0) sel = featherSelection(sel, toolOptions.feather);
        onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }), 'Rectangular Selection');
      } else if (activeTool === 'object-select') {
        const compBuf = getCompositedPixelBuffer();
        let sel = compBuf
          ? objectSelectInBox(compBuf, x, y, w, h, toolOptions.tolerance, toolOptions.selectionMode, doc.selection)
          : createRectSelection(doc.width, doc.height, x, y, w, h, toolOptions.selectionMode, doc.selection);
        if (toolOptions.feather > 0) sel = featherSelection(sel, toolOptions.feather);
        onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }), 'Object Selection');
      } else if (activeTool === 'marquee-ellipse') {
        let sel = createEllipseSelection(doc.width, doc.height, x, y, w, h, toolOptions.selectionMode, doc.selection);
        if (toolOptions.feather > 0) sel = featherSelection(sel, toolOptions.feather);
        onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }), 'Elliptical Selection');
      } else if (activeTool === 'crop') {
        onSetCropPending({ x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) });
      } else if (activeTool === 'perspective-crop') {
        const rx = Math.round(x);
        const ry = Math.round(y);
        const rw = Math.max(16, Math.round(w));
        const rh = Math.max(16, Math.round(h));
        onSetCropPending({
          x: rx,
          y: ry,
          width: rw,
          height: rh,
          quad: [
            { x: rx, y: ry },
            { x: rx + rw, y: ry },
            { x: rx + rw, y: ry + rh },
            { x: rx, y: ry + rh },
          ],
        });
      } else if (activeTool === 'slice') {
        onUpdateDocument(
          (d) => ({
            ...d,
            slices: [
              ...d.slices,
              { id: `slice_${Date.now()}`, name: `Slice ${d.slices.length + 1}`, x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) },
            ],
          }),
          'Add Export Slice'
        );
      } else if (activeTool.startsWith('shape-')) {
        const kindMap: Record<string, ShapeKind> = {
          'shape-rect': 'rectangle',
          'shape-rounded': 'rounded-rect',
          'shape-ellipse': 'ellipse',
          'shape-polygon': 'polygon',
          'shape-line': 'line',
          'shape-custom': 'custom',
        };
        const kind = kindMap[activeTool] ?? 'rectangle';
        const customPreset = kind === 'custom' ? getCustomShapeById(toolOptions.customShapeId) : null;
        const isLine = kind === 'line' && lineSnap;
        const minX = isLine ? Math.min(lineSnap.x0, lineSnap.x1) : x;
        const minY = isLine ? Math.min(lineSnap.y0, lineSnap.y1) : y;
        const lw = isLine ? Math.max(4, Math.abs(lineSnap.x1 - lineSnap.x0)) : Math.max(4, Math.round(w));
        const lh = isLine ? Math.max(4, Math.abs(lineSnap.y1 - lineSnap.y0)) : Math.max(4, Math.round(h));
        const linePoints: AnchorPoint[] | undefined = isLine
          ? [
              {
                x: lineSnap.x0 - minX,
                y: lineSnap.y0 - minY,
                inX: lineSnap.x0 - minX,
                inY: lineSnap.y0 - minY,
                outX: lineSnap.x0 - minX,
                outY: lineSnap.y0 - minY,
              },
              {
                x: lineSnap.x1 - minX,
                y: lineSnap.y1 - minY,
                inX: lineSnap.x1 - minX,
                inY: lineSnap.y1 - minY,
                outX: lineSnap.x1 - minX,
                outY: lineSnap.y1 - minY,
              },
            ]
          : undefined;
        const shapeBase = getShapeBaseLabel(activeTool, {
          customName: customPreset?.name,
          sides: toolOptions.shapeSides,
        });
        const shapeLayerName = nextNumberedLayerName(shapeBase, doc.layers);
        const shapeLayer: Layer = {
          id: `layer_shape_${Date.now()}`,
          name: shapeLayerName,
          type: 'shape',
          visible: true,
          locked: false,
          opacity: 100,
          fillOpacity: 100,
          blendMode: 'normal',
          parentId: null,
          clippingMask: false,
          transform: { ...defaultTransform(), x: Math.round(minX), y: Math.round(minY) },
          shape: {
            kind,
            width: Math.round(lw),
            height: Math.round(lh),
            fillColor: toolOptions.shapeFillColor,
            fillOpacity: 100,
            strokeColor: toolOptions.shapeStrokeColor,
            strokeWidth: Math.max(isLine ? 3 : 0, toolOptions.shapeStrokeWidth),
            cornerRadius: toolOptions.shapeCornerRadius,
            sides: toolOptions.shapeSides,
            points: linePoints,
            closed: false,
            ...(customPreset
              ? {
                  customShapeId: customPreset.id,
                  customShapePath: customPreset.svgPath,
                  customShapeFillRule: customPreset.fillRule ?? 'evenodd',
                }
              : {}),
          },
          styles: {},
        };
        onUpdateDocument(
          (d) => ({ ...d, layers: [...d.layers, shapeLayer], activeLayerId: shapeLayer.id }),
          `Draw ${shapeBase}`
        );
      }
      return;
    }

    if (gradientLineRef.current) {
      const gradSnap = gradientLineRef.current;
      gradientLineRef.current = null;
      updateGradientOverlayDom();
      const dragLen = Math.hypot(gradSnap.x1 - gradSnap.x0, gradSnap.y1 - gradSnap.y0);
      if (dragLen < 3) {
        return;
      }
      const resolved = resolveEditableBuffer('paint');
      if (resolved) {
        const buf = clonePixelBuffer(resolved.buffer);
        const p0 = mapCanvasToWorkingLocal(
          gradSnap.x0,
          gradSnap.y0,
          buf.width,
          buf.height,
          resolved.offsetX,
          resolved.offsetY,
          resolved.isMask,
          resolved.transform
        );
        const p1 = mapCanvasToWorkingLocal(
          gradSnap.x1,
          gradSnap.y1,
          buf.width,
          buf.height,
          resolved.offsetX,
          resolved.offsetY,
          resolved.isMask,
          resolved.transform
        );
        drawGradientBuffer(
          buf,
          p0.x,
          p0.y,
          p1.x,
          p1.y,
          foregroundColor,
          backgroundColor,
          toolOptions.gradientKind,
          doc.selection,
          toolOptions.gradientPreset,
          resolved.offsetX,
          resolved.offsetY,
          {
            opacity: toolOptions.gradientOpacity,
            reverse: toolOptions.gradientReverse,
            maskOnly: resolved.isMask,
            lockedPixels: resolved.lockedPixels,
          }
        );
        onCommitPixelEdit(resolved.layerId, buf, resolved.isMask, 'Gradient Fill');
      }
      return;
    }

    if (workingBufferRef.current) {
      const targetLayerId = workingLayerIdRef.current ?? activeLayer?.id;
      const isMask = workingIsMaskRef.current;
      const finished = workingBufferRef.current;
      const gpu = gpuStrokeRef.current;
      if (gpu) {
        const dx0 = Math.max(0, Math.floor(gpu.dirtyMinX));
        const dy0 = Math.max(0, Math.floor(gpu.dirtyMinY));
        const dx1 = Math.min(finished.width, Math.ceil(gpu.dirtyMaxX));
        const dy1 = Math.min(finished.height, Math.ceil(gpu.dirtyMaxY));
        const dw = dx1 - dx0;
        const dh = dy1 - dy0;
        if (dw > 0 && dh > 0) {
          const region = gpu.activeCtx.getImageData(dx0, dy0, dw, dh).data;
          const dst = finished.data;
          const dstStride = finished.width * 4;
          const srcStride = dw * 4;
          const colOffset = dx0 * 4;
          for (let row = 0; row < dh; row++) {
            const sStart = row * srcStride;
            const dStart = (dy0 + row) * dstStride + colOffset;
            dst.set(region.subarray(sStart, sStart + srcStride), dStart);
          }
        }
      }
      gpuStrokeRef.current = null;
      pendingBrushSamplesRef.current = [];
      workingBufferRef.current = null;
      workingSourceRef.current = null;
      workingHistorySourceRef.current = null;
      workingLayerIdRef.current = null;
      workingTransformRef.current = null;
      bgEraserRgbRef.current = null;
      smudgeCarryRef.current = null;
      belowCacheStartIndexRef.current = 0;
      strokeFastBlitRef.current = null;
      dirtyStrokeRectRef.current = null;
      if (targetLayerId) {
        markPixelBufferDirty(finished);
        onCommitPixelEdit(targetLayerId, finished, isMask, `${activeTool} stroke`);
      }
    }
  };

  const activePath = doc.paths.find((p) => p.id === doc.activePathId);
  const isBrushLikeTool = [
    'brush', 'pencil', 'color-replace', 'mixer-brush', 'eraser', 'bg-eraser',
    'spot-heal', 'heal-brush', 'patch', 'content-aware-remove', 'red-eye',
    'clone-stamp', 'pattern-stamp', 'dodge', 'burn', 'sponge',
    'blur-tool', 'sharpen-tool', 'smudge-tool', 'quick-select',
  ].includes(activeTool);

  const isQuickEyedropper =
    altPressed &&
    ['brush', 'pencil', 'gradient', 'paint-bucket', 'color-replace', 'mixer-brush'].includes(activeTool);

  const showBrushCircle =
    isBrushLikeTool &&
    !spacePressed &&
    !isQuickEyedropper &&
    pointerInsideCanvas &&
    preferences.tools.cursorStyle !== 'crosshair';

  const resolveCanvasCursor = (): string => {
    if (spacePressed || activeTool === 'hand' || activeTool === 'rotate-view') {
      return isDragging ? 'grabbing' : 'grab';
    }
    if (activeTool === 'zoom') return altPressed ? 'zoom-out' : 'zoom-in';
    if (activeTool === 'eyedropper' || isQuickEyedropper) return PS_CURSORS.eyedropper;
    if (activeTool === 'move' || freeTransformActive) return 'default';
    if (activeTool.startsWith('type-')) return 'text';
    if (activeTool === 'crop' || activeTool === 'perspective-crop') return toolOptions.straightenMode ? PS_CURSORS.preciseCrosshair : PS_CURSORS.crop;
    if (activeTool === 'paint-bucket') return PS_CURSORS.bucket;
    if (activeTool === 'magic-wand' || activeTool === 'quick-select' || activeTool === 'magic-eraser') return PS_CURSORS.wand;
    if (['pen', 'freeform-pen', 'curvature-pen', 'add-anchor', 'delete-anchor', 'convert-point'].includes(activeTool)) {
      return PS_CURSORS.pen;
    }
    if (isBrushLikeTool && preferences.tools.cursorStyle === 'crosshair') {
      return 'crosshair';
    }
    if (showBrushCircle && (preferences.tools.cursorStyle === 'brush-circle' || preferences.tools.cursorStyle === 'precise')) {
      return 'none';
    }
    return PS_CURSORS.preciseCrosshair;
  };

  const formatRulerTick = (px: number, docSpan: number): string => {
    const unit = preferences.guidesAndGrids.units;
    if (unit === '%') return `${Math.round((px / Math.max(1, docSpan)) * 100)}%`;
    const val = fromPixels(px, unit, doc.dpi);
    if (unit === 'ft') return `${Number(val.toFixed(1))}ft`;
    if (unit === 'in' || unit === 'cm') return `${Number(val.toFixed(1))}`;
    return val >= 1000 ? `${Math.round(val).toLocaleString()}` : String(val);
  };

  const transparencyStyle: React.CSSProperties = useMemo(() => {
    const gridSize = preferences.transparency?.gridSize ?? 'medium';
    const gridColor = preferences.transparency?.gridColor ?? 'light';
    if (gridSize === 'none') {
      return { backgroundColor: '#ffffff' };
    }
    const cellPx = gridSize === 'small' ? 8 : gridSize === 'large' ? 32 : 16;
    const paletteMap: Record<'light' | 'medium' | 'dark' | 'blue', [string, string]> = {
      light: ['#ffffff', '#cbd5e1'],
      medium: ['#cbd5e1', '#94a3b8'],
      dark: ['#334155', '#1e293b'],
      blue: ['#e0f2fe', '#7dd3fc'],
    };
    const [c1, c2] = paletteMap[gridColor] ?? paletteMap.light;
    const half = cellPx / 2;
    return {
      backgroundColor: c1,
      backgroundImage: `linear-gradient(45deg, ${c2} 25%, transparent 25%), linear-gradient(-45deg, ${c2} 25%, transparent 25%), linear-gradient(45deg, transparent 75%, ${c2} 75%), linear-gradient(-45deg, transparent 75%, ${c2} 75%)`,
      backgroundSize: `${cellPx}px ${cellPx}px`,
      backgroundPosition: `0 0, 0 ${half}px, ${half}px -${half}px, -${half}px 0px`,
    };
  }, [preferences.transparency]);

  const handleSize = 8 / doc.zoom;

  return (
    <div
      ref={containerRef}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          onDropFiles(e.dataTransfer.files);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        flushNudgeSession();
        const pt = clientToCanvas(e.clientX, e.clientY);
        const liveDoc = docRef.current;
        const hitLayers = hitTestAllLayersAtPoint(liveDoc, pt.x, pt.y, {
          includeHidden: false,
          includeLocked: true,
        });
        const maxLeft = Math.max(8, window.innerWidth - 245);
        const maxTop = Math.max(8, window.innerHeight - 360);
        setContextMenu({
          x: Math.min(e.clientX, maxLeft),
          y: Math.min(e.clientY, maxTop),
          canvasX: Math.round(pt.x),
          canvasY: Math.round(pt.y),
          hitLayers,
        });
      }}
      className="relative flex-1 bg-[#141518] overflow-hidden flex items-center justify-center select-none"
    >
      {/* Interactive Rulers (Drag from Top or Left Ruler to Create a New Guide) */}
      {preferences.guidesAndGrids.showRulers && (
        <>
          <div
            className="absolute top-0 left-0 w-5 h-5 bg-[#232323] border-r border-b border-[#3a3a3a] z-30 flex items-center justify-center text-[8px] font-mono text-[#a3a3a3]"
            title="Units"
          >
            {preferences.guidesAndGrids.units}
          </div>
          <div
            onPointerDown={(e) => startRulerGuideDrag('horizontal', e)}
            title="Drag down from top ruler to create a horizontal guide"
            className="absolute top-0 left-5 right-0 h-5 bg-[#232323] border-b border-[#3a3a3a] z-30 flex items-end justify-between px-4 text-[9px] font-mono text-[#c4c4c4] cursor-row-resize hover:bg-[#2c2c2c] transition-colors"
            style={{
              backgroundImage:
                'repeating-linear-gradient(to right, rgba(255,255,255,0.28) 0 1px, transparent 1px 10px), repeating-linear-gradient(to right, rgba(255,255,255,0.5) 0 1px, transparent 1px 50px)',
              backgroundSize: '100% 4px, 100% 8px',
              backgroundPosition: 'bottom left',
              backgroundRepeat: 'no-repeat',
            }}
          >
            {[0, 0.2, 0.4, 0.6, 0.8, 1].map((frac) => (
              <span key={frac} className="tabular-nums pointer-events-none leading-none pb-1.5 drop-shadow-[0_1px_1px_rgba(0,0,0,0.85)]">
                {formatRulerTick(doc.width * frac, doc.width)}
              </span>
            ))}
          </div>
          <div
            onPointerDown={(e) => startRulerGuideDrag('vertical', e)}
            title="Drag right from left ruler to create a vertical guide"
            className="absolute top-5 left-0 bottom-0 w-5 bg-[#232323] border-r border-[#3a3a3a] z-30 flex flex-col items-end justify-between py-4 text-[9px] font-mono text-[#c4c4c4] cursor-col-resize hover:bg-[#2c2c2c] transition-colors"
            style={{
              backgroundImage:
                'repeating-linear-gradient(to bottom, rgba(255,255,255,0.28) 0 1px, transparent 1px 10px), repeating-linear-gradient(to bottom, rgba(255,255,255,0.5) 0 1px, transparent 1px 50px)',
              backgroundSize: '4px 100%, 8px 100%',
              backgroundPosition: 'top right',
              backgroundRepeat: 'no-repeat',
            }}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => (
              <span key={frac} className="tabular-nums -rotate-90 pointer-events-none leading-none pr-1.5 drop-shadow-[0_1px_1px_rgba(0,0,0,0.85)]">
                {formatRulerTick(doc.height * frac, doc.height)}
              </span>
            ))}
          </div>
        </>
      )}

      {/* Interactive Viewport Surface */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerEnter={() => setPointerInsideCanvas(true)}
        onPointerLeave={() => {
          setPointerInsideCanvas(false);
          if (brushCursorGroupRef.current) {
            brushCursorGroupRef.current.setAttribute('opacity', '0');
          }
        }}
        onDoubleClick={() => {
          if (cropPending && (activeTool === 'crop' || activeTool === 'perspective-crop')) {
            onApplyCrop?.();
            return;
          }
          if (polyPoints.length >= 3 && (activeTool === 'lasso-poly' || activeTool === 'lasso-magnetic')) {
            let sel = createPolygonSelection(doc.width, doc.height, polyPoints, toolOptions.selectionMode, doc.selection);
            if (toolOptions.feather > 0) sel = featherSelection(sel, toolOptions.feather);
            setPolyPoints([]);
            onUpdateDocument((d) => ({ ...d, selection: sel, lastSelection: sel }), 'Polygon Lasso');
          } else if (activeLayer?.type === 'text' && activeLayer.text) {
            setInlineTextEdit({
              layerId: activeLayer.id,
              x: activeLayer.transform.x,
              y: activeLayer.transform.y,
              value: activeLayer.text.text,
              isMask: false,
              vertical: activeLayer.text.orientation === 'vertical',
            });
          }
        }}
        className="w-full h-full flex items-center justify-center relative overflow-hidden"
        style={{
          cursor: resolveCanvasCursor(),
        }}
      >
        <div
          ref={viewportWrapRef}
          className="relative shrink-0 shadow-2xl"
          style={{
            ...transparencyStyle,
            width: doc.width,
            height: doc.height,
            outline: '1px solid #2f333d',
            transform: `translate3d(${doc.panX}px, ${doc.panY}px, 0) scale(${doc.zoom}) rotate(${doc.rotation}deg)`,
            transformOrigin: 'center center',
            willChange: 'transform',
            contain: 'layout style',
          }}
        >
          {/* Main Composited Canvas (sized dynamically to safe adaptive preview scale — never 86,400px on mount!) */}
          <canvas ref={canvasRef} width={1} height={1} className="block w-full h-full" />

          {/* Progressive Multi-Resolution Pyramid Tile Overlay (viewport-sized, crisp above base canvas & below guides/handles) */}
          <canvas
            ref={tileOverlayCanvasRef}
            width={0}
            height={0}
            data-pyramid-tile-overlay="true"
            className="absolute pointer-events-none"
            style={{ zIndex: 2, left: 0, top: 0, width: 0, height: 0 }}
          />

          {/* Before / After Comparison Wipe */}
          {beforeAfter && (
            <div
              className="absolute inset-0 overflow-hidden pointer-events-none border-r-2 border-[#3b82f6]"
              style={{ width: `${wipePct}%` }}
            >
              <canvas ref={beforeCanvasRef} width={1} height={1} className="block" style={{ width: doc.width, height: doc.height }} />
              <span className="absolute top-2 left-2 bg-black/70 text-white text-[10px] px-1.5 py-0.5 rounded font-mono">
                BEFORE
              </span>
            </div>
          )}

          {/* Split View (Original RGB vs Active Proof/Color Mode) */}
          {splitView && (
            <div
              className="absolute inset-y-0 right-0 overflow-hidden pointer-events-none border-l-2 border-[#f59e0b]"
              style={{ width: '50%' }}
            >
              <canvas
                ref={splitCanvasRef}
                width={1}
                height={1}
                className="block absolute right-0 top-0"
                style={{ width: doc.width, height: doc.height }}
              />
              <span className="absolute top-2 right-2 bg-black/70 text-amber-300 text-[10px] px-1.5 py-0.5 rounded font-mono">
                SPLIT COMPARE
              </span>
            </div>
          )}

          {/* Grid Overlay (Major lines + Subdivisions) */}
          {preferences.guidesAndGrids.showGrid && (() => {
            const major = Math.max(8, preferences.guidesAndGrids.gridSpacing);
            const subDiv = Math.max(1, preferences.guidesAndGrids.gridSubdivisions || 1);
            const minor = major / subDiv;
            return (
              <>
                {subDiv > 1 && (
                  <div
                    className="absolute inset-0 pointer-events-none opacity-15"
                    style={{
                      backgroundImage: `linear-gradient(to right, #64748b 1px, transparent 1px), linear-gradient(to bottom, #64748b 1px, transparent 1px)`,
                      backgroundSize: `${minor}px ${minor}px`,
                    }}
                  />
                )}
                <div
                  className="absolute inset-0 pointer-events-none opacity-30"
                  style={{
                    backgroundImage: `linear-gradient(to right, #94a3b8 1px, transparent 1px), linear-gradient(to bottom, #94a3b8 1px, transparent 1px)`,
                    backgroundSize: `${major}px ${major}px`,
                  }}
                />
              </>
            );
          })()}

          {/* Guides Overlay + Drag-from-Ruler Live Guide Preview (Photoshop-crisp screen-space thickness & contrast halo) */}
          {(preferences.guidesAndGrids.showGuides || rulerDragGuide) && (() => {
            const invZoom = 1 / Math.max(MIN_ZOOM, doc.zoom);
            const guideColor = preferences.guidesAndGrids.guideColor || '#00ffff';
            const steadyThickness = Math.max(1, Math.round(1.5 * invZoom * 100) / 100);
            const activeThickness = Math.max(1.5, Math.round(2 * invZoom * 100) / 100);
            const steadyHalo = Math.round(0.75 * invZoom * 100) / 100;
            const activeHalo = Math.round(1 * invZoom * 100) / 100;
            const spanPad = Math.max(4000, Math.round(4000 * invZoom));
            return (
              <>
                {preferences.guidesAndGrids.showGuides &&
                  doc.guides.map((g) => {
                    const isDraggingThis = rulerDragGuide?.guideId === g.id;
                    const hitThickness = Math.max(16, Math.round(16 * invZoom));
                    return (
                      <div
                        key={g.id}
                        data-guide-id={g.id}
                        data-guide-orientation={g.orientation}
                        data-guide-position={g.position}
                        title={`Guide: ${formatRulerTick(g.position, g.orientation === 'horizontal' ? doc.height : doc.width)}${g.locked ? ' [Locked]' : ' — Click & drag to move or drag off canvas to delete'}`}
                        onPointerDown={(e) => {
                          if (e.button === 0 && !g.locked) {
                            startGuideDrag(g.orientation, e, g.id, g.position);
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setGuideContextMenu({
                            guideId: g.id,
                            orientation: g.orientation,
                            position: g.position,
                            locked: g.locked,
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        className={`group absolute select-none pointer-events-auto ${
                          isDraggingThis ? 'opacity-20' : ''
                        }`}
                        style={
                          g.orientation === 'horizontal'
                            ? {
                                left: -spanPad,
                                right: -spanPad,
                                top: g.position - hitThickness / 2,
                                height: hitThickness,
                                cursor: g.locked ? 'not-allowed' : 'row-resize',
                                zIndex: 25,
                              }
                            : {
                                top: -spanPad,
                                bottom: -spanPad,
                                left: g.position - hitThickness / 2,
                                width: hitThickness,
                                cursor: g.locked ? 'not-allowed' : 'col-resize',
                                zIndex: 25,
                              }
                        }
                      >
                        <div
                          className="absolute pointer-events-none transition-colors group-hover:bg-[#38bdf8] group-hover:opacity-100"
                          style={
                            g.orientation === 'horizontal'
                              ? {
                                  left: 0,
                                  right: 0,
                                  top: (hitThickness - steadyThickness) / 2,
                                  height: steadyThickness,
                                  backgroundColor: g.locked ? '#f59e0b' : guideColor,
                                  boxShadow: `0 0 0 ${steadyHalo}px rgba(0, 0, 0, 0.55)`,
                                }
                              : {
                                  top: 0,
                                  bottom: 0,
                                  left: (hitThickness - steadyThickness) / 2,
                                  width: steadyThickness,
                                  backgroundColor: g.locked ? '#f59e0b' : guideColor,
                                  boxShadow: `0 0 0 ${steadyHalo}px rgba(0, 0, 0, 0.55)`,
                                }
                          }
                        />
                      </div>
                    );
                  })}
                {rulerDragGuide && (
                  <div
                    data-ruler-drag-guide={rulerDragGuide.orientation}
                    className="absolute pointer-events-none"
                    style={
                      rulerDragGuide.orientation === 'horizontal'
                        ? {
                            left: -spanPad,
                            right: -spanPad,
                            top: rulerDragGuide.position - activeThickness / 2,
                            height: activeThickness,
                            backgroundColor: '#00ffff',
                            boxShadow: `0 0 0 ${activeHalo}px rgba(0, 0, 0, 0.72), 0 0 ${Math.round(4 * invZoom)}px rgba(0, 255, 255, 0.75)`,
                            zIndex: 35,
                          }
                        : {
                            top: -spanPad,
                            bottom: -spanPad,
                            left: rulerDragGuide.position - activeThickness / 2,
                            width: activeThickness,
                            backgroundColor: '#00ffff',
                            boxShadow: `0 0 0 ${activeHalo}px rgba(0, 0, 0, 0.72), 0 0 ${Math.round(4 * invZoom)}px rgba(0, 255, 255, 0.75)`,
                            zIndex: 35,
                          }
                    }
                  />
                )}
              </>
            );
          })()}

          {/* Export Slices */}
          {doc.slices.map((s, idx) => (
            <div
              key={s.id}
              className={`absolute pointer-events-none ${
                selectedSliceId === s.id
                  ? 'border-2 border-[#38bdf8] bg-[#38bdf8]/15'
                  : 'border border-amber-400 bg-amber-400/10'
              }`}
              style={{ left: s.x, top: s.y, width: s.width, height: s.height }}
            >
              <span className={`${selectedSliceId === s.id ? 'bg-[#38bdf8]' : 'bg-amber-500'} text-black text-[9px] font-mono px-1`}>
                0{idx + 1}
              </span>
            </div>
          ))}

          {/* Selection Marching Ants (crisp screen-space SVG for Ctrl+A / rectangular marquee + raster edge for freeform) */}
          <canvas
            ref={selectionCanvasRef}
            width={0}
            height={0}
            className={`absolute inset-0 w-full h-full pointer-events-none ${!doc.selection || rectSelectionBounds ? 'hidden' : ''}`}
            style={{ zIndex: 30 }}
          />
          {rectSelectionBounds && (
            <svg
              data-selection-marching-ants="true"
              width={doc.width}
              height={doc.height}
              viewBox={`0 0 ${doc.width} ${doc.height}`}
              className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
              style={{ zIndex: 31 }}
            >
              <rect
                x={rectSelectionBounds.x}
                y={rectSelectionBounds.y}
                width={rectSelectionBounds.width}
                height={rectSelectionBounds.height}
                fill="none"
                stroke="#000000"
                strokeWidth={1.75}
                vectorEffect="non-scaling-stroke"
              />
              <rect
                x={rectSelectionBounds.x}
                y={rectSelectionBounds.y}
                width={rectSelectionBounds.width}
                height={rectSelectionBounds.height}
                fill="none"
                stroke="#ffffff"
                strokeWidth={1.75}
                strokeDasharray="6 6"
                vectorEffect="non-scaling-stroke"
                className="marching-ants"
              />
            </svg>
          )}

          {/* Live On-Canvas Photoshop Text Editor (no box, no border, pure live type + caret) */}
          {inlineTextEdit && (() => {
            const editStyle =
              (inlineTextEdit.layerId ? doc.layers.find((l) => l.id === inlineTextEdit.layerId)?.text : null) ??
              defaultTextStyle;
            ensureFontLoaded(editStyle.fontFamily);
            const lines = (inlineTextEdit.value || ' ').split('\n');
            const longestLine = Math.max(1, ...lines.map((ln) => ln.length));
            const autoWidth = inlineTextEdit.vertical
              ? Math.max(editStyle.fontSize * 1.6, lines.length * editStyle.fontSize * editStyle.lineHeight * 1.15)
              : Math.max(editStyle.fontSize * 0.9, longestLine * editStyle.fontSize * 0.68 + editStyle.fontSize);
            const autoHeight = inlineTextEdit.vertical
              ? Math.max(editStyle.fontSize * 2, longestLine * editStyle.fontSize * 0.9 + editStyle.fontSize)
              : Math.max(editStyle.fontSize * editStyle.lineHeight * 1.25, lines.length * editStyle.fontSize * editStyle.lineHeight * 1.18 + 6);
            return (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute z-40"
                style={{ left: inlineTextEdit.x, top: inlineTextEdit.y }}
              >
                <textarea
                  autoFocus
                  spellCheck={false}
                  rows={Math.max(1, lines.length)}
                  value={inlineTextEdit.value}
                  onChange={(e) => setInlineTextEdit((prev) => (prev ? { ...prev, value: e.target.value } : null))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      commitInlineText();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setInlineTextEdit(null);
                    }
                  }}
                  style={{
                    width: Math.ceil(autoWidth),
                    height: Math.ceil(autoHeight),
                    fontFamily: `"${editStyle.fontFamily}", "Hind Siliguri", "Noto Sans Bengali", "Plus Jakarta Sans", sans-serif`,
                    fontSize: editStyle.fontSize,
                    fontWeight: editStyle.fontWeight,
                    fontStyle: editStyle.italic ? 'italic' : 'normal',
                    textDecoration: `${editStyle.underline ? 'underline ' : ''}${editStyle.strikethrough ? 'line-through' : ''}`.trim() || 'none',
                    textTransform: editStyle.allCaps || editStyle.smallCaps ? 'uppercase' : 'none',
                    letterSpacing: `${editStyle.letterSpacing}px`,
                    lineHeight: editStyle.lineHeight,
                    textAlign: editStyle.align,
                    writingMode: inlineTextEdit.vertical ? 'vertical-rl' : 'horizontal-tb',
                    color: inlineTextEdit.isMask ? 'rgba(248, 113, 113, 0.85)' : editStyle.color,
                    caretColor: inlineTextEdit.isMask ? '#ef4444' : editStyle.color,
                    background: 'transparent',
                    border: 'none',
                    outline: 'none',
                    boxShadow: 'none',
                    padding: 0,
                    margin: 0,
                    resize: 'none',
                    overflow: 'hidden',
                    whiteSpace: 'pre',
                    transformOrigin: 'top left',
                    transform: `scale(${(editStyle.scaleX ?? 100) / 100}, ${(editStyle.scaleY ?? 100) / 100})`,
                  }}
                  className="bg-transparent border-0 outline-none resize-none overflow-hidden p-0 m-0"
                />
              </div>
            );
          })()}

          {/* Vector Paths, Crop Box, 8-Handle Free Transform & Brush Cursor Overlay */}
          <svg
            width={doc.width}
            height={doc.height}
            viewBox={`0 0 ${doc.width} ${doc.height}`}
            className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
          >
            <g ref={dragOverlayGroupRef} display="none">
              <g ref={dragLineGroupRef} display="none">
                <line ref={dragLineBackRef} x1={0} y1={0} x2={0} y2={0} stroke="#0f172a" strokeWidth={3} strokeLinecap="round" />
                <line ref={dragLineFrontRef} x1={0} y1={0} x2={0} y2={0} stroke={toolOptions.shapeStrokeColor} strokeWidth={2} strokeLinecap="round" />
              </g>
              <g ref={dragEllipseGroupRef} display="none">
                <ellipse ref={dragEllipseBackRef} cx={0} cy={0} rx={1} ry={1} fill="rgba(59,130,246,0.12)" stroke="#0f172a" strokeWidth={2} />
                <ellipse ref={dragEllipseDashRef} cx={0} cy={0} rx={1} ry={1} fill="none" stroke="#ffffff" strokeWidth={1} />
              </g>
              <svg ref={dragCustomGroupRef} x={0} y={0} width={1} height={1} viewBox="0 0 100 100" preserveAspectRatio="none" overflow="visible" display="none">
                <path ref={dragCustomBackRef} d="" fill={toolOptions.shapeFillColor} fillOpacity={0.35} stroke="#0f172a" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                <path ref={dragCustomDashRef} d="" fill="none" stroke="#ffffff" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              </svg>
              <g ref={dragBoxGroupRef} display="none">
                <rect ref={dragRectBackRef} x={0} y={0} width={0} height={0} fill="rgba(59,130,246,0.12)" stroke="#0f172a" strokeWidth={2} />
                <rect ref={dragRectDashRef} x={0} y={0} width={0} height={0} fill="none" stroke="#ffffff" strokeWidth={1} />
              </g>
              <g ref={dragDimGroupRef} display="none">
                <rect x={0} y={0} width={118} height={22} rx={3} fill="rgba(17,19,24,0.9)" stroke="#3b82f6" strokeWidth={1} />
                <text ref={dragDimTextRef} x={8} y={15} fill="#f8fafc" fontSize={11} fontFamily="monospace" />
              </g>
            </g>

            {/* Interactive Rule-of-Thirds & Perspective Crop Overlay */}
            {cropPending && (() => {
              const isFullCanvasCrop =
                cropPending.x === 0 &&
                cropPending.y === 0 &&
                cropPending.width === doc.width &&
                cropPending.height === doc.height &&
                !cropPending.quad;
              const cropHandleSize = 10 / doc.zoom;
              const q = cropPending.quad;
              if (q) {
                const lerpPt = (a: { x: number; y: number }, b: { x: number; y: number }, t: number) => ({
                  x: a.x + (b.x - a.x) * t,
                  y: a.y + (b.y - a.y) * t,
                });
                return (
                  <g>
                    <path
                      fill="rgba(0,0,0,0.58)"
                      fillRule="evenodd"
                      d={`M0,0 H${doc.width} V${doc.height} H0 Z M${q[0].x},${q[0].y} L${q[1].x},${q[1].y} L${q[2].x},${q[2].y} L${q[3].x},${q[3].y} Z`}
                    />
                    {[1 / 3, 2 / 3].map((t) => {
                      const top = lerpPt(q[0], q[1], t);
                      const bot = lerpPt(q[3], q[2], t);
                      const left = lerpPt(q[0], q[3], t);
                      const right = lerpPt(q[1], q[2], t);
                      return (
                        <g key={t}>
                          <line x1={top.x} y1={top.y} x2={bot.x} y2={bot.y} stroke="rgba(56,189,248,0.65)" strokeWidth={1 / doc.zoom} />
                          <line x1={left.x} y1={left.y} x2={right.x} y2={right.y} stroke="rgba(56,189,248,0.65)" strokeWidth={1 / doc.zoom} />
                        </g>
                      );
                    })}
                    <polygon
                      points={q.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                      fill="transparent"
                      stroke="#38bdf8"
                      strokeWidth={1.6 / doc.zoom}
                      className="pointer-events-auto cursor-move"
                      onPointerDown={(e) => startCropHandle('move', e)}
                    />
                    {q.map((pt, idx) => (
                      <circle
                        key={`q${idx}`}
                        cx={pt.x}
                        cy={pt.y}
                        r={cropHandleSize * 0.6}
                        fill="#38bdf8"
                        stroke="#ffffff"
                        strokeWidth={1.4 / doc.zoom}
                        className="pointer-events-auto cursor-move"
                        onPointerDown={(e) => startCropHandle(`q${idx}` as CropHandle, e)}
                      />
                    ))}
                  </g>
                );
              }
              return (
                <g>
                  {/* Dimmed outside scrim */}
                  <path
                    fill="rgba(0,0,0,0.58)"
                    fillRule="evenodd"
                    d={`M0,0 H${doc.width} V${doc.height} H0 Z M${cropPending.x},${cropPending.y} H${cropPending.x + cropPending.width} V${cropPending.y + cropPending.height} H${cropPending.x} Z`}
                  />
                  {/* Rule of Thirds lines */}
                  <line x1={cropPending.x + cropPending.width / 3} y1={cropPending.y} x2={cropPending.x + cropPending.width / 3} y2={cropPending.y + cropPending.height} stroke="rgba(255,255,255,0.45)" strokeWidth={1 / doc.zoom} />
                  <line x1={cropPending.x + (cropPending.width * 2) / 3} y1={cropPending.y} x2={cropPending.x + (cropPending.width * 2) / 3} y2={cropPending.y + cropPending.height} stroke="rgba(255,255,255,0.45)" strokeWidth={1 / doc.zoom} />
                  <line x1={cropPending.x} y1={cropPending.y + cropPending.height / 3} x2={cropPending.x + cropPending.width} y2={cropPending.y + cropPending.height / 3} stroke="rgba(255,255,255,0.45)" strokeWidth={1 / doc.zoom} />
                  <line x1={cropPending.x} y1={cropPending.y + (cropPending.height * 2) / 3} x2={cropPending.x + cropPending.width} y2={cropPending.y + (cropPending.height * 2) / 3} stroke="rgba(255,255,255,0.45)" strokeWidth={1 / doc.zoom} />

                  <rect
                    x={cropPending.x}
                    y={cropPending.y}
                    width={cropPending.width}
                    height={cropPending.height}
                    fill="transparent"
                    stroke="#ffffff"
                    strokeWidth={1.6 / doc.zoom}
                    className={isFullCanvasCrop ? 'pointer-events-none' : 'pointer-events-auto cursor-move'}
                    onPointerDown={isFullCanvasCrop ? undefined : (e) => startCropHandle('move', e)}
                  />
                  {(
                    [
                      ['nw', cropPending.x, cropPending.y, 'nwse-resize'],
                      ['n', cropPending.x + cropPending.width / 2, cropPending.y, 'ns-resize'],
                      ['ne', cropPending.x + cropPending.width, cropPending.y, 'nesw-resize'],
                      ['e', cropPending.x + cropPending.width, cropPending.y + cropPending.height / 2, 'ew-resize'],
                      ['se', cropPending.x + cropPending.width, cropPending.y + cropPending.height, 'nwse-resize'],
                      ['s', cropPending.x + cropPending.width / 2, cropPending.y + cropPending.height, 'ns-resize'],
                      ['sw', cropPending.x, cropPending.y + cropPending.height, 'nesw-resize'],
                      ['w', cropPending.x, cropPending.y + cropPending.height / 2, 'ew-resize'],
                    ] as Array<[CropHandle, number, number, string]>
                  ).map(([h, hx, hy, cur]) => (
                    <rect
                      key={h}
                      x={hx - cropHandleSize / 2}
                      y={hy - cropHandleSize / 2}
                      width={cropHandleSize}
                      height={cropHandleSize}
                      fill="#ffffff"
                      stroke="#0f172a"
                      strokeWidth={1.4 / doc.zoom}
                      style={{ cursor: cur }}
                      className="pointer-events-auto"
                      onPointerDown={(e) => startCropHandle(h, e)}
                    />
                  ))}
                  <g transform={`translate(${cropPending.x + 6 / doc.zoom}, ${cropPending.y + cropPending.height + 6 / doc.zoom}) scale(${1 / doc.zoom})`}>
                    <rect x={0} y={0} width={142} height={22} rx={3} fill="rgba(17,19,24,0.9)" stroke="#f59e0b" strokeWidth={1} />
                    <text x={8} y={15} fill="#fef3c7" fontSize={11} fontFamily="monospace">
                      {Math.round(cropPending.width)} × {Math.round(cropPending.height)} px
                    </text>
                  </g>
                </g>
              );
            })()}

            {straightenLine && (() => {
              let deg = -Math.atan2(straightenLine.y1 - straightenLine.y0, straightenLine.x1 - straightenLine.x0) * (180 / Math.PI);
              if (deg > 90) deg -= 180;
              if (deg < -90) deg += 180;
              deg = Math.max(-45, Math.min(45, Number(deg.toFixed(1))));
              return (
                <g>
                  <line
                    x1={straightenLine.x0}
                    y1={straightenLine.y0}
                    x2={straightenLine.x1}
                    y2={straightenLine.y1}
                    stroke="#f59e0b"
                    strokeWidth={2 / doc.zoom}
                    strokeDasharray={`${5 / doc.zoom} ${3 / doc.zoom}`}
                  />
                  <g transform={`translate(${straightenLine.x1 + 8 / doc.zoom}, ${straightenLine.y1 + 8 / doc.zoom}) scale(${1 / doc.zoom})`}>
                    <rect x={0} y={0} width={76} height={22} rx={3} fill="rgba(17,19,24,0.92)" stroke="#f59e0b" strokeWidth={1} />
                    <text x={8} y={15} fill="#fef3c7" fontSize={11} fontFamily="monospace">
                      {deg > 0 ? `+${deg}` : deg}°
                    </text>
                  </g>
                </g>
              );
            })()}

            {polyPoints.length > 0 && (
              <g>
                <polyline
                  points={polyPoints.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={1.5 / doc.zoom}
                />
                {(activeTool === 'lasso-poly' || activeTool === 'lasso-magnetic') && hoverPt && (
                  <line
                    x1={polyPoints[polyPoints.length - 1].x}
                    y1={polyPoints[polyPoints.length - 1].y}
                    x2={hoverPt.x}
                    y2={hoverPt.y}
                    stroke="#38bdf8"
                    strokeWidth={1.2 / doc.zoom}
                    strokeDasharray={`${4 / doc.zoom} ${3 / doc.zoom}`}
                  />
                )}
                {polyPoints.length >= 3 && (activeTool === 'lasso-poly' || activeTool === 'lasso-magnetic') && (
                  <circle
                    cx={polyPoints[0].x}
                    cy={polyPoints[0].y}
                    r={5 / doc.zoom}
                    fill="rgba(56,189,248,0.25)"
                    stroke="#ffffff"
                    strokeWidth={1.2 / doc.zoom}
                  />
                )}
              </g>
            )}
            <g ref={gradientOverlayGroupRef} display="none">
              <line ref={gradLineBackRef} x1={0} y1={0} x2={0} y2={0} stroke="#0f172a" strokeWidth={3.5} />
              <line ref={gradLineFrontRef} x1={0} y1={0} x2={0} y2={0} stroke="#f8fafc" strokeWidth={1.6} />
              <circle
                ref={gradStartDotRef}
                cx={0}
                cy={0}
                r={4.2}
                fill={foregroundColor}
                stroke="#ffffff"
                strokeWidth={1.2}
              />
              <circle
                ref={gradEndDotRef}
                cx={0}
                cy={0}
                r={4.2}
                fill={toolOptions.gradientPreset === 'fg-transparent' ? 'transparent' : backgroundColor}
                stroke="#ffffff"
                strokeWidth={1.2}
              />
            </g>
            {(activeTool === 'path-select' || activeTool === 'direct-select') &&
              doc.paths
                .filter((p) => p.id !== doc.activePathId && p.points.length > 0)
                .map((p) => (
                  <path
                    key={p.id}
                    d={buildSvgPathD(p.points, p.closed)}
                    fill="none"
                    stroke="rgba(148,163,184,0.55)"
                    strokeWidth={1.2 / doc.zoom}
                    strokeDasharray={`${4 / doc.zoom} ${3 / doc.zoom}`}
                  />
                ))}
            {activePath && activePath.points.length > 0 && (
              <g>
                <path
                  d={buildSvgPathD(activePath.points, activePath.closed)}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={1.6 / doc.zoom}
                />
                {activePath.points.map((p, idx) => {
                  const isSelected = selectedAnchor?.pathId === activePath.id && selectedAnchor.idx === idx;
                  return (
                    <g key={idx}>
                      {(p.inX !== p.x || p.inY !== p.y) && (
                        <>
                          <line x1={p.x} y1={p.y} x2={p.inX} y2={p.inY} stroke="#60a5fa" strokeWidth={1 / doc.zoom} />
                          <circle
                            cx={p.inX}
                            cy={p.inY}
                            r={2.8 / doc.zoom}
                            fill={isSelected ? '#3b82f6' : '#60a5fa'}
                            stroke="#ffffff"
                            strokeWidth={0.9 / doc.zoom}
                          />
                        </>
                      )}
                      {(p.outX !== p.x || p.outY !== p.y) && (
                        <>
                          <line x1={p.x} y1={p.y} x2={p.outX} y2={p.outY} stroke="#60a5fa" strokeWidth={1 / doc.zoom} />
                          <circle
                            cx={p.outX}
                            cy={p.outY}
                            r={2.8 / doc.zoom}
                            fill={isSelected ? '#3b82f6' : '#60a5fa'}
                            stroke="#ffffff"
                            strokeWidth={0.9 / doc.zoom}
                          />
                        </>
                      )}
                      <rect
                        x={p.x - 3.6 / doc.zoom}
                        y={p.y - 3.6 / doc.zoom}
                        width={7.2 / doc.zoom}
                        height={7.2 / doc.zoom}
                        fill={isSelected ? '#2563eb' : idx === 0 && !activePath.closed ? '#38bdf8' : '#ffffff'}
                        stroke={isSelected ? '#ffffff' : '#2563eb'}
                        strokeWidth={1.2 / doc.zoom}
                      />
                    </g>
                  );
                })}
              </g>
            )}

            {/* Authentic Photoshop 8-Handle Bounding Box + Top Rotation Handle */}
            {showTransformOverlay && activeLayer && activeBounds && (
              <g
                ref={transformBoxGroupRef}
                data-transform-box="true"
                data-transform-bounds={`${Math.round(activeBounds.x)},${Math.round(activeBounds.y)},${Math.round(activeBounds.width)},${Math.round(activeBounds.height)}`}
                data-transform-center={`${Math.round(activeBounds.x + activeBounds.width / 2)},${Math.round(activeBounds.y + activeBounds.height / 2)}`}
                transform={`rotate(${activeLayer.transform.rotation} ${activeBounds.x + activeBounds.width / 2} ${activeBounds.y + activeBounds.height / 2})`}
              >
                <rect
                  x={activeBounds.x}
                  y={activeBounds.y}
                  width={activeBounds.width}
                  height={activeBounds.height}
                  fill="transparent"
                  stroke="#3b82f6"
                  strokeWidth={1.5 / doc.zoom}
                  className="pointer-events-auto cursor-move"
                  onPointerDown={(e) => startTransformHandle('move', e)}
                />
                {/* Rotation Stem & Handle */}
                <line
                  x1={activeBounds.x + activeBounds.width / 2}
                  y1={activeBounds.y}
                  x2={activeBounds.x + activeBounds.width / 2}
                  y2={activeBounds.y - 24 / doc.zoom}
                  stroke="#3b82f6"
                  strokeWidth={1.5 / doc.zoom}
                />
                <circle
                  cx={activeBounds.x + activeBounds.width / 2}
                  cy={activeBounds.y - 24 / doc.zoom}
                  r={5 / doc.zoom}
                  fill="#ffffff"
                  stroke="#2563eb"
                  strokeWidth={1.5 / doc.zoom}
                  className="pointer-events-auto cursor-grab"
                  onPointerDown={(e) => startTransformHandle('rotate', e)}
                />
                {(
                  [
                    ['nw', activeBounds.x, activeBounds.y, 'nwse-resize'],
                    ['n', activeBounds.x + activeBounds.width / 2, activeBounds.y, 'ns-resize'],
                    ['ne', activeBounds.x + activeBounds.width, activeBounds.y, 'nesw-resize'],
                    ['e', activeBounds.x + activeBounds.width, activeBounds.y + activeBounds.height / 2, 'ew-resize'],
                    ['se', activeBounds.x + activeBounds.width, activeBounds.y + activeBounds.height, 'nwse-resize'],
                    ['s', activeBounds.x + activeBounds.width / 2, activeBounds.y + activeBounds.height, 'ns-resize'],
                    ['sw', activeBounds.x, activeBounds.y + activeBounds.height, 'nesw-resize'],
                    ['w', activeBounds.x, activeBounds.y + activeBounds.height / 2, 'ew-resize'],
                  ] as Array<[TransformHandle, number, number, string]>
                ).map(([h, hx, hy, cur]) => (
                  <rect
                    key={h}
                    x={hx - handleSize / 2}
                    y={hy - handleSize / 2}
                    width={handleSize}
                    height={handleSize}
                    fill="#ffffff"
                    stroke="#2563eb"
                    strokeWidth={1.2 / doc.zoom}
                    style={{ cursor: cur }}
                    className="pointer-events-auto"
                    onPointerDown={(e) => startTransformHandle(h, e)}
                  />
                ))}
              </g>
            )}

            {cloneOrigin && (activeTool === 'clone-stamp' || activeTool === 'heal-brush') && (
              <g transform={`translate(${cloneOrigin.x}, ${cloneOrigin.y})`}>
                <circle cx={0} cy={0} r={7 / doc.zoom} fill="none" stroke="#000000" strokeWidth={2.5 / doc.zoom} />
                <circle cx={0} cy={0} r={7 / doc.zoom} fill="none" stroke="#f59e0b" strokeWidth={1.4 / doc.zoom} />
                <line x1={-10 / doc.zoom} y1={0} x2={10 / doc.zoom} y2={0} stroke="#f59e0b" strokeWidth={1.2 / doc.zoom} />
                <line x1={0} y1={-10 / doc.zoom} x2={0} y2={10 / doc.zoom} stroke="#f59e0b" strokeWidth={1.2 / doc.zoom} />
              </g>
            )}

            {showBrushCircle && (
              <g ref={brushCursorGroupRef} transform="translate(-999, -999)" opacity={0}>
                {preferences.tools.cursorStyle !== 'precise' && (
                  activeTool === 'eraser' && toolOptions.eraserMode === 'block' ? (
                    <>
                      <rect
                        x={-Math.max(1, brush.size / 2)}
                        y={-Math.max(1, brush.size / 2)}
                        width={Math.max(2, brush.size)}
                        height={Math.max(2, brush.size)}
                        fill="none"
                        stroke="rgba(0,0,0,0.75)"
                        strokeWidth={2.2 / doc.zoom}
                      />
                      <rect
                        x={-Math.max(1, brush.size / 2)}
                        y={-Math.max(1, brush.size / 2)}
                        width={Math.max(2, brush.size)}
                        height={Math.max(2, brush.size)}
                        fill="none"
                        stroke="rgba(255,255,255,0.95)"
                        strokeWidth={1.1 / doc.zoom}
                      />
                    </>
                  ) : (
                    <>
                      <circle
                        cx={0}
                        cy={0}
                        r={Math.max(1, brush.size / 2)}
                        fill="none"
                        stroke="rgba(0,0,0,0.75)"
                        strokeWidth={2.2 / doc.zoom}
                      />
                      <circle
                        cx={0}
                        cy={0}
                        r={Math.max(1, brush.size / 2)}
                        fill="none"
                        stroke="rgba(255,255,255,0.95)"
                        strokeWidth={1.1 / doc.zoom}
                      />
                    </>
                  )
                )}
                <line
                  x1={-5 / doc.zoom}
                  y1={0}
                  x2={5 / doc.zoom}
                  y2={0}
                  stroke="#000000"
                  strokeWidth={2 / doc.zoom}
                />
                <line
                  x1={0}
                  y1={-5 / doc.zoom}
                  x2={0}
                  y2={5 / doc.zoom}
                  stroke="#000000"
                  strokeWidth={2 / doc.zoom}
                />
                <line
                  x1={-4.5 / doc.zoom}
                  y1={0}
                  x2={4.5 / doc.zoom}
                  y2={0}
                  stroke="#ffffff"
                  strokeWidth={1 / doc.zoom}
                />
                <line
                  x1={0}
                  y1={-4.5 / doc.zoom}
                  x2={0}
                  y2={4.5 / doc.zoom}
                  stroke="#ffffff"
                  strokeWidth={1 / doc.zoom}
                />
              </g>
            )}
          </svg>
        </div>
      </div>

      {/* Before / After Wipe Slider */}
      {beforeAfter && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 bg-[#1e2025]/95 border border-[#323640] px-3 py-1.5 rounded-md flex items-center gap-3 text-[11px]">
          <span className="text-[#9ca3af]">Before / After Split</span>
          <input
            type="range"
            min={0}
            max={100}
            value={wipePct}
            onChange={(e) => setWipePct(Number(e.target.value))}
            className="w-36 accent-[#3b82f6]"
          />
          <span className="font-mono tabular-nums w-8">{wipePct}%</span>
        </div>
      )}

      {/* Photoshop Guide Drag Coordinate Tooltip */}
      {rulerDragGuide && (
        <div
          data-ruler-guide-badge="true"
          className="fixed z-[950] pointer-events-none px-1.5 py-0.5 rounded-[3px] bg-[#1e1e1e]/95 border border-[#00ffff]/80 text-[#00ffff] font-mono text-[11px] tabular-nums shadow-[0_4px_12px_rgba(0,0,0,0.55)]"
          style={{
            left: Math.min(window.innerWidth - 96, rulerDragGuide.clientX + 14),
            top: Math.min(window.innerHeight - 32, rulerDragGuide.clientY + 14),
          }}
        >
          {rulerDragGuide.orientation === 'horizontal' ? 'Y' : 'X'}:{' '}
          {formatRulerTick(
            rulerDragGuide.position,
            rulerDragGuide.orientation === 'horizontal' ? doc.height : doc.width
          )}
        </div>
      )}

      {/* Authentic Adobe Photoshop Right-Click Canvas Layer Picker Menu */}
      {contextMenu && (() => {
        const { layers: hitList, groups: hitGroups } = buildPhotoshopContextLayerList(doc, contextMenu.hitLayers);
        const hasSelection = Boolean(doc.selection?.bounds);
        return (
          <div
            role="menu"
            aria-label="Layer context menu"
            data-canvas-context-menu="true"
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-50 bg-[#2b2b2b] border border-[#4a4a4a] rounded-[4px] shadow-[0_8px_24px_rgba(0,0,0,0.6)] py-1 min-w-[205px] max-w-[270px] max-h-[82vh] overflow-y-auto text-[12px] leading-[18px] text-[#f0f0f0] select-none"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            {/* Overlapping Layers Under Pointer (exact top-to-bottom Photoshop order with mini preview thumbnails) */}
            {hitList.length > 0 ? (
              hitList.map((layer) => {
                const isActive = layer.id === doc.activeLayerId;
                return (
                  <button
                    key={`hit_${layer.id}`}
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      onUpdateDocument((d) => ({ ...d, activeLayerId: layer.id }));
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1 text-left flex items-center gap-2 hover:bg-[#3875d7] hover:text-white transition-none"
                  >
                    <span className="w-3 text-center text-[11px] leading-none shrink-0">{isActive ? '✓' : ''}</span>
                    <ContextLayerThumbnail layer={layer} docWidth={doc.width} docHeight={doc.height} />
                    <span className="truncate flex-1">{layer.name}</span>
                  </button>
                );
              })
            ) : (
              [...doc.layers].reverse().slice(0, 8).map((layer) => {
                const isActive = layer.id === doc.activeLayerId;
                return (
                  <button
                    key={`fallback_${layer.id}`}
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      onUpdateDocument((d) => ({ ...d, activeLayerId: layer.id }));
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1 text-left flex items-center gap-2 hover:bg-[#3875d7] hover:text-white transition-none"
                  >
                    <span className="w-3 text-center text-[11px] leading-none shrink-0">{isActive ? '✓' : ''}</span>
                    <ContextLayerThumbnail layer={layer} docWidth={doc.width} docHeight={doc.height} />
                    <span className={`truncate flex-1 ${!layer.visible ? 'opacity-50' : ''}`}>{layer.name}</span>
                  </button>
                );
              })
            )}

            {/* Containing Layer Group(s), just like real Photoshop */}
            {hitGroups.length > 0 && (
              <>
                <div className="my-1 border-t border-[#444444]" />
                {hitGroups.map((grp) => {
                  const isActive = grp.id === doc.activeLayerId;
                  return (
                    <button
                      key={`grp_${grp.id}`}
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        onUpdateDocument((d) => ({ ...d, activeLayerId: grp.id }));
                        setContextMenu(null);
                      }}
                      className="w-full px-2.5 py-1 text-left flex items-center gap-2 hover:bg-[#3875d7] hover:text-white transition-none"
                    >
                      <span className="w-3 text-center text-[11px] leading-none shrink-0">{isActive ? '✓' : ''}</span>
                      <ContextLayerThumbnail layer={grp} docWidth={doc.width} docHeight={doc.height} />
                      <span className="truncate flex-1">{grp.name}</span>
                    </button>
                  );
                })}
              </>
            )}

            <div className="my-1 border-t border-[#444444]" />

            {/* Compact Photoshop Layer Actions */}
            {[
              { label: 'Rename Layer...', cmd: 'rename-layer' },
              { label: 'Free Transform', cmd: 'free-transform' },
              { label: 'Duplicate Layer...', cmd: 'duplicate-layer' },
              { label: 'Blending Options...', cmd: 'layer-styles' },
              { label: 'Rasterize Layer', cmd: 'rasterize-layer' },
              { label: 'Merge Down', cmd: 'merge-down' },
              { label: 'Delete Layer', cmd: 'delete-layer' },
            ].map((item) => (
              <button
                key={item.cmd}
                role="menuitem"
                type="button"
                onClick={() => {
                  onContextAction(item.cmd);
                  setContextMenu(null);
                }}
                className="w-full pl-[30px] pr-3 py-[3px] text-left hover:bg-[#3875d7] hover:text-white transition-none"
              >
                {item.label}
              </button>
            ))}

            {hasSelection && (
              <>
                <div className="my-1 border-t border-[#444444]" />
                {[
                  { label: 'Deselect', cmd: 'deselect' },
                  { label: 'Select Inverse', cmd: 'inverse-selection' },
                  { label: 'Content-Aware Fill...', cmd: 'content-aware-fill' },
                  { label: 'Fill...', cmd: 'fill-dialog' },
                  { label: 'Stroke...', cmd: 'stroke-dialog' },
                ].map((item) => (
                  <button
                    key={item.cmd}
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      onContextAction(item.cmd);
                      setContextMenu(null);
                    }}
                    className="w-full pl-[30px] pr-3 py-[3px] text-left hover:bg-[#3875d7] hover:text-white transition-none"
                  >
                    {item.label}
                  </button>
                ))}
              </>
            )}
          </div>
        );
      })()}

      {/* Photoshop Guide Context Menu (Lock, Delete, Clear Guides) */}
      {guideContextMenu && (
        <div
          data-guide-context-menu="true"
          className="fixed z-[960] w-48 bg-[#2d2d2d] border border-[#444444] rounded shadow-2xl py-1 text-[12px] text-[#e0e0e0] select-none"
          style={{
            left: Math.min(window.innerWidth - 200, guideContextMenu.x),
            top: Math.min(window.innerHeight - 180, guideContextMenu.y),
          }}
        >
          <div className="px-3 py-1 font-semibold text-[11px] text-[#9ca3af] border-b border-[#3e3e3e]">
            Guide ({guideContextMenu.orientation}):{' '}
            {formatRulerTick(
              guideContextMenu.position,
              guideContextMenu.orientation === 'horizontal' ? doc.height : doc.width
            )}
          </div>
          <button
            type="button"
            className="w-full px-3 py-1.5 text-left hover:bg-[#3875d7] hover:text-white transition-none"
            onClick={() => {
              const targetId = guideContextMenu.guideId;
              onUpdateDocument(
                (d) => ({
                  ...d,
                  guides: d.guides.map((g) =>
                    g.id === targetId ? { ...g, locked: !g.locked } : g
                  ),
                }),
                'Toggle Guide Lock'
              );
              setGuideContextMenu(null);
            }}
          >
            {guideContextMenu.locked ? 'Unlock Guide' : 'Lock Guide'}
          </button>
          <button
            type="button"
            className="w-full px-3 py-1.5 text-left text-red-400 hover:bg-[#3875d7] hover:text-white transition-none"
            onClick={() => {
              const targetId = guideContextMenu.guideId;
              onUpdateDocument(
                (d) => ({
                  ...d,
                  guides: d.guides.filter((g) => g.id !== targetId),
                }),
                'Delete Guide'
              );
              setGuideContextMenu(null);
            }}
          >
            Delete Guide
          </button>
          <div className="my-1 border-t border-[#444444]" />
          <button
            type="button"
            className="w-full px-3 py-1.5 text-left hover:bg-[#3875d7] hover:text-white transition-none"
            onClick={() => {
              onUpdateDocument(
                (d) => ({
                  ...d,
                  guides: [],
                }),
                'Clear All Guides'
              );
              setGuideContextMenu(null);
            }}
          >
            Clear All Guides
          </button>
        </div>
      )}
    </div>
  );
};

export const CanvasWorkspace = React.memo(CanvasWorkspaceInner);
