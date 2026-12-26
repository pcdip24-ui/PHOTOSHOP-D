import { PixelBuffer, SelectionMask } from './types';
import { clampByte } from './color';

export type FilterId =
  | 'gaussian-blur'
  | 'motion-blur'
  | 'radial-blur'
  | 'lens-blur'
  | 'surface-blur'
  | 'smart-sharpen'
  | 'unsharp-mask'
  | 'noise-reduction'
  | 'add-noise'
  | 'median'
  | 'high-pass'
  | 'lens-correction'
  | 'perspective-correction'
  | 'wave'
  | 'ripple'
  | 'twirl'
  | 'pinch'
  | 'oil-paint'
  | 'emboss'
  | 'posterize'
  | 'pixelate'
  | 'vignette'
  | 'film-grain';

export interface FilterParams {
  id: FilterId;
  radius?: number;
  amount?: number;
  angle?: number;
  threshold?: number;
  wavelength?: number;
  amplitude?: number;
  strength?: number;
  levels?: number;
  cellSize?: number;
  monochrome?: boolean;
  vignetteSize?: number;
  distortionK?: number;
  perspectiveX?: number;
  perspectiveY?: number;
}

/** Fast inline clamp 0..255 */
function fastByte(v: number): number {
  const r = v + 0.5;
  return r <= 0 ? 0 : r >= 255 ? 255 : r | 0;
}

/**
 * Downscale a PixelBuffer using fast bilinear sampling (no DOM canvas readback stall).
 * Returns the original buffer when already within maxSide.
 */
export function downscalePixelBuffer(src: PixelBuffer, maxSide: number): PixelBuffer {
  const sw = src.width;
  const sh = src.height;
  const longest = sw > sh ? sw : sh;
  if (longest <= maxSide || maxSide <= 0) return src;
  const scale = maxSide / longest;
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));
  return resampleBilinear(src, dw, dh);
}

/**
 * Upscale (or resize) a PixelBuffer to exact targetWidth x targetHeight
 * using allocation-free bilinear interpolation.
 */
export function upscalePixelBuffer(src: PixelBuffer, targetWidth: number, targetHeight: number): PixelBuffer {
  if (src.width === targetWidth && src.height === targetHeight) return src;
  return resampleBilinear(src, targetWidth, targetHeight);
}

function resampleBilinear(src: PixelBuffer, dw: number, dh: number): PixelBuffer {
  const sw = src.width;
  const sh = src.height;
  const sData = src.data;
  const out = new Uint8ClampedArray(dw * dh * 4);
  const xRatio = sw > 1 && dw > 1 ? (sw - 1) / (dw - 1) : 0;
  const yRatio = sh > 1 && dh > 1 ? (sh - 1) / (dh - 1) : 0;
  const sw1 = sw - 1;
  const sh1 = sh - 1;

  // Precompute x indices and fractional weights once
  const x0Arr = new Int32Array(dw);
  const x1Arr = new Int32Array(dw);
  const fxArr = new Float32Array(dw);
  for (let x = 0; x < dw; x++) {
    const sx = x * xRatio;
    const x0 = sx | 0;
    const x1 = x0 < sw1 ? x0 + 1 : sw1;
    x0Arr[x] = x0 * 4;
    x1Arr[x] = x1 * 4;
    fxArr[x] = sx - x0;
  }

  for (let y = 0; y < dh; y++) {
    const sy = y * yRatio;
    const y0 = sy | 0;
    const y1 = y0 < sh1 ? y0 + 1 : sh1;
    const fy = sy - y0;
    const invFy = 1 - fy;
    const row0 = y0 * sw * 4;
    const row1 = y1 * sw * 4;
    let o = y * dw * 4;

    for (let x = 0; x < dw; x++) {
      const fx = fxArr[x];
      const invFx = 1 - fx;
      const w00 = invFx * invFy;
      const w10 = fx * invFy;
      const w01 = invFx * fy;
      const w11 = fx * fy;
      const ox0 = x0Arr[x];
      const ox1 = x1Arr[x];
      const i00 = row0 + ox0;
      const i10 = row0 + ox1;
      const i01 = row1 + ox0;
      const i11 = row1 + ox1;

      out[o] = (sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11 + 0.5) | 0;
      out[o + 1] = (sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11 + 0.5) | 0;
      out[o + 2] = (sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11 + 0.5) | 0;
      out[o + 3] = (sData[i00 + 3] * w00 + sData[i10 + 3] * w10 + sData[i01 + 3] * w01 + sData[i11 + 3] * w11 + 0.5) | 0;
      o += 4;
    }
  }
  return { width: dw, height: dh, data: out };
}

/**
 * Scale spatial filter parameters proportionally when running on a downscaled preview proxy
 * so the visual blur/distortion intensity matches the full-resolution document 1:1.
 */
export function scaleFilterParamsForProxy(params: FilterParams, scale: number): FilterParams {
  if (scale >= 0.999) return params;
  const scaled: FilterParams = { ...params };
  if (params.radius !== undefined) {
    scaled.radius = Math.max(params.radius > 0 ? 1 : 0, Math.round(params.radius * scale));
  }
  if (params.wavelength !== undefined) {
    scaled.wavelength = Math.max(4, params.wavelength * scale);
  }
  if (params.amplitude !== undefined) {
    scaled.amplitude = params.amplitude * scale;
  }
  if (params.cellSize !== undefined) {
    scaled.cellSize = Math.max(2, Math.round(params.cellSize * scale));
  }
  return scaled;
}

