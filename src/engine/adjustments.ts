import { AdjustmentParams, AdjustmentType, PixelBuffer, SelectionMask } from './types';
import { clampByte, hexToRgb } from './color';

const HUE_CENTERS: Record<string, number> = {
  reds: 0,
  yellows: 60,
  greens: 120,
  cyans: 180,
  blues: 240,
  magentas: 300,
};

function hue2rgbScalar(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToPackedRgb(hDeg: number, sPct: number, lPct: number): number {
  const hn = (((hDeg % 360) + 360) % 360) / 360;
  const sn = (sPct < 0 ? 0 : sPct > 100 ? 100 : sPct) / 100;
  const ln = (lPct < 0 ? 0 : lPct > 100 ? 100 : lPct) / 100;
  if (sn === 0) {
    const v = clampByte(ln * 255);
    return (v << 16) | (v << 8) | v;
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const r = clampByte(hue2rgbScalar(p, q, hn + 1 / 3) * 255);
  const g = clampByte(hue2rgbScalar(p, q, hn) * 255);
  const b = clampByte(hue2rgbScalar(p, q, hn - 1 / 3) * 255);
  return (r << 16) | (g << 8) | b;
}

function rgbToHslPacked(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = rn > gn ? (rn > bn ? rn : bn) : (gn > bn ? gn : bn);
  const min = rn < gn ? (rn < bn ? rn : bn) : (gn < bn ? gn : bn);
  const l = (max + min) * 0.5;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h /= 6;
  }
  const hi = Math.round(h * 360);
  const si = Math.round(s * 100);
  const li = Math.round(l * 100);
  return (hi << 16) | (si << 8) | li;
}

export const ADJUSTMENT_LABELS: Record<AdjustmentType, string> = {
  'brightness-contrast': 'Brightness/Contrast',
  levels: 'Levels',
  curves: 'Curves',
  exposure: 'Exposure',
  vibrance: 'Vibrance',
  'hue-saturation': 'Hue/Saturation',
  'color-balance': 'Color Balance',
  'black-white': 'Black & White',
  'photo-filter': 'Photo Filter',
  'channel-mixer': 'Channel Mixer',
  'color-lookup': 'Color Lookup',
  invert: 'Invert',
  posterize: 'Posterize',
  threshold: 'Threshold',
  'gradient-map': 'Gradient Map',
  'selective-color': 'Selective Color',
  'shadows-highlights': 'Shadows/Highlights',
  'white-balance': 'White Balance',
};

export function createDefaultAdjustmentParams(type: AdjustmentType): AdjustmentParams {
  switch (type) {
    case 'brightness-contrast':
      return { type, brightness: 0, contrast: 0, useLegacy: false };
    case 'levels':
      return {
        type,
        levelsChannel: 'rgb',
        levelsInBlack: 0,
        levelsInGamma: 1.0,
        levelsInWhite: 255,
        levelsOutBlack: 0,
        levelsOutWhite: 255,
      };
    case 'curves':
      return {
        type,
        curveChannel: 'rgb',
        curvePoints: [
          { x: 0, y: 0 },
          { x: 255, y: 255 },
        ],
      };
    case 'exposure':
      return { type, exposure: 0, offset: 0, gamma: 1.0 };
    case 'vibrance':
      return { type, vibrance: 0, saturation: 0 };
    case 'hue-saturation':
      return { type, hueTarget: 'master', hue: 0, saturation: 0, lightness: 0, colorize: false };
    case 'color-balance':
      return {
        type,
        balanceShadows: [0, 0, 0],
        balanceMidtones: [0, 0, 0],
        balanceHighlights: [0, 0, 0],
        balancePreserveLum: true,
      };
    case 'black-white':
      return { type, bwWeights: [0.4, 0.4, 0.2], bwTintEnabled: false, bwTintColor: '#D6B88D' };
    case 'photo-filter':
      return { type, photoFilterColor: '#EC8A00', photoFilterDensity: 25, photoFilterPreserveLum: true };
    case 'channel-mixer':
      return {
        type,
        channelMixerR: [1, 0, 0],
        channelMixerG: [0, 1, 0],
        channelMixerB: [0, 0, 1],
        channelMixerMono: false,
      };
    case 'color-lookup':
      return { type, lutPreset: 'none' };
    case 'invert':
      return { type };
    case 'posterize':
      return { type, posterizeLevels: 4 };
    case 'threshold':
      return { type, thresholdLevel: 128 };
    case 'gradient-map':
      return { type, gradientStart: '#0F172A', gradientEnd: '#F59E0B', gradientReverse: false };
    case 'selective-color':
      return {
        type,
        selectiveTarget: 'reds',
        selectiveCyan: 0,
        selectiveMagenta: 0,
        selectiveYellow: 0,
        selectiveBlack: 0,
      };
    case 'shadows-highlights':
      return { type, shadowsAmount: 0, highlightsAmount: 0 };
    case 'white-balance':
      return { type, temperature: 0, tint: 0 };
  }
}

export interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  l: Uint32Array;
  maxCount: number;
}

