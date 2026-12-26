import type { ColorMode } from './types';
import { DimensionUnit, MAX_CANVAS_DIMENSION_PX, MAX_PHYSICAL_FEET, toPixels } from './units';

export const MIN_ZOOM = 0.005; // 0.5% — lets a 100 ft @ 72 DPI banner (86,400 px) fit completely on a laptop screen
export const MAX_ZOOM = 32; // 3200%
export const MAX_SAFE_BACKING_CANVAS_DIM = 4096;
export const BROWSER_SINGLE_CANVAS_MAX_DIM = 16_384;
export const BROWSER_SINGLE_CANVAS_MAX_PIXELS = 64_000_000; // ~256 MB uncompressed RGBA

export type RamTierId = '2gb' | '4gb' | '6gb' | '8gb' | '12gb' | '16gb';
export type TileSizeOption = 'auto' | 256 | 512 | 1024;

export interface RamTierConfig {
  id: RamTierId;
  label: string;
  shortLabel: string;
  maxMemoryMb: number;
  historyRamBudgetMb: number;
  maxHistoryStates: number;
  maxCachedLayers: number;
  maxCacheBytesMb: number;
  tileCacheBudgetMb: number;
  maxDecodeDim: number;
  maxPreviewDim: number;
  previewMaxPixels: number;
  tileSize: 256 | 512 | 1024;
  lightweightEffectsPreview: boolean;
  autosaveIntervalMs: number;
}

export const RAM_TIER_CONFIGS: Record<RamTierId, RamTierConfig> = {
  '2gb': {
    id: '2gb',
    label: 'Ultra Low Memory (2 GB RAM)',
    shortLabel: '2 GB Ultra Low',
    maxMemoryMb: 384,
    historyRamBudgetMb: 64,
    maxHistoryStates: 12,
    maxCachedLayers: 16,
    maxCacheBytesMb: 48,
    tileCacheBudgetMb: 48,
    maxDecodeDim: 1536,
    maxPreviewDim: 1280,
    previewMaxPixels: 1_200_000,
    tileSize: 256,
    lightweightEffectsPreview: true,
    autosaveIntervalMs: 35_000,
  },
  '4gb': {
    id: '4gb',
    label: 'Low Memory (4 GB RAM)',
    shortLabel: '4 GB Low',
    maxMemoryMb: 640,
    historyRamBudgetMb: 128,
    maxHistoryStates: 18,
    maxCachedLayers: 24,
    maxCacheBytesMb: 96,
    tileCacheBudgetMb: 96,
    maxDecodeDim: 2048,
    maxPreviewDim: 1920,
    previewMaxPixels: 2_100_000,
    tileSize: 256,
    lightweightEffectsPreview: true,
    autosaveIntervalMs: 30_000,
  },
  '6gb': {
    id: '6gb',
    label: 'Standard (6 GB RAM)',
    shortLabel: '6 GB Standard',
    maxMemoryMb: 960,
    historyRamBudgetMb: 192,
    maxHistoryStates: 24,
    maxCachedLayers: 36,
    maxCacheBytesMb: 144,
    tileCacheBudgetMb: 160,
    maxDecodeDim: 2560,
    maxPreviewDim: 2560,
    previewMaxPixels: 4_200_000,
    tileSize: 512,
    lightweightEffectsPreview: false,
    autosaveIntervalMs: 25_000,
  },
  '8gb': {
    id: '8gb',
    label: 'Advanced (8 GB RAM)',
    shortLabel: '8 GB Advanced',
    maxMemoryMb: 1280,
    historyRamBudgetMb: 320,
    maxHistoryStates: 32,
    maxCachedLayers: 48,
    maxCacheBytesMb: 192,
    tileCacheBudgetMb: 256,
    maxDecodeDim: 3200,
    maxPreviewDim: 3072,
    previewMaxPixels: 6_500_000,
    tileSize: 512,
    lightweightEffectsPreview: false,
    autosaveIntervalMs: 25_000,
  },
  '12gb': {
    id: '12gb',
    label: 'Professional (12 GB RAM)',
    shortLabel: '12 GB Pro',
    maxMemoryMb: 2048,
    historyRamBudgetMb: 512,
    maxHistoryStates: 40,
    maxCachedLayers: 72,
    maxCacheBytesMb: 288,
    tileCacheBudgetMb: 384,
    maxDecodeDim: 3840,
    maxPreviewDim: 3584,
    previewMaxPixels: 10_000_000,
    tileSize: 512,
    lightweightEffectsPreview: false,
    autosaveIntervalMs: 20_000,
  },
  '16gb': {
    id: '16gb',
    label: 'High Performance (16 GB+ RAM)',
    shortLabel: '16 GB+ High',
    maxMemoryMb: 3072,
    historyRamBudgetMb: 768,
    maxHistoryStates: 60,
    maxCachedLayers: 96,
    maxCacheBytesMb: 384,
    tileCacheBudgetMb: 512,
    maxDecodeDim: 4096,
    maxPreviewDim: 4096,
    previewMaxPixels: 16_000_000,
    tileSize: 1024,
    lightweightEffectsPreview: false,
    autosaveIntervalMs: 20_000,
  },
};

