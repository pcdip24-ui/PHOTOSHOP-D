import {
  BlendMode,
  DocumentState,
  Layer,
  LayerTransform,
  PatternPresetId,
  PixelBuffer,
  SelectionMask,
  ShapeData,
  TextData,
  VectorPath,
} from './types';
import { applyAdjustmentToBuffer } from './adjustments';
import { clampByte, hexToRgb, simulateCmykGamutPacked } from './color';
import { applyLayerStylesToBuffer, hasActiveLayerStyles } from './layerStyles';
import {
  buildFontString,
  formatTextForRender,
  sampleVectorPathArcLength,
  warpTextBuffer,
} from './textWarp';
import { rasterizeVectorMaskToAlpha } from './cropAndVector';
import { canUseTranslationInvariantCache, computeLayerStylePadding } from './nudge';
import { getCustomShapeById } from './customShapes';
import { cloneLayersStructural, cloneStylesFast } from './historyManager';
import { perfMetrics } from './performanceEngine';
import { gpuColorProcessor } from './webglCompositor';

function drawPatternFillOnContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pattern: PatternPresetId = 'diagonal',
  scale = 100
): void {
  const tile = document.createElement('canvas');
  const size = Math.max(8, Math.round((24 * scale) / 100));
  tile.width = size;
  tile.height = size;
  const pCtx = tile.getContext('2d');
  if (!pCtx) return;

  if (pattern === 'checker') {
    const half = size / 2;
    pCtx.fillStyle = '#e5e7eb';
    pCtx.fillRect(0, 0, size, size);
    pCtx.fillStyle = '#9ca3af';
    pCtx.fillRect(0, 0, half, half);
    pCtx.fillRect(half, half, half, half);
  } else if (pattern === 'dots') {
    pCtx.fillStyle = '#1e293b';
    pCtx.fillRect(0, 0, size, size);
    pCtx.fillStyle = '#94a3b8';
    pCtx.beginPath();
    pCtx.arc(size / 2, size / 2, Math.max(2, size * 0.22), 0, Math.PI * 2);
    pCtx.fill();
  } else if (pattern === 'grid') {
    pCtx.fillStyle = '#0f172a';
    pCtx.fillRect(0, 0, size, size);
    pCtx.strokeStyle = '#475569';
    pCtx.lineWidth = 1;
    pCtx.strokeRect(0.5, 0.5, size, size);
  } else if (pattern === 'carbon') {
    pCtx.fillStyle = '#18181b';
    pCtx.fillRect(0, 0, size, size);
    pCtx.fillStyle = '#27272a';
    pCtx.fillRect(0, 0, size / 2, size / 2);
    pCtx.fillStyle = '#3f3f46';
    pCtx.fillRect(size / 2, size / 2, size / 2, size / 2);
  } else if (pattern === 'waves') {
    pCtx.fillStyle = '#0f172a';
    pCtx.fillRect(0, 0, size, size);
    pCtx.strokeStyle = '#38bdf8';
    pCtx.lineWidth = 2;
    pCtx.beginPath();
    pCtx.moveTo(0, size / 2);
    pCtx.quadraticCurveTo(size / 4, 0, size / 2, size / 2);
    pCtx.quadraticCurveTo((size * 3) / 4, size, size, size / 2);
    pCtx.stroke();
  } else {
    pCtx.fillStyle = '#1e293b';
    pCtx.fillRect(0, 0, size, size);
    pCtx.strokeStyle = '#64748b';
    pCtx.lineWidth = Math.max(1, size * 0.12);
    pCtx.beginPath();
    pCtx.moveTo(0, size);
    pCtx.lineTo(size, 0);
    pCtx.stroke();
  }

  const pat = ctx.createPattern(tile, 'repeat');
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, width, height);
  }
}

// Cached offscreen canvases & ImageData wrappers per PixelBuffer to avoid per-frame DOM allocations & array copies
const bufferCanvasCache = new WeakMap<PixelBuffer, HTMLCanvasElement>();
const bufferImageDataCache = new WeakMap<PixelBuffer, ImageData>();
const bufferVersionCache = new WeakMap<PixelBuffer, number>();
const bufferContentBoundsCache = new WeakMap<
  PixelBuffer,
  { version: number; bounds: { x: number; y: number; width: number; height: number } | null }
>();
let _textMeasureCanvas: HTMLCanvasElement | null = null;
interface CachedLayerCanvasEntry {
  sig: string;
  canvas: HTMLCanvasElement;
  drawOffsetX: number;
  drawOffsetY: number;
  boxScale: number;
  docBoxW: number;
  docBoxH: number;
  translateCached: boolean;
  bytes: number;
  lastUsed: number;
}
const styledLayerCanvasCache = new Map<string, CachedLayerCanvasEntry>();
let styledLayerCacheBytes = 0;
let styledCacheTick = 1;
const warpedTextCanvasCache = new Map<string, HTMLCanvasElement>();
const maskAlphaCanvasCache = new WeakMap<PixelBuffer, { version: number; canvas: HTMLCanvasElement }>();
const vectorMaskAlphaCanvasCache = new Map<string, HTMLCanvasElement>();
const objIdentityMap = new WeakMap<object, number>();
let nextObjIdentityId = 1;
let _scratchLayerCanvas: HTMLCanvasElement | null = null;

function setStyledCacheEntry(layerId: string, entry: CachedLayerCanvasEntry): void {
  const prev = styledLayerCanvasCache.get(layerId);
  if (prev) {
    styledLayerCacheBytes -= prev.bytes;
    styledLayerCanvasCache.delete(layerId);
  }
  styledLayerCanvasCache.set(layerId, entry);
  styledLayerCacheBytes += entry.bytes;

  const snap = perfMetrics.getSnapshot();
  const maxEntries = snap.budget.maxCachedLayers;
  const maxBytes = snap.budget.maxCacheBytesMb * 1024 * 1024;
  while (
    styledLayerCanvasCache.size > 1 &&
    (styledLayerCanvasCache.size > maxEntries || styledLayerCacheBytes > maxBytes)
  ) {
    // Evict least-recently-used entry instead of wiping the whole cache
    let oldestKey: string | null = null;
    let oldestTick = Infinity;
    for (const [k, v] of styledLayerCanvasCache.entries()) {
      if (k !== layerId && v.lastUsed < oldestTick) {
        oldestTick = v.lastUsed;
        oldestKey = k;
      }
    }
    if (!oldestKey) break;
    const evicted = styledLayerCanvasCache.get(oldestKey);
    if (evicted) {
      styledLayerCacheBytes = Math.max(0, styledLayerCacheBytes - evicted.bytes);
      evicted.canvas.width = 0;
      evicted.canvas.height = 0;
    }
    styledLayerCanvasCache.delete(oldestKey);
  }
  perfMetrics.recordCacheStats(styledLayerCanvasCache.size, styledLayerCacheBytes);
}

export function clearCompositorCaches(): number {
  let freed = styledLayerCacheBytes;
  for (const entry of styledLayerCanvasCache.values()) {
    entry.canvas.width = 0;
    entry.canvas.height = 0;
  }
  styledLayerCanvasCache.clear();
  styledLayerCacheBytes = 0;

  for (const c of warpedTextCanvasCache.values()) {
    freed += c.width * c.height * 4;
    c.width = 0;
    c.height = 0;
  }
  warpedTextCanvasCache.clear();

  for (const c of vectorMaskAlphaCanvasCache.values()) {
    freed += c.width * c.height * 4;
    c.width = 0;
    c.height = 0;
  }
  vectorMaskAlphaCanvasCache.clear();

  if (_scratchLayerCanvas) {
    freed += _scratchLayerCanvas.width * _scratchLayerCanvas.height * 4;
    _scratchLayerCanvas.width = 0;
    _scratchLayerCanvas.height = 0;
    _scratchLayerCanvas = null;
  }
  if (_dragBelowCanvas) {
    freed += _dragBelowCanvas.width * _dragBelowCanvas.height * 4;
    _dragBelowCanvas.width = 0;
    _dragBelowCanvas.height = 0;
    _dragBelowCanvas = null;
  }
  if (_dragAboveCanvas) {
    freed += _dragAboveCanvas.width * _dragAboveCanvas.height * 4;
    _dragAboveCanvas.width = 0;
    _dragAboveCanvas.height = 0;
    _dragAboveCanvas = null;
  }
  if (_dragMovingCanvas) {
    freed += _dragMovingCanvas.width * _dragMovingCanvas.height * 4;
    _dragMovingCanvas.width = 0;
    _dragMovingCanvas.height = 0;
    _dragMovingCanvas = null;
  }
  if (_dragProxyCanvas) {
    freed += _dragProxyCanvas.width * _dragProxyCanvas.height * 4;
    _dragProxyCanvas.width = 0;
    _dragProxyCanvas.height = 0;
    _dragProxyCanvas = null;
  }
  _lastDragBelowSig = '';
  _lastDragAboveSig = '';
  gpuColorProcessor.dispose();
  perfMetrics.recordCacheStats(0, 0);
  return freed;
}

perfMetrics.registerCleanupHook(clearCompositorCaches);

function getObjectIdentityId(obj: object | undefined | null): number {
  if (!obj) return 0;
  let id = objIdentityMap.get(obj);
  if (id === undefined) {
    id = nextObjIdentityId++;
    objIdentityMap.set(obj, id);
  }
  return id;
}

function getScratchLayerCanvas(width: number, height: number): HTMLCanvasElement {
  if (!_scratchLayerCanvas) {
    _scratchLayerCanvas = document.createElement('canvas');
  }
  if (_scratchLayerCanvas.width !== width) _scratchLayerCanvas.width = width;
  if (_scratchLayerCanvas.height !== height) _scratchLayerCanvas.height = height;
  return _scratchLayerCanvas;
}

function getReusableImageData(ctx: CanvasRenderingContext2D, buf: PixelBuffer): ImageData {
  let img = bufferImageDataCache.get(buf);
  if (!img || img.width !== buf.width || img.height !== buf.height) {
    img = ctx.createImageData(buf.width, buf.height);
    bufferImageDataCache.set(buf, img);
  }
  img.data.set(buf.data);
  return img;
}

export function markPixelBufferDirty(
  buf: PixelBuffer,
  dirtyRect?: { x: number; y: number; width: number; height: number }
): void {
  const prev = bufferVersionCache.get(buf) ?? 0;
  bufferVersionCache.set(buf, prev + 1);
  const cached = bufferCanvasCache.get(buf);
  if (cached) {
    const dimChanged = cached.width !== buf.width || cached.height !== buf.height;
    if (cached.width !== buf.width) cached.width = buf.width;
    if (cached.height !== buf.height) cached.height = buf.height;
    const ctx = cached.getContext('2d');
    if (ctx) {
      let img = bufferImageDataCache.get(buf);
      if (dirtyRect && !dimChanged && img && img.width === buf.width && img.height === buf.height) {
        const dx = Math.max(0, Math.floor(dirtyRect.x));
        const dy = Math.max(0, Math.floor(dirtyRect.y));
        const dx2 = Math.min(buf.width, Math.ceil(dirtyRect.x + dirtyRect.width));
        const dy2 = Math.min(buf.height, Math.ceil(dirtyRect.y + dirtyRect.height));
        const dw = dx2 - dx;
        const dh = dy2 - dy;
        if (dw > 0 && dh > 0) {
          const src = buf.data;
          const dst = img.data;
          const stride = buf.width * 4;
          const rowBytes = dw * 4;
          const colOffset = dx * 4;
          for (let row = dy; row < dy2; row++) {
            const start = row * stride + colOffset;
            dst.set(src.subarray(start, start + rowBytes), start);
          }
          ctx.putImageData(img, 0, 0, dx, dy, dw, dh);
          return;
        }
      }
      ctx.putImageData(getReusableImageData(ctx, buf), 0, 0);
    }
  }
}

function getCachedCanvasForBuffer(buf: PixelBuffer): HTMLCanvasElement {
  let cached = bufferCanvasCache.get(buf);
  if (!cached) {
    cached = document.createElement('canvas');
    cached.width = buf.width;
    cached.height = buf.height;
    const ctx = cached.getContext('2d');
    if (ctx) {
      ctx.putImageData(getReusableImageData(ctx, buf), 0, 0);
    }
    bufferCanvasCache.set(buf, cached);
  }
  return cached;
}

export function createPixelBuffer(width: number, height: number, fillHex?: string): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  if (fillHex) {
    const rgb = hexToRgb(fillHex);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = rgb.r;
      data[i + 1] = rgb.g;
      data[i + 2] = rgb.b;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

export function clonePixelBuffer(buf: PixelBuffer): PixelBuffer {
  return {
    width: buf.width,
    height: buf.height,
    data: new Uint8ClampedArray(buf.data),
  };
}

export function defaultTransform(): LayerTransform {
  return {
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    skewX: 0,
    skewY: 0,
    flipH: false,
    flipV: false,
  };
}

export function cloneLayer(layer: Layer): Layer {
  return {
    ...layer,
    transform: { ...layer.transform },
    pixels: layer.pixels ? clonePixelBuffer(layer.pixels) : undefined,
    mask: layer.mask ? clonePixelBuffer(layer.mask) : undefined,
    vectorMask: layer.vectorMask ? layer.vectorMask.map((p) => ({ ...p })) : undefined,
    text: layer.text ? { ...layer.text } : undefined,
    shape: layer.shape
      ? {
          ...layer.shape,
          points: layer.shape.points ? layer.shape.points.map((p) => ({ ...p })) : undefined,
        }
      : undefined,
    adjustment: layer.adjustment ? { ...layer.adjustment, curvePoints: layer.adjustment.curvePoints?.map((p) => ({ ...p })) } : undefined,
    fill: layer.fill ? { ...layer.fill } : undefined,
    styles: cloneStylesFast(layer.styles),
    smartSource: layer.smartSource
      ? {
          ...layer.smartSource,
          pixels: clonePixelBuffer(layer.smartSource.pixels),
        }
      : undefined,
  };
}

export function cloneLayers(layers: Layer[]): Layer[] {
  return layers.map(cloneLayer);
}

// Lightweight structural-sharing history snapshot: avoids cloning multi-MB immutable PixelBuffers on every history step
export function cloneLayersForHistory(layers: Layer[]): Layer[] {
  return cloneLayersStructural(layers);
}

export function mapBlendMode(mode: BlendMode): GlobalCompositeOperation {
  switch (mode) {
    case 'normal':
      return 'source-over';
    case 'multiply':
    case 'screen':
    case 'overlay':
    case 'darken':
    case 'lighten':
    case 'color-dodge':
    case 'color-burn':
    case 'hard-light':
    case 'soft-light':
    case 'difference':
    case 'exclusion':
    case 'hue':
    case 'saturation':
    case 'color':
    case 'luminosity':
      return mode;
    default:
      return 'source-over';
  }
}

export function createWhiteMask(width: number, height: number): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  return { width, height, data };
}