export function computeHistogram(buf: PixelBuffer): HistogramData {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const l = new Uint32Array(256);
  const data = buf.data;
  // Subsample stride for ultra-large images so histogram stays <4ms
  const totalPixels = buf.width * buf.height;
  const stride = totalPixels > 400_000 ? 4 : 1;

  for (let p = 0; p < totalPixels; p += stride) {
    const i = p * 4;
    if (data[i + 3] === 0) continue;
    const rv = data[i];
    const gv = data[i + 1];
    const bv = data[i + 2];
    const lv = (rv * 77 + gv * 150 + bv * 29) >> 8;
    r[rv]++;
    g[gv]++;
    b[bv]++;
    l[lv]++;
  }

  let maxCount = 1;
  for (let k = 2; k < 254; k++) {
    if (l[k] > maxCount) maxCount = l[k];
  }
  return { r, g, b, l, maxCount };
}

export function buildCurveLut(points: Array<{ x: number; y: number }>): Uint8Array {
  const lut = new Uint8Array(256);
  const sorted = [...points].sort((a, b) => a.x - b.x);
  if (sorted.length < 2) {
    for (let i = 0; i < 256; i++) lut[i] = i;
    return lut;
  }

  const n = sorted.length;
  const xs = sorted.map((p) => p.x);
  const ys = sorted.map((p) => p.y);
  const dxs: number[] = [];
  const slopes: number[] = [];

  for (let i = 0; i < n - 1; i++) {
    const dx = Math.max(0.001, xs[i + 1] - xs[i]);
    const dy = ys[i + 1] - ys[i];
    dxs.push(dx);
    slopes.push(dy / dx);
  }

  const m: number[] = [slopes[0]];
  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      m.push(0);
    } else {
      const w1 = 2 * dxs[i] + dxs[i - 1];
      const w2 = dxs[i] + 2 * dxs[i - 1];
      m.push((w1 + w2) / (w1 / slopes[i - 1] + w2 / slopes[i]));
    }
  }
  m.push(slopes[n - 2]);

  for (let x = 0; x < 256; x++) {
    if (x <= xs[0]) {
      lut[x] = clampByte(ys[0]);
      continue;
    }
    if (x >= xs[n - 1]) {
      lut[x] = clampByte(ys[n - 1]);
      continue;
    }
    let seg = 0;
    for (let i = 0; i < n - 1; i++) {
      if (x >= xs[i] && x <= xs[i + 1]) {
        seg = i;
        break;
      }
    }
    const h = dxs[seg];
    const t = (x - xs[seg]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const val =
      (2 * t3 - 3 * t2 + 1) * ys[seg] +
      (t3 - 2 * t2 + t) * h * m[seg] +
      (-2 * t3 + 3 * t2) * ys[seg + 1] +
      (t3 - t2) * h * m[seg + 1];
    lut[x] = clampByte(val);
  }

  return lut;
}