/** Compute 3 box radii whose repeated convolution approximates a Gaussian with sigma (Kutskir/W3C). */
function boxesForGauss(sigma: number, n = 3): number[] {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal =
    (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const sizes: number[] = [];
  for (let i = 0; i < n; i++) {
    sizes.push(Math.max(1, i < m ? wl : wu));
  }
  return sizes;
}

/** Single-pass horizontal sliding-window box blur (O(W*H), independent of radius). */
function boxBlurH(src: Uint8ClampedArray, dst: Uint8ClampedArray, w: number, h: number, r: number): void {
  if (r <= 0) {
    dst.set(src);
    return;
  }
  const win = r + r + 1;
  const inv = 1 / win;
  const wm1 = w - 1;
  const w4 = w * 4;

  for (let y = 0; y < h; y++) {
    const row = y * w4;
    let ti = row;
    let li = row;
    let ri = row + Math.min(r, wm1) * 4;
    const endRow = row + wm1 * 4;

    const fr = src[row];
    const fg = src[row + 1];
    const fb = src[row + 2];
    const fa = src[row + 3];
    const lr = src[endRow];
    const lg = src[endRow + 1];
    const lb = src[endRow + 2];
    const la = src[endRow + 3];

    let vr = (r + 1) * fr;
    let vg = (r + 1) * fg;
    let vb = (r + 1) * fb;
    let va = (r + 1) * fa;

    for (let j = 0; j < r; j++) {
      const idx = row + (j < w ? j : wm1) * 4;
      vr += src[idx];
      vg += src[idx + 1];
      vb += src[idx + 2];
      va += src[idx + 3];
    }

    const leftEnd = Math.min(r, wm1);
    for (let j = 0; j <= leftEnd; j++) {
      const rx = j + r <= wm1 ? row + (j + r) * 4 : endRow;
      vr += src[rx] - fr;
      vg += src[rx + 1] - fg;
      vb += src[rx + 2] - fb;
      va += src[rx + 3] - fa;
      dst[ti] = (vr * inv + 0.5) | 0;
      dst[ti + 1] = (vg * inv + 0.5) | 0;
      dst[ti + 2] = (vb * inv + 0.5) | 0;
      dst[ti + 3] = (va * inv + 0.5) | 0;
      ti += 4;
    }

    const midEnd = w - r - 1;
    if (midEnd > r) {
      ri = row + (r + r + 1) * 4;
      for (let j = r + 1; j < w - r; j++) {
        vr += src[ri] - src[li];
        vg += src[ri + 1] - src[li + 1];
        vb += src[ri + 2] - src[li + 2];
        va += src[ri + 3] - src[li + 3];
        dst[ti] = (vr * inv + 0.5) | 0;
        dst[ti + 1] = (vg * inv + 0.5) | 0;
        dst[ti + 2] = (vb * inv + 0.5) | 0;
        dst[ti + 3] = (va * inv + 0.5) | 0;
        li += 4;
        ri += 4;
        ti += 4;
      }
    }

    const rightStart = Math.max(leftEnd + 1, w - r);
    for (let j = rightStart; j < w; j++) {
      const lx = j - r - 1 >= 0 ? row + (j - r - 1) * 4 : row;
      vr += lr - src[lx];
      vg += lg - src[lx + 1];
      vb += lb - src[lx + 2];
      va += la - src[lx + 3];
      dst[ti] = (vr * inv + 0.5) | 0;
      dst[ti + 1] = (vg * inv + 0.5) | 0;
      dst[ti + 2] = (vb * inv + 0.5) | 0;
      dst[ti + 3] = (va * inv + 0.5) | 0;
      ti += 4;
    }
  }
}

/** Single-pass vertical sliding-window box blur (O(W*H), independent of radius). */
function boxBlurV(src: Uint8ClampedArray, dst: Uint8ClampedArray, w: number, h: number, r: number): void {
  if (r <= 0) {
    dst.set(src);
    return;
  }
  const win = r + r + 1;
  const inv = 1 / win;
  const hm1 = h - 1;
  const stride = w * 4;

  for (let x = 0; x < w; x++) {
    const col = x * 4;
    const endCol = col + hm1 * stride;
    let ti = col;
    let li = col;
    let ri = col + Math.min(r, hm1) * stride;

    const fr = src[col];
    const fg = src[col + 1];
    const fb = src[col + 2];
    const fa = src[col + 3];
    const lr = src[endCol];
    const lg = src[endCol + 1];
    const lb = src[endCol + 2];
    const la = src[endCol + 3];

    let vr = (r + 1) * fr;
    let vg = (r + 1) * fg;
    let vb = (r + 1) * fb;
    let va = (r + 1) * fa;

    for (let j = 0; j < r; j++) {
      const idx = col + (j < h ? j : hm1) * stride;
      vr += src[idx];
      vg += src[idx + 1];
      vb += src[idx + 2];
      va += src[idx + 3];
    }

    const topEnd = Math.min(r, hm1);
    for (let j = 0; j <= topEnd; j++) {
      const ry = j + r <= hm1 ? col + (j + r) * stride : endCol;
      vr += src[ry] - fr;
      vg += src[ry + 1] - fg;
      vb += src[ry + 2] - fb;
      va += src[ry + 3] - fa;
      dst[ti] = (vr * inv + 0.5) | 0;
      dst[ti + 1] = (vg * inv + 0.5) | 0;
      dst[ti + 2] = (vb * inv + 0.5) | 0;
      dst[ti + 3] = (va * inv + 0.5) | 0;
      ti += stride;
    }

    const midEnd = h - r - 1;
    if (midEnd > r) {
      ri = col + (r + r + 1) * stride;
      for (let j = r + 1; j < h - r; j++) {
        vr += src[ri] - src[li];
        vg += src[ri + 1] - src[li + 1];
        vb += src[ri + 2] - src[li + 2];
        va += src[ri + 3] - src[li + 3];
        dst[ti] = (vr * inv + 0.5) | 0;
        dst[ti + 1] = (vg * inv + 0.5) | 0;
        dst[ti + 2] = (vb * inv + 0.5) | 0;
        dst[ti + 3] = (va * inv + 0.5) | 0;
        li += stride;
        ri += stride;
        ti += stride;
      }
    }

    const botStart = Math.max(topEnd + 1, h - r);
    for (let j = botStart; j < h; j++) {
      const ly = j - r - 1 >= 0 ? col + (j - r - 1) * stride : col;
      vr += lr - src[ly];
      vg += lg - src[ly + 1];
      vb += lb - src[ly + 2];
      va += la - src[ly + 3];
      dst[ti] = (vr * inv + 0.5) | 0;
      dst[ti + 1] = (vg * inv + 0.5) | 0;
      dst[ti + 2] = (vb * inv + 0.5) | 0;
      dst[ti + 3] = (va * inv + 0.5) | 0;
      ti += stride;
    }
  }
}

/**
 * O(W*H) constant-time Gaussian blur via 3-pass separable sliding-window box blur.
 * Visually indistinguishable from a true Gaussian kernel and 30x-100x faster at large radii.
 */
export function gaussianBlur(src: PixelBuffer, radius: number): PixelBuffer {
  const { width, height, data } = src;
  if (radius <= 0 || width <= 0 || height <= 0) {
    return { width, height, data: new Uint8ClampedArray(data) };
  }
  const r = Math.max(0.5, Math.min(120, radius));
  const sigma = Math.max(0.5, r / 2);
  const sizes = boxesForGauss(sigma, 3);
  const a = new Uint8ClampedArray(data);
  const b = new Uint8ClampedArray(data.length);

  for (let pass = 0; pass < 3; pass++) {
    const br = (sizes[pass] - 1) >> 1;
    if (br <= 0) continue;
    boxBlurH(a, b, width, height, br);
    boxBlurV(b, a, width, height, br);
  }
  return { width, height, data: a };
}

/** Fast weighted Float32 horizontal sliding box blur for 5 channels [R*w, G*w, B*w, A*w, w]. */
function boxBlur5H(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  if (r <= 0) {
    dst.set(src);
    return;
  }
  const wm1 = w - 1;
  const stride = w * 5;
  for (let y = 0; y < h; y++) {
    const row = y * stride;
    const endRow = row + wm1 * 5;
    const f0 = src[row], f1 = src[row + 1], f2 = src[row + 2], f3 = src[row + 3], f4 = src[row + 4];
    const l0 = src[endRow], l1 = src[endRow + 1], l2 = src[endRow + 2], l3 = src[endRow + 3], l4 = src[endRow + 4];
    let s0 = (r + 1) * f0, s1 = (r + 1) * f1, s2 = (r + 1) * f2, s3 = (r + 1) * f3, s4 = (r + 1) * f4;
    for (let j = 0; j < r; j++) {
      const idx = row + (j < w ? j : wm1) * 5;
      s0 += src[idx]; s1 += src[idx + 1]; s2 += src[idx + 2]; s3 += src[idx + 3]; s4 += src[idx + 4];
    }
    let ti = row;
    const leftEnd = Math.min(r, wm1);
    for (let j = 0; j <= leftEnd; j++) {
      const rx = j + r <= wm1 ? row + (j + r) * 5 : endRow;
      s0 += src[rx] - f0; s1 += src[rx + 1] - f1; s2 += src[rx + 2] - f2; s3 += src[rx + 3] - f3; s4 += src[rx + 4] - f4;
      dst[ti] = s0; dst[ti + 1] = s1; dst[ti + 2] = s2; dst[ti + 3] = s3; dst[ti + 4] = s4;
      ti += 5;
    }
    let li = row;
    let ri = row + (r + r + 1) * 5;
    for (let j = r + 1; j < w - r; j++) {
      s0 += src[ri] - src[li]; s1 += src[ri + 1] - src[li + 1]; s2 += src[ri + 2] - src[li + 2]; s3 += src[ri + 3] - src[li + 3]; s4 += src[ri + 4] - src[li + 4];
      dst[ti] = s0; dst[ti + 1] = s1; dst[ti + 2] = s2; dst[ti + 3] = s3; dst[ti + 4] = s4;
      li += 5; ri += 5; ti += 5;
    }
    const rightStart = Math.max(leftEnd + 1, w - r);
    for (let j = rightStart; j < w; j++) {
      const lx = j - r - 1 >= 0 ? row + (j - r - 1) * 5 : row;
      s0 += l0 - src[lx]; s1 += l1 - src[lx + 1]; s2 += l2 - src[lx + 2]; s3 += l3 - src[lx + 3]; s4 += l4 - src[lx + 4];
      dst[ti] = s0; dst[ti + 1] = s1; dst[ti + 2] = s2; dst[ti + 3] = s3; dst[ti + 4] = s4;
      ti += 5;
    }
  }
}

/** Fast weighted Float32 vertical sliding box blur for 5 channels [R*w, G*w, B*w, A*w, w]. */
function boxBlur5V(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  if (r <= 0) {
    dst.set(src);
    return;
  }
  const hm1 = h - 1;
  const stride = w * 5;
  for (let x = 0; x < w; x++) {
    const col = x * 5;
    const endCol = col + hm1 * stride;
    const f0 = src[col], f1 = src[col + 1], f2 = src[col + 2], f3 = src[col + 3], f4 = src[col + 4];
    const l0 = src[endCol], l1 = src[endCol + 1], l2 = src[endCol + 2], l3 = src[endCol + 3], l4 = src[endCol + 4];
    let s0 = (r + 1) * f0, s1 = (r + 1) * f1, s2 = (r + 1) * f2, s3 = (r + 1) * f3, s4 = (r + 1) * f4;
    for (let j = 0; j < r; j++) {
      const idx = col + (j < h ? j : hm1) * stride;
      s0 += src[idx]; s1 += src[idx + 1]; s2 += src[idx + 2]; s3 += src[idx + 3]; s4 += src[idx + 4];
    }
    let ti = col;
    const topEnd = Math.min(r, hm1);
    for (let j = 0; j <= topEnd; j++) {
      const ry = j + r <= hm1 ? col + (j + r) * stride : endCol;
      s0 += src[ry] - f0; s1 += src[ry + 1] - f1; s2 += src[ry + 2] - f2; s3 += src[ry + 3] - f3; s4 += src[ry + 4] - f4;
      dst[ti] = s0; dst[ti + 1] = s1; dst[ti + 2] = s2; dst[ti + 3] = s3; dst[ti + 4] = s4;
      ti += stride;
    }
    let li = col;
    let ri = col + (r + r + 1) * stride;
    for (let j = r + 1; j < h - r; j++) {
      s0 += src[ri] - src[li]; s1 += src[ri + 1] - src[li + 1]; s2 += src[ri + 2] - src[li + 2]; s3 += src[ri + 3] - src[li + 3]; s4 += src[ri + 4] - src[li + 4];
      dst[ti] = s0; dst[ti + 1] = s1; dst[ti + 2] = s2; dst[ti + 3] = s3; dst[ti + 4] = s4;
      li += stride; ri += stride; ti += stride;
    }
    const botStart = Math.max(topEnd + 1, h - r);
    for (let j = botStart; j < h; j++) {
      const ly = j - r - 1 >= 0 ? col + (j - r - 1) * stride : col;
      s0 += l0 - src[ly]; s1 += l1 - src[ly + 1]; s2 += l2 - src[ly + 2]; s3 += l3 - src[ly + 3]; s4 += l4 - src[ly + 4];
      dst[ti] = s0; dst[ti + 1] = s1; dst[ti + 2] = s2; dst[ti + 3] = s3; dst[ti + 4] = s4;
      ti += stride;
    }
  }
}

/** Allocation-free inline bilinear sample written straight into out[o..o+3]. */
function sampleBilinearInto(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  out: Uint8ClampedArray,
  o: number
): void {
  const wm1 = width - 1;
  const hm1 = height - 1;
  const cx = x <= 0 ? 0 : x >= wm1 ? wm1 : x;
  const cy = y <= 0 ? 0 : y >= hm1 ? hm1 : y;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const x1 = x0 < wm1 ? x0 + 1 : wm1;
  const y1 = y0 < hm1 ? y0 + 1 : hm1;
  const fx = cx - x0;
  const fy = cy - y0;
  const invFx = 1 - fx;
  const invFy = 1 - fy;

  const row0 = y0 * width;
  const row1 = y1 * width;
  const i00 = (row0 + x0) * 4;
  const i10 = (row0 + x1) * 4;
  const i01 = (row1 + x0) * 4;
  const i11 = (row1 + x1) * 4;

  const w00 = invFx * invFy;
  const w10 = fx * invFy;
  const w01 = invFx * fy;
  const w11 = fx * fy;

  out[o] = (data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11 + 0.5) | 0;
  out[o + 1] = (data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11 + 0.5) | 0;
  out[o + 2] = (data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11 + 0.5) | 0;
  out[o + 3] = (data[i00 + 3] * w00 + data[i10 + 3] * w10 + data[i01 + 3] * w01 + data[i11 + 3] * w11 + 0.5) | 0;
}

function blendWithSelection(src: PixelBuffer, processed: PixelBuffer, selection?: SelectionMask | null): PixelBuffer {
  if (!selection) return processed;
  const out = new Uint8ClampedArray(src.data);
  const total = src.width * src.height;
  const selData = selection.data;
  const sData = src.data;
  const pData = processed.data;
  for (let idx = 0; idx < total; idx++) {
    const sv = selData[idx];
    if (sv === 0) continue;
    const i = idx * 4;
    if (sv === 255) {
      out[i] = pData[i];
      out[i + 1] = pData[i + 1];
      out[i + 2] = pData[i + 2];
      out[i + 3] = pData[i + 3];
    } else {
      const w = sv * (1 / 255);
      const iw = 1 - w;
      out[i] = fastByte(sData[i] * iw + pData[i] * w);
      out[i + 1] = fastByte(sData[i + 1] * iw + pData[i + 1] * w);
      out[i + 2] = fastByte(sData[i + 2] * iw + pData[i + 2] * w);
      out[i + 3] = fastByte(sData[i + 3] * iw + pData[i + 3] * w);
    }
  }
  return { width: src.width, height: src.height, data: out };
}

/** O(W*H) sliding-column 256-bin histogram median filter (zero sorting, zero heap allocs). */
function medianFilterFast(src: PixelBuffer, radius: number): PixelBuffer {
  const { width, height, data } = src;
  const r = Math.max(1, Math.min(8, Math.round(radius)));
  const out = new Uint8ClampedArray(data.length);
  const histR = new Int32Array(256);
  const histG = new Int32Array(256);
  const histB = new Int32Array(256);
  const winW = r + r + 1;
  const wm1 = width - 1;
  const hm1 = height - 1;

  // Coarse 16-bin accelerators so finding the median takes <= 32 iterations instead of 256
  const coarseR = new Int32Array(16);
  const coarseG = new Int32Array(16);
  const coarseB = new Int32Array(16);

  const findMedian = (hist: Int32Array, coarse: Int32Array, half: number): number => {
    let acc = 0;
    let bucket = 0;
    while (bucket < 15 && acc + coarse[bucket] <= half) {
      acc += coarse[bucket];
      bucket++;
    }
    let idx = bucket << 4;
    const end = idx + 16;
    while (idx < end - 1 && acc + hist[idx] <= half) {
      acc += hist[idx];
      idx++;
    }
    return idx;
  };

  for (let y = 0; y < height; y++) {
    histR.fill(0); histG.fill(0); histB.fill(0);
    coarseR.fill(0); coarseG.fill(0); coarseB.fill(0);

    const y0 = y - r < 0 ? 0 : y - r;
    const y1 = y + r > hm1 ? hm1 : y + r;
    const rowCount = y1 - y0 + 1;
    const total = winW * rowCount;
    const half = total >> 1;

    // Seed initial window centered at x = 0
    for (let dy = y0; dy <= y1; dy++) {
      const row = dy * width;
      for (let dx = -r; dx <= r; dx++) {
        const sx = dx < 0 ? 0 : dx > wm1 ? wm1 : dx;
        const idx = (row + sx) * 4;
        const rv = data[idx], gv = data[idx + 1], bv = data[idx + 2];
        histR[rv]++; coarseR[rv >> 4]++;
        histG[gv]++; coarseG[gv >> 4]++;
        histB[bv]++; coarseB[bv >> 4]++;
      }
    }

    const outRow = y * width * 4;
    out[outRow] = findMedian(histR, coarseR, half);
    out[outRow + 1] = findMedian(histG, coarseG, half);
    out[outRow + 2] = findMedian(histB, coarseB, half);
    out[outRow + 3] = data[outRow + 3];

    for (let x = 1; x < width; x++) {
      const removeX = x - r - 1 < 0 ? 0 : x - r - 1;
      const addX = x + r > wm1 ? wm1 : x + r;
      if (removeX !== addX) {
        for (let dy = y0; dy <= y1; dy++) {
          const row = dy * width;
          const remIdx = (row + removeX) * 4;
          const rr = data[remIdx], rg = data[remIdx + 1], rb = data[remIdx + 2];
          histR[rr]--; coarseR[rr >> 4]--;
          histG[rg]--; coarseG[rg >> 4]--;
          histB[rb]--; coarseB[rb >> 4]--;

          const addIdx = (row + addX) * 4;
          const ar = data[addIdx], ag = data[addIdx + 1], ab = data[addIdx + 2];
          histR[ar]++; coarseR[ar >> 4]++;
          histG[ag]++; coarseG[ag >> 4]++;
          histB[ab]++; coarseB[ab >> 4]++;
        }
      }
      const o = outRow + x * 4;
      out[o] = findMedian(histR, coarseR, half);
      out[o + 1] = findMedian(histG, coarseG, half);
      out[o + 2] = findMedian(histB, coarseB, half);
      out[o + 3] = data[o + 3];
    }
  }
  return { width, height, data: out };
}

/** Fast edge-preserving bilateral filter using precomputed exp LUT + interior fast path. */
function surfaceBlurFast(src: PixelBuffer, radius: number, threshold: number): PixelBuffer {
  const { width, height, data } = src;
  const r = Math.max(1, Math.min(12, Math.round(radius)));
  const th = Math.max(5, threshold);
  const twoSigmaColor = 2 * th * th;
  // Max squared RGB distance is 3 * 255 * 255 = 195075; quantize by >> 5 -> max index 6096
  const lutSize = 6144;
  const expLut = new Float32Array(lutSize);
  for (let i = 0; i < lutSize; i++) {
    expLut[i] = Math.exp(-(i << 5) / twoSigmaColor);
  }
  // Subsample large kernels evenly so high radii remain silky smooth and responsive
  const step = r >= 5 || (r >= 3 && width * height > 1_200_000) ? 2 : 1;
  const wm1 = width - 1;
  const hm1 = height - 1;
  const out = new Uint8ClampedArray(data.length);

  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    const isInnerY = y >= r && y + r <= hm1;
    for (let x = 0; x < width; x++) {
      const cIdx = rowOff + x * 4;
      const cr = data[cIdx];
      const cg = data[cIdx + 1];
      const cb = data[cIdx + 2];
      let sr = 0, sg = 0, sb = 0, wSum = 0;

      if (isInnerY && x >= r && x + r <= wm1) {
        for (let dy = -r; dy <= r; dy += step) {
          const nRow = (y + dy) * width;
          for (let dx = -r; dx <= r; dx += step) {
            const idx = (nRow + x + dx) * 4;
            const dr = data[idx] - cr;
            const dg = data[idx + 1] - cg;
            const db = data[idx + 2] - cb;
            const lutIdx = (dr * dr + dg * dg + db * db) >> 5;
            const w = expLut[lutIdx];
            sr += data[idx] * w;
            sg += data[idx + 1] * w;
            sb += data[idx + 2] * w;
            wSum += w;
          }
        }
      } else {
        for (let dy = -r; dy <= r; dy += step) {
          const sy = y + dy < 0 ? 0 : y + dy > hm1 ? hm1 : y + dy;
          const nRow = sy * width;
          for (let dx = -r; dx <= r; dx += step) {
            const sx = x + dx < 0 ? 0 : x + dx > wm1 ? wm1 : x + dx;
            const idx = (nRow + sx) * 4;
            const dr = data[idx] - cr;
            const dg = data[idx + 1] - cg;
            const db = data[idx + 2] - cb;
            const lutIdx = (dr * dr + dg * dg + db * db) >> 5;
            const w = expLut[lutIdx];
            sr += data[idx] * w;
            sg += data[idx + 1] * w;
            sb += data[idx + 2] * w;
            wSum += w;
          }
        }
      }

      const inv = 1 / wSum;
      out[cIdx] = (sr * inv + 0.5) | 0;
      out[cIdx + 1] = (sg * inv + 0.5) | 0;
      out[cIdx + 2] = (sb * inv + 0.5) | 0;
      out[cIdx + 3] = data[cIdx + 3];
    }
  }
  return { width, height, data: out };
}

