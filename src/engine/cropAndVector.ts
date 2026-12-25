import { AnchorPoint, DocumentState, PixelBuffer } from './types';
import { clampByte } from './color';

/**
 * Sample a closed or open cubic Bezier AnchorPoint path into a dense polyline.
 */
export function flattenBezierPath(points: AnchorPoint[], closed: boolean, stepsPerSeg = 14): Array<{ x: number; y: number }> {
  if (points.length === 0) return [];
  if (points.length === 1) return [{ x: points[0].x, y: points[0].y }];
  const out: Array<{ x: number; y: number }> = [{ x: points[0].x, y: points[0].y }];
  const segCount = closed ? points.length : points.length - 1;
  for (let i = 0; i < segCount; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    const isStraight =
      p0.outX === p0.x &&
      p0.outY === p0.y &&
      p1.inX === p1.x &&
      p1.inY === p1.y;
    if (isStraight) {
      out.push({ x: p1.x, y: p1.y });
      continue;
    }
    for (let s = 1; s <= stepsPerSeg; s++) {
      const t = s / stepsPerSeg;
      const mt = 1 - t;
      const x =
        mt * mt * mt * p0.x +
        3 * mt * mt * t * p0.outX +
        3 * mt * t * t * p1.inX +
        t * t * t * p1.x;
      const y =
        mt * mt * mt * p0.y +
        3 * mt * mt * t * p0.outY +
        3 * mt * t * t * p1.inY +
        t * t * t * p1.y;
      out.push({ x, y });
    }
  }
  return out;
}

/**
 * Rasterize a resolution-independent Vector Mask path into an 8-bit coverage mask (0..255)
 * with optional feathering and invert, purely in TypeScript for compositor & headless parity.
 */
export function rasterizeVectorMaskToAlpha(
  width: number,
  height: number,
  points: AnchorPoint[],
  closed = true,
  inverted = false,
  feather = 0
): Uint8Array {
  const alpha = new Uint8Array(width * height);
  if (points.length < 3) {
    alpha.fill(inverted ? 0 : 255);
    return alpha;
  }

  const poly = flattenBezierPath(points, closed, 12);
  let minY = height;
  let maxY = 0;
  for (const pt of poly) {
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(height - 1, Math.ceil(maxY));

  const intersections: number[] = [];
  for (let y = yStart; y <= yEnd; y++) {
    const sy = y + 0.5;
    intersections.length = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if ((a.y <= sy && b.y > sy) || (b.y <= sy && a.y > sy)) {
        const t = (sy - a.y) / (b.y - a.y);
        intersections.push(a.x + t * (b.x - a.x));
      }
    }
    intersections.sort((a, b) => a - b);
    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(intersections[k] - 0.5));
      const x1 = Math.min(width - 1, Math.floor(intersections[k + 1] - 0.5));
      const rowOff = y * width;
      for (let x = x0; x <= x1; x++) {
        alpha[rowOff + x] = 255;
      }
    }
  }

  if (inverted) {
    for (let i = 0; i < alpha.length; i++) alpha[i] = 255 - alpha[i];
  }

  const rad = Math.min(24, Math.max(0, Math.round(feather)));
  if (rad > 0) {
    // Separable fast box blur for smooth vector mask feathering
    const tmp = new Uint8Array(width * height);
    const win = rad * 2 + 1;
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      let sum = 0;
      for (let dx = -rad; dx <= rad; dx++) {
        sum += alpha[rowOff + Math.max(0, Math.min(width - 1, dx))];
      }
      for (let x = 0; x < width; x++) {
        tmp[rowOff + x] = Math.round(sum / win);
        const remIdx = Math.max(0, x - rad);
        const addIdx = Math.min(width - 1, x + rad + 1);
        sum += alpha[rowOff + addIdx] - alpha[rowOff + remIdx];
      }
    }
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = -rad; dy <= rad; dy++) {
        sum += tmp[Math.max(0, Math.min(height - 1, dy)) * width + x];
      }
      for (let y = 0; y < height; y++) {
        alpha[y * width + x] = Math.round(sum / win);
        const remY = Math.max(0, y - rad);
        const addY = Math.min(height - 1, y + rad + 1);
        sum += tmp[addY * width + x] - tmp[remY * width + x];
      }
    }
  }

  return alpha;
}