export function computeAutoBrightnessContrast(buf: PixelBuffer): { brightness: number; contrast: number } {
  const hist = computeHistogram(buf);
  let total = 0;
  let weighted = 0;
  for (let i = 0; i < 256; i++) {
    total += hist.l[i];
    weighted += i * hist.l[i];
  }
  if (total === 0) return { brightness: 0, contrast: 0 };
  const mean = weighted / total;
  let p2 = 0;
  let p98 = 255;
  let acc = 0;
  const clipLow = total * 0.02;
  const clipHigh = total * 0.98;
  for (let i = 0; i < 256; i++) {
    acc += hist.l[i];
    if (acc >= clipLow) { p2 = i; break; }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist.l[i];
    if (acc >= clipHigh) { p98 = i; break; }
  }
  const span = Math.max(10, p98 - p2);
  const contrast = Math.max(-35, Math.min(65, Math.round(((220 - span) / 220) * 60)));
  const brightness = Math.max(-60, Math.min(60, Math.round(((128 - mean) / 128) * 55)));
  return { brightness, contrast };
}

export function computeAutoLevels(buf: PixelBuffer): { levelsInBlack: number; levelsInWhite: number; levelsInGamma: number } {
  const hist = computeHistogram(buf);
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist.l[i];
  if (total === 0) return { levelsInBlack: 0, levelsInWhite: 255, levelsInGamma: 1 };
  const clip = Math.floor(total * 0.005);
  let inB = 0;
  let inW = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist.l[v];
    if (acc >= clip) { inB = v; break; }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist.l[v];
    if (acc >= clip) { inW = v; break; }
  }
  inW = Math.max(inB + 15, inW);
  let weighted = 0;
  for (let v = 0; v < 256; v++) weighted += v * hist.l[v];
  const mean = (weighted / total - inB) / (inW - inB);
  const clampedMean = Math.max(0.15, Math.min(0.85, mean));
  const gamma = Number(Math.max(0.4, Math.min(2.2, Math.log(0.5) / Math.log(clampedMean))).toFixed(2));
  return { levelsInBlack: inB, levelsInWhite: inW, levelsInGamma: gamma };
}