export function classifyRamTier(deviceMemoryGb: number | null, jsHeapLimitMb: number | null): RamTierId {
  if (deviceMemoryGb !== null && Number.isFinite(deviceMemoryGb)) {
    if (deviceMemoryGb <= 2.5) return '2gb';
    if (deviceMemoryGb <= 4.5) return '4gb';
    if (deviceMemoryGb <= 6.5) return '6gb';
    if (deviceMemoryGb <= 9) return '8gb';
    if (deviceMemoryGb <= 13) return '12gb';
    return '16gb';
  }
  if (jsHeapLimitMb !== null && Number.isFinite(jsHeapLimitMb)) {
    if (jsHeapLimitMb <= 768) return '2gb';
    if (jsHeapLimitMb <= 1400) return '4gb';
    if (jsHeapLimitMb <= 2100) return '6gb';
    if (jsHeapLimitMb <= 3000) return '8gb';
    if (jsHeapLimitMb <= 3900) return '12gb';
    return '16gb';
  }
  return '8gb';
}

export function selectOptimalTileSize(
  ramTier: RamTierId,
  preference: TileSizeOption = 'auto',
  docWidth = 1920,
  docHeight = 1080
): 256 | 512 | 1024 {
  if (preference === 256 || preference === 512 || preference === 1024) {
    return preference;
  }
  const tierDefault = RAM_TIER_CONFIGS[ramTier].tileSize;
  const maxDim = Math.max(docWidth, docHeight);
  if (ramTier === '2gb' || ramTier === '4gb') return 256;
  if (ramTier === '16gb' && maxDim >= 8000) return 1024;
  return tierDefault;
}

export interface LargeFormatPreset {
  id: string;
  label: string;
  category: 'Print' | 'Banner' | 'Hoarding' | 'Backdrop';
  width: number;
  height: number;
  unit: DimensionUnit;
  dpi: number;
  colorMode: ColorMode;
  description: string;
}