/**
 * Create an Adobe Photoshop–style grayscale layer mask:
 * - No selection, invert=false → Reveal All (solid white)
 * - No selection, invert=true  → Hide All (solid black, Alt+Click)
 * - Active selection, invert=false → Reveal Selection (white inside, black outside)
 * - Active selection, invert=true  → Hide Selection (black inside, white outside)
 */
export function createLayerMask(
  width: number,
  height: number,
  selection?: SelectionMask | null,
  invert = false
): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  if (!selection || selection.width !== width || selection.height !== height) {
    const val = invert ? 0 : 255;
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      data[p] = val;
      data[p + 1] = val;
      data[p + 2] = val;
      data[p + 3] = 255;
    }
    return { width, height, data };
  }
  const sel = selection.data;
  for (let i = 0; i < width * height; i++) {
    const val = invert ? 255 - sel[i] : sel[i];
    const p = i * 4;
    data[p] = val;
    data[p + 1] = val;
    data[p + 2] = val;
    data[p + 3] = 255;
  }
  return { width, height, data };
}

/** Render a live grayscale preview thumbnail for a layer mask buffer. */
export function renderMaskThumbnail(mask: PixelBuffer, target: HTMLCanvasElement): void {
  const ctx = target.getContext('2d');
  if (!ctx) return;
  const tw = target.width;
  const th = target.height;
  ctx.clearRect(0, 0, tw, th);
  const img = ctx.createImageData(tw, th);
  const dst = img.data;
  const src = mask.data;
  const sw = mask.width;
  const sh = mask.height;
  for (let y = 0; y < th; y++) {
    const sy = Math.min(sh - 1, Math.floor((y / Math.max(1, th)) * sh));
    for (let x = 0; x < tw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x / Math.max(1, tw)) * sw));
      const v = src[(sy * sw + sx) * 4];
      const p = (y * tw + x) * 4;
      dst[p] = v;
      dst[p + 1] = v;
      dst[p + 2] = v;
      dst[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function getMaskAlphaCanvas(mask: PixelBuffer): HTMLCanvasElement {
  const ver = bufferVersionCache.get(mask) ?? 0;
  const cached = maskAlphaCanvasCache.get(mask);
  if (cached && cached.version === ver && cached.canvas.width === mask.width && cached.canvas.height === mask.height) {
    return cached.canvas;
  }
  const c = cached?.canvas ?? document.createElement('canvas');
  if (c.width !== mask.width) c.width = mask.width;
  if (c.height !== mask.height) c.height = mask.height;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(mask.width, mask.height);
  const dst = img.data;
  const src = mask.data;
  const total = mask.width * mask.height;
  for (let p = 0; p < total; p++) {
    const k = p * 4;
    dst[k] = 255;
    dst[k + 1] = 255;
    dst[k + 2] = 255;
    dst[k + 3] = src[k];
  }
  ctx.putImageData(img, 0, 0);
  maskAlphaCanvasCache.set(mask, { version: ver, canvas: c });
  return c;
}

function applyMaskToCanvas(
  ctx: CanvasRenderingContext2D,
  mask: PixelBuffer,
  width: number,
  height: number
): void {
  const alphaCanvas = getMaskAlphaCanvas(mask);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(alphaCanvas, 0, 0, mask.width, mask.height, 0, 0, width, height);
  ctx.restore();
}

function applyVectorMaskToCanvas(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  width: number,
  height: number
): void {
  if (!layer.vectorMask || layer.vectorMask.length < 3 || layer.vectorMaskEnabled === false) return;
  const closed = layer.vectorMaskClosed !== false;
  const inverted = Boolean(layer.vectorMaskInverted);
  const feather = layer.vectorMaskFeather ?? 0;
  const key = `${getObjectIdentityId(layer.vectorMask)}|${width}x${height}|${closed ? 1 : 0}|${inverted ? 1 : 0}|${feather}`;
  let alphaCanvas = vectorMaskAlphaCanvasCache.get(key);
  if (!alphaCanvas) {
    const alpha = rasterizeVectorMaskToAlpha(width, height, layer.vectorMask, closed, inverted, feather);
    alphaCanvas = document.createElement('canvas');
    alphaCanvas.width = width;
    alphaCanvas.height = height;
    const aCtx = alphaCanvas.getContext('2d')!;
    const img = aCtx.createImageData(width, height);
    const dst = img.data;
    const total = width * height;
    for (let p = 0; p < total; p++) {
      const k = p * 4;
      dst[k] = 255;
      dst[k + 1] = 255;
      dst[k + 2] = 255;
      dst[k + 3] = alpha[p];
    }
    aCtx.putImageData(img, 0, 0);
    if (vectorMaskAlphaCanvasCache.size >= 48) {
      const oldest = vectorMaskAlphaCanvasCache.keys().next().value;
      if (oldest !== undefined) vectorMaskAlphaCanvasCache.delete(oldest);
    }
    vectorMaskAlphaCanvasCache.set(key, alphaCanvas);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(alphaCanvas, 0, 0);
  ctx.restore();
}

function drawShapeOnContext(ctx: CanvasRenderingContext2D, shape: ShapeData): void {
  const { kind, width, height, cornerRadius, sides = 5, points, closed } = shape;

  // Custom Shape Tool vector library (Star, Arrow, T-Shape, Heart, Double Round, etc.)
  if (kind === 'custom' && (!points || points.length === 0)) {
    const preset = getCustomShapeById(shape.customShapeId);
    const svgPath = shape.customShapePath || preset.svgPath;
    const fillRule: CanvasFillRule = shape.customShapeFillRule ?? preset.fillRule ?? 'evenodd';
    const sx = Math.max(0.01, Math.abs(width) / 100);
    const sy = Math.max(0.01, Math.abs(height) / 100);
    const tx = width < 0 ? width : 0;
    const ty = height < 0 ? height : 0;

    if (typeof Path2D !== 'undefined' && typeof DOMMatrix !== 'undefined') {
      const basePath = new Path2D(svgPath);
      const scaledPath = new Path2D();
      const mat = new DOMMatrix();
      mat.translateSelf(tx, ty);
      mat.scaleSelf(sx, sy);
      scaledPath.addPath(basePath, mat);

      if (shape.fillOpacity > 0) {
        ctx.save();
        ctx.globalAlpha *= shape.fillOpacity / 100;
        ctx.fillStyle = shape.fillColor;
        ctx.fill(scaledPath, fillRule);
        ctx.restore();
      }
      if (shape.strokeWidth > 0) {
        ctx.save();
        ctx.strokeStyle = shape.strokeColor;
        ctx.lineWidth = shape.strokeWidth;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(scaledPath);
        ctx.restore();
      }
      return;
    }

    // Fallback path if DOMMatrix is unavailable
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(sx, sy);
    if (typeof Path2D !== 'undefined') {
      const p = new Path2D(svgPath);
      if (shape.fillOpacity > 0) {
        ctx.globalAlpha *= shape.fillOpacity / 100;
        ctx.fillStyle = shape.fillColor;
        ctx.fill(p, fillRule);
      }
      if (shape.strokeWidth > 0) {
        ctx.strokeStyle = shape.strokeColor;
        ctx.lineWidth = shape.strokeWidth / Math.max(0.01, Math.sqrt(sx * sy));
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(p);
      }
    }
    ctx.restore();
    return;
  }

  ctx.beginPath();

  if (points && points.length > 0) {
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      ctx.bezierCurveTo(prev.outX, prev.outY, curr.inX, curr.inY, curr.x, curr.y);
    }
    if (closed && points.length > 2) {
      const last = points[points.length - 1];
      const first = points[0];
      ctx.bezierCurveTo(last.outX, last.outY, first.inX, first.inY, first.x, first.y);
      ctx.closePath();
    }
  } else if (kind === 'rectangle') {
    ctx.rect(0, 0, width, height);
  } else if (kind === 'rounded-rect') {
    const r = Math.min(cornerRadius, width / 2, height / 2);
    ctx.roundRect(0, 0, width, height, r);
  } else if (kind === 'ellipse') {
    ctx.ellipse(width / 2, height / 2, Math.abs(width) / 2, Math.abs(height) / 2, 0, 0, Math.PI * 2);
  } else if (kind === 'polygon' || kind === 'star') {
    const cx = width / 2;
    const cy = height / 2;
    const rx = Math.abs(width) / 2;
    const ry = Math.abs(height) / 2;
    const count = kind === 'star' ? sides * 2 : sides;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
      const mul = kind === 'star' && i % 2 === 1 ? 0.45 : 1;
      const px = cx + Math.cos(angle) * rx * mul;
      const py = cy + Math.sin(angle) * ry * mul;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  } else if (kind === 'line') {
    ctx.moveTo(0, 0);
    ctx.lineTo(width, height);
  } else if (kind === 'arrow') {
    const headLen = Math.min(40, Math.hypot(width, height) * 0.3);
    const angle = Math.atan2(height, width);
    ctx.moveTo(0, 0);
    ctx.lineTo(width, height);
    ctx.moveTo(width, height);
    ctx.lineTo(width - headLen * Math.cos(angle - Math.PI / 6), height - headLen * Math.sin(angle - Math.PI / 6));
    ctx.moveTo(width, height);
    ctx.lineTo(width - headLen * Math.cos(angle + Math.PI / 6), height - headLen * Math.sin(angle + Math.PI / 6));
  }

  if (kind !== 'line' && kind !== 'arrow' && shape.fillOpacity > 0) {
    ctx.save();
    ctx.globalAlpha *= shape.fillOpacity / 100;
    ctx.fillStyle = shape.fillColor;
    ctx.fill();
    ctx.restore();
  }
  if (shape.strokeWidth > 0) {
    ctx.strokeStyle = shape.strokeColor;
    ctx.lineWidth = shape.strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

let textWarpScratchCanvas: HTMLCanvasElement | null = null;

const _indicViramaOrJoinRe = /[\u09CD\u094D\u09BC\u200D]/;
const _indicDependentMarkRe = /[\u0981-\u0983\u09BC\u09BE-\u09CD\u09D7\u09E2\u09E3\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962\u0963\u200C\u200D\uFE00-\uFE0F]/;
const _graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof (Intl as unknown as { Segmenter?: unknown }).Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/**
 * Segment text into visually indivisible shaped clusters (graphemes + Indic virama conjuncts
 * such as Bengali ক্ষ, প্র, ক্র, স্ত্র and Devanagari क्ष, त्र, ज्ञ) so tracking/vertical/path
 * never splits a conjunct ligature or vowel sign.
 */
export function segmentShapedClusters(text: string): string[] {
  if (!text) return [];
  const rawGraphemes = _graphemeSegmenter
    ? Array.from(_graphemeSegmenter.segment(text), (s) => s.segment)
    : Array.from(text);
  const clusters: string[] = [];
  for (let i = 0; i < rawGraphemes.length; i++) {
    const g = rawGraphemes[i];
    if (clusters.length > 0) {
      const prev = clusters[clusters.length - 1];
      const prevEndsWithVirama = _indicViramaOrJoinRe.test(prev[prev.length - 1] ?? '');
      const startsWithMark = _indicDependentMarkRe.test(g[0] ?? '');
      if (prevEndsWithVirama || startsWithMark) {
        clusters[clusters.length - 1] = prev + g;
        continue;
      }
    }
    clusters.push(g);
  }
  return clusters;
}

function measureFormattedTextWidth(ctx: CanvasRenderingContext2D, line: string, charGap: number, opticalKerning: boolean, fontSize: number): number {
  if (charGap === 0 && !opticalKerning) {
    return ctx.measureText(line).width;
  }
  const chs = segmentShapedClusters(line);
  if (chs.length === 0) return 0;
  const getShift = (prev: string, cur: string): number => {
    if (!opticalKerning) return 0;
    const tightPairs = ['AV', 'AW', 'AY', 'AT', 'VA', 'WA', 'YA', 'TA', 'To', 'Tr', 'LT', 'LV', 'LY', 'P.', 'F.', 'T.'];
    return tightPairs.includes(prev + cur) ? -fontSize * 0.055 : 0;
  };
  let total = 0;
  for (let idx = 0; idx < chs.length; idx++) {
    const c = chs[idx];
    total += ctx.measureText(c).width + getShift(idx > 0 ? chs[idx - 1] : '', c);
    if (idx < chs.length - 1) total += charGap;
  }
  return Math.max(0, total);
}

function renderUnwarpedTextInternal(
  ctx: CanvasRenderingContext2D,
  textData: TextData
): void {
  const {
    text,
    underline,
    strikethrough = false,
    letterSpacing,
    lineHeight,
    align,
    orientation,
    color,
    gradientEnabled,
    gradientColor2,
    outlineColor,
    outlineWidth,
    shadowColor,
    shadowBlur,
    shadowOffsetX,
    shadowOffsetY,
    fontSize,
    scaleX = 100,
    scaleY = 100,
    baselineShift = 0,
  } = textData;

  const formatted = formatTextForRender(text, textData);
  const lines = formatted.split('\n');
  const stepY = fontSize * lineHeight;
  const hScale = Math.max(0.2, scaleX / 100);
  const vScale = Math.max(0.2, scaleY / 100);

  ctx.save();
  ctx.font = buildFontString(textData);
  ctx.textBaseline = 'top';
  ctx.textAlign = align;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (shadowColor && (shadowBlur || shadowOffsetX || shadowOffsetY)) {
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = shadowBlur ?? 0;
    ctx.shadowOffsetX = shadowOffsetX ?? 0;
    ctx.shadowOffsetY = shadowOffsetY ?? 0;
  }

  let fillStyle: string | CanvasGradient = color;
  if (gradientEnabled && gradientColor2) {
    const gradH =
      orientation === 'vertical'
        ? Math.max(fontSize, Math.max(1, ...lines.map((ln) => segmentShapedClusters(ln).length)) * (fontSize * 1.08 + letterSpacing))
        : Math.max(fontSize, lines.length * stepY);
    const grad = ctx.createLinearGradient(0, -baselineShift, 0, gradH - baselineShift);
    grad.addColorStop(0, color);
    grad.addColorStop(1, gradientColor2);
    fillStyle = grad;
  }
  ctx.fillStyle = fillStyle;

  const scriptOffsetY = textData.superscript ? -fontSize * 0.24 : textData.subscript ? fontSize * 0.28 : 0;
  ctx.translate(0, -baselineShift + scriptOffsetY);
  ctx.scale(hScale, vScale);

  if (orientation === 'vertical') {
    const colStep = fontSize * 1.25;
    lines.forEach((line, colIdx) => {
      const colX = colIdx * colStep;
      const chars = segmentShapedClusters(line);
      let cursorY = 0;
      chars.forEach((ch) => {
        ctx.save();
        ctx.textAlign = 'center';
        if (outlineWidth && outlineWidth > 0 && outlineColor) {
          ctx.strokeStyle = outlineColor;
          ctx.lineWidth = outlineWidth;
          ctx.strokeText(ch, colX + fontSize * 0.5, cursorY);
        }
        ctx.fillText(ch, colX + fontSize * 0.5, cursorY);
        ctx.restore();
        cursorY += fontSize * 1.05 + letterSpacing;
      });
      if (underline && chars.length > 0) {
        ctx.fillRect(colX + fontSize * 1.02, 0, Math.max(1.5, fontSize * 0.07), cursorY);
      }
      if (strikethrough && chars.length > 0) {
        ctx.fillRect(colX + fontSize * 0.48, 0, Math.max(1.5, fontSize * 0.07), cursorY);
      }
    });
    ctx.restore();
    return;
  }

  const kerningPx = ((textData.kerning ?? 0) / 1000) * fontSize;
  const charGap = letterSpacing + kerningPx;
  const pBefore = textData.paragraphSpacingBefore ?? 0;
  const pAfter = textData.paragraphSpacingAfter ?? 0;
  const firstIndent = textData.firstLineIndent ?? 0;
  const indentLeft = textData.indentLeft ?? 0;
  const indentRight = textData.indentRight ?? 0;
  const pJustify = textData.paragraphJustify ?? 'none';
  const aaMode = textData.antiAlias ?? 'smooth';
  const opticalKerning = textData.kerningMode === 'optical';
  const getOpticalPairShift = (prev: string, cur: string): number => {
    if (!opticalKerning) return 0;
    const tightPairs = ['AV', 'AW', 'AY', 'AT', 'VA', 'WA', 'YA', 'TA', 'To', 'Tr', 'LT', 'LV', 'LY', 'P.', 'F.', 'T.'];
    return tightPairs.includes(prev + cur) ? -fontSize * 0.055 : 0;
  };

  if (aaMode === 'none') {
    ctx.imageSmoothingEnabled = false;
  } else {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = aaMode === 'sharp' || aaMode === 'crisp' ? 'medium' : 'high';
  }

  // Precompute max line width when justifying multi-line paragraphs
  const lineNaturalWidths = lines.map((ln) => measureFormattedTextWidth(ctx, ln, charGap, opticalKerning, fontSize));
  const justifyBoxWidth = Math.max(0, ...lineNaturalWidths);

  lines.forEach((line, lineIdx) => {
    const baseY = pBefore + lineIdx * (stepY + pAfter);
    const baseIndent = align === 'right' ? -indentRight : indentLeft;
    const indentOffset = baseIndent + (lineIdx === 0 && align === 'left' ? firstIndent : 0);
    const isLastLine = lineIdx === lines.length - 1;
    const shouldJustify =
      pJustify !== 'none' &&
      (!isLastLine || pJustify === 'all') &&
      justifyBoxWidth > lineNaturalWidths[lineIdx] + 4 &&
      line.trim().includes(' ');

    let lineW = lineNaturalWidths[lineIdx];
    if (shouldJustify) {
      const words = line.trim().split(/\s+/);
      const wordWidths = words.map((w) => ctx.measureText(w).width);
      const totalWordsW = wordWidths.reduce((a, b) => a + b, 0);
      const extraSpace = Math.max(2, (justifyBoxWidth - totalWordsW) / Math.max(1, words.length - 1));
      let cursorX = indentLeft + (align === 'center' ? -justifyBoxWidth / 2 : align === 'right' ? -justifyBoxWidth - indentRight : 0);
      if (lineIdx === 0) cursorX += firstIndent;
      words.forEach((word, wIdx) => {
        ctx.save();
        ctx.textAlign = 'left';
        if (outlineWidth && outlineWidth > 0 && outlineColor) {
          ctx.strokeStyle = outlineColor;
          ctx.lineWidth = outlineWidth;
          ctx.strokeText(word, cursorX, baseY);
        }
        ctx.fillText(word, cursorX, baseY);
        ctx.restore();
        cursorX += wordWidths[wIdx] + extraSpace;
      });
      lineW = justifyBoxWidth;
    } else if (charGap !== 0 || opticalKerning) {
      // Shape by extended grapheme + Indic virama conjunct clusters so ligatures remain connected
      const chars = segmentShapedClusters(line);
      let cursorX = indentOffset + (align === 'center' ? -lineW / 2 : align === 'right' ? -lineW : 0);
      chars.forEach((ch, idx) => {
        const prev = idx > 0 ? chars[idx - 1] : '';
        cursorX += getOpticalPairShift(prev, ch);
        const w = ctx.measureText(ch).width;
        ctx.save();
        ctx.textAlign = 'left';
        if (outlineWidth && outlineWidth > 0 && outlineColor) {
          ctx.strokeStyle = outlineColor;
          ctx.lineWidth = outlineWidth;
          ctx.strokeText(ch, cursorX, baseY);
        }
        if (aaMode === 'strong' && (!outlineWidth || outlineWidth === 0)) {
          ctx.strokeStyle = fillStyle;
          ctx.lineWidth = Math.max(0.4, fontSize * 0.018);
          ctx.strokeText(ch, cursorX, baseY);
        }
        ctx.fillText(ch, cursorX, baseY);
        ctx.restore();
        cursorX += w + charGap;
      });
    } else {
      // Always render the whole line in a single fillText call so HarfBuzz shapes Bengali/Hindi conjuncts, matras & reph cleanly
      if (outlineWidth && outlineWidth > 0 && outlineColor) {
        ctx.strokeStyle = outlineColor;
        ctx.lineWidth = outlineWidth;
        ctx.strokeText(line, indentOffset, baseY);
      }
      if (aaMode === 'strong' && (!outlineWidth || outlineWidth === 0)) {
        ctx.strokeStyle = fillStyle;
        ctx.lineWidth = Math.max(0.4, fontSize * 0.018);
        ctx.strokeText(line, indentOffset, baseY);
      }
      ctx.fillText(line, indentOffset, baseY);
    }

    const startX = indentOffset + (align === 'center' ? -lineW / 2 : align === 'right' ? -lineW : 0);
    if (underline && lineW > 0) {
      ctx.fillRect(startX, baseY + fontSize * 1.03, lineW, Math.max(1.5, fontSize * 0.07));
    }
    if (strikethrough && lineW > 0) {
      ctx.fillRect(startX, baseY + fontSize * 0.56, lineW, Math.max(1.5, fontSize * 0.07));
    }
  });

  ctx.restore();
}

function measureLocalTextRect(ctx: CanvasRenderingContext2D, textData: TextData): { x: number; y: number; width: number; height: number } {
  const formatted = formatTextForRender(textData.text, textData);
  const lines = formatted.split('\n');
  const hScale = Math.max(0.2, (textData.scaleX ?? 100) / 100);
  const vScale = Math.max(0.2, (textData.scaleY ?? 100) / 100);
  const bs = textData.baselineShift ?? 0;
  const scriptOffsetY = textData.superscript ? -textData.fontSize * 0.24 : textData.subscript ? textData.fontSize * 0.28 : 0;

  ctx.save();
  ctx.font = buildFontString(textData);

  if (textData.orientation === 'vertical') {
    const colStep = textData.fontSize * 1.25;
    const maxChars = Math.max(1, ...lines.map((ln) => segmentShapedClusters(ln).length));
    const w = Math.max(textData.fontSize * 1.2, lines.length * colStep) * hScale;
    const h = Math.max(textData.fontSize * 1.2, maxChars * (textData.fontSize * 1.05 + textData.letterSpacing)) * vScale;
    ctx.restore();
    return { x: 0, y: -bs + scriptOffsetY, width: w, height: h };
  }

  const kerningPx = ((textData.kerning ?? 0) / 1000) * textData.fontSize;
  const charGap = textData.letterSpacing + kerningPx;
  const opticalKerning = textData.kerningMode === 'optical';
  let maxLineW = 0;
  for (const line of lines) {
    const w = measureFormattedTextWidth(ctx, line, charGap, opticalKerning, textData.fontSize);
    if (w > maxLineW) maxLineW = w;
  }
  ctx.restore();

  const pBefore = textData.paragraphSpacingBefore ?? 0;
  const pAfter = textData.paragraphSpacingAfter ?? 0;
  const indentLeft = textData.indentLeft ?? 0;
  const indentRight = textData.indentRight ?? 0;
  const baseIndent = textData.align === 'right' ? -indentRight : indentLeft;
  const w = Math.max(12, maxLineW * hScale);
  const h = (Math.max(textData.fontSize * 1.2, lines.length * textData.fontSize * textData.lineHeight) + pBefore + Math.max(0, lines.length - 1) * pAfter) * vScale;
  const x = baseIndent * hScale + (textData.align === 'center' ? -w / 2 : textData.align === 'right' ? -w : 0);
  return { x, y: -bs + scriptOffsetY, width: w, height: h };
}

export function drawTextOnContext(
  ctx: CanvasRenderingContext2D,
  textData: TextData,
  paths?: VectorPath[]
): void {
  const {
    text,
    fontSize,
    letterSpacing,
    color,
    gradientEnabled,
    gradientColor2,
    outlineColor,
    outlineWidth,
    shadowColor,
    shadowBlur,
    shadowOffsetX,
    shadowOffsetY,
    warp = 'none',
    warpAxis = 'horizontal',
    warpBend = 50,
    warpH = 0,
    warpV = 0,
    pathId,
    scaleX = 100,
    scaleY = 100,
    baselineShift = 0,
  } = textData;

  const formatted = formatTextForRender(text, textData);

  // Path-following typography using cubic Bezier arc-length samples
  if (pathId && paths) {
    const path = paths.find((p) => p.id === pathId);
    if (path && path.points.length >= 2) {
      const samples = sampleVectorPathArcLength(path, 24);
      if (samples.length >= 2) {
        const totalPathLen = samples[samples.length - 1].dist;
        const flat = formatted.replace(/\n/g, ' ');
        ctx.save();
        ctx.font = buildFontString(textData);
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        if (shadowColor && (shadowBlur || shadowOffsetX || shadowOffsetY)) {
          ctx.shadowColor = shadowColor;
          ctx.shadowBlur = shadowBlur ?? 0;
          ctx.shadowOffsetX = shadowOffsetX ?? 0;
          ctx.shadowOffsetY = shadowOffsetY ?? 0;
        }
        ctx.fillStyle = gradientEnabled && gradientColor2 ? gradientColor2 : color;

        const hScale = Math.max(0.2, scaleX / 100);
        const vScale = Math.max(0.2, scaleY / 100);
        const flatSegments = segmentShapedClusters(flat);
        const charWidths = flatSegments.map((ch) => ctx.measureText(ch).width * hScale + letterSpacing);
        const totalTextLen = charWidths.reduce((a, b) => a + b, 0);
        let cursorDist =
          textData.align === 'center'
            ? Math.max(0, (totalPathLen - totalTextLen) / 2)
            : textData.align === 'right'
            ? Math.max(0, totalPathLen - totalTextLen)
            : 0;

        let sIdx = 0;
        flatSegments.forEach((ch, idx) => {
          const cw = charWidths[idx];
          const midDist = cursorDist + cw * 0.5;
          if (midDist <= totalPathLen) {
            while (sIdx < samples.length - 2 && samples[sIdx + 1].dist < midDist) {
              sIdx++;
            }
            const a = samples[sIdx];
            const b = samples[sIdx + 1];
            const span = Math.max(1e-4, b.dist - a.dist);
            const t = Math.max(0, Math.min(1, (midDist - a.dist) / span));
            const px = a.x + (b.x - a.x) * t;
            const py = a.y + (b.y - a.y) * t;

            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(a.angle);
            ctx.scale(hScale, vScale);
            ctx.translate(0, -fontSize * 0.35 - baselineShift);
            if (outlineWidth && outlineWidth > 0 && outlineColor) {
              ctx.strokeStyle = outlineColor;
              ctx.lineWidth = outlineWidth;
              ctx.strokeText(ch, 0, 0);
            }
            ctx.fillText(ch, 0, 0);
            ctx.restore();
          }
          cursorDist += cw;
        });
        ctx.restore();
        return;
      }
    }
  }

  const hasDistortion = warp !== 'none' || Math.abs(warpH) > 0.5 || Math.abs(warpV) > 0.5;
  if (!hasDistortion) {
    renderUnwarpedTextInternal(ctx, textData);
    return;
  }

  // Render unwarped text into padded offscreen buffer, apply Photoshop 2D envelope warp, and cache result
  const rect = measureLocalTextRect(ctx, textData);
  const rawW = Math.max(16, rect.width);
  const rawH = Math.max(16, rect.height);
  const rawPadX = Math.ceil(Math.max(rawW * 0.65, rawH * 1.25, (outlineWidth ?? 0) * 2, (shadowBlur ?? 0) * 2, 48));
  const rawPadY = Math.ceil(Math.max(rawH * 1.6, rawW * 0.65, (outlineWidth ?? 0) * 2, (shadowBlur ?? 0) * 2, 64));
  const fullW = Math.ceil(rawW + rawPadX * 2);
  const fullH = Math.ceil(rawH + rawPadY * 2);
  const maxDim = Math.max(fullW, fullH);
  const warpScale = maxDim > 2048 ? 2048 / maxDim : 1;
  const bufW = Math.max(16, Math.round(fullW * warpScale));
  const bufH = Math.max(16, Math.round(fullH * warpScale));

  const warpKey = [
    bufW, bufH, warpScale.toFixed(4), rect.x.toFixed(1), rect.y.toFixed(1), rect.width.toFixed(1), rect.height.toFixed(1),
    textData.text, textData.fontFamily, fontSize, textData.fontWeight, textData.italic ? 1 : 0,
    textData.underline ? 1 : 0, textData.strikethrough ? 1 : 0, textData.superscript ? 1 : 0, textData.subscript ? 1 : 0,
    letterSpacing, textData.lineHeight,
    textData.align, textData.paragraphJustify ?? 'none', textData.orientation, textData.allCaps ? 1 : 0, textData.smallCaps ? 1 : 0,
    textData.otFractions ? 1 : 0, textData.otOrdinals ? 1 : 0, textData.otLigatures ? 1 : 0,
    color,
    gradientEnabled ? gradientColor2 ?? '' : '', outlineColor ?? '', outlineWidth ?? 0,
    shadowColor ?? '', shadowBlur ?? 0, shadowOffsetX ?? 0, shadowOffsetY ?? 0,
    warp, warpAxis, warpBend, warpH, warpV, scaleX, scaleY, baselineShift,
  ].join('|');

  let cachedWarp = warpedTextCanvasCache.get(warpKey);
  if (!cachedWarp) {
    if (!textWarpScratchCanvas) {
      textWarpScratchCanvas = document.createElement('canvas');
    }
    const scratch = textWarpScratchCanvas;
    if (scratch.width !== bufW) scratch.width = bufW;
    if (scratch.height !== bufH) scratch.height = bufH;
    const sCtx = scratch.getContext('2d', { willReadFrequently: true })!;
    sCtx.clearRect(0, 0, bufW, bufH);
    sCtx.save();
    if (warpScale !== 1) {
      sCtx.scale(warpScale, warpScale);
    }
    sCtx.translate(rawPadX - rect.x, rawPadY - rect.y);
    renderUnwarpedTextInternal(sCtx, textData);
    sCtx.restore();

    const img = sCtx.getImageData(0, 0, bufW, bufH);
    const boxCenterX = (rawPadX + rawW / 2) * warpScale;
    const boxCenterY = (rawPadY + rawH / 2) * warpScale;
    const halfW = (rawW / 2) * warpScale;
    const halfH = (rawH / 2) * warpScale;
    const warped = warpTextBuffer(
      { width: bufW, height: bufH, data: img.data },
      boxCenterX,
      boxCenterY,
      halfW,
      halfH,
      warp,
      warpBend,
      warpH,
      warpV,
      warpAxis
    );

    const outCanvas = document.createElement('canvas');
    outCanvas.width = bufW;
    outCanvas.height = bufH;
    const oCtx = outCanvas.getContext('2d')!;
    const outImg = oCtx.createImageData(bufW, bufH);
    outImg.data.set(warped.data);
    oCtx.putImageData(outImg, 0, 0);

    if (warpedTextCanvasCache.size >= 32) {
      const oldestKey = warpedTextCanvasCache.keys().next().value;
      if (oldestKey !== undefined) warpedTextCanvasCache.delete(oldestKey);
    }
    warpedTextCanvasCache.set(warpKey, outCanvas);
    cachedWarp = outCanvas;
  }

  ctx.save();
  ctx.drawImage(cachedWarp, rect.x - rawPadX, rect.y - rawPadY, fullW, fullH);
  ctx.restore();
}

function applyTransformMatrix(ctx: CanvasRenderingContext2D, t: LayerTransform, cx: number, cy: number): void {
  ctx.translate(t.x + cx, t.y + cy);
  ctx.rotate((t.rotation * Math.PI) / 180);
  const skewXRad = Math.tan((t.skewX * Math.PI) / 180);
  const skewYRad = Math.tan((t.skewY * Math.PI) / 180);
  ctx.transform(1, skewYRad, skewXRad, 1, 0, 0);
  ctx.scale(t.scaleX * (t.flipH ? -1 : 1), t.scaleY * (t.flipV ? -1 : 1));
  ctx.translate(-cx, -cy);
}

export function transformLocalOffset(dx: number, dy: number, t: LayerTransform): { x: number; y: number } {
  const sx = (t.scaleX || 1) * (t.flipH ? -1 : 1);
  const sy = (t.scaleY || 1) * (t.flipV ? -1 : 1);
  const px = dx * sx;
  const py = dy * sy;
  const skX = t.skewX ? Math.tan((t.skewX * Math.PI) / 180) : 0;
  const skY = t.skewY ? Math.tan((t.skewY * Math.PI) / 180) : 0;
  const kx = skX ? px + skX * py : px;
  const ky = skY ? skY * px + py : py;
  if (!t.rotation) {
    return { x: kx, y: ky };
  }
  const rad = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: kx * cos - ky * sin,
    y: kx * sin + ky * cos,
  };
}

export function mapCanvasPointToLayerLocal(
  x: number,
  y: number,
  t: LayerTransform,
  pivotX: number,
  pivotY: number
): { x: number; y: number } {
  const dx = x - (t.x + pivotX);
  const dy = y - (t.y + pivotY);
  let rx = dx;
  let ry = dy;
  if (t.rotation) {
    const rad = (-t.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    rx = dx * cos - dy * sin;
    ry = dx * sin + dy * cos;
  }
  let ux = rx;
  let uy = ry;
  if (t.skewX || t.skewY) {
    const skX = Math.tan((t.skewX * Math.PI) / 180);
    const skY = Math.tan((t.skewY * Math.PI) / 180);
    const det = 1 - skX * skY || 1;
    ux = (rx - skX * ry) / det;
    uy = (-skY * rx + ry) / det;
  }
  const sx = (t.scaleX || 1) * (t.flipH ? -1 : 1);
  const sy = (t.scaleY || 1) * (t.flipV ? -1 : 1);
  return { x: ux / sx + pivotX, y: uy / sy + pivotY };
}

export function getPixelBufferContentBounds(
  buf: PixelBuffer
): { x: number; y: number; width: number; height: number } | null {
  const ver = bufferVersionCache.get(buf) ?? 0;
  const cached = bufferContentBoundsCache.get(buf);
  if (cached && cached.version === ver) {
    return cached.bounds;
  }

  const w = buf.width;
  const h = buf.height;
  const data = buf.data;
  const stride = w * 4;

  let minY = -1;
  outerTop: for (let y = 0; y < h; y++) {
    const rowOff = y * stride;
    for (let x = 0; x < w; x++) {
      if (data[rowOff + x * 4 + 3] > 0) {
        minY = y;
        break outerTop;
      }
    }
  }

  if (minY < 0) {
    bufferContentBoundsCache.set(buf, { version: ver, bounds: null });
    return null;
  }

  let maxY = minY;
  outerBot: for (let y = h - 1; y >= minY; y--) {
    const rowOff = y * stride;
    for (let x = 0; x < w; x++) {
      if (data[rowOff + x * 4 + 3] > 0) {
        maxY = y;
        break outerBot;
      }
    }
  }

  let minX = w - 1;
  let maxX = 0;
  for (let y = minY; y <= maxY; y++) {
    const rowOff = y * stride;
    for (let x = 0; x < minX; x++) {
      if (data[rowOff + x * 4 + 3] > 0) {
        minX = x;
        break;
      }
    }
    for (let x = w - 1; x > maxX; x--) {
      if (data[rowOff + x * 4 + 3] > 0) {
        maxX = x;
        break;
      }
    }
  }

  const bounds =
    maxX >= minX && maxY >= minY
      ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
      : null;
  bufferContentBoundsCache.set(buf, { version: ver, bounds });
  return bounds;
}

export interface LayerTransformGeometry {
  localRect: { x: number; y: number; width: number; height: number };
  pivotX: number;
  pivotY: number;
  localCenterX: number;
  localCenterY: number;
  visualCenterX: number;
  visualCenterY: number;
  boxWidth: number;
  boxHeight: number;
  bounds: { x: number; y: number; width: number; height: number };
}

export function getLayerTransformGeometry(
  layer: Layer,
  docWidth: number,
  docHeight: number
): LayerTransformGeometry {
  let localRect: { x: number; y: number; width: number; height: number };
  let pivotX = 0;
  let pivotY = 0;

  if (layer.type === 'shape' && layer.shape) {
    const sh = layer.shape;
    if (sh.points && sh.points.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of sh.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      localRect = {
        x: minX,
        y: minY,
        width: Math.max(4, maxX - minX),
        height: Math.max(4, maxY - minY),
      };
    } else {
      localRect = {
        x: Math.min(0, sh.width),
        y: Math.min(0, sh.height),
        width: Math.max(4, Math.abs(sh.width)),
        height: Math.max(4, Math.abs(sh.height)),
      };
    }
    pivotX = sh.width / 2;
    pivotY = sh.height / 2;
  } else if (layer.type === 'text' && layer.text) {
    const t = layer.text;
    let measured: { x: number; y: number; width: number; height: number } | null = null;
    if (typeof document !== 'undefined') {
      if (!_textMeasureCanvas) _textMeasureCanvas = document.createElement('canvas');
      const mCtx = _textMeasureCanvas.getContext('2d');
      if (mCtx) {
        measured = measureLocalTextRect(mCtx, t);
      }
    }
    if (!measured) {
      const hScale = Math.max(0.2, (t.scaleX ?? 100) / 100);
      const vScale = Math.max(0.2, (t.scaleY ?? 100) / 100);
      const lines = formatTextForRender(t.text, t).split('\n');
      if (t.orientation === 'vertical') {
        const maxChars = Math.max(1, ...lines.map((ln) => Array.from(ln).length));
        const estW = Math.max(t.fontSize * 1.25, lines.length * t.fontSize * 1.25) * hScale;
        const estH = Math.max(t.fontSize * 1.2, maxChars * (t.fontSize * 1.05 + t.letterSpacing)) * vScale;
        measured = { x: 0, y: -(t.baselineShift ?? 0), width: estW, height: estH };
      } else {
        const maxChars = Math.max(1, ...lines.map((ln) => ln.length));
        const estW = Math.max(48, maxChars * (t.fontSize * 0.62 + Math.max(0, t.letterSpacing)) * hScale);
        const estH = Math.max(t.fontSize * 1.2, lines.length * t.fontSize * t.lineHeight * vScale);
        const offsetX = t.align === 'center' ? -estW / 2 : t.align === 'right' ? -estW : 0;
        measured = { x: offsetX, y: -(t.baselineShift ?? 0), width: estW, height: estH };
      }
    }
    localRect = measured;
    pivotX = 0;
    pivotY = 0;
  } else if (layer.pixels) {
    const content = getPixelBufferContentBounds(layer.pixels);
    localRect = content ?? { x: 0, y: 0, width: layer.pixels.width, height: layer.pixels.height };
    pivotX = layer.pixels.width / 2;
    pivotY = layer.pixels.height / 2;
  } else {
    localRect = { x: 0, y: 0, width: docWidth, height: docHeight };
    pivotX = docWidth / 2;
    pivotY = docHeight / 2;
  }

  const localCenterX = localRect.x + localRect.width / 2;
  const localCenterY = localRect.y + localRect.height / 2;
  const centerOff = transformLocalOffset(localCenterX - pivotX, localCenterY - pivotY, layer.transform);
  const visualCenterX = layer.transform.x + pivotX + centerOff.x;
  const visualCenterY = layer.transform.y + pivotY + centerOff.y;
  const boxWidth = Math.max(4, localRect.width * Math.abs(layer.transform.scaleX));
  const boxHeight = Math.max(4, localRect.height * Math.abs(layer.transform.scaleY));

  return {
    localRect,
    pivotX,
    pivotY,
    localCenterX,
    localCenterY,
    visualCenterX,
    visualCenterY,
    boxWidth,
    boxHeight,
    bounds: {
      x: visualCenterX - boxWidth / 2,
      y: visualCenterY - boxHeight / 2,
      width: boxWidth,
      height: boxHeight,
    },
  };
}

export function solveLayerPositionForVisualCenter(
  layer: Layer,
  nextTransform: LayerTransform,
  targetCenterX: number,
  targetCenterY: number,
  docWidth: number,
  docHeight: number
): LayerTransform {
  const geom = getLayerTransformGeometry(layer, docWidth, docHeight);
  const off = transformLocalOffset(geom.localCenterX - geom.pivotX, geom.localCenterY - geom.pivotY, nextTransform);
  return {
    ...nextTransform,
    x: Number((targetCenterX - geom.pivotX - off.x).toFixed(2)),
    y: Number((targetCenterY - geom.pivotY - off.y).toFixed(2)),
  };
}

export function getLayerBounds(
  layer: Layer,
  docWidth: number,
  docHeight: number
): { x: number; y: number; width: number; height: number } {
  return getLayerTransformGeometry(layer, docWidth, docHeight).bounds;
}

// Photoshop Move Tool Auto-Select hit testing (topmost visible non-locked layer)
export function hitTestLayerAtPoint(doc: DocumentState, x: number, y: number): Layer | null {
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const l = doc.layers[i];
    if (!l.visible || l.locked || l.type === 'group' || l.type === 'adjustment') continue;
    if ((l.type === 'pixel' || l.type === 'smart') && l.pixels) {
      const local = mapCanvasPointToLayerLocal(x, y, l.transform, l.pixels.width / 2, l.pixels.height / 2);
      const lx = Math.round(local.x);
      const ly = Math.round(local.y);
      if (lx >= 0 && lx < l.pixels.width && ly >= 0 && ly < l.pixels.height) {
        const alpha = l.pixels.data[(ly * l.pixels.width + lx) * 4 + 3];
        if (alpha > 15) return l;
      }
    } else {
      const b = getLayerBounds(l, doc.width, doc.height);
      let tx = x;
      let ty = y;
      if (l.transform.rotation) {
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;
        const rad = (-l.transform.rotation * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dx = x - cx;
        const dy = y - cy;
        tx = cx + dx * cos - dy * sin;
        ty = cy + dx * sin + dy * cos;
      }
      if (tx >= b.x && tx <= b.x + b.width && ty >= b.y && ty <= b.y + b.height) {
        return l;
      }
    }
  }
  return null;
}

// Photoshop right-click layer picker: returns all overlapping layers at (x, y) top-to-bottom
export function hitTestAllLayersAtPoint(
  doc: DocumentState,
  x: number,
  y: number,
  options?: { includeHidden?: boolean; includeLocked?: boolean }
): Layer[] {
  const includeHidden = options?.includeHidden ?? false;
  const includeLocked = options?.includeLocked ?? true;
  const hits: Layer[] = [];

  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const l = doc.layers[i];
    if (!includeHidden && !l.visible) continue;
    if (!includeLocked && l.locked) continue;
    if (l.type === 'group' || l.type === 'adjustment') continue;

    if (l.type === 'fill') {
      if (x >= 0 && x <= doc.width && y >= 0 && y <= doc.height) {
        hits.push(l);
      }
      continue;
    }

    const rot = l.transform.rotation || 0;

    if ((l.type === 'pixel' || l.type === 'smart') && l.pixels) {
      const local = mapCanvasPointToLayerLocal(x, y, l.transform, l.pixels.width / 2, l.pixels.height / 2);
      const px = Math.round(local.x);
      const py = Math.round(local.y);
      if (px >= 0 && px < l.pixels.width && py >= 0 && py < l.pixels.height) {
        const alpha = l.pixels.data[(py * l.pixels.width + px) * 4 + 3];
        if (alpha > 8) {
          hits.push(l);
        }
      }
      continue;
    }

    const b = getLayerBounds(l, doc.width, doc.height);
    let tx = x;
    let ty = y;
    if (rot !== 0) {
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      const rad = (-rot * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const dx = x - cx;
      const dy = y - cy;
      tx = cx + dx * cos - dy * sin;
      ty = cy + dx * sin + dy * cos;
    }
    if (tx >= b.x - 4 && tx <= b.x + b.width + 4 && ty >= b.y - 4 && ty <= b.y + b.height + 4) {
      hits.push(l);
    }
  }
  return hits;
}

// Rasterize a Text, Shape, Fill, or Smart layer into a PixelBuffer
export function rasterizeLayerToBuffer(layer: Layer, docWidth: number, docHeight: number, paths?: VectorPath[]): PixelBuffer {
  const c = document.createElement('canvas');
  c.width = docWidth;
  c.height = docHeight;
  const ctx = c.getContext('2d')!;
  if (layer.type === 'fill' && layer.fill) {
    if (layer.fill.kind === 'pattern') {
      drawPatternFillOnContext(ctx, docWidth, docHeight, layer.fill.pattern, layer.fill.scale);
    } else if (layer.fill.kind === 'gradient' && layer.fill.color2) {
      const ang = ((layer.fill.angle ?? 90) * Math.PI) / 180;
      const grad = ctx.createLinearGradient(
        docWidth / 2 - Math.cos(ang) * docWidth * 0.5,
        docHeight / 2 - Math.sin(ang) * docHeight * 0.5,
        docWidth / 2 + Math.cos(ang) * docWidth * 0.5,
        docHeight / 2 + Math.sin(ang) * docHeight * 0.5
      );
      grad.addColorStop(0, layer.fill.color);
      grad.addColorStop(1, layer.fill.color2);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, docWidth, docHeight);
    } else {
      ctx.fillStyle = layer.fill.color;
      ctx.fillRect(0, 0, docWidth, docHeight);
    }
  } else if (layer.type === 'shape' && layer.shape) {
    ctx.save();
    applyTransformMatrix(ctx, layer.transform, layer.shape.width / 2, layer.shape.height / 2);
    drawShapeOnContext(ctx, layer.shape);
    ctx.restore();
  } else if (layer.type === 'text' && layer.text) {
    ctx.save();
    applyTransformMatrix(ctx, layer.transform, 0, 0);
    drawTextOnContext(ctx, layer.text, paths);
    ctx.restore();
  } else if (layer.pixels) {
    const cached = getCachedCanvasForBuffer(layer.pixels);
    ctx.save();
    applyTransformMatrix(ctx, layer.transform, layer.pixels.width / 2, layer.pixels.height / 2);
    ctx.drawImage(cached, 0, 0);
    ctx.restore();
  }
  const img = ctx.getImageData(0, 0, docWidth, docHeight);
  return { width: docWidth, height: docHeight, data: img.data };
}

// Render a single layer thumbnail (e.g. 32x24) for the Layers panel
export function renderLayerThumbnail(layer: Layer, docWidth: number, docHeight: number, outCanvas: HTMLCanvasElement): void {
  const ctx = outCanvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, outCanvas.width, outCanvas.height);
  if (layer.type === 'pixel' && layer.pixels) {
    const cached = getCachedCanvasForBuffer(layer.pixels);
    ctx.drawImage(cached, 0, 0, outCanvas.width, outCanvas.height);
  } else if (layer.type === 'fill' && layer.fill) {
    if (layer.fill.kind === 'pattern') {
      drawPatternFillOnContext(ctx, outCanvas.width, outCanvas.height, layer.fill.pattern, 55);
    } else if (layer.fill.kind === 'gradient' && layer.fill.color2) {
      const grad = ctx.createLinearGradient(0, 0, outCanvas.width, outCanvas.height);
      grad.addColorStop(0, layer.fill.color);
      grad.addColorStop(1, layer.fill.color2);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
    } else {
      ctx.fillStyle = layer.fill.color;
      ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
    }
  } else if (layer.type === 'shape' && layer.shape) {
    const scale = Math.min(outCanvas.width / docWidth, outCanvas.height / docHeight);
    ctx.save();
    ctx.scale(scale, scale);
    applyTransformMatrix(ctx, layer.transform, layer.shape.width / 2, layer.shape.height / 2);
    drawShapeOnContext(ctx, layer.shape);
    ctx.restore();
  }
}

function computeUntranslatedLayerCanvasBox(
  measureCtx: CanvasRenderingContext2D,
  layer: Layer
): { left: number; top: number; width: number; height: number; boxScale: number } | null {
  let localX = 0;
  let localY = 0;
  let localW = 0;
  let localH = 0;
  let pivotX = 0;
  let pivotY = 0;

  if (layer.type === 'text' && layer.text) {
    const t = layer.text;
    const baseRect = measureLocalTextRect(measureCtx, t);
    const hScale = Math.max(0.2, (t.scaleX ?? 100) / 100);
    const vScale = Math.max(0.2, (t.scaleY ?? 100) / 100);
    const firstIndent = t.firstLineIndent ?? 0;
    const outlinePad = Math.max(0, (t.outlineWidth ?? 0) * 1.2);
    const shadowPad = Math.max(
      Math.abs(t.shadowOffsetX ?? 0) + (t.shadowBlur ?? 0) * 1.5,
      Math.abs(t.shadowOffsetY ?? 0) + (t.shadowBlur ?? 0) * 1.5
    );
    const glyphPadX = Math.max(16, t.fontSize * 0.35 * hScale, outlinePad, shadowPad);
    const glyphPadTop = Math.max(12, t.fontSize * 0.25 * vScale, outlinePad, shadowPad);
    const glyphPadBottom = Math.max(20, t.fontSize * 0.45 * vScale, outlinePad, shadowPad);

    localX = baseRect.x + Math.min(0, firstIndent * hScale) - glyphPadX;
    localY = baseRect.y - glyphPadTop;
    localW = Math.max(32, baseRect.width + Math.abs(firstIndent * hScale)) + glyphPadX * 2;
    localH = Math.max(t.fontSize * 1.5, baseRect.height) + glyphPadTop + glyphPadBottom;

    // Extra envelope margin for warp distortion (Flag/Arc/Bulge/Wave/Fish/Twist)
    if ((t.warp && t.warp !== 'none') || Math.abs(t.warpH ?? 0) > 0.5 || Math.abs(t.warpV ?? 0) > 0.5) {
      const exX = Math.max(localW * 0.5, localH * 0.9, 40);
      const exY = Math.max(localH * 1.2, localW * 0.55, 48);
      localX -= exX;
      localY -= exY;
      localW += exX * 2;
      localH += exY * 2;
    }
    pivotX = 0;
    pivotY = 0;
  } else if (layer.type === 'shape' && layer.shape) {
    const sh = layer.shape;
    if (sh.points && sh.points.length > 0) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of sh.points) {
        minX = Math.min(minX, p.x, p.inX, p.outX);
        minY = Math.min(minY, p.y, p.inY, p.outY);
        maxX = Math.max(maxX, p.x, p.inX, p.outX);
        maxY = Math.max(maxY, p.y, p.inY, p.outY);
      }
      localX = minX;
      localY = minY;
      localW = Math.max(8, maxX - minX);
      localH = Math.max(8, maxY - minY);
    } else {
      localX = Math.min(0, sh.width);
      localY = Math.min(0, sh.height);
      localW = Math.max(8, Math.abs(sh.width));
      localH = Math.max(8, Math.abs(sh.height));
    }
    pivotX = sh.width / 2;
    pivotY = sh.height / 2;
  } else if ((layer.type === 'pixel' || layer.type === 'smart') && layer.pixels) {
    localX = 0;
    localY = 0;
    localW = layer.pixels.width;
    localH = layer.pixels.height;
    pivotX = layer.pixels.width / 2;
    pivotY = layer.pixels.height / 2;
  } else {
    return null;
  }

  // Transform the 4 local corners around (pivotX, pivotY) with translation (0, 0)
  const tr = layer.transform;
  const rad = (tr.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const skX = Math.tan((tr.skewX * Math.PI) / 180);
  const skY = Math.tan((tr.skewY * Math.PI) / 180);
  const sx = tr.scaleX * (tr.flipH ? -1 : 1);
  const sy = tr.scaleY * (tr.flipV ? -1 : 1);

  const corners = [
    [localX, localY],
    [localX + localW, localY],
    [localX + localW, localY + localH],
    [localX, localY + localH],
  ];
  let minTX = Infinity;
  let minTY = Infinity;
  let maxTX = -Infinity;
  let maxTY = -Infinity;
  for (const [cx0, cy0] of corners) {
    const px = (cx0 - pivotX) * sx;
    const py = (cy0 - pivotY) * sy;
    const kx = px + skX * py;
    const ky = skY * px + py;
    const rx = kx * cos - ky * sin + pivotX;
    const ry = kx * sin + ky * cos + pivotY;
    if (rx < minTX) minTX = rx;
    if (ry < minTY) minTY = ry;
    if (rx > maxTX) maxTX = rx;
    if (ry > maxTY) maxTY = ry;
  }

  const pad = computeLayerStylePadding(layer);
  const left = Math.floor(minTX - pad);
  const top = Math.floor(minTY - pad);
  const width = Math.ceil(maxTX - minTX + pad * 2);
  const height = Math.ceil(maxTY - minTY + pad * 2);
  if (width <= 0 || height <= 0) return null;
  const maxDim = Math.max(width, height);
  const boxScale = maxDim > 3600 ? 3600 / maxDim : 1;
  return { left, top, width, height, boxScale };
}

