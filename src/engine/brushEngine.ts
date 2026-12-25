import { BlendMode, BrushSettings, BrushShape, PixelBuffer, SelectionMask } from './types';
import { clampByte, hexToRgb, hslToRgb, rgbToHsl } from './color';

export const DEFAULT_BRUSH_PRESETS: BrushSettings[] = [
  {
    id: 'round-soft',
    name: 'Soft Round',
    size: 28,
    hardness: 20,
    opacity: 100,
    flow: 85,
    spacing: 12,
    smoothing: 25,
    pressureSize: true,
    pressureOpacity: false,
    tiltAngle: false,
    shape: 'round',
    angle: 0,
    roundness: 100,
    wetness: 0,
    blendMode: 'normal',
    shapeDynamics: { sizeJitter: 0, minDiameter: 20, angleJitter: 0, roundnessJitter: 0 },
    scattering: { scatter: 0, bothAxes: true, count: 1, countJitter: 0 },
    texture: { enabled: false, pattern: 'grain', scale: 100, depth: 40, invert: false },
    dualBrush: { enabled: false, shape: 'scatter', size: 16, spacing: 35, scatter: 40, count: 2, mode: 'multiply' },
  },
  {
    id: 'round-hard',
    name: 'Hard Round',
    size: 16,
    hardness: 95,
    opacity: 100,
    flow: 100,
    spacing: 10,
    smoothing: 15,
    pressureSize: true,
    pressureOpacity: false,
    tiltAngle: false,
    shape: 'round',
    angle: 0,
    roundness: 100,
    wetness: 0,
    blendMode: 'normal',
    shapeDynamics: { sizeJitter: 0, minDiameter: 25, angleJitter: 0, roundnessJitter: 0 },
    scattering: { scatter: 0, bothAxes: true, count: 1, countJitter: 0 },
    texture: { enabled: false, pattern: 'canvas', scale: 100, depth: 40, invert: false },
    dualBrush: { enabled: false, shape: 'round', size: 12, spacing: 25, scatter: 20, count: 1, mode: 'multiply' },
  },
  {
    id: 'airbrush-soft',
    name: 'Airbrush Soft',
    size: 64,
    hardness: 0,
    opacity: 45,
    flow: 35,
    spacing: 8,
    smoothing: 35,
    pressureSize: false,
    pressureOpacity: true,
    tiltAngle: false,
    shape: 'airbrush',
    angle: 0,
    roundness: 100,
    wetness: 0,
    blendMode: 'normal',
    shapeDynamics: { sizeJitter: 0, minDiameter: 30, angleJitter: 0, roundnessJitter: 0 },
    scattering: { scatter: 0, bothAxes: true, count: 1, countJitter: 0 },
    texture: { enabled: false, pattern: 'noise', scale: 100, depth: 30, invert: false },
    dualBrush: { enabled: false, shape: 'scatter', size: 18, spacing: 40, scatter: 45, count: 2, mode: 'multiply' },
  },
  {
    id: 'calligraphy-chisel',
    name: 'Calligraphy Chisel',
    size: 24,
    hardness: 90,
    opacity: 100,
    flow: 100,
    spacing: 6,
    smoothing: 45,
    pressureSize: true,
    pressureOpacity: false,
    tiltAngle: true,
    shape: 'calligraphy',
    angle: 35,
    roundness: 30,
    wetness: 0,
    blendMode: 'normal',
    shapeDynamics: { sizeJitter: 0, minDiameter: 25, angleJitter: 0, roundnessJitter: 0 },
    scattering: { scatter: 0, bothAxes: true, count: 1, countJitter: 0 },
    texture: { enabled: false, pattern: 'paper', scale: 100, depth: 35, invert: false },
    dualBrush: { enabled: false, shape: 'round', size: 12, spacing: 25, scatter: 20, count: 1, mode: 'multiply' },
  },
  {
    id: 'wet-acrylic',
    name: 'Wet Acrylic',
    size: 36,
    hardness: 55,
    opacity: 85,
    flow: 75,
    spacing: 15,
    smoothing: 20,
    pressureSize: true,
    pressureOpacity: true,
    tiltAngle: false,
    shape: 'wet',
    angle: 0,
    roundness: 100,
    wetness: 65,
    blendMode: 'normal',
    shapeDynamics: { sizeJitter: 8, minDiameter: 40, angleJitter: 12, roundnessJitter: 10 },
    scattering: { scatter: 0, bothAxes: true, count: 1, countJitter: 0 },
    texture: { enabled: true, pattern: 'canvas', scale: 120, depth: 28, invert: false },
    dualBrush: { enabled: false, shape: 'texture', size: 18, spacing: 35, scatter: 25, count: 2, mode: 'multiply' },
  },
  {
    id: 'charcoal-texture',
    name: 'Textured Charcoal',
    size: 32,
    hardness: 65,
    opacity: 90,
    flow: 80,
    spacing: 18,
    smoothing: 15,
    pressureSize: true,
    pressureOpacity: true,
    tiltAngle: false,
    shape: 'texture',
    angle: 15,
    roundness: 85,
    wetness: 0,
    blendMode: 'normal',
    shapeDynamics: { sizeJitter: 14, minDiameter: 35, angleJitter: 25, roundnessJitter: 15 },
    scattering: { scatter: 18, bothAxes: true, count: 1, countJitter: 0 },
    texture: { enabled: true, pattern: 'charcoal', scale: 100, depth: 75, invert: false },
    dualBrush: { enabled: false, shape: 'scatter', size: 14, spacing: 35, scatter: 30, count: 2, mode: 'multiply' },
  },
  {
    id: 'spatter-scatter',
    name: 'Particle Scatter',
    size: 42,
    hardness: 80,
    opacity: 80,
    flow: 90,
    spacing: 45,
    smoothing: 10,
    pressureSize: false,
    pressureOpacity: false,
    tiltAngle: false,
    shape: 'scatter',
    angle: 0,
    roundness: 100,
    wetness: 0,
    blendMode: 'normal',
    shapeDynamics: { sizeJitter: 45, minDiameter: 20, angleJitter: 50, roundnessJitter: 25 },
    scattering: { scatter: 125, bothAxes: true, count: 3, countJitter: 35 },
    texture: { enabled: false, pattern: 'noise', scale: 100, depth: 40, invert: false },
    dualBrush: { enabled: false, shape: 'scatter', size: 16, spacing: 40, scatter: 35, count: 2, mode: 'multiply' },
  },
];

