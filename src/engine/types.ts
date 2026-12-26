export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

export type LayerType =
  | 'pixel'
  | 'text'
  | 'shape'
  | 'adjustment'
  | 'fill'
  | 'group'
  | 'smart';

export type AdjustmentType =
  | 'brightness-contrast'
  | 'levels'
  | 'curves'
  | 'exposure'
  | 'vibrance'
  | 'hue-saturation'
  | 'color-balance'
  | 'black-white'
  | 'photo-filter'
  | 'channel-mixer'
  | 'color-lookup'
  | 'invert'
  | 'posterize'
  | 'threshold'
  | 'gradient-map'
  | 'selective-color'
  | 'shadows-highlights'
  | 'white-balance';

export interface AdjustmentParams {
  type: AdjustmentType;
  brightness?: number; // -150..150
  contrast?: number; // -100..100
  useLegacy?: boolean; // Photoshop Brightness/Contrast Use Legacy toggle
  levelsChannel?: 'rgb' | 'r' | 'g' | 'b';
  levelsInBlack?: number; // 0..255
  levelsInGamma?: number; // 0.1..5.0
  levelsInWhite?: number; // 0..255
  levelsOutBlack?: number; // 0..255
  levelsOutWhite?: number; // 0..255
  curvePoints?: Array<{ x: number; y: number }>; // 0..255
  curveChannel?: 'rgb' | 'r' | 'g' | 'b';
  exposure?: number; // -5..5
  offset?: number; // -0.5..0.5
  gamma?: number; // 0.1..9.99
  vibrance?: number; // -100..100
  hueTarget?: 'master' | 'reds' | 'yellows' | 'greens' | 'cyans' | 'blues' | 'magentas';
  hue?: number; // -180..180
  saturation?: number; // -100..100
  lightness?: number; // -100..100
  colorize?: boolean;
  balanceShadows?: [number, number, number];
  balanceMidtones?: [number, number, number];
  balanceHighlights?: [number, number, number];
  balancePreserveLum?: boolean;
  bwWeights?: [number, number, number]; // R, G, B
  bwTintEnabled?: boolean;
  bwTintColor?: string;
  photoFilterColor?: string;
  photoFilterDensity?: number; // 0..100
  photoFilterPreserveLum?: boolean;
  channelMixerR?: [number, number, number];
  channelMixerG?: [number, number, number];
  channelMixerB?: [number, number, number];
  channelMixerMono?: boolean;
  lutPreset?: 'none' | 'cinematic-teal' | 'warm-vintage' | 'kodak-2383' | 'noir-contrast' | 'cyber-cool';
  posterizeLevels?: number; // 2..32
  thresholdLevel?: number; // 0..255
  gradientStart?: string;
  gradientEnd?: string;
  gradientReverse?: boolean;
  selectiveTarget?: 'reds' | 'yellows' | 'greens' | 'cyans' | 'blues' | 'magentas';
  selectiveCyan?: number;
  selectiveMagenta?: number;
  selectiveYellow?: number;
  selectiveBlack?: number;
  shadowsAmount?: number; // -100..100
  highlightsAmount?: number; // -100..100
  temperature?: number; // -100..100
  tint?: number; // -100..100
}

export type LayerStyleSectionId =
  | 'styles'
  | 'blending-options'
  | 'bevel-emboss'
  | 'contour'
  | 'texture'
  | 'stroke'
  | 'inner-shadow'
  | 'inner-glow'
  | 'satin'
  | 'color-overlay'
  | 'gradient-overlay'
  | 'pattern-overlay'
  | 'outer-glow'
  | 'drop-shadow';

export type PatternPresetId = 'checker' | 'dots' | 'grid' | 'diagonal' | 'carbon' | 'waves';