// Render full document onto a target HTMLCanvasElement with zero redundant allocations
export function renderDocumentToCanvas(
  doc: DocumentState,
  targetCanvas: HTMLCanvasElement,
  options: {
    skipColorMode?: boolean;
    maxLayerIndex?: number;
    startLayerIndex?: number;
    baseCanvas?: HTMLCanvasElement | null;
    imageSmoothingQuality?: 'low' | 'medium' | 'high';
    imageSmoothingEnabled?: boolean;
    useGpuColorMode?: boolean;
    previewScale?: number;
  } = {}
): void {
  const { width, height, layers } = doc;
  const isHugeDoc = width > 4096 || height > 4096;
  const hasAdjustment = !isHugeDoc && layers.some((l) => l.visible && l.type === 'adjustment' && l.adjustment);
  const pScale =
    !hasAdjustment && options.previewScale && options.previewScale > 0 && options.previewScale < 1
      ? options.previewScale
      : 1;
  const outW = Math.max(1, Math.min(8192, Math.round(width * pScale)));
  const outH = Math.max(1, Math.min(8192, Math.round(height * pScale)));
  const effScaleX = outW / Math.max(1, width);
  const effScaleY = outH / Math.max(1, height);
  if (targetCanvas.width !== outW) targetCanvas.width = outW;
  if (targetCanvas.height !== outH) targetCanvas.height = outH;

  const mainCtx = targetCanvas.getContext('2d');
  if (!mainCtx) return;
  mainCtx.save();
  mainCtx.setTransform(1, 0, 0, 1, 0, 0);
  mainCtx.imageSmoothingEnabled = options.imageSmoothingEnabled ?? true;
  mainCtx.imageSmoothingQuality = options.imageSmoothingQuality ?? 'high';
  mainCtx.clearRect(0, 0, outW, outH);
  if (effScaleX !== 1 || effScaleY !== 1) {
    mainCtx.scale(effScaleX, effScaleY);
  }

  const canUseBase = Boolean(
    options.baseCanvas &&
      options.startLayerIndex !== undefined &&
      options.startLayerIndex > 0 &&
      options.baseCanvas.width === width &&
      options.baseCanvas.height === height
  );
  if (canUseBase && options.baseCanvas) {
    mainCtx.drawImage(options.baseCanvas, 0, 0);
  }

  const groupMap = new Map<string, Layer>();
  for (const l of layers) {
    if (l.type === 'group') groupMap.set(l.id, l);
  }

  const startIdx = canUseBase ? options.startLayerIndex! : 0;
  const limit = options.maxLayerIndex !== undefined ? options.maxLayerIndex : layers.length - 1;

  for (let i = startIdx; i <= limit; i++) {
    const layer = layers[i];
    if (!layer.visible || layer.type === 'group') continue;
    if (layer.parentId) {
      const parent = groupMap.get(layer.parentId);
      if (parent && !parent.visible) continue;
    }

    if (layer.type === 'adjustment' && layer.adjustment) {
      if (isHugeDoc) continue; // Handled at tile/viewport level for 100-ft docs
      const curImg = mainCtx.getImageData(0, 0, outW, outH);
      const adjusted = applyAdjustmentToBuffer({ width: outW, height: outH, data: curImg.data }, layer.adjustment);
      const op = (layer.opacity / 100) * (layer.fillOpacity / 100);
      const hasMask = Boolean(layer.mask && layer.maskEnabled !== false);
      const clipBase = layer.clippingMask && i > 0 ? layers[i - 1] : null;
      const clipBasePixels = clipBase?.pixels;

      if (op < 1 || hasMask || clipBasePixels) {
        const dst = curImg.data;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const p = y * width + x;
            const mw = hasMask ? layer.mask!.data[p * 4] / 255 : 1;
            let cw = 1;
            if (clipBasePixels) {
              const bx = Math.round((x - clipBase!.transform.x) / (clipBase!.transform.scaleX || 1));
              const by = Math.round((y - clipBase!.transform.y) / (clipBase!.transform.scaleY || 1));
              cw =
                bx >= 0 && bx < clipBasePixels.width && by >= 0 && by < clipBasePixels.height
                  ? clipBasePixels.data[(by * clipBasePixels.width + bx) * 4 + 3] / 255
                  : 0;
            }
            const w = op * mw * cw;
            const k = p * 4;
            dst[k] = clampByte(dst[k] * (1 - w) + adjusted.data[k] * w);
            dst[k + 1] = clampByte(dst[k + 1] * (1 - w) + adjusted.data[k + 1] * w);
            dst[k + 2] = clampByte(dst[k + 2] * (1 - w) + adjusted.data[k + 2] * w);
          }
        }
        mainCtx.putImageData(curImg, 0, 0);
      } else {
        curImg.data.set(adjusted.data);
        mainCtx.putImageData(curImg, 0, 0);
      }
      continue;
    }

    const useFullStyles = hasActiveLayerStyles(layer.styles);
    const bo = layer.styles.blendingOptions;
    const needsUnderlying = Boolean(useFullStyles && bo && (bo.underlyingMin > 0 || bo.underlyingMax < 255));
    const clipBase = layer.clippingMask && i > 0 ? layers[i - 1] : null;
    const pixVer = layer.pixels ? bufferVersionCache.get(layer.pixels) ?? 0 : -1;
    const maskVer = layer.mask ? bufferVersionCache.get(layer.mask) ?? 0 : -1;
    const clipVer = clipBase?.pixels ? bufferVersionCache.get(clipBase.pixels) ?? 0 : -1;

    const hasRasterMask = Boolean(layer.mask && layer.maskEnabled !== false);
    const hasVectorMask = Boolean(layer.vectorMask && layer.vectorMask.length >= 3 && layer.vectorMaskEnabled !== false);
    const translateCandidate = canUseTranslationInvariantCache(layer, {
      hasRasterMask,
      hasVectorMask,
      hasClipBase: Boolean(clipBase),
      needsUnderlying,
    });
    const tightBox = translateCandidate ? computeUntranslatedLayerCanvasBox(mainCtx, layer) : null;
    const useTranslateCache = Boolean(translateCandidate && tightBox);

    // Fast-path virtual fill layers (0-byte background fills on 100-ft banners!) directly onto mainCtx
    if (
      layer.type === 'fill' &&
      layer.fill &&
      !useFullStyles &&
      !hasRasterMask &&
      !hasVectorMask &&
      !clipBase
    ) {
      mainCtx.save();
      let parentOpacity = 1;
      if (layer.parentId) {
        const parent = groupMap.get(layer.parentId);
        if (parent) parentOpacity = parent.opacity / 100;
      }
      const effectiveLayerOpacity = (layer.opacity / 100) * (layer.fillOpacity / 100) * parentOpacity;
      mainCtx.globalAlpha = Math.max(0, Math.min(1, effectiveLayerOpacity));
      mainCtx.globalCompositeOperation = mapBlendMode(layer.blendMode);
      if (layer.fill.kind === 'pattern') {
        drawPatternFillOnContext(mainCtx, width, height, layer.fill.pattern, layer.fill.scale);
      } else if (layer.fill.kind === 'gradient' && layer.fill.color2) {
        const ang = ((layer.fill.angle ?? 90) * Math.PI) / 180;
        const grad = mainCtx.createLinearGradient(
          width / 2 - Math.cos(ang) * width * 0.5,
          height / 2 - Math.sin(ang) * height * 0.5,
          width / 2 + Math.cos(ang) * width * 0.5,
          height / 2 + Math.sin(ang) * height * 0.5
        );
        grad.addColorStop(0, layer.fill.color);
        grad.addColorStop(1, layer.fill.color2);
        mainCtx.fillStyle = grad;
        mainCtx.fillRect(0, 0, width, height);
      } else {
        mainCtx.fillStyle = layer.fill.color;
        mainCtx.fillRect(0, 0, width, height);
      }
      mainCtx.restore();
      continue;
    }

    // Never allocate a giant full-document intermediate canvas when rendering huge docs at pScale < 1
    if (
      (isHugeDoc || pScale < 1) &&
      !useFullStyles &&
      !hasRasterMask &&
      !hasVectorMask &&
      !clipBase &&
      !useTranslateCache
    ) {
      mainCtx.save();
      let parentOpacity = 1;
      if (layer.parentId) {
        const parent = groupMap.get(layer.parentId);
        if (parent) parentOpacity = parent.opacity / 100;
      }
      const effectiveLayerOpacity = (layer.opacity / 100) * (layer.fillOpacity / 100) * parentOpacity;
      mainCtx.globalAlpha = Math.max(0, Math.min(1, effectiveLayerOpacity));
      mainCtx.globalCompositeOperation = mapBlendMode(layer.blendMode);
      if ((layer.type === 'pixel' || layer.type === 'smart') && layer.pixels) {
        const cached = getCachedCanvasForBuffer(layer.pixels);
        applyTransformMatrix(mainCtx, layer.transform, layer.pixels.width / 2, layer.pixels.height / 2);
        mainCtx.drawImage(cached, 0, 0);
      } else if (layer.type === 'shape' && layer.shape) {
        applyTransformMatrix(mainCtx, layer.transform, layer.shape.width / 2, layer.shape.height / 2);
        drawShapeOnContext(mainCtx, layer.shape);
      } else if (layer.type === 'text' && layer.text) {
        applyTransformMatrix(mainCtx, layer.transform, 0, 0);
        drawTextOnContext(mainCtx, layer.text, doc.paths);
      }
      mainCtx.restore();
      continue;
    }

    // Cache expensive styled / masked / vector layers across frames so unrelated edits, nudges, drags, or toggles never recompute styles
    const canUseLayerCache =
      !needsUnderlying &&
      (useTranslateCache || (!isHugeDoc && (useFullStyles || hasRasterMask || hasVectorMask || Boolean(clipBase) || layer.type === 'text' || layer.type === 'shape' || layer.type === 'fill')));

    let layerSig = '';
    if (canUseLayerCache) {
      const pathSig = layer.text?.pathId && doc.paths ? getObjectIdentityId(doc.paths) : 0;
      const vmSig = hasVectorMask ? `${getObjectIdentityId(layer.vectorMask)}:${layer.vectorMaskFeather ?? 0}:${Boolean(layer.vectorMaskInverted)}` : '0';
      const posSig = useTranslateCache ? `rel:${tightBox?.boxScale.toFixed(4) ?? 1}` : `${width}x${height}@${outW}x${outH}|${layer.transform.x},${layer.transform.y}`;
      layerSig = `${posSig}|${layer.type}|pv:${pixVer}:${Boolean(layer.pixels)}|mv:${maskVer}:${layer.maskEnabled !== false}|vm:${vmSig}|cv:${clipVer}:${clipBase?.id ?? ''}|fo:${layer.fillOpacity}|t:${layer.transform.scaleX},${layer.transform.scaleY},${layer.transform.rotation},${layer.transform.skewX},${layer.transform.skewY},${layer.transform.flipH},${layer.transform.flipV}|st:${useFullStyles ? getObjectIdentityId(layer.styles) : 0}|tx:${getObjectIdentityId(layer.text)}:${pathSig}|sh:${getObjectIdentityId(layer.shape)}|fl:${getObjectIdentityId(layer.fill)}`;
    }

    let sourceToDraw: HTMLCanvasElement;
    let drawX = 0;
    let drawY = 0;
    let drawW = width;
    let drawH = height;
    const cachedEntry = canUseLayerCache ? styledLayerCanvasCache.get(layer.id) : undefined;
    if (cachedEntry && cachedEntry.sig === layerSig) {
      cachedEntry.lastUsed = styledCacheTick++;
      sourceToDraw = cachedEntry.canvas;
      if (cachedEntry.translateCached) {
        drawX = layer.transform.x + cachedEntry.drawOffsetX;
        drawY = layer.transform.y + cachedEntry.drawOffsetY;
        drawW = cachedEntry.docBoxW;
        drawH = cachedEntry.docBoxH;
      } else {
        drawX = 0;
        drawY = 0;
        drawW = width;
        drawH = height;
      }
    } else {
      const boxScale = useTranslateCache && tightBox ? tightBox.boxScale : 1;
      const docBoxW = useTranslateCache && tightBox ? tightBox.width : width;
      const docBoxH = useTranslateCache && tightBox ? tightBox.height : height;
      const bufW = useTranslateCache && tightBox ? Math.max(1, Math.round(tightBox.width * boxScale)) : Math.min(4096, outW);
      const bufH = useTranslateCache && tightBox ? Math.max(1, Math.round(tightBox.height * boxScale)) : Math.min(4096, outH);
      const offX = useTranslateCache && tightBox ? tightBox.left : 0;
      const offY = useTranslateCache && tightBox ? tightBox.top : 0;
      const renderTransform = useTranslateCache ? { ...layer.transform, x: 0, y: 0 } : layer.transform;
      const renderScaleX = useTranslateCache ? boxScale : bufW / Math.max(1, width);
      const renderScaleY = useTranslateCache ? boxScale : bufH / Math.max(1, height);

      const targetLayerCanvas = canUseLayerCache
        ? (() => {
            const c = cachedEntry?.canvas ?? document.createElement('canvas');
            if (c.width !== bufW) c.width = bufW;
            if (c.height !== bufH) c.height = bufH;
            return c;
          })()
        : getScratchLayerCanvas(bufW, bufH);
      const tCtx = targetLayerCanvas.getContext('2d')!;
      tCtx.imageSmoothingEnabled = options.imageSmoothingEnabled ?? true;
      tCtx.imageSmoothingQuality = options.imageSmoothingQuality ?? 'high';
      tCtx.clearRect(0, 0, bufW, bufH);
      tCtx.save();
      if (renderScaleX !== 1 || renderScaleY !== 1) {
        tCtx.scale(renderScaleX, renderScaleY);
      }
      if (useTranslateCache) {
        tCtx.translate(-offX, -offY);
      }

      if (layer.type === 'fill' && layer.fill) {
        if (layer.fill.kind === 'pattern') {
          drawPatternFillOnContext(tCtx, width, height, layer.fill.pattern, layer.fill.scale);
        } else if (layer.fill.kind === 'gradient' && layer.fill.color2) {
          const ang = ((layer.fill.angle ?? 90) * Math.PI) / 180;
          const grad = tCtx.createLinearGradient(
            width / 2 - Math.cos(ang) * width * 0.5,
            height / 2 - Math.sin(ang) * height * 0.5,
            width / 2 + Math.cos(ang) * width * 0.5,
            height / 2 + Math.sin(ang) * height * 0.5
          );
          grad.addColorStop(0, layer.fill.color);
          grad.addColorStop(1, layer.fill.color2);
          tCtx.fillStyle = grad;
          tCtx.fillRect(0, 0, width, height);
        } else {
          tCtx.fillStyle = layer.fill.color;
          tCtx.fillRect(0, 0, width, height);
        }
      } else if ((layer.type === 'pixel' || layer.type === 'smart') && layer.pixels) {
        const cached = getCachedCanvasForBuffer(layer.pixels);
        applyTransformMatrix(tCtx, renderTransform, layer.pixels.width / 2, layer.pixels.height / 2);
        tCtx.drawImage(cached, 0, 0);
      } else if (layer.type === 'shape' && layer.shape) {
        applyTransformMatrix(tCtx, renderTransform, layer.shape.width / 2, layer.shape.height / 2);
        drawShapeOnContext(tCtx, layer.shape);
      } else if (layer.type === 'text' && layer.text) {
        applyTransformMatrix(tCtx, renderTransform, 0, 0);
        drawTextOnContext(tCtx, layer.text, doc.paths);
      }

      tCtx.restore();

      if (useFullStyles) {
        const lImg = tCtx.getImageData(0, 0, bufW, bufH);
        const underlyingImg = needsUnderlying ? mainCtx.getImageData(0, 0, outW, outH) : undefined;
        const styled = applyLayerStylesToBuffer(
          { width: bufW, height: bufH, data: lImg.data },
          layer.styles,
          {
            fillOpacity: layer.fillOpacity,
            underlyingBuf: underlyingImg ? { width: outW, height: outH, data: underlyingImg.data } : undefined,
            layerMask: layer.mask,
            layerMaskEnabled: layer.maskEnabled,
          }
        );
        lImg.data.set(styled.data);
        tCtx.putImageData(lImg, 0, 0);
      } else if (hasRasterMask && layer.mask) {
        applyMaskToCanvas(tCtx, layer.mask, bufW, bufH);
      }
      if (hasVectorMask) {
        applyVectorMaskToCanvas(tCtx, layer, bufW, bufH);
      }

      if (clipBase && clipBase.pixels) {
        const clipCanvas = getCachedCanvasForBuffer(clipBase.pixels);
        tCtx.save();
        tCtx.globalAlpha = 1;
        tCtx.globalCompositeOperation = 'destination-in';
        if (renderScaleX !== 1 || renderScaleY !== 1) {
          tCtx.scale(renderScaleX, renderScaleY);
        }
        if (useTranslateCache) {
          tCtx.translate(-offX, -offY);
        }
        applyTransformMatrix(tCtx, clipBase.transform, clipBase.pixels.width / 2, clipBase.pixels.height / 2);
        tCtx.drawImage(clipCanvas, 0, 0);
        tCtx.restore();
      }

      if (canUseLayerCache) {
        setStyledCacheEntry(layer.id, {
          sig: layerSig,
          canvas: targetLayerCanvas,
          drawOffsetX: offX,
          drawOffsetY: offY,
          boxScale,
          docBoxW,
          docBoxH,
          translateCached: useTranslateCache,
          bytes: bufW * bufH * 4,
          lastUsed: styledCacheTick++,
        });
      }
      sourceToDraw = targetLayerCanvas;
      if (useTranslateCache) {
        drawX = layer.transform.x + offX;
        drawY = layer.transform.y + offY;
        drawW = docBoxW;
        drawH = docBoxH;
      } else {
        drawX = 0;
        drawY = 0;
        drawW = width;
        drawH = height;
      }
    }

    mainCtx.save();
    let parentOpacity = 1;
    if (layer.parentId) {
      const parent = groupMap.get(layer.parentId);
      if (parent) parentOpacity = parent.opacity / 100;
    }
    const effectiveLayerOpacity = useFullStyles
      ? (layer.opacity / 100) * parentOpacity
      : (layer.opacity / 100) * (layer.fillOpacity / 100) * parentOpacity;
    mainCtx.globalAlpha = Math.max(0, Math.min(1, effectiveLayerOpacity));
    mainCtx.globalCompositeOperation = mapBlendMode(layer.blendMode);
    mainCtx.drawImage(sourceToDraw, drawX, drawY, drawW, drawH);
    mainCtx.restore();
  }

  mainCtx.restore();

  if (!options.skipColorMode && (doc.colorMode !== 'RGB' || doc.softProofing)) {
    const modeKind: 'Grayscale' | 'CMYK' = doc.colorMode === 'Grayscale' ? 'Grayscale' : 'CMYK';
    // Fast GPU WebGL2 shader path avoids stalling CPU on 8-17MP print banners/posters
    const usedGpu =
      options.useGpuColorMode !== false &&
      gpuColorProcessor.applyToCanvas(targetCanvas, modeKind);

    if (!usedGpu) {
      const imgData = mainCtx.getImageData(0, 0, outW, outH);
      const d = imgData.data;
      if (modeKind === 'Grayscale') {
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue;
          const g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
          d[i] = g;
          d[i + 1] = g;
          d[i + 2] = g;
        }
      } else {
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue;
          const packed = simulateCmykGamutPacked(d[i], d[i + 1], d[i + 2]);
          d[i] = (packed >> 16) & 255;
          d[i + 1] = (packed >> 8) & 255;
          d[i + 2] = packed & 255;
        }
      }
      mainCtx.putImageData(imgData, 0, 0);
    }
  }
}