/**
 * Ramer-Douglas-Peucker simplification + smooth Catmull-Rom cubic Bezier handle fitting
 * for Adobe Photoshop Freeform Pen strokes.
 */
export function fitFreeformPenPath(
  rawPoints: Array<{ x: number; y: number }>,
  tolerance = 3.5
): { points: AnchorPoint[]; closed: boolean } {
  if (rawPoints.length < 2) {
    return {
      points: rawPoints.map((p) => ({ x: p.x, y: p.y, inX: p.x, inY: p.y, outX: p.x, outY: p.y })),
      closed: false,
    };
  }

  // Check if end loops back close to start -> auto-close like Photoshop Freeform Pen
  const first = rawPoints[0];
  const last = rawPoints[rawPoints.length - 1];
  const closed = rawPoints.length >= 6 && Math.hypot(last.x - first.x, last.y - first.y) < 18;
  const input = closed ? rawPoints.slice(0, -1) : rawPoints;

  const perpDist = (pt: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(pt.x - a.x, pt.y - a.y);
    const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
    return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
  };

  const rdp = (pts: Array<{ x: number; y: number }>, eps: number): Array<{ x: number; y: number }> => {
    if (pts.length <= 2) return pts;
    let maxD = 0;
    let maxIdx = 0;
    const a = pts[0];
    const b = pts[pts.length - 1];
    for (let i = 1; i < pts.length - 1; i++) {
      const d = perpDist(pts[i], a, b);
      if (d > maxD) {
        maxD = d;
        maxIdx = i;
      }
    }
    if (maxD > eps) {
      const left = rdp(pts.slice(0, maxIdx + 1), eps);
      const right = rdp(pts.slice(maxIdx), eps);
      return [...left.slice(0, -1), ...right];
    }
    return [a, b];
  };

  const simplified = rdp(input, Math.max(1, tolerance));
  const n = simplified.length;
  const anchors: AnchorPoint[] = simplified.map((p, i) => {
    const prev = i > 0 ? simplified[i - 1] : closed ? simplified[n - 1] : p;
    const next = i < n - 1 ? simplified[i + 1] : closed ? simplified[0] : p;
    const tx = (next.x - prev.x) / 6;
    const ty = (next.y - prev.y) / 6;
    return {
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      inX: Math.round((i === 0 && !closed ? p.x : p.x - tx) * 10) / 10,
      inY: Math.round((i === 0 && !closed ? p.y : p.y - ty) * 10) / 10,
      outX: Math.round((i === n - 1 && !closed ? p.x : p.x + tx) * 10) / 10,
      outY: Math.round((i === n - 1 && !closed ? p.y : p.y + ty) * 10) / 10,
    };
  });

  return { points: anchors, closed };
}

function solveLinear8(A: number[][], b: number[]): number[] {
  const n = 8;
  const M = A.map((row, r) => [...row, b[r]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[pivot][col])) pivot = row;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const div = Math.abs(M[col][col]) < 1e-10 ? 1e-10 : M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j++) M[row][j] -= factor * M[col][j];
    }
  }
  return M.map((r) => r[n]);
}

function sampleBilinear(buf: PixelBuffer, sx: number, sy: number): [number, number, number, number] {
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  if (x0 < 0 || y0 < 0 || x0 >= buf.width || y0 >= buf.height) {
    return [0, 0, 0, 0];
  }
  const x1 = Math.min(buf.width - 1, x0 + 1);
  const y1 = Math.min(buf.height - 1, y0 + 1);
  const fx = sx - x0;
  const fy = sy - y0;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  const i00 = (y0 * buf.width + x0) * 4;
  const i10 = (y0 * buf.width + x1) * 4;
  const i01 = (y1 * buf.width + x0) * 4;
  const i11 = (y1 * buf.width + x1) * 4;
  const d = buf.data;

  const a = d[i00 + 3] * w00 + d[i10 + 3] * w10 + d[i01 + 3] * w01 + d[i11 + 3] * w11;
  if (a < 0.5) return [0, 0, 0, 0];
  const r = d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11;
  const g = d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11;
  const b = d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11;
  return [clampByte(r), clampByte(g), clampByte(b), clampByte(a)];
}