export interface BlendingOptionsStyle {
  channels: { r: boolean; g: boolean; b: boolean };
  knockout: 'none' | 'shallow' | 'deep';
  blendInteriorEffects: boolean;
  blendClippedLayers: boolean;
  transparencyShapesLayer: boolean;
  layerMaskHidesEffects: boolean;
  vectorMaskHidesEffects: boolean;
  blendIfChannel: 'gray' | 'red' | 'green' | 'blue';
  thisLayerMin: number;
  thisLayerMax: number;
  underlyingMin: number;
  underlyingMax: number;
}

export interface BevelEmbossStyle {
  enabled: boolean;
  style: 'outer-bevel' | 'inner-bevel' | 'emboss' | 'pillow-emboss' | 'stroke-emboss';
  technique: 'smooth' | 'chisel-hard' | 'chisel-soft';
  depth: number; // 1..1000
  direction: 'up' | 'down';
  size: number; // 0..100
  soften: number; // 0..16
  angle: number; // -180..180
  altitude: number; // 0..90
  highlightMode: BlendMode;
  highlightColor: string;
  highlightOpacity: number;
  shadowMode: BlendMode;
  shadowColor: string;
  shadowOpacity: number;
  contourEnabled?: boolean;
  contourPreset?: 'linear' | 'cone' | 'gaussian' | 'ring' | 'double-ring';
  contourRange?: number; // 1..100
  textureEnabled?: boolean;
  texturePattern?: PatternPresetId;
  textureScale?: number; // 10..400
  textureDepth?: number; // -200..200
  textureInvert?: boolean;
}

export interface LayerStyles {
  blendingOptions?: BlendingOptionsStyle;
  bevelEmboss?: BevelEmbossStyle;
  stroke?: {
    enabled: boolean;
    size: number;
    position: 'outside' | 'inside' | 'center';
    blendMode?: BlendMode;
    opacity: number;
    fillType?: 'color' | 'gradient' | 'pattern';
    color: string;
    color2?: string;
    angle?: number;
    pattern?: PatternPresetId;
  };
  innerShadow?: {
    enabled: boolean;
    blendMode?: BlendMode;
    color: string;
    opacity: number;
    angle?: number;
    distance: number;
    choke?: number;
    size?: number;
    blur?: number;
  };
  innerGlow?: {
    enabled: boolean;
    blendMode?: BlendMode;
    opacity: number;
    noise: number;
    color: string;
    technique: 'softer' | 'precise';
    source: 'edge' | 'center';
    choke: number;
    size: number;
  };
  satin?: {
    enabled: boolean;
    blendMode: BlendMode;
    color: string;
    opacity: number;
    angle: number;
    distance: number;
    size: number;
    invert: boolean;
  };
  colorOverlay?: {
    enabled: boolean;
    blendMode: BlendMode;
    color: string;
    opacity: number;
  };
  gradientOverlay?: {
    enabled: boolean;
    blendMode: BlendMode;
    opacity: number;
    color1: string;
    color2: string;
    style: 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';
    angle: number;
    scale: number;
    reverse: boolean;
  };
  patternOverlay?: {
    enabled: boolean;
    blendMode: BlendMode;
    opacity: number;
    pattern: PatternPresetId;
    scale: number;
  };
  outerGlow?: {
    enabled: boolean;
    blendMode?: BlendMode;
    opacity: number;
    noise?: number;
    color: string;
    spread?: number;
    size?: number;
    blur?: number;
  };
  dropShadow?: {
    enabled: boolean;
    blendMode?: BlendMode;
    color: string;
    opacity: number; // 0..100
    angle: number;
    distance: number;
    spread?: number;
    size?: number;
    blur?: number;
  };
}

export interface SavedLayerStylePreset {
  id: string;
  name: string;
  styles: LayerStyles;
}

export type TextWarpType =
  | 'none'
  | 'arc'
  | 'arc-lower'
  | 'arc-upper'
  | 'arch'
  | 'bulge'
  | 'shell-lower'
  | 'shell-upper'
  | 'flag'
  | 'wave'
  | 'fish'
  | 'rise'
  | 'fisheye'
  | 'inflate'
  | 'squeeze'
  | 'twist'
  | 'custom';