/**
 * Render an exact rectangular region of a virtual document (up to 100 ft!)
 * at any pyramid scale (<= 1.0) directly into a bounded tile or strip canvas.
 * Never allocates a full-resolution canvas for the whole document.
 */
export function renderDocumentRegionToCanvas(
  doc: DocumentState,
  targetCanvas: HTMLCanvasElement,
  region: { x: number; y: number; width: number; height: number },
  scale = 1,
  options: {
    skipColorMode?: boolean;
    fillBackground?: string;
    imageSmoothingEnabled?: boolean;
    imageSmoothingQuality?: 'low' | 'medium' | 'high';
  } = {}
): void {
  const safeScale = Math.max(0.005, Math.min(2, scale));
  const outW = Math.max(1, Math.min(4096, Math.round(region.width * safeScale)));
  const outH = Math.max(1, Math.min(4096, Math.round(region.height * safeScale)));
  if (targetCanvas.width !== outW) targetCanvas.width = outW;
  if (targetCanvas.height !== outH) targetCanvas.height = outH;

  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = options.imageSmoothingEnabled ?? true;
  ctx.imageSmoothingQuality = options.imageSmoothingQuality ?? 'high';
  ctx.clearRect(0, 0, outW, outH);
  if (options.fillBackground) {
    ctx.fillStyle = options.fillBackground;
    ctx.fillRect(0, 0, outW, outH);
  }
  ctx.scale(outW / Math.max(1, region.width), outH / Math.max(1, region.height));
  ctx.translate(-region.x, -region.y);

  const { width, height, layers } = doc;
  const groupMap = new Map<string, Layer>();
  for (const l of layers) {
    if (l.type === 'group') groupMap.set(l.id, l);
  }

  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (!layer.visible || layer.type === 'group') continue;
    if (layer.parentId) {
      const parent = groupMap.get(layer.parentId);
      if (parent && !parent.visible) continue;
    }

    if (layer.type === 'adjustment' && layer.adjustment) {
      const curImg = ctx.getImageData(0, 0, outW, outH);
      const adjusted = applyAdjustmentToBuffer({ width: outW, height: outH, data: curImg.data }, layer.adjustment);
      const op = (layer.opacity / 100) * (layer.fillOpacity / 100);
      if (op < 1) {
        const dst = curImg.data;
        for (let k = 0; k < dst.length; k += 4) {
          dst[k] = clampByte(dst[k] * (1 - op) + adjusted.data[k] * op);
          dst[k + 1] = clampByte(dst[k + 1] * (1 - op) + adjusted.data[k + 1] * op);
          dst[k + 2] = clampByte(dst[k + 2] * (1 - op) + adjusted.data[k + 2] * op);
        }
      } else {
        curImg.data.set(adjusted.data);
      }
      ctx.putImageData(curImg, 0, 0);
      continue;
    }

    const rx0 = region.x - 128;
    const ry0 = region.y - 128;
    const rx1 = region.x + region.width + 128;
    const ry1 = region.y + region.height + 128;
    if (layer.type === 'shape' && layer.shape && layer.transform.rotation === 0) {
      const sx = layer.transform.x;
      const sy = layer.transform.y;
      const sw = layer.shape.width * Math.abs(layer.transform.scaleX || 1);
      const sh = layer.shape.height * Math.abs(layer.transform.scaleY || 1);
      const pad = Math.max(32, (layer.shape.strokeWidth || 0) * 2);
      if (sx + sw + pad < rx0 || sx - pad > rx1 || sy + sh + pad < ry0 || sy - pad > ry1) {
        continue;
      }
    }
    if ((layer.type === 'pixel' || layer.type === 'smart') && layer.pixels && layer.transform.rotation === 0) {
      const px = layer.transform.x;
      const py = layer.transform.y;
      const pw = layer.pixels.width * Math.abs(layer.transform.scaleX || 1);
      const ph = layer.pixels.height * Math.abs(layer.transform.scaleY || 1);
      if (px + pw < rx0 || px > rx1 || py + ph < ry0 || py > ry1) {
        continue;
      }
    }

    ctx.save();
    let parentOpacity = 1;
    if (layer.parentId) {
      const parent = groupMap.get(layer.parentId);
      if (parent) parentOpacity = parent.opacity / 100;
    }
    const useFullStyles = hasActiveLayerStyles(layer.styles);
    const hasRasterMask = Boolean(layer.mask && layer.maskEnabled !== false);
    const hasVectorMask = Boolean(layer.vectorMask && layer.vectorMask.length >= 3 && layer.vectorMaskEnabled !== false);
    const clipBase = layer.clippingMask && i > 0 ? layers[i - 1] : null;
    const canTransCache = canUseTranslationInvariantCache(layer, {
      hasRasterMask,
      hasVectorMask,
      hasClipBase: Boolean(clipBase),
      needsUnderlying: Boolean(useFullStyles && layer.styles.blendingOptions && (layer.styles.blendingOptions.underlyingMin > 0 || layer.styles.blendingOptions.underlyingMax < 255)),
    });
    const tightBox = canTransCache ? computeUntranslatedLayerCanvasBox(ctx, layer) : null;
    if (canTransCache && tightBox) {
      const pixVer = layer.pixels ? bufferVersionCache.get(layer.pixels) ?? 0 : -1;
      const pathSig = layer.text?.pathId && doc.paths ? getObjectIdentityId(doc.paths) : 0;
      const regSig = `rel:${tightBox.boxScale.toFixed(4)}|${layer.type}|pv:${pixVer}:${Boolean(layer.pixels)}|mv:-1:true|vm:0|cv:-1:|fo:${layer.fillOpacity}|t:${layer.transform.scaleX},${layer.transform.scaleY},${layer.transform.rotation},${layer.transform.skewX},${layer.transform.skewY},${layer.transform.flipH},${layer.transform.flipV}|st:${useFullStyles ? getObjectIdentityId(layer.styles) : 0}|tx:${getObjectIdentityId(layer.text)}:${pathSig}|sh:${getObjectIdentityId(layer.shape)}|fl:${getObjectIdentityId(layer.fill)}`;
      let cachedStyled = styledLayerCanvasCache.get(layer.id);
      if ((!cachedStyled || cachedStyled.sig !== regSig) && (useFullStyles || layer.type === 'text' || layer.type === 'shape')) {
        const boxScale = tightBox.boxScale;
        const bufW = Math.max(1, Math.round(tightBox.width * boxScale));
        const bufH = Math.max(1, Math.round(tightBox.height * boxScale));
        const c = cachedStyled?.canvas ?? document.createElement('canvas');
        if (c.width !== bufW) c.width = bufW;
        if (c.height !== bufH) c.height = bufH;
        const tCtx = c.getContext('2d')!;
        tCtx.imageSmoothingEnabled = options.imageSmoothingEnabled ?? true;
        tCtx.imageSmoothingQuality = options.imageSmoothingQuality ?? 'high';
        tCtx.clearRect(0, 0, bufW, bufH);
        tCtx.save();
        if (boxScale !== 1) tCtx.scale(boxScale, boxScale);
        tCtx.translate(-tightBox.left, -tightBox.top);
        const relT = { ...layer.transform, x: 0, y: 0 };
        if ((layer.type === 'pixel' || layer.type === 'smart') && layer.pixels) {
          applyTransformMatrix(tCtx, relT, layer.pixels.width / 2, layer.pixels.height / 2);
          tCtx.drawImage(getCachedCanvasForBuffer(layer.pixels), 0, 0);
        } else if (layer.type === 'shape' && layer.shape) {
          applyTransformMatrix(tCtx, relT, layer.shape.width / 2, layer.shape.height / 2);
          drawShapeOnContext(tCtx, layer.shape);
        } else if (layer.type === 'text' && layer.text) {
          applyTransformMatrix(tCtx, relT, 0, 0);
          drawTextOnContext(tCtx, layer.text, doc.paths);
        }
        tCtx.restore();
        if (useFullStyles) {
          const lImg = tCtx.getImageData(0, 0, bufW, bufH);
          const styled = applyLayerStylesToBuffer({ width: bufW, height: bufH, data: lImg.data }, layer.styles, {
            fillOpacity: layer.fillOpacity,
          });
          lImg.data.set(styled.data);
          tCtx.putImageData(lImg, 0, 0);
        }
        cachedStyled = {
          sig: regSig,
          canvas: c,
          drawOffsetX: tightBox.left,
          drawOffsetY: tightBox.top,
          boxScale,
          docBoxW: tightBox.width,
          docBoxH: tightBox.height,
          translateCached: true,
          bytes: bufW * bufH * 4,
          lastUsed: styledCacheTick++,
        };
        setStyledCacheEntry(layer.id, cachedStyled);
      }
      if (cachedStyled && cachedStyled.sig === regSig && cachedStyled.translateCached && cachedStyled.canvas.width > 0) {
        cachedStyled.lastUsed = styledCacheTick++;
        ctx.globalAlpha = Math.max(
          0,
          Math.min(1, useFullStyles ? (layer.opacity / 100) * parentOpacity : (layer.opacity / 100) * (layer.fillOpacity / 100) * parentOpacity)
        );
        ctx.globalCompositeOperation = mapBlendMode(layer.blendMode);
        ctx.drawImage(
          cachedStyled.canvas,
          layer.transform.x + cachedStyled.drawOffsetX,
          layer.transform.y + cachedStyled.drawOffsetY,
          cachedStyled.docBoxW,
          cachedStyled.docBoxH
        );
        ctx.restore();
        continue;
      }
    }

    ctx.globalAlpha = Math.max(0, Math.min(1, (layer.opacity / 100) * (layer.fillOpacity / 100) * parentOpacity));
    ctx.globalCompositeOperation = mapBlendMode(layer.blendMode);

    if (layer.type === 'fill' && layer.fill) {
      if (layer.fill.kind === 'pattern') {
        drawPatternFillOnContext(ctx, width, height, layer.fill.pattern, layer.fill.scale);
      } else if (layer.fill.kind === 'gradient' && layer.fill.color2) {
        const ang = ((layer.fill.angle ?? 90) * Math.PI) / 180;
        const grad = ctx.createLinearGradient(
          width / 2 - Math.cos(ang) * width * 0.5,
          height / 2 - Math.sin(ang) * height * 0.5,
          width / 2 + Math.cos(ang) * width * 0.5,
          height / 2 + Math.sin(ang) * height * 0.5
        );
        grad.addColorStop(0, layer.fill.color);
        grad.addColorStop(1, layer.fill.color2);
        ctx.fillStyle = grad;
        ctx.fillRect(region.x, region.y, region.width, region.height);
      } else {
        ctx.fillStyle = layer.fill.color;
        ctx.fillRect(region.x, region.y, region.width, region.height);
      }
    } else if ((layer.type === 'pixel' || layer.type === 'smart') && layer.pixels) {
      const cached = getCachedCanvasForBuffer(layer.pixels);
      applyTransformMatrix(ctx, layer.transform, layer.pixels.width / 2, layer.pixels.height / 2);
      ctx.drawImage(cached, 0, 0);
    } else if (layer.type === 'shape' && layer.shape) {
      applyTransformMatrix(ctx, layer.transform, layer.shape.width / 2, layer.shape.height / 2);
      drawShapeOnContext(ctx, layer.shape);
    } else if (layer.type === 'text' && layer.text) {
      applyTransformMatrix(ctx, layer.transform, 0, 0);
      drawTextOnContext(ctx, layer.text, doc.paths);
    }
    ctx.restore();
  }

  ctx.restore();

  if (!options.skipColorMode && (doc.colorMode !== 'RGB' || doc.softProofing)) {
    const modeKind: 'Grayscale' | 'CMYK' = doc.colorMode === 'Grayscale' ? 'Grayscale' : 'CMYK';
    const usedGpu = gpuColorProcessor.applyToCanvas(targetCanvas, modeKind);
    if (!usedGpu) {
      const imgData = ctx.getImageData(0, 0, outW, outH);
      const d = imgData.data;
      if (modeKind === 'Grayscale') {
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue;
          const g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
          d[i] = g; d[i + 1] = g; d[i + 2] = g;
        }
      } else {
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue;
          const packed = simulateCmykGamutPacked(d[i], d[i + 1], d[i + 2]);
          d[i] = (packed >> 16) & 255;
          d[i + 1] = (packed >> 8) & 255;
          d[i + 2] = packed & 255;
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }
  }
}