/**
 * Projective 4-corner homography warp used by Perspective Crop:
 * maps output rectangle (0,0)-(outW,outH) onto arbitrary source quad [TL, TR, BR, BL].
 */
export function warpQuadPerspectiveBuffer(
  src: PixelBuffer,
  quad: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }],
  outWidth: number,
  outHeight: number
): PixelBuffer {
  const w = Math.max(4, Math.round(outWidth));
  const h = Math.max(4, Math.round(outHeight));
  const dstCorners = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];

  // Solve homography H mapping dst(u, v) -> src(x, y)
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const u = dstCorners[i].x;
    const v = dstCorners[i].y;
    const x = quad[i].x;
    const y = quad[i].y;
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  const c = solveLinear8(A, b);
  const out = new Uint8ClampedArray(w * h * 4);

  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const denom = c[6] * px + c[7] * py + 1;
      if (Math.abs(denom) < 1e-6) continue;
      const sx = (c[0] * px + c[1] * py + c[2]) / denom;
      const sy = (c[3] * px + c[4] * py + c[5]) / denom;
      const [r, g, bVal, a] = sampleBilinear(src, sx, sy);
      const di = (py * w + px) * 4;
      out[di] = r;
      out[di + 1] = g;
      out[di + 2] = bVal;
      out[di + 3] = a;
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * Infill transparent pixels created by Crop expansion or Straighten rotation
 * using fast neighbor-propagation harmonic diffusion (Content-Aware Crop).
 */
export function fillContentAwareEdges(buf: PixelBuffer): PixelBuffer {
  const { width, height, data } = buf;
  const cur = new Uint8ClampedArray(data);
  const next = new Uint8ClampedArray(data);
  const maxPasses = Math.min(96, Math.max(24, Math.round(Math.max(width, height) * 0.25)));

  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        if (cur[idx + 3] >= 240) continue;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = (ny * width + nx) * 4;
            if (cur[nIdx + 3] >= 180) {
              sumR += cur[nIdx];
              sumG += cur[nIdx + 1];
              sumB += cur[nIdx + 2];
              count++;
            }
          }
        }
        if (count > 0) {
          next[idx] = clampByte(sumR / count);
          next[idx + 1] = clampByte(sumG / count);
          next[idx + 2] = clampByte(sumB / count);
          next[idx + 3] = 255;
          changed = true;
        }
      }
    }
    cur.set(next);
    if (!changed) break;
  }

  return { width, height, data: cur };
}

/**
 * Crop & optionally Straighten (rotate) + Content-Aware fill + resample a PixelBuffer.
 */
export function cropStraightenBuffer(
  buf: PixelBuffer,
  tx: number,
  ty: number,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  targetW: number,
  targetH: number,
  straightenAngleDeg = 0,
  contentAware = false
): PixelBuffer {
  const cw = Math.max(4, Math.round(cropW));
  const ch = Math.max(4, Math.round(cropH));
  const ow = Math.max(4, Math.round(targetW));
  const oh = Math.max(4, Math.round(targetH));

  const centerX = cropX + cropW / 2;
  const centerY = cropY + cropH / 2;
  const rad = (-straightenAngleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let py = 0; py < oh; py++) {
    const v = ((py + 0.5) / oh) * ch - ch / 2;
    for (let px = 0; px < ow; px++) {
      const u = ((px + 0.5) / ow) * cw - cw / 2;
      const docX = centerX + u * cosA - v * sinA;
      const docY = centerY + u * sinA + v * cosA;
      const sx = docX - tx;
      const sy = docY - ty;
      const [r, g, bVal, a] = sampleBilinear(buf, sx, sy);
      const di = (py * ow + px) * 4;
      out[di] = r;
      out[di + 1] = g;
      out[di + 2] = bVal;
      out[di + 3] = a;
    }
  }

  const res: PixelBuffer = { width: ow, height: oh, data: out };
  return contentAware ? fillContentAwareEdges(res) : res;
}

