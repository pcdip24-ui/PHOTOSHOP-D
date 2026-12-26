/**
 * Tile-Based Rendering & Dirty-Region Engine for Photoshop D.
 *
 * Splits large-format canvases (36x24, 48x36, 60x40, 72x48 in) into fixed-size
 * tiles, tracks dirty rectangles and dirty tiles during interactive drags, and
 * tracks real partial-repaint pixel savings for the Performance Monitor.
 */

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TileCoord {
  tx: number;
  ty: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TileTelemetry {
  tileSize: number;
  cols: number;
  rows: number;
  totalTiles: number;
  dirtyTileCount: number;
  visibleTileCount: number;
  lastDirtyRect: PixelRect | null;
  lastPartialBlitMs: number;
  lastFullBlitMs: number;
  savedPixelsPct: number;
  partialBlitCount: number;
  fullBlitCount: number;
}

export function chooseOptimalTileSize(ramGb: number, docWidth: number, docHeight: number): number {
  const maxDim = Math.max(docWidth, docHeight);
  if (ramGb <= 2.5) return 256;
  if (ramGb <= 4.5) return maxDim > 3600 ? 256 : 512;
  if (maxDim >= 5000) return 512;
  return 512;
}

export function expandRect(rect: PixelRect, pad: number, maxW: number, maxH: number): PixelRect {
  const x0 = Math.max(0, Math.floor(rect.x - pad));
  const y0 = Math.max(0, Math.floor(rect.y - pad));
  const x1 = Math.min(maxW, Math.ceil(rect.x + rect.width + pad));
  const y1 = Math.min(maxH, Math.ceil(rect.y + rect.height + pad));
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

export function unionRects(a: PixelRect | null, b: PixelRect | null, maxW: number, maxH: number): PixelRect | null {
  if (!a || a.width <= 0 || a.height <= 0) return b ? expandRect(b, 0, maxW, maxH) : null;
  if (!b || b.width <= 0 || b.height <= 0) return expandRect(a, 0, maxW, maxH);
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x)));
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y)));
  const x1 = Math.min(maxW, Math.ceil(Math.max(a.x + a.width, b.x + b.width)));
  const y1 = Math.min(maxH, Math.ceil(Math.max(a.y + a.height, b.y + b.height)));
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

/**
 * Compute bounding box covering a rotated/scaled rectangle for accurate dirty-region clipping.
 */
export function computeRotatedBoundingRect(
  bounds: PixelRect,
  rotationDeg: number,
  pad = 24
): PixelRect {
  if (!rotationDeg) {
    return {
      x: bounds.x - pad,
      y: bounds.y - pad,
      width: bounds.width + pad * 2,
      height: bounds.height + pad * 2,
    };
  }
  const rad = (rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const rw = bounds.width * c + bounds.height * s;
  const rh = bounds.width * s + bounds.height * c;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  return {
    x: cx - rw / 2 - pad,
    y: cy - rh / 2 - pad,
    width: rw + pad * 2,
    height: rh + pad * 2,
  };
}

export function getTilesForRect(
  docW: number,
  docH: number,
  tileSize: number,
  rect: PixelRect
): TileCoord[] {
  const safeTile = Math.max(64, tileSize);
  const cols = Math.max(1, Math.ceil(docW / safeTile));
  const rows = Math.max(1, Math.ceil(docH / safeTile));
  const x0 = Math.max(0, Math.min(cols - 1, Math.floor(rect.x / safeTile)));
  const y0 = Math.max(0, Math.min(rows - 1, Math.floor(rect.y / safeTile)));
  const x1 = Math.max(0, Math.min(cols - 1, Math.floor((rect.x + Math.max(0, rect.width - 1)) / safeTile)));
  const y1 = Math.max(0, Math.min(rows - 1, Math.floor((rect.y + Math.max(0, rect.height - 1)) / safeTile)));
  const out: TileCoord[] = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const x = tx * safeTile;
      const y = ty * safeTile;
      out.push({
        tx,
        ty,
        x,
        y,
        width: Math.min(safeTile, Math.max(0, docW - x)),
        height: Math.min(safeTile, Math.max(0, docH - y)),
      });
    }
  }
  return out;
}