export interface LayerDragCanvases {
  layerIndex: number;
  belowCanvas: HTMLCanvasElement | null;
  movingCanvas: HTMLCanvasElement;
  movingOffsetX: number;
  movingOffsetY: number;
  movingScale: number;
  aboveCanvas: HTMLCanvasElement | null;
  previewScale: number;
  opacity: number;
  blendMode: GlobalCompositeOperation;
  hasAdjustmentAbove: boolean;
}

// Persistent pooled canvases & signature caches so repeated moves, transforms, or nudges start in 0ms with zero GC churn
let _dragBelowCanvas: HTMLCanvasElement | null = null;
let _dragAboveCanvas: HTMLCanvasElement | null = null;
let _dragMovingCanvas: HTMLCanvasElement | null = null;
let _dragProxyCanvas: HTMLCanvasElement | null = null;
let _lastDragBelowSig = '';
let _lastDragAboveSig = '';

function buildLayersSliceSignature(
  doc: DocumentState,
  startIdx: number,
  endIdx: number,
  previewScale = 1
): string {
  const parts: string[] = [`${doc.id}|${doc.width}x${doc.height}|ps:${previewScale.toFixed(3)}|${startIdx}-${endIdx}`];
  for (let i = startIdx; i <= endIdx; i++) {
    const l = doc.layers[i];
    if (!l || !l.visible) continue;
    const pv = l.pixels ? bufferVersionCache.get(l.pixels) ?? 0 : -1;
    const mv = l.mask ? bufferVersionCache.get(l.mask) ?? 0 : -1;
    parts.push(
      `${l.id}:${l.opacity}:${l.fillOpacity}:${l.blendMode}:${l.clippingMask ? 1 : 0}:` +
        `${l.transform.x},${l.transform.y},${l.transform.scaleX},${l.transform.scaleY},${l.transform.rotation},${l.transform.skewX},${l.transform.skewY},${l.transform.flipH ? 1 : 0},${l.transform.flipV ? 1 : 0}:` +
        `p${pv}m${mv}s${getObjectIdentityId(l.styles)}sh${getObjectIdentityId(l.shape)}tx${getObjectIdentityId(l.text)}fl${getObjectIdentityId(l.fill)}ad${getObjectIdentityId(l.adjustment)}`
    );
  }
  return parts.join('|');
}