export const LARGE_FORMAT_PRESETS: LargeFormatPreset[] = [
  { id: 'lf-24x36in', label: 'Poster 24×36 in', category: 'Print', width: 24, height: 36, unit: 'in', dpi: 72, colorMode: 'CMYK', description: '2 × 3 ft Print Poster' },
  { id: 'lf-120x120in', label: 'Square 120×120 in', category: 'Banner', width: 120, height: 120, unit: 'in', dpi: 72, colorMode: 'CMYK', description: '10 × 10 ft Exhibition Display' },
  { id: 'lf-240x240in', label: 'Giant 240×240 in', category: 'Backdrop', width: 240, height: 240, unit: 'in', dpi: 72, colorMode: 'CMYK', description: '20 × 20 ft Stage Square' },
  { id: 'lf-28x20ft', label: 'Flex Banner 28×20 ft', category: 'Banner', width: 28, height: 20, unit: 'ft', dpi: 36, colorMode: 'CMYK', description: 'Commercial Shop / Flex' },
  { id: 'lf-30x20ft', label: 'Hoarding 30×20 ft', category: 'Hoarding', width: 30, height: 20, unit: 'ft', dpi: 36, colorMode: 'CMYK', description: 'Standard Outdoor Hoarding' },
  { id: 'lf-40x20ft', label: 'Billboard 40×20 ft', category: 'Hoarding', width: 40, height: 20, unit: 'ft', dpi: 36, colorMode: 'CMYK', description: 'Roadside Billboard' },
  { id: 'lf-50x20ft', label: 'Stage 50×20 ft', category: 'Backdrop', width: 50, height: 20, unit: 'ft', dpi: 36, colorMode: 'CMYK', description: 'Event / Stage Backdrop' },
  { id: 'lf-50x50ft', label: 'Wrap 50×50 ft', category: 'Hoarding', width: 50, height: 50, unit: 'ft', dpi: 24, colorMode: 'CMYK', description: 'Building Wrap Graphic' },
  { id: 'lf-75x20ft', label: 'Highway 75×20 ft', category: 'Hoarding', width: 75, height: 20, unit: 'ft', dpi: 24, colorMode: 'CMYK', description: 'Wide Highway Hoarding' },
  { id: 'lf-100x20ft', label: 'Mega Flex 100×20 ft', category: 'Banner', width: 100, height: 20, unit: 'ft', dpi: 24, colorMode: 'CMYK', description: '100-ft Mega Flex Banner' },
  { id: 'lf-100x20ft-72', label: 'Mega 100×20 ft (72 DPI)', category: 'Banner', width: 100, height: 20, unit: 'ft', dpi: 72, colorMode: 'CMYK', description: '86,400 × 17,280 Virtual Canvas' },
  { id: 'lf-100x30ft', label: 'Mega Hoarding 100×30 ft', category: 'Hoarding', width: 100, height: 30, unit: 'ft', dpi: 24, colorMode: 'CMYK', description: '100-ft Promotional Hoarding' },
  { id: 'lf-100x50ft', label: 'Giant Backdrop 100×50 ft', category: 'Backdrop', width: 100, height: 50, unit: 'ft', dpi: 18, colorMode: 'CMYK', description: '100-ft Arena Backdrop' },
];

export type WorkflowMode = 'standard' | 'virtual-tiled' | 'strip-export';

export interface LargeFormatValidation {
  widthFt: number;
  heightFt: number;
  widthIn: number;
  heightIn: number;
  dpi: number;
  rawPixelWidth: number;
  rawPixelHeight: number;
  finalPixelWidth: number;
  finalPixelHeight: number;
  megapixels: number;
  virtualBgBytes: number;
  naiveFullLayerBytes: number;
  previewScale: number;
  previewWidth: number;
  previewHeight: number;
  previewBytes: number;
  estJpegExportBytes: number;
  estPngExportBytes: number;
  estTiffExportBytes: number;
  isVirtualCanvas: boolean;
  isClampedToMaxPx: boolean;
  exceedsMaxFeet: boolean;
  singleCanvasExportSupported: boolean;
  workflow: WorkflowMode;
  warnings: string[];
  recommendedDpi: number | null;
}

