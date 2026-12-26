import { PixelBuffer, SelectionMask } from './types';
import { clampByte, rgbToHsl, hslToRgb } from './color';

const RET_LUT_SIZE = 4096;
const RET_LUT_MAX = RET_LUT_SIZE - 1;
const _retLinearLutCache = new Map<number, Float32Array>();
const _retCosineLutCache = new Map<number, Float32Array>();
let _spotHealLut: Float32Array | null = null;
const _toneLutCache = new Map<string, Float32Array>();

function getLinearFalloffLut(hard01: number): Float32Array {
  const key = Math.round(hard01 * 200);
  let lut = _retLinearLutCache.get(key);
  if (lut) return lut;
  lut = new Float32Array(RET_LUT_SIZE);
  const invFade = 1 / Math.max(0.01, 1 - hard01);
  for (let i = 0; i < RET_LUT_SIZE; i++) {
    const dist = Math.sqrt(i / RET_LUT_MAX);
    if (dist >= 1) lut[i] = 0;
    else if (dist <= hard01) lut[i] = 1;
    else lut[i] = Math.max(0, 1 - (dist - hard01) * invFade);
  }
  if (_retLinearLutCache.size > 256) _retLinearLutCache.clear();
  _retLinearLutCache.set(key, lut);
  return lut;
}

function getCosineFalloffLut(hardnessPct: number): Float32Array {
  const h = Math.max(0, Math.min(1, hardnessPct / 100));
  const key = Math.round(h * 200);
  let lut = _retCosineLutCache.get(key);
  if (lut) return lut;
  lut = new Float32Array(RET_LUT_SIZE);
  const invFade = 1 / Math.max(0.001, 1 - h);
  for (let i = 0; i < RET_LUT_SIZE; i++) {
    const dist = Math.sqrt(i / RET_LUT_MAX);
    if (dist >= 1) lut[i] = 0;
    else if (h >= 0.99 || dist <= h) lut[i] = 1;
    else {
      const t = (dist - h) * invFade;
      lut[i] = 0.5 * (1 + Math.cos(Math.PI * t));
    }
  }
  if (_retCosineLutCache.size > 256) _retCosineLutCache.clear();
  _retCosineLutCache.set(key, lut);
  return lut;
}

function getSpotHealLut(): Float32Array {
  if (_spotHealLut) return _spotHealLut;
  _spotHealLut = new Float32Array(RET_LUT_SIZE);
  for (let i = 0; i < RET_LUT_SIZE; i++) {
    const d = Math.sqrt(i / RET_LUT_MAX);
    _spotHealLut[i] = d >= 1 ? 0 : Math.pow(1 - d, 0.65);
  }
  return _spotHealLut;
}

function getToneWeightLut(range: ToneRange): Float32Array {
  let lut = _toneLutCache.get(range);
  if (lut) return lut;
  lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const lum = i / 255;
    if (range === 'shadows') lut[i] = Math.pow(1 - lum, 1.35);
    else if (range === 'highlights') lut[i] = Math.pow(lum, 1.35);
    else lut[i] = 1 - Math.pow(lum * 2 - 1, 2) * 0.72;
  }
  _toneLutCache.set(range, lut);
  return lut;
}

