import { PixelBuffer, SelectionMask } from './types';
import { clampByte, hexToRgb } from './color';

export function computeSelectionBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number
): SelectionMask['bounds'] {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[y * width + x] > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export function createEmptySelection(width: number, height: number): SelectionMask {
  return { width, height, data: new Uint8ClampedArray(width * height), bounds: null };
}

export function createSelectAll(width: number, height: number): SelectionMask {
  const data = new Uint8ClampedArray(width * height);
  data.fill(255);
  return { width, height, data, bounds: { x: 0, y: 0, width, height } };
}

/**
 * Returns true if the selection covers the entire document canvas (e.g. Ctrl+A).
 */
export function isFullCanvasSelection(selection: SelectionMask | null | undefined, width: number, height: number): boolean {
  if (!selection || !selection.bounds) return false;
  const { bounds, data } = selection;
  if (bounds.x !== 0 || bounds.y !== 0 || bounds.width !== width || bounds.height !== height) return false;
  if (selection.width !== width || selection.height !== height || data.length !== width * height) return false;
  for (let i = 0; i < data.length; i++) {
    if (data[i] <= 127) return false;
  }
  return true;
}

/**
 * Returns true if the selection is a solid axis-aligned rectangle matching its bounds
 * (including Ctrl+A Select All and Rectangular Marquee), enabling crisp vector marching ants.
 */
export function isRectangularSelection(selection: SelectionMask | null | undefined): boolean {
  if (!selection || !selection.bounds) return false;
  const { width, height, data, bounds } = selection;
  const x0 = Math.max(0, Math.floor(bounds.x));
  const y0 = Math.max(0, Math.floor(bounds.y));
  const x1 = Math.min(width - 1, Math.floor(bounds.x + bounds.width - 1));
  const y1 = Math.min(height - 1, Math.floor(bounds.y + bounds.height - 1));
  if (x1 < x0 || y1 < y0) return false;
  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      if (data[row + x] <= 127) return false;
    }
  }
  return true;
}

export function createRectSelection(
  width: number,
  height: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  mode: 'replace' | 'add' | 'subtract' = 'replace',
  existing?: SelectionMask | null
): SelectionMask {
  const data = existing && mode !== 'replace' ? new Uint8ClampedArray(existing.data) : new Uint8ClampedArray(width * height);
  const x0 = Math.max(0, Math.round(Math.min(rx, rx + rw)));
  const y0 = Math.max(0, Math.round(Math.min(ry, ry + rh)));
  const x1 = Math.min(width - 1, Math.round(Math.max(rx, rx + rw)));
  const y1 = Math.min(height - 1, Math.round(Math.max(ry, ry + rh)));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = y * width + x;
      if (mode === 'subtract') data[idx] = 0;
      else data[idx] = 255;
    }
  }
  return { width, height, data, bounds: computeSelectionBounds(data, width, height) };
}

export function createEllipseSelection(
  width: number,
  height: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  mode: 'replace' | 'add' | 'subtract' = 'replace',
  existing?: SelectionMask | null
): SelectionMask {
  const data = existing && mode !== 'replace' ? new Uint8ClampedArray(existing.data) : new Uint8ClampedArray(width * height);
  const x0 = Math.min(rx, rx + rw);
  const y0 = Math.min(ry, ry + rh);
  const aw = Math.max(1, Math.abs(rw) / 2);
  const ah = Math.max(1, Math.abs(rh) / 2);
  const cx = x0 + aw;
  const cy = y0 + ah;

  const minX = Math.max(0, Math.floor(cx - aw));
  const maxX = Math.min(width - 1, Math.ceil(cx + aw));
  const minY = Math.max(0, Math.floor(cy - ah));
  const maxY = Math.min(height - 1, Math.ceil(cy + ah));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const nx = (x - cx) / aw;
      const ny = (y - cy) / ah;
      const d = nx * nx + ny * ny;
      if (d <= 1) {
        const idx = y * width + x;
        const aa = d > 0.92 ? clampByte(((1 - d) / 0.08) * 255) : 255;
        if (mode === 'subtract') data[idx] = Math.max(0, data[idx] - aa);
        else data[idx] = Math.max(data[idx], aa);
      }
    }
  }
  return { width, height, data, bounds: computeSelectionBounds(data, width, height) };
}

