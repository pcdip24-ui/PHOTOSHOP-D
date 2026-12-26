import React from 'react';
import { createPortal } from 'react-dom';
import {
  FlipHorizontal2,
  FlipVertical2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Check,
  X,
  ArrowDownUp,
  SlidersHorizontal,
  Link2,
  Link2Off,
} from 'lucide-react';
import {
  getLayerTransformGeometry,
  solveLayerPositionForVisualCenter,
} from '../engine/compositor';
import {
  BlendMode,
  BrushScattering,
  BrushSettings,
  BrushShape,
  BrushShapeDynamics,
  BrushTextureSettings,
  CropPendingState,
  DocumentState,
  DualBrushSettings,
  Layer,
  TextData,
  ToolId,
} from '../engine/types';
import { DEFAULT_BRUSH_PRESETS, strokeBrushLine } from '../engine/brushEngine';
import { getToolDefinition } from '../engine/toolRegistry';
import {
  FONT_CATALOG,
  FONT_DOWNLOAD_SITES,
  FontEntry,
  TEXT_WARP_STYLES,
  deleteCustomFontFromDB,
  ensureFontLoaded,
  hydrateStoredCustomFonts,
  queryInstalledLocalFonts,
  registerCustomFontFile,
} from '../engine/textWarp';
import {
  CUSTOM_SHAPE_CATEGORIES,
  CustomShapeCategory,
  FEATURED_CUSTOM_SHAPES,
  filterCustomShapesByCategory,
  getCustomShapeById,
} from '../engine/customShapes';

export interface ToolOptionsState {
  selectionMode: 'replace' | 'add' | 'subtract';
  feather: number;
  tolerance: number;
  contiguous: boolean;
  autoSelectLayer: boolean;
  autoSelectTarget: 'layer' | 'group';
  showTransformControls: boolean;
  deleteCroppedPixels: boolean;
  contentAwareCrop: boolean;
  cropWidth: number | '';
  cropHeight: number | '';
  cropResolution: number | '';
  straightenAngle: number;
  straightenMode: boolean;
  gradientKind: 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';
  gradientPreset: 'fg-bg' | 'fg-transparent' | 'bw' | 'spectrum';
  gradientOpacity: number;
  gradientReverse: boolean;
  paintBucketOpacity: number;
  paintBucketAntiAlias: boolean;
  paintBucketAllLayers: boolean;
  toneRange: 'shadows' | 'midtones' | 'highlights';
  spongeMode: 'saturate' | 'desaturate';
  smudgeFingerPainting: boolean;
  shapeFillColor: string;
  shapeStrokeColor: string;
  shapeStrokeWidth: number;
  shapeCornerRadius: number;
  shapeSides: number;
  customShapeId: string;
  retouchStrength: number;
  cropAspect: 'free' | '1:1' | '4:5' | '16:9' | '4:3' | '3:2';
  eraserMode: 'brush' | 'pencil' | 'block';
  eraseToHistory: boolean;
  bgEraserSampling: 'continuous' | 'once' | 'background';
  bgEraserLimits: 'contiguous' | 'discontiguous' | 'find-edges';
  protectForeground: boolean;
  magicEraserAntiAlias: boolean;
  magicEraserSampleAllLayers: boolean;
  magicEraserOpacity: number;
}

interface ToolOptionsBarProps {
  activeTool: ToolId;
  brush: BrushSettings;
  onChangeBrush: (patch: Partial<BrushSettings>) => void;
  options: ToolOptionsState;
  onChangeOptions: (patch: Partial<ToolOptionsState>) => void;
  doc: DocumentState | null;
  activeLayer: Layer | null;
  onUpdateActiveLayer: (updater: (l: Layer) => Layer, historyLabel?: string) => void;
  freeTransformActive: boolean;
  onCommitTransform: () => void;
  onCancelTransform: () => void;
  cropPending: CropPendingState | null;
  onApplyCrop: () => void;
  onCancelCrop: () => void;
  onAlignLayer: (mode: 'left' | 'center-h' | 'right' | 'top' | 'center-v' | 'bottom' | 'distribute-h' | 'distribute-v') => void;
  alignReferenceMode?: 'auto' | 'selection' | 'canvas';
  onChangeAlignReferenceMode?: (mode: 'auto' | 'selection' | 'canvas') => void;
  selectedLayerCount?: number;
  onOpenSelectAndMask?: () => void;
  onPathCommand?: (cmd: 'make-selection' | 'fill-path' | 'stroke-path' | 'close-path' | 'new-path') => void;
  onResetView?: (mode: '100' | 'fit' | 'reset-rotation') => void;
  defaultTextStyle: TextData;
  onChangeTextStyle: (patch: Partial<TextData>, historyLabel?: string) => void;
  onOpenWarpText: () => void;
  onOpenCharacterPanel: () => void;
  isEditingText?: boolean;
  onCommitTextEdit?: () => void;
  onCancelTextEdit?: () => void;
  onToggleFreeTransform?: () => void;
}

const BLEND_MODES: BlendMode[] = [
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion',
  'hue', 'saturation', 'color', 'luminosity',
];

const MAX_BRUSH_PX = 5000;

function sizeToSlider(size: number, minSize = 1): number {
  const clamped = Math.max(minSize, Math.min(MAX_BRUSH_PX, size));
  return Math.round(1000 * Math.pow((clamped - minSize) / (MAX_BRUSH_PX - minSize), 1 / 2.8));
}

function sliderToSize(pos: number, minSize = 1): number {
  const t = Math.max(0, Math.min(1, pos / 1000));
  return Math.round(minSize + (MAX_BRUSH_PX - minSize) * Math.pow(t, 2.8));
}

