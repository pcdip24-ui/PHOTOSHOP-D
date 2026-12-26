import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Plus,
  Trash2,
  FolderPlus,
  Copy,
  Layers,
  ChevronUp,
  ChevronDown,
  Play,
  Circle,
  Square,
  Download,
  Upload,
  Camera,
  Move,
  Grid,
  Search,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronsLeft,
  ChevronsRight,
  ChevronsDownUp,
  ChevronsUpDown,
  PictureInPicture2,
  ArrowRightToLine,
} from 'lucide-react';
import { FloatingPanelBox } from './FloatingWindow';
import { CharacterParagraphPanel } from './CharacterParagraphPanel';
import {
  AdjustmentParams,
  AdjustmentType,
  AnchorPoint,
  BlendMode,
  BrushShape,
  BrushSettings,
  DocumentState,
  Layer,
  LayerStyleSectionId,
  PatternPresetId,
  PixelBuffer,
  RecordedAction,
  TextData,
} from '../engine/types';
import {
  clonePixelBuffer,
  defaultTransform,
  getLayerBounds,
  rasterizeLayerToBuffer,
  renderDocumentToCanvas,
  renderLayerThumbnail,
  renderMaskThumbnail,
} from '../engine/compositor';
import {
  computeFitSelectionViewport,
  computeFitZoomForViewport,
  MAX_ZOOM,
  MIN_ZOOM,
} from '../engine/largeFormatEngine';
import { formatZoomPct } from '../engine/units';
import { rasterizeVectorMaskToAlpha } from '../engine/cropAndVector';
import { computeSelectionBounds } from '../engine/selection';
import { TEXT_WARP_STYLES } from '../engine/textWarp';
import { getActiveStyleLabels, hasActiveLayerStyles } from '../engine/layerStyles';
import {
  ADJUSTMENT_LABELS,
  buildCurveLut,
  computeAutoBrightnessContrast,
  computeAutoLevels,
  computeHistogram,
  createDefaultAdjustmentParams,
} from '../engine/adjustments';
import { hexToRgb, rgbToCmyk, rgbToHex, rgbToHsl, rgbToLab, hslToRgb, cmykToRgb } from '../engine/color';
import { PHOTOSHOP_DEFAULT_SWATCHES, PHOTOSHOP_RECENT_COLORS } from '../engine/storage';
import { runHistogramInWorker } from '../engine/workerClient';

export type PanelId =
  | 'navigator'
  | 'info'
  | 'color'
  | 'swatches'
  | 'properties'
  | 'layers'
  | 'history'
  | 'brushes'
  | 'character'
  | 'actions'
  | 'channels'
  | 'paths';

export interface InfoReadoutHandle {
  update: (x: number, y: number, sampled?: { r: number; g: number; b: number; a: number }) => void;
}

interface RightPanelDockProps {
  doc: DocumentState;
  compositeCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  compositeVersion: number;
  infoReadoutRef: React.MutableRefObject<InfoReadoutHandle | null>;
  dockWidth: number;
  onChangeDockWidth: (w: number) => void;
  viewportWidth?: number;
  autoCollapseOnSmall?: boolean;
  visiblePanels: PanelId[];
  panelOrder: PanelId[];
  onReorderPanels: (next: PanelId[]) => void;
  onTogglePanel: (id: PanelId) => void;
  focusPropertiesToken?: number;
  foregroundColor: string;
  onChangeForegroundColor: (hex: string) => void;
  swatches: string[];
  onAddSwatch: (hex: string) => void;
  brush: BrushSettings;
  brushPresets: BrushSettings[];
  onSelectBrushPreset: (b: BrushSettings) => void;
  onChangeBrush: (patch: Partial<BrushSettings>) => void;
  onSaveCustomBrush: () => void;
  onImportBrushes: (file: File) => void;
  onExportBrushes: () => void;
  actions: RecordedAction[];
  recordingAction: boolean;
  onStartRecordAction: () => void;
  onStopRecordAction: () => void;
  onPlayAction: (action: RecordedAction) => void;
  onOpenBatch: () => void;
  onSelectLayer: (id: string, modifiers?: { shiftKey?: boolean; ctrlOrMetaKey?: boolean }) => void;
  selectedLayerIds?: string[];
  onUpdateLayer: (id: string, updater: (l: Layer) => Layer, historyLabel?: string) => void;
  onAddLayer: (type: 'pixel' | 'group' | 'adjustment' | 'fill', subType?: AdjustmentType | 'solid' | 'gradient' | 'pattern') => void;
  onDeleteLayer: (id: string) => void;
  onDuplicateLayer: (id: string) => void;
  onMoveLayerOrder: (id: string, dir: 'up' | 'down') => void;
  onReorderLayers?: (dragIds: string[], targetId: string, position: 'above' | 'below' | 'into') => void;
  onAddMask: (id: string, invert?: boolean) => void;
  onOpenLayerStyles: (id: string, tab?: LayerStyleSectionId) => void;
  onCopyLayerStyle?: (id: string) => void;
  onPasteLayerStyle?: (id: string) => void;
  onClearLayerStyles?: (id: string) => void;
  hasCopiedLayerStyle?: boolean;
  onLayerContextCommand: (layerId: string, cmd: 'duplicate' | 'rasterize' | 'smart' | 'clip' | 'merge-down' | 'flatten' | 'delete' | 'vector-mask') => void;
  onJumpHistory: (index: number) => void;
  onTakeSnapshot: () => void;
  onUpdateDoc: (updater: (d: DocumentState) => DocumentState, historyLabel?: string) => void;
  onConvertPathToSelection: (pathId: string) => void;
  defaultTextStyle: TextData;
  onChangeTextStyle: (patch: Partial<TextData>, historyLabel?: string) => void;
  onOpenWarpText: () => void;
  renameLayerSignal?: { layerId: string; seq: number } | null;
}

const BLEND_MODES: BlendMode[] = [
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference',
  'exclusion', 'hue', 'saturation', 'color', 'luminosity',
];

const ADJ_BADGE_GLYPH: Record<AdjustmentType, string> = {
  'brightness-contrast': '☼',
  levels: '▥',
  curves: '∿',
  exposure: '±',
  vibrance: '◈',
  'hue-saturation': '◑',
  'color-balance': '⚖',
  'black-white': '◧',
  'photo-filter': '◩',
  'channel-mixer': '⊞',
  'color-lookup': '▤',
  invert: '◐',
  posterize: '◰',
  threshold: '◨',
  'gradient-map': '◪',
  'selective-color': '◎',
  'shadows-highlights': '☀',
  'white-balance': 'WB',
};

const LayerThumbnail = React.memo<{ layer: Layer; docWidth: number; docHeight: number }>(
  ({ layer, docWidth, docHeight }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
      if (ref.current) {
        renderLayerThumbnail(layer, docWidth, docHeight, ref.current);
      }
    }, [layer, docWidth, docHeight]);

    if (layer.type === 'text' || layer.type === 'adjustment' || layer.type === 'group') {
      const badge =
        layer.type === 'text'
          ? 'T'
          : layer.type === 'adjustment'
          ? ADJ_BADGE_GLYPH[layer.adjustment?.type ?? 'brightness-contrast'] ?? '◐'
          : '▤';
      return (
        <div className="w-7 h-5 rounded-sm bg-[#16181c] border border-[#323640] flex items-center justify-center text-[10px] font-mono shrink-0 text-[#cbd5e1]">
          {badge}
        </div>
      );
    }
    return (
      <canvas
        ref={ref}
        width={28}
        height={20}
        className="w-7 h-5 rounded-sm bg-checkerboard border border-[#323640] shrink-0"
      />
    );
  },
  (prev, next) =>
    prev.docWidth === next.docWidth &&
    prev.docHeight === next.docHeight &&
    prev.layer.type === next.layer.type &&
    prev.layer.pixels === next.layer.pixels &&
    prev.layer.shape === next.layer.shape &&
    prev.layer.fill === next.layer.fill &&
    prev.layer.adjustment?.type === next.layer.adjustment?.type &&
    (prev.layer.type !== 'shape' ||
      (prev.layer.transform.x === next.layer.transform.x && prev.layer.transform.y === next.layer.transform.y))
);

const LayerMaskThumbnail = React.memo<{
  mask: NonNullable<Layer['mask']>;
  enabled: boolean;
  editing: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}>(
  ({ mask, enabled, editing, onClick }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
      if (ref.current) {
        renderMaskThumbnail(mask, ref.current);
      }
    }, [mask]);

    return (
      <button
        type="button"
        data-layer-mask-thumb="true"
        data-editing-mask={editing ? 'true' : 'false'}
        title={
          editing
            ? 'Editing Layer Mask (paint Black to hide, White to reveal) — Shift+Click to disable/enable'
            : 'Click to edit Layer Mask (Shift+Click to disable/enable)'
        }
        onClick={onClick}
        className={`relative w-7 h-5 rounded-sm overflow-hidden shrink-0 border transition-all ${
          editing
            ? 'border-white ring-1 ring-[#3b82f6] shadow-[0_0_0_1px_rgba(255,255,255,0.65)]'
            : 'border-[#5a6070] hover:border-[#9ca3af]'
        }`}
      >
        <canvas ref={ref} width={28} height={20} className="w-full h-full block" />
        {!enabled && (
          <svg
            viewBox="0 0 28 20"
            className="absolute inset-0 w-full h-full bg-black/35 pointer-events-none"
          >
            <line x1="2" y1="2" x2="26" y2="18" stroke="#ef4444" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="26" y1="2" x2="2" y2="18" stroke="#ef4444" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        )}
      </button>
    );
  },
  (prev, next) =>
    prev.mask === next.mask &&
    prev.enabled === next.enabled &&
    prev.editing === next.editing
);