export function createPolygonSelection(
  width: number,
  height: number,
  points: Array<{ x: number; y: number }>,
  mode: 'replace' | 'add' | 'subtract' = 'replace',
  existing?: SelectionMask | null
): SelectionMask {
  const data = existing && mode !== 'replace' ? new Uint8ClampedArray(existing.data) : new Uint8ClampedArray(width * height);
  if (points.length < 3) return { width, height, data, bounds: computeSelectionBounds(data, width, height) };

  let minY = height;
  let maxY = 0;
  let minX = width;
  let maxX = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  minY = Math.max(0, Math.floor(minY));
  maxY = Math.min(height - 1, Math.ceil(maxY));
  minX = Math.max(0, Math.floor(minX));
  maxX = Math.min(width - 1, Math.ceil(maxX));

  if (maxY < minY || maxX < minX) {
    return { width, height, data, bounds: existing && mode !== 'replace' ? computeSelectionBounds(data, width, height) : null };
  }

  // Fast scanline rasterizer (O(height * avgIntersections)) — 1000x+ faster than per-pixel raycasting
  const n = points.length;
  const fillVal = mode === 'subtract' ? 0 : 255;
  const nodes: number[] = [];
  let rMinX = width;
  let rMinY = height;
  let rMaxX = -1;
  let rMaxY = -1;

  for (let y = minY; y <= maxY; y++) {
    nodes.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = points[i].y;
      const yj = points[j].y;
      if ((yi > y) !== (yj > y)) {
        const xi = points[i].x;
        const xj = points[j].x;
        nodes.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
      }
    }
    if (nodes.length < 2) continue;
    nodes.sort((a, b) => a - b);

    const rowOff = y * width;
    for (let k = 0; k + 1 < nodes.length; k += 2) {
      let sx = Math.ceil(nodes[k]);
      let ex = Math.floor(nodes[k + 1] - 1e-6);
      if (nodes[k + 1] === Math.floor(nodes[k + 1])) {
        // Match strict `<` check from raycast: fill x strictly less than right crossing unless inclusive edge
        ex = Math.floor(nodes[k + 1]) - 1;
        if (nodes[k] < nodes[k + 1] && ex < sx && nodes[k + 1] > sx) ex = sx;
      }
      if (sx < 0) sx = 0;
      if (ex >= width) ex = width - 1;
      if (sx > ex) continue;
      data.fill(fillVal, rowOff + sx, rowOff + ex + 1);
      if (sx < rMinX) rMinX = sx;
      if (ex > rMaxX) rMaxX = ex;
      if (y < rMinY) rMinY = y;
      if (y > rMaxY) rMaxY = y;
    }
  }

  const bounds =
    mode === 'replace'
      ? rMaxX >= rMinX && rMaxY >= rMinY
        ? { x: rMinX, y: rMinY, width: rMaxX - rMinX + 1, height: rMaxY - rMinY + 1 }
        : null
      : computeSelectionBounds(data, width, height);

  return { width, height, data, bounds };
}

// Snap point to strongest nearby Sobel edge gradient (Magnetic Lasso)
export function snapToNearestEdge(buf: PixelBuffer, x: number, y: number, searchRadius = 10): { x: number; y: number } {
  const { width, height, data } = buf;
  const cx = Math.max(1, Math.min(width - 2, Math.round(x)));
  const cy = Math.max(1, Math.min(height - 2, Math.round(y)));
  let bestX = cx;
  let bestY = cy;
  let bestMag = -1;

  for (let dy = -searchRadius; dy <= searchRadius; dy++) {
    const py = cy + dy;
    if (py < 1 || py >= height - 1) continue;
    for (let dx = -searchRadius; dx <= searchRadius; dx++) {
      const px = cx + dx;
      if (px < 1 || px >= width - 1) continue;
      const lum = (xx: number, yy: number) => {
        const i = (yy * width + xx) * 4;
        return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      };
      const gx = lum(px + 1, py) - lum(px - 1, py);
      const gy = lum(px, py + 1) - lum(px, py - 1);
      const mag = gx * gx + gy * gy;
      if (mag > bestMag) {
        bestMag = mag;
        bestX = px;
        bestY = py;
      }
    }
  }
  return bestMag > 160 ? { x: bestX, y: bestY } : { x: cx, y: cy };
}