export function validateLargeFormatDocument(
  widthVal: number,
  heightVal: number,
  unit: DimensionUnit,
  dpi: number,
  colorMode: ColorMode = 'RGB',
  maxPreviewDim = 3072,
  previewMaxPixels = 6_500_000,
  warningThresholdMp = 24
): LargeFormatValidation {
  const safeDpi = Math.max(12, Math.min(600, Number.isFinite(dpi) && dpi > 0 ? Math.round(dpi) : 72));
  const rawW = Math.max(1, Math.round(toPixels(widthVal, unit, safeDpi)));
  const rawH = Math.max(1, Math.round(toPixels(heightVal, unit, safeDpi)));
  const finalW = Math.max(16, Math.min(MAX_CANVAS_DIMENSION_PX, rawW));
  const finalH = Math.max(16, Math.min(MAX_CANVAS_DIMENSION_PX, rawH));

  const widthIn = Number((rawW / safeDpi).toFixed(2));
  const heightIn = Number((rawH / safeDpi).toFixed(2));
  const widthFt = Number((widthIn / 12).toFixed(2));
  const heightFt = Number((heightIn / 12).toFixed(2));
  const pixels = finalW * finalH;
  const megapixels = Number((pixels / 1_000_000).toFixed(1));
  const channels = colorMode === 'Grayscale' ? 2 : 4;
  const naiveFullLayerBytes = pixels * channels;
  const isVirtualCanvas = pixels > 4_000_000 || Math.max(finalW, finalH) > 4096;
  const virtualBgBytes = isVirtualCanvas ? 0 : naiveFullLayerBytes;

  const scaleByPixels = pixels <= previewMaxPixels ? 1 : Math.sqrt(previewMaxPixels / Math.max(1, pixels));
  const scaleByDim = Math.max(finalW, finalH) <= maxPreviewDim ? 1 : maxPreviewDim / Math.max(finalW, finalH);
  const previewScale = Math.max(MIN_ZOOM, Math.min(1, Math.floor(Math.min(scaleByPixels, scaleByDim) * 10000) / 10000));
  const previewWidth = Math.max(1, Math.round(finalW * previewScale));
  const previewHeight = Math.max(1, Math.round(finalH * previewScale));
  const previewBytes = previewWidth * previewHeight * 4;

  const estTiffExportBytes = pixels * 4;
  const estPngExportBytes = Math.round(pixels * 1.15);
  const estJpegExportBytes = Math.round(pixels * 0.28);

  const isClampedToMaxPx = rawW > MAX_CANVAS_DIMENSION_PX || rawH > MAX_CANVAS_DIMENSION_PX;
  const exceedsMaxFeet = widthFt > MAX_PHYSICAL_FEET || heightFt > MAX_PHYSICAL_FEET;
  const singleCanvasExportSupported =
    finalW <= BROWSER_SINGLE_CANVAS_MAX_DIM &&
    finalH <= BROWSER_SINGLE_CANVAS_MAX_DIM &&
    pixels <= BROWSER_SINGLE_CANVAS_MAX_PIXELS;

  const warnings: string[] = [];
  let recommendedDpi: number | null = null;

  if (exceedsMaxFeet) {
    warnings.push(`Physical size exceeds the configured ${MAX_PHYSICAL_FEET} ft target limit.`);
  }
  if (isClampedToMaxPx) {
    recommendedDpi = Math.max(18, Math.floor((MAX_CANVAS_DIMENSION_PX / Math.max(widthIn, heightIn))));
    warnings.push(
      `Requested ${rawW.toLocaleString()} × ${rawH.toLocaleString()} px exceeds virtual limit (${MAX_CANVAS_DIMENSION_PX.toLocaleString()} px). Try ${recommendedDpi} DPI for exact physical scale.`
    );
  }
  if (megapixels >= warningThresholdMp) {
    warnings.push(
      `Large-format document (${megapixels.toLocaleString()} MP). Virtual Canvas & 0-byte Background Fill keep editing responsive.`
    );
  }
  if (!singleCanvasExportSupported) {
    warnings.push(
      `Full-res single PNG/JPEG/TIFF exceeds browser canvas limits (${BROWSER_SINGLE_CANVAS_MAX_DIM.toLocaleString()} px). Use Strip-Based Tile Export, SVG, PDF, or .psd_d Master.`
    );
  }

  let workflow: WorkflowMode = 'standard';
  if (!singleCanvasExportSupported) workflow = 'strip-export';
  else if (isVirtualCanvas) workflow = 'virtual-tiled';

  return {
    widthFt,
    heightFt,
    widthIn,
    heightIn,
    dpi: safeDpi,
    rawPixelWidth: rawW,
    rawPixelHeight: rawH,
    finalPixelWidth: finalW,
    finalPixelHeight: finalH,
    megapixels,
    virtualBgBytes,
    naiveFullLayerBytes,
    previewScale,
    previewWidth,
    previewHeight,
    previewBytes,
    estJpegExportBytes,
    estPngExportBytes,
    estTiffExportBytes,
    isVirtualCanvas,
    isClampedToMaxPx,
    exceedsMaxFeet,
    singleCanvasExportSupported,
    workflow,
    warnings,
    recommendedDpi,
  };
}