/**
 * Pure document-level Crop helper (reusable by tests & verification runner).
 */
export function applyCropToDocumentState(
  doc: DocumentState,
  cropRect: { x: number; y: number; width: number; height: number; quad?: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] },
  options: {
    targetWidth?: number | null;
    targetHeight?: number | null;
    targetResolution?: number | null;
    straightenAngle?: number;
    deleteCroppedPixels?: boolean;
    contentAwareCrop?: boolean;
  } = {}
): DocumentState {
  const cw = Math.max(8, Math.round(cropRect.width));
  const ch = Math.max(8, Math.round(cropRect.height));
  const outW = options.targetWidth && options.targetWidth >= 8 ? Math.round(options.targetWidth) : cw;
  const outH = options.targetHeight && options.targetHeight >= 8 ? Math.round(options.targetHeight) : ch;
  const angle = options.straightenAngle ?? 0;
  const deletePixels = options.deleteCroppedPixels ?? true;
  const contentAware = Boolean(options.contentAwareCrop);
  const scaleX = outW / cw;
  const scaleY = outH / ch;

  const layers = doc.layers.map((l) => {
    if (cropRect.quad && l.pixels) {
      const localQuad: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] = [
        { x: cropRect.quad[0].x - l.transform.x, y: cropRect.quad[0].y - l.transform.y },
        { x: cropRect.quad[1].x - l.transform.x, y: cropRect.quad[1].y - l.transform.y },
        { x: cropRect.quad[2].x - l.transform.x, y: cropRect.quad[2].y - l.transform.y },
        { x: cropRect.quad[3].x - l.transform.x, y: cropRect.quad[3].y - l.transform.y },
      ];
      let warped = warpQuadPerspectiveBuffer(l.pixels, localQuad, outW, outH);
      if (contentAware) warped = fillContentAwareEdges(warped);
      return {
        ...l,
        pixels: warped,
        transform: { ...l.transform, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      };
    }

    if (!deletePixels && Math.abs(angle) < 0.05 && outW === cw && outH === ch && !contentAware) {
      return {
        ...l,
        transform: {
          ...l.transform,
          x: l.transform.x - cropRect.x,
          y: l.transform.y - cropRect.y,
        },
      };
    }

    const nextMask = l.mask
      ? cropStraightenBuffer(l.mask, 0, 0, cropRect.x, cropRect.y, cw, ch, outW, outH, angle, false)
      : l.mask;

    if (l.pixels) {
      const cropped = cropStraightenBuffer(
        l.pixels,
        l.transform.x,
        l.transform.y,
        cropRect.x,
        cropRect.y,
        cw,
        ch,
        outW,
        outH,
        angle,
        contentAware
      );
      return {
        ...l,
        pixels: cropped,
        mask: nextMask,
        transform: { ...l.transform, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      };
    }

    return {
      ...l,
      mask: nextMask,
      transform: {
        ...l.transform,
        x: (l.transform.x - cropRect.x) * scaleX,
        y: (l.transform.y - cropRect.y) * scaleY,
        scaleX: l.transform.scaleX * scaleX,
        scaleY: l.transform.scaleY * scaleY,
        rotation: l.transform.rotation + angle,
      },
    };
  });

  return {
    ...doc,
    width: outW,
    height: outH,
    dpi: options.targetResolution && options.targetResolution >= 1 ? Math.round(options.targetResolution) : doc.dpi,
    panX: 0,
    panY: 0,
    layers,
    selection: null,
  };
}
