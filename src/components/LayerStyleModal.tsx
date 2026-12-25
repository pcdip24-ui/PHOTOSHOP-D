import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  BlendMode,
  Layer,
  LayerStyleSectionId,
  LayerStyles,
  PatternPresetId,
  SavedLayerStylePreset,
} from '../engine/types';
import {
  createDefaultLayerStyles,
  renderLayerStyleSampleCanvas,
} from '../engine/layerStyles';
import { loadLayerStylePresets, saveLayerStylePresets } from '../engine/storage';
import { DragGripIndicator, useDraggableDialog } from './FloatingWindow';

const BLEND_MODES: BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
];

const PATTERN_OPTIONS: Array<{ id: PatternPresetId; label: string }> = [
  { id: 'checker', label: 'Checkerboard' },
  { id: 'dots', label: 'Halftone Dots' },
  { id: 'grid', label: 'Technical Grid' },
  { id: 'diagonal', label: 'Diagonal Stripes' },
  { id: 'carbon', label: 'Carbon Weave' },
  { id: 'waves', label: 'Sine Waves' },
];

interface LayerStyleModalProps {
  layer: Layer;
  initialTab?: LayerStyleSectionId;
  pickedColorSignal?: { color: string; seq: number } | null;
  onLivePreview?: (patch: {
    styles: LayerStyles;
    blendMode: BlendMode;
    opacity: number;
    fillOpacity: number;
  }) => void;
  onSave: (patch: {
    styles: LayerStyles;
    blendMode: BlendMode;
    opacity: number;
    fillOpacity: number;
  }) => void;
  onCancel: () => void;
}

const Fieldset: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <fieldset className="min-w-0 border border-[#4a4d55] rounded px-2.5 pt-2 pb-3 space-y-2.5 bg-[#2e3036]/60">
    <legend className="px-1.5 text-[11px] font-medium text-[#d1d5db]">{title}</legend>
    {children}
  </fieldset>
);

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step = 1, unit = '', onChange }) => (
  <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
    <span className="w-[70px] text-right text-[#cbd5e1] shrink-0 truncate">{label}:</span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="flex-1 min-w-[36px] accent-[#3b82f6] h-1.5 cursor-pointer"
    />
    <div className="flex items-center gap-0.5 shrink-0">
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={Math.round(value * 100) / 100}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (!Number.isNaN(n)) onChange(Math.max(min, Math.min(max, n)));
        }}
        className="w-11 bg-[#1c1e22] border border-[#4a4d55] focus:border-[#3b82f6] outline-none rounded px-1 py-0.5 text-right font-mono tabular-nums text-[#f1f5f9]"
      />
      {unit && <span className="w-3.5 text-[#9ca3af] text-[10px] shrink-0">{unit}</span>}
    </div>
  </div>
);

const BlendModeRow: React.FC<{
  label?: string;
  value: BlendMode;
  onChange: (m: BlendMode) => void;
  color?: string;
  onChangeColor?: (hex: string) => void;
}> = ({ label = 'Blend Mode', value, onChange, color, onChangeColor }) => (
  <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
    <span className="w-[70px] text-right text-[#cbd5e1] shrink-0 truncate">{label}:</span>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as BlendMode)}
      className="flex-1 min-w-0 bg-[#1c1e22] border border-[#4a4d55] rounded px-1.5 py-1 text-[#f1f5f9] capitalize outline-none focus:border-[#3b82f6]"
    >
      {BLEND_MODES.map((m) => (
        <option key={m} value={m}>
          {m.replace('-', ' ')}
        </option>
      ))}
    </select>
    {color !== undefined && onChangeColor && (
      <input
        type="color"
        value={color}
        onChange={(e) => onChangeColor(e.target.value.toUpperCase())}
        className="w-8 h-6 bg-[#1c1e22] border border-[#4a4d55] rounded cursor-pointer p-0.5 shrink-0"
        title="Effect Color"
      />
    )}
  </div>
);

const PresetSwatch: React.FC<{
  preset: SavedLayerStylePreset;
  selected: boolean;
  onClick: () => void;
}> = ({ preset, selected, onClick }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) {
      renderLayerStyleSampleCanvas(preset.styles, ref.current);
    }
  }, [preset]);

  return (
    <button
      type="button"
      onClick={onClick}
      title={preset.name}
      className={`p-1.5 rounded border text-left transition-colors flex flex-col items-center gap-1 ${
        selected
          ? 'bg-[#2563eb]/25 border-[#3b82f6]'
          : 'bg-[#26282e] border-[#3d4049] hover:border-[#64748b]'
      }`}
    >
      <canvas ref={ref} width={64} height={64} className="w-14 h-14 rounded border border-[#1a1c20]" />
      <span className="text-[10px] text-[#e5e7eb] truncate w-full text-center">{preset.name}</span>
    </button>
  );
};