export interface TextData {
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  underline: boolean;
  strikethrough?: boolean;
  allCaps?: boolean;
  smallCaps?: boolean;
  superscript?: boolean;
  subscript?: boolean;
  fontStyleLabel?: string;
  leadingAuto?: boolean;
  scaleX?: number; // percentage, default 100
  scaleY?: number; // percentage, default 100
  baselineShift?: number; // px, default 0
  letterSpacing: number;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
  paragraphJustify?: 'none' | 'last-left' | 'last-center' | 'last-right' | 'all';
  orientation: 'horizontal' | 'vertical';
  color: string;
  gradientEnabled?: boolean;
  gradientColor2?: string;
  outlineColor?: string;
  outlineWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  warp?: TextWarpType;
  warpAxis?: 'horizontal' | 'vertical';
  warpBend?: number; // -100..100
  warpH?: number; // -100..100 Horizontal Distortion
  warpV?: number; // -100..100 Vertical Distortion
  pathId?: string;
  isMask?: boolean;
  kerningMode?: 'metrics' | 'optical';
  kerning?: number; // manual pair kerning adjustment (-200..400)
  antiAlias?: 'none' | 'sharp' | 'crisp' | 'strong' | 'smooth';
  language?: string;
  otLigatures?: boolean;
  otContextual?: boolean;
  otDiscretionary?: boolean;
  otSwash?: boolean;
  otStylistic?: boolean;
  otTitling?: boolean;
  otOrdinals?: boolean;
  otFractions?: boolean;
  paragraphSpacingBefore?: number; // px (0..120)
  paragraphSpacingAfter?: number; // px (0..120)
  firstLineIndent?: number; // px (-100..200)
  indentLeft?: number; // px (-100..200)
  indentRight?: number; // px (-100..200)
  hyphenate?: boolean;
}

export type ShapeKind = 'rectangle' | 'rounded-rect' | 'ellipse' | 'polygon' | 'line' | 'star' | 'arrow' | 'custom';

export interface AnchorPoint {
  x: number;
  y: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
}

export interface VectorPath {
  id: string;
  name: string;
  points: AnchorPoint[];
  closed: boolean;
}

export interface ShapeData {
  kind: ShapeKind;
  width: number;
  height: number;
  fillColor: string;
  fillOpacity: number;
  strokeColor: string;
  strokeWidth: number;
  cornerRadius: number;
  sides?: number;
  points?: AnchorPoint[];
  closed?: boolean;
  customShapeId?: string;
  customShapePath?: string;
  customShapeFillRule?: 'nonzero' | 'evenodd';
}

export interface LayerTransform {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number; // degrees
  skewX: number; // degrees
  skewY: number; // degrees
  flipH: boolean;
  flipV: boolean;
}

export interface Layer {
  id: string;
  name: string;
  type: LayerType;
  visible: boolean;
  locked: boolean;
  lockedPixels?: boolean;
  lockedPosition?: boolean;
  opacity: number; // 0..100
  fillOpacity: number; // 0..100
  blendMode: BlendMode;
  parentId: string | null; // for groups
  clippingMask: boolean;
  transform: LayerTransform;
  // Raster buffer stored as dataURL or raw PixelBuffer ref in runtime
  pixels?: PixelBuffer;
  // Independent layer mask (grayscale alpha stored in alpha/RGB channels)
  mask?: PixelBuffer;
  maskEnabled?: boolean;
  editingMask?: boolean;
  // Resolution-independent Vector Mask path
  vectorMask?: AnchorPoint[];
  vectorMaskClosed?: boolean;
  vectorMaskEnabled?: boolean;
  vectorMaskFeather?: number; // px feather radius
  vectorMaskInverted?: boolean;
  // Specific layer type payloads
  text?: TextData;
  shape?: ShapeData;
  adjustment?: AdjustmentParams;
  fill?: {
    kind: 'solid' | 'gradient' | 'pattern';
    color: string;
    color2?: string;
    angle?: number;
    pattern?: PatternPresetId;
    scale?: number;
  };
  styles: LayerStyles;
  smartSource?: {
    originalName: string;
    pixels: PixelBuffer;
    linked?: boolean;
    linkedFileName?: string;
    lastSyncedAt?: number;
    sourceMime?: string;
  };
}