// ---------- Multi-Resolution Pyramid & Viewport Tile Math ----------

export function computePyramidLevel(zoom: number, dpr = 1, maxLevel = 7): number {
  const effectiveScale = Math.max(MIN_ZOOM, zoom * Math.max(1, dpr));
  if (effectiveScale >= 0.85) return 0;
  const raw = Math.floor(Math.log2(1 / effectiveScale));
  return Math.max(0, Math.min(maxLevel, raw));
}

export function getPyramidLevelScale(level: number): number {
  const safe = Math.max(0, Math.min(8, Math.round(level)));
  return 1 / Math.pow(2, safe);
}

export function getPyramidLevelDimensions(
  docW: number,
  docH: number,
  level: number
): { width: number; height: number; scale: number } {
  const scale = getPyramidLevelScale(level);
  return {
    width: Math.max(1, Math.ceil(docW * scale)),
    height: Math.max(1, Math.ceil(docH * scale)),
    scale,
  };
}

export interface WorldRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PyramidTileCoord {
  key: string;
  level: number;
  tx: number;
  ty: number;
  // Coordinates in full-resolution document world pixels
  worldX: number;
  worldY: number;
  worldW: number;
  worldH: number;
  // Pixel dimensions of the rendered tile canvas at its pyramid level
  pixelW: number;
  pixelH: number;
  distToCenter: number;
}

export function computeFitZoomForViewport(
  docW: number,
  docH: number,
  availW: number,
  availH: number,
  mode: 'contain' | 'width' | 'height' = 'contain',
  padFactor = 0.92
): number {
  const safeW = Math.max(1, docW);
  const safeH = Math.max(1, docH);
  const safeAW = Math.max(120, availW);
  const safeAH = Math.max(120, availH);
  let raw: number;
  if (mode === 'width') {
    raw = (safeAW / safeW) * padFactor;
  } else if (mode === 'height') {
    raw = (safeAH / safeH) * padFactor;
  } else {
    raw = Math.min(safeAW / safeW, safeAH / safeH) * padFactor;
  }
  return Number(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, raw)).toFixed(4));
}

export function computeFitSelectionViewport(
  bounds: WorldRect,
  docW: number,
  docH: number,
  availW: number,
  availH: number,
  padFactor = 0.78
): { zoom: number; panX: number; panY: number } {
  const bw = Math.max(16, bounds.width);
  const bh = Math.max(16, bounds.height);
  const zoom = computeFitZoomForViewport(bw, bh, availW, availH, 'contain', padFactor);
  const selCx = bounds.x + bw / 2;
  const selCy = bounds.y + bh / 2;
  const panX = (docW / 2 - selCx) * zoom;
  const panY = (docH / 2 - selCy) * zoom;
  return { zoom, panX, panY };
}