// Magic Wand / Quick Selection fast scanline flood fill
export function magicWandSelect(
  buf: PixelBuffer,
  startX: number,
  startY: number,
  tolerance = 32,
  contiguous = true,
  mode: 'replace' | 'add' | 'subtract' = 'replace',
  existing?: SelectionMask | null
): SelectionMask {
  const { width, height, data } = buf;
  const total = width * height;
  const mask = existing && mode !== 'replace' ? new Uint8ClampedArray(existing.data) : new Uint8ClampedArray(total);
  const sx = Math.max(0, Math.min(width - 1, Math.round(startX)));
  const sy = Math.max(0, Math.min(height - 1, Math.round(startY)));
  const sIdx = (sy * width + sx) * 4;
  const tr = data[sIdx], tg = data[sIdx + 1], tb = data[sIdx + 2], ta = data[sIdx + 3];
  const tolSq = tolerance * tolerance * 3;
  const fillVal = mode === 'subtract' ? 0 : 255;

  let rMinX = width;
  let rMinY = height;
  let rMaxX = -1;
  let rMaxY = -1;

  if (!contiguous) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const i = row + x;
        const p = i * 4;
        const dr = data[p] - tr;
        const dg = data[p + 1] - tg;
        const db = data[p + 2] - tb;
        const da = data[p + 3] - ta;
        if (dr * dr + dg * dg + db * db + da * da <= tolSq) {
          mask[i] = fillVal;
          if (x < rMinX) rMinX = x;
          if (x > rMaxX) rMaxX = x;
          if (y < rMinY) rMinY = y;
          if (y > rMaxY) rMaxY = y;
        }
      }
    }
  } else {
    const visited = new Uint8Array(total);
    // Scanline stack storing (y << 16 | xStart) avoids huge allocations when images < 65535px
    const stackX: number[] = [sx];
    const stackY: number[] = [sy];

    while (stackX.length > 0) {
      const x0 = stackX.pop()!;
      const y = stackY.pop()!;
      const row = y * width;
      if (visited[row + x0]) continue;

      const p0 = (row + x0) * 4;
      const dr0 = data[p0] - tr;
      const dg0 = data[p0 + 1] - tg;
      const db0 = data[p0 + 2] - tb;
      const da0 = data[p0 + 3] - ta;
      if (dr0 * dr0 + dg0 * dg0 + db0 * db0 + da0 * da0 > tolSq) continue;

      let lx = x0;
      while (lx > 0 && !visited[row + lx - 1]) {
        const p = (row + lx - 1) * 4;
        const dr = data[p] - tr;
        const dg = data[p + 1] - tg;
        const db = data[p + 2] - tb;
        const da = data[p + 3] - ta;
        if (dr * dr + dg * dg + db * db + da * da > tolSq) break;
        lx--;
      }

      let rx = x0;
      while (rx < width - 1 && !visited[row + rx + 1]) {
        const p = (row + rx + 1) * 4;
        const dr = data[p] - tr;
        const dg = data[p + 1] - tg;
        const db = data[p + 2] - tb;
        const da = data[p + 3] - ta;
        if (dr * dr + dg * dg + db * db + da * da > tolSq) break;
        rx++;
      }

      visited.fill(1, row + lx, row + rx + 1);
      mask.fill(fillVal, row + lx, row + rx + 1);
      if (lx < rMinX) rMinX = lx;
      if (rx > rMaxX) rMaxX = rx;
      if (y < rMinY) rMinY = y;
      if (y > rMaxY) rMaxY = y;

      if (y > 0) {
        const upRow = (y - 1) * width;
        let inSpan = false;
        for (let x = lx; x <= rx; x++) {
          const idx = upRow + x;
          if (!visited[idx]) {
            const p = idx * 4;
            const dr = data[p] - tr;
            const dg = data[p + 1] - tg;
            const db = data[p + 2] - tb;
            const da = data[p + 3] - ta;
            if (dr * dr + dg * dg + db * db + da * da <= tolSq) {
              if (!inSpan) {
                stackX.push(x);
                stackY.push(y - 1);
                inSpan = true;
              }
            } else {
              inSpan = false;
            }
          } else {
            inSpan = false;
          }
        }
      }

      if (y < height - 1) {
        const dnRow = (y + 1) * width;
        let inSpan = false;
        for (let x = lx; x <= rx; x++) {
          const idx = dnRow + x;
          if (!visited[idx]) {
            const p = idx * 4;
            const dr = data[p] - tr;
            const dg = data[p + 1] - tg;
            const db = data[p + 2] - tb;
            const da = data[p + 3] - ta;
            if (dr * dr + dg * dg + db * db + da * da <= tolSq) {
              if (!inSpan) {
                stackX.push(x);
                stackY.push(y + 1);
                inSpan = true;
              }
            } else {
              inSpan = false;
            }
          } else {
            inSpan = false;
          }
        }
      }
    }
  }

  const bounds =
    mode === 'replace'
      ? rMaxX >= rMinX && rMaxY >= rMinY
        ? { x: rMinX, y: rMinY, width: rMaxX - rMinX + 1, height: rMaxY - rMinY + 1 }
        : null
      : computeSelectionBounds(mask, width, height);

  return { width, height, data: mask, bounds };
}