const RightPanelDockInner: React.FC<RightPanelDockProps> = ({
  doc,
  compositeCanvasRef,
  compositeVersion,
  infoReadoutRef,
  dockWidth,
  onChangeDockWidth,
  viewportWidth,
  autoCollapseOnSmall = true,
  visiblePanels,
  panelOrder,
  onReorderPanels,
  onTogglePanel,
  focusPropertiesToken,
  foregroundColor,
  onChangeForegroundColor,
  swatches,
  onAddSwatch,
  brush,
  brushPresets,
  onSelectBrushPreset,
  onChangeBrush,
  onSaveCustomBrush,
  onImportBrushes,
  onExportBrushes,
  actions,
  recordingAction,
  onStartRecordAction,
  onStopRecordAction,
  onPlayAction,
  onOpenBatch,
  onSelectLayer,
  selectedLayerIds = [],
  onUpdateLayer,
  onAddLayer,
  onDeleteLayer,
  onDuplicateLayer,
  onMoveLayerOrder,
  onReorderLayers,
  onAddMask,
  onOpenLayerStyles,
  onCopyLayerStyle,
  onPasteLayerStyle,
  onClearLayerStyles,
  hasCopiedLayerStyle,
  onLayerContextCommand,
  onJumpHistory,
  onTakeSnapshot,
  onUpdateDoc,
  onConvertPathToSelection,
  defaultTextStyle,
  onChangeTextStyle,
  onOpenWarpText,
  renameLayerSignal,
}) => {
  const navCanvasRef = useRef<HTMLCanvasElement>(null);
  const histCanvasRef = useRef<HTMLCanvasElement>(null);
  const brushPreviewRef = useRef<HTMLCanvasElement>(null);
  const infoTextRef = useRef<HTMLDivElement>(null);
  const underlyingScratchRef = useRef<HTMLCanvasElement | null>(null);
  const histScratchRef = useRef<HTMLCanvasElement | null>(null);

  const [dockCollapsed, setDockCollapsed] = useState(
    () => autoCollapseOnSmall && typeof window !== 'undefined' && window.innerWidth < 920
  );
  const autoCollapsedRef = useRef(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [adjMenuPos, setAdjMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [fxMenuState, setFxMenuState] = useState<{ layerId: string; x: number; y: number } | null>(null);
  const [expandedFxLayers, setExpandedFxLayers] = useState<Record<string, boolean>>({});
  const [colorTab, setColorTab] = useState<'RGB' | 'HSL' | 'CMYK' | 'Lab'>('RGB');
  const [psColorPanelTab, setPsColorPanelTab] = useState<'color' | 'swatches'>('swatches');
  const [recentSwatches, setRecentSwatches] = useState<string[]>(() => [...PHOTOSHOP_RECENT_COLORS]);
  const [swatchMenuOpen, setSwatchMenuOpen] = useState(false);
  const [balanceTone, setBalanceTone] = useState<'shadows' | 'midtones' | 'highlights'>('midtones');
  const [mixerOutChannel, setMixerOutChannel] = useState<'r' | 'g' | 'b'>('r');
  const [dragPanelId, setDragPanelId] = useState<PanelId | null>(null);
  const [layerQuery, setLayerQuery] = useState('');
  const [layerScrollTop, setLayerScrollTop] = useState(0);
  const [draggedLayerIds, setDraggedLayerIds] = useState<string[] | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: 'above' | 'below' | 'into' } | null>(null);
  const [layerCtxMenu, setLayerCtxMenu] = useState<{ layerId: string; x: number; y: number } | null>(null);
  const [renamingLayerId, setRenamingLayerId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);
  const lastRenameSeqRef = useRef(renameLayerSignal?.seq ?? 0);
  const [draggingCurvePt, setDraggingCurvePt] = useState<number | null>(null);
  const [floatingPanels, setFloatingPanels] = useState<
    Partial<Record<PanelId, { x: number; y: number; width: number; z: number }>>
  >({});
  const topFloatZRef = useRef(41);
  const resizingRef = useRef(false);
  const lastFocusTokenRef = useRef(focusPropertiesToken ?? 0);
  const panelRafRef = useRef<number | null>(null);
  const panelPendingTaskRef = useRef<(() => void) | null>(null);

  const startInlineRename = (layer: Pick<Layer, 'id' | 'name'>) => {
    setCollapsed((c) => (c.layers ? { ...c, layers: false } : c));
    setRenamingLayerId(layer.id);
    setRenameDraft(layer.name);
    window.requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  };

  const commitInlineRename = (layer: Pick<Layer, 'id' | 'name'>) => {
    const trimmed = renameDraft.trim();
    setRenamingLayerId((cur) => (cur === layer.id ? null : cur));
    if (trimmed && trimmed !== layer.name) {
      onUpdateLayer(layer.id, (l) => ({ ...l, name: trimmed }), 'Rename Layer');
    }
  };

  useEffect(() => {
    if (!renameLayerSignal || renameLayerSignal.seq === lastRenameSeqRef.current) return;
    lastRenameSeqRef.current = renameLayerSignal.seq;
    const target = doc.layers.find((l) => l.id === renameLayerSignal.layerId);
    if (target) {
      startInlineRename(target);
    }
  }, [doc.layers, renameLayerSignal]);

  const schedulePanelRaf = (fn: () => void) => {
    panelPendingTaskRef.current = fn;
    if (panelRafRef.current === null) {
      panelRafRef.current = window.requestAnimationFrame(() => {
        panelRafRef.current = null;
        const task = panelPendingTaskRef.current;
        panelPendingTaskRef.current = null;
        task?.();
      });
    }
  };

  useEffect(() => {
    return () => {
      if (panelRafRef.current !== null) {
        window.cancelAnimationFrame(panelRafRef.current);
      }
    };
  }, []);

  const activeLayer = doc.layers.find((l) => l.id === doc.activeLayerId) ?? null;

  // Bind live Info panel DOM updater (0 React re-renders during cursor hover)
  useEffect(() => {
    infoReadoutRef.current = {
      update: (x, y, sampled) => {
        if (!infoTextRef.current) return;
        if (sampled) {
          const hex = rgbToHex({ r: sampled.r, g: sampled.g, b: sampled.b });
          const cmyk = rgbToCmyk({ r: sampled.r, g: sampled.g, b: sampled.b });
          infoTextRef.current.innerHTML =
            `<div>R:<b>${sampled.r}</b> G:<b>${sampled.g}</b> B:<b>${sampled.b}</b> · ${hex}</div>` +
            `<div>C:${cmyk.c}% M:${cmyk.m}% Y:${cmyk.y}% K:${cmyk.k}% · X:${x} Y:${y}</div>`;
        } else {
          const firstLine = infoTextRef.current.firstElementChild?.outerHTML ?? '<div>RGB: --</div>';
          infoTextRef.current.innerHTML = `${firstLine}<div>X:${x} Y:${y}</div>`;
        }
      },
    };
    return () => {
      infoReadoutRef.current = null;
    };
  }, [infoReadoutRef]);

  // Navigator thumbnail drawn cleanly from shared composite canvas (NO duplicate renderDocumentToCanvas!)
  useEffect(() => {
    if (!visiblePanels.includes('navigator') || !navCanvasRef.current || !compositeCanvasRef.current) return;
    const nav = navCanvasRef.current;
    const ctx = nav.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, nav.width, nav.height);
    const scale = Math.min(nav.width / doc.width, nav.height / doc.height);
    const dw = doc.width * scale;
    const dh = doc.height * scale;
    const ox = (nav.width - dw) / 2;
    const oy = (nav.height - dh) / 2;
    ctx.drawImage(compositeCanvasRef.current, ox, oy, dw, dh);

    // Draw Photoshop red viewport rectangle (accurate even at 0.5% zoom on 100-ft banners!)
    const approxAvailW = typeof window !== 'undefined' ? Math.max(240, window.innerWidth - 420) : 960;
    const approxAvailH = typeof window !== 'undefined' ? Math.max(200, window.innerHeight - 170) : 680;
    const safeZoom = Math.max(MIN_ZOOM, doc.zoom);
    const viewWorldW = approxAvailW / safeZoom;
    const viewWorldH = approxAvailH / safeZoom;
    const viewW = Math.max(6, Math.min(dw, viewWorldW * scale));
    const viewH = Math.max(6, Math.min(dh, viewWorldH * scale));
    const cx = ox + dw / 2 - (doc.panX / safeZoom) * scale;
    const cy = oy + dh / 2 - (doc.panY / safeZoom) * scale;
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      Math.max(ox, Math.min(ox + dw - viewW, cx - viewW / 2)),
      Math.max(oy, Math.min(oy + dh - viewH, cy - viewH / 2)),
      viewW,
      viewH
    );
  }, [compositeCanvasRef, compositeVersion, doc.width, doc.height, doc.zoom, doc.panX, doc.panY, visiblePanels]);

  // Live RGB/Luminance Histogram drawn from downsampled 160x100 composite off the main thread via Worker Pool
  useEffect(() => {
    if (!visiblePanels.includes('info') || !histCanvasRef.current || !compositeCanvasRef.current) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const srcCanvas = compositeCanvasRef.current;
      const c = histCanvasRef.current;
      if (!srcCanvas || !c || cancelled) return;
      if (!histScratchRef.current) {
        histScratchRef.current = document.createElement('canvas');
        histScratchRef.current.width = 160;
        histScratchRef.current.height = 100;
      }
      const scratch = histScratchRef.current;
      const hCtx = scratch.getContext('2d', { willReadFrequently: true });
      const ctx = c.getContext('2d');
      if (!hCtx || !ctx) return;

      hCtx.clearRect(0, 0, scratch.width, scratch.height);
      hCtx.drawImage(srcCanvas, 0, 0, scratch.width, scratch.height);
      const img = hCtx.getImageData(0, 0, scratch.width, scratch.height);

      void runHistogramInWorker(
        { width: scratch.width, height: scratch.height, data: img.data },
        () => cancelled
      ).then((hist) => {
        if (!hist || cancelled || !histCanvasRef.current) return;
        const targetCtx = histCanvasRef.current.getContext('2d');
        if (!targetCtx) return;
        const cw = histCanvasRef.current.width;
        const ch = histCanvasRef.current.height;
        targetCtx.clearRect(0, 0, cw, ch);

        const drawChannel = (arr: Uint32Array, color: string) => {
          targetCtx.fillStyle = color;
          targetCtx.beginPath();
          targetCtx.moveTo(0, ch);
          for (let x = 0; x < 256; x++) {
            const px = (x / 255) * cw;
            const h = Math.min(ch, (arr[x] / hist.maxCount) * ch);
            targetCtx.lineTo(px, ch - h);
          }
          targetCtx.lineTo(cw, ch);
          targetCtx.closePath();
          targetCtx.fill();
        };
        drawChannel(hist.r, 'rgba(239,68,68,0.45)');
        drawChannel(hist.g, 'rgba(34,197,94,0.45)');
        drawChannel(hist.b, 'rgba(59,130,246,0.45)');
        drawChannel(hist.l, 'rgba(241,245,249,0.55)');
      });
    }, 65);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [compositeCanvasRef, compositeVersion, visiblePanels]);

  // Live Brush stroke preview
  useEffect(() => {
    if (!visiblePanels.includes('brushes') || !brushPreviewRef.current) return;
    const c = brushPreviewRef.current;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.strokeStyle = foregroundColor;
    ctx.lineCap = brush.shape === 'square' ? 'square' : 'round';
    ctx.lineWidth = Math.min(28, Math.max(2, brush.size * 0.4));
    ctx.globalAlpha = brush.opacity / 100;
    ctx.beginPath();
    for (let x = 14; x < c.width - 14; x += 4) {
      const t = (x - 14) / (c.width - 28);
      const y = c.height / 2 + Math.sin(t * Math.PI * 2) * 14;
      if (x === 14) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }, [brush, foregroundColor, visiblePanels]);

  // Resize handle
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const maxAllowed = Math.max(220, Math.min(460, Math.round(window.innerWidth * 0.42)));
      const next = Math.max(220, Math.min(maxAllowed, window.innerWidth - e.clientX));
      onChangeDockWidth(next);
    };
    const onUp = () => {
      resizingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [onChangeDockWidth]);

  useEffect(() => {
    if (!fxMenuState && !adjMenuPos) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFxMenuState(null);
        setAdjMenuPos(null);
      }
    };
    const onClickAway = () => {
      setFxMenuState(null);
      setAdjMenuPos(null);
    };
    window.addEventListener('keydown', onKey);
    const id = window.setTimeout(() => window.addEventListener('click', onClickAway), 0);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClickAway);
    };
  }, [fxMenuState, adjMenuPos]);

  useEffect(() => {
    const token = focusPropertiesToken ?? 0;
    if (token !== lastFocusTokenRef.current) {
      lastFocusTokenRef.current = token;
      setDockCollapsed(false);
      setCollapsed((prev) => (prev.properties ? { ...prev, properties: false } : prev));
    }
  }, [focusPropertiesToken]);

  useEffect(() => {
    if (!autoCollapseOnSmall || viewportWidth === undefined) return;
    if (viewportWidth < 900 && !dockCollapsed) {
      autoCollapsedRef.current = true;
      setDockCollapsed(true);
    } else if (viewportWidth >= 1040 && autoCollapsedRef.current) {
      autoCollapsedRef.current = false;
      setDockCollapsed(false);
    }
  }, [autoCollapseOnSmall, viewportWidth, dockCollapsed]);

  const effectiveDockWidth = Math.max(
    220,
    Math.min(dockWidth, Math.round((viewportWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1440)) * 0.34))
  );

  const getUnderlyingBufferForActive = () => {
    const activeIdx = activeLayer ? doc.layers.findIndex((l) => l.id === activeLayer.id) : -1;
    if (activeIdx > 0) {
      if (!underlyingScratchRef.current) {
        underlyingScratchRef.current = document.createElement('canvas');
      }
      const c = underlyingScratchRef.current;
      renderDocumentToCanvas(doc, c, { skipColorMode: true, maxLayerIndex: activeIdx - 1 });
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const img = ctx.getImageData(0, 0, doc.width, doc.height);
        return { width: doc.width, height: doc.height, data: img.data };
      }
    }
    const comp = compositeCanvasRef.current;
    if (!comp) return null;
    const cCtx = comp.getContext('2d', { willReadFrequently: true });
    if (!cCtx) return null;
    const img = cCtx.getImageData(0, 0, comp.width, comp.height);
    return { width: comp.width, height: comp.height, data: img.data };
  };

  const propHistogram = useMemo(() => {
    if (!visiblePanels.includes('properties') || activeLayer?.type !== 'adjustment') return null;
    const t = activeLayer.adjustment?.type;
    if (t !== 'levels' && t !== 'curves' && t !== 'threshold') return null;
    const comp = compositeCanvasRef.current;
    if (!comp) return null;
    if (!histScratchRef.current) {
      histScratchRef.current = document.createElement('canvas');
      histScratchRef.current.width = 160;
      histScratchRef.current.height = 100;
    }
    const scratch = histScratchRef.current;
    const hCtx = scratch.getContext('2d', { willReadFrequently: true });
    if (!hCtx) return null;
    hCtx.clearRect(0, 0, scratch.width, scratch.height);
    hCtx.drawImage(comp, 0, 0, scratch.width, scratch.height);
    const img = hCtx.getImageData(0, 0, scratch.width, scratch.height);
    return computeHistogram({ width: scratch.width, height: scratch.height, data: img.data });
  }, [activeLayer?.id, activeLayer?.adjustment?.type, compositeCanvasRef, compositeVersion, visiblePanels]);

  const rgb = hexToRgb(foregroundColor);
  const hsl = rgbToHsl(rgb);
  const cmyk = rgbToCmyk(rgb);
  const lab = rgbToLab(rgb);

  const PANEL_TITLES: Record<PanelId, string> = {
    navigator: 'Navigator',
    info: 'Histogram & Info',
    color: 'Color',
    swatches: 'Swatches',
    properties: 'Properties',
    layers: 'Layers',
    history: 'History',
    brushes: 'Brushes & Presets',
    character: 'Character & Paragraph',
    actions: 'Actions & Batch',
    channels: 'Channels',
    paths: 'Paths',
  };

  const orderedVisible = panelOrder.filter((p) => visiblePanels.includes(p));

  const renderCurvesEditor = (layer: Layer) => {
    const adj = layer.adjustment!;
    const pts = adj.curvePoints ?? [{ x: 0, y: 0 }, { x: 128, y: 128 }, { x: 255, y: 255 }];
    const lut = buildCurveLut(pts);
    const W = 216;
    const H = 144;
    const pathD = Array.from({ length: 64 }, (_, i) => {
      const vx = Math.round((i / 63) * 255);
      const px = (vx / 255) * W;
      const py = H - (lut[vx] / 255) * H;
      return `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
    }).join(' ');

    const handleSvgPointer = (e: React.PointerEvent<SVGSVGElement>, isDown: boolean) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const vx = Math.max(0, Math.min(255, Math.round(((e.clientX - rect.left) / rect.width) * 255)));
      const vy = Math.max(0, Math.min(255, Math.round((1 - (e.clientY - rect.top) / rect.height) * 255)));
      if (isDown) {
        const hitIdx = pts.findIndex((p) => Math.hypot(p.x - vx, p.y - vy) < 18);
        if (hitIdx >= 0) {
          setDraggingCurvePt(hitIdx);
        } else {
          const next = [...pts, { x: vx, y: vy }].sort((a, b) => a.x - b.x);
          setDraggingCurvePt(next.findIndex((p) => p.x === vx && p.y === vy));
          onUpdateLayer(layer.id, (l) => ({ ...l, adjustment: { ...l.adjustment!, curvePoints: next } }));
        }
      } else if (draggingCurvePt !== null && e.buttons === 1) {
        const next = pts.map((p, idx) => (idx === draggingCurvePt ? { x: idx === 0 ? 0 : idx === pts.length - 1 ? 255 : vx, y: vy } : p));
        schedulePanelRaf(() => {
          onUpdateLayer(layer.id, (l) => ({ ...l, adjustment: { ...l.adjustment!, curvePoints: next } }));
        });
      }
    };

    const selectedPt = draggingCurvePt !== null ? pts[draggingCurvePt] : null;
    const curveChannel = adj.curveChannel ?? 'rgb';
    const histBins = propHistogram
      ? curveChannel === 'r'
        ? propHistogram.r
        : curveChannel === 'g'
        ? propHistogram.g
        : curveChannel === 'b'
        ? propHistogram.b
        : propHistogram.l
      : null;

    let histPathD = '';
    if (histBins && propHistogram) {
      const ptsHist: string[] = [`M0,${H}`];
      const maxC = Math.max(1, propHistogram.maxCount);
      for (let i = 0; i < 64; i++) {
        const binIdx = Math.min(255, Math.round((i / 63) * 255));
        const px = (i / 63) * W;
        const py = H - Math.min(H * 0.9, (histBins[binIdx] / maxC) * H * 0.9);
        ptsHist.push(`L${px.toFixed(1)},${py.toFixed(1)}`);
      }
      ptsHist.push(`L${W},${H} Z`);
      histPathD = ptsHist.join(' ');
    }

    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <select
            value="custom"
            onChange={(e) => {
              const preset = e.target.value;
              let nextPts = [{ x: 0, y: 0 }, { x: 255, y: 255 }];
              if (preset === 'medium-contrast') nextPts = [{ x: 0, y: 0 }, { x: 64, y: 50 }, { x: 192, y: 206 }, { x: 255, y: 255 }];
              else if (preset === 'strong-contrast') nextPts = [{ x: 0, y: 0 }, { x: 64, y: 38 }, { x: 192, y: 218 }, { x: 255, y: 255 }];
              else if (preset === 'darker') nextPts = [{ x: 0, y: 0 }, { x: 128, y: 98 }, { x: 255, y: 255 }];
              else if (preset === 'lighter') nextPts = [{ x: 0, y: 0 }, { x: 128, y: 158 }, { x: 255, y: 255 }];
              else if (preset === 'negative') nextPts = [{ x: 0, y: 255 }, { x: 255, y: 0 }];
              else if (preset === 'cross-process') nextPts = [{ x: 0, y: 12 }, { x: 75, y: 60 }, { x: 185, y: 210 }, { x: 255, y: 242 }];
              if (preset !== 'custom') {
                onUpdateLayer(layer.id, (l) => ({
                  ...l,
                  adjustment: { ...l.adjustment!, curvePoints: nextPts },
                }));
              }
            }}
            className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px]"
          >
            <option value="custom">Preset: Custom</option>
            <option value="default">Default (Linear)</option>
            <option value="medium-contrast">Medium Contrast</option>
            <option value="strong-contrast">Strong Contrast</option>
            <option value="lighter">Lighter</option>
            <option value="darker">Darker</option>
            <option value="cross-process">Cross Process</option>
            <option value="negative">Negative</option>
          </select>
          <select
            value={curveChannel}
            onChange={(e) =>
              onUpdateLayer(layer.id, (l) => ({
                ...l,
                adjustment: { ...l.adjustment!, curveChannel: e.target.value as 'rgb' | 'r' | 'g' | 'b' },
              }))
            }
            className="bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px]"
          >
            <option value="rgb">RGB</option>
            <option value="r">Red</option>
            <option value="g">Green</option>
            <option value="b">Blue</option>
          </select>
          <button
            type="button"
            onClick={() =>
              onUpdateLayer(layer.id, (l) => ({
                ...l,
                adjustment: { ...l.adjustment!, curvePoints: [{ x: 0, y: 0 }, { x: 255, y: 255 }] },
              }))
            }
            className="px-1.5 py-0.5 rounded bg-[#272a33] hover:bg-[#323642] text-[10px] whitespace-nowrap"
          >
            Reset
          </button>
        </div>
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          onPointerDown={(e) => handleSvgPointer(e, true)}
          onPointerMove={(e) => handleSvgPointer(e, false)}
          onPointerUp={() => setDraggingCurvePt(null)}
          onPointerLeave={() => setDraggingCurvePt(null)}
          className="w-full bg-[#141518] border border-[#2c303a] rounded cursor-crosshair select-none"
        >
          {histPathD && <path d={histPathD} fill="rgba(148,163,184,0.22)" />}
          {[0.25, 0.5, 0.75].map((q) => (
            <g key={q}>
              <line x1={W * q} y1={0} x2={W * q} y2={H} stroke="#262932" strokeWidth={1} />
              <line x1={0} y1={H * q} x2={W} y2={H * q} stroke="#262932" strokeWidth={1} />
            </g>
          ))}
          <line x1={0} y1={H} x2={W} y2={0} stroke="#3f4452" strokeDasharray="3" strokeWidth={1} />
          <path d={pathD} fill="none" stroke={curveChannel === 'r' ? '#ef4444' : curveChannel === 'g' ? '#22c55e' : curveChannel === 'b' ? '#3b82f6' : '#f8fafc'} strokeWidth={2} />
          {pts.map((p, idx) => (
            <circle
              key={idx}
              cx={(p.x / 255) * W}
              cy={H - (p.y / 255) * H}
              r={idx === draggingCurvePt ? 5 : 4}
              fill="#ffffff"
              stroke="#2563eb"
              strokeWidth={1.5}
            />
          ))}
        </svg>
        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#9ca3af]">
          <span>In: {selectedPt ? selectedPt.x : '--'}</span>
          <span>Out: {selectedPt ? selectedPt.y : '--'}</span>
          {pts.length > 2 && (
            <button
              type="button"
              onClick={() => {
                if (pts.length <= 2) return;
                onUpdateLayer(layer.id, (l) => ({
                  ...l,
                  adjustment: { ...l.adjustment!, curvePoints: [pts[0], pts[pts.length - 1]] },
                }));
              }}
              className="text-[#93c5fd] hover:text-white"
            >
              Clear Midpoints
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderPanelContent = (id: PanelId) => {
    switch (id) {
      case 'navigator': {
        const availW = typeof window !== 'undefined' ? Math.max(240, window.innerWidth - 420) : 960;
        const availH = typeof window !== 'undefined' ? Math.max(200, window.innerHeight - 170) : 680;
        const panFromNavEvent = (el: HTMLDivElement, clientX: number, clientY: number) => {
          const rect = el.getBoundingClientRect();
          const scale = Math.min(rect.width / Math.max(1, doc.width), rect.height / Math.max(1, doc.height));
          const dw = doc.width * scale;
          const dh = doc.height * scale;
          const ox = (rect.width - dw) / 2;
          const oy = (rect.height - dh) / 2;
          const nx = Math.max(-0.5, Math.min(0.5, (clientX - rect.left - ox) / Math.max(1, dw) - 0.5));
          const ny = Math.max(-0.5, Math.min(0.5, (clientY - rect.top - oy) / Math.max(1, dh) - 0.5));
          onUpdateDoc((d) => ({
            ...d,
            panX: -nx * d.width * d.zoom,
            panY: -ny * d.height * d.zoom,
          }));
        };
        // Smooth logarithmic slider mapping: 0..1000 -> MIN_ZOOM (0.5%) .. MAX_ZOOM (3200%)
        const sliderVal = Math.round(
          ((Math.log(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, doc.zoom))) - Math.log(MIN_ZOOM)) /
            (Math.log(MAX_ZOOM) - Math.log(MIN_ZOOM))) *
            1000
        );
        return (
          <div className="p-2.5 space-y-2">
            <div
              onPointerDown={(e) => {
                const target = e.currentTarget;
                target.setPointerCapture(e.pointerId);
                panFromNavEvent(target, e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (e.buttons !== 1) return;
                const target = e.currentTarget;
                schedulePanelRaf(() => panFromNavEvent(target, e.clientX, e.clientY));
              }}
              title="Click or drag to pan viewport across document"
              className="bg-[#141518] border border-[#2c303a] rounded flex items-center justify-center p-1 cursor-grab active:cursor-grabbing"
            >
              <canvas ref={navCanvasRef} width={220} height={106} className="max-w-full pointer-events-none" />
            </div>
            <div className="flex items-center gap-1.5 text-[11px]">
              <button
                type="button"
                aria-label="Zoom Out"
                onClick={() => onUpdateDoc((d) => ({ ...d, zoom: Math.max(MIN_ZOOM, d.zoom * 0.8) }))}
                className="p-1 rounded hover:bg-[#272a33] text-[#9ca3af] hover:text-white"
              >
                <ZoomOut className="w-3 h-3" />
              </button>
              <input
                type="range"
                aria-label="Zoom Slider"
                min={0}
                max={1000}
                value={Math.max(0, Math.min(1000, sliderVal))}
                onChange={(e) => {
                  const t = Number(e.target.value) / 1000;
                  const z = Number((MIN_ZOOM * Math.pow(MAX_ZOOM / MIN_ZOOM, t)).toFixed(4));
                  schedulePanelRaf(() => onUpdateDoc((d) => ({ ...d, zoom: z })));
                }}
                className="flex-1 accent-[#3b82f6]"
              />
              <button
                type="button"
                aria-label="Zoom In"
                onClick={() => onUpdateDoc((d) => ({ ...d, zoom: Math.min(MAX_ZOOM, d.zoom * 1.25) }))}
                className="p-1 rounded hover:bg-[#272a33] text-[#9ca3af] hover:text-white"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
              <span className="font-mono tabular-nums text-[#9ca3af] w-13 text-right">{formatZoomPct(doc.zoom)}</span>
            </div>
            <div className="grid grid-cols-5 gap-1 text-[9.5px]">
              <button
                type="button"
                title="Fit Entire Document to Screen (Ctrl+0)"
                onClick={() =>
                  onUpdateDoc((d) => ({
                    ...d,
                    zoom: computeFitZoomForViewport(d.width, d.height, availW, availH, 'contain'),
                    panX: 0,
                    panY: 0,
                    rotation: 0,
                  }))
                }
                className="py-1 rounded bg-[#1d2028] hover:bg-[#2a2f3a] border border-[#2d323e] text-[#cbd5e1] hover:text-white"
              >
                Fit
              </button>
              <button
                type="button"
                title="Fit Document Width"
                onClick={() =>
                  onUpdateDoc((d) => ({
                    ...d,
                    zoom: computeFitZoomForViewport(d.width, d.height, availW, availH, 'width'),
                    panX: 0,
                    panY: 0,
                  }))
                }
                className="py-1 rounded bg-[#1d2028] hover:bg-[#2a2f3a] border border-[#2d323e] text-[#cbd5e1] hover:text-white"
              >
                Fit W
              </button>
              <button
                type="button"
                title="Fit Document Height"
                onClick={() =>
                  onUpdateDoc((d) => ({
                    ...d,
                    zoom: computeFitZoomForViewport(d.width, d.height, availW, availH, 'height'),
                    panX: 0,
                    panY: 0,
                  }))
                }
                className="py-1 rounded bg-[#1d2028] hover:bg-[#2a2f3a] border border-[#2d323e] text-[#cbd5e1] hover:text-white"
              >
                Fit H
              </button>
              <button
                type="button"
                title="Fit Active Selected Layer"
                onClick={() => {
                  const active = doc.layers.find((l) => l.id === doc.activeLayerId);
                  if (!active) return;
                  const b = getLayerBounds(active, doc.width, doc.height);
                  const vp = computeFitSelectionViewport(b, doc.width, doc.height, availW, availH);
                  onUpdateDoc((d) => ({ ...d, ...vp }));
                }}
                className="py-1 rounded bg-[#1d2028] hover:bg-[#2a2f3a] border border-[#2d323e] text-[#cbd5e1] hover:text-white"
              >
                Sel
              </button>
              <button
                type="button"
                title="Actual Pixels (100%)"
                onClick={() => onUpdateDoc((d) => ({ ...d, zoom: 1, panX: 0, panY: 0 }))}
                className="py-1 rounded bg-[#1d2028] hover:bg-[#2a2f3a] border border-[#2d323e] text-[#cbd5e1] hover:text-white"
              >
                100%
              </button>
            </div>
          </div>
        );
      }

      case 'info':
        return (
          <div className="p-2.5 space-y-2 text-[10px]">
            <canvas ref={histCanvasRef} width={220} height={74} className="w-full bg-[#141518] border border-[#2c303a] rounded" />
            <div ref={infoTextRef} className="bg-[#16181c] border border-[#2b2f38] rounded p-2 font-mono tabular-nums space-y-0.5 text-[#cbd5e1]">
              <div>R:-- G:-- B:-- · #------</div>
              <div>C:--% M:--% Y:--% K:--% · X:0 Y:0</div>
            </div>
          </div>
        );

      case 'color':
      case 'swatches': {
        const activeTab = id === 'swatches' ? 'swatches' : psColorPanelTab;
        const pickSwatch = (hex: string) => {
          const upper = hex.toUpperCase();
          onChangeForegroundColor(upper);
          setRecentSwatches((prev) => [upper, ...prev.filter((c) => c.toUpperCase() !== upper)].slice(0, 16));
        };
        const displaySwatches = swatches.length >= 40 ? swatches : PHOTOSHOP_DEFAULT_SWATCHES;
        return (
          <div className="bg-[#4b4b4b] text-[#e5e5e5] select-none border-t border-[#323232]">
            {/* Photoshop Color | Swatches Tab Bar + Hamburger Menu */}
            <div className="relative flex items-end justify-between bg-[#3c3c3c] border-b border-[#2e2e2e] px-0 pt-1">
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => setPsColorPanelTab('color')}
                  className={`px-3 py-1 text-[11px] font-medium transition-colors border-t border-r border-[#2e2e2e] ${
                    activeTab === 'color' && id === 'color'
                      ? 'bg-[#4b4b4b] text-white -mb-px pb-[5px]'
                      : 'bg-[#3c3c3c] text-[#b4b4b4] hover:text-white'
                  }`}
                >
                  Color
                </button>
                <button
                  type="button"
                  onClick={() => setPsColorPanelTab('swatches')}
                  className={`px-3 py-1 text-[11px] font-semibold transition-colors border-t border-r border-[#2e2e2e] ${
                    activeTab === 'swatches'
                      ? 'bg-[#4b4b4b] text-white -mb-px pb-[5px]'
                      : 'bg-[#3c3c3c] text-[#b4b4b4] hover:text-white'
                  }`}
                >
                  Swatches
                </button>
              </div>
              <button
                type="button"
                title="Swatches Menu"
                onClick={() => setSwatchMenuOpen((v) => !v)}
                className="px-2 py-1 mb-0.5 text-[#cfcfcf] hover:text-white"
              >
                <svg viewBox="0 0 14 12" className="w-3.5 h-3" fill="currentColor">
                  <rect x="1" y="1" width="12" height="1.2" />
                  <rect x="1" y="4" width="12" height="1.2" />
                  <rect x="1" y="7" width="12" height="1.2" />
                  <rect x="1" y="10" width="12" height="1.2" />
                </svg>
              </button>
              {swatchMenuOpen && (
                <div className="absolute right-1 top-7 z-50 bg-[#323232] border border-[#1e1e1e] rounded-[3px] shadow-2xl py-1 min-w-[178px] text-[11px] text-[#e5e5e5]">
                  <button
                    type="button"
                    onClick={() => {
                      onAddSwatch(foregroundColor);
                      setSwatchMenuOpen(false);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#4f4f4f]"
                  >
                    + Save Foreground to Swatches
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRecentSwatches([...PHOTOSHOP_RECENT_COLORS]);
                      setSwatchMenuOpen(false);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#4f4f4f]"
                  >
                    Restore Recent Colors
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRecentSwatches([]);
                      setSwatchMenuOpen(false);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#4f4f4f]"
                  >
                    Clear Recent Colors
                  </button>
                </div>
              )}
            </div>

            {activeTab === 'swatches' ? (
              <div className="p-2 space-y-2.5 bg-[#4b4b4b]">
                {/* Recent Colors Framed Row (16 cells matching uploaded Photoshop palette) */}
                {recentSwatches.length > 0 && (
                  <div className="border border-[#616161] bg-[#3f3f3f] p-[2px] rounded-[1px]">
                    <div className="grid grid-cols-16 gap-[2px]" style={{ gridTemplateColumns: 'repeat(16, minmax(0, 1fr))' }}>
                      {Array.from({ length: 16 }).map((_, i) => {
                        const hex = recentSwatches[i];
                        if (!hex) {
                          return <div key={`empty-${i}`} className="aspect-square bg-[#363636]" />;
                        }
                        const isSel = foregroundColor.toUpperCase() === hex.toUpperCase();
                        return (
                          <button
                            key={`recent-${i}-${hex}`}
                            type="button"
                            title={`Recent: ${hex}`}
                            onClick={() => pickSwatch(hex)}
                            className={`aspect-square border ${
                              isSel ? 'border-white ring-1 ring-black/60 z-10' : 'border-[#2f2f2f]'
                            }`}
                            style={{ backgroundColor: hex }}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Complete 122-color Adobe Photoshop Default Swatch Grid (15 columns) */}
                <div
                  className="grid gap-[2px] bg-[#3b3b3b] p-[2px] border border-[#323232] max-h-[210px] overflow-y-auto"
                  style={{ gridTemplateColumns: 'repeat(15, minmax(0, 1fr))' }}
                >
                  {displaySwatches.map((hex, idx) => {
                    const isSel = foregroundColor.toUpperCase() === hex.toUpperCase();
                    return (
                      <button
                        key={`sw-${idx}-${hex}`}
                        type="button"
                        title={hex}
                        onClick={() => pickSwatch(hex)}
                        className={`aspect-square border transition-transform ${
                          isSel
                            ? 'border-white ring-1 ring-black/70 scale-110 z-10'
                            : 'border-[#2c2c2c] hover:border-white/80'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    );
                  })}
                </div>

                {/* Compact Add Foreground Action */}
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[10.5px] text-[#cfcfcf]">
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <span
                      className="w-3.5 h-3.5 border border-[#cfcfcf]/80 inline-block"
                      style={{ backgroundColor: foregroundColor }}
                    />
                    {foregroundColor.toUpperCase()}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onAddSwatch(foregroundColor);
                      pickSwatch(foregroundColor);
                    }}
                    className="px-2 py-0.5 rounded-[2px] bg-[#3b3b3b] hover:bg-[#313131] border border-[#616161] text-[#ededed] text-[10.5px]"
                  >
                    + Add Swatch
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-2.5 space-y-2.5 text-[11px] bg-[#4b4b4b]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 bg-[#363636] p-0.5 rounded-[2px] border border-[#2d2d2d]">
                    {(['RGB', 'HSL', 'CMYK', 'Lab'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setColorTab(m)}
                        className={`px-2 py-0.5 rounded-[2px] text-[10px] font-medium ${
                          colorTab === m ? 'bg-[#5c5c5c] text-white' : 'text-[#bdbdbd] hover:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={foregroundColor}
                      onChange={(e) => pickSwatch(e.target.value.toUpperCase())}
                      className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={foregroundColor}
                      onChange={(e) => {
                        if (/^#[0-9A-Fa-f]{6}$/.test(e.target.value)) {
                          pickSwatch(e.target.value.toUpperCase());
                        }
                      }}
                      className="w-16 bg-[#363636] border border-[#5f5f5f] rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] text-white"
                    />
                  </div>
                </div>

                {colorTab === 'RGB' && (
                  <div className="space-y-1.5">
                    {(['r', 'g', 'b'] as const).map((ch) => (
                      <label key={ch} className="flex items-center gap-2">
                        <span className="uppercase font-mono w-4 text-[#d0d0d0]">{ch}</span>
                        <input
                          type="range"
                          min={0}
                          max={255}
                          value={rgb[ch]}
                          onChange={(e) => {
                            const hex = rgbToHex({ ...rgb, [ch]: Number(e.target.value) });
                            schedulePanelRaf(() => onChangeForegroundColor(hex));
                          }}
                          className="flex-1 accent-[#d4d4d4]"
                        />
                        <span className="font-mono tabular-nums w-7 text-right">{rgb[ch]}</span>
                      </label>
                    ))}
                  </div>
                )}

                {colorTab === 'HSL' && (
                  <div className="space-y-1.5">
                    {[
                      { key: 'h' as const, max: 360 },
                      { key: 's' as const, max: 100 },
                      { key: 'l' as const, max: 100 },
                    ].map(({ key, max }) => (
                      <label key={key} className="flex items-center gap-2">
                        <span className="uppercase font-mono w-4 text-[#d0d0d0]">{key}</span>
                        <input
                          type="range"
                          min={0}
                          max={max}
                          value={hsl[key]}
                          onChange={(e) => {
                            const hex = rgbToHex(hslToRgb({ ...hsl, [key]: Number(e.target.value) }));
                            schedulePanelRaf(() => onChangeForegroundColor(hex));
                          }}
                          className="flex-1 accent-[#d4d4d4]"
                        />
                        <span className="font-mono tabular-nums w-7 text-right">{hsl[key]}</span>
                      </label>
                    ))}
                  </div>
                )}

                {colorTab === 'CMYK' && (
                  <div className="space-y-1.5">
                    {(['c', 'm', 'y', 'k'] as const).map((ch) => (
                      <label key={ch} className="flex items-center gap-2">
                        <span className="uppercase font-mono w-4 text-[#d0d0d0]">{ch}</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={cmyk[ch]}
                          onChange={(e) => {
                            const hex = rgbToHex(cmykToRgb({ ...cmyk, [ch]: Number(e.target.value) }));
                            schedulePanelRaf(() => onChangeForegroundColor(hex));
                          }}
                          className="flex-1 accent-[#d4d4d4]"
                        />
                        <span className="font-mono tabular-nums w-7 text-right">{cmyk[ch]}%</span>
                      </label>
                    ))}
                  </div>
                )}

                {colorTab === 'Lab' && (
                  <div className="grid grid-cols-3 gap-2 font-mono text-[11px] bg-[#363636] p-2 rounded-[2px] border border-[#5f5f5f]">
                    <div>L*: {lab.l}</div>
                    <div>a*: {lab.a}</div>
                    <div>b*: {lab.b}</div>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      }

      case 'properties':
        if (!activeLayer) return <div className="p-3 text-[11px] text-[#6b7280]">No layer selected.</div>;
        return (
          <div className="p-2.5 space-y-2.5 text-[11px]">
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center justify-between bg-[#16181c] px-2 py-1 rounded border border-[#2b2f38]">
                <span className="text-[#9ca3af]">X</span>
                <input
                  type="number"
                  value={Math.round(activeLayer.transform.x)}
                  onChange={(e) =>
                    onUpdateLayer(activeLayer.id, (l) => ({ ...l, transform: { ...l.transform, x: Number(e.target.value) } }))
                  }
                  className="w-14 text-right bg-transparent font-mono tabular-nums"
                />
              </label>
              <label className="flex items-center justify-between bg-[#16181c] px-2 py-1 rounded border border-[#2b2f38]">
                <span className="text-[#9ca3af]">Y</span>
                <input
                  type="number"
                  value={Math.round(activeLayer.transform.y)}
                  onChange={(e) =>
                    onUpdateLayer(activeLayer.id, (l) => ({ ...l, transform: { ...l.transform, y: Number(e.target.value) } }))
                  }
                  className="w-14 text-right bg-transparent font-mono tabular-nums"
                />
              </label>
              <label className="flex items-center justify-between bg-[#16181c] px-2 py-1 rounded border border-[#2b2f38]">
                <span className="text-[#9ca3af]">Rot°</span>
                <input
                  type="number"
                  value={Math.round(activeLayer.transform.rotation)}
                  onChange={(e) =>
                    onUpdateLayer(activeLayer.id, (l) => ({ ...l, transform: { ...l.transform, rotation: Number(e.target.value) } }))
                  }
                  className="w-14 text-right bg-transparent font-mono tabular-nums"
                />
              </label>
              <label className="flex items-center justify-between bg-[#16181c] px-2 py-1 rounded border border-[#2b2f38]">
                <span className="text-[#9ca3af]">Scale</span>
                <input
                  type="number"
                  step={0.05}
                  value={Number(activeLayer.transform.scaleX.toFixed(2))}
                  onChange={(e) => {
                    const s = Math.max(0.05, Number(e.target.value));
                    onUpdateLayer(activeLayer.id, (l) => ({ ...l, transform: { ...l.transform, scaleX: s, scaleY: s } }));
                  }}
                  className="w-14 text-right bg-transparent font-mono tabular-nums"
                />
              </label>
            </div>

            {activeLayer.mask && (
              <div className="pt-2 border-t border-[#2b2e36] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#93c5fd]">Layer Mask</span>
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeLayer.maskEnabled !== false}
                      onChange={(e) =>
                        onUpdateLayer(activeLayer.id, (l) => ({ ...l, maskEnabled: e.target.checked }), 'Toggle Mask')
                      }
                      className="accent-[#3b82f6]"
                    />
                    <span>Enabled</span>
                  </label>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const m = activeLayer.mask!;
                      const inv = new Uint8ClampedArray(m.data.length);
                      for (let i = 0; i < m.data.length; i += 4) {
                        const v = 255 - m.data[i];
                        inv[i] = v;
                        inv[i + 1] = v;
                        inv[i + 2] = v;
                        inv[i + 3] = 255;
                      }
                      onUpdateLayer(activeLayer.id, (l) => ({ ...l, mask: { width: m.width, height: m.height, data: inv } }), 'Invert Mask');
                    }}
                    className="flex-1 py-1 rounded bg-[#272a33] hover:bg-[#323642]"
                  >
                    Invert Mask
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateLayer(activeLayer.id, (l) => ({ ...l, mask: undefined, editingMask: false }), 'Delete Mask')
                    }
                    className="px-2 py-1 rounded bg-[#272a33] hover:bg-red-900/60 text-red-300"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}

            {/* Vector Mask Controls */}
            <div className="pt-2 border-t border-[#2b2e36] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#38bdf8]">Vector Mask</span>
                {activeLayer.vectorMask && (
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeLayer.vectorMaskEnabled !== false}
                      onChange={(e) =>
                        onUpdateLayer(activeLayer.id, (l) => ({ ...l, vectorMaskEnabled: e.target.checked }), 'Toggle Vector Mask')
                      }
                      className="accent-[#3b82f6]"
                    />
                    <span>Enabled</span>
                  </label>
                )}
              </div>
              {activeLayer.vectorMask ? (
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2">
                    <span className="w-14 text-[#9ca3af]">Feather</span>
                    <input
                      type="range"
                      min={0}
                      max={24}
                      value={activeLayer.vectorMaskFeather ?? 0}
                      onChange={(e) =>
                        onUpdateLayer(activeLayer.id, (l) => ({ ...l, vectorMaskFeather: Number(e.target.value) }))
                      }
                      className="flex-1 accent-[#3b82f6]"
                    />
                    <span className="w-9 text-right font-mono tabular-nums">{activeLayer.vectorMaskFeather ?? 0}px</span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateLayer(
                          activeLayer.id,
                          (l) => ({ ...l, vectorMaskInverted: !l.vectorMaskInverted }),
                          'Invert Vector Mask'
                        )
                      }
                      className={`px-2 py-1 rounded ${
                        activeLayer.vectorMaskInverted ? 'bg-[#2563eb] text-white' : 'bg-[#272a33] hover:bg-[#323642]'
                      }`}
                    >
                      {activeLayer.vectorMaskInverted ? 'Inverted' : 'Invert'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const alpha = new Uint8ClampedArray(
                          rasterizeVectorMaskToAlpha(
                            doc.width,
                            doc.height,
                            activeLayer.vectorMask!,
                            activeLayer.vectorMaskClosed !== false,
                            Boolean(activeLayer.vectorMaskInverted),
                            activeLayer.vectorMaskFeather ?? 0
                          )
                        );
                        onUpdateDoc(
                          (d) => ({
                            ...d,
                            selection: {
                              width: doc.width,
                              height: doc.height,
                              data: alpha,
                              bounds: computeSelectionBounds(alpha, doc.width, doc.height),
                            },
                          }),
                          'Vector Mask to Selection'
                        );
                      }}
                      className="flex-1 py-1 rounded bg-[#272a33] hover:bg-[#323642]"
                    >
                      To Selection
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateLayer(
                          activeLayer.id,
                          (l) => ({
                            ...l,
                            vectorMask: undefined,
                            vectorMaskClosed: undefined,
                            vectorMaskEnabled: undefined,
                            vectorMaskFeather: undefined,
                            vectorMaskInverted: undefined,
                          }),
                          'Delete Vector Mask'
                        )
                      }
                      className="px-2 py-1 rounded bg-[#272a33] hover:bg-red-900/60 text-red-300"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const padX = Math.round(doc.width * 0.12);
                      const padY = Math.round(doc.height * 0.12);
                      const rectPts: AnchorPoint[] = [
                        { x: padX, y: padY, inX: padX, inY: padY, outX: padX, outY: padY },
                        { x: doc.width - padX, y: padY, inX: doc.width - padX, inY: padY, outX: doc.width - padX, outY: padY },
                        { x: doc.width - padX, y: doc.height - padY, inX: doc.width - padX, inY: doc.height - padY, outX: doc.width - padX, outY: doc.height - padY },
                        { x: padX, y: doc.height - padY, inX: padX, inY: doc.height - padY, outX: padX, outY: doc.height - padY },
                      ];
                      onUpdateLayer(
                        activeLayer.id,
                        (l) => ({ ...l, vectorMask: rectPts, vectorMaskClosed: true, vectorMaskEnabled: true, vectorMaskFeather: 0, vectorMaskInverted: false }),
                        'Add Vector Mask'
                      );
                    }}
                    className="flex-1 py-1 rounded bg-[#272a33] hover:bg-[#323642] text-[10.5px]"
                  >
                    + Rect Vector Mask
                  </button>
                  {doc.activePathId && doc.paths.find((p) => p.id === doc.activePathId && p.points.length >= 3) && (
                    <button
                      type="button"
                      onClick={() => {
                        const ap = doc.paths.find((p) => p.id === doc.activePathId);
                        if (!ap) return;
                        onUpdateLayer(
                          activeLayer.id,
                          (l) => ({
                            ...l,
                            vectorMask: ap.points.map((p) => ({ ...p })),
                            vectorMaskClosed: ap.closed || ap.points.length >= 3,
                            vectorMaskEnabled: true,
                            vectorMaskFeather: 0,
                            vectorMaskInverted: false,
                          }),
                          'Vector Mask from Path'
                        );
                      }}
                      className="flex-1 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[10.5px]"
                    >
                      From Active Path
                    </button>
                  )}
                </div>
              )}
            </div>

            {activeLayer.type === 'smart' && activeLayer.smartSource && (
              <div className="pt-2 border-t border-[#2b2e36] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#a78bfa]">Smart Object</span>
                  <span className="px-1.5 py-0.5 rounded bg-[#16181c] border border-[#2c303a] text-[9.5px] font-mono text-[#cbd5e1]">
                    {activeLayer.smartSource.linked ? 'Linked Asset' : 'Embedded'}
                  </span>
                </div>
                <div className="text-[10.5px] text-[#9ca3af] truncate">
                  Source: <span className="text-[#e5e7eb]">{activeLayer.smartSource.linkedFileName || activeLayer.smartSource.originalName}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateLayer(
                        activeLayer.id,
                        (l) =>
                          l.smartSource
                            ? {
                                ...l,
                                smartSource: {
                                  ...l.smartSource,
                                  linked: !l.smartSource.linked,
                                  linkedFileName: l.smartSource.linkedFileName || `${l.smartSource.originalName}.png`,
                                  lastSyncedAt: Date.now(),
                                },
                              }
                            : l,
                        activeLayer.smartSource?.linked ? 'Embed Smart Object' : 'Link Smart Object'
                      )
                    }
                    className="flex-1 py-1 rounded bg-[#272a33] hover:bg-[#323642] text-[10.5px]"
                  >
                    {activeLayer.smartSource.linked ? 'Embed Copy' : 'Mark Linked'}
                  </button>
                  <label className="flex-1 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-center cursor-pointer text-[10.5px]">
                    Replace Contents
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        const url = URL.createObjectURL(file);
                        try {
                          const img = new Image();
                          await new Promise<void>((res, rej) => {
                            img.onload = () => res();
                            img.onerror = () => rej(new Error('Image load failed'));
                            img.src = url;
                          });
                          const c = document.createElement('canvas');
                          c.width = img.naturalWidth || 512;
                          c.height = img.naturalHeight || 512;
                          c.getContext('2d')!.drawImage(img, 0, 0);
                          const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
                          const nextBuf: PixelBuffer = { width: c.width, height: c.height, data };
                          onUpdateLayer(
                            activeLayer.id,
                            (l) => ({
                              ...l,
                              pixels: nextBuf,
                              smartSource: {
                                originalName: file.name,
                                pixels: clonePixelBuffer(nextBuf),
                                linked: Boolean(l.smartSource?.linked),
                                linkedFileName: file.name,
                                lastSyncedAt: Date.now(),
                                sourceMime: file.type || 'image/png',
                              },
                            }),
                            'Replace Smart Object Contents'
                          );
                        } finally {
                          URL.revokeObjectURL(url);
                        }
                      }}
                    />
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const raster = rasterizeLayerToBuffer(activeLayer, doc.width, doc.height, doc.paths);
                    onUpdateLayer(
                      activeLayer.id,
                      (l) => ({ ...l, type: 'pixel', pixels: raster, smartSource: undefined, transform: defaultTransform() }),
                      'Rasterize Smart Object'
                    );
                  }}
                  className="w-full py-1 rounded bg-[#272a33] hover:bg-[#323642] text-[10.5px]"
                >
                  Rasterize Smart Object
                </button>
              </div>
            )}

            {activeLayer.type === 'fill' && activeLayer.fill && (
              <div className="space-y-2 pt-2 border-t border-[#2b2e36]">
                <div className="font-medium text-[#93c5fd] capitalize">
                  {activeLayer.fill.kind} Fill Layer
                </div>
                {activeLayer.fill.kind === 'solid' && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#9ca3af]">Fill Color</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={activeLayer.fill.color}
                        onChange={(e) =>
                          onUpdateLayer(activeLayer.id, (l) => ({
                            ...l,
                            fill: l.fill ? { ...l.fill, color: e.target.value.toUpperCase() } : l.fill,
                          }))
                        }
                        className="w-7 h-5 bg-transparent border-0 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={activeLayer.fill.color}
                        onChange={(e) => {
                          if (/^#[0-9A-Fa-f]{6}$/.test(e.target.value)) {
                            onUpdateLayer(activeLayer.id, (l) => ({
                              ...l,
                              fill: l.fill ? { ...l.fill, color: e.target.value.toUpperCase() } : l.fill,
                            }));
                          }
                        }}
                        className="w-16 bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 font-mono text-[10px]"
                      />
                    </div>
                  </div>
                )}

                {activeLayer.fill.kind === 'gradient' && (
                  <div className="space-y-2">
                    <div
                      className="h-5 rounded border border-[#2c303a]"
                      style={{
                        background: `linear-gradient(${activeLayer.fill.angle ?? 90}deg, ${activeLayer.fill.color}, ${activeLayer.fill.color2 ?? '#0F172A'})`,
                      }}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5">
                        <span className="text-[#9ca3af]">Start</span>
                        <input
                          type="color"
                          value={activeLayer.fill.color}
                          onChange={(e) =>
                            onUpdateLayer(activeLayer.id, (l) => ({
                              ...l,
                              fill: l.fill ? { ...l.fill, color: e.target.value.toUpperCase() } : l.fill,
                            }))
                          }
                          className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateLayer(activeLayer.id, (l) => ({
                            ...l,
                            fill: l.fill ? { ...l.fill, color: l.fill.color2 ?? '#0F172A', color2: l.fill.color } : l.fill,
                          }))
                        }
                        className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323642] text-[10px]"
                      >
                        Reverse
                      </button>
                      <label className="flex items-center gap-1.5">
                        <span className="text-[#9ca3af]">End</span>
                        <input
                          type="color"
                          value={activeLayer.fill.color2 ?? '#0F172A'}
                          onChange={(e) =>
                            onUpdateLayer(activeLayer.id, (l) => ({
                              ...l,
                              fill: l.fill ? { ...l.fill, color2: e.target.value.toUpperCase() } : l.fill,
                            }))
                          }
                          className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                        />
                      </label>
                    </div>
                    <label className="flex items-center gap-2">
                      <span className="w-16 text-[#9ca3af]">Angle</span>
                      <input
                        type="range"
                        min={0}
                        max={360}
                        value={activeLayer.fill.angle ?? 90}
                        onChange={(e) =>
                          onUpdateLayer(activeLayer.id, (l) => ({
                            ...l,
                            fill: l.fill ? { ...l.fill, angle: Number(e.target.value) } : l.fill,
                          }))
                        }
                        className="flex-1 accent-[#3b82f6]"
                      />
                      <span className="w-9 text-right font-mono tabular-nums">{activeLayer.fill.angle ?? 90}°</span>
                    </label>
                  </div>
                )}

                {activeLayer.fill.kind === 'pattern' && (
                  <div className="space-y-2">
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[#9ca3af]">Pattern</span>
                      <select
                        value={activeLayer.fill.pattern ?? 'diagonal'}
                        onChange={(e) =>
                          onUpdateLayer(activeLayer.id, (l) => ({
                            ...l,
                            fill: l.fill ? { ...l.fill, pattern: e.target.value as PatternPresetId } : l.fill,
                          }))
                        }
                        className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-1 text-[11px]"
                      >
                        <option value="diagonal">Diagonal Stripes</option>
                        <option value="checker">Checkerboard</option>
                        <option value="dots">Halftone Dots</option>
                        <option value="grid">Blueprint Grid</option>
                        <option value="carbon">Carbon Weave</option>
                        <option value="waves">Ocean Waves</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-16 text-[#9ca3af]">Scale</span>
                      <input
                        type="range"
                        min={25}
                        max={1000}
                        value={activeLayer.fill.scale ?? 100}
                        onChange={(e) =>
                          onUpdateLayer(activeLayer.id, (l) => ({
                            ...l,
                            fill: l.fill ? { ...l.fill, scale: Number(e.target.value) } : l.fill,
                          }))
                        }
                        className="flex-1 accent-[#3b82f6]"
                      />
                      <span className="w-11 text-right font-mono tabular-nums">{activeLayer.fill.scale ?? 100}%</span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {activeLayer.type === 'adjustment' && activeLayer.adjustment && (() => {
              const adj = activeLayer.adjustment;
              const patchAdj = (patch: Partial<AdjustmentParams>) =>
                onUpdateLayer(activeLayer.id, (l) => ({
                  ...l,
                  adjustment: l.adjustment ? { ...l.adjustment, ...patch } : l.adjustment,
                }));

              const renderSlider = (
                label: string,
                value: number,
                min: number,
                max: number,
                step: number,
                onChange: (val: number) => void,
                suffix = ''
              ) => (
                <label className="flex items-center gap-1.5">
                  <span className="w-[68px] text-[#9ca3af] truncate" title={label}>{label}</span>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step={step}
                    value={value}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      schedulePanelRaf(() => onChange(val));
                    }}
                    className="flex-1 accent-[#3b82f6] min-w-0"
                  />
                  <input
                    type="number"
                    min={min}
                    max={max}
                    step={step}
                    value={step < 1 ? Number(value.toFixed(2)) : Math.round(value)}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (!Number.isNaN(n)) onChange(Math.max(min, Math.min(max, n)));
                    }}
                    className="w-12 bg-[#16181c] border border-[#2c303a] rounded px-1 py-0.5 text-right font-mono text-[10px] tabular-nums"
                  />
                  {suffix && <span className="text-[10px] text-[#6b7280] w-2.5">{suffix}</span>}
                </label>
              );

              return (
                <div className="space-y-2 pt-2 border-t border-[#2b2e36]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#93c5fd]">
                      {ADJUSTMENT_LABELS[adj.type]}
                    </span>
                    <span className="text-[9px] uppercase tracking-wider text-[#6b7280]">Adjustment</span>
                  </div>

                  {adj.type === 'curves' && renderCurvesEditor(activeLayer)}

                  {adj.type === 'brightness-contrast' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-1.5">
                        <select
                          value="custom"
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === 'default') patchAdj({ brightness: 0, contrast: 0 });
                            else if (v === 'brighter') patchAdj({ brightness: 35, contrast: 12 });
                            else if (v === 'darker') patchAdj({ brightness: -35, contrast: 10 });
                            else if (v === 'punch') patchAdj({ brightness: 5, contrast: 42 });
                            else if (v === 'soft') patchAdj({ brightness: 8, contrast: -25 });
                          }}
                          className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px]"
                        >
                          <option value="custom">Preset: Custom</option>
                          <option value="default">Default</option>
                          <option value="brighter">Brighter</option>
                          <option value="darker">Darker</option>
                          <option value="punch">Higher Contrast</option>
                          <option value="soft">Softer Contrast</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const buf = getUnderlyingBufferForActive();
                            if (!buf) return;
                            const res = computeAutoBrightnessContrast(buf);
                            patchAdj(res);
                          }}
                          className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323642] text-[10px] font-medium whitespace-nowrap"
                        >
                          Auto
                        </button>
                      </div>
                      {renderSlider('Brightness', adj.brightness ?? 0, -150, 150, 1, (v) => patchAdj({ brightness: v }))}
                      {renderSlider('Contrast', adj.contrast ?? 0, -50, 100, 1, (v) => patchAdj({ contrast: v }))}
                      <label className="flex items-center gap-1.5 text-[10px] text-[#cbd5e1] cursor-pointer pt-0.5">
                        <input
                          type="checkbox"
                          checked={Boolean(adj.useLegacy)}
                          onChange={(e) => patchAdj({ useLegacy: e.target.checked })}
                          className="accent-[#3b82f6]"
                        />
                        <span>Use Legacy</span>
                      </label>
                    </div>
                  )}

                  {adj.type === 'levels' && (() => {
                    const ch = adj.levelsChannel ?? 'rgb';
                    const bins = propHistogram
                      ? ch === 'r'
                        ? propHistogram.r
                        : ch === 'g'
                        ? propHistogram.g
                        : ch === 'b'
                        ? propHistogram.b
                        : propHistogram.l
                      : null;
                    const maxC = Math.max(1, propHistogram?.maxCount ?? 1);
                    const hw = 216;
                    const hh = 56;
                    let histPath = '';
                    if (bins) {
                      const dPts = [`M0,${hh}`];
                      for (let i = 0; i < 64; i++) {
                        const bIdx = Math.min(255, Math.round((i / 63) * 255));
                        const px = (i / 63) * hw;
                        const py = hh - Math.min(hh, (bins[bIdx] / maxC) * hh);
                        dPts.push(`L${px.toFixed(1)},${py.toFixed(1)}`);
                      }
                      dPts.push(`L${hw},${hh} Z`);
                      histPath = dPts.join(' ');
                    }
                    return (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-1">
                          <select
                            value={ch}
                            onChange={(e) => patchAdj({ levelsChannel: e.target.value as 'rgb' | 'r' | 'g' | 'b' })}
                            className="bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px]"
                          >
                            <option value="rgb">Channel: RGB</option>
                            <option value="r">Red</option>
                            <option value="g">Green</option>
                            <option value="b">Blue</option>
                          </select>
                          <select
                            value="custom"
                            onChange={(e) => {
                              const v = e.target.value;
                              if (v === 'default') patchAdj({ levelsInBlack: 0, levelsInGamma: 1, levelsInWhite: 255, levelsOutBlack: 0, levelsOutWhite: 255 });
                              else if (v === 'contrast1') patchAdj({ levelsInBlack: 15, levelsInGamma: 1.0, levelsInWhite: 240 });
                              else if (v === 'contrast2') patchAdj({ levelsInBlack: 28, levelsInGamma: 1.05, levelsInWhite: 228 });
                              else if (v === 'lighten-shadows') patchAdj({ levelsInBlack: 0, levelsInGamma: 1.25, levelsInWhite: 255 });
                              else if (v === 'darker') patchAdj({ levelsInBlack: 0, levelsInGamma: 0.78, levelsInWhite: 255 });
                            }}
                            className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-1 py-0.5 text-[10px]"
                          >
                            <option value="custom">Preset</option>
                            <option value="default">Default</option>
                            <option value="contrast1">Contrast 1</option>
                            <option value="contrast2">Contrast 2</option>
                            <option value="lighten-shadows">Lighten Shadows</option>
                            <option value="darker">Darker</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const buf = getUnderlyingBufferForActive();
                              if (!buf) return;
                              patchAdj(computeAutoLevels(buf));
                            }}
                            className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323642] text-[10px] font-medium whitespace-nowrap"
                          >
                            Auto
                          </button>
                        </div>
                        <svg width={hw} height={hh} viewBox={`0 0 ${hw} ${hh}`} className="w-full bg-[#141518] border border-[#2c303a] rounded">
                          {histPath && (
                            <path
                              d={histPath}
                              fill={ch === 'r' ? 'rgba(239,68,68,0.65)' : ch === 'g' ? 'rgba(34,197,94,0.65)' : ch === 'b' ? 'rgba(59,130,246,0.65)' : 'rgba(226,232,240,0.65)'}
                            />
                          )}
                          <line x1={((adj.levelsInBlack ?? 0) / 255) * hw} y1={0} x2={((adj.levelsInBlack ?? 0) / 255) * hw} y2={hh} stroke="#ef4444" strokeWidth={1} />
                          <line x1={((adj.levelsInWhite ?? 255) / 255) * hw} y1={0} x2={((adj.levelsInWhite ?? 255) / 255) * hw} y2={hh} stroke="#ffffff" strokeWidth={1} />
                        </svg>
                        <div className="text-[10px] text-[#9ca3af] font-medium">Input Levels</div>
                        {renderSlider('Black', adj.levelsInBlack ?? 0, 0, 240, 1, (v) => patchAdj({ levelsInBlack: v }))}
                        {renderSlider('Gamma', adj.levelsInGamma ?? 1, 0.1, 5.0, 0.05, (v) => patchAdj({ levelsInGamma: v }))}
                        {renderSlider('White', adj.levelsInWhite ?? 255, 15, 255, 1, (v) => patchAdj({ levelsInWhite: v }))}
                        <div className="text-[10px] text-[#9ca3af] font-medium pt-0.5">Output Levels</div>
                        {renderSlider('Out Black', adj.levelsOutBlack ?? 0, 0, 250, 1, (v) => patchAdj({ levelsOutBlack: v }))}
                        {renderSlider('Out White', adj.levelsOutWhite ?? 255, 5, 255, 1, (v) => patchAdj({ levelsOutWhite: v }))}
                      </div>
                    );
                  })()}

                  {adj.type === 'exposure' && (
                    <div className="space-y-1.5">
                      {renderSlider('Exposure', adj.exposure ?? 0, -5, 5, 0.05, (v) => patchAdj({ exposure: v }))}
                      {renderSlider('Offset', adj.offset ?? 0, -0.5, 0.5, 0.01, (v) => patchAdj({ offset: v }))}
                      {renderSlider('Gamma', adj.gamma ?? 1, 0.1, 9.99, 0.05, (v) => patchAdj({ gamma: v }))}
                    </div>
                  )}

                  {adj.type === 'vibrance' && (
                    <div className="space-y-1.5">
                      {renderSlider('Vibrance', adj.vibrance ?? 0, -100, 100, 1, (v) => patchAdj({ vibrance: v }))}
                      {renderSlider('Saturation', adj.saturation ?? 0, -100, 100, 1, (v) => patchAdj({ saturation: v }))}
                    </div>
                  )}

                  {adj.type === 'hue-saturation' && (
                    <div className="space-y-1.5">
                      {!adj.colorize && (
                        <label className="flex items-center justify-between gap-2">
                          <span className="text-[#9ca3af]">Range</span>
                          <select
                            value={adj.hueTarget ?? 'master'}
                            onChange={(e) => patchAdj({ hueTarget: e.target.value as AdjustmentParams['hueTarget'] })}
                            className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px]"
                          >
                            <option value="master">Master</option>
                            <option value="reds">Reds</option>
                            <option value="yellows">Yellows</option>
                            <option value="greens">Greens</option>
                            <option value="cyans">Cyans</option>
                            <option value="blues">Blues</option>
                            <option value="magentas">Magentas</option>
                          </select>
                        </label>
                      )}
                      {renderSlider('Hue', adj.hue ?? 0, adj.colorize ? 0 : -180, adj.colorize ? 360 : 180, 1, (v) => patchAdj({ hue: v }), '°')}
                      {renderSlider('Saturation', adj.saturation ?? 0, adj.colorize ? 0 : -100, 100, 1, (v) => patchAdj({ saturation: v }))}
                      {renderSlider('Lightness', adj.lightness ?? 0, -100, 100, 1, (v) => patchAdj({ lightness: v }))}
                      <label className="flex items-center gap-1.5 text-[10px] text-[#cbd5e1] cursor-pointer pt-0.5">
                        <input
                          type="checkbox"
                          checked={Boolean(adj.colorize)}
                          onChange={(e) =>
                            patchAdj({
                              colorize: e.target.checked,
                              hue: e.target.checked ? 210 : 0,
                              saturation: e.target.checked ? 35 : 0,
                            })
                          }
                          className="accent-[#3b82f6]"
                        />
                        <span>Colorize</span>
                      </label>
                    </div>
                  )}

                  {adj.type === 'color-balance' && (() => {
                    const key =
                      balanceTone === 'shadows'
                        ? 'balanceShadows'
                        : balanceTone === 'highlights'
                        ? 'balanceHighlights'
                        : 'balanceMidtones';
                    const vec: [number, number, number] = [...((adj[key] as [number, number, number]) ?? [0, 0, 0])];
                    const setAxis = (idx: 0 | 1 | 2, val: number) => {
                      const next: [number, number, number] = [...vec];
                      next[idx] = val;
                      patchAdj({ [key]: next });
                    };
                    return (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-3 gap-1 bg-[#16181c] p-0.5 rounded border border-[#2c303a]">
                          {(['shadows', 'midtones', 'highlights'] as const).map((tone) => (
                            <button
                              key={tone}
                              type="button"
                              onClick={() => setBalanceTone(tone)}
                              className={`py-0.5 rounded text-[10px] capitalize ${
                                balanceTone === tone ? 'bg-[#2563eb] text-white' : 'text-[#9ca3af] hover:text-white'
                              }`}
                            >
                              {tone}
                            </button>
                          ))}
                        </div>
                        {renderSlider('Cyan / Red', vec[0], -100, 100, 1, (v) => setAxis(0, v))}
                        {renderSlider('Mag / Grn', vec[1], -100, 100, 1, (v) => setAxis(1, v))}
                        {renderSlider('Yel / Blu', vec[2], -100, 100, 1, (v) => setAxis(2, v))}
                        <label className="flex items-center gap-1.5 text-[10px] text-[#cbd5e1] cursor-pointer pt-0.5">
                          <input
                            type="checkbox"
                            checked={adj.balancePreserveLum !== false}
                            onChange={(e) => patchAdj({ balancePreserveLum: e.target.checked })}
                            className="accent-[#3b82f6]"
                          />
                          <span>Preserve Luminosity</span>
                        </label>
                      </div>
                    );
                  })()}

                  {adj.type === 'black-white' && (() => {
                    const w = adj.bwWeights ?? [0.4, 0.4, 0.2];
                    const setW = (idx: 0 | 1 | 2, pct: number) => {
                      const next: [number, number, number] = [...w];
                      next[idx] = pct / 100;
                      patchAdj({ bwWeights: next });
                    };
                    return (
                      <div className="space-y-1.5">
                        <select
                          value="custom"
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === 'default') patchAdj({ bwWeights: [0.4, 0.4, 0.2] });
                            else if (v === 'red-filter') patchAdj({ bwWeights: [1.1, 0.15, 0.05] });
                            else if (v === 'green-filter') patchAdj({ bwWeights: [0.2, 1.0, 0.15] });
                            else if (v === 'blue-filter') patchAdj({ bwWeights: [0.1, 0.2, 1.05] });
                            else if (v === 'darker') patchAdj({ bwWeights: [0.25, 0.25, 0.12] });
                            else if (v === 'lighter') patchAdj({ bwWeights: [0.65, 0.75, 0.35] });
                          }}
                          className="w-full bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px]"
                        >
                          <option value="custom">Preset: Custom</option>
                          <option value="default">Default</option>
                          <option value="red-filter">High Contrast Red Filter</option>
                          <option value="green-filter">Green Filter</option>
                          <option value="blue-filter">Blue Filter</option>
                          <option value="lighter">Lighter</option>
                          <option value="darker">Darker</option>
                        </select>
                        {renderSlider('Reds', Math.round(w[0] * 100), 0, 200, 1, (v) => setW(0, v), '%')}
                        {renderSlider('Greens', Math.round(w[1] * 100), 0, 200, 1, (v) => setW(1, v), '%')}
                        {renderSlider('Blues', Math.round(w[2] * 100), 0, 200, 1, (v) => setW(2, v), '%')}
                        <div className="flex items-center justify-between pt-0.5">
                          <label className="flex items-center gap-1.5 text-[10px] text-[#cbd5e1] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(adj.bwTintEnabled)}
                              onChange={(e) => patchAdj({ bwTintEnabled: e.target.checked })}
                              className="accent-[#3b82f6]"
                            />
                            <span>Tint</span>
                          </label>
                          <input
                            type="color"
                            value={adj.bwTintColor ?? '#D6B88D'}
                            disabled={!adj.bwTintEnabled}
                            onChange={(e) => patchAdj({ bwTintColor: e.target.value.toUpperCase() })}
                            className="w-6 h-5 bg-transparent border-0 cursor-pointer disabled:opacity-40"
                          />
                        </div>
                      </div>
                    );
                  })()}

                  {adj.type === 'photo-filter' && (() => {
                    const presets: Array<[string, string]> = [
                      ['#EC8A00', 'Warming Filter (85)'],
                      ['#FA9600', 'Warming Filter (LBA)'],
                      ['#006DFF', 'Cooling Filter (80)'],
                      ['#00B5FF', 'Cooling Filter (LBB)'],
                      ['#AC7A33', 'Sepia'],
                      ['#008A2E', 'Deep Emerald'],
                      ['#00C2B1', 'Underwater'],
                    ];
                    const curColor = (adj.photoFilterColor ?? '#EC8A00').toUpperCase();
                    const matched = presets.find(([hex]) => hex === curColor)?.[0] ?? 'custom';
                    return (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <select
                            value={matched}
                            onChange={(e) => {
                              if (e.target.value !== 'custom') patchAdj({ photoFilterColor: e.target.value });
                            }}
                            className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px]"
                          >
                            {presets.map(([hex, label]) => (
                              <option key={hex} value={hex}>
                                {label}
                              </option>
                            ))}
                            {matched === 'custom' && <option value="custom">Custom Color</option>}
                          </select>
                          <input
                            type="color"
                            value={curColor}
                            onChange={(e) => patchAdj({ photoFilterColor: e.target.value.toUpperCase() })}
                            className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                          />
                        </div>
                        {renderSlider('Density', adj.photoFilterDensity ?? 25, 0, 100, 1, (v) => patchAdj({ photoFilterDensity: v }), '%')}
                        <label className="flex items-center gap-1.5 text-[10px] text-[#cbd5e1] cursor-pointer pt-0.5">
                          <input
                            type="checkbox"
                            checked={adj.photoFilterPreserveLum !== false}
                            onChange={(e) => patchAdj({ photoFilterPreserveLum: e.target.checked })}
                            className="accent-[#3b82f6]"
                          />
                          <span>Preserve Luminosity</span>
                        </label>
                      </div>
                    );
                  })()}

                  {adj.type === 'channel-mixer' && (() => {
                    const outKey =
                      mixerOutChannel === 'r'
                        ? 'channelMixerR'
                        : mixerOutChannel === 'g'
                        ? 'channelMixerG'
                        : 'channelMixerB';
                    const defVec: [number, number, number] =
                      mixerOutChannel === 'r' ? [1, 0, 0] : mixerOutChannel === 'g' ? [0, 1, 0] : [0, 0, 1];
                    const vec: [number, number, number] = [...((adj[outKey] as [number, number, number]) ?? defVec)];
                    const setAxis = (idx: 0 | 1 | 2, pct: number) => {
                      const next: [number, number, number] = [...vec];
                      next[idx] = pct / 100;
                      patchAdj({ [outKey]: next });
                    };
                    return (
                      <div className="space-y-1.5">
                        <label className="flex items-center justify-between gap-2">
                          <span className="text-[#9ca3af]">Output</span>
                          <select
                            value={adj.channelMixerMono ? 'r' : mixerOutChannel}
                            disabled={Boolean(adj.channelMixerMono)}
                            onChange={(e) => setMixerOutChannel(e.target.value as 'r' | 'g' | 'b')}
                            className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px] disabled:opacity-50"
                          >
                            <option value="r">Red</option>
                            <option value="g">Green</option>
                            <option value="b">Blue</option>
                          </select>
                        </label>
                        {renderSlider('Red', Math.round(vec[0] * 100), -200, 200, 1, (v) => setAxis(0, v), '%')}
                        {renderSlider('Green', Math.round(vec[1] * 100), -200, 200, 1, (v) => setAxis(1, v), '%')}
                        {renderSlider('Blue', Math.round(vec[2] * 100), -200, 200, 1, (v) => setAxis(2, v), '%')}
                        <label className="flex items-center gap-1.5 text-[10px] text-[#cbd5e1] cursor-pointer pt-0.5">
                          <input
                            type="checkbox"
                            checked={Boolean(adj.channelMixerMono)}
                            onChange={(e) => {
                              const mono = e.target.checked;
                              if (mono) {
                                setMixerOutChannel('r');
                                patchAdj({ channelMixerMono: true, channelMixerR: [0.4, 0.4, 0.2] });
                              } else {
                                patchAdj({ channelMixerMono: false, channelMixerR: [1, 0, 0] });
                              }
                            }}
                            className="accent-[#3b82f6]"
                          />
                          <span>Monochrome</span>
                        </label>
                      </div>
                    );
                  })()}

                  {adj.type === 'color-lookup' && (
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[#9ca3af]">3DLUT</span>
                      <select
                        value={adj.lutPreset ?? 'none'}
                        onChange={(e) => patchAdj({ lutPreset: e.target.value as AdjustmentParams['lutPreset'] })}
                        className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-2 py-1"
                      >
                        <option value="none">None</option>
                        <option value="cinematic-teal">Cinematic Teal & Orange</option>
                        <option value="warm-vintage">Warm Vintage Film</option>
                        <option value="kodak-2383">Kodak 2383 Print</option>
                        <option value="noir-contrast">Noir High Contrast</option>
                        <option value="cyber-cool">Cool Editorial</option>
                      </select>
                    </label>
                  )}

                  {adj.type === 'invert' && (
                    <div className="bg-[#16181c] border border-[#2c303a] rounded px-2.5 py-2 text-[10px] text-[#9ca3af]">
                      Non-destructively inverts all RGB color values beneath this layer. Paint on the attached Layer Mask to limit the effect.
                    </div>
                  )}

                  {adj.type === 'posterize' && (
                    <div>
                      {renderSlider('Levels', adj.posterizeLevels ?? 4, 2, 32, 1, (v) => patchAdj({ posterizeLevels: v }))}
                    </div>
                  )}

                  {adj.type === 'threshold' && (() => {
                    const bins = propHistogram?.l ?? null;
                    const maxC = Math.max(1, propHistogram?.maxCount ?? 1);
                    const hw = 216;
                    const hh = 46;
                    let histPath = '';
                    if (bins) {
                      const dPts = [`M0,${hh}`];
                      for (let i = 0; i < 64; i++) {
                        const bIdx = Math.min(255, Math.round((i / 63) * 255));
                        const px = (i / 63) * hw;
                        const py = hh - Math.min(hh, (bins[bIdx] / maxC) * hh);
                        dPts.push(`L${px.toFixed(1)},${py.toFixed(1)}`);
                      }
                      dPts.push(`L${hw},${hh} Z`);
                      histPath = dPts.join(' ');
                    }
                    const level = adj.thresholdLevel ?? 128;
                    return (
                      <div className="space-y-1.5">
                        <svg width={hw} height={hh} viewBox={`0 0 ${hw} ${hh}`} className="w-full bg-[#141518] border border-[#2c303a] rounded">
                          {histPath && <path d={histPath} fill="rgba(226,232,240,0.6)" />}
                          <line x1={(level / 255) * hw} y1={0} x2={(level / 255) * hw} y2={hh} stroke="#3b82f6" strokeWidth={1.5} />
                        </svg>
                        {renderSlider('Threshold', level, 1, 255, 1, (v) => patchAdj({ thresholdLevel: v }))}
                      </div>
                    );
                  })()}

                  {adj.type === 'gradient-map' && (
                    <div className="space-y-2">
                      <div
                        className="h-5 rounded border border-[#2c303a]"
                        style={{
                          background: `linear-gradient(90deg, ${
                            adj.gradientReverse ? adj.gradientEnd ?? '#F59E0B' : adj.gradientStart ?? '#0F172A'
                          }, ${
                            adj.gradientReverse ? adj.gradientStart ?? '#0F172A' : adj.gradientEnd ?? '#F59E0B'
                          })`,
                        }}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5">
                          <span className="text-[#9ca3af] text-[10px]">Shadows</span>
                          <input
                            type="color"
                            value={adj.gradientStart ?? '#0F172A'}
                            onChange={(e) => patchAdj({ gradientStart: e.target.value.toUpperCase() })}
                            className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                          />
                        </label>
                        <label className="flex items-center gap-1.5">
                          <span className="text-[#9ca3af] text-[10px]">Highlights</span>
                          <input
                            type="color"
                            value={adj.gradientEnd ?? '#F59E0B'}
                            onChange={(e) => patchAdj({ gradientEnd: e.target.value.toUpperCase() })}
                            className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                          />
                        </label>
                      </div>
                      <label className="flex items-center gap-1.5 text-[10px] text-[#cbd5e1] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(adj.gradientReverse)}
                          onChange={(e) => patchAdj({ gradientReverse: e.target.checked })}
                          className="accent-[#3b82f6]"
                        />
                        <span>Reverse</span>
                      </label>
                    </div>
                  )}

                  {adj.type === 'selective-color' && (
                    <div className="space-y-1.5">
                      <label className="flex items-center justify-between gap-2">
                        <span className="text-[#9ca3af]">Colors</span>
                        <select
                          value={adj.selectiveTarget ?? 'reds'}
                          onChange={(e) => patchAdj({ selectiveTarget: e.target.value as AdjustmentParams['selectiveTarget'] })}
                          className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px]"
                        >
                          <option value="reds">Reds</option>
                          <option value="yellows">Yellows</option>
                          <option value="greens">Greens</option>
                          <option value="cyans">Cyans</option>
                          <option value="blues">Blues</option>
                          <option value="magentas">Magentas</option>
                        </select>
                      </label>
                      {renderSlider('Cyan', adj.selectiveCyan ?? 0, -100, 100, 1, (v) => patchAdj({ selectiveCyan: v }), '%')}
                      {renderSlider('Magenta', adj.selectiveMagenta ?? 0, -100, 100, 1, (v) => patchAdj({ selectiveMagenta: v }), '%')}
                      {renderSlider('Yellow', adj.selectiveYellow ?? 0, -100, 100, 1, (v) => patchAdj({ selectiveYellow: v }), '%')}
                      {renderSlider('Black', adj.selectiveBlack ?? 0, -100, 100, 1, (v) => patchAdj({ selectiveBlack: v }), '%')}
                    </div>
                  )}

                  {adj.type === 'shadows-highlights' && (
                    <div className="space-y-1.5">
                      {renderSlider('Shadows', adj.shadowsAmount ?? 0, -100, 100, 1, (v) => patchAdj({ shadowsAmount: v }))}
                      {renderSlider('Highlights', adj.highlightsAmount ?? 0, -100, 100, 1, (v) => patchAdj({ highlightsAmount: v }))}
                    </div>
                  )}

                  {adj.type === 'white-balance' && (
                    <div className="space-y-1.5">
                      <select
                        value="custom"
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === 'as-shot') patchAdj({ temperature: 0, tint: 0 });
                          else if (v === 'daylight') patchAdj({ temperature: 6, tint: 2 });
                          else if (v === 'cloudy') patchAdj({ temperature: 24, tint: 6 });
                          else if (v === 'tungsten') patchAdj({ temperature: -32, tint: -4 });
                          else if (v === 'fluorescent') patchAdj({ temperature: -12, tint: 22 });
                        }}
                        className="w-full bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5 text-[10px]"
                      >
                        <option value="custom">White Balance Preset</option>
                        <option value="as-shot">As Shot (Neutral)</option>
                        <option value="daylight">Daylight</option>
                        <option value="cloudy">Cloudy / Shade</option>
                        <option value="tungsten">Tungsten</option>
                        <option value="fluorescent">Fluorescent</option>
                      </select>
                      {renderSlider('Temp', adj.temperature ?? 0, -100, 100, 1, (v) => patchAdj({ temperature: v }))}
                      {renderSlider('Tint', adj.tint ?? 0, -100, 100, 1, (v) => patchAdj({ tint: v }))}
                    </div>
                  )}
                </div>
              );
            })()}

            {(activeLayer.type === 'adjustment' || activeLayer.type === 'fill') && (
              <div className="pt-2 border-t border-[#2b2e36] flex items-center justify-between gap-1 text-[10px]">
                <button
                  type="button"
                  title="Clip to layer below (Alt+Click)"
                  onClick={() =>
                    onUpdateLayer(activeLayer.id, (l) => ({ ...l, clippingMask: !l.clippingMask }), 'Toggle Clipping Mask')
                  }
                  className={`px-2 py-1 rounded flex items-center gap-1 whitespace-nowrap ${
                    activeLayer.clippingMask ? 'bg-[#2563eb] text-white' : 'bg-[#272a33] hover:bg-[#323642] text-[#cbd5e1]'
                  }`}
                >
                  <span>↳</span>
                  <span>Clip Below</span>
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Toggle Adjustment Layer Visibility"
                    onClick={() => onUpdateLayer(activeLayer.id, (l) => ({ ...l, visible: !l.visible }))}
                    className="p-1.5 rounded bg-[#272a33] hover:bg-[#323642] text-[#cbd5e1]"
                  >
                    {activeLayer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-50" />}
                  </button>
                  {activeLayer.type === 'adjustment' && activeLayer.adjustment && (
                    <button
                      type="button"
                      title="Reset Adjustment to Defaults"
                      onClick={() => {
                        const def = createDefaultAdjustmentParams(activeLayer.adjustment!.type);
                        onUpdateLayer(activeLayer.id, (l) => ({ ...l, adjustment: def }), 'Reset Adjustment');
                      }}
                      className="p-1.5 rounded bg-[#272a33] hover:bg-[#323642] text-[#cbd5e1]"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="Delete Layer"
                    onClick={() => onDeleteLayer(activeLayer.id)}
                    className="p-1.5 rounded bg-[#272a33] hover:bg-red-900/60 text-red-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {activeLayer.type === 'text' && activeLayer.text && (
              <div className="space-y-2 pt-2 border-t border-[#2b2e36]">
                <textarea
                  rows={2}
                  value={activeLayer.text.text}
                  onChange={(e) =>
                    onUpdateLayer(activeLayer.id, (l) => ({
                      ...l,
                      name: e.target.value.trim().slice(0, 22) || l.name,
                      text: l.text ? { ...l.text, text: e.target.value } : l.text,
                    }))
                  }
                  className="w-full bg-[#16181c] border border-[#2c303a] rounded p-1.5 text-[11px]"
                />
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5">
                    <span className="text-[#9ca3af]">Fill</span>
                    <input
                      type="color"
                      value={activeLayer.text.color}
                      onChange={(e) =>
                        onUpdateLayer(activeLayer.id, (l) => ({
                          ...l,
                          text: l.text ? { ...l.text, color: e.target.value } : l.text,
                        }))
                      }
                      className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeLayer.text.gradientEnabled)}
                      onChange={(e) =>
                        onUpdateLayer(activeLayer.id, (l) => ({
                          ...l,
                          text: l.text
                            ? { ...l.text, gradientEnabled: e.target.checked, gradientColor2: l.text.gradientColor2 ?? '#38BDF8' }
                            : l.text,
                        }))
                      }
                    />
                    <span>Gradient</span>
                  </label>
                  {activeLayer.text.gradientEnabled && (
                    <input
                      type="color"
                      value={activeLayer.text.gradientColor2 ?? '#38BDF8'}
                      onChange={(e) =>
                        onUpdateLayer(activeLayer.id, (l) => ({
                          ...l,
                          text: l.text ? { ...l.text, gradientColor2: e.target.value } : l.text,
                        }))
                      }
                      className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                    />
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <label className="flex items-center justify-between bg-[#16181c] px-2 py-1 rounded border border-[#2b2f38]">
                    <span className="text-[#9ca3af]">Stroke</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="color"
                        value={activeLayer.text.outlineColor ?? '#000000'}
                        onChange={(e) =>
                          onUpdateLayer(activeLayer.id, (l) => ({
                            ...l,
                            text: l.text ? { ...l.text, outlineColor: e.target.value, outlineWidth: l.text.outlineWidth ?? 2 } : l.text,
                          }))
                        }
                        className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                      />
                      <input
                        type="number"
                        min={0}
                        max={24}
                        value={activeLayer.text.outlineWidth ?? 0}
                        onChange={(e) =>
                          onUpdateLayer(activeLayer.id, (l) => ({
                            ...l,
                            text: l.text ? { ...l.text, outlineWidth: Math.max(0, Number(e.target.value) || 0), outlineColor: l.text.outlineColor ?? '#000000' } : l.text,
                          }))
                        }
                        className="w-9 bg-transparent text-right font-mono"
                      />
                    </div>
                  </label>
                  <label className="flex items-center justify-between bg-[#16181c] px-2 py-1 rounded border border-[#2b2f38]">
                    <span className="text-[#9ca3af]">Shadow</span>
                    <input
                      type="number"
                      min={0}
                      max={40}
                      value={activeLayer.text.shadowBlur ?? 0}
                      onChange={(e) => {
                        const blur = Math.max(0, Number(e.target.value) || 0);
                        onUpdateLayer(activeLayer.id, (l) => ({
                          ...l,
                          text: l.text
                            ? {
                                ...l.text,
                                shadowBlur: blur,
                                shadowColor: blur > 0 ? (l.text.shadowColor ?? 'rgba(0,0,0,0.65)') : undefined,
                                shadowOffsetX: blur > 0 ? (l.text.shadowOffsetX ?? 2) : 0,
                                shadowOffsetY: blur > 0 ? (l.text.shadowOffsetY ?? 4) : 0,
                              }
                            : l.text,
                        }));
                      }}
                      className="w-10 bg-transparent text-right font-mono"
                    />
                  </label>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={onOpenWarpText}
                    className="flex-1 px-2 py-1 rounded bg-[#272a33] hover:bg-[#323642] border border-[#323640] text-[#e5e7eb] text-left flex items-center justify-between"
                  >
                    <span>Warp Text</span>
                    <span className="text-[#38bdf8] font-mono text-[10px]">
                      {TEXT_WARP_STYLES.find((w) => w.id === (activeLayer.text?.warp ?? 'none'))?.label ?? 'None'}
                    </span>
                  </button>
                  {doc.paths.length > 0 && (
                    <select
                      value={activeLayer.text.pathId ?? ''}
                      title="Attach Text to Vector Path"
                      onChange={(e) =>
                        onUpdateLayer(
                          activeLayer.id,
                          (l) => ({ ...l, text: l.text ? { ...l.text, pathId: e.target.value || undefined } : l.text }),
                          'Text on Path'
                        )
                      }
                      className="bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-1 text-[10px] max-w-[105px]"
                    >
                      <option value="">No Path</option>
                      {doc.paths.map((p) => (
                        <option key={p.id} value={p.id}>
                          Path: {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            )}
          </div>
        );

      case 'layers': {
        const displayLayers = [...doc.layers]
          .reverse()
          .filter((l) => !layerQuery.trim() || l.name.toLowerCase().includes(layerQuery.trim().toLowerCase()));

        return (
          <div className="flex flex-col relative">
            {/* Layer Filter & Blend/Opacity/Locks */}
            <div className="p-2 border-b border-[#2b2e36] space-y-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 bg-[#16181c] border border-[#2c303a] rounded px-2 py-0.5">
                <Search className="w-3 h-3 text-[#6b7280]" />
                <input
                  type="text"
                  value={layerQuery}
                  onChange={(e) => setLayerQuery(e.target.value)}
                  placeholder="Filter layers..."
                  className="flex-1 bg-transparent text-[11px] outline-none placeholder-[#6b7280]"
                />
              </div>
              {activeLayer && (
                <>
                  <div className="flex items-center gap-2">
                    <select
                      value={activeLayer.blendMode}
                      onChange={(e) =>
                        onUpdateLayer(activeLayer.id, (l) => ({ ...l, blendMode: e.target.value as BlendMode }), 'Blend Mode')
                      }
                      className="flex-1 bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-1 capitalize"
                    >
                      {BLEND_MODES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <span className="text-[#9ca3af]">Op:</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={activeLayer.opacity}
                      onChange={(e) =>
                        onUpdateLayer(activeLayer.id, (l) => ({ ...l, opacity: Math.max(0, Math.min(100, Number(e.target.value))) }))
                      }
                      className="w-11 bg-[#16181c] border border-[#2c303a] rounded px-1 py-0.5 font-mono text-right"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <span className="text-[#9ca3af]">Lock:</span>
                      <button
                        type="button"
                        title="Lock Transparent Pixels"
                        onClick={() => onUpdateLayer(activeLayer.id, (l) => ({ ...l, lockedPixels: !l.lockedPixels }))}
                        className={`p-1 rounded ${activeLayer.lockedPixels ? 'bg-[#2563eb] text-white' : 'text-[#9ca3af] hover:bg-[#272a33]'}`}
                      >
                        <Grid className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Lock Position"
                        onClick={() => onUpdateLayer(activeLayer.id, (l) => ({ ...l, lockedPosition: !l.lockedPosition }))}
                        className={`p-1 rounded ${activeLayer.lockedPosition ? 'bg-[#2563eb] text-white' : 'text-[#9ca3af] hover:bg-[#272a33]'}`}
                      >
                        <Move className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Lock All"
                        onClick={() => onUpdateLayer(activeLayer.id, (l) => ({ ...l, locked: !l.locked }))}
                        className={`p-1 rounded ${activeLayer.locked ? 'bg-amber-600 text-white' : 'text-[#9ca3af] hover:bg-[#272a33]'}`}
                      >
                        <Lock className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5 flex-1">
                      <span className="text-[#9ca3af]">Fill</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={activeLayer.fillOpacity}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          schedulePanelRaf(() =>
                            onUpdateLayer(activeLayer.id, (l) => ({ ...l, fillOpacity: v }))
                          );
                        }}
                        className="flex-1 accent-[#3b82f6]"
                      />
                      <span className="font-mono w-7 text-right">{activeLayer.fillOpacity}%</span>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Layer List (automatically virtualized when 25+ layers to keep low-end PCs silky smooth) */}
            {(() => {
              const VIRTUALIZE = displayLayers.length > 25;
              const ROW_HEIGHT = 38;
              const VIEWPORT_H = 256;
              const OVERSCAN = 6;
              const startIdx = VIRTUALIZE
                ? Math.max(0, Math.floor(layerScrollTop / ROW_HEIGHT) - OVERSCAN)
                : 0;
              const endIdx = VIRTUALIZE
                ? Math.min(
                    displayLayers.length,
                    Math.ceil((layerScrollTop + VIEWPORT_H) / ROW_HEIGHT) + OVERSCAN
                  )
                : displayLayers.length;
              const topPad = VIRTUALIZE ? startIdx * ROW_HEIGHT : 0;
              const bottomPad = VIRTUALIZE ? Math.max(0, (displayLayers.length - endIdx) * ROW_HEIGHT) : 0;
              const visibleSlice = displayLayers.slice(startIdx, endIdx);

              return (
                <div
                  className="max-h-64 overflow-y-auto divide-y divide-[#252830] transition-colors"
                  onScroll={
                    VIRTUALIZE
                      ? (e) => setLayerScrollTop(e.currentTarget.scrollTop)
                      : undefined
                  }
                  onDragOver={(e) => {
                    if (!draggedLayerIds || draggedLayerIds.length === 0) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                  }}
                  onDrop={(e) => {
                    if (draggedLayerIds && displayLayers.length > 0) {
                      const bottomLayer = displayLayers[displayLayers.length - 1];
                      if (!draggedLayerIds.includes(bottomLayer.id)) {
                        onReorderLayers?.(draggedLayerIds, bottomLayer.id, 'below');
                      }
                    }
                    setDraggedLayerIds(null);
                    setDropTarget(null);
                  }}
                >
                  {topPad > 0 && <div aria-hidden="true" style={{ height: topPad }} />}
                  {visibleSlice.map((layer, localIdx) => {
                    const index = startIdx + localIdx;
                    const isPrimarySelected = layer.id === doc.activeLayerId;
                const isSelected = isPrimarySelected || selectedLayerIds.includes(layer.id);
                const isBeingDragged = draggedLayerIds?.includes(layer.id);
                const isTarget = dropTarget?.id === layer.id && !isBeingDragged;
                const layerHasFx = hasActiveLayerStyles(layer.styles);
                const activeEffects = layerHasFx ? getActiveStyleLabels(layer.styles) : [];
                const fxExpanded = expandedFxLayers[layer.id] !== false && activeEffects.length > 0;
                const tabByStyleKey: Record<string, LayerStyleSectionId> = {
                  bevelEmboss: 'bevel-emboss',
                  stroke: 'stroke',
                  innerShadow: 'inner-shadow',
                  innerGlow: 'inner-glow',
                  satin: 'satin',
                  colorOverlay: 'color-overlay',
                  gradientOverlay: 'gradient-overlay',
                  patternOverlay: 'pattern-overlay',
                  outerGlow: 'outer-glow',
                  dropShadow: 'drop-shadow',
                };
                let dropTargetClass = '';
                if (isTarget) {
                  if (dropTarget?.position === 'above') {
                    dropTargetClass = 'relative before:content-[\'\'] before:absolute before:left-0 before:right-0 before:top-0 before:h-[2px] before:bg-[#38bdf8] before:z-30 before:shadow-[0_0_8px_#38bdf8]';
                  } else if (dropTarget?.position === 'below') {
                    dropTargetClass = 'relative after:content-[\'\'] after:absolute after:left-0 after:right-0 after:bottom-0 after:h-[2px] after:bg-[#38bdf8] after:z-30 after:shadow-[0_0_8px_#38bdf8]';
                  } else if (dropTarget?.position === 'into') {
                    dropTargetClass = 'ring-2 ring-inset ring-[#38bdf8] bg-[#0284c7]/30';
                  }
                }
                return (
                  <div key={layer.id} className={dropTargetClass}>
                    <div
                      draggable={!renamingLayerId}
                      onDragStart={(e) => {
                        const moving = selectedLayerIds.includes(layer.id) && selectedLayerIds.length > 1
                          ? selectedLayerIds
                          : [layer.id];
                        setDraggedLayerIds(moving);
                        e.dataTransfer.setData('text/plain', JSON.stringify({ layerIds: moving }));
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!draggedLayerIds || draggedLayerIds.includes(layer.id)) return;
                        e.dataTransfer.dropEffect = 'move';
                        const rect = e.currentTarget.getBoundingClientRect();
                        const ratio = (e.clientY - rect.top) / rect.height;
                        if (layer.type === 'group' && ratio >= 0.25 && ratio <= 0.75) {
                          setDropTarget({ id: layer.id, position: 'into' });
                        } else if (ratio < 0.5) {
                          setDropTarget({ id: layer.id, position: 'above' });
                        } else {
                          setDropTarget({ id: layer.id, position: 'below' });
                        }
                      }}
                      onDragLeave={(e) => {
                        e.stopPropagation();
                        if (dropTarget?.id === layer.id) {
                          setDropTarget(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (draggedLayerIds && dropTarget && !draggedLayerIds.includes(dropTarget.id)) {
                          onReorderLayers?.(draggedLayerIds, dropTarget.id, dropTarget.position);
                        }
                        setDraggedLayerIds(null);
                        setDropTarget(null);
                      }}
                      onDragEnd={() => {
                        setDraggedLayerIds(null);
                        setDropTarget(null);
                      }}
                      onClick={(e) =>
                        onSelectLayer(layer.id, {
                          shiftKey: e.shiftKey,
                          ctrlOrMetaKey: e.ctrlKey || e.metaKey,
                        })
                      }
                      onDoubleClick={() => onOpenLayerStyles(layer.id, 'blending-options')}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectLayer(layer.id);
                        setLayerCtxMenu({ layerId: layer.id, x: e.clientX, y: e.clientY });
                      }}
                      className={`px-2 py-1.5 flex items-center gap-2 cursor-grab active:cursor-grabbing text-[12px] transition-colors ${
                        isBeingDragged ? 'opacity-35 border border-dashed border-[#60a5fa] ' : ''
                      }${
                        isPrimarySelected
                          ? 'bg-[#2563eb]/25 text-white'
                          : isSelected
                          ? 'bg-[#2563eb]/15 text-white'
                          : 'hover:bg-[#262932] text-[#cbd5e1]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateLayer(layer.id, (l) => ({ ...l, visible: !l.visible }));
                        }}
                        className="text-[#9ca3af] hover:text-white"
                      >
                        {layer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-40" />}
                      </button>

                      {layer.clippingMask && <span className="text-[10px] text-[#60a5fa]">↳</span>}

                      <button
                        type="button"
                        title="Click to edit Layer pixels"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectLayer(layer.id);
                          if (layer.editingMask) {
                            onUpdateLayer(layer.id, (l) => ({ ...l, editingMask: false }));
                          }
                        }}
                        className={`rounded-sm shrink-0 transition-all ${
                          layer.mask && !layer.editingMask && isSelected
                            ? 'ring-1 ring-white'
                            : ''
                        }`}
                      >
                        <LayerThumbnail layer={layer} docWidth={doc.width} docHeight={doc.height} />
                      </button>

                      {layer.mask && (
                        <div className="flex items-center gap-1 shrink-0">
                          <span
                            title="Mask linked to layer"
                            className="text-[9px] text-[#9ca3af] leading-none select-none"
                          >
                            🔗
                          </span>
                          <LayerMaskThumbnail
                            mask={layer.mask}
                            enabled={layer.maskEnabled !== false}
                            editing={Boolean(layer.editingMask)}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (e.shiftKey) {
                                onUpdateLayer(
                                  layer.id,
                                  (l) => ({ ...l, maskEnabled: l.maskEnabled === false }),
                                  'Toggle Layer Mask'
                                );
                                return;
                              }
                              onSelectLayer(layer.id);
                              if (!layer.editingMask) {
                                onUpdateLayer(layer.id, (l) => ({ ...l, editingMask: true }));
                              }
                            }}
                          />
                        </div>
                      )}
                      {layer.vectorMask && (
                        <button
                          type="button"
                          title={layer.vectorMaskEnabled !== false ? 'Vector Mask Active (click to toggle)' : 'Vector Mask Disabled'}
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateLayer(layer.id, (l) => ({ ...l, vectorMaskEnabled: l.vectorMaskEnabled === false }), 'Toggle Vector Mask');
                          }}
                          className={`w-4 h-4 rounded-sm border text-[8px] flex items-center justify-center ${
                            layer.vectorMaskEnabled !== false
                              ? 'border-[#38bdf8] bg-[#0ea5e9]/25 text-[#38bdf8]'
                              : 'border-[#6b7280] bg-[#16181c] text-[#6b7280]'
                          }`}
                        >
                          V
                        </button>
                      )}

                      {renamingLayerId === layer.id ? (
                        <input
                          ref={renameInputRef}
                          type="text"
                          aria-label={`Rename ${layer.name}`}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onBlur={() => commitInlineRename(layer)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitInlineRename(layer);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setRenamingLayerId(null);
                            }
                          }}
                          className="flex-1 min-w-0 bg-[#111317] text-white border border-[#3b82f6] rounded px-1.5 py-0.5 text-[12px] outline-none"
                        />
                      ) : (
                        <span
                          title="Double-click to rename layer"
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            startInlineRename(layer);
                          }}
                          className="flex-1 truncate cursor-text"
                        >
                          {layer.name}
                        </span>
                      )}

                      <span
                        title={`Layer ${index + 1}`}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums shrink-0 ${
                          isSelected
                            ? 'bg-[#3b82f6] text-white font-semibold'
                            : 'bg-[#16181c] border border-[#2c303a] text-[#9ca3af]'
                        }`}
                      >
                        {index + 1}
                      </span>

                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          title="Layer Styles (fx) — Click for Effects Menu, Double-Click for Layer Style Dialog"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectLayer(layer.id);
                            setAdjMenuPos(null);
                            const rect = e.currentTarget.getBoundingClientRect();
                            setFxMenuState((prev) =>
                              prev && prev.layerId === layer.id
                                ? null
                                : { layerId: layer.id, x: rect.left, y: rect.bottom + 4 }
                            );
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setFxMenuState(null);
                            onOpenLayerStyles(layer.id, 'blending-options');
                          }}
                          className={`px-1 rounded text-[10px] font-serif italic transition-colors ${
                            fxMenuState?.layerId === layer.id
                              ? 'bg-[#3b82f6] text-white'
                              : layerHasFx
                              ? 'bg-[#2563eb]/20 border border-[#3b82f6]/60 text-[#93c5fd] font-semibold'
                              : 'text-[#6b7280] hover:bg-[#2a2e38] hover:text-white'
                          }`}
                        >
                          fx
                        </button>
                        {activeEffects.length > 0 && (
                          <button
                            type="button"
                            title="Expand / Collapse Effects"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedFxLayers((prev) => ({ ...prev, [layer.id]: !(prev[layer.id] !== false) }));
                            }}
                            className="text-[#9ca3af] hover:text-white p-0.5"
                          >
                            {fxExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateLayer(layer.id, (l) => ({ ...l, locked: !l.locked }));
                          }}
                          className="text-[#6b7280] hover:text-white p-0.5"
                        >
                          {layer.locked ? <Lock className="w-3 h-3 text-amber-400" /> : <Unlock className="w-3 h-3 opacity-50" />}
                        </button>
                      </div>
                    </div>

                    {/* Expandable Photoshop Effects Stack under layer */}
                    {fxExpanded && (
                      <div className="bg-[#181a1f] border-t border-[#22252d] pl-7 pr-2 py-1 space-y-0.5 text-[11px]">
                        <div className="text-[10px] text-[#9ca3af] font-medium flex items-center justify-between">
                          <span>Effects</span>
                        </div>
                        {activeEffects.map((eff) => (
                          <div
                            key={eff.id}
                            onClick={() => onOpenLayerStyles(layer.id, tabByStyleKey[eff.id] ?? 'blending-options')}
                            className="flex items-center gap-2 py-0.5 px-1 rounded hover:bg-[#262932] cursor-pointer text-[#cbd5e1]"
                          >
                            <button
                              type="button"
                              title={`Disable ${eff.label}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onUpdateLayer(
                                  layer.id,
                                  (l) => ({
                                    ...l,
                                    styles: {
                                      ...l.styles,
                                      [eff.id]: {
                                        ...(l.styles[eff.id] as Record<string, unknown>),
                                        enabled: false,
                                      },
                                    },
                                  }),
                                  `Toggle ${eff.label}`
                                );
                              }}
                              className="text-[#9ca3af] hover:text-white"
                            >
                              <Eye className="w-3 h-3" />
                            </button>
                            <span className="truncate flex-1">{eff.label}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
                  {bottomPad > 0 && <div aria-hidden="true" style={{ height: bottomPad }} />}
                </div>
              );
            })()}

            {layerCtxMenu && (
              <div
                className="fixed z-50 bg-[#1f2228] border border-[#32363f] rounded-md shadow-2xl py-1 min-w-[175px] text-[11px] text-[#e5e7eb]"
                style={{ left: Math.min(window.innerWidth - 185, layerCtxMenu.x), top: Math.min(window.innerHeight - 250, layerCtxMenu.y) }}
                onMouseLeave={() => setLayerCtxMenu(null)}
              >
                <button
                  type="button"
                  onClick={() => {
                    const target = doc.layers.find((l) => l.id === layerCtxMenu.layerId);
                    setLayerCtxMenu(null);
                    if (target) startInlineRename(target);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#3b82f6] hover:text-white"
                >
                  Rename Layer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenLayerStyles(layerCtxMenu.layerId, 'blending-options');
                    setLayerCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[#3b82f6] hover:text-white"
                >
                  Blending Options (fx)...
                </button>
                <div className="my-0.5 border-t border-[#32363f]" />
                {[
                  { label: 'Duplicate Layer', cmd: 'duplicate' as const },
                  { label: 'Rasterize Layer', cmd: 'rasterize' as const },
                  { label: 'Convert to Smart Object', cmd: 'smart' as const },
                  { label: 'Toggle Vector Mask', cmd: 'vector-mask' as const },
                  { label: 'Toggle Clipping Mask', cmd: 'clip' as const },
                  { label: 'Merge Down', cmd: 'merge-down' as const },
                  { label: 'Flatten Image', cmd: 'flatten' as const },
                  { label: 'Delete Layer', cmd: 'delete' as const },
                ].map((item) => (
                  <button
                    key={item.cmd}
                    type="button"
                    onClick={() => {
                      onLayerContextCommand(layerCtxMenu.layerId, item.cmd);
                      setLayerCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#3b82f6] hover:text-white"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {/* Layer Actions Footer — Authentic Photoshop fx button at bottom-left */}
            <div className="px-2 py-1.5 border-t border-[#2b2e36] flex items-center justify-between bg-[#1a1c20] relative">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="Add a Layer Style (fx) — Click for Effects Menu, Double-Click for Layer Style Dialog"
                  disabled={!activeLayer}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!activeLayer) return;
                    setAdjMenuPos(null);
                    const rect = e.currentTarget.getBoundingClientRect();
                    setFxMenuState((prev) =>
                      prev ? null : { layerId: activeLayer.id, x: rect.left, y: rect.top - 4 }
                    );
                  }}
                  onDoubleClick={() => {
                    if (!activeLayer) return;
                    setFxMenuState(null);
                    onOpenLayerStyles(activeLayer.id, 'blending-options');
                  }}
                  className={`px-1.5 py-0.5 rounded text-[12px] font-serif italic flex items-center gap-0.5 disabled:opacity-40 ${
                    fxMenuState ? 'bg-[#3b82f6] text-white' : 'hover:bg-[#2a2e38] text-[#e5e7eb]'
                  }`}
                >
                  fx<span className="text-[8px] not-italic">▾</span>
                </button>
                <button
                  type="button"
                  data-add-layer-mask-btn="true"
                  title="Add Layer Mask (Click: Reveal All / Reveal Selection, Alt+Click: Hide All / Hide Selection)"
                  disabled={!activeLayer}
                  onClick={(e) => activeLayer && onAddMask(activeLayer.id, e.altKey)}
                  className="p-1 rounded hover:bg-[#2a2e38] text-[#cbd5e1] hover:text-white disabled:opacity-40"
                >
                  <svg viewBox="0 0 18 14" className="w-4 h-3.5 block" fill="none">
                    <rect x="1" y="1" width="16" height="12" rx="1.5" fill="currentColor" />
                    <circle cx="9" cy="7" r="3.6" fill="#181a1f" />
                  </svg>
                </button>
                <button
                  type="button"
                  title="Add Vector Mask"
                  onClick={() => activeLayer && onLayerContextCommand(activeLayer.id, 'vector-mask')}
                  className="px-1 py-0.5 rounded hover:bg-[#2a2e38] text-[10px] font-mono text-[#38bdf8]"
                >
                  [V]
                </button>
                <button
                  type="button"
                  title="Create new fill or adjustment layer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFxMenuState(null);
                    const rect = e.currentTarget.getBoundingClientRect();
                    setAdjMenuPos((prev) => (prev ? null : { x: rect.left, y: rect.top }));
                  }}
                  className={`p-1 rounded transition-colors ${
                    adjMenuPos ? 'bg-[#3b82f6] text-white' : 'hover:bg-[#2a2e38] text-[#cbd5e1]'
                  }`}
                >
                  <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" aria-hidden="true">
                    <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    <path d="M8 2 A6 6 0 0 1 8 14 Z" fill="currentColor" />
                  </svg>
                </button>
                <button type="button" title="New Group" onClick={() => onAddLayer('group')} className="p-1 rounded hover:bg-[#2a2e38] text-[#cbd5e1]">
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
                <button type="button" title="New Pixel Layer" onClick={() => onAddLayer('pixel')} className="p-1 rounded hover:bg-[#2a2e38] text-[#cbd5e1]">
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Duplicate Layer"
                  onClick={() => activeLayer && onDuplicateLayer(activeLayer.id)}
                  className="p-1 rounded hover:bg-[#2a2e38] text-[#cbd5e1]"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" title="Move Layer Up" onClick={() => activeLayer && onMoveLayerOrder(activeLayer.id, 'up')} className="p-1 rounded hover:bg-[#2a2e38] text-[#cbd5e1]">
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button type="button" title="Move Layer Down" onClick={() => activeLayer && onMoveLayerOrder(activeLayer.id, 'down')} className="p-1 rounded hover:bg-[#2a2e38] text-[#cbd5e1]">
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Delete Layer"
                  onClick={() => activeLayer && onDeleteLayer(activeLayer.id)}
                  className="p-1 rounded hover:bg-red-900/50 text-[#cbd5e1] hover:text-red-300"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {fxMenuState && (
                <div
                  className="fixed z-50 bg-[#1f2228] border border-[#32363f] rounded-md shadow-2xl py-1 w-52 text-[11px] max-h-80 overflow-y-auto text-[#e5e7eb]"
                  style={{
                    left: Math.max(8, Math.min(window.innerWidth - 216, fxMenuState.x - 120)),
                    top: Math.max(8, Math.min(window.innerHeight - 330, fxMenuState.y > window.innerHeight * 0.6 ? fxMenuState.y - 310 : fxMenuState.y)),
                  }}
                  onMouseLeave={() => setFxMenuState(null)}
                >
                  {(
                    [
                      ['blending-options', 'Blending Options...'],
                      ['divider', ''],
                      ['bevel-emboss', 'Bevel & Emboss...'],
                      ['stroke', 'Stroke...'],
                      ['inner-shadow', 'Inner Shadow...'],
                      ['inner-glow', 'Inner Glow...'],
                      ['satin', 'Satin...'],
                      ['color-overlay', 'Color Overlay...'],
                      ['gradient-overlay', 'Gradient Overlay...'],
                      ['pattern-overlay', 'Pattern Overlay...'],
                      ['outer-glow', 'Outer Glow...'],
                      ['drop-shadow', 'Drop Shadow...'],
                    ] as Array<[LayerStyleSectionId | 'divider', string]>
                  ).map(([secId, label], idx) =>
                    secId === 'divider' ? (
                      <div key={`div_${idx}`} className="my-1 border-t border-[#32363f]" />
                    ) : (
                      <button
                        key={secId}
                        type="button"
                        onClick={() => {
                          onOpenLayerStyles(fxMenuState.layerId, secId);
                          setFxMenuState(null);
                        }}
                        className="w-full px-3 py-1 text-left hover:bg-[#3b82f6] hover:text-white"
                      >
                        {label}
                      </button>
                    )
                  )}
                  <div className="my-1 border-t border-[#32363f]" />
                  <button
                    type="button"
                    onClick={() => {
                      onCopyLayerStyle?.(fxMenuState.layerId);
                      setFxMenuState(null);
                    }}
                    className="w-full px-3 py-1 text-left hover:bg-[#3b82f6] hover:text-white"
                  >
                    Copy Layer Style
                  </button>
                  <button
                    type="button"
                    disabled={!hasCopiedLayerStyle}
                    onClick={() => {
                      onPasteLayerStyle?.(fxMenuState.layerId);
                      setFxMenuState(null);
                    }}
                    className="w-full px-3 py-1 text-left hover:bg-[#3b82f6] hover:text-white disabled:opacity-40"
                  >
                    Paste Layer Style
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClearLayerStyles?.(fxMenuState.layerId);
                      setFxMenuState(null);
                    }}
                    className="w-full px-3 py-1 text-left hover:bg-red-700/70 text-red-300"
                  >
                    Clear Layer Styles
                  </button>
                </div>
              )}

              {adjMenuPos && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="fixed z-50 bg-[#1f2228] border border-[#32363f] rounded-md shadow-2xl py-1 w-52 text-[11px] max-h-[390px] overflow-y-auto text-[#e5e7eb]"
                  style={{
                    left: Math.max(8, Math.min(window.innerWidth - 216, adjMenuPos.x - 44)),
                    top: Math.max(
                      8,
                      Math.min(
                        window.innerHeight - 398,
                        adjMenuPos.y > window.innerHeight * 0.5 ? adjMenuPos.y - 392 : adjMenuPos.y + 26
                      )
                    ),
                  }}
                >
                  {(
                    [
                      { kind: 'fill', id: 'solid', label: 'Solid Color...' },
                      { kind: 'fill', id: 'gradient', label: 'Gradient...' },
                      { kind: 'fill', id: 'pattern', label: 'Pattern...' },
                      { kind: 'divider', id: 'd1', label: '' },
                      { kind: 'adj', id: 'brightness-contrast', label: 'Brightness/Contrast...' },
                      { kind: 'adj', id: 'levels', label: 'Levels...' },
                      { kind: 'adj', id: 'curves', label: 'Curves...' },
                      { kind: 'adj', id: 'exposure', label: 'Exposure...' },
                      { kind: 'divider', id: 'd2', label: '' },
                      { kind: 'adj', id: 'vibrance', label: 'Vibrance...' },
                      { kind: 'adj', id: 'hue-saturation', label: 'Hue/Saturation...' },
                      { kind: 'adj', id: 'color-balance', label: 'Color Balance...' },
                      { kind: 'adj', id: 'black-white', label: 'Black & White...' },
                      { kind: 'adj', id: 'photo-filter', label: 'Photo Filter...' },
                      { kind: 'adj', id: 'channel-mixer', label: 'Channel Mixer...' },
                      { kind: 'adj', id: 'color-lookup', label: 'Color Lookup...' },
                      { kind: 'divider', id: 'd3', label: '' },
                      { kind: 'adj', id: 'invert', label: 'Invert' },
                      { kind: 'adj', id: 'posterize', label: 'Posterize...' },
                      { kind: 'adj', id: 'threshold', label: 'Threshold...' },
                      { kind: 'adj', id: 'gradient-map', label: 'Gradient Map...' },
                      { kind: 'adj', id: 'selective-color', label: 'Selective Color...' },
                      { kind: 'adj', id: 'shadows-highlights', label: 'Shadows/Highlights...' },
                      { kind: 'adj', id: 'white-balance', label: 'White Balance...' },
                    ] as Array<{
                      kind: 'fill' | 'adj' | 'divider';
                      id: string;
                      label: string;
                    }>
                  ).map((item) =>
                    item.kind === 'divider' ? (
                      <div key={item.id} className="my-1 border-t border-[#32363f]" />
                    ) : (
                      <button
                        key={`${item.kind}_${item.id}`}
                        type="button"
                        onClick={() => {
                          if (item.kind === 'fill') {
                            onAddLayer('fill', item.id as 'solid' | 'gradient' | 'pattern');
                          } else {
                            onAddLayer('adjustment', item.id as AdjustmentType);
                          }
                          setAdjMenuPos(null);
                        }}
                        className="w-full px-3 py-1 text-left hover:bg-[#3b82f6] hover:text-white whitespace-nowrap"
                      >
                        {item.label}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          </div>
        );
      }

      case 'history':
        return (
          <div className="flex flex-col">
            <div className="max-h-40 overflow-y-auto divide-y divide-[#252830] text-[11px]">
              {doc.history.map((entry, idx) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onJumpHistory(idx)}
                  className={`w-full px-2.5 py-1.5 flex items-center justify-between text-left ${
                    idx === doc.historyIndex
                      ? 'bg-[#2563eb]/30 text-white font-medium'
                      : idx > doc.historyIndex
                      ? 'text-[#6b7280]'
                      : 'text-[#cbd5e1] hover:bg-[#262932]'
                  }`}
                >
                  <span className="truncate">{entry.label}</span>
                  <span className="font-mono text-[10px] opacity-60 tabular-nums">#{idx + 1}</span>
                </button>
              ))}
            </div>
            <div className="px-2 py-1 border-t border-[#2b2e36] bg-[#1a1c20] flex justify-end">
              <button
                type="button"
                onClick={onTakeSnapshot}
                title="Create History Snapshot"
                className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323642] text-[10px] flex items-center gap-1"
              >
                <Camera className="w-3 h-3" /> Snapshot
              </button>
            </div>
          </div>
        );

      case 'brushes':
        return (
          <div className="p-2.5 space-y-2.5 text-[11px]">
            <canvas ref={brushPreviewRef} width={220} height={46} className="w-full bg-[#141518] border border-[#2b2e36] rounded" />
            <div className="grid grid-cols-2 gap-1">
              {brushPresets.map((bp) => (
                <button
                  key={bp.id}
                  type="button"
                  onClick={() => onSelectBrushPreset(bp)}
                  className={`px-2 py-1 rounded text-left truncate border ${
                    brush.id === bp.id ? 'bg-[#2563eb]/25 border-[#3b82f6] text-white' : 'bg-[#181a1e] border-[#2c303a] text-[#cbd5e1]'
                  }`}
                >
                  {bp.name}
                </button>
              ))}
            </div>
            <div className="space-y-1.5 pt-1 border-t border-[#2b2e36]">
              <label className="flex items-center justify-between">
                <span className="text-[#9ca3af]">Tip Shape</span>
                <select
                  value={brush.shape}
                  onChange={(e) => onChangeBrush({ shape: e.target.value as BrushShape })}
                  className="bg-[#16181c] border border-[#2c303a] rounded px-1.5 py-0.5"
                >
                  <option value="round">Round</option>
                  <option value="square">Square</option>
                  <option value="calligraphy">Calligraphy</option>
                  <option value="airbrush">Airbrush</option>
                  <option value="wet">Wet Bristle</option>
                  <option value="texture">Textured</option>
                  <option value="scatter">Scatter</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <span className="w-16 text-[#9ca3af]">Spacing</span>
                <input
                  type="range"
                  min={1}
                  max={150}
                  value={brush.spacing}
                  onChange={(e) => onChangeBrush({ spacing: Number(e.target.value) })}
                  className="flex-1 accent-[#3b82f6]"
                />
                <span className="font-mono w-8 text-right">{brush.spacing}%</span>
              </label>
              <label className="flex items-center gap-2">
                <span className="w-16 text-[#9ca3af]">Smoothing</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={brush.smoothing}
                  onChange={(e) => onChangeBrush({ smoothing: Number(e.target.value) })}
                  className="flex-1 accent-[#3b82f6]"
                />
                <span className="font-mono w-8 text-right">{brush.smoothing}%</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={brush.pressureSize}
                  onChange={(e) => onChangeBrush({ pressureSize: e.target.checked })}
                  className="accent-[#3b82f6]"
                />
                <span>Tablet Pressure Size</span>
              </label>
            </div>
            <div className="flex items-center gap-1 pt-1">
              <button type="button" onClick={onSaveCustomBrush} className="flex-1 py-1 bg-[#272a33] hover:bg-[#323642] rounded">
                Save Preset
              </button>
              <label className="p-1.5 bg-[#272a33] hover:bg-[#323642] rounded cursor-pointer" title="Import Brushes (.json)">
                <Upload className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && onImportBrushes(e.target.files[0])}
                />
              </label>
              <button type="button" onClick={onExportBrushes} title="Export Brushes" className="p-1.5 bg-[#272a33] hover:bg-[#323642] rounded">
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );

      case 'actions':
        return (
          <div className="p-2.5 space-y-2 text-[11px]">
            <div className="flex items-center justify-between gap-1">
              {recordingAction ? (
                <button
                  type="button"
                  onClick={onStopRecordAction}
                  className="flex-1 py-1 rounded bg-red-600/80 text-white flex items-center justify-center gap-1"
                >
                  <Square className="w-3 h-3" /> Stop Recording
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onStartRecordAction}
                  className="flex-1 py-1 rounded bg-[#272a33] hover:bg-[#323642] flex items-center justify-center gap-1"
                >
                  <Circle className="w-3 h-3 text-red-400" /> Record Action
                </button>
              )}
              <button type="button" onClick={onOpenBatch} className="px-2.5 py-1 rounded bg-[#2563eb] text-white">
                Batch...
              </button>
            </div>
            <div className="divide-y divide-[#252830] border border-[#2b2e36] rounded">
              {actions.map((act) => (
                <div key={act.id} className="px-2 py-1.5 flex items-center justify-between">
                  <span className="truncate">{act.name}</span>
                  <button
                    type="button"
                    onClick={() => onPlayAction(act)}
                    className="p-1 rounded hover:bg-[#2563eb] text-[#93c5fd] hover:text-white"
                    title="Play Action"
                  >
                    <Play className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        );

      case 'channels':
        return (
          <div className="p-2.5 space-y-1 text-[11px]">
            {['RGB Composite', 'Red', 'Green', 'Blue', 'Alpha Transparency'].map((ch) => (
              <div key={ch} className="px-2 py-1 rounded bg-[#16181c] border border-[#2b2f38] flex items-center justify-between">
                <span>{ch}</span>
                <span className="font-mono text-[10px] text-[#9ca3af]">8-bit</span>
              </div>
            ))}
          </div>
        );

      case 'paths':
        return (
          <div className="p-2.5 space-y-1.5 text-[11px]">
            {doc.paths.length === 0 ? (
              <div className="text-[#6b7280]">Use Pen Tool (P) to create vector paths.</div>
            ) : (
              doc.paths.map((p) => (
                <div key={p.id} className="px-2 py-1 rounded bg-[#16181c] border border-[#2b2f38] flex items-center justify-between">
                  <span className="truncate">{p.name} ({p.points.length} pts)</span>
                  <button
                    type="button"
                    onClick={() => onConvertPathToSelection(p.id)}
                    className="px-1.5 py-0.5 rounded bg-[#2563eb] text-white text-[10px]"
                  >
                    Make Selection
                  </button>
                </div>
              ))
            )}
          </div>
        );

      case 'character': {
        const curText = activeLayer?.type === 'text' && activeLayer.text ? activeLayer.text : defaultTextStyle;
        return (
          <CharacterParagraphPanel
            curText={curText}
            onChangeTextStyle={onChangeTextStyle}
            onOpenWarpText={onOpenWarpText}
          />
        );
      }
    }
  };

  const dockedVisible = orderedVisible.filter((pid) => !floatingPanels[pid]);
  const floatedVisible = orderedVisible.filter((pid) => Boolean(floatingPanels[pid]));
  const allPanelsCollapsed = dockedVisible.length > 0 && dockedVisible.every((id) => Boolean(collapsed[id]));

  const floatPanel = (panelId: PanelId) => {
    const floatCount = Object.keys(floatingPanels).length;
    const width = Math.max(276, Math.min(340, dockWidth));
    const initX = Math.max(68, window.innerWidth - dockWidth - width - 24 - (floatCount % 4) * 24);
    const initY = Math.max(88, Math.min(window.innerHeight - 260, 108 + (floatCount % 5) * 32));
    topFloatZRef.current += 1;
    setCollapsed((prev) => ({ ...prev, [panelId]: false }));
    setFloatingPanels((prev) => ({
      ...prev,
      [panelId]: { x: initX, y: initY, width, z: topFloatZRef.current },
    }));
  };

  const dockPanel = (panelId: PanelId) => {
    setFloatingPanels((prev) => {
      const next = { ...prev };
      delete next[panelId];
      return next;
    });
  };

  const focusFloatingPanel = (panelId: PanelId) => {
    const cur = floatingPanels[panelId];
    if (!cur || cur.z === topFloatZRef.current) return;
    topFloatZRef.current += 1;
    const z = topFloatZRef.current;
    setFloatingPanels((prev) => (prev[panelId] ? { ...prev, [panelId]: { ...prev[panelId]!, z } } : prev));
  };

  const renderFloatingWindows = () =>
    floatedVisible.map((panelId) => {
      const win = floatingPanels[panelId]!;
      const isCollapsed = Boolean(collapsed[panelId]);
      return (
        <FloatingPanelBox
          key={`float_${panelId}`}
          x={win.x}
          y={win.y}
          width={win.width}
          zIndex={win.z}
          onFocus={() => focusFloatingPanel(panelId)}
          onMove={(nx, ny) =>
            setFloatingPanels((prev) => (prev[panelId] ? { ...prev, [panelId]: { ...prev[panelId]!, x: nx, y: ny } } : prev))
          }
          onResizeWidth={(nw) =>
            setFloatingPanels((prev) => (prev[panelId] ? { ...prev, [panelId]: { ...prev[panelId]!, width: nw } } : prev))
          }
        >
          {({ onPointerDown }) => (
            <>
              <div
                onPointerDown={onPointerDown}
                onDoubleClick={() => setCollapsed((prev) => ({ ...prev, [panelId]: !prev[panelId] }))}
                title="Drag to move panel anywhere (double-click to collapse)"
                className="px-2 py-1.5 bg-[#252830] border-b border-[#323640] flex items-center justify-between cursor-grab active:cursor-grabbing text-[11px] font-semibold text-[#e5e7eb] shrink-0"
              >
                <div className="flex items-center gap-1 min-w-0">
                  <button
                    type="button"
                    aria-label={isCollapsed ? `Expand ${PANEL_TITLES[panelId]}` : `Collapse ${PANEL_TITLES[panelId]}`}
                    onClick={() => setCollapsed((prev) => ({ ...prev, [panelId]: !prev[panelId] }))}
                    className="p-0.5 rounded hover:bg-[#323642] text-[#9ca3af] hover:text-white transition-colors shrink-0"
                  >
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${isCollapsed ? '-rotate-90' : 'rotate-0'}`}
                    />
                  </button>
                  <Move className="w-3 h-3 text-[#60a5fa] shrink-0" />
                  <span className="truncate">{PANEL_TITLES[panelId]}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => dockPanel(panelId)}
                    title="Dock Panel Back to Sidebar"
                    className="p-0.5 rounded text-[#9ca3af] hover:text-white hover:bg-[#323642]"
                  >
                    <ArrowRightToLine className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      dockPanel(panelId);
                      onTogglePanel(panelId);
                    }}
                    title="Hide Panel"
                    className="text-[#9ca3af] hover:text-white text-[11px] px-1"
                  >
                    ×
                  </button>
                </div>
              </div>
              {!isCollapsed && (
                <div className="overflow-y-auto flex-1 min-h-0">
                  {renderPanelContent(panelId)}
                </div>
              )}
            </>
          )}
        </FloatingPanelBox>
      );
    });

  return (
    <>
      {dockCollapsed ? (
        <aside
          aria-label="Collapsed Panels Dock"
          className="w-7 bg-[#1c1e22] border-l border-[#2b2e36] flex flex-col items-center shrink-0 select-none"
        >
          <div className="w-full px-1 py-1.5 bg-[#24272d] border-b border-[#2b2e36] flex items-center justify-start">
            <button
              type="button"
              onClick={() => setDockCollapsed(false)}
              title="Expand Panels Sidebar"
              aria-label="Expand Panels Sidebar"
              className="w-5 h-5 rounded flex items-center justify-center text-[#cbd5e1] hover:text-white hover:bg-[#3b82f6] transition-colors"
            >
              <ChevronsLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </aside>
      ) : (
        <aside
          className="bg-[#1c1e22] border-l border-[#2b2e36] flex shrink-0 relative select-none"
          style={{ width: effectiveDockWidth }}
        >
          {/* Drag Resize Edge */}
          <div
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              const startX = e.clientX;
              const startW = dockWidth;
              const onPointerMove = (ev: PointerEvent) => {
                const dx = startX - ev.clientX;
                const nextW = Math.max(220, Math.min(520, startW + dx));
                onChangeDockWidth(nextW);
              };
              const onPointerUp = () => {
                window.removeEventListener('pointermove', onPointerMove);
                window.removeEventListener('pointerup', onPointerUp);
                window.removeEventListener('pointercancel', onPointerUp);
              };
              window.addEventListener('pointermove', onPointerMove);
              window.addEventListener('pointerup', onPointerUp);
              window.addEventListener('pointercancel', onPointerUp);
            }}
            title="Drag to resize panels sidebar width"
            className="w-1.5 cursor-col-resize hover:bg-[#3b82f6] transition-colors shrink-0 bg-transparent"
          />

          <div className="flex-1 overflow-y-auto divide-y divide-[#2b2e36]">
            <header className="px-2 py-1 bg-[#1a1c20] flex items-center justify-between text-[10px] text-[#9ca3af] sticky top-0 z-10">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setDockCollapsed(true)}
                  title="Collapse Sidebar (Show Arrow Only)"
                  aria-label="Collapse Sidebar"
                  className="p-0.5 rounded flex items-center justify-center text-[#cbd5e1] hover:text-white hover:bg-[#3b82f6] transition-colors"
                >
                  <ChevronsRight className="w-3.5 h-3.5" />
                </button>
                <span className="uppercase tracking-wider font-semibold text-[#9ca3af]">Panels</span>
              </div>
              <div className="flex items-center gap-1">
                {floatedVisible.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFloatingPanels({})}
                    title="Dock All Floating Panels"
                    className="px-1.5 py-0.5 rounded bg-[#252830] hover:bg-[#323642] text-[9px] text-[#93c5fd]"
                  >
                    Dock All
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const nextVal = !allPanelsCollapsed;
                    const next: Record<string, boolean> = { ...collapsed };
                    for (const pid of dockedVisible) next[pid] = nextVal;
                    setCollapsed(next);
                  }}
                  title={allPanelsCollapsed ? 'Expand All Panels' : 'Collapse All Panels'}
                  aria-label={allPanelsCollapsed ? 'Expand All Panels' : 'Collapse All Panels'}
                  className="p-0.5 rounded hover:bg-[#2a2e38] text-[#9ca3af] hover:text-white transition-colors"
                >
                  {allPanelsCollapsed ? <ChevronsUpDown className="w-3.5 h-3.5" /> : <ChevronsDownUp className="w-3.5 h-3.5" />}
                </button>
              </div>
            </header>

            {dockedVisible.length === 0 && (
              <div className="p-4 text-center text-[11px] text-[#6b7280] space-y-2">
                <div>All open panels are floating.</div>
                {floatedVisible.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFloatingPanels({})}
                    className="px-2.5 py-1 rounded bg-[#252830] hover:bg-[#323642] text-[#cbd5e1]"
                  >
                    Dock All Back
                  </button>
                )}
              </div>
            )}

            {dockedVisible.map((panelId) => {
              const isCollapsed = Boolean(collapsed[panelId]);
              return (
                <section
                  key={panelId}
                  draggable
                  onDragStart={() => setDragPanelId(panelId)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (!dragPanelId || dragPanelId === panelId) return;
                    const next = panelOrder.filter((p) => p !== dragPanelId);
                    const idx = next.indexOf(panelId);
                    next.splice(idx, 0, dragPanelId);
                    onReorderPanels(next);
                    setDragPanelId(null);
                  }}
                  className="bg-[#1e2025]"
                >
                  <div
                    onClick={() => setCollapsed((prev) => ({ ...prev, [panelId]: !prev[panelId] }))}
                    className="px-2 py-1.5 bg-[#24272d] flex items-center justify-between cursor-pointer text-[11px] font-semibold text-[#cbd5e1] hover:text-white"
                  >
                    <div className="flex items-center gap-1 min-w-0">
                      <button
                        type="button"
                        aria-label={isCollapsed ? `Expand ${PANEL_TITLES[panelId]}` : `Collapse ${PANEL_TITLES[panelId]}`}
                        title={isCollapsed ? 'Expand Panel' : 'Collapse Panel'}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCollapsed((prev) => ({ ...prev, [panelId]: !prev[panelId] }));
                        }}
                        className="p-0.5 rounded hover:bg-[#323642] text-[#9ca3af] hover:text-white transition-colors shrink-0"
                      >
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-150 ${isCollapsed ? '-rotate-90' : 'rotate-0'}`}
                        />
                      </button>
                      <span className="truncate">{PANEL_TITLES[panelId]}</span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          floatPanel(panelId);
                        }}
                        title="Float Window (Drag Anywhere)"
                        className="p-0.5 rounded text-[#6b7280] hover:text-[#60a5fa] hover:bg-[#323642] transition-colors"
                      >
                        <PictureInPicture2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePanel(panelId);
                        }}
                        title="Hide Panel"
                        className="text-[#6b7280] hover:text-white text-[11px] px-1"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                  {!isCollapsed && renderPanelContent(panelId)}
                </section>
              );
            })}
          </div>
        </aside>
      )}
      {renderFloatingWindows()}
    </>
  );
};

export const RightPanelDock = React.memo(RightPanelDockInner);