function maybeDownscaleMovingCanvas(
  src: HTMLCanvasElement,
  preferProxy?: boolean,
  baseScale = 1
): { canvas: HTMLCanvasElement; scale: number } {
  const maxDim = Math.max(src.width, src.height);
  const autoProxy = maxDim > 2048;
  if ((!preferProxy && !autoProxy) || maxDim <= 1400) {
    return { canvas: src, scale: baseScale };
  }
  const relScale = Math.min(0.65, 1100 / maxDim);
  const pw = Math.max(64, Math.round(src.width * relScale));
  const ph = Math.max(64, Math.round(src.height * relScale));
  if (!_dragProxyCanvas) _dragProxyCanvas = document.createElement('canvas');
  if (_dragProxyCanvas.width !== pw) _dragProxyCanvas.width = pw;
  if (_dragProxyCanvas.height !== ph) _dragProxyCanvas.height = ph;
  const pCtx = _dragProxyCanvas.getContext('2d');
  if (!pCtx) return { canvas: src, scale: baseScale };
  pCtx.imageSmoothingEnabled = true;
  pCtx.imageSmoothingQuality = 'medium';
  pCtx.clearRect(0, 0, pw, ph);
  pCtx.drawImage(src, 0, 0, pw, ph);
  return { canvas: _dragProxyCanvas, scale: baseScale * relScale };
}