export interface CropPendingState {
  x: number;
  y: number;
  width: number;
  height: number;
  quad?: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number }
  ];
}

export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface SelectionMask {
  width: number;
  height: number;
  // 0..255 alpha coverage per pixel
  data: Uint8ClampedArray;
  bounds: { x: number; y: number; width: number; height: number } | null;
}

export interface SavedSelection {
  id: string;
  name: string;
  mask: SelectionMask;
}

export interface Guide {
  id: string;
  orientation: 'horizontal' | 'vertical';
  position: number; // px
  locked?: boolean;
}

export interface SliceRect {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  layers: Layer[];
  activeLayerId: string | null;
  canvasWidth: number;
  canvasHeight: number;
}

export type ColorMode = 'RGB' | 'CMYK' | 'Grayscale' | 'Lab';

export interface DocumentState {
  id: string;
  name: string;
  width: number;
  height: number;
  dpi: number;
  colorMode: ColorMode;
  colorProfile: string;
  softProofing: boolean;
  layers: Layer[];
  activeLayerId: string | null;
  selection: SelectionMask | null;
  lastSelection: SelectionMask | null;
  savedSelections: SavedSelection[];
  paths: VectorPath[];
  activePathId: string | null;
  guides: Guide[];
  slices: SliceRect[];
  history: HistoryEntry[];
  historyIndex: number;
  dirty: boolean;
  zoom: number;
  panX: number;
  panY: number;
  rotation: number; // view rotation degrees
  createdAt: number;
  updatedAt: number;
}

export type ToolId =
  | 'move'
  | 'marquee-rect'
  | 'marquee-ellipse'
  | 'marquee-row'
  | 'marquee-col'
  | 'lasso'
  | 'lasso-poly'
  | 'lasso-magnetic'
  | 'object-select'
  | 'quick-select'
  | 'magic-wand'
  | 'crop'
  | 'perspective-crop'
  | 'slice'
  | 'slice-select'
  | 'eyedropper'
  | 'spot-heal'
  | 'heal-brush'
  | 'patch'
  | 'content-aware-remove'
  | 'red-eye'
  | 'clone-stamp'
  | 'pattern-stamp'
  | 'brush'
  | 'pencil'
  | 'color-replace'
  | 'mixer-brush'
  | 'eraser'
  | 'bg-eraser'
  | 'magic-eraser'
  | 'gradient'
  | 'paint-bucket'
  | 'pen'
  | 'freeform-pen'
  | 'curvature-pen'
  | 'add-anchor'
  | 'delete-anchor'
  | 'convert-point'
  | 'path-select'
  | 'direct-select'
  | 'shape-rect'
  | 'shape-rounded'
  | 'shape-ellipse'
  | 'shape-polygon'
  | 'shape-line'
  | 'shape-custom'
  | 'blur-tool'
  | 'sharpen-tool'
  | 'smudge-tool'
  | 'dodge'
  | 'burn'
  | 'sponge'
  | 'type-horizontal'
  | 'type-vertical'
  | 'type-mask'
  | 'hand'
  | 'rotate-view'
  | 'zoom';

export type BrushShape = 'round' | 'square' | 'calligraphy' | 'scatter' | 'texture' | 'wet' | 'airbrush';

export interface BrushShapeDynamics {
  sizeJitter: number; // 0..100
  minDiameter: number; // 0..100 (%)
  angleJitter: number; // 0..100 (%)
  roundnessJitter: number; // 0..100 (%)
}

export interface BrushScattering {
  scatter: number; // 0..500 (%)
  bothAxes: boolean;
  count: number; // 1..12
  countJitter: number; // 0..100 (%)
}