export function smoothPointerPoint(
  prevSmoothed: { x: number; y: number },
  target: { x: number; y: number },
  smoothingPct: number
): { x: number; y: number } {
  const pct = Math.max(0, Math.min(100, smoothingPct || 0));
  if (pct <= 1) return { x: target.x, y: target.y };
  // High smoothing % increases string damping (follows cursor progressively without sharp jitter)
  const alpha = Math.max(0.08, 1 - (pct / 100) * 0.88);
  return {
    x: prevSmoothed.x + (target.x - prevSmoothed.x) * alpha,
    y: prevSmoothed.y + (target.y - prevSmoothed.y) * alpha,
  };
}

function seededUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function evalTextureGrain(
  x: number,
  y: number,
  pattern: NonNullable<BrushSettings['texture']>['pattern'],
  scalePct: number
): number {
  const s = Math.max(0.15, 100 / Math.max(10, scalePct));
  const sx = x * s;
  const sy = y * s;
  switch (pattern) {
    case 'canvas': {
      const weaveX = 0.5 + 0.5 * Math.sin(sx * 1.15);
      const weaveY = 0.5 + 0.5 * Math.sin(sy * 1.15);
      return 0.25 + 0.75 * (weaveX * 0.55 + weaveY * 0.45);
    }
    case 'grain':
      return 0.35 + 0.65 * seededUnit(Math.floor(sx) * 73 + Math.floor(sy) * 151);
    case 'noise':
      return 0.15 + 0.85 * seededUnit(Math.floor(sx * 1.7) * 313 + Math.floor(sy * 1.7) * 521);
    case 'paper': {
      const n1 = Math.sin(sx * 0.42 + sy * 0.28) * Math.cos(sx * 0.19 - sy * 0.51);
      const n2 = seededUnit(Math.floor(sx * 0.8) * 37 + Math.floor(sy * 0.8) * 97);
      return Math.max(0.1, Math.min(1, 0.52 + 0.28 * n1 + 0.2 * (n2 - 0.5)));
    }
    case 'waves':
      return 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(sx * 0.35 + Math.sin(sy * 0.25) * 2.1));
    case 'charcoal':
    default: {
      const grain = 0.55 + 0.45 * Math.sin(sx * 0.9 + sy * 0.7) * Math.cos(sx * 0.5 - sy * 1.1);
      return Math.max(0.12, Math.min(1, grain));
    }
  }
}

const FALLOFF_LUT_SIZE = 4096;
const FALLOFF_LUT_MAX = FALLOFF_LUT_SIZE - 1;
const _falloffLutCache = new Map<string, Float32Array>();

function getRadialFalloffLut(hardness01: number, isAirbrush: boolean): Float32Array {
  const key = isAirbrush ? 'air' : `rnd_${Math.round(hardness01 * 200)}`;
  let lut = _falloffLutCache.get(key);
  if (lut) return lut;
  lut = new Float32Array(FALLOFF_LUT_SIZE);
  const invFade = 1 / Math.max(0.01, 1 - hardness01);
  for (let i = 0; i < FALLOFF_LUT_SIZE; i++) {
    const normDist = Math.sqrt(i / FALLOFF_LUT_MAX);
    if (normDist >= 1) {
      lut[i] = 0;
    } else if (isAirbrush) {
      lut[i] = Math.pow(1 - normDist, 2.2) * 0.65;
    } else if (normDist <= hardness01) {
      lut[i] = 1;
    } else {
      const f = 1 - (normDist - hardness01) * invFade;
      lut[i] = f > 0 ? f : 0;
    }
  }
  if (_falloffLutCache.size > 256) _falloffLutCache.clear();
  _falloffLutCache.set(key, lut);
  return lut;
}

function evalShapeMask(
  dx: number,
  dy: number,
  radius: number,
  hardness: number,
  shape: BrushShape,
  cosA: number,
  sinA: number,
  roundnessRatio: number,
  isHardPencil: boolean
): number {
  const useSquare = shape === 'square';
  const rx = dx * cosA - dy * sinA;
  const ry = (dx * sinA + dy * cosA) / roundnessRatio;
  const normDist = useSquare
    ? Math.max(Math.abs(rx), Math.abs(ry)) / radius
    : Math.hypot(rx, ry) / radius;
  if (normDist > 1) return 0;
  if (isHardPencil) return 1;
  if (shape === 'airbrush') return Math.pow(1 - normDist, 2.2) * 0.65;
  if (normDist <= hardness) return 1;
  return Math.max(0, 1 - (normDist - hardness) / Math.max(0.01, 1 - hardness));
}

function blendRgbChannel(dst: number, src: number, mode: BlendMode): number {
  switch (mode) {
    case 'multiply':
      return (dst * src) / 255;
    case 'screen':
      return 255 - ((255 - dst) * (255 - src)) / 255;
    case 'overlay':
      return dst < 128 ? (2 * dst * src) / 255 : 255 - (2 * (255 - dst) * (255 - src)) / 255;
    case 'darken':
      return Math.min(dst, src);
    case 'lighten':
      return Math.max(dst, src);
    case 'color-dodge':
      return src >= 255 ? 255 : Math.min(255, (dst * 255) / Math.max(1, 255 - src));
    case 'color-burn':
      return src <= 0 ? 0 : Math.max(0, 255 - ((255 - dst) * 255) / Math.max(1, src));
    case 'hard-light':
      return src < 128 ? (2 * dst * src) / 255 : 255 - (2 * (255 - dst) * (255 - src)) / 255;
    case 'soft-light': {
      const a = dst / 255;
      const b = src / 255;
      const res = b < 0.5 ? a - (1 - 2 * b) * a * (1 - a) : a + (2 * b - 1) * ((a <= 0.25 ? ((16 * a - 12) * a + 4) * a : Math.sqrt(a)) - a);
      return res * 255;
    }
    case 'difference':
      return Math.abs(dst - src);
    case 'exclusion':
      return dst + src - (2 * dst * src) / 255;
    default:
      return src;
  }
}