export function applyAdjustmentToBuffer(
  src: PixelBuffer,
  params: AdjustmentParams,
  selection?: SelectionMask | null
): PixelBuffer {
  const outData = new Uint8ClampedArray(src.data);
  const { width, height } = src;
  const total = width * height;

  // Fast 1D LUT path for single-channel / monotonic tonal curves
  const buildChannelLut = (fn: (v: number) => number): Uint8Array => {
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) lut[v] = clampByte(fn(v));
    return lut;
  };

  if (
    params.type === 'brightness-contrast' ||
    params.type === 'levels' ||
    params.type === 'exposure' ||
    params.type === 'invert' ||
    params.type === 'posterize'
  ) {
    let lut: Uint8Array;
    if (params.type === 'brightness-contrast') {
      const bVal = params.brightness ?? 0;
      const cVal = params.contrast ?? 0;
      if (params.useLegacy) {
        const br = bVal * 1.25;
        const factor = (259 * (cVal + 255)) / (255 * (259 - cVal));
        lut = buildChannelLut((v) => factor * (v + br - 128) + 128);
      } else {
        // Modern Photoshop Brightness/Contrast: smooth highlight/shadow-preserving curve + S-curve contrast
        const bNorm = Math.max(-150, Math.min(150, bVal)) / 150;
        const gammaAdj = bNorm >= 0 ? 1 / (1 + bNorm * 0.95) : 1 + Math.abs(bNorm) * 1.25;
        const cNorm = Math.max(-100, Math.min(100, cVal)) / 100;
        lut = buildChannelLut((v) => {
          let x = Math.pow(v / 255, gammaAdj);
          if (bNorm > 0) x = x + bNorm * 0.14 * (1 - x);
          else if (bNorm < 0) x = x + bNorm * 0.14 * x;
          if (cNorm >= 0) {
            const k = 1 + cNorm * 2.4;
            x = 0.5 + (Math.atan(k * (x - 0.5)) / Math.atan(k * 0.5)) * 0.5;
          } else {
            x = 0.5 + (x - 0.5) * (1 + cNorm * 0.78);
          }
          return x * 255;
        });
      }
    } else if (params.type === 'levels') {
      const inB = params.levelsInBlack ?? 0;
      const inW = Math.max(inB + 1, params.levelsInWhite ?? 255);
      const gamma = Math.max(0.1, params.levelsInGamma ?? 1.0);
      const outB = params.levelsOutBlack ?? 0;
      const outW = params.levelsOutWhite ?? 255;
      lut = buildChannelLut((v) => {
        const norm = Math.max(0, Math.min(1, (v - inB) / (inW - inB)));
        return outB + Math.pow(norm, 1 / gamma) * (outW - outB);
      });
    } else if (params.type === 'exposure') {
      const expMul = Math.pow(2, params.exposure ?? 0);
      const offset = params.offset ?? 0;
      const gamma = Math.max(0.1, params.gamma ?? 1.0);
      lut = buildChannelLut((v) => {
        const lin = Math.max(0, (v / 255) * expMul + offset);
        return Math.pow(Math.min(1, lin), 1 / gamma) * 255;
      });
    } else if (params.type === 'invert') {
      lut = buildChannelLut((v) => 255 - v);
    } else {
      const lv = Math.max(2, Math.min(32, Math.round(params.posterizeLevels ?? 4)));
      const step = 255 / (lv - 1);
      lut = buildChannelLut((v) => Math.round(v / step) * step);
    }

    const levelsCh = params.type === 'levels' ? (params.levelsChannel ?? 'rgb') : 'rgb';

    for (let idx = 0; idx < total; idx++) {
      const i = idx * 4;
      if (src.data[i + 3] === 0) continue;
      const selW = selection ? selection.data[idx] / 255 : 1;
      if (selW <= 0) continue;
      const nr = levelsCh === 'rgb' || levelsCh === 'r' ? lut[src.data[i]] : src.data[i];
      const ng = levelsCh === 'rgb' || levelsCh === 'g' ? lut[src.data[i + 1]] : src.data[i + 1];
      const nb = levelsCh === 'rgb' || levelsCh === 'b' ? lut[src.data[i + 2]] : src.data[i + 2];
      if (selW === 1) {
        outData[i] = nr;
        outData[i + 1] = ng;
        outData[i + 2] = nb;
      } else {
        outData[i] = clampByte(src.data[i] * (1 - selW) + nr * selW);
        outData[i + 1] = clampByte(src.data[i + 1] * (1 - selW) + ng * selW);
        outData[i + 2] = clampByte(src.data[i + 2] * (1 - selW) + nb * selW);
      }
    }
    return { width, height, data: outData };
  }

  let curveLut: Uint8Array | null = null;
  if (params.type === 'curves') {
    curveLut = buildCurveLut(params.curvePoints ?? [{ x: 0, y: 0 }, { x: 255, y: 255 }]);
  }

  const pfRgb = hexToRgb(params.photoFilterColor ?? '#EC8A00');
  const bwTintRgb = hexToRgb(params.bwTintColor ?? '#D6B88D');
  const gStart = hexToRgb((params.gradientReverse ? params.gradientEnd : params.gradientStart) ?? '#0F172A');
  const gEnd = hexToRgb((params.gradientReverse ? params.gradientStart : params.gradientEnd) ?? '#F59E0B');

  for (let idx = 0; idx < total; idx++) {
    const i = idx * 4;
    if (src.data[i + 3] === 0) continue;

    const selWeight = selection ? selection.data[idx] / 255 : 1;
    if (selWeight <= 0) continue;

    let r = src.data[i];
    let g = src.data[i + 1];
    let b = src.data[i + 2];

    switch (params.type) {
      case 'curves': {
        if (curveLut) {
          const ch = params.curveChannel ?? 'rgb';
          if (ch === 'rgb' || ch === 'r') r = curveLut[r];
          if (ch === 'rgb' || ch === 'g') g = curveLut[g];
          if (ch === 'rgb' || ch === 'b') b = curveLut[b];
        }
        break;
      }
      case 'vibrance': {
        const vib = (params.vibrance ?? 0) / 100;
        const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const avg = (r + g + b) / 3;
        const amt = ((Math.abs(max - avg) * 2) / 255) * -vib;
        r = clampByte(r + (max - r) * amt);
        g = clampByte(g + (max - g) * amt);
        b = clampByte(b + (max - b) * amt);
        const satShift = params.saturation ?? 0;
        if (satShift !== 0) {
          const packedHsl = rgbToHslPacked(r, g, b);
          const hDeg = (packedHsl >> 16) & 0x3ff;
          const sPct = Math.max(0, Math.min(100, ((packedHsl >> 8) & 0xff) + satShift));
          const lPct = packedHsl & 0xff;
          const packedRgb = hslToPackedRgb(hDeg, sPct, lPct);
          r = (packedRgb >> 16) & 255;
          g = (packedRgb >> 8) & 255;
          b = packedRgb & 255;
        }
        break;
      }
      case 'hue-saturation': {
        const packedHsl = rgbToHslPacked(r, g, b);
        let hDeg = (packedHsl >> 16) & 0x3ff;
        let sPct = (packedHsl >> 8) & 0xff;
        let lPct = packedHsl & 0xff;
        if (params.colorize) {
          hDeg = ((params.hue ?? 0) + 360) % 360;
          sPct = Math.max(0, Math.min(100, params.saturation ?? 25));
          lPct = Math.max(0, Math.min(100, lPct + (params.lightness ?? 0) * 0.5));
        } else {
          const target = params.hueTarget ?? 'master';
          let weight = 1;
          if (target !== 'master') {
            const center = HUE_CENTERS[target] ?? 0;
            const dHue = Math.abs(hDeg - center);
            const dist = dHue < 360 - dHue ? dHue : 360 - dHue;
            weight = Math.max(0, 1 - dist / 45);
          }
          if (weight > 0) {
            hDeg = (hDeg + (params.hue ?? 0) * weight + 360) % 360;
            sPct = Math.max(0, Math.min(100, sPct + (params.saturation ?? 0) * weight));
            lPct = Math.max(0, Math.min(100, lPct + (params.lightness ?? 0) * 0.5 * weight));
          }
        }
        const packedRgb = hslToPackedRgb(hDeg, sPct, lPct);
        r = (packedRgb >> 16) & 255;
        g = (packedRgb >> 8) & 255;
        b = packedRgb & 255;
        break;
      }
      case 'color-balance': {
        const origLum = 0.299 * r + 0.587 * g + 0.114 * b;
        const lum = origLum / 255;
        const sW = Math.max(0, 1 - lum * 2);
        const hW = Math.max(0, (lum - 0.5) * 2);
        const mW = 1 - Math.abs(lum - 0.5) * 2;
        const sh = params.balanceShadows ?? [0, 0, 0];
        const md = params.balanceMidtones ?? [0, 0, 0];
        const hi = params.balanceHighlights ?? [0, 0, 0];
        r = clampByte(r + sh[0] * sW + md[0] * mW + hi[0] * hW);
        g = clampByte(g + sh[1] * sW + md[1] * mW + hi[1] * hW);
        b = clampByte(b + sh[2] * sW + md[2] * mW + hi[2] * hW);
        if (params.balancePreserveLum !== false) {
          const newLum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (newLum > 1) {
            const ratio = origLum / newLum;
            r = clampByte(r * ratio);
            g = clampByte(g * ratio);
            b = clampByte(b * ratio);
          }
        }
        break;
      }
      case 'black-white': {
        const w = params.bwWeights ?? [0.3, 0.59, 0.11];
        const sum = Math.max(0.01, w[0] + w[1] + w[2]);
        const gray = clampByte((r * w[0] + g * w[1] + b * w[2]) / sum);
        if (params.bwTintEnabled) {
          r = clampByte(gray * (bwTintRgb.r / 255) * 1.12);
          g = clampByte(gray * (bwTintRgb.g / 255) * 1.12);
          b = clampByte(gray * (bwTintRgb.b / 255) * 1.12);
        } else {
          r = g = b = gray;
        }
        break;
      }
      case 'photo-filter': {
        const origLum = 0.299 * r + 0.587 * g + 0.114 * b;
        const density = Math.max(0, Math.min(100, params.photoFilterDensity ?? 25)) / 100;
        r = clampByte(r * (1 - density) + ((r * pfRgb.r) / 255) * density * 1.15);
        g = clampByte(g * (1 - density) + ((g * pfRgb.g) / 255) * density * 1.15);
        b = clampByte(b * (1 - density) + ((b * pfRgb.b) / 255) * density * 1.15);
        if (params.photoFilterPreserveLum !== false) {
          const newLum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (newLum > 1) {
            const ratio = origLum / newLum;
            r = clampByte(r * ratio);
            g = clampByte(g * ratio);
            b = clampByte(b * ratio);
          }
        }
        break;
      }
      case 'channel-mixer': {
        const mr = params.channelMixerR ?? [1, 0, 0];
        const mg = params.channelMixerG ?? [0, 1, 0];
        const mb = params.channelMixerB ?? [0, 0, 1];
        if (params.channelMixerMono) {
          const mono = clampByte(r * mr[0] + g * mr[1] + b * mr[2]);
          r = g = b = mono;
        } else {
          const nr = clampByte(r * mr[0] + g * mr[1] + b * mr[2]);
          const ng = clampByte(r * mg[0] + g * mg[1] + b * mg[2]);
          const nb = clampByte(r * mb[0] + g * mb[1] + b * mb[2]);
          r = nr;
          g = ng;
          b = nb;
        }
        break;
      }
      case 'color-lookup': {
        const preset = params.lutPreset ?? 'none';
        if (preset === 'cinematic-teal') {
          r = clampByte(r * 0.92 + (r > 128 ? 10 : -8));
          g = clampByte(g * 1.02);
          b = clampByte(b * 1.08 + (b < 128 ? 14 : -4));
        } else if (preset === 'warm-vintage') {
          r = clampByte(r * 1.09 + 10);
          g = clampByte(g * 1.02 + 4);
          b = clampByte(b * 0.85);
        } else if (preset === 'kodak-2383') {
          const c = 1.12;
          r = clampByte((r - 128) * c + 132);
          g = clampByte((g - 128) * c + 127);
          b = clampByte((b - 128) * c + 121);
        } else if (preset === 'noir-contrast') {
          const gray = 0.299 * r + 0.587 * g + 0.114 * b;
          const v = clampByte((gray - 128) * 1.35 + 128);
          r = g = b = v;
        } else if (preset === 'cyber-cool') {
          r = clampByte(r * 0.88);
          g = clampByte(g * 1.04 + 4);
          b = clampByte(b * 1.15 + 12);
        }
        break;
      }
      case 'threshold': {
        const th = params.thresholdLevel ?? 128;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const v = lum >= th ? 255 : 0;
        r = g = b = v;
        break;
      }
      case 'gradient-map': {
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        r = clampByte(gStart.r + (gEnd.r - gStart.r) * lum);
        g = clampByte(gStart.g + (gEnd.g - gStart.g) * lum);
        b = clampByte(gStart.b + (gEnd.b - gStart.b) * lum);
        break;
      }
      case 'selective-color': {
        const packedHsl = rgbToHslPacked(r, g, b);
        const hDeg = (packedHsl >> 16) & 0x3ff;
        const sPct = (packedHsl >> 8) & 0xff;
        const target = params.selectiveTarget ?? 'reds';
        const center = HUE_CENTERS[target] ?? 0;
        const dHue = Math.abs(hDeg - center);
        const dist = dHue < 360 - dHue ? dHue : 360 - dHue;
        const weight = Math.max(0, 1 - dist / 60) * (sPct / 100);
        if (weight > 0) {
          const blk = (params.selectiveBlack ?? 0) * weight * 1.25;
          r = clampByte(r - (params.selectiveCyan ?? 0) * weight * 1.5 - blk);
          g = clampByte(g - (params.selectiveMagenta ?? 0) * weight * 1.5 - blk);
          b = clampByte(b - (params.selectiveYellow ?? 0) * weight * 1.5 - blk);
        }
        break;
      }
      case 'shadows-highlights': {
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const shAmt = (params.shadowsAmount ?? 0) / 100;
        const hiAmt = (params.highlightsAmount ?? 0) / 100;
        const delta = Math.pow(1 - lum, 2) * shAmt * 90 + Math.pow(lum, 2) * hiAmt * 90;
        r = clampByte(r + delta);
        g = clampByte(g + delta);
        b = clampByte(b + delta);
        break;
      }
      case 'white-balance': {
        const temp = (params.temperature ?? 0) * 0.8;
        const tint = (params.tint ?? 0) * 0.8;
        r = clampByte(r + temp + tint * 0.35);
        g = clampByte(g - tint * 0.6);
        b = clampByte(b - temp + tint * 0.35);
        break;
      }
    }

    if (selWeight < 1) {
      outData[i] = clampByte(src.data[i] * (1 - selWeight) + r * selWeight);
      outData[i + 1] = clampByte(src.data[i + 1] * (1 - selWeight) + g * selWeight);
      outData[i + 2] = clampByte(src.data[i + 2] * (1 - selWeight) + b * selWeight);
    } else {
      outData[i] = r;
      outData[i + 1] = g;
      outData[i + 2] = b;
    }
  }

  return { width, height, data: outData };
}