export interface BrushTextureSettings {
  enabled: boolean;
  pattern: 'canvas' | 'grain' | 'charcoal' | 'noise' | 'paper' | 'waves';
  scale: number; // 10..400 (%)
  depth: number; // 0..100 (%)
  invert?: boolean;
}

export interface DualBrushSettings {
  enabled: boolean;
  shape: BrushShape;
  size: number; // 1..400
  spacing: number; // 1..200 (%)
  scatter: number; // 0..300 (%)
  count: number; // 1..8
  mode: 'multiply' | 'darken' | 'overlay';
}

export interface BrushSettings {
  id: string;
  name: string;
  size: number; // 1..400
  hardness: number; // 0..100
  opacity: number; // 1..100
  flow: number; // 1..100
  spacing: number; // 1..200 (%)
  smoothing: number; // 0..100
  pressureSize: boolean;
  pressureOpacity: boolean;
  tiltAngle: boolean;
  shape: BrushShape;
  angle: number; // 0..360
  roundness: number; // 10..100
  wetness: number; // 0..100
  blendMode: BlendMode;
  shapeDynamics?: BrushShapeDynamics;
  scattering?: BrushScattering;
  texture?: BrushTextureSettings;
  dualBrush?: DualBrushSettings;
}

export interface ActionStep {
  id: string;
  command: string;
  params: Record<string, unknown>;
}

export interface RecordedAction {
  id: string;
  name: string;
  steps: ActionStep[];
  createdAt: number;
}

export interface AppPreferences {
  general: {
    language: string;
    theme: 'dark' | 'midnight' | 'slate';
    uiScale: number; // 0.8 | 0.9 | 1 | 1.1 | 1.25 | 1.5
    screenFitMode?: 'auto' | 'manual';
    autoCollapseOnSmall?: boolean;
    compactToolbar?: 'auto' | 'single' | 'double';
    workspaceLayout: 'essentials' | 'painting' | 'typography' | 'retouching';
    startupBehavior: 'welcome' | 'blank' | 'recover';
  };
  performance: {
    gpuAcceleration: boolean;
    memoryLimitMb: number;
    cacheLevels: number;
    historyStates: number;
    scratchDiskLabel: string;
    previewQuality: 'draft' | 'balanced' | 'high';
    performanceMode?: 'auto' | 'low-end' | 'balanced' | 'high-quality' | '2gb' | '4gb' | '6gb' | '8gb' | '12gb' | '16gb';
    tileSize?: 'auto' | 256 | 512 | 1024;
    tileCacheBudgetMb?: number;
    lowMemoryMode?: boolean;
    backgroundTileRendering?: boolean;
    largeDocWarningMp?: number;
  };
  tools: {
    cursorStyle: 'precise' | 'brush-circle' | 'crosshair';
    selectionTolerance: number;
    snapStrength: number;
    interpolation: 'bilinear' | 'bicubic' | 'nearest';
  };
  fileHandling: {
    autosaveIntervalSec: number;
    enableRecovery: boolean;
    defaultExportQuality: number;
    defaultSaveLocation: string;
  };
  guidesAndGrids: {
    showRulers: boolean;
    units: 'px' | 'in' | 'cm' | 'ft' | '%';
    gridSpacing: number;
    gridSubdivisions: number;
    guideColor: string;
    showGrid: boolean;
    showGuides: boolean;
    snapEnabled: boolean;
  };
  transparency?: {
    gridSize: 'none' | 'small' | 'medium' | 'large';
    gridColor: 'light' | 'medium' | 'dark' | 'blue';
  };
  colorManagement?: {
    workingSpace: 'sRGB IEC61966-2.1' | 'Adobe RGB (1998)' | 'Display P3';
    renderingIntent: 'perceptual' | 'relative-colorimetric' | 'saturation';
    blackPointCompensation: boolean;
  };
  shortcuts: Record<string, string>;
}