// Object Selection: segments foreground subject inside dragged bounding box against box-perimeter background
export function objectSelectInBox(
  buf: PixelBuffer,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  tolerance = 32,
  mode: 'replace' | 'add' | 'subtract' = 'replace',
  existing?: SelectionMask | null
): SelectionMask {
  const { width, height, data } = buf;
  const mask = existing && mode !== 'replace' ? new Uint8ClampedArray(existing.data) : new Uint8ClampedArray(width * height);
  const x0 = Math.max(0, Math.round(Math.min(rx, rx + rw)));
  const y0 = Math.max(0, Math.round(Math.min(ry, ry + rh)));
  const x1 = Math.min(width - 1, Math.round(Math.max(rx, rx + rw)));
  const y1 = Math.min(height - 1, Math.round(Math.max(ry, ry + rh)));
  if (x1 - x0 < 3 || y1 - y0 < 3) {
    return createRectSelection(width, height, rx, ry, rw, rh, mode, existing);
  }

  // Estimate background color along the 2px perimeter of the bounding box
  let bgR = 0, bgG = 0, bgB = 0, bgA = 0, count = 0;
  for (let x = x0; x <= x1; x++) {
    for (const y of [y0, y1]) {
      const p = (y * width + x) * 4;
      bgR += data[p];
      bgG += data[p + 1];
      bgB += data[p + 2];
      bgA += data[p + 3];
      count++;
    }
  }
  for (let y = y0 + 1; y < y1; y++) {
    for (const x of [x0, x1]) {
      const p = (y * width + x) * 4;
      bgR += data[p];
      bgG += data[p + 1];
      bgB += data[p + 2];
      bgA += data[p + 3];
      count++;
    }
  }
  bgR /= Math.max(1, count);
  bgG /= Math.max(1, count);
  bgB /= Math.max(1, count);
  bgA /= Math.max(1, count);

  const thresh = Math.max(18, tolerance * 1.35);
  let fgCount = 0;
  const localMask = new Uint8Array((x1 - x0 + 1) * (y1 - y0 + 1));
  const bw = x1 - x0 + 1;

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = (y * width + x) * 4;
      const dist = Math.hypot(data[p] - bgR, data[p + 1] - bgG, data[p + 2] - bgB, (data[p + 3] - bgA) * 0.8);
      if (dist > thresh) {
        localMask[(y - y0) * bw + (x - x0)] = 255;
        fgCount++;
      }
    }
  }

  // Fallback to full box if box has uniform color (no distinct perimeter vs interior contrast)
  const boxArea = bw * (y1 - y0 + 1);
  if (fgCount < Math.max(4, boxArea * 0.015)) {
    return createRectSelection(width, height, rx, ry, rw, rh, mode, existing);
  }

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (localMask[(y - y0) * bw + (x - x0)] > 0) {
        const idx = y * width + x;
        mask[idx] = mode === 'subtract' ? 0 : 255;
      }
    }
  }
  return { width, height, data: mask, bounds: computeSelectionBounds(mask, width, height) };
}