export function stampBrushDab(
  buf: PixelBuffer,
  cx: number,
  cy: number,
  brush: BrushSettings,
  hexColor: string,
  options: {
    eraser?: boolean;
    eraserMode?: 'brush' | 'pencil' | 'block';
    eraseToHistory?: boolean;
    historySource?: PixelBuffer | null;
    strokeBase?: PixelBuffer | null;
    lockedPixels?: boolean;
    backgroundHex?: string;
    pencil?: boolean;
    colorReplace?: boolean;
    mixer?: boolean;
    pressure?: number;
    tiltX?: number;
    selection?: SelectionMask | null;
    selectionOffsetX?: number;
    selectionOffsetY?: number;
    maskOnly?: boolean;
    patternStamp?: boolean;
    strokeAngle?: number;
    seed?: number;
  } = {}
): void {
  const { width, height, data } = buf;
  const pressure = Math.max(0.1, Math.min(1, options.pressure ?? 1));
  const eraserMode = options.eraser ? (options.eraserMode ?? 'brush') : undefined;
  const isBlockEraser = eraserMode === 'block';
  const isHardPencil = Boolean(options.pencil || eraserMode === 'pencil' || isBlockEraser);

  const sd = brush.shapeDynamics;
  const sc = brush.scattering;
  const tx = brush.texture;
  const dual = brush.dualBrush;

  const baseSeed = options.seed ?? Math.floor(cx * 31 + cy * 97 + Math.random() * 10000);
  const rand = (offset: number) => seededUnit(baseSeed + offset * 17.13);

  const pressOp = brush.pressureOpacity && !isBlockEraser ? pressure : 1;
  const opacityNorm = isBlockEraser ? 1 : Math.max(0.01, Math.min(1, (brush.opacity / 100) * pressOp));
  const flowNorm = isHardPencil ? 1 : Math.max(0.01, Math.min(1, (brush.flow / 100) * pressOp));
  const flow = flowNorm * opacityNorm;
  const hardness = isHardPencil ? 1 : brush.hardness / 100;

  const isEraser = Boolean(options.eraser);
  const rgb = hexToRgb(hexColor);
  const bgRgb = options.backgroundHex ? hexToRgb(options.backgroundHex) : { r: 255, g: 255, b: 255 };
  const targetHsl = isEraser || !options.colorReplace ? { h: 0, s: 0, l: 0 } : rgbToHsl(rgb);

  // Scatter / Count dynamics
  const rawCount = sc && !isBlockEraser ? Math.max(1, Math.round(sc.count || 1)) : 1;
  const countJitterFactor = sc && !isBlockEraser && sc.countJitter > 0
    ? 1 - (sc.countJitter / 100) * rand(1)
    : 1;
  const dabCount = Math.max(1, Math.min(12, Math.round(rawCount * countJitterFactor)));
  const scatterPct = sc ? sc.scatter : brush.shape === 'scatter' && !options.eraser ? 70 : 0;

  const sel = options.selection;
  const selOffX = Math.round(options.selectionOffsetX ?? 0);
  const selOffY = Math.round(options.selectionOffsetY ?? 0);
  const strokeBase = options.strokeBase && options.strokeBase.width === width && options.strokeBase.height === height
    ? options.strokeBase.data
    : null;
  const historySource = options.eraseToHistory && options.historySource ? options.historySource : null;

  for (let sub = 0; sub < dabCount; sub++) {
    const rSize = rand(sub * 11 + 2);
    const rAngle = rand(sub * 11 + 3);
    const rRound = rand(sub * 11 + 4);
    const rScatA = rand(sub * 11 + 5);
    const rScatB = rand(sub * 11 + 6);

    let effSize = brush.pressureSize && !isBlockEraser ? Math.max(1, brush.size * pressure) : brush.size;
    if (sd && !isBlockEraser && sd.sizeJitter > 0) {
      const minRatio = Math.max(0.05, Math.min(1, (sd.minDiameter ?? 0) / 100));
      const jitterSpan = (sd.sizeJitter / 100) * (1 - minRatio);
      effSize = Math.max(1, effSize * (1 - jitterSpan * rSize));
    }
    const radius = Math.max(0.5, effSize / 2);

    let effAngle = isBlockEraser ? 0 : brush.angle + (brush.tiltAngle ? (options.tiltX ?? 0) * 0.5 : 0);
    if (sd && !isBlockEraser && sd.angleJitter > 0) {
      effAngle += (rAngle - 0.5) * 360 * (sd.angleJitter / 100);
    }
    const angleRad = (effAngle * Math.PI) / 180;
    const cosA = Math.cos(-angleRad);
    const sinA = Math.sin(-angleRad);

    let roundnessVal = isBlockEraser ? 100 : brush.roundness;
    if (sd && !isBlockEraser && sd.roundnessJitter > 0) {
      roundnessVal = Math.max(10, roundnessVal * (1 - (sd.roundnessJitter / 100) * 0.85 * rRound));
    }
    const roundnessRatio = Math.max(0.1, roundnessVal / 100);
    const primaryShape: BrushShape = isBlockEraser ? 'square' : brush.shape;

    let scatterOffsetX = 0;
    let scatterOffsetY = 0;
    if (!options.eraser && scatterPct > 0) {
      const maxShift = radius * (scatterPct / 100);
      if (sc && !sc.bothAxes) {
        const perpAngle = (options.strokeAngle ?? 0) + Math.PI / 2;
        const mag = (rScatA - 0.5) * 2 * maxShift;
        scatterOffsetX = Math.cos(perpAngle) * mag;
        scatterOffsetY = Math.sin(perpAngle) * mag;
      } else {
        scatterOffsetX = (rScatA - 0.5) * 2 * maxShift;
        scatterOffsetY = (rScatB - 0.5) * 2 * maxShift;
      }
    }
    const effCx = cx + scatterOffsetX;
    const effCy = cy + scatterOffsetY;

    const minX = Math.max(0, Math.floor(effCx - radius - 1));
    const maxX = Math.min(width - 1, Math.ceil(effCx + radius + 1));
    const minY = Math.max(0, Math.floor(effCy - radius - 1));
    const maxY = Math.min(height - 1, Math.ceil(effCy + radius + 1));
    if (minX > maxX || minY > maxY) continue;

    // Sample average under center for wet / mixer brushes
    let mixR = rgb.r, mixG = rgb.g, mixB = rgb.b;
    if (!options.eraser && (brush.shape === 'wet' || options.mixer) && effCx >= 0 && effCx < width && effCy >= 0 && effCy < height) {
      const cIdx = (Math.round(effCy) * width + Math.round(effCx)) * 4;
      if (data[cIdx + 3] > 20) {
        const wetFactor = Math.max(0.2, (brush.wetness || 50) / 100);
        mixR = rgb.r * (1 - wetFactor) + data[cIdx] * wetFactor;
        mixG = rgb.g * (1 - wetFactor) + data[cIdx + 1] * wetFactor;
        mixB = rgb.b * (1 - wetFactor) + data[cIdx + 2] * wetFactor;
      }
    }

    const dualActive = Boolean(dual?.enabled && !isEraser && !isBlockEraser);
    const dualRadius = dualActive ? Math.max(0.5, (dual!.size / Math.max(1, brush.size)) * radius) : 0;
    const isCircularSymmetric =
      primaryShape !== 'square' &&
      (primaryShape === 'airbrush' || (Math.abs(sinA) < 1e-4 && Math.abs(roundnessRatio - 1) < 1e-4));
    const rSq = radius * radius;
    const invRSq = 1 / Math.max(1e-6, rSq);
    const lutScale = FALLOFF_LUT_MAX * invRSq;
    const falloffLut = isCircularSymmetric ? getRadialFalloffLut(hardness, primaryShape === 'airbrush' && !isHardPencil) : null;
    const textureEnabled = !isEraser && (Boolean(tx?.enabled) || brush.shape === 'texture');

    // Ultra-fast monomorphic inner loops for standard round/airbrush normal paint & standard eraser
    if (
      falloffLut &&
      !sel &&
      !textureEnabled &&
      !dualActive &&
      !options.maskOnly &&
      !options.colorReplace &&
      !options.patternStamp &&
      !options.lockedPixels &&
      !options.eraseToHistory &&
      (isEraser || brush.blendMode === 'normal')
    ) {
      const rInt = mixR;
      const gInt = mixG;
      const bInt = mixB;
      if (isEraser) {
        if (strokeBase) {
          for (let y = minY; y <= maxY; y++) {
            const dy = y - effCy;
            const dySq = dy * dy;
            if (dySq > rSq) continue;
            const dxMax = Math.sqrt(rSq - dySq);
            const rx0 = Math.max(minX, Math.ceil(effCx - dxMax));
            const rx1 = Math.min(maxX, Math.floor(effCx + dxMax));
            const rowOff = y * width;
            for (let x = rx0; x <= rx1; x++) {
              const dx = x - effCx;
              const dSq = dx * dx + dySq;
              const lutIdx = (dSq * lutScale) | 0;
              const falloff = isHardPencil ? 1 : lutIdx <= FALLOFF_LUT_MAX ? falloffLut[lutIdx] : 0;
              if (falloff <= 0.001) continue;
              const idx = (rowOff + x) * 4;
              const curA = data[idx + 3];
              if (curA === 0) continue;
              const baseA = strokeBase[idx + 3];
              if (baseA === 0) continue;
              const capA = baseA * (1 - Math.min(1, falloff * opacityNorm));
              const stepAmt = Math.min(1, falloff * flowNorm);
              const desired = curA + (capA - curA) * stepAmt;
              const v = desired < curA ? desired : curA;
              data[idx + 3] = v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
            }
          }
        } else {
          for (let y = minY; y <= maxY; y++) {
            const dy = y - effCy;
            const dySq = dy * dy;
            if (dySq > rSq) continue;
            const dxMax = Math.sqrt(rSq - dySq);
            const rx0 = Math.max(minX, Math.ceil(effCx - dxMax));
            const rx1 = Math.min(maxX, Math.floor(effCx + dxMax));
            const rowOff = y * width;
            for (let x = rx0; x <= rx1; x++) {
              const dx = x - effCx;
              const dSq = dx * dx + dySq;
              const lutIdx = (dSq * lutScale) | 0;
              const falloff = isHardPencil ? 1 : lutIdx <= FALLOFF_LUT_MAX ? falloffLut[lutIdx] : 0;
              const alpha = falloff * flow;
              if (alpha <= 0.001) continue;
              const idx = (rowOff + x) * 4;
              const curA = data[idx + 3];
              if (curA === 0) continue;
              const v = curA * (1 - (alpha > 1 ? 1 : alpha));
              data[idx + 3] = v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
            }
          }
        }
      } else {
        for (let y = minY; y <= maxY; y++) {
          const dy = y - effCy;
          const dySq = dy * dy;
          if (dySq > rSq) continue;
          const dxMax = Math.sqrt(rSq - dySq);
          const rx0 = Math.max(minX, Math.ceil(effCx - dxMax));
          const rx1 = Math.min(maxX, Math.floor(effCx + dxMax));
          const rowOff = y * width;
          for (let x = rx0; x <= rx1; x++) {
            const dx = x - effCx;
            const dSq = dx * dx + dySq;
            const lutIdx = (dSq * lutScale) | 0;
            const falloff = isHardPencil ? 1 : lutIdx <= FALLOFF_LUT_MAX ? falloffLut[lutIdx] : 0;
            let alpha = falloff * flow;
            if (alpha <= 0.001) continue;
            if (alpha > 1) alpha = 1;
            const idx = (rowOff + x) * 4;
            const dstA255 = data[idx + 3];
            if (dstA255 === 0 || alpha >= 0.999) {
              data[idx] = rInt <= 0 ? 0 : rInt >= 255 ? 255 : (rInt + 0.5) | 0;
              data[idx + 1] = gInt <= 0 ? 0 : gInt >= 255 ? 255 : (gInt + 0.5) | 0;
              data[idx + 2] = bInt <= 0 ? 0 : bInt >= 255 ? 255 : (bInt + 0.5) | 0;
              data[idx + 3] = alpha >= 0.999 ? 255 : ((alpha * 255 + 0.5) | 0);
            } else {
              const invA = 1 - alpha;
              const dstA = dstA255 * (1 / 255);
              const outA = alpha + dstA * invA;
              const invOutA = 1 / outA;
              const dstW = dstA * invA;
              const nr = (rInt * alpha + data[idx] * dstW) * invOutA;
              const ng = (gInt * alpha + data[idx + 1] * dstW) * invOutA;
              const nb = (bInt * alpha + data[idx + 2] * dstW) * invOutA;
              data[idx] = nr <= 0 ? 0 : nr >= 255 ? 255 : (nr + 0.5) | 0;
              data[idx + 1] = ng <= 0 ? 0 : ng >= 255 ? 255 : (ng + 0.5) | 0;
              data[idx + 2] = nb <= 0 ? 0 : nb >= 255 ? 255 : (nb + 0.5) | 0;
              const na = outA * 255;
              data[idx + 3] = na >= 255 ? 255 : (na + 0.5) | 0;
            }
          }
        }
      }
      continue;
    }

    const tPattern = tx?.pattern ?? 'charcoal';
    const tScale = tx?.scale ?? 100;
    const tDepth = Math.max(0, Math.min(1, (tx?.depth ?? 65) / 100));
    const tInvert = Boolean(tx?.invert);

    for (let y = minY; y <= maxY; y++) {
      const dy = y - effCy;
      const dySq = dy * dy;
      if (falloffLut && dySq > rSq) continue;
      let rowMinX = minX;
      let rowMaxX = maxX;
      if (falloffLut) {
        const dxMax = Math.sqrt(rSq - dySq);
        rowMinX = Math.max(minX, Math.ceil(effCx - dxMax));
        rowMaxX = Math.min(maxX, Math.floor(effCx + dxMax));
      }
      const rowSelOff = y * width;
      for (let x = rowMinX; x <= rowMaxX; x++) {
        const dx = x - effCx;
        let falloff: number;
        if (falloffLut) {
          const dSq = dx * dx + dySq;
          if (dSq > rSq) continue;
          if (isHardPencil) {
            falloff = 1;
          } else {
            const lutIdx = (dSq * lutScale) | 0;
            falloff = lutIdx <= FALLOFF_LUT_MAX ? falloffLut[lutIdx] : 0;
            if (falloff <= 0) continue;
          }
        } else {
          falloff = evalShapeMask(
            dx,
            dy,
            radius,
            hardness,
            primaryShape,
            cosA,
            sinA,
            roundnessRatio,
            isHardPencil
          );
          if (falloff <= 0) continue;
        }

        const selIdx = rowSelOff + x;
        let selWeight = 1;
        if (sel) {
          const docX = x + selOffX;
          const docY = y + selOffY;
          if (docX < 0 || docX >= sel.width || docY < 0 || docY >= sel.height) {
            selWeight = 0;
          } else {
            selWeight = sel.data[docY * sel.width + docX] / 255;
          }
          if (selWeight <= 0) continue;
        }

        // Apply Texture Dynamics
        if (textureEnabled) {
          let grain = evalTextureGrain(x, y, tPattern, tScale);
          if (tInvert) grain = 1 - grain;
          falloff *= 1 - tDepth * (1 - grain);
        }

        // Apply Dual Brush secondary tip mask
        if (dualActive && dualRadius > 0) {
          const dCount = Math.max(1, Math.min(6, dual!.count || 1));
          let dualVal = 0;
          for (let di = 0; di < dCount; di++) {
            const ox = (rand(101 + di * 3 + sub) - 0.5) * radius * (1 + (dual!.scatter || 0) / 100);
            const oy = (rand(202 + di * 3 + sub) - 0.5) * radius * (1 + (dual!.scatter || 0) / 100);
            const subMask = evalShapeMask(
              dx - ox,
              dy - oy,
              dualRadius,
              0.7,
              dual!.shape,
              1,
              0,
              1,
              false
            );
            if (subMask > dualVal) dualVal = subMask;
          }
          if (dual!.mode === 'darken') {
            falloff = Math.min(falloff, dualVal);
          } else if (dual!.mode === 'overlay') {
            falloff = falloff < 0.5 ? 2 * falloff * dualVal : 1 - 2 * (1 - falloff) * (1 - dualVal);
          } else {
            falloff *= dualVal;
          }
        }

        const alpha = Math.min(1, falloff * flow * selWeight);
        if (alpha <= 0.001) continue;

        const idx = selIdx * 4;

        if (options.maskOnly) {
          let targetVal = Math.round(0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b);
          if (options.eraser) {
            if (options.eraseToHistory) {
              if (historySource && x < historySource.width && y < historySource.height) {
                targetVal = historySource.data[(y * historySource.width + x) * 4];
              } else {
                targetVal = 255;
              }
            } else {
              targetVal = 0;
            }
          }

          const cur = data[idx];
          let next: number;
          if (strokeBase) {
            const baseVal = strokeBase[idx];
            const maxAmt = Math.min(1, falloff * opacityNorm * selWeight);
            const capVal = baseVal + (targetVal - baseVal) * maxAmt;
            const stepAmt = Math.min(1, falloff * flowNorm * selWeight);
            const desired = cur + (capVal - cur) * stepAmt;
            if (capVal < baseVal) next = clampByte(Math.min(cur, desired));
            else if (capVal > baseVal) next = clampByte(Math.max(cur, desired));
            else next = cur;
          } else {
            const effAlpha = Math.min(1, alpha * opacityNorm);
            next = clampByte(cur * (1 - effAlpha) + targetVal * effAlpha);
          }
          data[idx] = next;
          data[idx + 1] = next;
          data[idx + 2] = next;
          data[idx + 3] = 255;
          continue;
        }

        if (options.eraser) {
          if (options.eraseToHistory) {
            const inHist = Boolean(historySource && x >= 0 && x < historySource.width && y >= 0 && y < historySource.height);
            const hIdx = inHist ? (y * historySource!.width + x) * 4 : -1;
            const hr = inHist ? historySource!.data[hIdx] : 0;
            const hg = inHist ? historySource!.data[hIdx + 1] : 0;
            const hb = inHist ? historySource!.data[hIdx + 2] : 0;
            const ha = inHist ? historySource!.data[hIdx + 3] : 0;

            if (strokeBase) {
              const maxAmt = Math.min(1, falloff * opacityNorm * selWeight);
              const stepAmt = Math.min(1, falloff * flowNorm * selWeight);
              for (let c = 0; c < 4; c++) {
                const targetC = c === 0 ? hr : c === 1 ? hg : c === 2 ? hb : ha;
                const baseC = strokeBase[idx + c];
                const capC = baseC + (targetC - baseC) * maxAmt;
                const curC = data[idx + c];
                const desired = curC + (capC - curC) * stepAmt;
                if (capC < baseC) data[idx + c] = clampByte(Math.min(curC, desired));
                else if (capC > baseC) data[idx + c] = clampByte(Math.max(curC, desired));
              }
            } else {
              data[idx] = clampByte(data[idx] * (1 - alpha) + hr * alpha);
              data[idx + 1] = clampByte(data[idx + 1] * (1 - alpha) + hg * alpha);
              data[idx + 2] = clampByte(data[idx + 2] * (1 - alpha) + hb * alpha);
              data[idx + 3] = clampByte(data[idx + 3] * (1 - alpha) + ha * alpha);
            }
            continue;
          }

          if (options.lockedPixels) {
            if (data[idx + 3] === 0) continue;
            if (strokeBase) {
              const maxAmt = Math.min(1, falloff * opacityNorm * selWeight);
              const stepAmt = Math.min(1, falloff * flowNorm * selWeight);
              const targets = [bgRgb.r, bgRgb.g, bgRgb.b];
              for (let c = 0; c < 3; c++) {
                const baseC = strokeBase[idx + c];
                const capC = baseC + (targets[c] - baseC) * maxAmt;
                const curC = data[idx + c];
                const desired = curC + (capC - curC) * stepAmt;
                if (capC < baseC) data[idx + c] = clampByte(Math.min(curC, desired));
                else if (capC > baseC) data[idx + c] = clampByte(Math.max(curC, desired));
              }
            } else {
              data[idx] = clampByte(data[idx] * (1 - alpha) + bgRgb.r * alpha);
              data[idx + 1] = clampByte(data[idx + 1] * (1 - alpha) + bgRgb.g * alpha);
              data[idx + 2] = clampByte(data[idx + 2] * (1 - alpha) + bgRgb.b * alpha);
            }
            continue;
          }

          if (data[idx + 3] === 0) continue;
          if (strokeBase) {
            const baseA = strokeBase[idx + 3];
            if (baseA === 0) continue;
            const maxAmt = Math.min(1, falloff * opacityNorm * selWeight);
            const capA = baseA * (1 - maxAmt);
            const stepAmt = Math.min(1, falloff * flowNorm * selWeight);
            const curA = data[idx + 3];
            const desired = curA + (capA - curA) * stepAmt;
            data[idx + 3] = clampByte(Math.min(curA, desired));
          } else {
            data[idx + 3] = clampByte(data[idx + 3] * (1 - alpha));
          }
          continue;
        }

        if (options.colorReplace) {
          if (data[idx + 3] === 0) continue;
          const curHsl = rgbToHsl({ r: data[idx], g: data[idx + 1], b: data[idx + 2] });
          const replaced = hslToRgb({ h: targetHsl.h, s: targetHsl.s, l: curHsl.l });
          data[idx] = clampByte(data[idx] * (1 - alpha) + replaced.r * alpha);
          data[idx + 1] = clampByte(data[idx + 1] * (1 - alpha) + replaced.g * alpha);
          data[idx + 2] = clampByte(data[idx + 2] * (1 - alpha) + replaced.b * alpha);
          continue;
        }

        let srcR = mixR;
        let srcG = mixG;
        let srcB = mixB;
        if (options.patternStamp) {
          const checker = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2) === 0;
          const stripe = ((x + y) % 12) < 4;
          srcR = checker ? mixR : clampByte(mixR * 0.45 + 140);
          srcG = stripe ? mixG : clampByte(mixG * 0.45 + 140);
          srcB = checker ? mixB : clampByte(mixB * 0.55 + 120);
        }
        const dstA = data[idx + 3] / 255;
        if (options.lockedPixels && data[idx + 3] === 0) continue;

        let blendR = srcR;
        let blendG = srcG;
        let blendB = srcB;
        if (dstA > 0.05 && brush.blendMode !== 'normal') {
          blendR = blendRgbChannel(data[idx], srcR, brush.blendMode);
          blendG = blendRgbChannel(data[idx + 1], srcG, brush.blendMode);
          blendB = blendRgbChannel(data[idx + 2], srcB, brush.blendMode);
        }

        if (options.lockedPixels) {
          data[idx] = clampByte(blendR * alpha + data[idx] * (1 - alpha));
          data[idx + 1] = clampByte(blendG * alpha + data[idx + 1] * (1 - alpha));
          data[idx + 2] = clampByte(blendB * alpha + data[idx + 2] * (1 - alpha));
          continue;
        }

        const outA = alpha + dstA * (1 - alpha);
        if (outA > 0) {
          data[idx] = clampByte((blendR * alpha + data[idx] * dstA * (1 - alpha)) / outA);
          data[idx + 1] = clampByte((blendG * alpha + data[idx + 1] * dstA * (1 - alpha)) / outA);
          data[idx + 2] = clampByte((blendB * alpha + data[idx + 2] * dstA * (1 - alpha)) / outA);
          data[idx + 3] = clampByte(outA * 255);
        }
      }
    }
  }
}

