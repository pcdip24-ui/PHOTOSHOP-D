import { Layer, LayerTransform, PixelBuffer, SelectionMask, VectorPath } from './types';
import { clampByte } from './color';
import { clearSelectionPixels } from './selection';

export interface ClipboardPayload {
  buffer: PixelBuffer;
  offsetX: number;
  offsetY: number;
  layer?: Layer;
  path?: VectorPath;
  isMask?: boolean;
}

export function hasComplexLayerTransform(t: LayerTransform): boolean {
  return (
    t.scaleX !== 1 ||
    t.scaleY !== 1 ||
    t.rotation !== 0 ||
    t.skewX !== 0 ||
    t.skewY !== 0 ||
    Boolean(t.flipH) ||
    Boolean(t.flipV)
  );
}

/**
 * Returns true if at least one pixel inside the selection (or entire buffer when selection is null)
 * has non-zero alpha (and non-zero selection weight).
 */
export function hasVisiblePixelsInSelection(
  buf: PixelBuffer,
  selection: SelectionMask | null,
  offsetX = 0,
  offsetY = 0
): boolean {
  const ox = Math.round(offsetX);
  const oy = Math.round(offsetY);
  if (!selection) {
    const data = buf.data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0) return true;
    }
    return false;
  }
  const selW = selection.width;
  const selH = selection.height;
  const selData = selection.data;
  const b = selection.bounds;
  const minY = b ? Math.max(0, Math.floor(b.y - oy)) : 0;
  const maxY = b ? Math.min(buf.height, Math.ceil(b.y + b.height - oy)) : buf.height;
  const minX = b ? Math.max(0, Math.floor(b.x - ox)) : 0;
  const maxX = b ? Math.min(buf.width, Math.ceil(b.x + b.width - ox)) : buf.width;

  for (let y = minY; y < maxY; y++) {
    const sy = y + oy;
    if (sy < 0 || sy >= selH) continue;
    const rowOff = y * buf.width;
    const selRowOff = sy * selW;
    for (let x = minX; x < maxX; x++) {
      const sx = x + ox;
      if (sx < 0 || sx >= selW) continue;
      if (selData[selRowOff + sx] > 0 && buf.data[(rowOff + x) * 4 + 3] > 0) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Extracts pixels falling inside `selection` (or the full buffer when selection is null).
 * Always returns `hasContent` so callers avoid wiping the clipboard with blank pixels.
 */
export function extractSelectionPixels(
  buf: PixelBuffer,
  selection: SelectionMask | null,
  offsetX = 0,
  offsetY = 0
): { buffer: PixelBuffer; hasContent: boolean } {
  const out = new Uint8ClampedArray(buf.data.length);
  if (!selection) {
    out.set(buf.data);
    let hasContent = false;
    for (let i = 3; i < out.length; i += 4) {
      if (out[i] > 0) {
        hasContent = true;
        break;
      }
    }
    return { buffer: { width: buf.width, height: buf.height, data: out }, hasContent };
  }

  const ox = Math.round(offsetX);
  const oy = Math.round(offsetY);
  const selW = selection.width;
  const selH = selection.height;
  const selData = selection.data;
  let hasContent = false;

  for (let y = 0; y < buf.height; y++) {
    const sy = y + oy;
    if (sy < 0 || sy >= selH) continue;
    const rowOff = y * buf.width;
    const selRowOff = sy * selW;
    for (let x = 0; x < buf.width; x++) {
      const sx = x + ox;
      if (sx < 0 || sx >= selW) continue;
      const w = selData[selRowOff + sx] / 255;
      if (w <= 0) continue;
      const p = (rowOff + x) * 4;
      const a = clampByte(buf.data[p + 3] * w);
      if (a > 0) {
        hasContent = true;
        out[p] = buf.data[p];
        out[p + 1] = buf.data[p + 1];
        out[p + 2] = buf.data[p + 2];
        out[p + 3] = a;
      }
    }
  }
  return { buffer: { width: buf.width, height: buf.height, data: out }, hasContent };
}

/**
 * Extracts selected pixels for the clipboard and returns the buffer with those pixels cleared.
 */
export function applySelectionCutOnBuffer(
  buf: PixelBuffer,
  selection: SelectionMask | null,
  offsetX = 0,
  offsetY = 0
): { copied: PixelBuffer; remaining: PixelBuffer; hasContent: boolean } {
  const { buffer: copied, hasContent } = extractSelectionPixels(buf, selection, offsetX, offsetY);
  if (!hasContent) {
    return { copied, remaining: buf, hasContent: false };
  }
  const remaining = clearSelectionPixels(buf, selection, offsetX, offsetY);
  return { copied, remaining, hasContent: true };
}