const BrushSizePxInput: React.FC<{ value: number; min?: number; onCommit: (n: number) => void }> = ({
  value,
  min = 1,
  onCommit,
}) => {
  const inputId = React.useId();
  const [draft, setDraft] = React.useState(String(value));
  React.useEffect(() => {
    setDraft(String(value));
  }, [value]);
  return (
    <span className="inline-flex items-center gap-0.5 bg-[#181a1e] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px] tabular-nums text-white min-w-[54px] justify-end">
      <input
        id={inputId}
        type="text"
        inputMode="numeric"
        data-scrub="true"
        data-scrub-min={min}
        data-scrub-max={MAX_BRUSH_PX}
        data-scrub-step="1"
        data-scrub-adaptive="true"
        aria-label="Size in pixels"
        title={`Size (${min}–${MAX_BRUSH_PX} px) — drag up/down or scroll wheel to adjust`}
        value={draft}
        onChange={(e) => {
          const raw = e.target.value.replace(/[^0-9]/g, '');
          setDraft(raw);
          if (raw !== '') {
            const num = Number(raw);
            if (num >= min && num <= MAX_BRUSH_PX) onCommit(num);
          }
        }}
        onBlur={() => {
          const num = Number(draft);
          const clamped = !Number.isFinite(num) || num < min ? min : Math.min(MAX_BRUSH_PX, Math.round(num));
          setDraft(String(clamped));
          onCommit(clamped);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        className="w-10 bg-transparent text-right outline-none text-white"
      />
      <span
        data-scrub-for={inputId}
        title="Drag up/down or scroll wheel to adjust size"
        className="text-[#9ca3af] text-[10px] select-none"
      >
        px
      </span>
    </span>
  );
};

const FontSizeInput: React.FC<{ id?: string; value: number; onCommit: (n: number) => void }> = ({ id, value, onCommit }) => {
  const [draft, setDraft] = React.useState(String(value));
  React.useEffect(() => {
    setDraft(String(value));
  }, [value]);
  return (
    <input
      id={id}
      type="text"
      inputMode="numeric"
      data-scrub="true"
      data-scrub-min="6"
      data-scrub-max="2000"
      data-scrub-step="1"
      data-scrub-adaptive="true"
      value={draft}
      title="Font Size (px) — drag up/down to resize"
      onChange={(e) => {
        const raw = e.target.value.replace(/[^0-9]/g, '');
        setDraft(raw);
        if (raw !== '') {
          const num = Number(raw);
          if (num >= 1 && num <= 2000) onCommit(num);
        }
      }}
      onBlur={() => {
        const num = Number(draft);
        const clamped = !Number.isFinite(num) || num < 6 ? 6 : Math.min(2000, Math.round(num));
        setDraft(String(clamped));
        onCommit(clamped);
      }}
      className="w-14 bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-white"
    />
  );
};

const ToolOptionsBarInner: React.FC<ToolOptionsBarProps> = ({
  activeTool,
  brush,
  onChangeBrush,
  options,
  onChangeOptions,
  doc,
  activeLayer,
  onUpdateActiveLayer,
  freeTransformActive,
  onCommitTransform,
  onCancelTransform,
  cropPending,
  onApplyCrop,
  onCancelCrop,
  onAlignLayer,
  alignReferenceMode = 'auto',
  onChangeAlignReferenceMode,
  selectedLayerCount = 1,
  onOpenSelectAndMask,
  onPathCommand,
  onResetView,
  defaultTextStyle,
  onChangeTextStyle,
  onOpenWarpText,
  onOpenCharacterPanel,
  isEditingText,
  onCommitTextEdit,
  onCancelTextEdit,
  onToggleFreeTransform,
}) => {
  const def = getToolDefinition(activeTool);
  const [showAlignMore, setShowAlignMore] = React.useState(false);
  const [brushPopoverOpen, setBrushPopoverOpen] = React.useState(false);
  const [brushPopoverPos, setBrushPopoverPos] = React.useState<{ top: number; left: number }>({ top: 84, left: 140 });
  const [brushPopoverTab, setBrushPopoverTab] = React.useState<'tip' | 'shape' | 'scatter' | 'texture' | 'dual'>('tip');
  const brushTriggerRef = React.useRef<HTMLButtonElement>(null);
  const brushPopoverRef = React.useRef<HTMLDivElement>(null);
  const brushStrokeCanvasRef = React.useRef<HTMLCanvasElement>(null);
  const [fontMenuOpen, setFontMenuOpen] = React.useState(false);
  const [fontMenuPos, setFontMenuPos] = React.useState<{ top: number; left: number }>({ top: 84, left: 120 });
  const [fontQuery, setFontQuery] = React.useState('');
  const [fontTab, setFontTab] = React.useState<'all' | 'downloaded' | 'bengali' | 'hindi' | 'unicode' | 'english' | 'stylish' | 'sites'>('all');
  const [customFonts, setCustomFonts] = React.useState<FontEntry[]>([]);
  const [localFonts, setLocalFonts] = React.useState<FontEntry[]>([]);
  const [fontNotice, setFontNotice] = React.useState<string | null>(null);
  const [isDraggingFont, setIsDraggingFont] = React.useState(false);
  const [isScanningLocal, setIsScanningLocal] = React.useState(false);
  const [copiedText, setCopiedText] = React.useState<string | null>(null);
  const fontTriggerRef = React.useRef<HTMLButtonElement>(null);
  const fontPopoverRef = React.useRef<HTMLDivElement>(null);
  const fontFileInputRef = React.useRef<HTMLInputElement>(null);
  const previewRevertFontRef = React.useRef<string | null>(null);
  const noticeTimerRef = React.useRef<number | null>(null);
  const [shapeMenuOpen, setShapeMenuOpen] = React.useState(false);
  const [shapeMenuPos, setShapeMenuPos] = React.useState<{ top: number; left: number }>({ top: 84, left: 160 });
  const [shapeCategory, setShapeCategory] = React.useState<CustomShapeCategory>('All');
  const shapeTriggerRef = React.useRef<HTMLButtonElement>(null);
  const shapePopoverRef = React.useRef<HTMLDivElement>(null);
  const isMoveBar = activeTool === 'move' && !freeTransformActive;

  React.useEffect(() => {
    if (activeTool !== 'shape-custom' && shapeMenuOpen) {
      setShapeMenuOpen(false);
    }
  }, [activeTool, shapeMenuOpen]);

  React.useEffect(() => {
    if (!shapeMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (shapePopoverRef.current?.contains(t) || shapeTriggerRef.current?.contains(t)) return;
      setShapeMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShapeMenuOpen(false);
      }
    };
    const onResize = () => setShapeMenuOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [shapeMenuOpen]);

  React.useEffect(() => {
    if (!brushPopoverOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (brushPopoverRef.current?.contains(t) || brushTriggerRef.current?.contains(t)) return;
      setBrushPopoverOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setBrushPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [brushPopoverOpen]);

  React.useEffect(() => {
    if (!brushPopoverOpen) return;
    const canvas = brushStrokeCanvasRef.current;
    if (!canvas) return;
    const w = canvas.width;
    const h = canvas.height;
    const buf = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let i = 0; i < buf.data.length; i += 4) {
      buf.data[i] = 20;
      buf.data[i + 1] = 22;
      buf.data[i + 2] = 26;
      buf.data[i + 3] = 255;
    }
    const previewBrush: BrushSettings = {
      ...brush,
      size: Math.min(28, Math.max(4, Math.round(brush.size * 0.45))),
      opacity: Math.max(35, brush.opacity),
    };
    let px = 22;
    let py = h * 0.55;
    for (let s = 1; s <= 18; s++) {
      const t = s / 18;
      const nx = 22 + t * (w - 44);
      const ny = h * 0.5 + Math.sin(t * Math.PI * 2) * (h * 0.24);
      strokeBrushLine(buf, px, py, nx, ny, previewBrush, '#60A5FA', { seed: 42 + s * 13 });
      px = nx;
      py = ny;
    }
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buf.data), w, h), 0, 0);
    }
  }, [brushPopoverOpen, brush]);

  const currentActiveFontFamily =
    activeLayer?.type === 'text' && activeLayer.text ? activeLayer.text.fontFamily : defaultTextStyle.fontFamily;
  const activeFontRef = React.useRef(currentActiveFontFamily);
  activeFontRef.current = currentActiveFontFamily;

  const showFontNotice = React.useCallback((msg: string, ms = 3200) => {
    setFontNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setFontNotice((prev) => (prev === msg ? null : prev));
    }, ms);
  }, []);

  const revertHoverPreview = React.useCallback(() => {
    const original = previewRevertFontRef.current;
    if (original && activeFontRef.current !== original) {
      onChangeTextStyle({ fontFamily: original });
    }
  }, [onChangeTextStyle]);

  const closeFontMenu = React.useCallback(
    (revert = true) => {
      if (revert) {
        revertHoverPreview();
      }
      previewRevertFontRef.current = null;
      setIsDraggingFont(false);
      setFontMenuOpen(false);
    },
    [revertHoverPreview]
  );

  React.useEffect(() => {
    let active = true;
    hydrateStoredCustomFonts().then((entries) => {
      if (active && entries.length > 0) {
        setCustomFonts(entries);
      }
    });
    return () => {
      active = false;
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (!fontMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (fontPopoverRef.current?.contains(t) || fontTriggerRef.current?.contains(t)) return;
      closeFontMenu(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeFontMenu(true);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [fontMenuOpen, closeFontMenu]);

  const handleImportFontFiles = React.useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList).filter((f) => /\.(ttf|otf|woff2?|eot)$/i.test(f.name));
      if (files.length === 0) {
        showFontNotice('Please choose .ttf, .otf, .woff, or .woff2 font files.');
        return;
      }
      const added: FontEntry[] = [];
      for (const file of files) {
        try {
          const entry = await registerCustomFontFile(file);
          added.push(entry);
        } catch {
          // Skip invalid or unreadable font files
        }
      }
      if (added.length === 0) {
        showFontNotice('Could not load font file. Try another .ttf/.otf file.');
        return;
      }
      setCustomFonts((prev) => {
        const next = [...prev];
        for (const entry of added) {
          const idx = next.findIndex((f) => f.family.toLowerCase() === entry.family.toLowerCase());
          if (idx >= 0) next.splice(idx, 1);
          next.unshift(entry);
        }
        return next;
      });
      const last = added[added.length - 1];
      previewRevertFontRef.current = last.family;
      onChangeTextStyle({ fontFamily: last.family }, 'Custom Font');
      setFontTab('downloaded');
      showFontNotice(
        added.length === 1 ? `Saved "${last.family}" to My Fonts` : `Saved ${added.length} fonts to My Fonts`
      );
    },
    [onChangeTextStyle, showFontNotice]
  );

  const handleDeleteCustomFont = React.useCallback(
    async (family: string) => {
      await deleteCustomFontFromDB(family);
      setCustomFonts((prev) => prev.filter((f) => f.family !== family));
      if (previewRevertFontRef.current === family) {
        previewRevertFontRef.current = 'Hind Siliguri';
      }
      showFontNotice(`Removed "${family}"`);
    },
    [showFontNotice]
  );

  const handleScanLocalFonts = React.useCallback(async () => {
    setIsScanningLocal(true);
    try {
      const res = await queryInstalledLocalFonts();
      if (res.status === 'ok') {
        setLocalFonts(res.fonts);
        setFontTab('downloaded');
        const viaLabel = res.sourceType === 'bridge' ? 'Windows Desktop Bridge' : 'System Font API';
        showFontNotice(
          res.fonts.length > 0
            ? `Detected ${res.fonts.length} system fonts (${viaLabel})`
            : `No extra system fonts returned (${viaLabel}).`
        );
      } else if (res.status === 'unsupported') {
        showFontNotice('System font scan needs Chrome/Edge permission or desktop bridge — use + Add Font for .ttf/.otf/.woff2.');
      } else {
        showFontNotice('System font access denied — click + Add Font or drop Windows C:\\Windows\\Fonts files here.');
      }
    } finally {
      setIsScanningLocal(false);
    }
  }, [showFontNotice]);

  const copyToClipboard = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedText(text);
    window.setTimeout(() => setCopiedText((prev) => (prev === text ? null : prev)), 1400);
  };
  const [transformLockAspect, setTransformLockAspect] = React.useState(true);

  const isBrushLike = [
    'brush', 'pencil', 'color-replace', 'mixer-brush',
    'spot-heal', 'heal-brush', 'patch', 'content-aware-remove', 'red-eye', 'clone-stamp', 'pattern-stamp',
  ].includes(activeTool);

  const isStandardEraser = activeTool === 'eraser';
  const isBgEraser = activeTool === 'bg-eraser';
  const isMagicEraser = activeTool === 'magic-eraser';

  const isRetouchToneTool = [
    'blur-tool', 'sharpen-tool', 'smudge-tool', 'dodge', 'burn', 'sponge',
  ].includes(activeTool);

  const isPenOrPathTool = [
    'pen', 'freeform-pen', 'curvature-pen', 'add-anchor', 'delete-anchor',
    'convert-point', 'path-select', 'direct-select',
  ].includes(activeTool);

  const isViewTool = ['hand', 'rotate-view', 'zoom'].includes(activeTool);

  const isSelectionLike = [
    'marquee-rect', 'marquee-ellipse', 'marquee-row', 'marquee-col',
    'lasso', 'lasso-poly', 'lasso-magnetic', 'quick-select', 'magic-wand', 'object-select',
  ].includes(activeTool);

  const isCropLike = activeTool === 'crop' || activeTool === 'perspective-crop';
  const isShapeLike = activeTool.startsWith('shape-');
  const isTextLike = activeTool.startsWith('type-');

  return (
    <div
      className={`h-9 px-2 sm:px-2.5 flex items-center justify-between gap-2 text-[11.5px] sm:text-[12px] shrink-0 overflow-x-auto scrollbar-none select-none border-b min-w-0 ${
        isMoveBar
          ? 'bg-[#4a4a4a] border-[#262626] text-[#e5e5e5]'
          : 'bg-[#202227] border-[#2b2e36] text-[#d1d5db]'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {isMoveBar ? (
          <div className="flex items-center gap-1.5 pr-2 border-r border-[#333333] shrink-0">
            {/* Subtle vertical dotted grip */}
            <div className="flex flex-col gap-[2px] opacity-40 mr-0.5">
              {Array.from({ length: 6 }).map((_, i) => (
                <span key={i} className="w-[2px] h-[1px] bg-[#1e1e1e] border-b border-[#7a7a7a]" />
              ))}
            </div>
            {/* Authentic Photoshop 4-way Move icon + dropdown chevron */}
            <button
              type="button"
              title="Move Tool (V)"
              className="flex items-center gap-1 px-1 py-0.5 rounded hover:bg-[#3d3d3d] text-[#eaeaea]"
            >
              <svg viewBox="0 0 20 20" className="w-[16px] h-[16px]" fill="currentColor">
                <path d="M10 1.8l2.7 3.1h-1.8v4.2h4.2V7.3l3.1 2.7-3.1 2.7v-1.8h-4.2v4.2h1.8L10 18.2l-2.7-3.1h1.8v-4.2H4.9v1.8L1.8 10l3.1-2.7v1.8h4.2V4.9H7.3L10 1.8z" />
              </svg>
              <svg viewBox="0 0 10 10" className="w-[8px] h-[8px] opacity-75" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 3.5L5 6.5L8 3.5" />
              </svg>
            </button>
          </div>
        ) : (
          <span className="font-semibold text-white whitespace-nowrap pr-2 border-r border-[#323640]">
            {def.label}
          </span>
        )}

        {freeTransformActive && activeLayer && (() => {
          const dw = doc?.width ?? 1200;
          const dh = doc?.height ?? 800;
          const geom = getLayerTransformGeometry(activeLayer, dw, dh);
          const updateCentered = (
            patcher: (t: Layer['transform']) => Layer['transform'],
            historyLabel?: string
          ) => {
            onUpdateActiveLayer((l) => {
              const g = getLayerTransformGeometry(l, dw, dh);
              const nextT = patcher(l.transform);
              return {
                ...l,
                transform: solveLayerPositionForVisualCenter(l, nextT, g.visualCenterX, g.visualCenterY, dw, dh),
              };
            }, historyLabel);
          };

          return (
            <div className="flex items-center gap-1.5 bg-[#2563eb]/15 border border-[#3b82f6]/40 px-2 py-0.5 rounded">
              <span className="text-[#93c5fd] font-medium whitespace-nowrap text-[11px]">Transform</span>
              <label className="flex items-center gap-1 text-[11px]" title="Center X (px)">
                <span className="text-[#9ca3af]">X</span>
                <input
                  type="number"
                  value={Math.round(geom.visualCenterX)}
                  onChange={(e) => {
                    const targetX = Number(e.target.value);
                    if (!Number.isFinite(targetX)) return;
                    onUpdateActiveLayer((l) => {
                      const g = getLayerTransformGeometry(l, dw, dh);
                      return {
                        ...l,
                        transform: solveLayerPositionForVisualCenter(l, l.transform, targetX, g.visualCenterY, dw, dh),
                      };
                    });
                  }}
                  className="w-12 bg-[#14161a] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px] tabular-nums"
                />
              </label>
              <label className="flex items-center gap-1 text-[11px]" title="Center Y (px)">
                <span className="text-[#9ca3af]">Y</span>
                <input
                  type="number"
                  value={Math.round(geom.visualCenterY)}
                  onChange={(e) => {
                    const targetY = Number(e.target.value);
                    if (!Number.isFinite(targetY)) return;
                    onUpdateActiveLayer((l) => {
                      const g = getLayerTransformGeometry(l, dw, dh);
                      return {
                        ...l,
                        transform: solveLayerPositionForVisualCenter(l, l.transform, g.visualCenterX, targetY, dw, dh),
                      };
                    });
                  }}
                  className="w-12 bg-[#14161a] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px] tabular-nums"
                />
              </label>
              <label className="flex items-center gap-1 text-[11px]" title="Width Scale (%)">
                <span className="text-[#9ca3af]">W%</span>
                <input
                  type="number"
                  value={Math.round(activeLayer.transform.scaleX * 100)}
                  onChange={(e) => {
                    const nextW = Math.max(0.02, Number(e.target.value) / 100);
                    if (!Number.isFinite(nextW)) return;
                    updateCentered((t) => ({
                      ...t,
                      scaleX: nextW,
                      scaleY: transformLockAspect ? nextW : t.scaleY,
                    }));
                  }}
                  className="w-12 bg-[#14161a] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px] tabular-nums"
                />
              </label>
              <button
                type="button"
                onClick={() => setTransformLockAspect((v) => !v)}
                title={transformLockAspect ? 'Unlink Width/Height Scale' : 'Maintain Aspect Ratio'}
                className={`p-0.5 rounded ${transformLockAspect ? 'bg-[#2563eb]/40 text-[#93c5fd]' : 'text-[#9ca3af] hover:bg-[#323640]'}`}
              >
                {transformLockAspect ? <Link2 className="w-3 h-3" /> : <Link2Off className="w-3 h-3" />}
              </button>
              <label className="flex items-center gap-1 text-[11px]" title="Height Scale (%)">
                <span className="text-[#9ca3af]">H%</span>
                <input
                  type="number"
                  value={Math.round(activeLayer.transform.scaleY * 100)}
                  onChange={(e) => {
                    const nextH = Math.max(0.02, Number(e.target.value) / 100);
                    if (!Number.isFinite(nextH)) return;
                    updateCentered((t) => ({
                      ...t,
                      scaleX: transformLockAspect ? nextH : t.scaleX,
                      scaleY: nextH,
                    }));
                  }}
                  className="w-12 bg-[#14161a] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px] tabular-nums"
                />
              </label>
              <label className="flex items-center gap-1 text-[11px]" title="Rotate Angle (°)">
                <span className="text-[#9ca3af]">∠</span>
                <input
                  type="number"
                  value={Math.round(activeLayer.transform.rotation)}
                  onChange={(e) => {
                    const nextRot = Number(e.target.value);
                    if (!Number.isFinite(nextRot)) return;
                    updateCentered((t) => ({ ...t, rotation: nextRot }));
                  }}
                  className="w-11 bg-[#14161a] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px] tabular-nums"
                />
              </label>
              <label className="flex items-center gap-1 text-[11px]" title="Skew Horizontal">
                <span className="text-[#9ca3af]">SkX</span>
                <input
                  type="number"
                  value={Math.round(activeLayer.transform.skewX)}
                  onChange={(e) => {
                    const nextSk = Number(e.target.value);
                    if (!Number.isFinite(nextSk)) return;
                    updateCentered((t) => ({ ...t, skewX: nextSk }));
                  }}
                  className="w-10 bg-[#14161a] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px] tabular-nums"
                />
              </label>
              <button
                type="button"
                onClick={() => updateCentered((t) => ({ ...t, flipH: !t.flipH }))}
                title="Flip Horizontal"
                className="p-1 rounded hover:bg-[#323640]"
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => updateCentered((t) => ({ ...t, flipV: !t.flipV }))}
                title="Flip Vertical"
                className="p-1 rounded hover:bg-[#323640]"
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onCommitTransform}
                className="px-2 py-0.5 rounded bg-[#2563eb] text-white flex items-center gap-1 text-[11px]"
              >
                <Check className="w-3 h-3" /> Apply
              </button>
              <button
                type="button"
                onClick={onCancelTransform}
                className="px-2 py-0.5 rounded bg-[#323640] text-white flex items-center gap-1 text-[11px]"
              >
                <X className="w-3 h-3" /> Cancel
              </button>
            </div>
          );
        })()}

        {isCropLike && (
          <div className="flex items-center gap-2">
            <select
              value={options.cropAspect}
              onChange={(e) => onChangeOptions({ cropAspect: e.target.value as ToolOptionsState['cropAspect'] })}
              className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
              title="Crop Aspect Ratio"
            >
              <option value="free">Ratio: Unconstrained</option>
              <option value="1:1">1 : 1 (Square)</option>
              <option value="4:5">4 : 5 (Portrait)</option>
              <option value="4:3">4 : 3 (Standard)</option>
              <option value="3:2">3 : 2 (Photo)</option>
              <option value="16:9">16 : 9 (Widescreen)</option>
            </select>
            <div className="flex items-center gap-1 bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5">
              <input
                type="number"
                min={8}
                max={8000}
                placeholder="W"
                title="Target Crop Width (px)"
                value={options.cropWidth}
                onChange={(e) => onChangeOptions({ cropWidth: e.target.value === '' ? '' : Math.max(8, Number(e.target.value)) })}
                className="w-12 bg-transparent text-right font-mono text-[11px] outline-none text-white"
              />
              <button
                type="button"
                title="Swap Width & Height"
                onClick={() =>
                  onChangeOptions({
                    cropWidth: options.cropHeight,
                    cropHeight: options.cropWidth,
                  })
                }
                className="text-[#9ca3af] hover:text-white px-0.5 text-[11px]"
              >
                ⇄
              </button>
              <input
                type="number"
                min={8}
                max={8000}
                placeholder="H"
                title="Target Crop Height (px)"
                value={options.cropHeight}
                onChange={(e) => onChangeOptions({ cropHeight: e.target.value === '' ? '' : Math.max(8, Number(e.target.value)) })}
                className="w-12 bg-transparent text-right font-mono text-[11px] outline-none text-white"
              />
              <span className="text-[#6b7280] text-[10px]">@</span>
              <input
                type="number"
                min={1}
                max={2400}
                placeholder="PPI"
                title="Target Resolution (PPI)"
                value={options.cropResolution}
                onChange={(e) => onChangeOptions({ cropResolution: e.target.value === '' ? '' : Math.max(1, Number(e.target.value)) })}
                className="w-11 bg-transparent text-right font-mono text-[11px] outline-none text-white"
              />
            </div>

            {activeTool === 'crop' && (
              <div className="flex items-center gap-1.5 pl-1.5 border-l border-[#323640]">
                <button
                  type="button"
                  onClick={() => onChangeOptions({ straightenMode: !options.straightenMode })}
                  title="Interactive Horizon Straighten — drag across image horizon to level automatically"
                  className={`px-2 py-0.5 rounded border text-[11px] whitespace-nowrap transition-colors ${
                    options.straightenMode
                      ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                      : 'bg-[#181a1e] border-[#323640] text-[#cbd5e1] hover:text-white'
                  }`}
                >
                  Straighten
                </button>
                <input
                  type="number"
                  min={-45}
                  max={45}
                  step={0.5}
                  value={Number((options.straightenAngle || 0).toFixed(1))}
                  onChange={(e) => onChangeOptions({ straightenAngle: Math.max(-45, Math.min(45, Number(e.target.value) || 0)) })}
                  title="Straighten Rotation Angle (°)"
                  className="w-12 bg-[#181a1e] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px] text-right tabular-nums"
                />
                <span className="text-[10px] text-[#9ca3af]">°</span>
              </div>
            )}

            <label className="flex items-center gap-1 text-[11px] cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={options.deleteCroppedPixels}
                onChange={(e) => onChangeOptions({ deleteCroppedPixels: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Delete Cropped</span>
            </label>
            <label className="flex items-center gap-1 text-[11px] cursor-pointer whitespace-nowrap" title="Fill exposed edges automatically when expanding or straightening">
              <input
                type="checkbox"
                checked={options.contentAwareCrop}
                onChange={(e) => onChangeOptions({ contentAwareCrop: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Content-Aware</span>
            </label>
            {cropPending && (
              <div className="flex items-center gap-1.5 bg-[#2563eb]/15 border border-[#3b82f6]/40 px-2 py-0.5 rounded">
                <span className="text-[11px] font-mono tabular-nums text-[#93c5fd]">
                  {Math.round(cropPending.width)} × {Math.round(cropPending.height)}
                  {cropPending.quad ? ' (Quad)' : ' px'}
                </span>
                <button
                  type="button"
                  onClick={onApplyCrop}
                  className="px-2 py-0.5 rounded bg-[#2563eb] text-white flex items-center gap-1 text-[11px]"
                >
                  <Check className="w-3 h-3" /> Crop
                </button>
                <button
                  type="button"
                  onClick={onCancelCrop}
                  className="px-2 py-0.5 rounded bg-[#323640] text-white flex items-center gap-1 text-[11px]"
                >
                  <X className="w-3 h-3" /> Cancel
                </button>
              </div>
            )}
          </div>
        )}

        {isBrushLike && (
          <div className="flex items-center gap-2.5">
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Size</span>
              <input
                type="range"
                min={0}
                max={1000}
                value={sizeToSlider(brush.size, 1)}
                onChange={(e) => onChangeBrush({ size: sliderToSize(Number(e.target.value), 1) })}
                className="w-20 accent-[#3b82f6]"
              />
              <BrushSizePxInput value={brush.size} min={1} onCommit={(size) => onChangeBrush({ size })} />
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Hard</span>
              <input
                type="range"
                min={0}
                max={100}
                value={brush.hardness}
                onChange={(e) => onChangeBrush({ hardness: Number(e.target.value) })}
                className="w-14 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{brush.hardness}%</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Op</span>
              <input
                type="range"
                min={1}
                max={100}
                value={brush.opacity}
                onChange={(e) => onChangeBrush({ opacity: Number(e.target.value) })}
                className="w-14 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{brush.opacity}%</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Flow</span>
              <input
                type="range"
                min={1}
                max={100}
                value={brush.flow}
                onChange={(e) => onChangeBrush({ flow: Number(e.target.value) })}
                className="w-12 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{brush.flow}%</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap" title="Brush Stroke Smoothing / Stabilization">
              <span className="text-[#9ca3af]">Smooth</span>
              <input
                type="range"
                min={0}
                max={100}
                value={brush.smoothing}
                onChange={(e) => onChangeBrush({ smoothing: Number(e.target.value) })}
                className="w-12 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{brush.smoothing}%</span>
            </label>
            <select
              value={brush.blendMode}
              onChange={(e) => onChangeBrush({ blendMode: e.target.value as BlendMode })}
              className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
              title="Brush Blend Mode"
            >
              {BLEND_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <div className="relative">
              <button
                ref={brushTriggerRef}
                type="button"
                onClick={() => {
                  if (brushPopoverOpen) {
                    setBrushPopoverOpen(false);
                    return;
                  }
                  const rect = brushTriggerRef.current?.getBoundingClientRect();
                  if (rect) {
                    setBrushPopoverPos({
                      top: rect.bottom + 4,
                      left: Math.max(8, Math.min(window.innerWidth - 360, rect.left - 80)),
                    });
                  }
                  setBrushPopoverOpen(true);
                }}
                title="Brush Tip Shape, Spacing, Shape Dynamics, Scattering, Texture & Dual Brush"
                className={`px-2 py-0.5 rounded border text-[11px] flex items-center gap-1 whitespace-nowrap transition-colors ${
                  brushPopoverOpen
                    ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                    : 'bg-[#181a1e] border-[#323640] text-[#cbd5e1] hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>Brush Settings</span>
              </button>

              {brushPopoverOpen && (() => {
                const sd: BrushShapeDynamics = brush.shapeDynamics ?? {
                  sizeJitter: 0,
                  minDiameter: 20,
                  angleJitter: 0,
                  roundnessJitter: 0,
                };
                const sc: BrushScattering = brush.scattering ?? {
                  scatter: 0,
                  bothAxes: true,
                  count: 1,
                  countJitter: 0,
                };
                const tx: BrushTextureSettings = brush.texture ?? {
                  enabled: false,
                  pattern: 'grain',
                  scale: 100,
                  depth: 40,
                  invert: false,
                };
                const db: DualBrushSettings = brush.dualBrush ?? {
                  enabled: false,
                  shape: 'scatter',
                  size: 16,
                  spacing: 35,
                  scatter: 40,
                  count: 2,
                  mode: 'multiply',
                };
                const patchSd = (p: Partial<BrushShapeDynamics>) =>
                  onChangeBrush({ shapeDynamics: { ...sd, ...p } });
                const patchSc = (p: Partial<BrushScattering>) =>
                  onChangeBrush({ scattering: { ...sc, ...p } });
                const patchTx = (p: Partial<BrushTextureSettings>) =>
                  onChangeBrush({ texture: { ...tx, ...p } });
                const patchDb = (p: Partial<DualBrushSettings>) =>
                  onChangeBrush({ dualBrush: { ...db, ...p } });

                return (
                  <div
                    ref={brushPopoverRef}
                    data-brush-popover="true"
                    style={{ top: brushPopoverPos.top, left: brushPopoverPos.left }}
                    className="fixed z-[90] w-[352px] bg-[#24262c] border border-[#3d424f] rounded-md shadow-2xl overflow-hidden text-[11px] text-[#e5e7eb]"
                  >
                    <div className="p-2 bg-[#1a1c20] border-b border-[#323640] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-white">Brush Dynamics — {brush.name}</span>
                        <span className="font-mono text-[10px] text-[#93c5fd]">
                          {brush.size}px · {brush.spacing}% sp
                        </span>
                      </div>
                      <canvas
                        ref={brushStrokeCanvasRef}
                        width={328}
                        height={52}
                        className="w-full h-[52px] rounded border border-[#2f333d] bg-[#14161a]"
                      />
                      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                        {(
                          [
                            ['tip', 'Tip Shape'],
                            ['shape', 'Shape Dyn'],
                            ['scatter', 'Scattering'],
                            ['texture', 'Texture'],
                            ['dual', 'Dual Brush'],
                          ] as const
                        ).map(([tId, tLabel]) => (
                          <button
                            key={tId}
                            type="button"
                            onClick={() => setBrushPopoverTab(tId)}
                            className={`px-2 py-0.5 rounded text-[10.5px] whitespace-nowrap transition-colors ${
                              brushPopoverTab === tId
                                ? 'bg-[#2563eb] text-white font-medium'
                                : 'bg-[#272a33] text-[#cbd5e1] hover:text-white'
                            }`}
                          >
                            {tLabel}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="p-3 space-y-2 max-h-[320px] overflow-y-auto">
                      {brushPopoverTab === 'tip' && (
                        <>
                          <div className="grid grid-cols-2 gap-1 pb-1 border-b border-[#323640]">
                            {DEFAULT_BRUSH_PRESETS.map((bp) => (
                              <button
                                key={bp.id}
                                type="button"
                                onClick={() => onChangeBrush({ ...bp })}
                                className={`px-2 py-1 rounded text-left truncate border text-[10.5px] ${
                                  brush.id === bp.id
                                    ? 'bg-[#2563eb]/25 border-[#3b82f6] text-white'
                                    : 'bg-[#181a1e] border-[#2e323c] text-[#cbd5e1] hover:text-white'
                                }`}
                              >
                                {bp.name}
                              </button>
                            ))}
                          </div>
                          <label className="flex items-center justify-between gap-2">
                            <span className="text-[#9ca3af]">Tip Shape</span>
                            <select
                              value={brush.shape}
                              onChange={(e) => onChangeBrush({ shape: e.target.value as BrushShape })}
                              className="bg-[#16181c] border border-[#323640] rounded px-2 py-1"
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
                            <span className="w-24 text-[#9ca3af]">Angle</span>
                            <input
                              type="range"
                              min={0}
                              max={360}
                              value={brush.angle}
                              onChange={(e) => onChangeBrush({ angle: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-10 text-right font-mono tabular-nums">{brush.angle}°</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-24 text-[#9ca3af]">Roundness</span>
                            <input
                              type="range"
                              min={10}
                              max={100}
                              value={brush.roundness}
                              onChange={(e) => onChangeBrush({ roundness: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-10 text-right font-mono tabular-nums">{brush.roundness}%</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-24 text-[#9ca3af]">Spacing</span>
                            <input
                              type="range"
                              min={1}
                              max={200}
                              value={brush.spacing}
                              onChange={(e) => onChangeBrush({ spacing: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-10 text-right font-mono tabular-nums">{brush.spacing}%</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-24 text-[#9ca3af]">Wetness</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={brush.wetness}
                              onChange={(e) => onChangeBrush({ wetness: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-10 text-right font-mono tabular-nums">{brush.wetness}%</span>
                          </label>
                        </>
                      )}

                      {brushPopoverTab === 'shape' && (
                        <>
                          <label className="flex items-center gap-2">
                            <span className="w-28 text-[#9ca3af]">Size Jitter</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={sd.sizeJitter}
                              onChange={(e) => patchSd({ sizeJitter: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-10 text-right font-mono tabular-nums">{sd.sizeJitter}%</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-28 text-[#9ca3af]">Min Diameter</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={sd.minDiameter}
                              onChange={(e) => patchSd({ minDiameter: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-10 text-right font-mono tabular-nums">{sd.minDiameter}%</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-28 text-[#9ca3af]">Angle Jitter</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={sd.angleJitter}
                              onChange={(e) => patchSd({ angleJitter: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-10 text-right font-mono tabular-nums">{sd.angleJitter}%</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-28 text-[#9ca3af]">Roundness Jitter</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={sd.roundnessJitter}
                              onChange={(e) => patchSd({ roundnessJitter: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-10 text-right font-mono tabular-nums">{sd.roundnessJitter}%</span>
                          </label>
                          <div className="pt-1.5 border-t border-[#323640] flex flex-wrap gap-3">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={brush.pressureSize}
                                onChange={(e) => onChangeBrush({ pressureSize: e.target.checked })}
                                className="accent-[#3b82f6]"
                              />
                              <span>Pressure Size</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={brush.pressureOpacity}
                                onChange={(e) => onChangeBrush({ pressureOpacity: e.target.checked })}
                                className="accent-[#3b82f6]"
                              />
                              <span>Pressure Opacity</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={brush.tiltAngle}
                                onChange={(e) => onChangeBrush({ tiltAngle: e.target.checked })}
                                className="accent-[#3b82f6]"
                              />
                              <span>Tilt Angle</span>
                            </label>
                          </div>
                        </>
                      )}

                      {brushPopoverTab === 'scatter' && (
                        <>
                          <label className="flex items-center gap-2">
                            <span className="w-24 text-[#9ca3af]">Scatter</span>
                            <input
                              type="range"
                              min={0}
                              max={500}
                              value={sc.scatter}
                              onChange={(e) => patchSc({ scatter: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-11 text-right font-mono tabular-nums">{sc.scatter}%</span>
                          </label>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={sc.bothAxes}
                              onChange={(e) => patchSc({ bothAxes: e.target.checked })}
                              className="accent-[#3b82f6]"
                            />
                            <span>Both Axes</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-24 text-[#9ca3af]">Count</span>
                            <input
                              type="range"
                              min={1}
                              max={12}
                              value={sc.count}
                              onChange={(e) => patchSc({ count: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-11 text-right font-mono tabular-nums">{sc.count}</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-24 text-[#9ca3af]">Count Jitter</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={sc.countJitter}
                              onChange={(e) => patchSc({ countJitter: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-11 text-right font-mono tabular-nums">{sc.countJitter}%</span>
                          </label>
                        </>
                      )}

                      {brushPopoverTab === 'texture' && (
                        <>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={tx.enabled}
                              onChange={(e) => patchTx({ enabled: e.target.checked })}
                              className="accent-[#3b82f6]"
                            />
                            <span className="font-medium text-white">Enable Brush Texture</span>
                          </label>
                          <label className="flex items-center justify-between gap-2">
                            <span className="text-[#9ca3af]">Pattern</span>
                            <select
                              value={tx.pattern}
                              onChange={(e) => patchTx({ pattern: e.target.value as BrushTextureSettings['pattern'] })}
                              className="bg-[#16181c] border border-[#323640] rounded px-2 py-1"
                            >
                              <option value="grain">Fine Grain</option>
                              <option value="canvas">Artist Canvas</option>
                              <option value="charcoal">Charcoal Paper</option>
                              <option value="paper">Cold Press Paper</option>
                              <option value="noise">Film Noise</option>
                              <option value="waves">Ribbed Waves</option>
                            </select>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-20 text-[#9ca3af]">Scale</span>
                            <input
                              type="range"
                              min={10}
                              max={400}
                              value={tx.scale}
                              onChange={(e) => patchTx({ scale: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-11 text-right font-mono tabular-nums">{tx.scale}%</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-20 text-[#9ca3af]">Depth</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={tx.depth}
                              onChange={(e) => patchTx({ depth: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-11 text-right font-mono tabular-nums">{tx.depth}%</span>
                          </label>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(tx.invert)}
                              onChange={(e) => patchTx({ invert: e.target.checked })}
                              className="accent-[#3b82f6]"
                            />
                            <span>Invert Texture</span>
                          </label>
                        </>
                      )}

                      {brushPopoverTab === 'dual' && (
                        <>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={db.enabled}
                              onChange={(e) => patchDb({ enabled: e.target.checked })}
                              className="accent-[#3b82f6]"
                            />
                            <span className="font-medium text-white">Enable Dual Brush</span>
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            <label className="flex items-center justify-between gap-1">
                              <span className="text-[#9ca3af]">Tip</span>
                              <select
                                value={db.shape}
                                onChange={(e) => patchDb({ shape: e.target.value as BrushShape })}
                                className="bg-[#16181c] border border-[#323640] rounded px-1.5 py-0.5"
                              >
                                <option value="scatter">Scatter</option>
                                <option value="texture">Textured</option>
                                <option value="round">Round</option>
                                <option value="square">Square</option>
                              </select>
                            </label>
                            <label className="flex items-center justify-between gap-1">
                              <span className="text-[#9ca3af]">Mode</span>
                              <select
                                value={db.mode}
                                onChange={(e) => patchDb({ mode: e.target.value as DualBrushSettings['mode'] })}
                                className="bg-[#16181c] border border-[#323640] rounded px-1.5 py-0.5"
                              >
                                <option value="multiply">Multiply</option>
                                <option value="darken">Darken</option>
                                <option value="overlay">Overlay</option>
                              </select>
                            </label>
                          </div>
                          <label className="flex items-center gap-2">
                            <span className="w-20 text-[#9ca3af]">Size</span>
                            <input
                              type="range"
                              min={2}
                              max={200}
                              value={db.size}
                              onChange={(e) => patchDb({ size: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-11 text-right font-mono tabular-nums">{db.size}px</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-20 text-[#9ca3af]">Spacing</span>
                            <input
                              type="range"
                              min={1}
                              max={200}
                              value={db.spacing}
                              onChange={(e) => patchDb({ spacing: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-11 text-right font-mono tabular-nums">{db.spacing}%</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-20 text-[#9ca3af]">Scatter</span>
                            <input
                              type="range"
                              min={0}
                              max={300}
                              value={db.scatter}
                              onChange={(e) => patchDb({ scatter: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-11 text-right font-mono tabular-nums">{db.scatter}%</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <span className="w-20 text-[#9ca3af]">Count</span>
                            <input
                              type="range"
                              min={1}
                              max={8}
                              value={db.count}
                              onChange={(e) => patchDb({ count: Number(e.target.value) })}
                              className="flex-1 accent-[#3b82f6]"
                            />
                            <span className="w-11 text-right font-mono tabular-nums">{db.count}</span>
                          </label>
                        </>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {isRetouchToneTool && (
              <label className="flex items-center gap-1.5 whitespace-nowrap pl-2 border-l border-[#323640]">
                <span className="text-[#9ca3af]">Strength</span>
                <input
                  type="range"
                  min={5}
                  max={100}
                  value={options.retouchStrength}
                  onChange={(e) => onChangeOptions({ retouchStrength: Number(e.target.value) })}
                  className="w-16 accent-[#3b82f6]"
                />
                <span className="font-mono text-[11px] w-8 tabular-nums">{options.retouchStrength}%</span>
              </label>
            )}
          </div>
        )}

        {isRetouchToneTool && (
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Size</span>
              <input
                type="range"
                min={0}
                max={1000}
                value={sizeToSlider(brush.size, 1)}
                onChange={(e) => onChangeBrush({ size: sliderToSize(Number(e.target.value), 1) })}
                className="w-24 accent-[#3b82f6]"
              />
              <BrushSizePxInput value={brush.size} min={1} onCommit={(size) => onChangeBrush({ size })} />
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Hardness</span>
              <input
                type="range"
                min={0}
                max={100}
                value={brush.hardness}
                onChange={(e) => onChangeBrush({ hardness: Number(e.target.value) })}
                className="w-16 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{brush.hardness}%</span>
            </label>
            {(activeTool === 'dodge' || activeTool === 'burn') && (
              <label className="flex items-center gap-1.5 whitespace-nowrap pl-2 border-l border-[#323640]">
                <span className="text-[#9ca3af]">Range</span>
                <select
                  value={options.toneRange}
                  onChange={(e) => onChangeOptions({ toneRange: e.target.value as ToolOptionsState['toneRange'] })}
                  className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
                >
                  <option value="shadows">Shadows</option>
                  <option value="midtones">Midtones</option>
                  <option value="highlights">Highlights</option>
                </select>
              </label>
            )}
            {activeTool === 'sponge' && (
              <label className="flex items-center gap-1.5 whitespace-nowrap pl-2 border-l border-[#323640]">
                <span className="text-[#9ca3af]">Mode</span>
                <select
                  value={options.spongeMode}
                  onChange={(e) => onChangeOptions({ spongeMode: e.target.value as ToolOptionsState['spongeMode'] })}
                  className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
                >
                  <option value="desaturate">Desaturate</option>
                  <option value="saturate">Saturate</option>
                </select>
              </label>
            )}
            <label className="flex items-center gap-1.5 whitespace-nowrap pl-2 border-l border-[#323640]">
              <span className="text-[#9ca3af]">
                {activeTool === 'dodge' || activeTool === 'burn' ? 'Exposure' : activeTool === 'sponge' ? 'Flow' : 'Strength'}
              </span>
              <input
                type="range"
                min={1}
                max={100}
                value={options.retouchStrength}
                onChange={(e) => onChangeOptions({ retouchStrength: Number(e.target.value) })}
                className="w-20 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{options.retouchStrength}%</span>
            </label>
            {activeTool === 'smudge-tool' && (
              <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer pl-2 border-l border-[#323640]">
                <input
                  type="checkbox"
                  checked={options.smudgeFingerPainting}
                  onChange={(e) => onChangeOptions({ smudgeFingerPainting: e.target.checked })}
                  className="accent-[#3b82f6]"
                />
                <span>Finger Painting</span>
              </label>
            )}
          </div>
        )}

        {isStandardEraser && (
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Size</span>
              <input
                type="range"
                min={0}
                max={1000}
                value={sizeToSlider(brush.size, 1)}
                onChange={(e) => onChangeBrush({ size: sliderToSize(Number(e.target.value), 1) })}
                className="w-24 accent-[#3b82f6]"
              />
              <BrushSizePxInput value={brush.size} min={1} onCommit={(size) => onChangeBrush({ size })} />
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Mode</span>
              <select
                value={options.eraserMode}
                onChange={(e) => onChangeOptions({ eraserMode: e.target.value as ToolOptionsState['eraserMode'] })}
                className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
              >
                <option value="brush">Brush</option>
                <option value="pencil">Pencil</option>
                <option value="block">Block</option>
              </select>
            </label>
            {options.eraserMode === 'brush' && (
              <label className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="text-[#9ca3af]">Hardness</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={brush.hardness}
                  onChange={(e) => onChangeBrush({ hardness: Number(e.target.value) })}
                  className="w-16 accent-[#3b82f6]"
                />
                <span className="font-mono text-[11px] w-8 tabular-nums">{brush.hardness}%</span>
              </label>
            )}
            {options.eraserMode !== 'block' && (
              <label className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="text-[#9ca3af]">Opacity</span>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={brush.opacity}
                  onChange={(e) => onChangeBrush({ opacity: Number(e.target.value) })}
                  className="w-16 accent-[#3b82f6]"
                />
                <span className="font-mono text-[11px] w-8 tabular-nums">{brush.opacity}%</span>
              </label>
            )}
            {options.eraserMode === 'brush' && (
              <label className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="text-[#9ca3af]">Flow</span>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={brush.flow}
                  onChange={(e) => onChangeBrush({ flow: Number(e.target.value) })}
                  className="w-14 accent-[#3b82f6]"
                />
                <span className="font-mono text-[11px] w-8 tabular-nums">{brush.flow}%</span>
              </label>
            )}
            <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer pl-2 border-l border-[#323640]">
              <input
                type="checkbox"
                checked={options.eraseToHistory}
                onChange={(e) => onChangeOptions({ eraseToHistory: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Erase to History</span>
            </label>
          </div>
        )}

        {isBgEraser && (
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Size</span>
              <input
                type="range"
                min={0}
                max={1000}
                value={sizeToSlider(brush.size, 2)}
                onChange={(e) => onChangeBrush({ size: sliderToSize(Number(e.target.value), 2) })}
                className="w-20 accent-[#3b82f6]"
              />
              <BrushSizePxInput value={brush.size} min={2} onCommit={(size) => onChangeBrush({ size })} />
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Hardness</span>
              <input
                type="range"
                min={0}
                max={100}
                value={brush.hardness}
                onChange={(e) => onChangeBrush({ hardness: Number(e.target.value) })}
                className="w-14 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{brush.hardness}%</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Sampling</span>
              <select
                value={options.bgEraserSampling}
                onChange={(e) =>
                  onChangeOptions({ bgEraserSampling: e.target.value as ToolOptionsState['bgEraserSampling'] })
                }
                className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
              >
                <option value="continuous">Continuous</option>
                <option value="once">Once</option>
                <option value="background">Background Swatch</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Limits</span>
              <select
                value={options.bgEraserLimits}
                onChange={(e) =>
                  onChangeOptions({ bgEraserLimits: e.target.value as ToolOptionsState['bgEraserLimits'] })
                }
                className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
              >
                <option value="contiguous">Contiguous</option>
                <option value="discontiguous">Discontiguous</option>
                <option value="find-edges">Find Edges</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Tolerance</span>
              <input
                type="range"
                min={1}
                max={120}
                value={options.tolerance}
                onChange={(e) => onChangeOptions({ tolerance: Number(e.target.value) })}
                className="w-16 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-7 tabular-nums">{options.tolerance}%</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
              <input
                type="checkbox"
                checked={options.protectForeground}
                onChange={(e) => onChangeOptions({ protectForeground: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Protect Foreground Color</span>
            </label>
          </div>
        )}

        {isMagicEraser && (
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Tolerance</span>
              <input
                type="range"
                min={1}
                max={120}
                value={options.tolerance}
                onChange={(e) => onChangeOptions({ tolerance: Number(e.target.value) })}
                className="w-20 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-7 tabular-nums">{options.tolerance}</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
              <input
                type="checkbox"
                checked={options.magicEraserAntiAlias}
                onChange={(e) => onChangeOptions({ magicEraserAntiAlias: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Anti-alias</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
              <input
                type="checkbox"
                checked={options.contiguous}
                onChange={(e) => onChangeOptions({ contiguous: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Contiguous</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
              <input
                type="checkbox"
                checked={options.magicEraserSampleAllLayers}
                onChange={(e) => onChangeOptions({ magicEraserSampleAllLayers: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Sample All Layers</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Opacity</span>
              <input
                type="range"
                min={1}
                max={100}
                value={options.magicEraserOpacity}
                onChange={(e) => onChangeOptions({ magicEraserOpacity: Number(e.target.value) })}
                className="w-16 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{options.magicEraserOpacity}%</span>
            </label>
          </div>
        )}

        {isSelectionLike && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 bg-[#181a1e] p-0.5 rounded border border-[#323640]">
              {(['replace', 'add', 'subtract'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangeOptions({ selectionMode: m })}
                  className={`px-2 py-0.5 rounded text-[11px] capitalize ${
                    options.selectionMode === m ? 'bg-[#2563eb] text-white' : 'text-[#9ca3af] hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            {(activeTool === 'magic-wand' || activeTool === 'quick-select') && (
              <>
                <label className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className="text-[#9ca3af]">Tolerance</span>
                  <input
                    type="range"
                    min={1}
                    max={120}
                    value={options.tolerance}
                    onChange={(e) => onChangeOptions({ tolerance: Number(e.target.value) })}
                    className="w-20 accent-[#3b82f6]"
                  />
                  <span className="font-mono text-[11px] tabular-nums">{options.tolerance}</span>
                </label>
                <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.contiguous}
                    onChange={(e) => onChangeOptions({ contiguous: e.target.checked })}
                    className="accent-[#3b82f6]"
                  />
                  <span>Contiguous</span>
                </label>
              </>
            )}
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Feather</span>
              <input
                type="number"
                min={0}
                max={1000}
                value={options.feather}
                onChange={(e) => onChangeOptions({ feather: Math.max(0, Math.min(1000, Number(e.target.value))) })}
                className="w-14 bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 font-mono text-[11px]"
              />
              <span className="text-[#9ca3af]">px</span>
            </label>
            {onOpenSelectAndMask && (
              <button
                type="button"
                onClick={onOpenSelectAndMask}
                className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323640] border border-[#323640] text-[11px] whitespace-nowrap"
              >
                Select &amp; Mask...
              </button>
            )}
          </div>
        )}

        {activeTool === 'move' && !freeTransformActive && (
          <div className="flex items-center gap-2.5 text-[11.5px] text-[#e5e5e5]">
            {/* Auto-Select checkbox + Layer/Group dropdown */}
            <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={options.autoSelectLayer}
                onChange={(e) => onChangeOptions({ autoSelectLayer: e.target.checked })}
                className="w-[13px] h-[13px] appearance-none rounded-[2px] border border-[#a8a8a8] bg-transparent checked:bg-[#d8d8d8] checked:border-[#d8d8d8] relative cursor-pointer"
                style={
                  options.autoSelectLayer
                    ? {
                        backgroundImage:
                          "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 12 12' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M2.5 6.2L5 8.7L9.5 3.5' fill='none' stroke='%23222222' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")",
                        backgroundSize: '10px 10px',
                        backgroundPosition: 'center',
                        backgroundRepeat: 'no-repeat',
                      }
                    : undefined
                }
              />
              <span>Auto-Select:</span>
            </label>
            <div className="relative flex items-center pr-2 border-r border-[#333333]">
              <select
                value={options.autoSelectTarget}
                onChange={(e) => onChangeOptions({ autoSelectTarget: e.target.value as 'layer' | 'group' })}
                aria-label="Auto-Select target"
                className="appearance-none bg-[#3e3e3e] hover:bg-[#383838] border border-[#686868] rounded-[3px] pl-2 pr-6 py-[2px] text-[11.5px] text-[#f0f0f0] outline-none cursor-pointer"
              >
                <option value="layer">Layer</option>
                <option value="group">Group</option>
              </select>
              <svg
                viewBox="0 0 10 10"
                className="w-[8px] h-[8px] text-[#d4d4d4] pointer-events-none absolute right-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2 3.5L5 6.5L8 3.5" />
              </svg>
            </div>

            {/* Show Transform Controls checkbox */}
            <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap pr-2.5 border-r border-[#333333]">
              <input
                type="checkbox"
                checked={options.showTransformControls}
                onChange={(e) => onChangeOptions({ showTransformControls: e.target.checked })}
                className="w-[13px] h-[13px] appearance-none rounded-[2px] border border-[#a8a8a8] bg-transparent checked:bg-[#d8d8d8] checked:border-[#d8d8d8] relative cursor-pointer"
                style={
                  options.showTransformControls
                    ? {
                        backgroundImage:
                          "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 12 12' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M2.5 6.2L5 8.7L9.5 3.5' fill='none' stroke='%23222222' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")",
                        backgroundSize: '10px 10px',
                        backgroundPosition: 'center',
                        backgroundRepeat: 'no-repeat',
                      }
                    : undefined
                }
              />
              <span>Show Transform Controls</span>
            </label>

            {/* Horizontal Align + Distribute Vertically icons */}
            {(() => {
              const alignDisabled = !activeLayer || Boolean(activeLayer.locked || activeLayer.lockedPosition);
              const alignRefLabel =
                alignReferenceMode === 'canvas'
                  ? 'Canvas'
                  : alignReferenceMode === 'selection'
                  ? doc?.selection?.bounds
                    ? 'Selection'
                    : selectedLayerCount >= 2
                    ? 'Selected Layers'
                    : 'Canvas'
                  : doc?.selection?.bounds
                  ? 'Selection'
                  : selectedLayerCount >= 2
                  ? 'Selected Layers'
                  : 'Canvas';
              const btnCls =
                'w-[24px] h-[24px] rounded-[2px] flex items-center justify-center text-[#cfcfcf] hover:bg-[#3a3a3a] hover:text-white active:bg-[#2563eb] active:text-white disabled:opacity-35 disabled:cursor-not-allowed transition-colors';
              return (
                <>
                  <div className="flex items-center gap-1 pr-2 border-r border-[#333333]">
                    <button
                      type="button"
                      disabled={alignDisabled}
                      data-align-mode="left"
                      onClick={() => onAlignLayer('left')}
                      title={`Align Left Edges (to ${alignRefLabel})`}
                      aria-label="Align Left Edges"
                      className={btnCls}
                    >
                      <svg viewBox="0 0 18 18" className="w-[15px] h-[15px]" fill="currentColor">
                        <rect x="2" y="2" width="1.5" height="14" />
                        <rect x="5" y="4" width="6" height="4" rx="0.4" opacity="0.82" />
                        <rect x="5" y="10" width="10" height="4" rx="0.4" opacity="0.82" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      disabled={alignDisabled}
                      data-align-mode="center-h"
                      onClick={() => onAlignLayer('center-h')}
                      title={`Align Horizontal Centers (to ${alignRefLabel})`}
                      aria-label="Align Horizontal Centers"
                      className={btnCls}
                    >
                      <svg viewBox="0 0 18 18" className="w-[15px] h-[15px]" fill="currentColor">
                        <rect x="8.25" y="2" width="1.5" height="14" />
                        <rect x="5" y="4" width="8" height="4" rx="0.4" opacity="0.82" />
                        <rect x="3" y="10" width="12" height="4" rx="0.4" opacity="0.82" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      disabled={alignDisabled}
                      data-align-mode="right"
                      onClick={() => onAlignLayer('right')}
                      title={`Align Right Edges (to ${alignRefLabel})`}
                      aria-label="Align Right Edges"
                      className={btnCls}
                    >
                      <svg viewBox="0 0 18 18" className="w-[15px] h-[15px]" fill="currentColor">
                        <rect x="14.5" y="2" width="1.5" height="14" />
                        <rect x="7" y="4" width="6" height="4" rx="0.4" opacity="0.82" />
                        <rect x="3" y="10" width="10" height="4" rx="0.4" opacity="0.82" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      disabled={alignDisabled}
                      data-align-mode="distribute-v"
                      onClick={() => onAlignLayer('distribute-v')}
                      title="Distribute Vertical Centers (3+ visible layers)"
                      aria-label="Distribute Vertically"
                      className={`${btnCls} ml-0.5`}
                    >
                      <svg viewBox="0 0 18 18" className="w-[15px] h-[15px]" fill="currentColor">
                        <rect x="2.5" y="3.5" width="13" height="1.5" />
                        <rect x="5" y="7" width="8" height="4" rx="0.4" opacity="0.82" />
                        <rect x="2.5" y="13" width="13" height="1.5" />
                      </svg>
                    </button>
                  </div>

                  {/* Vertical Align + Distribute Horizontally icons */}
                  <div className="flex items-center gap-1 pr-2 border-r border-[#333333]">
                    <button
                      type="button"
                      disabled={alignDisabled}
                      data-align-mode="top"
                      onClick={() => onAlignLayer('top')}
                      title={`Align Top Edges (to ${alignRefLabel})`}
                      aria-label="Align Top Edges"
                      className={btnCls}
                    >
                      <svg viewBox="0 0 18 18" className="w-[15px] h-[15px]" fill="currentColor">
                        <rect x="2" y="2" width="14" height="1.5" />
                        <rect x="4" y="5" width="4" height="10" rx="0.4" opacity="0.82" />
                        <rect x="10" y="5" width="4" height="6" rx="0.4" opacity="0.82" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      disabled={alignDisabled}
                      data-align-mode="center-v"
                      onClick={() => onAlignLayer('center-v')}
                      title={`Align Vertical Centers (to ${alignRefLabel})`}
                      aria-label="Align Vertical Centers"
                      className={btnCls}
                    >
                      <svg viewBox="0 0 18 18" className="w-[15px] h-[15px]" fill="currentColor">
                        <rect x="2" y="8.25" width="14" height="1.5" />
                        <rect x="4" y="3" width="4" height="12" rx="0.4" opacity="0.82" />
                        <rect x="10" y="5" width="4" height="8" rx="0.4" opacity="0.82" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      disabled={alignDisabled}
                      data-align-mode="bottom"
                      onClick={() => onAlignLayer('bottom')}
                      title={`Align Bottom Edges (to ${alignRefLabel})`}
                      aria-label="Align Bottom Edges"
                      className={btnCls}
                    >
                      <svg viewBox="0 0 18 18" className="w-[15px] h-[15px]" fill="currentColor">
                        <rect x="2" y="14.5" width="14" height="1.5" />
                        <rect x="4" y="3" width="4" height="10" rx="0.4" opacity="0.82" />
                        <rect x="10" y="7" width="4" height="6" rx="0.4" opacity="0.82" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      disabled={alignDisabled}
                      data-align-mode="distribute-h"
                      onClick={() => onAlignLayer('distribute-h')}
                      title="Distribute Horizontal Centers (3+ visible layers)"
                      aria-label="Distribute Horizontally"
                      className={`${btnCls} ml-0.5`}
                    >
                      <svg viewBox="0 0 18 18" className="w-[15px] h-[15px]" fill="currentColor">
                        <rect x="3.5" y="2.5" width="1.5" height="13" />
                        <rect x="7" y="5" width="4" height="8" rx="0.4" opacity="0.82" />
                        <rect x="13" y="2.5" width="1.5" height="13" />
                      </svg>
                    </button>
                  </div>

                  {/* More Align & Distribute ("•••") button */}
                  <div className="relative pr-2 border-r border-[#333333]">
                    <button
                      type="button"
                      onClick={() => setShowAlignMore((v) => !v)}
                      title="More Align & Distribute Options"
                      aria-label="More Align and Distribute Options"
                      className="w-[24px] h-[24px] rounded-[2px] flex items-center justify-center text-[#e5e5e5] hover:bg-[#3a3a3a]"
                    >
                      <svg viewBox="0 0 20 20" className="w-[15px] h-[15px]" fill="currentColor">
                        <circle cx="5" cy="10" r="1.6" />
                        <circle cx="10" cy="10" r="1.6" />
                        <circle cx="15" cy="10" r="1.6" />
                      </svg>
                    </button>
                    {showAlignMore && (
                      <div className="absolute left-0 top-7 z-50 bg-[#323232] border border-[#1f1f1f] rounded-[3px] shadow-xl py-1 min-w-[200px] text-[11px] text-[#e5e5e5]">
                        <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-[#9ca3af] border-b border-[#444]">
                          Align To ({alignRefLabel})
                        </div>
                        {[
                          { label: 'Auto (Selection / Canvas)', refMode: 'auto' as const },
                          { label: 'Align To: Selection', refMode: 'selection' as const },
                          { label: 'Align To: Canvas', refMode: 'canvas' as const },
                        ].map((opt) => (
                          <button
                            key={opt.refMode}
                            type="button"
                            onClick={() => {
                              onChangeAlignReferenceMode?.(opt.refMode);
                              setShowAlignMore(false);
                            }}
                            className="w-full px-3 py-1 text-left hover:bg-[#4a4a4a] flex items-center justify-between"
                          >
                            <span>{opt.label}</span>
                            {alignReferenceMode === opt.refMode && <Check className="w-3 h-3 text-[#60a5fa]" />}
                          </button>
                        ))}
                        <div className="my-1 border-t border-[#444]" />
                        {[
                          { label: 'Align Left Edges', mode: 'left' as const },
                          { label: 'Align Horizontal Centers', mode: 'center-h' as const },
                          { label: 'Align Right Edges', mode: 'right' as const },
                          { label: 'Align Top Edges', mode: 'top' as const },
                          { label: 'Align Vertical Centers', mode: 'center-v' as const },
                          { label: 'Align Bottom Edges', mode: 'bottom' as const },
                          { label: 'Distribute Horizontally', mode: 'distribute-h' as const },
                          { label: 'Distribute Vertically', mode: 'distribute-v' as const },
                        ].map((item) => (
                          <button
                            key={item.mode}
                            type="button"
                            disabled={alignDisabled}
                            onClick={() => {
                              onAlignLayer(item.mode);
                              setShowAlignMore(false);
                            }}
                            className="w-full px-3 py-1.5 text-left hover:bg-[#4a4a4a] disabled:opacity-40"
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}

            {/* Functional Layer Position X / Y (replaces static non-functional 3D spans) */}
            {activeLayer && (
              <div className="flex items-center gap-2 text-[11px]">
                <label className="flex items-center gap-1" title="Layer X Position (px)">
                  <span className="text-[#c0c0c0]">X:</span>
                  <input
                    type="number"
                    value={Math.round(activeLayer.transform.x)}
                    disabled={activeLayer.locked || activeLayer.lockedPosition}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        onUpdateActiveLayer((l) => ({ ...l, transform: { ...l.transform, x: Math.round(val) } }));
                      }
                    }}
                    className="w-14 bg-[#383838] border border-[#646464] rounded-[3px] px-1.5 py-[1px] font-mono text-[11px] tabular-nums text-white outline-none disabled:opacity-50"
                  />
                </label>
                <label className="flex items-center gap-1" title="Layer Y Position (px)">
                  <span className="text-[#c0c0c0]">Y:</span>
                  <input
                    type="number"
                    value={Math.round(activeLayer.transform.y)}
                    disabled={activeLayer.locked || activeLayer.lockedPosition}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        onUpdateActiveLayer((l) => ({ ...l, transform: { ...l.transform, y: Math.round(val) } }));
                      }
                    }}
                    className="w-14 bg-[#383838] border border-[#646464] rounded-[3px] px-1.5 py-[1px] font-mono text-[11px] tabular-nums text-white outline-none disabled:opacity-50"
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {activeTool === 'gradient' && (
          <div className="flex items-center gap-2.5">
            <select
              value={options.gradientPreset}
              onChange={(e) => onChangeOptions({ gradientPreset: e.target.value as ToolOptionsState['gradientPreset'] })}
              className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
            >
              <option value="fg-bg">Foreground to Background</option>
              <option value="fg-transparent">Foreground to Transparent</option>
              <option value="bw">Black, White</option>
              <option value="spectrum">RGB Spectrum</option>
            </select>
            <div className="flex items-center gap-1 bg-[#181a1e] p-0.5 rounded border border-[#323640]">
              {(['linear', 'radial', 'angle', 'reflected', 'diamond'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => onChangeOptions({ gradientKind: k })}
                  className={`px-2 py-0.5 rounded text-[11px] capitalize ${
                    options.gradientKind === k ? 'bg-[#2563eb] text-white' : 'text-[#9ca3af] hover:text-white'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 whitespace-nowrap pl-2 border-l border-[#323640]">
              <span className="text-[#9ca3af]">Opacity</span>
              <input
                type="range"
                min={1}
                max={100}
                value={options.gradientOpacity}
                onChange={(e) => onChangeOptions({ gradientOpacity: Number(e.target.value) })}
                className="w-16 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{options.gradientOpacity}%</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer pl-2 border-l border-[#323640]">
              <input
                type="checkbox"
                checked={options.gradientReverse}
                onChange={(e) => onChangeOptions({ gradientReverse: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Reverse</span>
            </label>
          </div>
        )}

        {activeTool === 'paint-bucket' && (
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[#9ca3af]">Opacity</span>
              <input
                type="range"
                min={1}
                max={100}
                value={options.paintBucketOpacity}
                onChange={(e) => onChangeOptions({ paintBucketOpacity: Number(e.target.value) })}
                className="w-16 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] w-8 tabular-nums">{options.paintBucketOpacity}%</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap pl-2 border-l border-[#323640]">
              <span className="text-[#9ca3af]">Tolerance</span>
              <input
                type="range"
                min={1}
                max={255}
                value={options.tolerance}
                onChange={(e) => onChangeOptions({ tolerance: Number(e.target.value) })}
                className="w-20 accent-[#3b82f6]"
              />
              <span className="font-mono text-[11px] tabular-nums w-6">{options.tolerance}</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
              <input
                type="checkbox"
                checked={options.paintBucketAntiAlias}
                onChange={(e) => onChangeOptions({ paintBucketAntiAlias: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Anti-alias</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
              <input
                type="checkbox"
                checked={options.contiguous}
                onChange={(e) => onChangeOptions({ contiguous: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>Contiguous</span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
              <input
                type="checkbox"
                checked={options.paintBucketAllLayers}
                onChange={(e) => onChangeOptions({ paintBucketAllLayers: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>All Layers</span>
            </label>
          </div>
        )}

        {isPenOrPathTool && onPathCommand && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onPathCommand('make-selection')}
              disabled={!doc?.paths.some((p) => p.id === doc.activePathId && p.points.length >= 2)}
              className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323640] disabled:opacity-40 border border-[#323640] text-[11px] whitespace-nowrap"
            >
              Make Selection
            </button>
            <button
              type="button"
              onClick={() => onPathCommand('fill-path')}
              disabled={!doc?.paths.some((p) => p.id === doc.activePathId && p.points.length >= 2)}
              className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323640] disabled:opacity-40 border border-[#323640] text-[11px] whitespace-nowrap"
            >
              Fill Path
            </button>
            <button
              type="button"
              onClick={() => onPathCommand('stroke-path')}
              disabled={!doc?.paths.some((p) => p.id === doc.activePathId && p.points.length >= 2)}
              className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323640] disabled:opacity-40 border border-[#323640] text-[11px] whitespace-nowrap"
            >
              Stroke Path
            </button>
            <button
              type="button"
              onClick={() => onPathCommand('close-path')}
              disabled={!doc?.paths.some((p) => p.id === doc.activePathId && p.points.length >= 3)}
              className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323640] disabled:opacity-40 border border-[#323640] text-[11px] whitespace-nowrap"
            >
              Close Path
            </button>
            <button
              type="button"
              onClick={() => onPathCommand('new-path')}
              className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323640] border border-[#323640] text-[11px] whitespace-nowrap"
            >
              New Path
            </button>
          </div>
        )}

        {isViewTool && onResetView && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onResetView('100')}
              className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323640] border border-[#323640] text-[11px] whitespace-nowrap"
            >
              100%
            </button>
            <button
              type="button"
              onClick={() => onResetView('fit')}
              className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323640] border border-[#323640] text-[11px] whitespace-nowrap"
            >
              Fit Screen
            </button>
            <button
              type="button"
              onClick={() => onResetView('reset-rotation')}
              className="px-2 py-0.5 rounded bg-[#272a33] hover:bg-[#323640] border border-[#323640] text-[11px] whitespace-nowrap"
            >
              Reset View
            </button>
          </div>
        )}

        {isShapeLike && (() => {
          const isCustomShape = activeTool === 'shape-custom';
          const selectedPreset = getCustomShapeById(options.customShapeId);
          const visibleLibraryShapes = filterCustomShapesByCategory(shapeCategory);
          return (
            <div className="flex items-center gap-2.5">
              {isCustomShape && (
                <>
                  {/* Photoshop Inline Custom Shape Gallery Strip */}
                  <div
                    data-custom-shape-strip="true"
                    className="flex items-center gap-0.5 px-1 py-0.5 rounded bg-[#181a1e] border border-[#323640]"
                  >
                    {FEATURED_CUSTOM_SHAPES.map((preset) => {
                      const active = selectedPreset.id === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-custom-shape-id={preset.id}
                          title={`${preset.name} — Click to select`}
                          onClick={() => onChangeOptions({ customShapeId: preset.id })}
                          className={`w-6 h-6 rounded flex items-center justify-center transition-colors shrink-0 ${
                            active
                              ? 'bg-[#2563eb] text-white ring-1 ring-[#60a5fa]'
                              : 'text-[#d1d5db] hover:bg-[#2a2e38] hover:text-white'
                          }`}
                        >
                          <svg viewBox="0 0 100 100" className="w-4 h-4 block pointer-events-none">
                            <path
                              d={preset.svgPath}
                              fill="currentColor"
                              fillRule={preset.fillRule ?? 'evenodd'}
                            />
                          </svg>
                        </button>
                      );
                    })}
                  </div>

                  {/* Full Categorized Shape Picker Dropdown (like Photoshop "Shape: [icon ▼]") */}
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[#9ca3af] text-[11px]">Shape:</span>
                    <button
                      ref={shapeTriggerRef}
                      type="button"
                      data-custom-shape-picker-trigger="true"
                      title={`All Custom Shapes (${selectedPreset.name})`}
                      onClick={() => {
                        if (shapeMenuOpen) {
                          setShapeMenuOpen(false);
                          return;
                        }
                        const rect = shapeTriggerRef.current?.getBoundingClientRect();
                        if (rect) {
                          setShapeMenuPos({
                            top: rect.bottom + 4,
                            left: Math.max(8, Math.min(window.innerWidth - 360, rect.left)),
                          });
                        }
                        setShapeMenuOpen(true);
                      }}
                      className={`h-6 px-1.5 rounded border flex items-center gap-1.5 text-[11px] transition-colors ${
                        shapeMenuOpen
                          ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                          : 'bg-[#181a1e] hover:bg-[#242830] border-[#323640] text-[#e5e7eb]'
                      }`}
                    >
                      <svg viewBox="0 0 100 100" className="w-4 h-4 shrink-0 pointer-events-none">
                        <path
                          d={selectedPreset.svgPath}
                          fill="currentColor"
                          fillRule={selectedPreset.fillRule ?? 'evenodd'}
                        />
                      </svg>
                      <span className="max-w-[72px] truncate hidden xl:inline">{selectedPreset.name}</span>
                      <span className="text-[8px] opacity-80">▼</span>
                    </button>
                  </div>

                  {shapeMenuOpen &&
                    createPortal(
                      <div
                        ref={shapePopoverRef}
                        data-custom-shape-popover="true"
                        style={{ top: shapeMenuPos.top, left: shapeMenuPos.left }}
                        className="fixed z-[1100] w-[348px] max-w-[calc(100vw-16px)] bg-[#23262d] border border-[#454a57] rounded-md shadow-2xl p-2.5 text-[#e5e7eb] select-none"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-[11px] font-semibold tracking-wide text-[#f1f5f9]">
                            Custom Shapes
                          </span>
                          <span className="text-[10px] text-[#9ca3af]">{selectedPreset.name}</span>
                        </div>
                        <div className="flex flex-wrap gap-1 mb-2 pb-2 border-b border-[#343843]">
                          {CUSTOM_SHAPE_CATEGORIES.map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setShapeCategory(cat)}
                              className={`px-2 py-0.5 rounded text-[10px] transition-colors ${
                                shapeCategory === cat
                                  ? 'bg-[#2563eb] text-white font-medium'
                                  : 'bg-[#1a1c22] text-[#cbd5e1] hover:bg-[#2f333e]'
                              }`}
                            >
                              {cat}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-6 gap-1.5 max-h-[260px] overflow-y-auto pr-0.5">
                          {visibleLibraryShapes.map((preset) => {
                            const active = selectedPreset.id === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                data-custom-shape-option={preset.id}
                                title={preset.name}
                                onClick={() => {
                                  onChangeOptions({ customShapeId: preset.id });
                                  setShapeMenuOpen(false);
                                }}
                                className={`h-11 rounded border flex flex-col items-center justify-center gap-0.5 transition-colors ${
                                  active
                                    ? 'bg-[#2563eb] border-[#60a5fa] text-white'
                                    : 'bg-[#181a1f] border-[#323640] text-[#d1d5db] hover:bg-[#2c303a] hover:border-[#4c5363] hover:text-white'
                                }`}
                              >
                                <svg viewBox="0 0 100 100" className="w-6 h-6 pointer-events-none">
                                  <path
                                    d={preset.svgPath}
                                    fill="currentColor"
                                    fillRule={preset.fillRule ?? 'evenodd'}
                                  />
                                </svg>
                              </button>
                            );
                          })}
                        </div>
                      </div>,
                      document.body
                    )}
                </>
              )}

              <label className="flex items-center gap-1.5 shrink-0">
                <span className="text-[#9ca3af]">Fill</span>
                <input
                  type="color"
                  value={options.shapeFillColor}
                  onChange={(e) => onChangeOptions({ shapeFillColor: e.target.value })}
                  className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
              <label className="flex items-center gap-1.5 shrink-0">
                <span className="text-[#9ca3af]">Stroke</span>
                <input
                  type="color"
                  value={options.shapeStrokeColor}
                  onChange={(e) => onChangeOptions({ shapeStrokeColor: e.target.value })}
                  className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                />
                <input
                  type="number"
                  min={0}
                  max={1000}
                  data-scrub="true"
                  data-scrub-min={0}
                  data-scrub-max={1000}
                  data-scrub-step={1}
                  value={options.shapeStrokeWidth}
                  onChange={(e) => onChangeOptions({ shapeStrokeWidth: Math.max(0, Math.min(1000, Number(e.target.value))) })}
                  className="w-12 bg-[#181a1e] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px]"
                />
              </label>
              {activeTool === 'shape-rounded' && (
                <label className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[#9ca3af]">Radius</span>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    data-scrub="true"
                    data-scrub-min={0}
                    data-scrub-max={1000}
                    data-scrub-step={1}
                    value={options.shapeCornerRadius}
                    onChange={(e) => onChangeOptions({ shapeCornerRadius: Math.max(0, Math.min(1000, Number(e.target.value))) })}
                    className="w-12 bg-[#181a1e] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px]"
                  />
                </label>
              )}
              {activeTool === 'shape-polygon' && (
                <label className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[#9ca3af]">Sides</span>
                  <input
                    type="number"
                    min={3}
                    max={24}
                    data-scrub="true"
                    data-scrub-min={3}
                    data-scrub-max={24}
                    data-scrub-step={1}
                    value={options.shapeSides}
                    onChange={(e) => onChangeOptions({ shapeSides: Math.max(3, Number(e.target.value)) })}
                    className="w-12 bg-[#181a1e] border border-[#323640] rounded px-1 py-0.5 font-mono text-[11px]"
                  />
                </label>
              )}
            </div>
          );
        })()}

        {isTextLike && (() => {
          const curText = activeLayer?.type === 'text' && activeLayer.text ? activeLayer.text : defaultTextStyle;
          const fontStyleKey = `${curText.fontWeight >= 700 ? 'bold' : curText.fontWeight >= 600 ? 'semibold' : curText.fontWeight >= 500 ? 'medium' : 'regular'}${curText.italic ? '-italic' : ''}`;
          const hasWarp = Boolean((curText.warp && curText.warp !== 'none') || Math.abs(curText.warpH ?? 0) > 0 || Math.abs(curText.warpV ?? 0) > 0);
          return (
            <div className="flex items-center gap-2">
              <button
                type="button"
                title={`Orientation: ${curText.orientation === 'vertical' ? 'Vertical' : 'Horizontal'} (Click to toggle)`}
                onClick={() =>
                  onChangeTextStyle(
                    { orientation: curText.orientation === 'vertical' ? 'horizontal' : 'vertical' },
                    'Toggle Text Orientation'
                  )
                }
                className={`p-1 rounded border transition-colors ${
                  curText.orientation === 'vertical'
                    ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                    : 'bg-[#181a1e] border-[#323640] text-[#cbd5e1] hover:text-white'
                }`}
              >
                <ArrowDownUp className="w-3.5 h-3.5" />
              </button>

              {/* Searchable Photoshop-style English & Bengali Font Picker */}
              <div className="relative">
                <button
                  ref={fontTriggerRef}
                  type="button"
                  title="Font Family — My Downloaded Fonts, English & Bengali Fonts, Live Hover Preview & Download Sites"
                  onClick={() => {
                    if (fontMenuOpen) {
                      closeFontMenu(true);
                      return;
                    }
                    const rect = fontTriggerRef.current?.getBoundingClientRect();
                    if (rect) {
                      setFontMenuPos({
                        top: rect.bottom + 4,
                        left: Math.max(8, Math.min(window.innerWidth - 368, rect.left)),
                      });
                    }
                    previewRevertFontRef.current = curText.fontFamily;
                    setFontMenuOpen(true);
                  }}
                  style={{ fontFamily: `"${curText.fontFamily}", "Hind Siliguri", "Noto Sans Bengali", "Plus Jakarta Sans", sans-serif` }}
                  className="bg-[#181a1e] hover:bg-[#23262e] border border-[#323640] rounded px-2 py-0.5 text-[11.5px] min-w-[148px] max-w-[168px] flex items-center justify-between gap-2 text-left text-white"
                >
                  <span className="truncate">{curText.fontFamily}</span>
                  <span className="text-[9px] text-[#9ca3af] shrink-0">▼</span>
                </button>
                <input
                  ref={fontFileInputRef}
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2"
                  multiple
                  className="hidden"
                  onChange={async (e) => {
                    const files = e.target.files;
                    if (!files || files.length === 0) return;
                    const copy = Array.from(files);
                    e.target.value = '';
                    await handleImportFontFiles(copy);
                  }}
                />
                {fontMenuOpen && (() => {
                  const userSavedCount = customFonts.length + localFonts.length;
                  const seen = new Set<string>();
                  const allEntries: FontEntry[] = [];
                  for (const entry of [...customFonts, ...localFonts, ...FONT_CATALOG]) {
                    const key = entry.family.toLowerCase();
                    if (seen.has(key)) continue;
                    seen.add(key);
                    allEntries.push(entry);
                  }
                  const activePreviewText =
                    activeLayer?.type === 'text' && activeLayer.text?.text
                      ? activeLayer.text.text.replace(/\s+/g, ' ').trim().slice(0, 32)
                      : '';
                  const q = fontQuery.trim().toLowerCase();
                  const filtered = allEntries.filter((f) => {
                    if (fontTab === 'downloaded' && f.source !== 'custom' && f.source !== 'local') return false;
                    if (fontTab === 'bengali' && f.category !== 'bengali') return false;
                    if (fontTab === 'hindi' && f.category !== 'hindi') return false;
                    if (fontTab === 'unicode' && !['unicode', 'bengali', 'hindi'].includes(f.category)) return false;
                    if (fontTab === 'english' && ['bengali', 'hindi'].includes(f.category)) return false;
                    if (fontTab === 'stylish' && !['english-script', 'english-display', 'bengali', 'hindi'].includes(f.category)) return false;
                    if (q && !f.family.toLowerCase().includes(q) && !f.sample.toLowerCase().includes(q) && !f.category.toLowerCase().includes(q)) return false;
                    return true;
                  });
                  return (
                    <div
                      ref={fontPopoverRef}
                      style={{ top: fontMenuPos.top, left: fontMenuPos.left }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (!isDraggingFont) setIsDraggingFont(true);
                      }}
                      onDragLeave={(e) => {
                        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                        setIsDraggingFont(false);
                      }}
                      onDrop={async (e) => {
                        e.preventDefault();
                        setIsDraggingFont(false);
                        if (e.dataTransfer.files?.length) {
                          await handleImportFontFiles(e.dataTransfer.files);
                        }
                      }}
                      className="fixed z-[90] w-[360px] bg-[#2a2c32] border border-[#444854] rounded-md shadow-2xl overflow-hidden flex flex-col max-h-[450px]"
                    >
                      {isDraggingFont && (
                        <div className="absolute inset-0 z-20 bg-[#1d4ed8]/85 border-2 border-dashed border-white rounded-md flex flex-col items-center justify-center text-white pointer-events-none">
                          <div className="text-[13px] font-semibold">Drop Font Files Here</div>
                          <div className="text-[10.5px] opacity-90 mt-0.5">.ttf, .otf, .woff, .woff2 (saved permanently)</div>
                        </div>
                      )}

                      <div className="p-2 border-b border-[#3a3d47] space-y-1.5 bg-[#23252b]">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={fontQuery}
                            onChange={(e) => setFontQuery(e.target.value)}
                            placeholder="Search English / বাংলা / हिन्दी font..."
                            className="flex-1 min-w-0 bg-[#16181d] border border-[#3a3e49] rounded px-2 py-1 text-[11px] text-white outline-none focus:border-[#3b82f6]"
                          />
                          <button
                            type="button"
                            onClick={handleScanLocalFonts}
                            disabled={isScanningLocal}
                            title="Detect & refresh installed Windows/system fonts"
                            className="px-2 py-1 rounded bg-[#363942] hover:bg-[#464a56] border border-[#4b505d] text-[#e5e7eb] text-[10.5px] whitespace-nowrap disabled:opacity-60"
                          >
                            {isScanningLocal ? 'Scanning...' : 'Refresh PC'}
                          </button>
                          <button
                            type="button"
                            onClick={() => fontFileInputRef.current?.click()}
                            title="Import .ttf, .otf, .woff, .woff2 or Variable fonts"
                            className="px-2 py-1 rounded bg-[#3b82f6] hover:bg-[#2563eb] text-white text-[10.5px] font-medium whitespace-nowrap"
                          >
                            + Import
                          </button>
                        </div>

                        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                          {([
                            { id: 'all', label: `All (${allEntries.length})` },
                            { id: 'downloaded', label: `My Fonts (${userSavedCount})` },
                            { id: 'bengali', label: 'বাংলা' },
                            { id: 'hindi', label: 'हिन्दी' },
                            { id: 'unicode', label: 'Unicode' },
                            { id: 'english', label: 'English' },
                            { id: 'stylish', label: 'Stylish' },
                            { id: 'sites', label: 'Sites' },
                          ] as const).map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setFontTab(t.id)}
                              className={`px-2 py-0.5 rounded text-[10.5px] transition-colors whitespace-nowrap shrink-0 ${
                                fontTab === t.id
                                  ? 'bg-[#4f4f4f] text-white font-semibold'
                                  : 'text-[#a8adb8] hover:text-white hover:bg-[#33363f]'
                              }`}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>

                        {fontNotice && (
                          <div className="px-2 py-1 rounded bg-[#1d283a] border border-[#2f4566] text-[10px] text-[#93c5fd] leading-snug">
                            {fontNotice}
                          </div>
                        )}
                      </div>

                      {fontTab === 'sites' ? (
                        <div className="overflow-y-auto p-1.5 space-y-1 flex-1">
                          <div className="px-2 py-1 text-[10px] text-[#9ca3af]">
                            Download any English or Bengali .ttf/.otf font, then click <strong className="text-white">+ Add Font</strong> or drag the file here to save it permanently in <strong className="text-white">My Fonts</strong>.
                          </div>
                          {FONT_DOWNLOAD_SITES.map((site) => (
                            <div
                              key={site.url}
                              className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-[#1f2127] hover:bg-[#323640] border border-[#343741]"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[11px] font-medium text-white truncate">{site.name}</span>
                                  <span className="text-[9px] px-1 rounded bg-[#2d323e] text-[#cbd5e1] shrink-0">
                                    {site.language}
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#9ca3af] truncate">{site.note}</div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => copyToClipboard(site.url)}
                                  className="px-1.5 py-0.5 rounded bg-[#2f333d] hover:bg-[#3d424f] text-[10px] text-[#e5e7eb]"
                                >
                                  {copiedText === site.url ? 'Copied' : 'Copy'}
                                </button>
                                <a
                                  href={site.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-1.5 py-0.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-[10px] text-white"
                                >
                                  Open
                                </a>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div
                          className="overflow-y-auto p-1 flex-1 space-y-0.5"
                          onMouseLeave={() => revertHoverPreview()}
                        >
                          {fontTab === 'downloaded' && filtered.length === 0 && (
                            <div className="p-4 text-center space-y-2 border border-dashed border-[#444854] rounded m-1.5 bg-[#22242a]">
                              <div className="text-[11.5px] font-medium text-white">No downloaded fonts saved yet</div>
                              <div className="text-[10px] text-[#9ca3af] leading-relaxed">
                                Drag &amp; drop Bengali or English <span className="text-[#e5e7eb]">.ttf / .otf / .woff2</span> files here, click <span className="text-[#e5e7eb]">+ Add Font</span>, or click <span className="text-[#e5e7eb]">Scan PC</span>. Saved fonts stay permanently after refresh.
                              </div>
                              <div className="flex items-center justify-center gap-1.5 pt-1">
                                <button
                                  type="button"
                                  onClick={() => fontFileInputRef.current?.click()}
                                  className="px-2.5 py-1 rounded bg-[#3b82f6] hover:bg-[#2563eb] text-white text-[10.5px] font-medium"
                                >
                                  + Add Font Files
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setFontTab('sites')}
                                  className="px-2.5 py-1 rounded bg-[#33363f] hover:bg-[#3f434e] text-[#e5e7eb] text-[10.5px]"
                                >
                                  Download Sites
                                </button>
                              </div>
                            </div>
                          )}

                          {fontTab !== 'downloaded' && filtered.length === 0 && (
                            <div className="p-4 text-center text-[11px] text-[#9ca3af]">
                              No matching fonts. Try{' '}
                              <button type="button" onClick={() => setFontTab('sites')} className="text-[#60a5fa] underline">
                                Download Sites
                              </button>{' '}
                              or click <strong className="text-white">+ Add Font</strong>.
                            </div>
                          )}

                          {filtered.map((f) => {
                            const selected =
                              (previewRevertFontRef.current ?? curText.fontFamily) === f.family &&
                              curText.fontFamily === f.family;
                            const isHovering = curText.fontFamily === f.family;
                            const previewSample = activePreviewText || f.sample;
                            return (
                              <div
                                key={`${f.source || 'builtin'}-${f.family}`}
                                onMouseEnter={() => {
                                  ensureFontLoaded(f.family);
                                  onChangeTextStyle({ fontFamily: f.family });
                                }}
                                className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded cursor-pointer group ${
                                  selected
                                    ? 'bg-[#3b82f6] text-white'
                                    : isHovering
                                      ? 'bg-[#3e424e] text-white'
                                      : 'hover:bg-[#393c46] text-[#e5e7eb]'
                                }`}
                                onClick={() => {
                                  ensureFontLoaded(f.family);
                                  previewRevertFontRef.current = f.family;
                                  onChangeTextStyle({ fontFamily: f.family }, 'Font Family');
                                  closeFontMenu(false);
                                }}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] font-medium truncate">{f.family}</span>
                                     {f.category === 'bengali' && (
                                       <span className={`text-[9px] px-1 rounded shrink-0 ${selected ? 'bg-white/20 text-white' : 'bg-[#38bdf8]/15 text-[#7dd3fc]'}`}>
                                         বাংলা
                                       </span>
                                     )}
                                     {f.category === 'hindi' && (
                                       <span className={`text-[9px] px-1 rounded shrink-0 ${selected ? 'bg-white/20 text-white' : 'bg-[#fb923c]/15 text-[#fdba74]'}`}>
                                         हिन्दी
                                       </span>
                                     )}
                                     {f.category === 'unicode' && (
                                       <span className={`text-[9px] px-1 rounded shrink-0 ${selected ? 'bg-white/20 text-white' : 'bg-[#a855f7]/15 text-[#d8b4fe]'}`}>
                                         UNI
                                       </span>
                                     )}
                                     {f.isVariable && (
                                       <span className={`text-[9px] px-1 rounded shrink-0 ${selected ? 'bg-white/20 text-white' : 'bg-[#06b6d4]/15 text-[#67e8f9]'}`} title={f.axes?.length ? `Variable axes: ${f.axes.join(', ')}` : 'Variable Font'}>
                                         VAR
                                       </span>
                                     )}
                                     {f.source === 'custom' && (
                                       <span className={`text-[9px] px-1 rounded shrink-0 ${selected ? 'bg-white/20 text-white' : 'bg-[#10b981]/15 text-[#6ee7b7]'}`}>
                                         Saved
                                       </span>
                                     )}
                                     {f.source === 'local' && (
                                       <span className={`text-[9px] px-1 rounded shrink-0 ${selected ? 'bg-white/20 text-white' : 'bg-[#f59e0b]/15 text-[#fcd34d]'}`}>
                                         PC
                                       </span>
                                     )}
                                   </div>
                                   <div
                                     className="text-[13px] leading-tight truncate opacity-95 mt-0.5"
                                     style={{ fontFamily: `"${f.family}", "Hind Siliguri", "Noto Sans Bengali", "Noto Sans Devanagari", "Nirmala UI", "Plus Jakarta Sans", sans-serif` }}
                                   >
                                    {previewSample}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    title="Copy font name"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      copyToClipboard(f.family);
                                    }}
                                    className={`px-1.5 py-0.5 rounded text-[9.5px] opacity-0 group-hover:opacity-100 transition-opacity ${
                                      selected ? 'bg-white/20 text-white' : 'bg-[#1e2026] text-[#d1d5db] hover:text-white'
                                    }`}
                                  >
                                    {copiedText === f.family ? 'Copied' : 'Copy'}
                                  </button>
                                  {f.source === 'custom' && (
                                    <button
                                      type="button"
                                      title={`Delete "${f.family}" from My Fonts`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteCustomFont(f.family);
                                      }}
                                      className={`w-5 h-5 flex items-center justify-center rounded text-[11px] transition-opacity ${
                                        fontTab === 'downloaded' ? 'opacity-80 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
                                      } ${
                                        selected ? 'hover:bg-white/25 text-white' : 'bg-[#1e2026] text-[#f87171] hover:bg-[#7f1d1d]/60 hover:text-white'
                                      }`}
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <select
                value={fontStyleKey}
                title="Font Style"
                onChange={(e) => {
                  const v = e.target.value;
                  const italic = v.endsWith('-italic');
                  const base = v.replace('-italic', '');
                  const fontWeight = base === 'bold' ? 700 : base === 'semibold' ? 600 : base === 'medium' ? 500 : 400;
                  onChangeTextStyle({ fontWeight, italic }, 'Font Style');
                }}
                className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
              >
                <option value="regular">Regular</option>
                <option value="medium">Medium</option>
                <option value="semibold">SemiBold</option>
                <option value="bold">Bold</option>
                <option value="regular-italic">Italic</option>
                <option value="bold-italic">Bold Italic</option>
              </select>

              <div className="flex items-center gap-1">
                <span
                  data-scrub-for="tool-font-size-input"
                  title="Drag up/down to resize text"
                  className="text-[#9ca3af] text-[11px] select-none"
                >
                  T
                </span>
                <FontSizeInput
                  id="tool-font-size-input"
                  value={curText.fontSize}
                  onCommit={(size) => onChangeTextStyle({ fontSize: size })}
                />
                <select
                  aria-label="Font Size Presets"
                  value=""
                  onChange={(e) => {
                    if (e.target.value) onChangeTextStyle({ fontSize: Number(e.target.value) }, 'Font Size');
                  }}
                  className="w-4 bg-[#181a1e] border border-[#323640] rounded py-0.5 text-[10px] text-[#9ca3af]"
                >
                  <option value="" disabled />
                  {[12, 18, 24, 36, 48, 64, 72, 96, 120, 144, 200, 400, 800, 1000].map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} px
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-0.5 bg-[#181a1e] p-0.5 rounded border border-[#323640]">
                {(['left', 'center', 'right'] as const).map((al) => (
                  <button
                    key={al}
                    type="button"
                    title={`Align ${al}`}
                    onClick={() => onChangeTextStyle({ align: al }, 'Text Alignment')}
                    className={`p-1 rounded ${curText.align === al ? 'bg-[#2563eb] text-white' : 'text-[#9ca3af] hover:text-white'}`}
                  >
                    {al === 'left' ? <AlignLeft className="w-3 h-3" /> : al === 'center' ? <AlignCenter className="w-3 h-3" /> : <AlignRight className="w-3 h-3" />}
                  </button>
                ))}
              </div>

              <select
                value={curText.antiAlias ?? 'crisp'}
                title="Text Anti-Aliasing Method"
                onChange={(e) =>
                  onChangeTextStyle({ antiAlias: e.target.value as NonNullable<TextData['antiAlias']> }, 'Text Anti-Aliasing')
                }
                className="bg-[#181a1e] border border-[#323640] rounded px-1.5 py-0.5 text-[11px]"
              >
                <option value="none">aa: None</option>
                <option value="sharp">aa: Sharp</option>
                <option value="crisp">aa: Crisp</option>
                <option value="strong">aa: Strong</option>
                <option value="smooth">aa: Smooth</option>
              </select>

              <input
                type="color"
                title="Text Color"
                value={curText.color}
                onChange={(e) => onChangeTextStyle({ color: e.target.value })}
                className="w-6 h-5 bg-transparent border border-[#323640] rounded cursor-pointer"
              />

              <button
                type="button"
                onClick={onOpenWarpText}
                title="Create Warped Text (Photoshop Warp Text Dialog)"
                className={`px-2 py-0.5 rounded border text-[11px] flex items-center gap-1 whitespace-nowrap transition-colors ${
                  hasWarp
                    ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                    : 'bg-[#181a1e] border-[#323640] text-[#cbd5e1] hover:text-white hover:bg-[#2a2d36]'
                }`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M5 10 Q12 4 19 10" />
                  <path d="M12 7 V18" />
                </svg>
                <span>{hasWarp ? `Warp: ${TEXT_WARP_STYLES.find((s) => s.id === (curText.warp ?? 'none'))?.label ?? 'Custom'}` : 'Warp Text...'}</span>
              </button>

              <button
                type="button"
                onClick={onOpenCharacterPanel}
                title="Toggle Character & Paragraph Panel"
                className="p-1 rounded bg-[#181a1e] border border-[#323640] text-[#cbd5e1] hover:text-white"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>

              {isEditingText && (
                <div className="flex items-center gap-1 pl-2 border-l border-[#323640]">
                  <button
                    type="button"
                    onClick={onCancelTextEdit}
                    title="Cancel Current Type Edits (Esc)"
                    className="p-1 rounded bg-[#272a33] hover:bg-red-600/80 text-[#d1d5db] hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={onCommitTextEdit}
                    title="Commit Any Current Type Edits (Ctrl+Enter)"
                    className="p-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Persistent quick Free Transform button so any image, design, or text can be transformed in 1 click or Ctrl+T / Alt+T */}
      {activeLayer && !freeTransformActive && onToggleFreeTransform && (
        <button
          type="button"
          onClick={onToggleFreeTransform}
          title="Free Transform Active Layer (Ctrl+T or Alt+T)"
          className={`ml-auto shrink-0 px-2 py-0.5 rounded-[3px] text-[11px] font-medium flex items-center gap-1 whitespace-nowrap border transition-colors ${
            isMoveBar
              ? 'bg-[#3b3b3b] hover:bg-[#313131] border-[#666666] text-[#f3f3f3]'
              : 'bg-[#252830] hover:bg-[#2563eb] border-[#383d4a] hover:border-[#3b82f6] text-[#e5e7eb] hover:text-white'
          }`}
        >
          <svg viewBox="0 0 16 16" className="w-3 h-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="3" y="3" width="10" height="10" strokeDasharray="2 1.5" />
            <rect x="1.5" y="1.5" width="2.6" height="2.6" fill="currentColor" stroke="none" />
            <rect x="11.9" y="1.5" width="2.6" height="2.6" fill="currentColor" stroke="none" />
            <rect x="1.5" y="11.9" width="2.6" height="2.6" fill="currentColor" stroke="none" />
            <rect x="11.9" y="11.9" width="2.6" height="2.6" fill="currentColor" stroke="none" />
          </svg>
          <span className="hidden lg:inline">Transform</span>
          <span className="hidden xl:inline font-mono text-[9.5px] opacity-75">Ctrl+T</span>
        </button>
      )}
    </div>
  );
};

export const ToolOptionsBar = React.memo(ToolOptionsBarInner);