export function strokeBrushLine(
  buf: PixelBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  brush: BrushSettings,
  hexColor: string,
  options: Parameters<typeof stampBrushDab>[5] = {}
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const strokeAngle = Math.atan2(y1 - y0, x1 - x0);
  const baseStep = Math.max(1, (brush.size * Math.max(1, brush.spacing)) / 100);
  const minLargeStep =
    brush.size >= 500
      ? brush.size * 0.2
      : brush.size >= 200
        ? brush.size * 0.15
        : brush.size > 80
          ? brush.size * 0.1
          : brush.size > 30
            ? Math.max(2, brush.size * 0.08)
            : 0;
  const stepPx = Math.max(baseStep, minLargeStep);
  const maxSteps =
    brush.size >= 800
      ? 2
      : brush.size >= 400
        ? 3
        : brush.size >= 200
          ? 4
          : brush.size > 80
            ? 8
            : options.eraser
              ? 18
              : 40;
  const steps = Math.max(1, Math.min(maxSteps, Math.ceil(dist / stepPx)));
  const dabOpts: NonNullable<Parameters<typeof stampBrushDab>[5]> = { ...options, strokeAngle };
  const baseSeed = options.seed;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    dabOpts.seed = baseSeed !== undefined ? baseSeed + i : undefined;
    stampBrushDab(buf, x, y, brush, hexColor, dabOpts);
  }
}