/**
 * Pre-bakes below / moving / above offscreen canvases once on drag/nudge start so moving
 * or Free-Transforming ANY layer (images, smart objects, shapes, styled/warped text, groups)
 * runs as pure GPU drawImage blits with zero React re-renders, zero style recomputes,
 * and zero edge clipping even when moved past the canvas border and back.
 */
export function prepareLayerDragCanvases(
  doc: DocumentState,
  layerId: string,
  options: { preferDownscaledProxy?: boolean; previewScale?: number } = {}
): LayerDragCanvases | null {
  const layerIndex = doc.layers.findIndex((l) => l.id === layerId);
  if (layerIndex < 0) return null;
  const layer = doc.layers[layerIndex];
  if (!layer.visible || layer.type === 'group' || layer.type === 'adjustment') return null;

  const hasAdjustmentAbove = doc.layers
    .slice(layerIndex + 1)
    .some((l) => l.visible && (l.type === 'adjustment' || l.clippingMask));
  const hasAnyVisibleAdjustment = doc.layers.some((l) => l.visible && l.type === 'adjustment');
  const pScale =
    !hasAnyVisibleAdjustment &&
    options.previewScale &&
    options.previewScale > 0 &&
    options.previewScale < 1
      ? options.previewScale
      : 1;
  const targetW = Math.max(1, Math.round(doc.width * pScale));
  const targetH = Math.max(1, Math.round(doc.height * pScale));

  let belowCanvas: HTMLCanvasElement | null = null;
  const hasVisibleBelow = doc.layers.slice(0, layerIndex).some((l) => l.visible && l.type !== 'group');
  if (hasVisibleBelow) {
    if (!_dragBelowCanvas) _dragBelowCanvas = document.createElement('canvas');
    belowCanvas = _dragBelowCanvas;
    const belowSig = buildLayersSliceSignature(doc, 0, layerIndex - 1, pScale);
    if (_lastDragBelowSig !== belowSig || belowCanvas.width !== targetW || belowCanvas.height !== targetH) {
      renderDocumentToCanvas(doc, belowCanvas, {
        maxLayerIndex: layerIndex - 1,
        skipColorMode: true,
        previewScale: pScale,
        imageSmoothingQuality: pScale < 1 ? 'medium' : 'high',
      });
      _lastDragBelowSig = belowSig;
    }
  }

  let movingCanvas: HTMLCanvasElement;
  let movingOffsetX = 0;
  let movingOffsetY = 0;
  let movingBaseScale = 1;

  if (!_dragMovingCanvas) _dragMovingCanvas = document.createElement('canvas');
  const singleDoc: DocumentState = { ...doc, layers: [layer] };
  renderDocumentToCanvas(singleDoc, _dragMovingCanvas, {
    skipColorMode: true,
    previewScale: pScale,
    imageSmoothingQuality: pScale < 1 ? 'medium' : 'high',
  });
  const cached = styledLayerCanvasCache.get(layer.id);
  if (cached && cached.translateCached && cached.canvas.width > 0 && cached.canvas.height > 0) {
    movingCanvas = cached.canvas;
    movingOffsetX = layer.transform.x + cached.drawOffsetX;
    movingOffsetY = layer.transform.y + cached.drawOffsetY;
    movingBaseScale = cached.boxScale || 1;
  } else {
    movingCanvas = _dragMovingCanvas;
    movingBaseScale = pScale;
  }

  const scaledMoving = maybeDownscaleMovingCanvas(movingCanvas, options.preferDownscaledProxy, movingBaseScale);

  const aboveLayers = doc.layers.slice(layerIndex + 1);
  const hasVisibleAbove = aboveLayers.some((l) => l.visible && l.type !== 'group');
  let aboveCanvas: HTMLCanvasElement | null = null;
  if (hasVisibleAbove) {
    if (!_dragAboveCanvas) _dragAboveCanvas = document.createElement('canvas');
    aboveCanvas = _dragAboveCanvas;
    const aboveSig = buildLayersSliceSignature(doc, layerIndex + 1, doc.layers.length - 1, pScale);
    if (_lastDragAboveSig !== aboveSig || aboveCanvas.width !== targetW || aboveCanvas.height !== targetH) {
      const aboveDoc: DocumentState = { ...doc, layers: aboveLayers };
      renderDocumentToCanvas(aboveDoc, aboveCanvas, {
        skipColorMode: true,
        previewScale: pScale,
        imageSmoothingQuality: pScale < 1 ? 'medium' : 'high',
      });
      _lastDragAboveSig = aboveSig;
    }
  }

  let parentOpacity = 1;
  if (layer.parentId) {
    const parent = doc.layers.find((l) => l.id === layer.parentId && l.type === 'group');
    if (parent) parentOpacity = parent.opacity / 100;
  }

  const useFullStyles = hasActiveLayerStyles(layer.styles);
  const opacity = Math.max(
    0,
    Math.min(
      1,
      useFullStyles
        ? (layer.opacity / 100) * parentOpacity
        : (layer.opacity / 100) * (layer.fillOpacity / 100) * parentOpacity
    )
  );

  return {
    layerIndex,
    belowCanvas,
    movingCanvas: scaledMoving.canvas,
    movingOffsetX,
    movingOffsetY,
    movingScale: scaledMoving.scale,
    aboveCanvas,
    previewScale: pScale,
    opacity,
    blendMode: mapBlendMode(layer.blendMode),
    hasAdjustmentAbove,
  };
}