export const LayerStyleModal: React.FC<LayerStyleModalProps> = ({
  layer,
  initialTab = 'blending-options',
  pickedColorSignal = null,
  onLivePreview,
  onSave,
  onCancel,
}) => {
  const [activeTab, setActiveTab] = useState<LayerStyleSectionId>(initialTab);
  const [activeGradientStop, setActiveGradientStop] = useState<1 | 2>(1);
  const lastPickedColorSeqRef = useRef<number>(pickedColorSignal?.seq ?? 0);
  const [styles, setStyles] = useState<Required<LayerStyles>>(() => createDefaultLayerStyles(layer.styles));
  const [blendMode, setBlendMode] = useState<BlendMode>(layer.blendMode);
  const [opacity, setOpacity] = useState<number>(layer.opacity);
  const [fillOpacity, setFillOpacity] = useState<number>(layer.fillOpacity);
  const [previewCanvasEnabled, setPreviewCanvasEnabled] = useState<boolean>(true);
  const [presets, setPresets] = useState<SavedLayerStylePreset[]>(() => loadLayerStylePresets());
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [showNewStylePrompt, setShowNewStylePrompt] = useState(false);
  const [newStyleName, setNewStyleName] = useState('');
  const [showFxFooterMenu, setShowFxFooterMenu] = useState(false);
  const { windowRef, dragging, resetPosition, headerProps } = useDraggableDialog();
  const [dialogSize, setDialogSize] = useState<{ w: number; h: number }>(() => {
    try {
      const raw = window.localStorage.getItem('psd_layer_style_dialog_size');
      if (raw) {
        const parsed = JSON.parse(raw) as { w?: number; h?: number };
        if (typeof parsed.w === 'number' && typeof parsed.h === 'number') {
          return {
            w: Math.max(580, Math.min(window.innerWidth - 24, Math.round(parsed.w))),
            h: Math.max(360, Math.min(window.innerHeight - 24, Math.round(parsed.h))),
          };
        }
      }
    } catch {
      // Ignore storage errors
    }
    return {
      w: Math.min(840, Math.max(580, window.innerWidth - 32)),
      h: Math.min(620, Math.max(380, window.innerHeight - 72)),
    };
  });
  const dialogSizeRef = useRef(dialogSize);
  dialogSizeRef.current = dialogSize;
  const [resizing, setResizing] = useState(false);

  const resetPositionAndSize = () => {
    resetPosition();
    const def = {
      w: Math.min(840, Math.max(580, window.innerWidth - 32)),
      h: Math.min(620, Math.max(380, window.innerHeight - 72)),
    };
    setDialogSize(def);
    try {
      window.localStorage.setItem('psd_layer_style_dialog_size', JSON.stringify(def));
    } catch {
      // Ignore
    }
  };

  const startResize = (dir: 'e' | 'w' | 's' | 'se' | 'sw') => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = dialogSizeRef.current.w;
    const startH = dialogSizeRef.current.h;
    const minW = 580;
    const maxW = Math.max(minW, window.innerWidth - 20);
    const minH = 340;
    const maxH = Math.max(minH, window.innerHeight - 20);
    let latestW = startW;
    let latestH = startH;
    setResizing(true);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (dir === 'e' || dir === 'se') {
        latestW = Math.round(Math.max(minW, Math.min(maxW, startW + dx)));
      } else if (dir === 'w' || dir === 'sw') {
        latestW = Math.round(Math.max(minW, Math.min(maxW, startW - dx)));
      }
      if (dir === 's' || dir === 'se' || dir === 'sw') {
        latestH = Math.round(Math.max(minH, Math.min(maxH, startH + dy)));
      }
      if (windowRef.current) {
        windowRef.current.style.width = `${latestW}px`;
        windowRef.current.style.height = `${latestH}px`;
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setResizing(false);
      const next = { w: latestW, h: latestH };
      setDialogSize(next);
      try {
        window.localStorage.setItem('psd_layer_style_dialog_size', JSON.stringify(next));
      } catch {
        // Ignore
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const previewBoxRef = useRef<HTMLCanvasElement>(null);
  const onLivePreviewRef = useRef(onLivePreview);
  onLivePreviewRef.current = onLivePreview;
  const lastPreviewKeyRef = useRef<string>(
    JSON.stringify({
      styles: createDefaultLayerStyles(layer.styles),
      blendMode: layer.blendMode,
      opacity: layer.opacity,
      fillOpacity: layer.fillOpacity,
    })
  );

  // If opened directly to an effect (e.g. clicking Drop Shadow from Layers panel fx menu), ensure it's turned on
  useEffect(() => {
    setActiveTab(initialTab);
    if (initialTab !== 'styles' && initialTab !== 'blending-options') {
      setStyles((prev) => {
        const next = { ...prev };
        if (initialTab === 'bevel-emboss' && !next.bevelEmboss.enabled) {
          next.bevelEmboss = { ...next.bevelEmboss, enabled: true };
        } else if (initialTab === 'contour') {
          next.bevelEmboss = { ...next.bevelEmboss, enabled: true, contourEnabled: true };
        } else if (initialTab === 'texture') {
          next.bevelEmboss = { ...next.bevelEmboss, enabled: true, textureEnabled: true };
        } else if (initialTab === 'stroke' && !next.stroke.enabled) {
          next.stroke = { ...next.stroke, enabled: true };
        } else if (initialTab === 'inner-shadow' && !next.innerShadow.enabled) {
          next.innerShadow = { ...next.innerShadow, enabled: true };
        } else if (initialTab === 'inner-glow' && !next.innerGlow.enabled) {
          next.innerGlow = { ...next.innerGlow, enabled: true };
        } else if (initialTab === 'satin' && !next.satin.enabled) {
          next.satin = { ...next.satin, enabled: true };
        } else if (initialTab === 'color-overlay' && !next.colorOverlay.enabled) {
          next.colorOverlay = { ...next.colorOverlay, enabled: true };
        } else if (initialTab === 'gradient-overlay' && !next.gradientOverlay.enabled) {
          next.gradientOverlay = { ...next.gradientOverlay, enabled: true };
        } else if (initialTab === 'pattern-overlay' && !next.patternOverlay.enabled) {
          next.patternOverlay = { ...next.patternOverlay, enabled: true };
        } else if (initialTab === 'outer-glow' && !next.outerGlow.enabled) {
          next.outerGlow = { ...next.outerGlow, enabled: true };
        } else if (initialTab === 'drop-shadow' && !next.dropShadow.enabled) {
          next.dropShadow = { ...next.dropShadow, enabled: true };
        }
        return next;
      });
    }
  }, [initialTab]);

  // Apply live color picks from the side Color/Swatches palette or Eyedropper to the active Layer Style effect
  useEffect(() => {
    if (!pickedColorSignal || pickedColorSignal.seq === lastPickedColorSeqRef.current) return;
    lastPickedColorSeqRef.current = pickedColorSignal.seq;
    const hex = pickedColorSignal.color.toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(hex)) return;

    setStyles((prev) => {
      switch (activeTab) {
        case 'color-overlay':
          return { ...prev, colorOverlay: { ...prev.colorOverlay, enabled: true, color: hex } };
        case 'stroke':
          return { ...prev, stroke: { ...prev.stroke, enabled: true, color: hex } };
        case 'gradient-overlay':
          return activeGradientStop === 1
            ? { ...prev, gradientOverlay: { ...prev.gradientOverlay, enabled: true, color1: hex } }
            : { ...prev, gradientOverlay: { ...prev.gradientOverlay, enabled: true, color2: hex } };
        case 'drop-shadow':
          return { ...prev, dropShadow: { ...prev.dropShadow, enabled: true, color: hex } };
        case 'inner-shadow':
          return { ...prev, innerShadow: { ...prev.innerShadow, enabled: true, color: hex } };
        case 'outer-glow':
          return { ...prev, outerGlow: { ...prev.outerGlow, enabled: true, color: hex } };
        case 'inner-glow':
          return { ...prev, innerGlow: { ...prev.innerGlow, enabled: true, color: hex } };
        case 'satin':
          return { ...prev, satin: { ...prev.satin, enabled: true, color: hex } };
        case 'bevel-emboss':
          return { ...prev, bevelEmboss: { ...prev.bevelEmboss, enabled: true, highlightColor: hex } };
        default:
          return prev;
      }
    });
  }, [pickedColorSignal, activeTab, activeGradientStop]);

  // Render live sample thumbnail preview box on right
  useEffect(() => {
    if (previewBoxRef.current) {
      renderLayerStyleSampleCanvas(styles, previewBoxRef.current, { blendMode, opacity, fillOpacity });
    }
  }, [styles, blendMode, opacity, fillOpacity]);

  // Sync live preview to the real document canvas when Preview checkbox is ticked
  useEffect(() => {
    if (!previewCanvasEnabled || !onLivePreviewRef.current) return;
    const key = JSON.stringify({ styles, blendMode, opacity, fillOpacity });
    if (key === lastPreviewKeyRef.current) return;
    const handle = window.setTimeout(() => {
      lastPreviewKeyRef.current = key;
      onLivePreviewRef.current?.({ styles, blendMode, opacity, fillOpacity });
    }, 35);
    return () => window.clearTimeout(handle);
  }, [styles, blendMode, opacity, fillOpacity, previewCanvasEnabled]);

  const effectRows = useMemo(
    () => [
      {
        id: 'bevel-emboss' as const,
        label: 'Bevel & Emboss',
        checked: styles.bevelEmboss.enabled,
        indent: false,
        multi: false,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: v } })),
      },
      {
        id: 'contour' as const,
        label: 'Contour',
        checked: Boolean(styles.bevelEmboss.enabled && styles.bevelEmboss.contourEnabled),
        indent: true,
        multi: false,
        toggle: (v: boolean) =>
          setStyles((s) => ({
            ...s,
            bevelEmboss: { ...s.bevelEmboss, enabled: v ? true : s.bevelEmboss.enabled, contourEnabled: v },
          })),
      },
      {
        id: 'texture' as const,
        label: 'Texture',
        checked: Boolean(styles.bevelEmboss.enabled && styles.bevelEmboss.textureEnabled),
        indent: true,
        multi: false,
        toggle: (v: boolean) =>
          setStyles((s) => ({
            ...s,
            bevelEmboss: { ...s.bevelEmboss, enabled: v ? true : s.bevelEmboss.enabled, textureEnabled: v },
          })),
      },
      {
        id: 'stroke' as const,
        label: 'Stroke',
        checked: styles.stroke.enabled,
        indent: false,
        multi: true,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, stroke: { ...s.stroke, enabled: v } })),
      },
      {
        id: 'inner-shadow' as const,
        label: 'Inner Shadow',
        checked: styles.innerShadow.enabled,
        indent: false,
        multi: true,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, innerShadow: { ...s.innerShadow, enabled: v } })),
      },
      {
        id: 'inner-glow' as const,
        label: 'Inner Glow',
        checked: styles.innerGlow.enabled,
        indent: false,
        multi: false,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, innerGlow: { ...s.innerGlow, enabled: v } })),
      },
      {
        id: 'satin' as const,
        label: 'Satin',
        checked: styles.satin.enabled,
        indent: false,
        multi: false,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, satin: { ...s.satin, enabled: v } })),
      },
      {
        id: 'color-overlay' as const,
        label: 'Color Overlay',
        checked: styles.colorOverlay.enabled,
        indent: false,
        multi: true,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, colorOverlay: { ...s.colorOverlay, enabled: v } })),
      },
      {
        id: 'gradient-overlay' as const,
        label: 'Gradient Overlay',
        checked: styles.gradientOverlay.enabled,
        indent: false,
        multi: true,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, gradientOverlay: { ...s.gradientOverlay, enabled: v } })),
      },
      {
        id: 'pattern-overlay' as const,
        label: 'Pattern Overlay',
        checked: styles.patternOverlay.enabled,
        indent: false,
        multi: false,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, patternOverlay: { ...s.patternOverlay, enabled: v } })),
      },
      {
        id: 'outer-glow' as const,
        label: 'Outer Glow',
        checked: styles.outerGlow.enabled,
        indent: false,
        multi: false,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, outerGlow: { ...s.outerGlow, enabled: v } })),
      },
      {
        id: 'drop-shadow' as const,
        label: 'Drop Shadow',
        checked: styles.dropShadow.enabled,
        indent: false,
        multi: true,
        toggle: (v: boolean) => setStyles((s) => ({ ...s, dropShadow: { ...s.dropShadow, enabled: v } })),
      },
    ],
    [styles]
  );

  const handleClearCurrentOrAll = () => {
    const row = effectRows.find((r) => r.id === activeTab);
    if (row) {
      row.toggle(false);
    } else {
      setStyles(createDefaultLayerStyles({}));
    }
  };

  const handleCycleTab = (dir: -1 | 1) => {
    const order: LayerStyleSectionId[] = [
      'styles',
      'blending-options',
      ...effectRows.map((r) => r.id),
    ];
    const idx = order.indexOf(activeTab);
    const nextIdx = (idx + dir + order.length) % order.length;
    setActiveTab(order[nextIdx]);
  };

  const handleCreateNewStyle = () => {
    const cleanName = newStyleName.trim() || `Custom Style ${presets.length + 1}`;
    const preset: SavedLayerStylePreset = {
      id: `preset_${Date.now()}`,
      name: cleanName,
      styles: JSON.parse(JSON.stringify(styles)),
    };
    const next = [preset, ...presets];
    setPresets(next);
    saveLayerStylePresets(next);
    setSelectedPresetId(preset.id);
    setShowNewStylePrompt(false);
    setNewStyleName('');
  };

  const bo = styles.blendingOptions;

  return (
    <div className="fixed inset-0 z-50 bg-transparent pointer-events-none flex items-center justify-end pr-4 p-3 select-none">
      <div
        ref={windowRef}
        data-layer-style-dialog="true"
        style={{ width: `${dialogSize.w}px`, height: `${dialogSize.h}px` }}
        className={`pointer-events-auto relative bg-[#34363c]/95 backdrop-blur-sm border border-[#555a66] rounded-md shadow-2xl max-w-[calc(100vw-20px)] max-h-[calc(100vh-20px)] overflow-hidden text-[#e5e7eb] flex flex-col ${
          resizing ? 'transition-none' : ''
        }`}
      >
        {/* Classic Photoshop Modal Title Bar */}
        <div
          {...headerProps}
          onDoubleClick={(e) => {
            headerProps.onDoubleClick(e);
            if (!(e.target instanceof HTMLElement && e.target.closest('button, input, select, textarea, a, label, [data-no-drag="true"]'))) {
              resetPositionAndSize();
            }
          }}
          title="Drag to move window (double-click to reset position & size)"
          className={`px-4 py-2 bg-[#2b2d32] border-b border-[#454852] flex items-center justify-between shrink-0 ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="w-10" />
          <h3 className="text-[13px] font-semibold tracking-tight text-[#f1f5f9] truncate">
            Layer Style <span className="font-normal text-[#9ca3af]">— {layer.name}</span>
          </h3>
          <div className="flex items-center gap-1.5 shrink-0">
            <DragGripIndicator onReset={resetPositionAndSize} />
            <button
              type="button"
              onClick={onCancel}
              className="text-[#9ca3af] hover:text-white p-0.5 rounded"
              title="Cancel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 3-Column Body */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* LEFT COLUMN: Styles + Blending Options + 10 Effects Checklist + Footer */}
          <div className="w-[186px] shrink-0 bg-[#2d2f35] border-r border-[#454852] flex flex-col">
            <div className="flex-1 overflow-y-auto divide-y divide-[#3c3f48] text-[12px]">
              <button
                type="button"
                onClick={() => setActiveTab('styles')}
                className={`w-full px-3 py-1.5 text-left transition-colors ${
                  activeTab === 'styles' ? 'bg-[#515560] text-white font-medium' : 'hover:bg-[#383b42] text-[#e5e7eb]'
                }`}
              >
                Styles
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('blending-options')}
                className={`w-full px-3 py-1.5 text-left transition-colors ${
                  activeTab === 'blending-options' ? 'bg-[#515560] text-white font-medium' : 'hover:bg-[#383b42] text-[#e5e7eb]'
                }`}
              >
                Blending Options
              </button>

              {effectRows.map((row) => {
                const isSelected = activeTab === row.id;
                return (
                  <div
                    key={row.id}
                    onClick={() => {
                      setActiveTab(row.id);
                    }}
                    className={`flex items-center justify-between py-1.5 pr-2 cursor-pointer transition-colors ${
                      row.indent ? 'pl-7' : 'pl-3'
                    } ${isSelected ? 'bg-[#515560] text-white font-medium' : 'hover:bg-[#383b42] text-[#d1d5db]'}`}
                  >
                    <label
                      className="flex items-center gap-2 cursor-pointer flex-1 truncate"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={row.checked}
                        onChange={(e) => {
                          row.toggle(e.target.checked);
                          setActiveTab(row.id);
                        }}
                        className="accent-[#e5e7eb] rounded-sm w-3.5 h-3.5 cursor-pointer"
                      />
                      <span
                        onClick={() => setActiveTab(row.id)}
                        className="truncate"
                      >
                        {row.label}
                      </span>
                    </label>
                    {row.multi && (
                      <button
                        type="button"
                        title={`Enable & Edit ${row.label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          row.toggle(true);
                          setActiveTab(row.id);
                        }}
                        className="w-4 h-4 rounded-sm border border-[#7c808b] flex items-center justify-center text-[#d1d5db] hover:text-white hover:border-white"
                      >
                        <Plus className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Bottom fx / Move / Clear Footer */}
            <div className="px-2.5 py-1.5 bg-[#292b30] border-t border-[#454852] flex items-center justify-between relative">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  title="Effects Quick Actions"
                  onClick={() => setShowFxFooterMenu((v) => !v)}
                  className="px-1.5 py-0.5 rounded hover:bg-[#41444e] text-[12px] font-serif italic text-[#e5e7eb] flex items-center gap-0.5"
                >
                  fx<span className="text-[8px] not-italic">▾</span>
                </button>
                <button
                  type="button"
                  title="Previous Effect Tab"
                  onClick={() => handleCycleTab(-1)}
                  className="p-1 rounded hover:bg-[#41444e] text-[#9ca3af] hover:text-white"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Next Effect Tab"
                  onClick={() => handleCycleTab(1)}
                  className="p-1 rounded hover:bg-[#41444e] text-[#9ca3af] hover:text-white"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="button"
                title="Disable Selected Effect"
                onClick={handleClearCurrentOrAll}
                className="p-1 rounded hover:bg-[#41444e] text-[#9ca3af] hover:text-red-300"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              {showFxFooterMenu && (
                <div
                  className="absolute bottom-full left-1 mb-1 z-30 bg-[#23252b] border border-[#4a4d55] rounded shadow-xl py-1 w-44 text-[11px]"
                  onMouseLeave={() => setShowFxFooterMenu(false)}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setStyles(createDefaultLayerStyles({}));
                      setShowFxFooterMenu(false);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#3b82f6] hover:text-white flex items-center gap-2"
                  >
                    <RotateCcw className="w-3 h-3" /> Clear All Effects
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const aqua = presets[0];
                      if (aqua) setStyles(createDefaultLayerStyles(aqua.styles));
                      setShowFxFooterMenu(false);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#3b82f6] hover:text-white"
                  >
                    Apply Default Aqua Style
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStyles(createDefaultLayerStyles({}));
                      setBlendMode('normal');
                      setOpacity(100);
                      setFillOpacity(100);
                      setShowFxFooterMenu(false);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#3b82f6] hover:text-white"
                  >
                    Reset Blending Options
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* CENTER COLUMN: Active Section Parameters */}
          <div className="flex-1 min-w-0 p-3 overflow-y-auto overflow-x-hidden space-y-3 bg-[#34363c]">
            {activeTab === 'styles' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-[#e5e7eb]">Layer Style Presets</span>
                  <button
                    type="button"
                    onClick={() => setStyles(createDefaultLayerStyles({}))}
                    className="px-2 py-1 rounded bg-[#26282e] border border-[#4a4d55] hover:bg-[#3c3f48] text-[11px]"
                  >
                    Clear Style (None)
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {presets.map((p) => (
                    <PresetSwatch
                      key={p.id}
                      preset={p}
                      selected={selectedPresetId === p.id}
                      onClick={() => {
                        setSelectedPresetId(p.id);
                        setStyles(createDefaultLayerStyles(p.styles));
                      }}
                    />
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'blending-options' && (
              <div className="space-y-3">
                <Fieldset title="General Blending">
                  <BlendModeRow value={blendMode} onChange={setBlendMode} />
                  <SliderRow label="Opacity" value={opacity} min={0} max={100} unit="%" onChange={setOpacity} />
                </Fieldset>

                <Fieldset title="Advanced Blending">
                  <SliderRow label="Fill Opacity" value={fillOpacity} min={0} max={100} unit="%" onChange={setFillOpacity} />
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1] shrink-0">Channels:</span>
                    {(['r', 'g', 'b'] as const).map((ch) => (
                      <label key={ch} className="flex items-center gap-1 cursor-pointer uppercase font-medium">
                        <input
                          type="checkbox"
                          checked={bo.channels[ch]}
                          onChange={(e) =>
                            setStyles((s) => ({
                              ...s,
                              blendingOptions: {
                                ...s.blendingOptions,
                                channels: { ...s.blendingOptions.channels, [ch]: e.target.checked },
                              },
                            }))
                          }
                          className="accent-[#e5e7eb]"
                        />
                        <span>{ch.toUpperCase()}</span>
                      </label>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1] shrink-0">Knockout:</span>
                    <select
                      value={bo.knockout}
                      onChange={(e) =>
                        setStyles((s) => ({
                          ...s,
                          blendingOptions: {
                            ...s.blendingOptions,
                            knockout: e.target.value as 'none' | 'shallow' | 'deep',
                          },
                        }))
                      }
                      className="bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-0.5 capitalize"
                    >
                      <option value="none">None</option>
                      <option value="shallow">Shallow</option>
                      <option value="deep">Deep</option>
                    </select>
                  </div>
                  <div className="pl-28 space-y-1 text-[11px]">
                    {(
                      [
                        ['blendInteriorEffects', 'Blend Interior Effects as Group'],
                        ['blendClippedLayers', 'Blend Clipped Layers as Group'],
                        ['transparencyShapesLayer', 'Transparency Shapes Layer'],
                        ['layerMaskHidesEffects', 'Layer Mask Hides Effects'],
                        ['vectorMaskHidesEffects', 'Vector Mask Hides Effects'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-2 cursor-pointer text-[#e5e7eb]">
                        <input
                          type="checkbox"
                          checked={bo[key]}
                          onChange={(e) =>
                            setStyles((s) => ({
                              ...s,
                              blendingOptions: { ...s.blendingOptions, [key]: e.target.checked },
                            }))
                          }
                          className="accent-[#e5e7eb]"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </Fieldset>

                <Fieldset title="Blend If">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-[#cbd5e1]">Blend If:</span>
                    <select
                      value={bo.blendIfChannel}
                      onChange={(e) =>
                        setStyles((s) => ({
                          ...s,
                          blendingOptions: {
                            ...s.blendingOptions,
                            blendIfChannel: e.target.value as 'gray' | 'red' | 'green' | 'blue',
                          },
                        }))
                      }
                      className="bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-0.5"
                    >
                      <option value="gray">Gray</option>
                      <option value="red">Red</option>
                      <option value="green">Green</option>
                      <option value="blue">Blue</option>
                    </select>
                  </div>

                  {/* This Layer gradient bar + Black/White sliders */}
                  <div className="space-y-1 text-[11px]">
                    <div className="flex items-center justify-between font-mono tabular-nums text-[#d1d5db]">
                      <span>This Layer:</span>
                      <span>
                        {bo.thisLayerMin} – {bo.thisLayerMax}
                      </span>
                    </div>
                    <div
                      className="h-3.5 rounded-sm border border-[#1f2126]"
                      style={{
                        background:
                          bo.blendIfChannel === 'red'
                            ? 'linear-gradient(to right, #000000, #ff0000)'
                            : bo.blendIfChannel === 'green'
                            ? 'linear-gradient(to right, #000000, #00ff00)'
                            : bo.blendIfChannel === 'blue'
                            ? 'linear-gradient(to right, #000000, #0000ff)'
                            : 'linear-gradient(to right, #000000, #ffffff)',
                      }}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="range"
                        min={0}
                        max={254}
                        value={bo.thisLayerMin}
                        onChange={(e) => {
                          const v = Math.min(Number(e.target.value), bo.thisLayerMax - 1);
                          setStyles((s) => ({ ...s, blendingOptions: { ...s.blendingOptions, thisLayerMin: v } }));
                        }}
                        className="accent-[#3b82f6] h-1.5"
                        title="This Layer Black Threshold"
                      />
                      <input
                        type="range"
                        min={1}
                        max={255}
                        value={bo.thisLayerMax}
                        onChange={(e) => {
                          const v = Math.max(Number(e.target.value), bo.thisLayerMin + 1);
                          setStyles((s) => ({ ...s, blendingOptions: { ...s.blendingOptions, thisLayerMax: v } }));
                        }}
                        className="accent-[#3b82f6] h-1.5"
                        title="This Layer White Threshold"
                      />
                    </div>
                  </div>

                  {/* Underlying Layer gradient bar */}
                  <div className="space-y-1 text-[11px]">
                    <div className="flex items-center justify-between font-mono tabular-nums text-[#d1d5db]">
                      <span>Underlying Layer:</span>
                      <span>
                        {bo.underlyingMin} – {bo.underlyingMax}
                      </span>
                    </div>
                    <div
                      className="h-3.5 rounded-sm border border-[#1f2126]"
                      style={{
                        background:
                          bo.blendIfChannel === 'red'
                            ? 'linear-gradient(to right, #000000, #ff0000)'
                            : bo.blendIfChannel === 'green'
                            ? 'linear-gradient(to right, #000000, #00ff00)'
                            : bo.blendIfChannel === 'blue'
                            ? 'linear-gradient(to right, #000000, #0000ff)'
                            : 'linear-gradient(to right, #000000, #ffffff)',
                      }}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="range"
                        min={0}
                        max={254}
                        value={bo.underlyingMin}
                        onChange={(e) => {
                          const v = Math.min(Number(e.target.value), bo.underlyingMax - 1);
                          setStyles((s) => ({ ...s, blendingOptions: { ...s.blendingOptions, underlyingMin: v } }));
                        }}
                        className="accent-[#3b82f6] h-1.5"
                        title="Underlying Black Threshold"
                      />
                      <input
                        type="range"
                        min={1}
                        max={255}
                        value={bo.underlyingMax}
                        onChange={(e) => {
                          const v = Math.max(Number(e.target.value), bo.underlyingMin + 1);
                          setStyles((s) => ({ ...s, blendingOptions: { ...s.blendingOptions, underlyingMax: v } }));
                        }}
                        className="accent-[#3b82f6] h-1.5"
                        title="Underlying White Threshold"
                      />
                    </div>
                  </div>
                </Fieldset>
              </div>
            )}

            {activeTab === 'bevel-emboss' && (
              <div className="space-y-3">
                <Fieldset title="Structure">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1]">Style:</span>
                    <select
                      value={styles.bevelEmboss.style}
                      onChange={(e) =>
                        setStyles((s) => ({
                          ...s,
                          bevelEmboss: { ...s.bevelEmboss, enabled: true, style: e.target.value as typeof s.bevelEmboss.style },
                        }))
                      }
                      className="flex-1 bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-1"
                    >
                      <option value="outer-bevel">Outer Bevel</option>
                      <option value="inner-bevel">Inner Bevel</option>
                      <option value="emboss">Emboss</option>
                      <option value="pillow-emboss">Pillow Emboss</option>
                      <option value="stroke-emboss">Stroke Emboss</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1]">Technique:</span>
                    <select
                      value={styles.bevelEmboss.technique}
                      onChange={(e) =>
                        setStyles((s) => ({
                          ...s,
                          bevelEmboss: { ...s.bevelEmboss, enabled: true, technique: e.target.value as typeof s.bevelEmboss.technique },
                        }))
                      }
                      className="flex-1 bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-1"
                    >
                      <option value="smooth">Smooth</option>
                      <option value="chisel-hard">Chisel Hard</option>
                      <option value="chisel-soft">Chisel Soft</option>
                    </select>
                  </div>
                  <SliderRow
                    label="Depth"
                    value={styles.bevelEmboss.depth}
                    min={1}
                    max={500}
                    unit="%"
                    onChange={(v) => setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, depth: v } }))}
                  />
                  <div className="flex items-center gap-4 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1]">Direction:</span>
                    {(['up', 'down'] as const).map((dir) => (
                      <label key={dir} className="flex items-center gap-1.5 capitalize cursor-pointer">
                        <input
                          type="radio"
                          name="bevel-dir"
                          checked={styles.bevelEmboss.direction === dir}
                          onChange={() =>
                            setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, direction: dir } }))
                          }
                        />
                        <span>{dir}</span>
                      </label>
                    ))}
                  </div>
                  <SliderRow
                    label="Size"
                    value={styles.bevelEmboss.size}
                    min={0}
                    max={80}
                    unit="px"
                    onChange={(v) => setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, size: v } }))}
                  />
                  <SliderRow
                    label="Soften"
                    value={styles.bevelEmboss.soften}
                    min={0}
                    max={16}
                    unit="px"
                    onChange={(v) => setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, soften: v } }))}
                  />
                </Fieldset>

                <Fieldset title="Shading">
                  <SliderRow
                    label="Angle"
                    value={styles.bevelEmboss.angle}
                    min={-180}
                    max={180}
                    unit="°"
                    onChange={(v) => setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, angle: v } }))}
                  />
                  <SliderRow
                    label="Altitude"
                    value={styles.bevelEmboss.altitude}
                    min={0}
                    max={90}
                    unit="°"
                    onChange={(v) => setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, altitude: v } }))}
                  />
                  <BlendModeRow
                    label="Highlight Mode"
                    value={styles.bevelEmboss.highlightMode}
                    onChange={(m) =>
                      setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, highlightMode: m } }))
                    }
                    color={styles.bevelEmboss.highlightColor}
                    onChangeColor={(c) =>
                      setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, highlightColor: c } }))
                    }
                  />
                  <SliderRow
                    label="Highlight Op"
                    value={styles.bevelEmboss.highlightOpacity}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) =>
                      setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, highlightOpacity: v } }))
                    }
                  />
                  <BlendModeRow
                    label="Shadow Mode"
                    value={styles.bevelEmboss.shadowMode}
                    onChange={(m) =>
                      setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, shadowMode: m } }))
                    }
                    color={styles.bevelEmboss.shadowColor}
                    onChangeColor={(c) =>
                      setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, shadowColor: c } }))
                    }
                  />
                  <SliderRow
                    label="Shadow Op"
                    value={styles.bevelEmboss.shadowOpacity}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) =>
                      setStyles((s) => ({ ...s, bevelEmboss: { ...s.bevelEmboss, enabled: true, shadowOpacity: v } }))
                    }
                  />
                </Fieldset>
              </div>
            )}

            {activeTab === 'contour' && (
              <Fieldset title="Contour (Bevel & Emboss)">
                <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(styles.bevelEmboss.contourEnabled)}
                    onChange={(e) =>
                      setStyles((s) => ({
                        ...s,
                        bevelEmboss: { ...s.bevelEmboss, enabled: true, contourEnabled: e.target.checked },
                      }))
                    }
                  />
                  <span>Enable Contour Profile</span>
                </label>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="w-24 text-right text-[#cbd5e1]">Preset:</span>
                  <select
                    value={styles.bevelEmboss.contourPreset ?? 'linear'}
                    onChange={(e) =>
                      setStyles((s) => ({
                        ...s,
                        bevelEmboss: {
                          ...s.bevelEmboss,
                          enabled: true,
                          contourEnabled: true,
                          contourPreset: e.target.value as NonNullable<typeof s.bevelEmboss.contourPreset>,
                        },
                      }))
                    }
                    className="flex-1 bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-1"
                  >
                    <option value="linear">Linear</option>
                    <option value="cone">Cone (Peaks)</option>
                    <option value="gaussian">Gaussian</option>
                    <option value="ring">Ring</option>
                    <option value="double-ring">Double Ring</option>
                  </select>
                </div>
                <SliderRow
                  label="Range"
                  value={styles.bevelEmboss.contourRange ?? 50}
                  min={1}
                  max={100}
                  unit="%"
                  onChange={(v) =>
                    setStyles((s) => ({
                      ...s,
                      bevelEmboss: { ...s.bevelEmboss, enabled: true, contourEnabled: true, contourRange: v },
                    }))
                  }
                />
              </Fieldset>
            )}

            {activeTab === 'texture' && (
              <Fieldset title="Texture (Bevel & Emboss)">
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="w-24 text-right text-[#cbd5e1]">Pattern:</span>
                  <select
                    value={styles.bevelEmboss.texturePattern ?? 'dots'}
                    onChange={(e) =>
                      setStyles((s) => ({
                        ...s,
                        bevelEmboss: {
                          ...s.bevelEmboss,
                          enabled: true,
                          textureEnabled: true,
                          texturePattern: e.target.value as PatternPresetId,
                        },
                      }))
                    }
                    className="flex-1 bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-1"
                  >
                    {PATTERN_OPTIONS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <SliderRow
                  label="Scale"
                  value={styles.bevelEmboss.textureScale ?? 100}
                  min={20}
                  max={300}
                  unit="%"
                  onChange={(v) =>
                    setStyles((s) => ({
                      ...s,
                      bevelEmboss: { ...s.bevelEmboss, enabled: true, textureEnabled: true, textureScale: v },
                    }))
                  }
                />
                <SliderRow
                  label="Depth"
                  value={styles.bevelEmboss.textureDepth ?? 60}
                  min={-200}
                  max={200}
                  unit="%"
                  onChange={(v) =>
                    setStyles((s) => ({
                      ...s,
                      bevelEmboss: { ...s.bevelEmboss, enabled: true, textureEnabled: true, textureDepth: v },
                    }))
                  }
                />
                <label className="flex items-center gap-2 pl-28 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(styles.bevelEmboss.textureInvert)}
                    onChange={(e) =>
                      setStyles((s) => ({
                        ...s,
                        bevelEmboss: { ...s.bevelEmboss, enabled: true, textureEnabled: true, textureInvert: e.target.checked },
                      }))
                    }
                  />
                  <span>Invert Texture</span>
                </label>
              </Fieldset>
            )}

            {activeTab === 'stroke' && (
              <div className="space-y-3">
                <Fieldset title="Structure">
                  <SliderRow
                    label="Size"
                    value={styles.stroke.size}
                    min={1}
                    max={60}
                    unit="px"
                    onChange={(v) => setStyles((s) => ({ ...s, stroke: { ...s.stroke, enabled: true, size: v } }))}
                  />
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1]">Position:</span>
                    <select
                      value={styles.stroke.position}
                      onChange={(e) =>
                        setStyles((s) => ({
                          ...s,
                          stroke: { ...s.stroke, enabled: true, position: e.target.value as 'outside' | 'inside' | 'center' },
                        }))
                      }
                      className="flex-1 bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-1"
                    >
                      <option value="outside">Outside</option>
                      <option value="inside">Inside</option>
                      <option value="center">Center</option>
                    </select>
                  </div>
                  <BlendModeRow
                    value={styles.stroke.blendMode ?? 'normal'}
                    onChange={(m) => setStyles((s) => ({ ...s, stroke: { ...s.stroke, enabled: true, blendMode: m } }))}
                  />
                  <SliderRow
                    label="Opacity"
                    value={styles.stroke.opacity}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => setStyles((s) => ({ ...s, stroke: { ...s.stroke, enabled: true, opacity: v } }))}
                  />
                </Fieldset>
                <Fieldset title="Fill Type">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1]">Fill Type:</span>
                    <select
                      value={styles.stroke.fillType ?? 'color'}
                      onChange={(e) =>
                        setStyles((s) => ({
                          ...s,
                          stroke: { ...s.stroke, enabled: true, fillType: e.target.value as 'color' | 'gradient' | 'pattern' },
                        }))
                      }
                      className="flex-1 bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-1"
                    >
                      <option value="color">Color</option>
                      <option value="gradient">Gradient</option>
                      <option value="pattern">Pattern</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1]">Color:</span>
                    <input
                      type="color"
                      value={styles.stroke.color}
                      onChange={(e) =>
                        setStyles((s) => ({ ...s, stroke: { ...s.stroke, enabled: true, color: e.target.value.toUpperCase() } }))
                      }
                      className="w-10 h-6 bg-[#1c1e22] border border-[#4a4d55] rounded p-0.5 cursor-pointer"
                    />
                    {styles.stroke.fillType === 'gradient' && (
                      <>
                        <span className="text-[#cbd5e1]">To:</span>
                        <input
                          type="color"
                          value={styles.stroke.color2 ?? '#3B82F6'}
                          onChange={(e) =>
                            setStyles((s) => ({ ...s, stroke: { ...s.stroke, enabled: true, color2: e.target.value.toUpperCase() } }))
                          }
                          className="w-10 h-6 bg-[#1c1e22] border border-[#4a4d55] rounded p-0.5 cursor-pointer"
                        />
                      </>
                    )}
                  </div>
                  {styles.stroke.fillType === 'gradient' && (
                    <SliderRow
                      label="Angle"
                      value={styles.stroke.angle ?? 90}
                      min={-180}
                      max={180}
                      unit="°"
                      onChange={(v) => setStyles((s) => ({ ...s, stroke: { ...s.stroke, enabled: true, angle: v } }))}
                    />
                  )}
                  {styles.stroke.fillType === 'pattern' && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="w-24 text-right text-[#cbd5e1]">Pattern:</span>
                      <select
                        value={styles.stroke.pattern ?? 'diagonal'}
                        onChange={(e) =>
                          setStyles((s) => ({
                            ...s,
                            stroke: { ...s.stroke, enabled: true, pattern: e.target.value as PatternPresetId },
                          }))
                        }
                        className="flex-1 bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-1"
                      >
                        {PATTERN_OPTIONS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </Fieldset>
              </div>
            )}

            {activeTab === 'inner-shadow' && (
              <Fieldset title="Structure">
                <BlendModeRow
                  value={styles.innerShadow.blendMode ?? 'multiply'}
                  onChange={(m) => setStyles((s) => ({ ...s, innerShadow: { ...s.innerShadow, enabled: true, blendMode: m } }))}
                  color={styles.innerShadow.color}
                  onChangeColor={(c) => setStyles((s) => ({ ...s, innerShadow: { ...s.innerShadow, enabled: true, color: c } }))}
                />
                <SliderRow
                  label="Opacity"
                  value={styles.innerShadow.opacity}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => setStyles((s) => ({ ...s, innerShadow: { ...s.innerShadow, enabled: true, opacity: v } }))}
                />
                <SliderRow
                  label="Angle"
                  value={styles.innerShadow.angle ?? 120}
                  min={-180}
                  max={180}
                  unit="°"
                  onChange={(v) => setStyles((s) => ({ ...s, innerShadow: { ...s.innerShadow, enabled: true, angle: v } }))}
                />
                <SliderRow
                  label="Distance"
                  value={styles.innerShadow.distance}
                  min={0}
                  max={100}
                  unit="px"
                  onChange={(v) => setStyles((s) => ({ ...s, innerShadow: { ...s.innerShadow, enabled: true, distance: v } }))}
                />
                <SliderRow
                  label="Choke"
                  value={styles.innerShadow.choke ?? 0}
                  min={0}
                  max={95}
                  unit="%"
                  onChange={(v) => setStyles((s) => ({ ...s, innerShadow: { ...s.innerShadow, enabled: true, choke: v } }))}
                />
                <SliderRow
                  label="Size"
                  value={styles.innerShadow.size ?? styles.innerShadow.blur ?? 10}
                  min={0}
                  max={80}
                  unit="px"
                  onChange={(v) =>
                    setStyles((s) => ({ ...s, innerShadow: { ...s.innerShadow, enabled: true, size: v, blur: v } }))
                  }
                />
              </Fieldset>
            )}

            {activeTab === 'inner-glow' && (
              <div className="space-y-3">
                <Fieldset title="Structure">
                  <BlendModeRow
                    value={styles.innerGlow.blendMode ?? 'screen'}
                    onChange={(m) => setStyles((s) => ({ ...s, innerGlow: { ...s.innerGlow, enabled: true, blendMode: m } }))}
                    color={styles.innerGlow.color}
                    onChangeColor={(c) => setStyles((s) => ({ ...s, innerGlow: { ...s.innerGlow, enabled: true, color: c } }))}
                  />
                  <SliderRow
                    label="Opacity"
                    value={styles.innerGlow.opacity}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => setStyles((s) => ({ ...s, innerGlow: { ...s.innerGlow, enabled: true, opacity: v } }))}
                  />
                  <SliderRow
                    label="Noise"
                    value={styles.innerGlow.noise}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => setStyles((s) => ({ ...s, innerGlow: { ...s.innerGlow, enabled: true, noise: v } }))}
                  />
                </Fieldset>
                <Fieldset title="Elements">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1]">Technique:</span>
                    <select
                      value={styles.innerGlow.technique}
                      onChange={(e) =>
                        setStyles((s) => ({
                          ...s,
                          innerGlow: { ...s.innerGlow, enabled: true, technique: e.target.value as 'softer' | 'precise' },
                        }))
                      }
                      className="flex-1 bg-[#1c1e22] border border-[#4a4d55] rounded px-2 py-1"
                    >
                      <option value="softer">Softer</option>
                      <option value="precise">Precise</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-4 text-[11px]">
                    <span className="w-24 text-right text-[#cbd5e1]">Source:</span>
                    {(['edge', 'center'] as const).map((src) => (
                      <label key={src} className="flex items-center gap-1.5 capitalize cursor-pointer">
                        <input
                          type="radio"
                          name="ig-source"
                          checked={styles.innerGlow.source === src}
                          onChange={() =>
                            setStyles((s) => ({ ...s, innerGlow: { ...s.innerGlow, enabled: true, source: src } }))
                          }
                        />
                        <span>{src}</span>
                      </label>
                    ))}
                  </div>
                  <SliderRow
                    label="Choke"
                    value={styles.innerGlow.choke}
                    min={0}
                    max={95}
                    unit="%"
                    onChange={(v) => setStyles((s) => ({ ...s, innerGlow: { ...s.innerGlow, enabled: true, choke: v } }))}
                  />
                  <SliderRow
                    label="Size"
                    value={styles.innerGlow.size}
                    min={1}
                    max={80}
                    unit="px"
                    onChange={(v) => setStyles((s) => ({ ...s, innerGlow: { ...s.innerGlow, enabled: true, size: v } }))}
                  />
                </Fieldset>
              </div>
            )}

            {activeTab === 'satin' && (
              <Fieldset title="Structure">
                <BlendModeRow
                  value={styles.satin.blendMode}
                  onChange={(m) => setStyles((s) => ({ ...s, satin: { ...s.satin, enabled: true, blendMode: m } }))}
                  color={styles.satin.color}
                  onChangeColor={(c) => setStyles((s) => ({ ...s, satin: { ...s.satin, enabled: true, color: c } }))}
                />
                <SliderRow
                  label="Opacity"
                  value={styles.satin.opacity}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => setStyles((s) => ({ ...s, satin: { ...s.satin, enabled: true, opacity: v } }))}
                />
                <SliderRow
                  label="Angle"
                  value={styles.satin.angle}
                  min={-180}
                  max={180}
                  unit="°"
                  onChange={(v) => setStyles((s) => ({ ...s, satin: { ...s.satin, enabled: true, angle: v } }))}
                />
                <SliderRow
                  label="Distance"
                  value={styles.satin.distance}
                  min={1}
                  max={80}
                  unit="px"
                  onChange={(v) => setStyles((s) => ({ ...s, satin: { ...s.satin, enabled: true, distance: v } }))}
                />
                <SliderRow
                  label="Size"
                  value={styles.satin.size}
                  min={1}
                  max={80}
                  unit="px"
                  onChange={(v) => setStyles((s) => ({ ...s, satin: { ...s.satin, enabled: true, size: v } }))}
                />
                <label className="flex items-center gap-2 pl-28 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={styles.satin.invert}
                    onChange={(e) => setStyles((s) => ({ ...s, satin: { ...s.satin, enabled: true, invert: e.target.checked } }))}
                  />
                  <span>Invert</span>
                </label>
              </Fieldset>
            )}

            {activeTab === 'color-overlay' && (
              <Fieldset title="Color Overlay">
                <BlendModeRow
                  value={styles.colorOverlay.blendMode}
                  onChange={(m) => setStyles((s) => ({ ...s, colorOverlay: { ...s.colorOverlay, enabled: true, blendMode: m } }))}
                  color={styles.colorOverlay.color}
                  onChangeColor={(c) => setStyles((s) => ({ ...s, colorOverlay: { ...s.colorOverlay, enabled: true, color: c } }))}
                />
                <SliderRow
                  label="Opacity"
                  value={styles.colorOverlay.opacity}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => setStyles((s) => ({ ...s, colorOverlay: { ...s.colorOverlay, enabled: true, opacity: v } }))}
                />
              </Fieldset>
            )}

            {activeTab === 'gradient-overlay' && (
              <Fieldset title="Gradient">
                <BlendModeRow
                  value={styles.gradientOverlay.blendMode}
                  onChange={(m) =>
                    setStyles((s) => ({ ...s, gradientOverlay: { ...s.gradientOverlay, enabled: true, blendMode: m } }))
                  }
                />
                <SliderRow
                  label="Opacity"
                  value={styles.gradientOverlay.opacity}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) =>
                    setStyles((s) => ({ ...s, gradientOverlay: { ...s.gradientOverlay, enabled: true, opacity: v } }))
                  }
                />
                <div className="flex flex-wrap items-center gap-1.5 min-w-0 text-[11px]">
                  <span className="w-[70px] text-right text-[#cbd5e1] shrink-0 truncate">Gradient:</span>
                  <div className="flex flex-1 min-w-[110px] items-center gap-1.5">
                    <input
                      type="color"
                      value={styles.gradientOverlay.color1}
                      title="Start color stop (click to target side Color Palette)"
                      onFocus={() => setActiveGradientStop(1)}
                      onClick={() => setActiveGradientStop(1)}
                      onChange={(e) => {
                        setActiveGradientStop(1);
                        setStyles((s) => ({
                          ...s,
                          gradientOverlay: { ...s.gradientOverlay, enabled: true, color1: e.target.value.toUpperCase() },
                        }));
                      }}
                      className={`w-7 h-6 shrink-0 bg-[#1c1e22] border rounded p-0.5 cursor-pointer ${
                        activeGradientStop === 1 ? 'border-[#38bdf8] ring-1 ring-[#38bdf8]' : 'border-[#4a4d55]'
                      }`}
                    />
                    <div
                      className="flex-1 min-w-[24px] h-5 rounded border border-[#4a4d55]"
                      style={{
                        background: `linear-gradient(to right, ${
                          styles.gradientOverlay.reverse ? styles.gradientOverlay.color2 : styles.gradientOverlay.color1
                        }, ${styles.gradientOverlay.reverse ? styles.gradientOverlay.color1 : styles.gradientOverlay.color2})`,
                      }}
                    />
                    <input
                      type="color"
                      value={styles.gradientOverlay.color2}
                      title="End color stop (click to target side Color Palette)"
                      onFocus={() => setActiveGradientStop(2)}
                      onClick={() => setActiveGradientStop(2)}
                      onChange={(e) => {
                        setActiveGradientStop(2);
                        setStyles((s) => ({
                          ...s,
                          gradientOverlay: { ...s.gradientOverlay, enabled: true, color2: e.target.value.toUpperCase() },
                        }));
                      }}
                      className={`w-7 h-6 shrink-0 bg-[#1c1e22] border rounded p-0.5 cursor-pointer ${
                        activeGradientStop === 2 ? 'border-[#38bdf8] ring-1 ring-[#38bdf8]' : 'border-[#4a4d55]'
                      }`}
                    />
                  </div>
                  <label className="flex items-center gap-1 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={styles.gradientOverlay.reverse}
                      onChange={(e) =>
                        setStyles((s) => ({
                          ...s,
                          gradientOverlay: { ...s.gradientOverlay, enabled: true, reverse: e.target.checked },
                        }))
                      }
                    />
                    <span>Reverse</span>
                  </label>
                </div>
                <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
                  <span className="w-[70px] text-right text-[#cbd5e1] shrink-0 truncate">Style:</span>
                  <select
                    value={styles.gradientOverlay.style}
                    onChange={(e) =>
                      setStyles((s) => ({
                        ...s,
                        gradientOverlay: {
                          ...s.gradientOverlay,
                          enabled: true,
                          style: e.target.value as NonNullable<LayerStyles['gradientOverlay']>['style'],
                        },
                      }))
                    }
                    className="flex-1 min-w-0 bg-[#1c1e22] border border-[#4a4d55] rounded px-1.5 py-1"
                  >
                    <option value="linear">Linear</option>
                    <option value="radial">Radial</option>
                    <option value="angle">Angle</option>
                    <option value="reflected">Reflected</option>
                    <option value="diamond">Diamond</option>
                  </select>
                </div>
                <SliderRow
                  label="Angle"
                  value={styles.gradientOverlay.angle}
                  min={-180}
                  max={180}
                  unit="°"
                  onChange={(v) =>
                    setStyles((s) => ({ ...s, gradientOverlay: { ...s.gradientOverlay, enabled: true, angle: v } }))
                  }
                />
                <SliderRow
                  label="Scale"
                  value={styles.gradientOverlay.scale}
                  min={20}
                  max={250}
                  unit="%"
                  onChange={(v) =>
                    setStyles((s) => ({ ...s, gradientOverlay: { ...s.gradientOverlay, enabled: true, scale: v } }))
                  }
                />
              </Fieldset>
            )}

            {activeTab === 'pattern-overlay' && (
              <Fieldset title="Pattern">
                <BlendModeRow
                  value={styles.patternOverlay.blendMode}
                  onChange={(m) =>
                    setStyles((s) => ({ ...s, patternOverlay: { ...s.patternOverlay, enabled: true, blendMode: m } }))
                  }
                />
                <SliderRow
                  label="Opacity"
                  value={styles.patternOverlay.opacity}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) =>
                    setStyles((s) => ({ ...s, patternOverlay: { ...s.patternOverlay, enabled: true, opacity: v } }))
                  }
                />
                <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
                  <span className="w-[70px] text-right text-[#cbd5e1] shrink-0 truncate">Pattern:</span>
                  <select
                    value={styles.patternOverlay.pattern}
                    onChange={(e) =>
                      setStyles((s) => ({
                        ...s,
                        patternOverlay: {
                          ...s.patternOverlay,
                          enabled: true,
                          pattern: e.target.value as PatternPresetId,
                        },
                      }))
                    }
                    className="flex-1 min-w-0 bg-[#1c1e22] border border-[#4a4d55] rounded px-1.5 py-1"
                  >
                    {PATTERN_OPTIONS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <SliderRow
                  label="Scale"
                  value={styles.patternOverlay.scale}
                  min={25}
                  max={300}
                  unit="%"
                  onChange={(v) =>
                    setStyles((s) => ({ ...s, patternOverlay: { ...s.patternOverlay, enabled: true, scale: v } }))
                  }
                />
              </Fieldset>
            )}

            {activeTab === 'outer-glow' && (
              <div className="space-y-3">
                <Fieldset title="Structure">
                  <BlendModeRow
                    value={styles.outerGlow.blendMode ?? 'screen'}
                    onChange={(m) => setStyles((s) => ({ ...s, outerGlow: { ...s.outerGlow, enabled: true, blendMode: m } }))}
                    color={styles.outerGlow.color}
                    onChangeColor={(c) => setStyles((s) => ({ ...s, outerGlow: { ...s.outerGlow, enabled: true, color: c } }))}
                  />
                  <SliderRow
                    label="Opacity"
                    value={styles.outerGlow.opacity}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => setStyles((s) => ({ ...s, outerGlow: { ...s.outerGlow, enabled: true, opacity: v } }))}
                  />
                  <SliderRow
                    label="Noise"
                    value={styles.outerGlow.noise ?? 0}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => setStyles((s) => ({ ...s, outerGlow: { ...s.outerGlow, enabled: true, noise: v } }))}
                  />
                </Fieldset>
                <Fieldset title="Elements">
                  <SliderRow
                    label="Spread"
                    value={styles.outerGlow.spread ?? 0}
                    min={0}
                    max={95}
                    unit="%"
                    onChange={(v) => setStyles((s) => ({ ...s, outerGlow: { ...s.outerGlow, enabled: true, spread: v } }))}
                  />
                  <SliderRow
                    label="Size"
                    value={styles.outerGlow.size ?? styles.outerGlow.blur ?? 16}
                    min={1}
                    max={80}
                    unit="px"
                    onChange={(v) =>
                      setStyles((s) => ({ ...s, outerGlow: { ...s.outerGlow, enabled: true, size: v, blur: v } }))
                    }
                  />
                </Fieldset>
              </div>
            )}

            {activeTab === 'drop-shadow' && (
              <Fieldset title="Structure">
                <BlendModeRow
                  value={styles.dropShadow.blendMode ?? 'multiply'}
                  onChange={(m) => setStyles((s) => ({ ...s, dropShadow: { ...s.dropShadow, enabled: true, blendMode: m } }))}
                  color={styles.dropShadow.color}
                  onChangeColor={(c) => setStyles((s) => ({ ...s, dropShadow: { ...s.dropShadow, enabled: true, color: c } }))}
                />
                <SliderRow
                  label="Opacity"
                  value={styles.dropShadow.opacity}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => setStyles((s) => ({ ...s, dropShadow: { ...s.dropShadow, enabled: true, opacity: v } }))}
                />
                <SliderRow
                  label="Angle"
                  value={styles.dropShadow.angle}
                  min={-180}
                  max={180}
                  unit="°"
                  onChange={(v) => setStyles((s) => ({ ...s, dropShadow: { ...s.dropShadow, enabled: true, angle: v } }))}
                />
                <SliderRow
                  label="Distance"
                  value={styles.dropShadow.distance}
                  min={0}
                  max={120}
                  unit="px"
                  onChange={(v) => setStyles((s) => ({ ...s, dropShadow: { ...s.dropShadow, enabled: true, distance: v } }))}
                />
                <SliderRow
                  label="Spread"
                  value={styles.dropShadow.spread ?? 0}
                  min={0}
                  max={95}
                  unit="%"
                  onChange={(v) => setStyles((s) => ({ ...s, dropShadow: { ...s.dropShadow, enabled: true, spread: v } }))}
                />
                <SliderRow
                  label="Size"
                  value={styles.dropShadow.size ?? styles.dropShadow.blur ?? 14}
                  min={0}
                  max={80}
                  unit="px"
                  onChange={(v) =>
                    setStyles((s) => ({ ...s, dropShadow: { ...s.dropShadow, enabled: true, size: v, blur: v } }))
                  }
                />
              </Fieldset>
            )}
          </div>

          {/* RIGHT COLUMN: OK, Cancel, New Style..., Preview Checkbox, and Live Rendered Preview Box */}
          <div className="w-[144px] shrink-0 p-2.5 bg-[#34363c] border-l border-[#454852] flex flex-col gap-2 text-[12px] overflow-y-auto">
            <button
              type="button"
              onClick={() => onSave({ styles, blendMode, opacity, fillOpacity })}
              className="w-full py-1.5 rounded-full border border-[#64748b] bg-[#3b82f6] hover:bg-[#2563eb] text-white font-medium transition-colors"
            >
              OK
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="w-full py-1.5 rounded-full border border-[#64748b] bg-[#2c2e33] hover:bg-[#3f424b] text-[#e5e7eb] transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => setShowNewStylePrompt((v) => !v)}
              className="w-full py-1.5 rounded-full border border-[#64748b] bg-[#2c2e33] hover:bg-[#3f424b] text-[#e5e7eb] transition-colors"
            >
              New Style...
            </button>

            {showNewStylePrompt && (
              <div className="p-2 rounded bg-[#23252a] border border-[#4a4d55] space-y-1.5 text-[11px]">
                <input
                  type="text"
                  value={newStyleName}
                  onChange={(e) => setNewStyleName(e.target.value)}
                  placeholder="Style Name..."
                  className="w-full bg-[#16181c] border border-[#4a4d55] rounded px-2 py-1 text-[11px] outline-none focus:border-[#3b82f6]"
                  autoFocus
                />
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={handleCreateNewStyle}
                    className="flex-1 py-1 rounded bg-[#3b82f6] text-white font-medium"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewStylePrompt(false)}
                    className="px-2 py-1 rounded bg-[#3c3f48]"
                  >
                    ×
                  </button>
                </div>
              </div>
            )}

            <label className="flex items-center justify-center gap-2 py-1 cursor-pointer text-[#e5e7eb]">
              <input
                type="checkbox"
                checked={previewCanvasEnabled}
                onChange={(e) => setPreviewCanvasEnabled(e.target.checked)}
                className="accent-[#e5e7eb]"
              />
              <span>Preview</span>
            </label>

            {/* Live Photoshop Style Sample Box */}
            <div className="flex flex-col items-center">
              <div className="p-0.5 rounded bg-[#262626] border border-[#4f525c] shadow-inner">
                <canvas ref={previewBoxRef} width={140} height={140} className="w-[116px] h-[116px] block" />
              </div>
              <span className="text-[10px] text-[#9ca3af] mt-1">Live Style Preview</span>
            </div>
          </div>
        </div>

        {/* Edge & Corner Resize Handles (drag to resize Layer Style dialog) */}
        <div
          onPointerDown={startResize('e')}
          title="Drag to resize width"
          className="absolute top-9 right-0 bottom-3 w-1.5 cursor-ew-resize hover:bg-[#3b82f6]/50 transition-colors"
        />
        <div
          onPointerDown={startResize('w')}
          title="Drag to resize width"
          className="absolute top-9 left-0 bottom-3 w-1.5 cursor-ew-resize hover:bg-[#3b82f6]/50 transition-colors"
        />
        <div
          onPointerDown={startResize('s')}
          title="Drag to resize height"
          className="absolute bottom-0 left-3 right-3 h-1.5 cursor-ns-resize hover:bg-[#3b82f6]/50 transition-colors"
        />
        <div
          onPointerDown={startResize('sw')}
          title="Drag to resize"
          className="absolute bottom-0 left-0 w-3.5 h-3.5 cursor-nesw-resize"
        />
        <div
          data-layer-style-resize="se"
          onPointerDown={startResize('se')}
          title="Drag to resize"
          className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-0.5 text-[#9ca3af] hover:text-white"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" className="opacity-75 pointer-events-none">
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </div>
      </div>
    </div>
  );
};