// Spot Healing / Content-Aware Removal: perimeter texture blending inward
export function applySpotHeal(
  buf: PixelBuffer,
  cx: number,
  cy: number,
  radius: number
): void {
  const { width, height, data } = buf;
  const r = Math.max(2, Math.round(radius));
  const minX = Math.max(0, Math.floor(cx - r));
  const maxX = Math.min(width - 1, Math.ceil(cx + r));
  const minY = Math.max(0, Math.floor(cy - r));
  const maxY = Math.min(height - 1, Math.ceil(cy + r));
  if (minX > maxX || minY > maxY) return;

  // Sample ring outside brush radius (between r and r + 5)
  const samples: Array<[number, number, number]> = [];
  const ringOuter = r + 5;
  const rSq = r * r;
  const outerSq = ringOuter * ringOuter;
  const ringStep = r > 120 ? Math.max(2, Math.floor(r / 40)) : 1;
  const sy0 = Math.max(0, minY - 5);
  const sy1 = Math.min(height - 1, maxY + 5);
  const sx0 = Math.max(0, minX - 5);
  const sx1 = Math.min(width - 1, maxX + 5);
  for (let y = sy0; y <= sy1; y += ringStep) {
    const dy = y - cy;
    const dySq = dy * dy;
    for (let x = sx0; x <= sx1; x += ringStep) {
      const dx = x - cx;
      const dSq = dx * dx + dySq;
      if (dSq >= rSq && dSq <= outerSq) {
        const idx = (y * width + x) * 4;
        if (data[idx + 3] > 20) {
          samples.push([data[idx], data[idx + 1], data[idx + 2]]);
        }
      }
    }
  }
  if (samples.length === 0) return;

  const sCount = samples.length;
  let avgR = 0, avgG = 0, avgB = 0;
  for (let i = 0; i < sCount; i++) {
    avgR += samples[i][0];
    avgG += samples[i][1];
    avgB += samples[i][2];
  }
  avgR /= sCount;
  avgG /= sCount;
  avgB /= sCount;

  const baseR = avgR * 0.72;
  const baseG = avgG * 0.72;
  const baseB = avgB * 0.72;
  const lut = getSpotHealLut();
  const lutScale = RET_LUT_MAX / Math.max(1, rSq);

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const dySq = dy * dy;
    if (dySq > rSq) continue;
    const dxMax = Math.sqrt(rSq - dySq);
    const rx0 = Math.max(minX, Math.ceil(cx - dxMax));
    const rx1 = Math.min(maxX, Math.floor(cx + dxMax));
    const rowOff = y * width;
    for (let x = rx0; x <= rx1; x++) {
      const dx = x - cx;
      const dSq = dx * dx + dySq;
      const lutIdx = (dSq * lutScale) | 0;
      const w = lutIdx <= RET_LUT_MAX ? lut[lutIdx] : 0;
      if (w <= 0) continue;
      const texSample = samples[(x * 7 + y * 13) % sCount];
      const targetR = baseR + texSample[0] * 0.28;
      const targetG = baseG + texSample[1] * 0.28;
      const targetB = baseB + texSample[2] * 0.28;
      const idx = (rowOff + x) * 4;
      const invW = 1 - w;
      const nr = data[idx] * invW + targetR * w;
      const ng = data[idx + 1] * invW + targetG * w;
      const nb = data[idx + 2] * invW + targetB * w;
      data[idx] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
      data[idx + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
      data[idx + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
    }
  }
}

export function strokeSpotHealLine(
  buf: PixelBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  spacingPct = 25
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.max(2, radius * 2 * Math.max(0.12, spacingPct / 100));
  const maxSteps = radius >= 300 ? 2 : radius >= 150 ? 3 : radius >= 60 ? 5 : 16;
  const steps = Math.max(1, Math.min(maxSteps, Math.ceil(dist / step)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    applySpotHeal(buf, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius);
  }
}

// Content-Aware Removal over an arbitrary selection mask via iterative inward harmonic diffusion
export function applyContentAwareFillSelection(buf: PixelBuffer, selection: SelectionMask): PixelBuffer {
  const { width, height, data: src } = buf;
  const out = new Uint8ClampedArray(src);
  const mask = selection.data;
  const bounds = selection.bounds ?? { x: 0, y: 0, width, height };

  const x0 = Math.max(1, bounds.x - 2);
  const y0 = Math.max(1, bounds.y - 2);
  const x1 = Math.min(width - 2, bounds.x + bounds.width + 2);
  const y1 = Math.min(height - 2, bounds.y + bounds.height + 2);

  // Initialize masked region with perimeter mean & collect active masked pixel indices once
  let sr = 0, sg = 0, sb = 0, count = 0;
  const activePts: number[] = [];
  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      const p = row + x;
      const m = mask[p];
      if (m < 128) {
        const i = p * 4;
        sr += out[i];
        sg += out[i + 1];
        sb += out[i + 2];
        count++;
      }
      if (m >= 32) {
        activePts.push(p);
      }
    }
  }

  if (count > 0) {
    const mr = clampByte(sr / count);
    const mg = clampByte(sg / count);
    const mb = clampByte(sb / count);
    for (let idx = 0; idx < activePts.length; idx++) {
      const p = activePts[idx];
      if (mask[p] > 128) {
        const i = p * 4;
        out[i] = mr;
        out[i + 1] = mg;
        out[i + 2] = mb;
      }
    }
  }

  // Iterative Laplace diffusion over active masked pixels only (unrolled RGB)
  const stride4 = width * 4;
  const activeLen = activePts.length;
  for (let iter = 0; iter < 24; iter++) {
    for (let idx = 0; idx < activeLen; idx++) {
      const p = activePts[idx];
      const w = mask[p] * (1 / 255);
      const iw = 1 - w;
      const i = p * 4;
      const up = i - stride4;
      const dn = i + stride4;
      const lf = i - 4;
      const rt = i + 4;
      const avgR = (out[up] + out[dn] + out[lf] + out[rt]) * 0.25;
      const avgG = (out[up + 1] + out[dn + 1] + out[lf + 1] + out[rt + 1]) * 0.25;
      const avgB = (out[up + 2] + out[dn + 2] + out[lf + 2] + out[rt + 2]) * 0.25;
      const nr = src[i] * iw + avgR * w;
      const ng = src[i + 1] * iw + avgG * w;
      const nb = src[i + 2] * iw + avgB * w;
      out[i] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
      out[i + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
      out[i + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
    }
  }

  return { width, height, data: out };
}

// Red-Eye Removal within brush radius
export function applyRedEyeRemoval(buf: PixelBuffer, cx: number, cy: number, radius: number): void {
  const { width, height, data } = buf;
  const r = Math.max(3, Math.round(radius));
  const rSq = r * r;
  const minX = Math.max(0, Math.floor(cx - r));
  const maxX = Math.min(width - 1, Math.ceil(cx + r));
  const minY = Math.max(0, Math.floor(cy - r));
  const maxY = Math.min(height - 1, Math.ceil(cy + r));
  if (minX > maxX || minY > maxY) return;

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const dySq = dy * dy;
    if (dySq > rSq) continue;
    const dxMax = Math.sqrt(rSq - dySq);
    const rx0 = Math.max(minX, Math.ceil(cx - dxMax));
    const rx1 = Math.min(maxX, Math.floor(cx + dxMax));
    const rowOff = y * width;
    for (let x = rx0; x <= rx1; x++) {
      const idx = (rowOff + x) * 4;
      const red = data[idx];
      if (red <= 60) continue;
      const green = data[idx + 1];
      const blue = data[idx + 2];
      const gbAvg = (green + blue) * 0.5;
      if (red > (gbAvg > 1 ? gbAvg : 1) * 1.35) {
        const lum = ((green + blue) * 0.42 + 0.5) | 0;
        data[idx] = lum > 255 ? 255 : lum;
        data[idx + 1] = (green * 0.85 + 0.5) | 0;
        data[idx + 2] = (blue * 0.85 + 0.5) | 0;
      }
    }
  }
}

export function strokeRedEyeLine(
  buf: PixelBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.max(2, radius * 0.5);
  const maxSteps = radius >= 200 ? 3 : 12;
  const steps = Math.max(1, Math.min(maxSteps, Math.ceil(dist / step)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    applyRedEyeRemoval(buf, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius);
  }
}

// Clone Stamp / Pattern Stamp stroke
export function applyCloneStamp(
  target: PixelBuffer,
  source: PixelBuffer,
  dstX: number,
  dstY: number,
  srcX: number,
  srcY: number,
  radius: number,
  opacity: number,
  hardness: number
): void {
  const { width, height, data } = target;
  const srcW = source.width;
  const srcData = source.data;
  const r = Math.max(1, Math.round(radius));
  const rSq = r * r;
  const op = Math.max(0.01, Math.min(1, opacity / 100));
  const hard = Math.max(0, Math.min(0.99, hardness / 100));
  const lut = getLinearFalloffLut(hard);
  const lutScale = RET_LUT_MAX / Math.max(1, rSq);

  const dRoundY = Math.round(dstY);
  const sRoundY = Math.round(srcY);
  const dRoundX = Math.round(dstX);
  const sRoundX = Math.round(srcX);

  const minDy = Math.max(-r, -dRoundY, -sRoundY);
  const maxDy = Math.min(r, height - 1 - dRoundY, source.height - 1 - sRoundY);
  const baseMinDx = Math.max(-r, -dRoundX, -sRoundX);
  const baseMaxDx = Math.min(r, width - 1 - dRoundX, srcW - 1 - sRoundX);
  if (minDy > maxDy || baseMinDx > baseMaxDx) return;

  for (let dy = minDy; dy <= maxDy; dy++) {
    const ty = dRoundY + dy;
    const sy = sRoundY + dy;
    const dySq = dy * dy;
    const dxChord = Math.floor(Math.sqrt(rSq - dySq));
    const minDx = baseMinDx > -dxChord ? baseMinDx : -dxChord;
    const maxDx = baseMaxDx < dxChord ? baseMaxDx : dxChord;
    if (minDx > maxDx) continue;
    const tRowOff = ty * width + dRoundX;
    const sRowOff = sy * srcW + sRoundX;

    for (let dx = minDx; dx <= maxDx; dx++) {
      const lutIdx = ((dx * dx + dySq) * lutScale) | 0;
      const falloff = lutIdx <= RET_LUT_MAX ? lut[lutIdx] : 0;
      if (falloff <= 0) continue;
      const sIdx = (sRowOff + dx) * 4;
      const sA = srcData[sIdx + 3];
      if (sA === 0) continue;

      const w = falloff * op;
      const invW = 1 - w;
      const dIdx = (tRowOff + dx) * 4;

      const nr = data[dIdx] * invW + srcData[sIdx] * w;
      const ng = data[dIdx + 1] * invW + srcData[sIdx + 1] * w;
      const nb = data[dIdx + 2] * invW + srcData[sIdx + 2] * w;
      const candA = sA * w;
      const na = data[dIdx + 3] > candA ? data[dIdx + 3] : candA;

      data[dIdx] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
      data[dIdx + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
      data[dIdx + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
      data[dIdx + 3] = na <= 0 ? 0 : na >= 255 ? 255 : (na + 0.5) | 0;
    }
  }
}

export function strokeCloneStampLine(
  target: PixelBuffer,
  source: PixelBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  deltaX: number,
  deltaY: number,
  radius: number,
  opacity: number,
  hardness: number,
  spacingPct = 20
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const baseStep = Math.max(2, radius * 2 * Math.max(0.08, spacingPct / 100));
  const minLargeStep = radius >= 250 ? radius * 0.36 : radius >= 100 ? radius * 0.25 : 0;
  const step = Math.max(baseStep, minLargeStep);
  const maxSteps = radius >= 350 ? 2 : radius >= 160 ? 3 : radius >= 70 ? 5 : 16;
  const steps = Math.max(1, Math.min(maxSteps, Math.ceil(dist / step)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    applyCloneStamp(target, source, x, y, x + deltaX, y + deltaY, radius, opacity, hardness);
  }
}

// Healing Brush: transfers high-frequency texture from source while matching destination local color & luminance
export function applyHealBrush(
  target: PixelBuffer,
  source: PixelBuffer,
  dstX: number,
  dstY: number,
  srcX: number,
  srcY: number,
  radius: number,
  opacity: number,
  hardness: number
): void {
  const { width, height, data } = target;
  const srcW = source.width;
  const srcData = source.data;
  const r = Math.max(2, Math.round(radius));
  const rSq = r * r;
  const op = Math.max(0.05, Math.min(1, opacity / 100));
  const hard = Math.max(0, Math.min(0.95, hardness / 100));
  const lut = getLinearFalloffLut(hard);
  const lutScale = RET_LUT_MAX / Math.max(1, rSq);

  // Compute mean color of source patch and destination patch to preserve local tone
  let sR = 0, sG = 0, sB = 0, sCount = 0;
  let dR = 0, dG = 0, dB = 0, dCount = 0;
  const meanStep = r > 120 ? Math.max(3, Math.floor(r / 32)) : 2;
  for (let dy = -r; dy <= r; dy += meanStep) {
    const dySq = dy * dy;
    const sxY = Math.round(srcY + dy);
    const txY = Math.round(dstY + dy);
    const validSy = sxY >= 0 && sxY < source.height;
    const validTy = txY >= 0 && txY < height;
    for (let dx = -r; dx <= r; dx += meanStep) {
      if (dx * dx + dySq > rSq) continue;
      if (validSy) {
        const sx = Math.round(srcX + dx);
        if (sx >= 0 && sx < srcW) {
          const si = (sxY * srcW + sx) * 4;
          if (srcData[si + 3] > 20) {
            sR += srcData[si];
            sG += srcData[si + 1];
            sB += srcData[si + 2];
            sCount++;
          }
        }
      }
      if (validTy) {
        const tx = Math.round(dstX + dx);
        if (tx >= 0 && tx < width) {
          const di = (txY * width + tx) * 4;
          if (data[di + 3] > 20) {
            dR += data[di];
            dG += data[di + 1];
            dB += data[di + 2];
            dCount++;
          }
        }
      }
    }
  }
  if (sCount === 0) return;
  const meanSrcR = sR / sCount;
  const meanSrcG = sG / sCount;
  const meanSrcB = sB / sCount;
  const deltaR = (dCount > 0 ? dR / dCount : meanSrcR) - meanSrcR;
  const deltaG = (dCount > 0 ? dG / dCount : meanSrcG) - meanSrcG;
  const deltaB = (dCount > 0 ? dB / dCount : meanSrcB) - meanSrcB;
  const opScaled = op * 0.85;

  const dRoundY = Math.round(dstY);
  const sRoundY = Math.round(srcY);
  const dRoundX = Math.round(dstX);
  const sRoundX = Math.round(srcX);

  const minDy = Math.max(-r, -dRoundY, -sRoundY);
  const maxDy = Math.min(r, height - 1 - dRoundY, source.height - 1 - sRoundY);
  const baseMinDx = Math.max(-r, -dRoundX, -sRoundX);
  const baseMaxDx = Math.min(r, width - 1 - dRoundX, srcW - 1 - sRoundX);
  if (minDy > maxDy || baseMinDx > baseMaxDx) return;

  for (let dy = minDy; dy <= maxDy; dy++) {
    const ty = dRoundY + dy;
    const sy = sRoundY + dy;
    const dySq = dy * dy;
    const dxChord = Math.floor(Math.sqrt(rSq - dySq));
    const minDx = baseMinDx > -dxChord ? baseMinDx : -dxChord;
    const maxDx = baseMaxDx < dxChord ? baseMaxDx : dxChord;
    if (minDx > maxDx) continue;
    const tRowOff = ty * width + dRoundX;
    const sRowOff = sy * srcW + sRoundX;

    for (let dx = minDx; dx <= maxDx; dx++) {
      const lutIdx = ((dx * dx + dySq) * lutScale) | 0;
      const falloff = lutIdx <= RET_LUT_MAX ? lut[lutIdx] : 0;
      if (falloff <= 0) continue;

      const sIdx = (sRowOff + dx) * 4;
      const sA = srcData[sIdx + 3];
      if (sA === 0) continue;

      const w = falloff * opScaled;
      const invW = 1 - w;
      const dIdx = (tRowOff + dx) * 4;

      const nr = data[dIdx] * invW + (srcData[sIdx] + deltaR) * w;
      const ng = data[dIdx + 1] * invW + (srcData[sIdx + 1] + deltaG) * w;
      const nb = data[dIdx + 2] * invW + (srcData[sIdx + 2] + deltaB) * w;
      const candA = sA * w;
      const na = data[dIdx + 3] > candA ? data[dIdx + 3] : candA;

      data[dIdx] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
      data[dIdx + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
      data[dIdx + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
      data[dIdx + 3] = na <= 0 ? 0 : na >= 255 ? 255 : (na + 0.5) | 0;
    }
  }
}

export function strokeHealBrushLine(
  target: PixelBuffer,
  source: PixelBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  deltaX: number,
  deltaY: number,
  radius: number,
  opacity: number,
  hardness: number,
  spacingPct = 22
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const baseStep = Math.max(2, radius * 2 * Math.max(0.1, spacingPct / 100));
  const minLargeStep = radius >= 220 ? radius * 0.36 : radius >= 100 ? radius * 0.25 : 0;
  const step = Math.max(baseStep, minLargeStep);
  const maxSteps = radius >= 300 ? 2 : radius >= 140 ? 3 : radius >= 70 ? 5 : 14;
  const steps = Math.max(1, Math.min(maxSteps, Math.ceil(dist / step)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    applyHealBrush(target, source, x, y, x + deltaX, y + deltaY, radius, opacity, hardness);
  }
}

export interface BackgroundEraserOptions {
  limits?: 'contiguous' | 'discontiguous' | 'find-edges';
  protectForeground?: boolean;
  foregroundRgb?: { r: number; g: number; b: number };
  strokeBase?: PixelBuffer | null;
}

let _bgVisitedScratch: Uint8Array | null = null;
let _bgQueueScratch: Int32Array | null = null;

// Background Eraser: erases pixels within tolerance of the sampled background color while preserving foreground edges
export function applyBackgroundEraser(
  buf: PixelBuffer,
  cx: number,
  cy: number,
  radius: number,
  targetRgb: { r: number; g: number; b: number },
  tolerance: number,
  opacity: number,
  hardness: number,
  selection?: SelectionMask | null,
  selectionOffsetX = 0,
  selectionOffsetY = 0,
  options?: BackgroundEraserOptions
): void {
  const { width, height, data } = buf;
  const r = Math.max(1, Math.round(radius));
  const op = Math.max(0.05, Math.min(1, opacity / 100));
  const hard = Math.max(0, Math.min(0.99, hardness / 100));
  const maxColorDist = Math.max(12, tolerance * 2.2);
  const offX = Math.round(selectionOffsetX);
  const offY = Math.round(selectionOffsetY);
  const limits = options?.limits ?? 'discontiguous';
  const protectFg = Boolean(options?.protectForeground && options.foregroundRgb);
  const fgRgb = options?.foregroundRgb;
  const fgGuardDist = Math.max(18, tolerance * 1.35);
  const strokeBase =
    options?.strokeBase && options.strokeBase.width === width && options.strokeBase.height === height
      ? options.strokeBase.data
      : null;

  const minX = Math.max(0, Math.floor(cx - r));
  const maxX = Math.min(width - 1, Math.ceil(cx + r));
  const minY = Math.max(0, Math.floor(cy - r));
  const maxY = Math.min(height - 1, Math.ceil(cy + r));
  if (minX > maxX || minY > maxY) return;

  const patchW = maxX - minX + 1;
  const patchH = maxY - minY + 1;
  const patchLen = patchW * patchH;

  const rSq = r * r;
  const lut = getLinearFalloffLut(hard);
  const lutScale = RET_LUT_MAX / Math.max(1, rSq);
  const maxColorDistSq = maxColorDist * maxColorDist;
  const fgGuardDistSq = fgGuardDist * fgGuardDist;
  const bfsStep = r > 320 ? 4 : r > 180 ? 3 : r > 100 ? 2 : 1;
  const gridW = Math.ceil(patchW / bfsStep);
  const gridH = Math.ceil(patchH / bfsStep);
  const gridLen = gridW * gridH;

  let visited: Uint8Array | null = null;
  if (limits === 'contiguous') {
    if (!_bgVisitedScratch || _bgVisitedScratch.length < gridLen) {
      _bgVisitedScratch = new Uint8Array(gridLen);
    }
    if (!_bgQueueScratch || _bgQueueScratch.length < gridLen) {
      _bgQueueScratch = new Int32Array(gridLen);
    }
    visited = _bgVisitedScratch;
    visited.fill(0, 0, gridLen);
    const queue = _bgQueueScratch;

    const seedX = Math.max(minX, Math.min(maxX, Math.round(cx)));
    const seedY = Math.max(minY, Math.min(maxY, Math.round(cy)));
    const seedIdx = (seedY * width + seedX) * 4;
    const sdr = data[seedIdx] - targetRgb.r;
    const sdg = data[seedIdx + 1] - targetRgb.g;
    const sdb = data[seedIdx + 2] - targetRgb.b;
    if (data[seedIdx + 3] > 0 && sdr * sdr + sdg * sdg + sdb * sdb > maxColorDistSq) {
      return;
    }

    let head = 0;
    let tail = 0;
    const slx = Math.min(gridW - 1, Math.floor((seedX - minX) / bfsStep));
    const sly = Math.min(gridH - 1, Math.floor((seedY - minY) / bfsStep));
    const startP = sly * gridW + slx;
    visited[startP] = 2; // reachable & queued
    queue[tail++] = startP;

    while (head < tail) {
      const curr = queue[head++];
      const glx = curr % gridW;
      const gly = (curr - glx) / gridW;
      const x = Math.min(maxX, minX + glx * bfsStep);
      const y = Math.min(maxY, minY + gly * bfsStep);
      const qdx = x - cx;
      const qdy = y - cy;
      if (qdx * qdx + qdy * qdy > rSq) continue;

      const idx = (y * width + x) * 4;
      const baseAlpha = strokeBase ? strokeBase[idx + 3] : data[idx + 3];
      if (baseAlpha > 0) {
        const dr = data[idx] - targetRgb.r;
        const dg = data[idx + 1] - targetRgb.g;
        const db = data[idx + 2] - targetRgb.b;
        if (dr * dr + dg * dg + db * db > maxColorDistSq) continue;
        if (protectFg && fgRgb) {
          const fdr = data[idx] - fgRgb.r;
          const fdg = data[idx + 1] - fgRgb.g;
          const fdb = data[idx + 2] - fgRgb.b;
          if (fdr * fdr + fdg * fdg + fdb * fdb <= fgGuardDistSq) continue;
        }
      }
      visited[curr] = 1; // eligible

      if (glx > 0 && visited[curr - 1] === 0) {
        visited[curr - 1] = 2;
        queue[tail++] = curr - 1;
      }
      if (glx < gridW - 1 && visited[curr + 1] === 0) {
        visited[curr + 1] = 2;
        queue[tail++] = curr + 1;
      }
      if (gly > 0 && visited[curr - gridW] === 0) {
        visited[curr - gridW] = 2;
        queue[tail++] = curr - gridW;
      }
      if (gly < gridH - 1 && visited[curr + gridW] === 0) {
        visited[curr + gridW] = 2;
        queue[tail++] = curr + gridW;
      }
    }
  }

  const midDist = maxColorDist * 0.55;
  const invSpanDist = 1 / Math.max(1e-4, maxColorDist * 0.45);
  const edgeBaseDist = maxColorDist * 0.28;
  const fgR = fgRgb?.r ?? 0;
  const fgG = fgRgb?.g ?? 0;
  const fgB = fgRgb?.b ?? 0;

  for (let y = minY; y <= maxY; y++) {
    const pdy = y - cy;
    const pdySq = pdy * pdy;
    if (pdySq > rSq) continue;
    const dxMax = Math.sqrt(rSq - pdySq);
    const rx0 = Math.max(minX, Math.ceil(cx - dxMax));
    const rx1 = Math.min(maxX, Math.floor(cx + dxMax));
    const sdy = selection ? y + offY : 0;
    if (selection && (sdy < 0 || sdy >= selection.height)) continue;
    const gly = visited ? (bfsStep === 1 ? y - minY : Math.min(gridH - 1, Math.floor((y - minY) / bfsStep))) : 0;
    const gridRow = gly * gridW;
    const rowOff = y * width;

    for (let x = rx0; x <= rx1; x++) {
      if (visited) {
        const glx = bfsStep === 1 ? x - minX : Math.min(gridW - 1, Math.floor((x - minX) / bfsStep));
        if (visited[gridRow + glx] !== 1) continue;
      }

      let selW = 1;
      if (selection) {
        const sdx = x + offX;
        if (sdx < 0 || sdx >= selection.width) continue;
        selW = selection.data[sdy * selection.width + sdx] / 255;
        if (selW <= 0) continue;
      }

      const idx = (rowOff + x) * 4;
      if (data[idx + 3] === 0) continue;

      const dr = data[idx] - targetRgb.r;
      const dg = data[idx + 1] - targetRgb.g;
      const db = data[idx + 2] - targetRgb.b;
      const colorDistSq = dr * dr + dg * dg + db * db;
      if (colorDistSq > maxColorDistSq) continue;

      if (protectFg && fgRgb) {
        const fdr = data[idx] - fgR;
        const fdg = data[idx + 1] - fgG;
        const fdb = data[idx + 2] - fgB;
        if (fdr * fdr + fdg * fdg + fdb * fdb <= fgGuardDistSq) continue;
      }

      const pdx = x - cx;
      const lutIdx = ((pdx * pdx + pdySq) * lutScale) | 0;
      const falloff = lutIdx <= RET_LUT_MAX ? lut[lutIdx] : 0;
      if (falloff <= 0) continue;

      const colorDist = Math.sqrt(colorDistSq);
      let colorMatch = colorDist < midDist ? 1 : 1 - (colorDist - midDist) * invSpanDist;
      if (limits === 'find-edges') {
        const xl = x > 0 ? x - 1 : 0;
        const xr = x < width - 1 ? x + 1 : width - 1;
        const yu = y > 0 ? y - 1 : 0;
        const yd = y < height - 1 ? y + 1 : height - 1;
        const lIdx = (rowOff + xl) * 4;
        const rIdx = (rowOff + xr) * 4;
        const uIdx = (yu * width + x) * 4;
        const dIdx = (yd * width + x) * 4;
        const grad =
          Math.abs(data[rIdx] - data[lIdx]) +
          Math.abs(data[rIdx + 1] - data[lIdx + 1]) +
          Math.abs(data[rIdx + 2] - data[lIdx + 2]) +
          Math.abs(data[dIdx] - data[uIdx]) +
          Math.abs(data[dIdx + 1] - data[uIdx + 1]) +
          Math.abs(data[dIdx + 2] - data[uIdx + 2]);
        if (grad > 95 && colorDist > edgeBaseDist) {
          const edgeKeep = Math.min(0.9, (grad - 95) / 240);
          colorMatch *= 1 - edgeKeep;
        }
      }

      const eraseAmt = Math.min(1, falloff * colorMatch * op * selW);
      if (eraseAmt <= 0.001) continue;

      if (strokeBase) {
        const baseA = strokeBase[idx + 3];
        if (baseA === 0) continue;
        const capA = baseA * (1 - eraseAmt);
        const minA = data[idx + 3] < capA ? data[idx + 3] : capA;
        data[idx + 3] = minA <= 0 ? 0 : minA >= 255 ? 255 : (minA + 0.5) | 0;
      } else {
        const v = data[idx + 3] * (1 - eraseAmt);
        data[idx + 3] = v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
      }
    }
  }
}

export function strokeBackgroundEraserLine(
  buf: PixelBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  spacingPct: number,
  sampling: 'continuous' | 'once' | 'background',
  initialTargetRgb: { r: number; g: number; b: number },
  tolerance: number,
  opacity: number,
  hardness: number,
  selection?: SelectionMask | null,
  selectionOffsetX = 0,
  selectionOffsetY = 0,
  options?: BackgroundEraserOptions
): { r: number; g: number; b: number } {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const baseStep = Math.max(1, (radius * 2 * Math.max(5, spacingPct)) / 100);
  const minLargeStep = radius >= 200 ? radius * 0.35 : radius > 100 ? radius * 0.22 : 0;
  const stepPx = Math.max(baseStep, minLargeStep);
  const maxSteps = radius >= 300 ? 2 : radius >= 150 ? 3 : radius > 80 ? 6 : 32;
  const steps = Math.max(1, Math.min(maxSteps, Math.ceil(dist / stepPx)));
  let curRgb = initialTargetRgb;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    if (sampling === 'continuous') {
      const ix = Math.max(0, Math.min(buf.width - 1, Math.round(x)));
      const iy = Math.max(0, Math.min(buf.height - 1, Math.round(y)));
      const sIdx = (iy * buf.width + ix) * 4;
      const srcBuf = options?.strokeBase && options.strokeBase.width === buf.width && options.strokeBase.height === buf.height
        ? options.strokeBase.data
        : buf.data;
      if (srcBuf[sIdx + 3] > 20) {
        curRgb = { r: srcBuf[sIdx], g: srcBuf[sIdx + 1], b: srcBuf[sIdx + 2] };
      }
    }
    applyBackgroundEraser(
      buf,
      x,
      y,
      radius,
      curRgb,
      tolerance,
      opacity,
      hardness,
      selection,
      selectionOffsetX,
      selectionOffsetY,
      options
    );
  }
  return curRgb;
}

let _localPatchScratch: Uint8ClampedArray | null = null;

function getLocalPatchScratch(byteLen: number): Uint8ClampedArray {
  if (!_localPatchScratch || _localPatchScratch.length < byteLen) {
    _localPatchScratch = new Uint8ClampedArray(byteLen);
  }
  return _localPatchScratch;
}

export type LocalToolMode = 'dodge' | 'burn' | 'sponge' | 'blur' | 'sharpen' | 'smudge';
export type ToneRange = 'shadows' | 'midtones' | 'highlights';
export type SpongeMode = 'saturate' | 'desaturate';

export interface SmudgeCarryState {
  width: number;
  height: number;
  data: Float32Array;
  radius: number;
}

export interface LocalToolOptions {
  hardness?: number; // 0..100
  selection?: SelectionMask | null;
  selectionOffsetX?: number;
  selectionOffsetY?: number;
  range?: ToneRange;
  spongeMode?: SpongeMode;
  fingerPainting?: boolean;
  fingerRgb?: { r: number; g: number; b: number };
  smudgeCarry?: SmudgeCarryState | null;
  protectTones?: boolean;
}

export function createSmudgeCarry(
  buf: PixelBuffer,
  cx: number,
  cy: number,
  radius: number,
  fingerPainting = false,
  fingerRgb?: { r: number; g: number; b: number }
): SmudgeCarryState {
  const r = Math.max(2, Math.round(Math.min(radius, 256)));
  const size = r * 2 + 1;
  const data = new Float32Array(size * size * 4);
  const { width, height, data: src } = buf;
  for (let dy = -r; dy <= r; dy++) {
    const sy = Math.max(0, Math.min(height - 1, Math.round(cy + dy)));
    for (let dx = -r; dx <= r; dx++) {
      const sx = Math.max(0, Math.min(width - 1, Math.round(cx + dx)));
      const sIdx = (sy * width + sx) * 4;
      const dIdx = ((dy + r) * size + (dx + r)) * 4;
      if (fingerPainting && fingerRgb) {
        data[dIdx] = fingerRgb.r;
        data[dIdx + 1] = fingerRgb.g;
        data[dIdx + 2] = fingerRgb.b;
        data[dIdx + 3] = 255;
      } else {
        data[dIdx] = src[sIdx];
        data[dIdx + 1] = src[sIdx + 1];
        data[dIdx + 2] = src[sIdx + 2];
        data[dIdx + 3] = src[sIdx + 3];
      }
    }
  }
  return { width: size, height: size, data, radius: r };
}

// Dodge / Burn / Sponge / Local Blur / Local Sharpen / Smudge brush
export function applyLocalToolBrush(
  buf: PixelBuffer,
  mode: LocalToolMode,
  cx: number,
  cy: number,
  radius: number,
  strength: number, // 0..100
  prevX?: number,
  prevY?: number,
  options?: LocalToolOptions
): void {
  const { width, height, data } = buf;
  const r = Math.max(2, Math.round(radius));
  const rSq = r * r;
  const amt = Math.max(0.01, Math.min(1, strength / 100));
  const hardness = options?.hardness ?? 35;
  const selection = options?.selection ?? null;
  const selOffX = Math.round(options?.selectionOffsetX ?? 0);
  const selOffY = Math.round(options?.selectionOffsetY ?? 0);
  const range: ToneRange = options?.range ?? 'midtones';
  const spongeMode: SpongeMode = options?.spongeMode ?? 'saturate';

  const minX = Math.max(0, Math.floor(cx - r));
  const maxX = Math.min(width - 1, Math.ceil(cx + r));
  const minY = Math.max(0, Math.floor(cy - r));
  const maxY = Math.min(height - 1, Math.ceil(cy + r));
  if (minX > maxX || minY > maxY) return;

  const kernelStep =
    mode === 'blur'
      ? r >= 240 ? 6 : r >= 140 ? 4 : r >= 70 ? 3 : r >= 24 ? 2 : 1
      : mode === 'sharpen'
        ? r >= 200 ? 3 : r >= 80 ? 2 : 1
        : 1;
  const pad = kernelStep * 2;

  let snap: Uint8ClampedArray | null = null;
  let snapX0 = 0;
  let snapY0 = 0;
  let snapW = 0;
  let snapH = 0;

  if (mode === 'blur' || mode === 'sharpen' || (mode === 'smudge' && !options?.smudgeCarry)) {
    const dxMove = prevX !== undefined ? cx - prevX : 0;
    const dyMove = prevY !== undefined ? cy - prevY : 0;
    const shiftX = mode === 'smudge' ? Math.round(-dxMove) : 0;
    const shiftY = mode === 'smudge' ? Math.round(-dyMove) : 0;
    snapX0 = Math.max(0, Math.min(minX - pad, minX + shiftX - pad));
    snapY0 = Math.max(0, Math.min(minY - pad, minY + shiftY - pad));
    const snapX1 = Math.min(width - 1, Math.max(maxX + pad, maxX + shiftX + pad));
    const snapY1 = Math.min(height - 1, Math.max(maxY + pad, maxY + shiftY + pad));
    snapW = snapX1 - snapX0 + 1;
    snapH = snapY1 - snapY0 + 1;
    snap = getLocalPatchScratch(snapW * snapH * 4);
    const rowBytes = snapW * 4;
    for (let sy = 0; sy < snapH; sy++) {
      const srcStart = ((snapY0 + sy) * width + snapX0) * 4;
      snap.set(data.subarray(srcStart, srcStart + rowBytes), sy * rowBytes);
    }
  }

  const falloffLut = getCosineFalloffLut(hardness);
  const lutScale = RET_LUT_MAX / Math.max(1, rSq);
  const toneLut = mode === 'dodge' || mode === 'burn' ? getToneWeightLut(range) : null;

  const carry = mode === 'smudge' ? options?.smudgeCarry ?? null : null;
  const carryR = carry ? carry.radius : 0;
  const carrySize = carry ? carry.width : 0;
  const carryData = carry ? carry.data : null;
  const carryScale = carry ? carryR / r : 0;

  const snapStride = snapW * 4;
  const kStepBytes = kernelStep * 4;
  const kRowBytes = kernelStep * snapStride;
  const blurStrength = amt * 0.92;
  const sharpStrength = amt * 1.45;
  const smudgeWeight = amt * 0.88;
  const spongeWeight = amt * 0.35;
  const dodgeWeight = amt * 0.28;
  const smudgePickup = 1 - amt * 0.72;
  const smudgePickupInv = 1 - smudgePickup;

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const dySq = dy * dy;
    if (dySq > rSq) continue;
    const dxMax = Math.sqrt(rSq - dySq);
    const rx0 = Math.max(minX, Math.ceil(cx - dxMax));
    const rx1 = Math.min(maxX, Math.floor(cx + dxMax));
    const sdy = selection ? y + selOffY : 0;
    if (selection && (sdy < 0 || sdy >= selection.height)) continue;
    const rowOff = y * width;

    // Hoisted Y offsets for blur / sharpen stencil
    const lySnap = y - snapY0;
    const lyU = lySnap - kernelStep >= 0 ? lySnap - kernelStep : 0;
    const lyD = lySnap + kernelStep < snapH ? lySnap + kernelStep : snapH - 1;
    const snapRowBase = lySnap * snapStride;
    const snapRowU = lyU * snapStride;
    const snapRowD = lyD * snapStride;

    // Hoisted carry V coordinate for smudge
    let carryVRowOff = 0;
    if (carryData) {
      let v = (dy * carryScale + carryR + 0.5) | 0;
      if (v < 0) v = 0;
      else if (v >= carrySize) v = carrySize - 1;
      carryVRowOff = v * carrySize;
    }

    for (let x = rx0; x <= rx1; x++) {
      const dx = x - cx;
      const lutIdx = ((dx * dx + dySq) * lutScale) | 0;
      const baseMask = lutIdx <= RET_LUT_MAX ? falloffLut[lutIdx] : 0;
      if (baseMask <= 0) continue;

      let mask = baseMask;
      if (selection) {
        const sdx = x + selOffX;
        if (sdx < 0 || sdx >= selection.width) continue;
        const selW = selection.data[sdy * selection.width + sdx] / 255;
        if (selW <= 0) continue;
        mask *= selW;
      }

      const idx = (rowOff + x) * 4;
      if (mode !== 'smudge' && data[idx + 3] === 0) continue;

      if (mode === 'dodge' && toneLut) {
        const lumByte = (data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114 + 0.5) | 0;
        const exposure = mask * dodgeWeight * (0.25 + 0.75 * toneLut[lumByte & 255]);
        const r0 = data[idx] * (1 / 255);
        const g0 = data[idx + 1] * (1 / 255);
        const b0 = data[idx + 2] * (1 / 255);
        const nr = (r0 + (1 - r0) * exposure * (0.55 + r0 * 0.45)) * 255;
        const ng = (g0 + (1 - g0) * exposure * (0.55 + g0 * 0.45)) * 255;
        const nb = (b0 + (1 - b0) * exposure * (0.55 + b0 * 0.45)) * 255;
        data[idx] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
        data[idx + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
        data[idx + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
      } else if (mode === 'burn' && toneLut) {
        const lumByte = (data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114 + 0.5) | 0;
        const exposure = mask * dodgeWeight * (0.25 + 0.75 * toneLut[lumByte & 255]);
        const r0 = data[idx] * (1 / 255);
        const g0 = data[idx + 1] * (1 / 255);
        const b0 = data[idx + 2] * (1 / 255);
        const nr = r0 * (1 - exposure * (0.55 + (1 - r0) * 0.45)) * 255;
        const ng = g0 * (1 - exposure * (0.55 + (1 - g0) * 0.45)) * 255;
        const nb = b0 * (1 - exposure * (0.55 + (1 - b0) * 0.45)) * 255;
        data[idx] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
        data[idx + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
        data[idx + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
      } else if (mode === 'sponge') {
        const rr = data[idx];
        const gg = data[idx + 1];
        const bb = data[idx + 2];
        const lum = 0.299 * rr + 0.587 * gg + 0.114 * bb;
        const w = mask * spongeWeight;
        const scale = spongeMode === 'desaturate' ? (1 - w > 0 ? 1 - w : 0) : 1 + w;
        const nr = lum + (rr - lum) * scale;
        const ng = lum + (gg - lum) * scale;
        const nb = lum + (bb - lum) * scale;
        data[idx] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
        data[idx + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
        data[idx + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
      } else if (mode === 'blur' && snap) {
        const lx = x - snapX0;
        const lxC = lx * 4;
        const lxL = lx >= kernelStep ? lxC - kStepBytes : 0;
        const lxR = lx + kernelStep < snapW ? lxC + kStepBytes : (snapW - 1) * 4;
        const c = snapRowBase + lxC;
        const l = snapRowBase + lxL;
        const rt = snapRowBase + lxR;
        const u = snapRowU + lxC;
        const dn = snapRowD + lxC;
        const ul = snapRowU + lxL;
        const ur = snapRowU + lxR;
        const dl = snapRowD + lxL;
        const dr = snapRowD + lxR;
        const blend = mask * blurStrength;
        const inv = 1 - blend;
        for (let ch = 0; ch < 3; ch++) {
          const avg =
            (snap[c + ch] * 4 +
              (snap[l + ch] + snap[rt + ch] + snap[u + ch] + snap[dn + ch]) * 2 +
              (snap[ul + ch] + snap[ur + ch] + snap[dl + ch] + snap[dr + ch])) *
            0.0625;
          const v = snap[c + ch] * inv + avg * blend;
          data[idx + ch] = v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
        }
      } else if (mode === 'sharpen' && snap) {
        const lx = x - snapX0;
        const lxC = lx * 4;
        const lxL = lx >= kernelStep ? lxC - kStepBytes : 0;
        const lxR = lx + kernelStep < snapW ? lxC + kStepBytes : (snapW - 1) * 4;
        const c = snapRowBase + lxC;
        const l = snapRowBase + lxL;
        const rt = snapRowBase + lxR;
        const u = snapRowU + lxC;
        const dn = snapRowD + lxC;
        const ul = snapRowU + lxL;
        const ur = snapRowU + lxR;
        const dl = snapRowD + lxL;
        const dr = snapRowD + lxR;
        const sharpW = mask * sharpStrength;
        for (let ch = 0; ch < 3; ch++) {
          const blur =
            (snap[c + ch] * 4 +
              (snap[l + ch] + snap[rt + ch] + snap[u + ch] + snap[dn + ch]) * 2 +
              (snap[ul + ch] + snap[ur + ch] + snap[dl + ch] + snap[dr + ch])) *
            0.0625;
          let delta = (snap[c + ch] - blur) * sharpW;
          if (delta < -48) delta = -48;
          else if (delta > 48) delta = 48;
          const v = snap[c + ch] + delta;
          data[idx + ch] = v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
        }
      } else if (mode === 'smudge') {
        if (carryData) {
          let u = (dx * carryScale + carryR + 0.5) | 0;
          if (u < 0) u = 0;
          else if (u >= carrySize) u = carrySize - 1;
          const cIdx = (carryVRowOff + u) * 4;
          const w = mask * smudgeWeight;
          const inv = 1 - w;
          const srcR = data[idx];
          const srcG = data[idx + 1];
          const srcB = data[idx + 2];
          const srcA = data[idx + 3];
          const carR = carryData[cIdx];
          const carG = carryData[cIdx + 1];
          const carB = carryData[cIdx + 2];
          const carA = carryData[cIdx + 3];
          const outA = srcA * inv + carA * w;
          if (outA > 0.5) {
            const invOutA = 1 / outA;
            const srcW = srcA * inv * invOutA;
            const carW = carA * w * invOutA;
            const nr = srcR * srcW + carR * carW;
            const ng = srcG * srcW + carG * carW;
            const nb = srcB * srcW + carB * carW;
            data[idx] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
            data[idx + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
            data[idx + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
            data[idx + 3] = outA >= 255 ? 255 : (outA + 0.5) | 0;
          }
          carryData[cIdx] = carR * smudgePickupInv + srcR * smudgePickup;
          carryData[cIdx + 1] = carG * smudgePickupInv + srcG * smudgePickup;
          carryData[cIdx + 2] = carB * smudgePickupInv + srcB * smudgePickup;
          carryData[cIdx + 3] = carA * smudgePickupInv + srcA * smudgePickup;
        } else if (snap) {
          const dxMove = prevX !== undefined ? cx - prevX : 0;
          const dyMove = prevY !== undefined ? cy - prevY : 0;
          const sxClamped = Math.max(0, Math.min(snapW - 1, Math.round(x - dxMove) - snapX0));
          const syClamped = Math.max(0, Math.min(snapH - 1, Math.round(y - dyMove) - snapY0));
          const cIdx = (lySnap * snapW + (x - snapX0)) * 4;
          const sIdx = (syClamped * snapW + sxClamped) * 4;
          const smW = mask * amt * 0.8;
          const invSmW = 1 - smW;
          const nr = snap[cIdx] * invSmW + snap[sIdx] * smW;
          const ng = snap[cIdx + 1] * invSmW + snap[sIdx + 1] * smW;
          const nb = snap[cIdx + 2] * invSmW + snap[sIdx + 2] * smW;
          data[idx] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
          data[idx + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
          data[idx + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
        }
      }
    }
  }
  void kRowBytes;
}

export function strokeLocalToolLine(
  buf: PixelBuffer,
  mode: LocalToolMode,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  strength: number,
  spacingPct = 20,
  options?: LocalToolOptions
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const baseStep = Math.max(mode === 'smudge' ? 1 : 2, radius * 2 * Math.max(0.08, spacingPct / 100));
  const minLargeStep = radius >= 220 ? radius * 0.35 : radius >= 100 ? radius * 0.22 : 0;
  const step = Math.max(baseStep, minLargeStep);
  const maxSteps = radius >= 300 ? 2 : radius >= 150 ? 3 : radius >= 60 ? 5 : 24;
  const steps = Math.max(1, Math.min(maxSteps, Math.ceil(dist / step)));
  let px = x0;
  let py = y0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    applyLocalToolBrush(buf, mode, x, y, radius, strength, px, py, options);
    px = x;
    py = y;
  }
}

export interface PortraitRetouchParams {
  skinSmoothing: number; // 0..100
  blemishRemoval: number; // 0..100
  wrinkleReduction: number; // 0..100
  teethWhitening: number; // 0..100
  eyeEnhancement: number; // 0..100
  faceLighting: number; // -50..50
  skinToneWarmth: number; // -50..50
}

// Non-destructive portrait retouching preserving fine skin texture (bilateral frequency separation)
export function applyPortraitRetouch(src: PixelBuffer, p: PortraitRetouchParams): PixelBuffer {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data);

  const isSkinTone = (r: number, g: number, b: number) =>
    r > 75 && g > 40 && b > 20 && r > g && r > b && Math.abs(r - g) > 12;

  const smoothStrength = p.skinSmoothing / 100;
  const wrinkleStrength = p.wrinkleReduction / 100;
  const blemishStrength = p.blemishRemoval / 100;
  const teethStrength = p.teethWhitening / 100;
  const eyeStrength = p.eyeEnhancement / 100;

  if (smoothStrength > 0 || wrinkleStrength > 0 || blemishStrength > 0 || p.faceLighting !== 0 || p.skinToneWarmth !== 0) {
    const radius = 3;
    const sigmaC = 28;
    const twoSigmaC = 2 * sigmaC * sigmaC;
    const blendAmt = Math.min(0.85, smoothStrength * 0.55 + wrinkleStrength * 0.3 + blemishStrength * 0.25);
    // Precompute exp(-distSq / twoSigmaC) LUT (max distSq = 195075 -> >>5 max 6096)
    const expLut = new Float32Array(6144);
    for (let i = 0; i < 6144; i++) expLut[i] = Math.exp(-(i << 5) / twoSigmaC);

    const kernelStep = width * height > 1_200_000 ? 2 : 1;
    for (let y = radius; y < height - radius; y++) {
      const rowOff = y * width;
      for (let x = radius; x < width - radius; x++) {
        const idx = (rowOff + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        if (!isSkinTone(r, g, b)) continue;

        let sr = 0, sg = 0, sb = 0, wSum = 0;
        for (let dy = -radius; dy <= radius; dy += kernelStep) {
          const nRow = (y + dy) * width;
          for (let dx = -radius; dx <= radius; dx += kernelStep) {
            const nIdx = (nRow + x + dx) * 4;
            const dr = data[nIdx] - r;
            const dg = data[nIdx + 1] - g;
            const db = data[nIdx + 2] - b;
            const w = expLut[(dr * dr + dg * dg + db * db) >> 5];
            sr += data[nIdx] * w;
            sg += data[nIdx + 1] * w;
            sb += data[nIdx + 2] * w;
            wSum += w;
          }
        }

        const lowR = sr / wSum;
        const lowG = sg / wSum;
        const lowB = sb / wSum;
        // Preserve 35% of high-frequency skin pores to avoid plastic wax look
        const highKeep = 0.35;
        let nr = lowR + (r - lowR) * highKeep;
        let ng = lowG + (g - lowG) * highKeep;
        let nb = lowB + (b - lowB) * highKeep;

        nr = r * (1 - blendAmt) + nr * blendAmt;
        ng = g * (1 - blendAmt) + ng * blendAmt;
        nb = b * (1 - blendAmt) + nb * blendAmt;

        if (p.faceLighting !== 0) {
          const lift = p.faceLighting * 0.8;
          nr += lift;
          ng += lift;
          nb += lift;
        }
        if (p.skinToneWarmth !== 0) {
          nr += p.skinToneWarmth * 0.55;
          nb -= p.skinToneWarmth * 0.45;
        }

        out[idx] = clampByte(nr);
        out[idx + 1] = clampByte(ng);
        out[idx + 2] = clampByte(nb);
      }
    }
  }

  if (teethStrength > 0 || eyeStrength > 0) {
    for (let i = 0; i < out.length; i += 4) {
      const r = out[i];
      const g = out[i + 1];
      const b = out[i + 2];
      // Bright neutral-warm pixels (teeth/sclera candidates)
      const lum = (r + g + b) / 3;
      if (teethStrength > 0 && lum > 145 && r >= b && r - b < 55 && g >= b) {
        const lift = teethStrength * 28;
        out[i] = clampByte(r + lift * 0.7);
        out[i + 1] = clampByte(g + lift * 0.8);
        out[i + 2] = clampByte(b + lift * 1.15); // neutralize yellow cast
      }
      if (eyeStrength > 0 && lum > 45 && lum < 200) {
        // Gentle local contrast/clarity boost in iris/eye luminance band
        const c = 1 + eyeStrength * 0.14;
        out[i] = clampByte((out[i] - 128) * c + 128);
        out[i + 1] = clampByte((out[i + 1] - 128) * c + 128);
        out[i + 2] = clampByte((out[i + 2] - 128) * c + 128);
      }
    }
  }

  return { width, height, data: out };
}