/**
 * Multi-layer / Group GPU drag compositor: bakes a contiguous group or layer selection
 * into one cached moving canvas so group moves run at 60fps with zero React re-renders.
 */
export function prepareMultiLayerDragCanvases(
  doc: DocumentState,
  layerIds: string[],
  options: { preferDownscaledProxy?: boolean; previewScale?: number } = {}
): LayerDragCanvases | null {
  const idSet = new Set(layerIds);
  const indices: number[] = [];
  for (let i = 0; i < doc.layers.length; i++) {
    const l = doc.layers[i];
    if (idSet.has(l.id) && l.visible && l.type !== 'group' && l.type !== 'adjustment') {
      indices.push(i);
    }
  }
  if (indices.length === 0) return null;
  if (indices.length === 1) {
    return prepareLayerDragCanvases(doc, doc.layers[indices[0]].id, options);
  }

  const minIdx = indices[0];
  const maxIdx = indices[indices.length - 1];
  for (let i = minIdx + 1; i < maxIdx; i++) {
    const l = doc.layers[i];
    if (l.visible && l.type !== 'group' && !idSet.has(l.id)) {
      return null;
    }
  }

  const hasAnyVisibleAdjustment = doc.layers.some((l) => l.visible && l.type === 'adjustment');
  const pScale =
    !hasAnyVisibleAdjustment &&
    options.previewScale &&
    options.previewScale > 0 &&
    options.previewScale < 1
      ? options.previewScale
      : 1;
  const targetW = Math.max(1, Math.round(doc.width * pScale));
  const targetH = Math.max(1, Math.round(doc.height * pScale));

  let belowCanvas: HTMLCanvasElement | null = null;
  const hasVisibleBelow = doc.layers.slice(0, minIdx).some((l) => l.visible && l.type !== 'group');
  if (hasVisibleBelow) {
    if (!_dragBelowCanvas) _dragBelowCanvas = document.createElement('canvas');
    belowCanvas = _dragBelowCanvas;
    const belowSig = buildLayersSliceSignature(doc, 0, minIdx - 1, pScale);
    if (_lastDragBelowSig !== belowSig || belowCanvas.width !== targetW || belowCanvas.height !== targetH) {
      renderDocumentToCanvas(doc, belowCanvas, {
        maxLayerIndex: minIdx - 1,
        skipColorMode: true,
        previewScale: pScale,
        imageSmoothingQuality: pScale < 1 ? 'medium' : 'high',
      });
      _lastDragBelowSig = belowSig;
    }
  }

  if (!_dragMovingCanvas) _dragMovingCanvas = document.createElement('canvas');
  const movingLayers = indices.map((idx) => doc.layers[idx]);
  renderDocumentToCanvas({ ...doc, layers: movingLayers }, _dragMovingCanvas, {
    skipColorMode: true,
    previewScale: pScale,
    imageSmoothingQuality: pScale < 1 ? 'medium' : 'high',
  });
  const scaledMoving = maybeDownscaleMovingCanvas(_dragMovingCanvas, options.preferDownscaledProxy, pScale);

  const aboveLayers = doc.layers.slice(maxIdx + 1);
  const hasVisibleAbove = aboveLayers.some((l) => l.visible && l.type !== 'group');
  let aboveCanvas: HTMLCanvasElement | null = null;
  if (hasVisibleAbove) {
    if (!_dragAboveCanvas) _dragAboveCanvas = document.createElement('canvas');
    aboveCanvas = _dragAboveCanvas;
    const aboveSig = buildLayersSliceSignature(doc, maxIdx + 1, doc.layers.length - 1, pScale);
    if (_lastDragAboveSig !== aboveSig || aboveCanvas.width !== targetW || aboveCanvas.height !== targetH) {
      renderDocumentToCanvas({ ...doc, layers: aboveLayers }, aboveCanvas, {
        skipColorMode: true,
        previewScale: pScale,
        imageSmoothingQuality: pScale < 1 ? 'medium' : 'high',
      });
      _lastDragAboveSig = aboveSig;
    }
  }

  return {
    layerIndex: minIdx,
    belowCanvas,
    movingCanvas: scaledMoving.canvas,
    movingOffsetX: 0,
    movingOffsetY: 0,
    movingScale: scaledMoving.scale,
    aboveCanvas,
    previewScale: pScale,
    opacity: 1,
    blendMode: 'source-over',
    hasAdjustmentAbove: aboveLayers.some((l) => l.visible && (l.type === 'adjustment' || l.clippingMask)),
  };
}

/**
 * Builds the exact Adobe Photoshop right-click canvas layer picker list:
 * overlapping layers in top-to-bottom order, plus deduplicated containing groups.
 */
export function buildPhotoshopContextLayerList(
  doc: DocumentState,
  hitLayers: Layer[]
): { layers: Layer[]; groups: Layer[] } {
  const seenGroups = new Set<string>();
  const groups: Layer[] = [];
  const layerMap = new Map<string, Layer>();
  for (const l of doc.layers) layerMap.set(l.id, l);

  for (const hit of hitLayers) {
    let pid = hit.parentId;
    while (pid && !seenGroups.has(pid)) {
      const grp = layerMap.get(pid);
      if (!grp || grp.type !== 'group') break;
      seenGroups.add(pid);
      groups.push(grp);
      pid = grp.parentId;
    }
  }

  return { layers: hitLayers, groups };
}

export function compositeLayersHeadless(width: number, height: number, layers: Layer[]): PixelBuffer {
  const out = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (!layer.visible || layer.type === 'group') continue;

    if (layer.type === 'adjustment' && layer.adjustment) {
      const adj = applyAdjustmentToBuffer({ width, height, data: out }, layer.adjustment);
      const op = (layer.opacity / 100) * (layer.fillOpacity / 100);
      const clipBase = layer.clippingMask && i > 0 ? layers[i - 1] : null;
      const clipBasePixels = clipBase?.pixels;
      for (let p = 0; p < width * height; p++) {
        const mw = layer.mask && layer.maskEnabled !== false ? layer.mask.data[p * 4] / 255 : 1;
        let cw = 1;
        if (clipBasePixels) {
          const x = p % width;
          const y = Math.floor(p / width);
          const bx = Math.round(x - clipBase!.transform.x);
          const by = Math.round(y - clipBase!.transform.y);
          cw =
            bx >= 0 && bx < clipBasePixels.width && by >= 0 && by < clipBasePixels.height
              ? clipBasePixels.data[(by * clipBasePixels.width + bx) * 4 + 3] / 255
              : 0;
        }
        const w = op * mw * cw;
        const k = p * 4;
        out[k] = clampByte(out[k] * (1 - w) + adj.data[k] * w);
        out[k + 1] = clampByte(out[k + 1] * (1 - w) + adj.data[k + 1] * w);
        out[k + 2] = clampByte(out[k + 2] * (1 - w) + adj.data[k + 2] * w);
      }
      continue;
    }

    if (!layer.pixels) continue;
    const tx = Math.round(layer.transform.x);
    const ty = Math.round(layer.transform.y);

    let layerSource: PixelBuffer = layer.pixels;
    let srcOffsetX = tx;
    let srcOffsetY = ty;
    const useStyles = hasActiveLayerStyles(layer.styles);

    if (useStyles) {
      const placed = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < layer.pixels.height; y++) {
        const dy = y + ty;
        if (dy < 0 || dy >= height) continue;
        for (let x = 0; x < layer.pixels.width; x++) {
          const dx = x + tx;
          if (dx < 0 || dx >= width) continue;
          const sIdx = (y * layer.pixels.width + x) * 4;
          const dIdx = (dy * width + dx) * 4;
          placed[dIdx] = layer.pixels.data[sIdx];
          placed[dIdx + 1] = layer.pixels.data[sIdx + 1];
          placed[dIdx + 2] = layer.pixels.data[sIdx + 2];
          placed[dIdx + 3] = layer.pixels.data[sIdx + 3];
        }
      }
      layerSource = applyLayerStylesToBuffer({ width, height, data: placed }, layer.styles, {
        fillOpacity: layer.fillOpacity,
        underlyingBuf: { width, height, data: out },
        layerMask: layer.mask,
        layerMaskEnabled: layer.maskEnabled,
      });
      srcOffsetX = 0;
      srcOffsetY = 0;
    }

    const op = useStyles ? layer.opacity / 100 : (layer.opacity / 100) * (layer.fillOpacity / 100);
    const vecAlpha =
      layer.vectorMask && layer.vectorMask.length >= 3 && layer.vectorMaskEnabled !== false
        ? rasterizeVectorMaskToAlpha(
            width,
            height,
            layer.vectorMask,
            layer.vectorMaskClosed !== false,
            Boolean(layer.vectorMaskInverted),
            layer.vectorMaskFeather ?? 0
          )
        : null;

    for (let y = 0; y < layerSource.height; y++) {
      const dy = y + srcOffsetY;
      if (dy < 0 || dy >= height) continue;
      for (let x = 0; x < layerSource.width; x++) {
        const dx = x + srcOffsetX;
        if (dx < 0 || dx >= width) continue;
        const sIdx = (y * layerSource.width + x) * 4;
        const dIdx = (dy * width + dx) * 4;

        let sa = (layerSource.data[sIdx + 3] / 255) * op;
        if (!useStyles && layer.mask && layer.maskEnabled !== false) {
          const mw = layer.mask.data[(Math.min(layer.mask.height - 1, dy) * layer.mask.width + Math.min(layer.mask.width - 1, dx)) * 4] / 255;
          sa *= mw;
        }
        if (vecAlpha) {
          sa *= vecAlpha[dy * width + dx] / 255;
        }
        if (sa <= 0) continue;

        let sr = layerSource.data[sIdx];
        let sg = layerSource.data[sIdx + 1];
        let sb = layerSource.data[sIdx + 2];

        const da = out[dIdx + 3] / 255;
        if (da > 0) {
          if (layer.blendMode === 'multiply') {
            sr = (sr * out[dIdx]) / 255;
            sg = (sg * out[dIdx + 1]) / 255;
            sb = (sb * out[dIdx + 2]) / 255;
          } else if (layer.blendMode === 'screen') {
            sr = 255 - ((255 - sr) * (255 - out[dIdx])) / 255;
            sg = 255 - ((255 - sg) * (255 - out[dIdx + 1])) / 255;
            sb = 255 - ((255 - sb) * (255 - out[dIdx + 2])) / 255;
          } else if (layer.blendMode === 'difference') {
            sr = Math.abs(sr - out[dIdx]);
            sg = Math.abs(sg - out[dIdx + 1]);
            sb = Math.abs(sb - out[dIdx + 2]);
          }
        }

        const outA = sa + da * (1 - sa);
        if (outA > 0) {
          out[dIdx] = clampByte((sr * sa + out[dIdx] * da * (1 - sa)) / outA);
          out[dIdx + 1] = clampByte((sg * sa + out[dIdx + 1] * da * (1 - sa)) / outA);
          out[dIdx + 2] = clampByte((sb * sa + out[dIdx + 2] * da * (1 - sa)) / outA);
          out[dIdx + 3] = clampByte(outA * 255);
        }
      }
    }
  }

  return { width, height, data: out };
}