export function shouldUsePartialBlit(dirty: PixelRect, canvasW: number, canvasH: number): boolean {
  const totalArea = Math.max(1, canvasW * canvasH);
  const dirtyArea = Math.max(0, dirty.width * dirty.height);
  return dirtyArea > 0 && dirtyArea < totalArea * 0.68;
}

class TileTelemetryStore {
  private tileSize = 512;
  private cols = 1;
  private rows = 1;
  private totalTiles = 1;
  private dirtyTileCount = 0;
  private visibleTileCount = 1;
  private lastDirtyRect: PixelRect | null = null;
  private lastPartialBlitMs = 0;
  private lastFullBlitMs = 0;
  private savedPixelsPct = 0;
  private partialBlitCount = 0;
  private fullBlitCount = 0;

  configure(docW: number, docH: number, ramGb: number) {
    this.tileSize = chooseOptimalTileSize(ramGb, docW, docH);
    this.cols = Math.max(1, Math.ceil(docW / this.tileSize));
    this.rows = Math.max(1, Math.ceil(docH / this.tileSize));
    this.totalTiles = this.cols * this.rows;
    this.visibleTileCount = this.totalTiles;
  }

  recordPartialBlit(
    docW: number,
    docH: number,
    dirtyDocRect: PixelRect,
    elapsedMs: number
  ) {
    const tiles = getTilesForRect(docW, docH, this.tileSize, dirtyDocRect);
    this.dirtyTileCount = tiles.length;
    this.lastDirtyRect = {
      x: Math.round(dirtyDocRect.x),
      y: Math.round(dirtyDocRect.y),
      width: Math.round(dirtyDocRect.width),
      height: Math.round(dirtyDocRect.height),
    };
    this.lastPartialBlitMs = Number(elapsedMs.toFixed(2));
    const totalArea = Math.max(1, docW * docH);
    const dirtyArea = Math.max(0, dirtyDocRect.width * dirtyDocRect.height);
    this.savedPixelsPct = Math.max(0, Math.min(99, Math.round((1 - dirtyArea / totalArea) * 100)));
    this.partialBlitCount++;
  }

  recordFullBlit(docW: number, docH: number, elapsedMs: number) {
    this.cols = Math.max(1, Math.ceil(docW / this.tileSize));
    this.rows = Math.max(1, Math.ceil(docH / this.tileSize));
    this.totalTiles = this.cols * this.rows;
    this.lastFullBlitMs = Number(elapsedMs.toFixed(2));
    // Preserve last partial drag blit telemetry so opening Performance Monitor after a drag
    // reflects the real dirty-region savings rather than getting wiped by the pointerup commit render.
    if (this.partialBlitCount === 0) {
      this.dirtyTileCount = this.totalTiles;
      this.lastDirtyRect = { x: 0, y: 0, width: Math.round(docW), height: Math.round(docH) };
      this.savedPixelsPct = 0;
    }
    this.fullBlitCount++;
  }

  getSnapshot(): TileTelemetry {
    return {
      tileSize: this.tileSize,
      cols: this.cols,
      rows: this.rows,
      totalTiles: this.totalTiles,
      dirtyTileCount: this.dirtyTileCount,
      visibleTileCount: this.visibleTileCount,
      lastDirtyRect: this.lastDirtyRect,
      lastPartialBlitMs: this.lastPartialBlitMs,
      lastFullBlitMs: this.lastFullBlitMs,
      savedPixelsPct: this.savedPixelsPct,
      partialBlitCount: this.partialBlitCount,
      fullBlitCount: this.fullBlitCount,
    };
  }
}

export const tileTelemetry = new TileTelemetryStore();