export function selectByColorRange(
  buf: PixelBuffer,
  targetHex: string,
  fuzziness: number
): SelectionMask {
  const { width, height, data } = buf;
  const rgb = hexToRgb(targetHex);
  const mask = new Uint8ClampedArray(width * height);
  const maxDist = Math.max(8, fuzziness * 2.5);

  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    const d = Math.hypot(data[p] - rgb.r, data[p + 1] - rgb.g, data[p + 2] - rgb.b);
    if (d <= maxDist) {
      mask[i] = d < maxDist * 0.6 ? 255 : clampByte(((maxDist - d) / (maxDist * 0.4)) * 255);
    }
  }
  return { width, height, data: mask, bounds: computeSelectionBounds(mask, width, height) };
}

export function invertSelection(sel: SelectionMask): SelectionMask {
  const data = new Uint8ClampedArray(sel.data.length);
  for (let i = 0; i < data.length; i++) data[i] = 255 - sel.data[i];
  return { width: sel.width, height: sel.height, data, bounds: computeSelectionBounds(data, sel.width, sel.height) };
}

export function featherSelection(sel: SelectionMask, radius: number): SelectionMask {
  const r = Math.max(1, Math.min(25, Math.round(radius)));
  const { width, height, data } = sel;
  const activeBounds = sel.bounds ?? computeSelectionBounds(data, width, height);
  if (!activeBounds) {
    return { width, height, data: new Uint8ClampedArray(width * height), bounds: null };
  }

  const out = new Uint8ClampedArray(width * height);
  const bx0 = Math.max(0, activeBounds.x - r);
  const by0 = Math.max(0, activeBounds.y - r);
  const bx1 = Math.min(width - 1, activeBounds.x + activeBounds.width - 1 + r);
  const by1 = Math.min(height - 1, activeBounds.y + activeBounds.height - 1 + r);
  const rw = bx1 - bx0 + 1;
  const rh = by1 - by0 + 1;
  const win = r * 2 + 1;
  const invWin = 1 / win;
  const wm1 = width - 1;
  const hm1 = height - 1;

  // O(1) sliding window separable box blur restricted to the dirty ROI
  const horiz = new Float32Array(rw * rh);
  for (let ly = 0; ly < rh; ly++) {
    const y = by0 + ly;
    const rowOff = y * width;
    const hRow = ly * rw;
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      const sx = bx0 + k < 0 ? 0 : bx0 + k > wm1 ? wm1 : bx0 + k;
      sum += data[rowOff + sx];
    }
    horiz[hRow] = sum * invWin;
    for (let lx = 1; lx < rw; lx++) {
      const x = bx0 + lx;
      const remX = x - r - 1 < 0 ? 0 : x - r - 1;
      const addX = x + r > wm1 ? wm1 : x + r;
      sum += data[rowOff + addX] - data[rowOff + remX];
      horiz[hRow + lx] = sum * invWin;
    }
  }

  let rMinX = width;
  let rMinY = height;
  let rMaxX = -1;
  let rMaxY = -1;

  for (let lx = 0; lx < rw; lx++) {
    const x = bx0 + lx;
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      const sy = by0 + k;
      if (sy >= by0 && sy <= by1) {
        sum += horiz[(sy - by0) * rw + lx];
      } else {
        const clampedY = sy < 0 ? 0 : sy > hm1 ? hm1 : sy;
        sum += horiz[(Math.max(by0, Math.min(by1, clampedY)) - by0) * rw + lx];
      }
    }
    const v0 = clampByte(sum * invWin);
    if (v0 > 0) {
      out[by0 * width + x] = v0;
      if (x < rMinX) rMinX = x;
      if (x > rMaxX) rMaxX = x;
      if (by0 < rMinY) rMinY = by0;
      if (by0 > rMaxY) rMaxY = by0;
    }

    for (let ly = 1; ly < rh; ly++) {
      const y = by0 + ly;
      const remY = Math.max(0, y - r - 1) - by0;
      const addY = Math.min(hm1, y + r) - by0;
      const remVal = remY >= 0 && remY < rh ? horiz[remY * rw + lx] : 0;
      const addVal = addY >= 0 && addY < rh ? horiz[addY * rw + lx] : 0;
      sum += addVal - remVal;
      const v = clampByte(sum * invWin);
      if (v > 0) {
        out[y * width + x] = v;
        if (x < rMinX) rMinX = x;
        if (x > rMaxX) rMaxX = x;
        if (y < rMinY) rMinY = y;
        if (y > rMaxY) rMaxY = y;
      }
    }
  }

  const bounds =
    rMaxX >= rMinX && rMaxY >= rMinY
      ? { x: rMinX, y: rMinY, width: rMaxX - rMinX + 1, height: rMaxY - rMinY + 1 }
      : null;

  return { width, height, data: out, bounds };
}