export function applyAutoTone(src: PixelBuffer): PixelBuffer {
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  let count = 0;

  for (let i = 0; i < src.data.length; i += 4) {
    if (src.data[i + 3] === 0) continue;
    histR[src.data[i]]++;
    histG[src.data[i + 1]]++;
    histB[src.data[i + 2]]++;
    count++;
  }
  if (count === 0) return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };

  const clip = Math.floor(count * 0.005);
  const findBounds = (hist: Uint32Array) => {
    let low = 0, acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= clip) { low = v; break; }
    }
    let high = 255;
    acc = 0;
    for (let v = 255; v >= 0; v--) {
      acc += hist[v];
      if (acc >= clip) { high = v; break; }
    }
    return [low, Math.max(low + 1, high)] as const;
  };

  const [rMin, rMax] = findBounds(histR);
  const [gMin, gMax] = findBounds(histG);
  const [bMin, bMax] = findBounds(histB);

  const out = new Uint8ClampedArray(src.data);
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] === 0) continue;
    out[i] = clampByte(((out[i] - rMin) / (rMax - rMin)) * 255);
    out[i + 1] = clampByte(((out[i + 1] - gMin) / (gMax - gMin)) * 255);
    out[i + 2] = clampByte(((out[i + 2] - bMin) / (bMax - bMin)) * 255);
  }
  return { width: src.width, height: src.height, data: out };
}