export interface FloodFillOptions {
  contiguous?: boolean;
  antiAlias?: boolean;
  opacity?: number; // 1..100
  maskOnly?: boolean;
  lockedPixels?: boolean;
  sampleBuffer?: PixelBuffer | null;
  sampleOffsetX?: number;
  sampleOffsetY?: number;
}

export interface GradientOptions {
  opacity?: number; // 1..100
  reverse?: boolean;
  maskOnly?: boolean;
  lockedPixels?: boolean;
}

// Paint Bucket / Magic Eraser flood fill (supports contiguous/discontiguous, anti-alias, opacity, Sample All Layers, locked pixels, and masks)
export function floodFillBuffer(
  buf: PixelBuffer,
  startX: number,
  startY: number,
  hexColor: string,
  tolerance = 32,
  eraseMode = false,
  selection?: SelectionMask | null,
  selectionOffsetX = 0,
  selectionOffsetY = 0,
  options?: FloodFillOptions
): void {
  const { width, height, data } = buf;
  const sx = Math.max(0, Math.min(width - 1, Math.round(startX)));
  const sy = Math.max(0, Math.min(height - 1, Math.round(startY)));
  const rgb = hexToRgb(hexColor);

  const sampleBuf = options?.sampleBuffer ?? buf;
  const sampOffX = options?.sampleBuffer ? Math.round(options.sampleOffsetX ?? 0) : 0;
  const sampOffY = options?.sampleBuffer ? Math.round(options.sampleOffsetY ?? 0) : 0;
  const sampleData = sampleBuf.data;
  const sampleW = sampleBuf.width;
  const sampleH = sampleBuf.height;

  const ssx = Math.max(0, Math.min(sampleW - 1, sx + sampOffX));
  const ssy = Math.max(0, Math.min(sampleH - 1, sy + sampOffY));
  const sIdx = (ssy * sampleW + ssx) * 4;
  const tr = sampleData[sIdx], tg = sampleData[sIdx + 1], tb = sampleData[sIdx + 2], ta = sampleData[sIdx + 3];

  const tolSq = Math.max(1, tolerance * tolerance * 3);
  const contiguous = options?.contiguous ?? true;
  const antiAlias = options?.antiAlias ?? true;
  const innerTolSq = antiAlias ? tolSq * 0.5625 : tolSq;
  const maxTol = Math.sqrt(tolSq);
  const innerTol = Math.sqrt(innerTolSq);
  const opacityFactor = Math.max(0.01, Math.min(1, (options?.opacity ?? 100) / 100));
  const maskOnly = Boolean(options?.maskOnly);
  const lockedPixels = Boolean(options?.lockedPixels);
  const fillLum = clampByte(0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b);

  const selOffX = Math.round(selectionOffsetX);
  const selOffY = Math.round(selectionOffsetY);

  const applyAtPixel = (x: number, y: number, curr: number): boolean => {
    let selW = 1;
    if (selection) {
      const dx = x + selOffX;
      const dy = y + selOffY;
      if (dx < 0 || dx >= selection.width || dy < 0 || dy >= selection.height) return false;
      selW = selection.data[dy * selection.width + dx] / 255;
      if (selW <= 0.02) return false;
    }

    const smX = x + sampOffX;
    const smY = y + sampOffY;
    if (smX < 0 || smX >= sampleW || smY < 0 || smY >= sampleH) return false;
    const spIdx = (smY * sampleW + smX) * 4;
    const dr = sampleData[spIdx] - tr;
    const dg = sampleData[spIdx + 1] - tg;
    const db = sampleData[spIdx + 2] - tb;
    const da = sampleData[spIdx + 3] - ta;
    const distSq = dr * dr + dg * dg + db * db + da * da;
    if (distSq > tolSq) return false;

    const p = curr * 4;
    let edgeW = 1;
    if (antiAlias && distSq > innerTolSq && maxTol > innerTol) {
      edgeW = Math.max(0, 1 - (Math.sqrt(distSq) - innerTol) / (maxTol - innerTol));
    }
    const w = Math.max(0, Math.min(1, opacityFactor * edgeW * selW));

    if (eraseMode) {
      if (maskOnly) {
        const next = clampByte(data[p] * (1 - w));
        data[p] = next;
        data[p + 1] = next;
        data[p + 2] = next;
        data[p + 3] = 255;
      } else {
        data[p + 3] = clampByte(data[p + 3] * (1 - w));
      }
    } else if (maskOnly) {
      const next = clampByte(data[p] * (1 - w) + fillLum * w);
      data[p] = next;
      data[p + 1] = next;
      data[p + 2] = next;
      data[p + 3] = 255;
    } else if (lockedPixels) {
      const dstA = data[p + 3];
      if (dstA === 0) return true;
      data[p] = clampByte(data[p] * (1 - w) + rgb.r * w);
      data[p + 1] = clampByte(data[p + 1] * (1 - w) + rgb.g * w);
      data[p + 2] = clampByte(data[p + 2] * (1 - w) + rgb.b * w);
    } else {
      const dstA = data[p + 3] / 255;
      const outA = w + dstA * (1 - w);
      if (outA > 0) {
        data[p] = clampByte((rgb.r * w + data[p] * dstA * (1 - w)) / outA);
        data[p + 1] = clampByte((rgb.g * w + data[p + 1] * dstA * (1 - w)) / outA);
        data[p + 2] = clampByte((rgb.b * w + data[p + 2] * dstA * (1 - w)) / outA);
        data[p + 3] = clampByte(outA * 255);
      }
    }
    return true;
  };

  if (!contiguous) {
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        applyAtPixel(x, y, rowOffset + x);
      }
    }
    return;
  }

  const visited = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  let sp = 0;
  const startIdx = sy * width + sx;
  stack[sp++] = startIdx;
  visited[startIdx] = 1;

  while (sp > 0) {
    const curr = stack[--sp];
    const x = curr % width;
    const y = (curr - x) / width;
    if (!applyAtPixel(x, y, curr)) continue;

    if (x > 0 && !visited[curr - 1]) {
      visited[curr - 1] = 1;
      stack[sp++] = curr - 1;
    }
    if (x < width - 1 && !visited[curr + 1]) {
      visited[curr + 1] = 1;
      stack[sp++] = curr + 1;
    }
    if (y > 0 && !visited[curr - width]) {
      visited[curr - width] = 1;
      stack[sp++] = curr - width;
    }
    if (y < height - 1 && !visited[curr + width]) {
      visited[curr + width] = 1;
      stack[sp++] = curr + width;
    }
  }
}