export function expandOrContractSelection(sel: SelectionMask, deltaPx: number): SelectionMask {
  const steps = Math.min(20, Math.abs(Math.round(deltaPx)));
  const expand = deltaPx > 0;
  const { width, height } = sel;
  const activeBounds = sel.bounds ?? computeSelectionBounds(sel.data, width, height);
  if (!activeBounds || steps === 0) {
    return { width, height, data: new Uint8ClampedArray(sel.data), bounds: activeBounds };
  }

  const pad = steps + 1;
  const bx0 = Math.max(1, activeBounds.x - pad);
  const by0 = Math.max(1, activeBounds.y - pad);
  const bx1 = Math.min(width - 2, activeBounds.x + activeBounds.width - 1 + pad);
  const by1 = Math.min(height - 2, activeBounds.y + activeBounds.height - 1 + pad);

  let curr = new Uint8ClampedArray(sel.data);
  let next = new Uint8ClampedArray(sel.data);

  for (let s = 0; s < steps; s++) {
    for (let y = by0; y <= by1; y++) {
      const row = y * width;
      for (let x = bx0; x <= bx1; x++) {
        const idx = row + x;
        const c = curr[idx];
        const l = curr[idx - 1];
        const r = curr[idx + 1];
        const u = curr[idx - width];
        const d = curr[idx + width];
        if (expand) {
          let m = c > l ? c : l;
          if (r > m) m = r;
          if (u > m) m = u;
          if (d > m) m = d;
          next[idx] = m;
        } else {
          let m = c < l ? c : l;
          if (r < m) m = r;
          if (u < m) m = u;
          if (d < m) m = d;
          next[idx] = m;
        }
      }
    }
    const tmp = curr;
    curr = next;
    next = tmp;
  }

  return { width, height, data: curr, bounds: computeSelectionBounds(curr, width, height) };
}

function sampleSelectionWeight(
  selection: SelectionMask | null,
  layerX: number,
  layerY: number,
  offsetX: number,
  offsetY: number
): number {
  if (!selection) return 1;
  const docX = Math.round(layerX + offsetX);
  const docY = Math.round(layerY + offsetY);
  if (docX < 0 || docX >= selection.width || docY < 0 || docY >= selection.height) {
    return 0;
  }
  return selection.data[docY * selection.width + docX] / 255;
}