export function applyAutoContrast(src: PixelBuffer): PixelBuffer {
  const hist = new Uint32Array(256);
  let count = 0;
  for (let i = 0; i < src.data.length; i += 4) {
    if (src.data[i + 3] === 0) continue;
    const lum = Math.round(0.299 * src.data[i] + 0.587 * src.data[i + 1] + 0.114 * src.data[i + 2]);
    hist[lum]++;
    count++;
  }
  if (count === 0) return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };

  const clip = Math.floor(count * 0.005);
  let low = 0, acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= clip) { low = v; break; }
  }
  let high = 255;
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= clip) { high = v; break; }
  }
  const span = Math.max(1, high - low);
  const out = new Uint8ClampedArray(src.data);
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] === 0) continue;
    out[i] = clampByte(((out[i] - low) / span) * 255);
    out[i + 1] = clampByte(((out[i + 1] - low) / span) * 255);
    out[i + 2] = clampByte(((out[i + 2] - low) / span) * 255);
  }
  return { width: src.width, height: src.height, data: out };
}

export function applyAutoColor(src: PixelBuffer): PixelBuffer {
  let sumR = 0, sumG = 0, sumB = 0, count = 0;
  for (let i = 0; i < src.data.length; i += 4) {
    if (src.data[i + 3] === 0) continue;
    sumR += src.data[i];
    sumG += src.data[i + 1];
    sumB += src.data[i + 2];
    count++;
  }
  if (count === 0) return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };

  const avgR = sumR / count;
  const avgG = sumG / count;
  const avgB = sumB / count;
  const gray = (avgR + avgG + avgB) / 3;
  const kr = gray / Math.max(1, avgR);
  const kg = gray / Math.max(1, avgG);
  const kb = gray / Math.max(1, avgB);

  const balanced = new Uint8ClampedArray(src.data);
  for (let i = 0; i < balanced.length; i += 4) {
    if (balanced[i + 3] === 0) continue;
    balanced[i] = clampByte(balanced[i] * kr);
    balanced[i + 1] = clampByte(balanced[i + 1] * kg);
    balanced[i + 2] = clampByte(balanced[i + 2] * kb);
  }
  return applyAutoContrast({ width: src.width, height: src.height, data: balanced });
}