/** Fast O(W*H) specular bokeh lens blur using separable weighted sliding box blur. */
function lensBlurFast(src: PixelBuffer, radius: number): PixelBuffer {
  const { width, height, data } = src;
  const r = Math.max(0, Math.min(40, Math.round(radius)));
  if (r <= 0) return { width, height, data: new Uint8ClampedArray(data) };

  const total = width * height;
  const bufA = new Float32Array(total * 5);
  const bufB = new Float32Array(total * 5);

  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const o = p * 5;
    const rv = data[i];
    const gv = data[i + 1];
    const bv = data[i + 2];
    const av = data[i + 3];
    const lum = (rv + gv + bv) * (1 / 765);
    const w = 1 + lum * lum * 2.2;
    bufA[o] = rv * w;
    bufA[o + 1] = gv * w;
    bufA[o + 2] = bv * w;
    bufA[o + 3] = av * w;
    bufA[o + 4] = w;
  }

  // Two-pass separable box blur approximates a crisp bokeh aperture disk in O(W*H) time
  const r1 = Math.max(1, Math.round(r * 0.75));
  const r2 = Math.max(1, r - Math.round(r * 0.35));
  boxBlur5H(bufA, bufB, width, height, r1);
  boxBlur5V(bufB, bufA, width, height, r1);
  boxBlur5H(bufA, bufB, width, height, r2);
  boxBlur5V(bufB, bufA, width, height, r2);

  const out = new Uint8ClampedArray(data.length);
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const o = p * 5;
    const inv = bufA[o + 4] > 1e-6 ? 1 / bufA[o + 4] : 0;
    out[i] = fastByte(bufA[o] * inv);
    out[i + 1] = fastByte(bufA[o + 1] * inv);
    out[i + 2] = fastByte(bufA[o + 2] * inv);
    out[i + 3] = fastByte(bufA[o + 3] * inv);
  }
  return { width, height, data: out };
}