export function clearSelectionPixels(
  buf: PixelBuffer,
  selection: SelectionMask | null,
  offsetX = 0,
  offsetY = 0
): PixelBuffer {
  const out = new Uint8ClampedArray(buf.data);
  if (!selection) {
    for (let i = 0; i < buf.width * buf.height; i++) {
      out[i * 4 + 3] = 0;
    }
    return { width: buf.width, height: buf.height, data: out };
  }
  if (offsetX === 0 && offsetY === 0 && buf.width === selection.width && buf.height === selection.height) {
    const total = buf.width * buf.height;
    for (let i = 0; i < total; i++) {
      const w = selection.data[i] / 255;
      if (w > 0) {
        out[i * 4 + 3] = clampByte(out[i * 4 + 3] * (1 - w));
      }
    }
    return { width: buf.width, height: buf.height, data: out };
  }
  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      const w = sampleSelectionWeight(selection, x, y, offsetX, offsetY);
      if (w > 0) {
        const idx = (y * buf.width + x) * 4;
        out[idx + 3] = clampByte(out[idx + 3] * (1 - w));
      }
    }
  }
  return { width: buf.width, height: buf.height, data: out };
}

export function fillSelectionPixels(
  buf: PixelBuffer,
  hexColor: string,
  opacity: number,
  selection: SelectionMask | null,
  offsetX = 0,
  offsetY = 0
): PixelBuffer {
  const rgb = hexToRgb(hexColor);
  const op = Math.max(0, Math.min(1, opacity / 100));
  const out = new Uint8ClampedArray(buf.data);

  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      const selW = sampleSelectionWeight(selection, x, y, offsetX, offsetY);
      const w = selW * op;
      if (w <= 0) continue;
      const p = (y * buf.width + x) * 4;
      out[p] = clampByte(out[p] * (1 - w) + rgb.r * w);
      out[p + 1] = clampByte(out[p + 1] * (1 - w) + rgb.g * w);
      out[p + 2] = clampByte(out[p + 2] * (1 - w) + rgb.b * w);
      out[p + 3] = clampByte(Math.max(out[p + 3], 255 * w));
    }
  }
  return { width: buf.width, height: buf.height, data: out };
}

export function strokeSelectionPixels(
  buf: PixelBuffer,
  hexColor: string,
  strokeWidth: number,
  selection: SelectionMask | null,
  offsetX = 0,
  offsetY = 0
): PixelBuffer {
  const rgb = hexToRgb(hexColor);
  const { width, height } = buf;
  const out = new Uint8ClampedArray(buf.data);
  const sw = Math.max(1, Math.round(strokeWidth));

  if (!selection) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x < sw || x >= width - sw || y < sw || y >= height - sw) {
          const p = (y * width + x) * 4;
          out[p] = rgb.r;
          out[p + 1] = rgb.g;
          out[p + 2] = rgb.b;
          out[p + 3] = 255;
        }
      }
    }
    return { width, height, data: out };
  }

  const mask = selection.data;
  const mw = selection.width;
  const mh = selection.height;
  const boundary = new Uint8Array(mw * mh);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const idx = y * mw + x;
      if (mask[idx] > 127) {
        const isEdge =
          x === 0 ||
          x === mw - 1 ||
          y === 0 ||
          y === mh - 1 ||
          mask[idx - 1] <= 127 ||
          mask[idx + 1] <= 127 ||
          mask[idx - mw] <= 127 ||
          mask[idx + mw] <= 127;
        if (isEdge) boundary[idx] = 1;
      }
    }
  }

  const r = Math.max(0, Math.floor(sw / 2));
  const ox = Math.round(offsetX);
  const oy = Math.round(offsetY);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      if (!boundary[y * mw + x]) continue;
      for (let dy = -r; dy <= r; dy++) {
        const py = y + dy - oy;
        if (py < 0 || py >= height) continue;
        for (let dx = -r; dx <= r; dx++) {
          const px = x + dx - ox;
          if (px < 0 || px >= width) continue;
          if (dx * dx + dy * dy <= r * r + 1) {
            const p = (py * width + px) * 4;
            out[p] = rgb.r;
            out[p + 1] = rgb.g;
            out[p + 2] = rgb.b;
            out[p + 3] = 255;
          }
        }
      }
    }
  }

  return { width, height, data: out };
}