export function computeVisibleWorldRect(
  docW: number,
  docH: number,
  viewportW: number,
  viewportH: number,
  zoom: number,
  panX: number,
  panY: number
): WorldRect {
  const safeZ = Math.max(MIN_ZOOM, zoom);
  const halfVisW = viewportW / 2 / safeZ;
  const halfVisH = viewportH / 2 / safeZ;
  const centerX = docW / 2 - panX / safeZ;
  const centerY = docH / 2 - panY / safeZ;
  const x0 = Math.max(0, centerX - halfVisW);
  const y0 = Math.max(0, centerY - halfVisH);
  const x1 = Math.min(docW, centerX + halfVisW);
  const y1 = Math.min(docH, centerY + halfVisH);
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

export function getVisibleTilesForViewport(
  docId: string,
  docW: number,
  docH: number,
  level: number,
  tileSize: number,
  visibleWorldRect: WorldRect,
  prefetchMarginTiles = 0
): PyramidTileCoord[] {
  if (visibleWorldRect.width <= 0 || visibleWorldRect.height <= 0) return [];
  const safeTile = Math.max(128, Math.min(1024, tileSize));
  const scale = getPyramidLevelScale(level);
  const tileWorldSpan = safeTile / scale;
  const cols = Math.max(1, Math.ceil(docW / tileWorldSpan));
  const rows = Math.max(1, Math.ceil(docH / tileWorldSpan));

  const tx0 = Math.max(0, Math.floor(visibleWorldRect.x / tileWorldSpan) - prefetchMarginTiles);
  const ty0 = Math.max(0, Math.floor(visibleWorldRect.y / tileWorldSpan) - prefetchMarginTiles);
  const tx1 = Math.min(
    cols - 1,
    Math.floor((visibleWorldRect.x + visibleWorldRect.width) / tileWorldSpan) + prefetchMarginTiles
  );
  const ty1 = Math.min(
    rows - 1,
    Math.floor((visibleWorldRect.y + visibleWorldRect.height) / tileWorldSpan) + prefetchMarginTiles
  );

  const cx = visibleWorldRect.x + visibleWorldRect.width / 2;
  const cy = visibleWorldRect.y + visibleWorldRect.height / 2;
  const out: PyramidTileCoord[] = [];

  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const worldX = tx * tileWorldSpan;
      const worldY = ty * tileWorldSpan;
      const worldW = Math.min(tileWorldSpan, docW - worldX);
      const worldH = Math.min(tileWorldSpan, docH - worldY);
      if (worldW <= 0 || worldH <= 0) continue;
      const pixelW = Math.max(1, Math.round(worldW * scale));
      const pixelH = Math.max(1, Math.round(worldH * scale));
      const tcx = worldX + worldW / 2;
      const tcy = worldY + worldH / 2;
      out.push({
        key: `${docId}:L${level}:${tx}:${ty}`,
        level,
        tx,
        ty,
        worldX,
        worldY,
        worldW,
        worldH,
        pixelW,
        pixelH,
        distToCenter: Math.hypot(tcx - cx, tcy - cy),
      });
    }
  }

  // Center-first priority so what the user is looking at sharpens immediately
  out.sort((a, b) => a.distToCenter - b.distToCenter);
  return out;
}

// ---------- LRU Tile Cache (Pure TS — Works in Node Tests & Browser) ----------

export interface CachedTileEntry<T = unknown> {
  key: string;
  docId: string;
  level: number;
  worldX: number;
  worldY: number;
  worldW: number;
  worldH: number;
  bytes: number;
  version: number;
  lastUsed: number;
  payload: T;
}

export interface TileCacheStats {
  cachedTiles: number;
  cachedBytes: number;
  budgetBytes: number;
  hitCount: number;
  missCount: number;
  hitRatePct: number;
  evictedCount: number;
  activeLevel: number;
  visibleTileCount: number;
  tileSize: number;
}

export class LargeFormatTileCache<T = unknown> {
  private entries = new Map<string, CachedTileEntry<T>>();
  private totalBytes = 0;
  private budgetBytes: number;
  private tick = 1;
  private hitCount = 0;
  private missCount = 0;
  private evictedCount = 0;
  private activeLevel = 0;
  private visibleTileCount = 0;
  private activeTileSize = 512;
  private onEvict?: (payload: T) => void;

  constructor(budgetMb = 160, onEvict?: (payload: T) => void) {
    this.budgetBytes = Math.max(8, budgetMb) * 1024 * 1024;
    this.onEvict = onEvict;
  }

  setBudgetMb(budgetMb: number) {
    this.budgetBytes = Math.max(8, Math.min(2048, budgetMb)) * 1024 * 1024;
    this.evictToBudget();
  }