export function applyFilterToBuffer(
  src: PixelBuffer,
  params: FilterParams,
  selection?: SelectionMask | null
): PixelBuffer {
  const { width, height, data } = src;
  let result: PixelBuffer;

  switch (params.id) {
    case 'gaussian-blur': {
      result = gaussianBlur(src, params.radius ?? 4);
      break;
    }

    case 'motion-blur': {
      const dist = Math.max(0, Math.min(80, Math.round(params.radius ?? 10)));
      if (dist === 0) {
        result = { width, height, data: new Uint8ClampedArray(data) };
        break;
      }
      const normAngle = (((params.angle ?? 0) % 180) + 180) % 180;
      // O(W*H) exact sliding-window fast paths for horizontal and vertical angles
      if (normAngle < 1 || normAngle > 179) {
        const out = new Uint8ClampedArray(data.length);
        boxBlurH(data, out, width, height, dist);
        result = { width, height, data: out };
        break;
      }
      if (Math.abs(normAngle - 90) < 1) {
        const out = new Uint8ClampedArray(data.length);
        boxBlurV(data, out, width, height, dist);
        result = { width, height, data: out };
        break;
      }

      const rad = ((params.angle ?? 0) * Math.PI) / 180;
      const dx = Math.cos(rad);
      const dy = Math.sin(rad);
      // Cap sample taps evenly across [-dist, dist] so even large distances stay silky smooth
      const maxHalfTaps = 12;
      const step = dist > maxHalfTaps ? dist / maxHalfTaps : 1;
      const offXArr: number[] = [];
      const offYArr: number[] = [];
      const offIdxArr: number[] = [];
      for (let t = -dist; t <= dist + 0.001; t += step) {
        const ox = Math.round(dx * t);
        const oy = Math.round(dy * t);
        offXArr.push(ox);
        offYArr.push(oy);
        offIdxArr.push((oy * width + ox) * 4);
      }
      const sampleCount = offXArr.length;
      const invSamples = 1 / sampleCount;
      const oxList = Int32Array.from(offXArr);
      const oyList = Int32Array.from(offYArr);
      const oIdxList = Int32Array.from(offIdxArr);
      const wm1 = width - 1;
      const hm1 = height - 1;
      const padX = Math.ceil(Math.abs(dx * dist));
      const padY = Math.ceil(Math.abs(dy * dist));
      const out = new Uint8ClampedArray(data.length);

      for (let y = 0; y < height; y++) {
        const row = y * width;
        const innerY = y >= padY && y + padY <= hm1;
        for (let x = 0; x < width; x++) {
          let r = 0, g = 0, b = 0, a = 0;
          const baseIdx = (row + x) * 4;
          if (innerY && x >= padX && x + padX <= wm1) {
            for (let s = 0; s < sampleCount; s++) {
              const idx = baseIdx + oIdxList[s];
              r += data[idx];
              g += data[idx + 1];
              b += data[idx + 2];
              a += data[idx + 3];
            }
          } else {
            for (let s = 0; s < sampleCount; s++) {
              let sx = x + oxList[s];
              let sy = y + oyList[s];
              if (sx < 0) sx = 0;
              else if (sx > wm1) sx = wm1;
              if (sy < 0) sy = 0;
              else if (sy > hm1) sy = hm1;
              const idx = (sy * width + sx) * 4;
              r += data[idx];
              g += data[idx + 1];
              b += data[idx + 2];
              a += data[idx + 3];
            }
          }
          out[baseIdx] = (r * invSamples + 0.5) | 0;
          out[baseIdx + 1] = (g * invSamples + 0.5) | 0;
          out[baseIdx + 2] = (b * invSamples + 0.5) | 0;
          out[baseIdx + 3] = (a * invSamples + 0.5) | 0;
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'radial-blur': {
      const amt = params.amount ?? 10;
      if (amt <= 0) {
        result = { width, height, data: new Uint8ClampedArray(data) };
        break;
      }
      const strength = Math.max(0.5, Math.min(100, amt)) * 0.004;
      const cx = width * 0.5;
      const cy = height * 0.5;
      const out = new Uint8ClampedArray(data.length);
      const steps = 7;
      const invSteps = 1 / steps;
      const cosArr = new Float32Array(steps);
      const sinArr = new Float32Array(steps);
      for (let s = 0; s < steps; s++) {
        const t = (s - (steps - 1) * 0.5) * strength;
        cosArr[s] = Math.cos(t);
        sinArr[s] = Math.sin(t);
      }
      const wm1 = width - 1;
      const hm1 = height - 1;

      for (let y = 0; y < height; y++) {
        const ry = y - cy;
        let o = y * width * 4;
        for (let x = 0; x < width; x++) {
          const rx = x - cx;
          let r = 0, g = 0, b = 0, a = 0;
          for (let s = 0; s < steps; s++) {
            const cos = cosArr[s];
            const sin = sinArr[s];
            let sx = (cx + rx * cos - ry * sin + 0.5) | 0;
            let sy = (cy + rx * sin + ry * cos + 0.5) | 0;
            if (sx < 0) sx = 0;
            else if (sx > wm1) sx = wm1;
            if (sy < 0) sy = 0;
            else if (sy > hm1) sy = hm1;
            const idx = (sy * width + sx) * 4;
            r += data[idx];
            g += data[idx + 1];
            b += data[idx + 2];
            a += data[idx + 3];
          }
          out[o] = (r * invSteps + 0.5) | 0;
          out[o + 1] = (g * invSteps + 0.5) | 0;
          out[o + 2] = (b * invSteps + 0.5) | 0;
          out[o + 3] = (a * invSteps + 0.5) | 0;
          o += 4;
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'lens-blur': {
      result = lensBlurFast(src, params.radius ?? 4);
      break;
    }

    case 'surface-blur':
    case 'noise-reduction': {
      result = surfaceBlurFast(src, params.radius ?? 3, params.threshold ?? 24);
      break;
    }

    case 'smart-sharpen':
    case 'unsharp-mask': {
      const blurred = gaussianBlur(src, Math.max(0.5, params.radius ?? 2));
      const bData = blurred.data;
      const amount = (params.amount ?? 120) * 0.01;
      const threshold = params.threshold ?? (params.id === 'smart-sharpen' ? 4 : 0);
      const out = new Uint8ClampedArray(data.length);
      for (let i = 0; i < data.length; i += 4) {
        const dr = data[i] - bData[i];
        const dg = data[i + 1] - bData[i + 1];
        const db = data[i + 2] - bData[i + 2];
        out[i] = dr >= threshold || dr <= -threshold ? fastByte(data[i] + dr * amount) : data[i];
        out[i + 1] = dg >= threshold || dg <= -threshold ? fastByte(data[i + 1] + dg * amount) : data[i + 1];
        out[i + 2] = db >= threshold || db <= -threshold ? fastByte(data[i + 2] + db * amount) : data[i + 2];
        out[i + 3] = data[i + 3];
      }
      result = { width, height, data: out };
      break;
    }

    case 'high-pass': {
      const blurred = gaussianBlur(src, Math.max(0.5, params.radius ?? 5));
      const bData = blurred.data;
      const out = new Uint8ClampedArray(data.length);
      for (let i = 0; i < data.length; i += 4) {
        out[i] = fastByte(data[i] - bData[i] + 128);
        out[i + 1] = fastByte(data[i + 1] - bData[i + 1] + 128);
        out[i + 2] = fastByte(data[i + 2] - bData[i + 2] + 128);
        out[i + 3] = data[i + 3];
      }
      result = { width, height, data: out };
      break;
    }

    case 'add-noise': {
      const amt = ((params.amount ?? 20) * 0.01) * 256;
      const mono = Boolean(params.monochrome);
      const out = new Uint8ClampedArray(data.length);
      if (mono) {
        for (let i = 0; i < data.length; i += 4) {
          const n = (Math.random() - 0.5) * amt;
          out[i] = fastByte(data[i] + n);
          out[i + 1] = fastByte(data[i + 1] + n);
          out[i + 2] = fastByte(data[i + 2] + n);
          out[i + 3] = data[i + 3];
        }
      } else {
        for (let i = 0; i < data.length; i += 4) {
          out[i] = fastByte(data[i] + (Math.random() - 0.5) * amt);
          out[i + 1] = fastByte(data[i + 1] + (Math.random() - 0.5) * amt);
          out[i + 2] = fastByte(data[i + 2] + (Math.random() - 0.5) * amt);
          out[i + 3] = data[i + 3];
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'median': {
      result = medianFilterFast(src, params.radius ?? 2);
      break;
    }

    case 'lens-correction': {
      const k = (params.distortionK ?? -25) * 0.01;
      const cx = width * 0.5;
      const cy = height * 0.5;
      const maxR = Math.sqrt(cx * cx + cy * cy);
      const invMaxR = 1 / maxR;
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < height; y++) {
        const ny = (y - cy) * invMaxR;
        const ny2 = ny * ny;
        let o = y * width * 4;
        for (let x = 0; x < width; x++) {
          const nx = (x - cx) * invMaxR;
          const factor = 1 + k * (nx * nx + ny2);
          sampleBilinearInto(data, width, height, cx + nx * factor * maxR, cy + ny * factor * maxR, out, o);
          o += 4;
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'perspective-correction': {
      const px = (params.perspectiveX ?? 0) * 0.01;
      const py = (params.perspectiveY ?? 15) * 0.01;
      const invW = 1 / width;
      const invH = 1 / height;
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < height; y++) {
        const ny = y * invH - 0.5;
        const scaleX = Math.max(0.2, 1 + ny * py);
        const invScaleX = 1 / scaleX;
        let o = y * width * 4;
        for (let x = 0; x < width; x++) {
          const nx = x * invW - 0.5;
          const scaleY = Math.max(0.2, 1 + nx * px);
          const sx = (nx * invScaleX + 0.5) * width;
          const sy = (ny / scaleY + 0.5) * height;
          if (sx < 0 || sx >= width || sy < 0 || sy >= height) {
            out[o + 3] = 0;
          } else {
            sampleBilinearInto(data, width, height, sx, sy, out, o);
          }
          o += 4;
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'wave': {
      const wl = Math.max(4, params.wavelength ?? 32);
      const amp = params.amplitude ?? 12;
      const freq = (Math.PI * 2) / wl;
      const sinY = new Float32Array(height);
      const cosX = new Float32Array(width);
      for (let y = 0; y < height; y++) sinY[y] = Math.sin(y * freq) * amp;
      for (let x = 0; x < width; x++) cosX[x] = Math.cos(x * freq) * (amp * 0.5);
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < height; y++) {
        const shiftX = sinY[y];
        let o = y * width * 4;
        for (let x = 0; x < width; x++) {
          sampleBilinearInto(data, width, height, x + shiftX, y + cosX[x], out, o);
          o += 4;
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'ripple': {
      const wl = Math.max(4, params.wavelength ?? 24);
      const amp = params.amplitude ?? 10;
      const freq = (Math.PI * 2) / wl;
      const cx = width * 0.5;
      const cy = height * 0.5;
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < height; y++) {
        const dy = y - cy;
        const dy2 = dy * dy;
        let o = y * width * 4;
        for (let x = 0; x < width; x++) {
          const dx = x - cx;
          const dist = Math.sqrt(dx * dx + dy2);
          if (dist > 0.0001) {
            const k = (Math.sin(dist * freq) * amp) / dist;
            sampleBilinearInto(data, width, height, x + dx * k, y + dy * k, out, o);
          } else {
            const si = o;
            out[o] = data[si];
            out[o + 1] = data[si + 1];
            out[o + 2] = data[si + 2];
            out[o + 3] = data[si + 3];
          }
          o += 4;
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'twirl': {
      const strength = ((params.angle ?? 90) * Math.PI) / 180;
      const cx = width * 0.5;
      const cy = height * 0.5;
      const radius = Math.min(width, height) * 0.48;
      const r2Max = radius * radius;
      const invR = 1 / radius;
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < height; y++) {
        const dy = y - cy;
        const dy2 = dy * dy;
        let o = y * width * 4;
        for (let x = 0; x < width; x++) {
          const dx = x - cx;
          const d2 = dx * dx + dy2;
          if (d2 < r2Max) {
            const pct = (radius - Math.sqrt(d2)) * invR;
            const theta = pct * pct * strength;
            const cos = Math.cos(theta);
            const sin = Math.sin(theta);
            sampleBilinearInto(data, width, height, cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, out, o);
          } else {
            out[o] = data[o];
            out[o + 1] = data[o + 1];
            out[o + 2] = data[o + 2];
            out[o + 3] = data[o + 3];
          }
          o += 4;
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'pinch': {
      const amount = Math.max(-0.85, Math.min(0.85, (params.amount ?? 40) * 0.01));
      const cx = width * 0.5;
      const cy = height * 0.5;
      const radius = Math.min(width, height) * 0.48;
      const r2Max = radius * radius;
      const invR = 1 / radius;
      const exp = -amount;
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < height; y++) {
        const dy = y - cy;
        const dy2 = dy * dy;
        let o = y * width * 4;
        for (let x = 0; x < width; x++) {
          const dx = x - cx;
          const d2 = dx * dx + dy2;
          if (d2 > 0 && d2 < r2Max) {
            const dist = Math.sqrt(d2);
            const factor = Math.pow(dist * invR, exp);
            sampleBilinearInto(data, width, height, cx + dx * factor, cy + dy * factor, out, o);
          } else {
            out[o] = data[o];
            out[o + 1] = data[o + 1];
            out[o + 2] = data[o + 2];
            out[o + 3] = data[o + 3];
          }
          o += 4;
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'oil-paint': {
      const r = Math.max(1, Math.min(6, Math.round(params.radius ?? 3)));
      const levels = Math.max(4, Math.min(32, Math.round(params.levels ?? 16)));
      const lm1 = levels - 1;
      const total = width * height;
      const bins = new Uint8Array(total);
      const scaleBin = lm1 / 765;
      for (let p = 0; p < total; p++) {
        const idx = p * 4;
        bins[p] = ((data[idx] + data[idx + 1] + data[idx + 2]) * scaleBin + 0.5) | 0;
      }

      const out = new Uint8ClampedArray(data.length);
      const binCount = new Int32Array(levels);
      const sumR = new Int32Array(levels);
      const sumG = new Int32Array(levels);
      const sumB = new Int32Array(levels);
      const wm1 = width - 1;
      const hm1 = height - 1;
      const step = r >= 4 || (r >= 3 && width * height > 1_200_000) ? 2 : 1;

      for (let y = 0; y < height; y++) {
        const innerY = y >= r && y + r <= hm1;
        for (let x = 0; x < width; x++) {
          binCount.fill(0);
          sumR.fill(0);
          sumG.fill(0);
          sumB.fill(0);

          if (innerY && x >= r && x + r <= wm1) {
            for (let dy = -r; dy <= r; dy += step) {
              const row = (y + dy) * width;
              for (let dx = -r; dx <= r; dx += step) {
                const p = row + x + dx;
                const b = bins[p];
                const idx = p * 4;
                binCount[b]++;
                sumR[b] += data[idx];
                sumG[b] += data[idx + 1];
                sumB[b] += data[idx + 2];
              }
            }
          } else {
            for (let dy = -r; dy <= r; dy += step) {
              const sy = y + dy < 0 ? 0 : y + dy > hm1 ? hm1 : y + dy;
              const row = sy * width;
              for (let dx = -r; dx <= r; dx += step) {
                const sx = x + dx < 0 ? 0 : x + dx > wm1 ? wm1 : x + dx;
                const p = row + sx;
                const b = bins[p];
                const idx = p * 4;
                binCount[b]++;
                sumR[b] += data[idx];
                sumG[b] += data[idx + 1];
                sumB[b] += data[idx + 2];
              }
            }
          }

          let maxBin = 0;
          let maxCount = binCount[0];
          for (let b = 1; b < levels; b++) {
            const c = binCount[b];
            if (c > maxCount) {
              maxCount = c;
              maxBin = b;
            }
          }
          const inv = maxCount > 0 ? 1 / maxCount : 0;
          const o = (y * width + x) * 4;
          out[o] = (sumR[maxBin] * inv + 0.5) | 0;
          out[o + 1] = (sumG[maxBin] * inv + 0.5) | 0;
          out[o + 2] = (sumB[maxBin] * inv + 0.5) | 0;
          out[o + 3] = data[o + 3];
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'emboss': {
      const strength = (params.amount ?? 100) * (1 / 300);
      const wm1 = width - 1;
      const hm1 = height - 1;
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < height; y++) {
        const y0 = y > 0 ? y - 1 : 0;
        const y1 = y < hm1 ? y + 1 : hm1;
        const row0 = y0 * width;
        const row1 = y1 * width;
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const x0 = x > 0 ? x - 1 : 0;
          const x1 = x < wm1 ? x + 1 : wm1;
          const i0 = (row0 + x0) * 4;
          const i1 = (row1 + x1) * 4;
          const o = (row + x) * 4;
          const diff = (data[i1] - data[i0]) + (data[i1 + 1] - data[i0 + 1]) + (data[i1 + 2] - data[i0 + 2]);
          const gray = fastByte(128 + diff * strength);
          out[o] = gray;
          out[o + 1] = gray;
          out[o + 2] = gray;
          out[o + 3] = data[o + 3];
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'posterize': {
      const lv = Math.max(2, Math.min(32, Math.round(params.levels ?? 5)));
      const step = 255 / (lv - 1);
      const lut = new Uint8Array(256);
      for (let v = 0; v < 256; v++) lut[v] = clampByte(Math.round(v / step) * step);
      const out = new Uint8ClampedArray(data.length);
      for (let i = 0; i < data.length; i += 4) {
        out[i] = lut[data[i]];
        out[i + 1] = lut[data[i + 1]];
        out[i + 2] = lut[data[i + 2]];
        out[i + 3] = data[i + 3];
      }
      result = { width, height, data: out };
      break;
    }

    case 'pixelate': {
      const cell = Math.max(2, Math.min(64, Math.round(params.cellSize ?? 12)));
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < height; y += cell) {
        const maxY = y + cell < height ? y + cell : height;
        for (let x = 0; x < width; x += cell) {
          let sr = 0, sg = 0, sb = 0, sa = 0, count = 0;
          const maxX = x + cell < width ? x + cell : width;
          for (let cy = y; cy < maxY; cy++) {
            let idx = (cy * width + x) * 4;
            for (let cx = x; cx < maxX; cx++) {
              sr += data[idx];
              sg += data[idx + 1];
              sb += data[idx + 2];
              sa += data[idx + 3];
              count++;
              idx += 4;
            }
          }
          const inv = 1 / count;
          const r = (sr * inv + 0.5) | 0;
          const g = (sg * inv + 0.5) | 0;
          const b = (sb * inv + 0.5) | 0;
          const a = (sa * inv + 0.5) | 0;
          for (let cy = y; cy < maxY; cy++) {
            let idx = (cy * width + x) * 4;
            for (let cx = x; cx < maxX; cx++) {
              out[idx] = r;
              out[idx + 1] = g;
              out[idx + 2] = b;
              out[idx + 3] = a;
              idx += 4;
            }
          }
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'vignette': {
      const amt = (params.amount ?? 55) * 0.01;
      const size = Math.max(0.2, (params.vignetteSize ?? 65) * 0.01);
      const start = size * 0.45;
      const invSpan = 1 / (1 - start);
      const cx = width * 0.5;
      const cy = height * 0.5;
      const invMaxD = 1 / Math.sqrt(cx * cx + cy * cy);
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < height; y++) {
        const dy = y - cy;
        const dy2 = dy * dy;
        let i = y * width * 4;
        for (let x = 0; x < width; x++) {
          const dx = x - cx;
          const d = Math.sqrt(dx * dx + dy2) * invMaxD;
          let mul = 1;
          if (d > start) {
            const falloff = (d - start) * invSpan;
            mul = 1 - falloff * falloff * amt;
            if (mul < 0) mul = 0;
          }
          out[i] = (data[i] * mul + 0.5) | 0;
          out[i + 1] = (data[i + 1] * mul + 0.5) | 0;
          out[i + 2] = (data[i + 2] * mul + 0.5) | 0;
          out[i + 3] = data[i + 3];
          i += 4;
        }
      }
      result = { width, height, data: out };
      break;
    }

    case 'film-grain': {
      const amt = ((params.amount ?? 25) * 0.01) * 130;
      const out = new Uint8ClampedArray(data.length);
      for (let i = 0; i < data.length; i += 4) {
        const lum = (data[i] + data[i + 1] + data[i + 2]) * (1 / 765);
        const midtoneWeight = 1 - Math.abs(lum - 0.5) * 1.4;
        const mw = midtoneWeight > 0.2 ? midtoneWeight : 0.2;
        const n = (Math.random() - 0.5) * amt * mw;
        out[i] = fastByte(data[i] + n);
        out[i + 1] = fastByte(data[i + 1] + n * 0.98);
        out[i + 2] = fastByte(data[i + 2] + n * 1.02);
        out[i + 3] = data[i + 3];
      }
      result = { width, height, data: out };
      break;
    }
  }

  return blendWithSelection(src, result, selection);
}

// Liquify brush displacement kernel (zero-allocation inline bilinear)
export function applyLiquifyBrush(
  src: PixelBuffer,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  radius: number,
  mode: 'push' | 'bloat' | 'pucker' | 'twirl',
  strength = 0.5
): PixelBuffer {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data);
  const r = Math.max(4, radius);
  const r2 = r * r;
  const invR = 1 / r;
  const minX = Math.max(0, Math.floor(cx - r));
  const maxX = Math.min(width - 1, Math.ceil(cx + r));
  const minY = Math.max(0, Math.floor(cy - r));
  const maxY = Math.min(height - 1, Math.ceil(cy + r));

  for (let y = minY; y <= maxY; y++) {
    const ry = y - cy;
    const ry2 = ry * ry;
    for (let x = minX; x <= maxX; x++) {
      const rx = x - cx;
      const d2 = rx * rx + ry2;
      if (d2 >= r2) continue;

      const t = 1 - Math.sqrt(d2) * invR;
      const falloff = t * t * strength;
      let sx = x;
      let sy = y;

      if (mode === 'push') {
        sx = x - dx * falloff;
        sy = y - dy * falloff;
      } else if (mode === 'bloat') {
        sx = x - rx * falloff * 0.35;
        sy = y - ry * falloff * 0.35;
      } else if (mode === 'pucker') {
        sx = x + rx * falloff * 0.35;
        sy = y + ry * falloff * 0.35;
      } else if (mode === 'twirl') {
        const theta = falloff * 0.45;
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        sx = cx + rx * cos - ry * sin;
        sy = cy + rx * sin + ry * cos;
      }

      const o = (y * width + x) * 4;
      sampleBilinearInto(data, width, height, sx, sy, out, o);
    }
  }

  return { width, height, data: out };
}