export function drawGradientBuffer(
  buf: PixelBuffer,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  colorStartHex: string,
  colorEndHex: string,
  kind: 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond' = 'linear',
  selection?: SelectionMask | null,
  preset: 'fg-bg' | 'fg-transparent' | 'bw' | 'spectrum' = 'fg-bg',
  selectionOffsetX = 0,
  selectionOffsetY = 0,
  options?: GradientOptions
): void {
  const { width, height, data } = buf;
  const c0 = preset === 'bw' ? { r: 0, g: 0, b: 0 } : hexToRgb(colorStartHex);
  const c1 = preset === 'bw' ? { r: 255, g: 255, b: 255 } : hexToRgb(colorEndHex);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = Math.max(1, dx * dx + dy * dy);
  const len = Math.sqrt(lenSq);
  const baseAngle = Math.atan2(dy, dx);
  const selOffX = Math.round(selectionOffsetX);
  const selOffY = Math.round(selectionOffsetY);
  const opacityFactor = Math.max(0.01, Math.min(1, (options?.opacity ?? 100) / 100));
  const reverse = Boolean(options?.reverse);
  const maskOnly = Boolean(options?.maskOnly);
  const lockedPixels = Boolean(options?.lockedPixels);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      let selW = 1;
      if (selection) {
        const sdx = x + selOffX;
        const sdy = y + selOffY;
        if (sdx < 0 || sdx >= selection.width || sdy < 0 || sdy >= selection.height) selW = 0;
        else selW = selection.data[sdy * selection.width + sdx] / 255;
      }
      if (selW <= 0) continue;

      let t: number;
      if (kind === 'radial') {
        t = Math.min(1, Math.hypot(x - x0, y - y0) / len);
      } else if (kind === 'angle') {
        const a = Math.atan2(y - y0, x - x0) - baseAngle;
        t = ((a / (Math.PI * 2)) % 1 + 1) % 1;
      } else if (kind === 'reflected') {
        const proj = ((x - x0) * dx + (y - y0) * dy) / lenSq;
        t = Math.min(1, Math.abs(proj));
      } else if (kind === 'diamond') {
        const dist = (Math.abs(x - x0) + Math.abs(y - y0)) / len;
        t = Math.min(1, dist);
      } else {
        t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / lenSq));
      }

      if (reverse) t = 1 - t;

      let r: number;
      let g: number;
      let b: number;
      let alphaFactor = 1;

      if (preset === 'spectrum') {
        const rgb = hslToRgb({ h: t * 360, s: 90, l: 55 });
        r = rgb.r;
        g = rgb.g;
        b = rgb.b;
      } else if (preset === 'fg-transparent') {
        r = c0.r;
        g = c0.g;
        b = c0.b;
        alphaFactor = 1 - t;
      } else {
        r = clampByte(c0.r + (c1.r - c0.r) * t);
        g = clampByte(c0.g + (c1.g - c0.g) * t);
        b = clampByte(c0.b + (c1.b - c0.b) * t);
      }

      const w = selW * alphaFactor * opacityFactor;
      if (w <= 0) continue;
      const p = idx * 4;
      if (maskOnly) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const next = clampByte(data[p] * (1 - w) + lum * w);
        data[p] = next;
        data[p + 1] = next;
        data[p + 2] = next;
        data[p + 3] = 255;
      } else if (lockedPixels) {
        if (data[p + 3] === 0) continue;
        data[p] = clampByte(data[p] * (1 - w) + r * w);
        data[p + 1] = clampByte(data[p + 1] * (1 - w) + g * w);
        data[p + 2] = clampByte(data[p + 2] * (1 - w) + b * w);
      } else {
        const dstA = data[p + 3] / 255;
        const outA = w + dstA * (1 - w);
        if (outA > 0) {
          data[p] = clampByte((r * w + data[p] * dstA * (1 - w)) / outA);
          data[p + 1] = clampByte((g * w + data[p + 1] * dstA * (1 - w)) / outA);
          data[p + 2] = clampByte((b * w + data[p + 2] * dstA * (1 - w)) / outA);
          data[p + 3] = clampByte(outA * 255);
        }
      }
    }
  }
}