  setViewportMeta(level: number, visibleTileCount: number, tileSize: number) {
    this.activeLevel = level;
    this.visibleTileCount = visibleTileCount;
    this.activeTileSize = tileSize;
  }

  get(key: string, expectedVersion: number): T | null {
    const entry = this.entries.get(key);
    if (!entry || entry.version !== expectedVersion) {
      this.missCount++;
      return null;
    }
    entry.lastUsed = this.tick++;
    this.hitCount++;
    return entry.payload;
  }

  set(entry: Omit<CachedTileEntry<T>, 'lastUsed'>) {
    const prev = this.entries.get(entry.key);
    if (prev) {
      this.totalBytes -= prev.bytes;
      if (this.onEvict && prev.payload !== entry.payload) {
        this.onEvict(prev.payload);
      }
      this.entries.delete(entry.key);
    }
    const stored: CachedTileEntry<T> = { ...entry, lastUsed: this.tick++ };
    this.entries.set(entry.key, stored);
    this.totalBytes += stored.bytes;
    this.evictToBudget();
  }

  invalidateRect(docId: string, rect: WorldRect): number {
    const rRight = rect.x + rect.width;
    const rBottom = rect.y + rect.height;
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.docId !== docId) continue;
      const eRight = entry.worldX + entry.worldW;
      const eBottom = entry.worldY + entry.worldH;
      const overlaps =
        entry.worldX < rRight &&
        eRight > rect.x &&
        entry.worldY < rBottom &&
        eBottom > rect.y;
      if (overlaps) {
        this.totalBytes -= entry.bytes;
        if (this.onEvict) this.onEvict(entry.payload);
        this.entries.delete(key);
        removed++;
      }
    }
    return removed;
  }

  invalidateDocument(docId: string): number {
    let freed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.docId === docId) {
        freed += entry.bytes;
        this.totalBytes -= entry.bytes;
        if (this.onEvict) this.onEvict(entry.payload);
        this.entries.delete(key);
      }
    }
    return freed;
  }

  clear(): number {
    const freed = this.totalBytes;
    if (this.onEvict) {
      for (const entry of this.entries.values()) this.onEvict(entry.payload);
    }
    this.entries.clear();
    this.totalBytes = 0;
    return freed;
  }

  private evictToBudget() {
    if (this.totalBytes <= this.budgetBytes) return;
    const sorted = Array.from(this.entries.values()).sort((a, b) => a.lastUsed - b.lastUsed);
    for (const entry of sorted) {
      if (this.totalBytes <= this.budgetBytes) break;
      this.totalBytes -= entry.bytes;
      if (this.onEvict) this.onEvict(entry.payload);
      this.entries.delete(entry.key);
      this.evictedCount++;
    }
  }

  getStats(): TileCacheStats {
    const total = this.hitCount + this.missCount;
    return {
      cachedTiles: this.entries.size,
      cachedBytes: Math.max(0, this.totalBytes),
      budgetBytes: this.budgetBytes,
      hitCount: this.hitCount,
      missCount: this.missCount,
      hitRatePct: total > 0 ? Math.round((this.hitCount / total) * 100) : 0,
      evictedCount: this.evictedCount,
      activeLevel: this.activeLevel,
      visibleTileCount: this.visibleTileCount,
      tileSize: this.activeTileSize,
    };
  }
}