export interface CameraRawParams {
  temperature: number;
  tint: number;
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  clarity: number;
  vibrance: number;
  saturation: number;
  dehaze: number;
}

export function applyCameraRaw(src: PixelBuffer, p: CameraRawParams): PixelBuffer {
  let buf = applyAdjustmentToBuffer(src, { type: 'white-balance', temperature: p.temperature, tint: p.tint });
  buf = applyAdjustmentToBuffer(buf, { type: 'exposure', exposure: p.exposure });
  buf = applyAdjustmentToBuffer(buf, { type: 'brightness-contrast', contrast: p.contrast + p.dehaze * 0.4 });
  buf = applyAdjustmentToBuffer(buf, { type: 'shadows-highlights', shadowsAmount: p.shadows, highlightsAmount: p.highlights });
  buf = applyAdjustmentToBuffer(buf, { type: 'vibrance', vibrance: p.vibrance });
  buf = applyAdjustmentToBuffer(buf, { type: 'hue-saturation', saturation: p.saturation });

  if (p.clarity !== 0) {
    const out = new Uint8ClampedArray(buf.data);
    const { width, height } = buf;
    const amt = p.clarity / 100;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) {
          const avg =
            (buf.data[((y - 1) * width + x) * 4 + c] +
              buf.data[((y + 1) * width + x) * 4 + c] +
              buf.data[(y * width + x - 1) * 4 + c] +
              buf.data[(y * width + x + 1) * 4 + c]) *
            0.25;
          out[idx + c] = clampByte(buf.data[idx + c] + (buf.data[idx + c] - avg) * amt * 1.4);
        }
      }
    }
    buf = { width, height, data: out };
  }

  return buf;
}