export const pyramidTileCache = new LargeFormatTileCache<HTMLCanvasElement>(160, (canvas) => {
  if (typeof HTMLCanvasElement !== 'undefined' && canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
});

// ---------- Strip / Tile Export Planner ----------

export interface ExportStripPlan {
  index: number;
  total: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rowIdx: number;
  colIdx: number;
  rows: number;
  cols: number;
}

export function planExportStrips(
  docW: number,
  docH: number,
  maxTileDim = 4096,
  maxTilePixels = 4_194_304
): ExportStripPlan[] {
  const safeW = Math.max(1, Math.round(docW));
  const safeH = Math.max(1, Math.round(docH));
  const tileW = Math.min(safeW, Math.max(256, maxTileDim));
  const maxRowsForBudget = Math.max(128, Math.floor(maxTilePixels / tileW));
  const tileH = Math.min(safeH, maxTileDim, maxRowsForBudget);

  const cols = Math.max(1, Math.ceil(safeW / tileW));
  const rows = Math.max(1, Math.ceil(safeH / tileH));
  const total = cols * rows;
  const strips: ExportStripPlan[] = [];

  let index = 0;
  for (let rowIdx = 0; rowIdx < rows; rowIdx++) {
    const y = rowIdx * tileH;
    const height = Math.min(tileH, safeH - y);
    for (let colIdx = 0; colIdx < cols; colIdx++) {
      const x = colIdx * tileW;
      const width = Math.min(tileW, safeW - x);
      strips.push({ index: index++, total, x, y, width, height, rowIdx, colIdx, rows, cols });
    }
  }
  return strips;
}

export function assessFormatExportFeasibility(
  docW: number,
  docH: number,
  dpi: number,
  format: 'png' | 'jpg' | 'webp' | 'bmp' | 'tiff' | 'bigtiff' | 'svg' | 'pdf' | 'pdf-unmerged' | 'psd' | 'psd_d' | 'psdl'
): {
  mode: 'single' | 'strip-tiles' | 'virtual-master';
  singleSupported: boolean;
  message: string;
} {
  if (format === 'psd_d' || format === 'psdl') {
    return {
      mode: 'virtual-master',
      singleSupported: true,
      message:
        format === 'psdl'
          ? 'Tiled PSDL container stores 512×512 CRC32-verified pixel tiles + separate editable layers, masks, effects & text.'
          : 'Saves exact virtual dimensions, DPI, layers, shapes, text, and images with zero downscaling.',
    };
  }
  if (format === 'bigtiff') {
    return {
      mode: 'virtual-master',
      singleSupported: true,
      message: 'BigTIFF (64-bit offsets/IFDs) supports multi-GB & tiled documents while embedding Photoshop D layers cleanly.',
    };
  }
  if (format === 'svg') {
    return {
      mode: 'virtual-master',
      singleSupported: true,
      message: 'Vector SVG preserves exact physical scale at infinite print resolution.',
    };
  }
  const pixels = docW * docH;
  const singleSupported =
    docW <= BROWSER_SINGLE_CANVAS_MAX_DIM &&
    docH <= BROWSER_SINGLE_CANVAS_MAX_DIM &&
    pixels <= BROWSER_SINGLE_CANVAS_MAX_PIXELS;

  if (format === 'pdf' || format === 'pdf-unmerged') {
    const wIn = docW / Math.max(1, dpi);
    const hIn = docH / Math.max(1, dpi);
    const exceedsPdf200In = wIn > 200 || hIn > 200;
    return {
      mode: singleSupported ? 'single' : 'strip-tiles',
      singleSupported: true,
      message: exceedsPdf200In
        ? `PDF 1.7 caps page boxes at 200 in (${(wIn / 12).toFixed(1)}×${(hIn / 12).toFixed(1)} ft will use print scale factor documented in filename/metadata).`
        : 'Exports print-ready PDF matching exact physical dimensions.',
    };
  }

  if (singleSupported) {
    return {
      mode: 'single',
      singleSupported: true,
      message: `Full-resolution ${docW.toLocaleString()} × ${docH.toLocaleString()} px single-file export supported.`,
    };
  }

  const strips = planExportStrips(docW, docH, 4096, 8_388_608);
  return {
    mode: 'strip-tiles',
    singleSupported: false,
    message: `${docW.toLocaleString()} × ${docH.toLocaleString()} px exceeds browser single-file encoder limits. Use BigTIFF / Tiled .psdl / Strip Tiles (${strips.length} exact-resolution ${strips[0].width}×${strips[0].height}px tiles with zero silent downscaling) or .psd_d / SVG master.`,
  };
}
