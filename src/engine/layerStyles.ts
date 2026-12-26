import {
  BevelEmbossStyle,
  BlendMode,
  BlendingOptionsStyle,
  Layer,
  LayerStyles,
  PatternPresetId,
  PixelBuffer,
  SavedLayerStylePreset,
} from './types';
import { clampByte, hexToRgb } from './color';

export function createDefaultLayerStyles(seed?: LayerStyles): Required<LayerStyles> {
  return {
    blendingOptions: {
      channels: {
        r: seed?.blendingOptions?.channels?.r ?? true,
        g: seed?.blendingOptions?.channels?.g ?? true,
        b: seed?.blendingOptions?.channels?.b ?? true,
      },
      knockout: seed?.blendingOptions?.knockout ?? 'none',
      blendInteriorEffects: seed?.blendingOptions?.blendInteriorEffects ?? false,
      blendClippedLayers: seed?.blendingOptions?.blendClippedLayers ?? true,
      transparencyShapesLayer: seed?.blendingOptions?.transparencyShapesLayer ?? true,
      layerMaskHidesEffects: seed?.blendingOptions?.layerMaskHidesEffects ?? false,
      vectorMaskHidesEffects: seed?.blendingOptions?.vectorMaskHidesEffects ?? false,
      blendIfChannel: seed?.blendingOptions?.blendIfChannel ?? 'gray',
      thisLayerMin: seed?.blendingOptions?.thisLayerMin ?? 0,
      thisLayerMax: seed?.blendingOptions?.thisLayerMax ?? 255,
      underlyingMin: seed?.blendingOptions?.underlyingMin ?? 0,
      underlyingMax: seed?.blendingOptions?.underlyingMax ?? 255,
    },
    bevelEmboss: {
      enabled: seed?.bevelEmboss?.enabled ?? false,
      style: seed?.bevelEmboss?.style ?? 'inner-bevel',
      technique: seed?.bevelEmboss?.technique ?? 'smooth',
      depth: seed?.bevelEmboss?.depth ?? 140,
      direction: seed?.bevelEmboss?.direction ?? 'up',
      size: seed?.bevelEmboss?.size ?? 8,
      soften: seed?.bevelEmboss?.soften ?? 2,
      angle: seed?.bevelEmboss?.angle ?? 120,
      altitude: seed?.bevelEmboss?.altitude ?? 30,
      highlightMode: seed?.bevelEmboss?.highlightMode ?? 'screen',
      highlightColor: seed?.bevelEmboss?.highlightColor ?? '#FFFFFF',
      highlightOpacity: seed?.bevelEmboss?.highlightOpacity ?? 75,
      shadowMode: seed?.bevelEmboss?.shadowMode ?? 'multiply',
      shadowColor: seed?.bevelEmboss?.shadowColor ?? '#000000',
      shadowOpacity: seed?.bevelEmboss?.shadowOpacity ?? 65,
      contourEnabled: seed?.bevelEmboss?.contourEnabled ?? false,
      contourPreset: seed?.bevelEmboss?.contourPreset ?? 'linear',
      contourRange: seed?.bevelEmboss?.contourRange ?? 50,
      textureEnabled: seed?.bevelEmboss?.textureEnabled ?? false,
      texturePattern: seed?.bevelEmboss?.texturePattern ?? 'dots',
      textureScale: seed?.bevelEmboss?.textureScale ?? 100,
      textureDepth: seed?.bevelEmboss?.textureDepth ?? 60,
      textureInvert: seed?.bevelEmboss?.textureInvert ?? false,
    },
    stroke: {
      enabled: seed?.stroke?.enabled ?? false,
      size: seed?.stroke?.size ?? 4,
      position: seed?.stroke?.position ?? 'outside',
      blendMode: seed?.stroke?.blendMode ?? 'normal',
      opacity: seed?.stroke?.opacity ?? 100,
      fillType: seed?.stroke?.fillType ?? 'color',
      color: seed?.stroke?.color ?? '#FFFFFF',
      color2: seed?.stroke?.color2 ?? '#3B82F6',
      angle: seed?.stroke?.angle ?? 90,
      pattern: seed?.stroke?.pattern ?? 'diagonal',
    },
    innerShadow: {
      enabled: seed?.innerShadow?.enabled ?? false,
      blendMode: seed?.innerShadow?.blendMode ?? 'multiply',
      color: seed?.innerShadow?.color ?? '#000000',
      opacity: seed?.innerShadow?.opacity ?? 55,
      angle: seed?.innerShadow?.angle ?? 120,
      distance: seed?.innerShadow?.distance ?? 6,
      choke: seed?.innerShadow?.choke ?? 0,
      size: seed?.innerShadow?.size ?? seed?.innerShadow?.blur ?? 10,
      blur: seed?.innerShadow?.blur ?? seed?.innerShadow?.size ?? 10,
    },
    innerGlow: {
      enabled: seed?.innerGlow?.enabled ?? false,
      blendMode: seed?.innerGlow?.blendMode ?? 'screen',
      opacity: seed?.innerGlow?.opacity ?? 70,
      noise: seed?.innerGlow?.noise ?? 0,
      color: seed?.innerGlow?.color ?? '#BAE6FD',
      technique: seed?.innerGlow?.technique ?? 'softer',
      source: seed?.innerGlow?.source ?? 'edge',
      choke: seed?.innerGlow?.choke ?? 0,
      size: seed?.innerGlow?.size ?? 10,
    },
    satin: {
      enabled: seed?.satin?.enabled ?? false,
      blendMode: seed?.satin?.blendMode ?? 'multiply',
      color: seed?.satin?.color ?? '#1E293B',
      opacity: seed?.satin?.opacity ?? 50,
      angle: seed?.satin?.angle ?? 19,
      distance: seed?.satin?.distance ?? 12,
      size: seed?.satin?.size ?? 14,
      invert: seed?.satin?.invert ?? true,
    },
    colorOverlay: {
      enabled: seed?.colorOverlay?.enabled ?? false,
      blendMode: seed?.colorOverlay?.blendMode ?? 'normal',
      color: seed?.colorOverlay?.color ?? '#2563EB',
      opacity: seed?.colorOverlay?.opacity ?? 80,
    },
    gradientOverlay: {
      enabled: seed?.gradientOverlay?.enabled ?? false,
      blendMode: seed?.gradientOverlay?.blendMode ?? 'normal',
      opacity: seed?.gradientOverlay?.opacity ?? 100,
      color1: seed?.gradientOverlay?.color1 ?? '#1D4ED8',
      color2: seed?.gradientOverlay?.color2 ?? '#93C5FD',
      style: seed?.gradientOverlay?.style ?? 'linear',
      angle: seed?.gradientOverlay?.angle ?? 90,
      scale: seed?.gradientOverlay?.scale ?? 100,
      reverse: seed?.gradientOverlay?.reverse ?? false,
    },
    patternOverlay: {
      enabled: seed?.patternOverlay?.enabled ?? false,
      blendMode: seed?.patternOverlay?.blendMode ?? 'normal',
      opacity: seed?.patternOverlay?.opacity ?? 65,
      pattern: seed?.patternOverlay?.pattern ?? 'checker',
      scale: seed?.patternOverlay?.scale ?? 100,
    },
    outerGlow: {
      enabled: seed?.outerGlow?.enabled ?? false,
      blendMode: seed?.outerGlow?.blendMode ?? 'screen',
      opacity: seed?.outerGlow?.opacity ?? 75,
      noise: seed?.outerGlow?.noise ?? 0,
      color: seed?.outerGlow?.color ?? '#38BDF8',
      spread: seed?.outerGlow?.spread ?? 0,
      size: seed?.outerGlow?.size ?? seed?.outerGlow?.blur ?? 16,
      blur: seed?.outerGlow?.blur ?? seed?.outerGlow?.size ?? 16,
    },
    dropShadow: {
      enabled: seed?.dropShadow?.enabled ?? false,
      blendMode: seed?.dropShadow?.blendMode ?? 'multiply',
      color: seed?.dropShadow?.color ?? '#000000',
      opacity: seed?.dropShadow?.opacity ?? 60,
      angle: seed?.dropShadow?.angle ?? 120,
      distance: seed?.dropShadow?.distance ?? 8,
      spread: seed?.dropShadow?.spread ?? 0,
      size: seed?.dropShadow?.size ?? seed?.dropShadow?.blur ?? 14,
      blur: seed?.dropShadow?.blur ?? seed?.dropShadow?.size ?? 14,
    },
  };
}

export const DEFAULT_STYLE_PRESETS: SavedLayerStylePreset[] = [
  {
    id: 'preset_ps_bevel_blue',
    name: 'Aqua Chrome Bevel',
    styles: {
      bevelEmboss: {
        ...createDefaultLayerStyles().bevelEmboss,
        enabled: true,
        style: 'inner-bevel',
        depth: 180,
        size: 10,
        soften: 1,
        contourEnabled: true,
        contourPreset: 'cone',
      },
      stroke: {
        ...createDefaultLayerStyles().stroke,
        enabled: true,
        size: 2,
        position: 'inside',
        color: '#0F172A',
        opacity: 85,
      },
      innerShadow: {
        ...createDefaultLayerStyles().innerShadow,
        enabled: true,
        distance: 4,
        size: 8,
        opacity: 45,
      },
      innerGlow: {
        ...createDefaultLayerStyles().innerGlow,
        enabled: true,
        color: '#E0F2FE',
        size: 8,
        opacity: 65,
      },
      gradientOverlay: {
        ...createDefaultLayerStyles().gradientOverlay,
        enabled: true,
        color1: '#1E3A8A',
        color2: '#93C5FD',
        angle: 90,
        opacity: 100,
      },
      dropShadow: {
        ...createDefaultLayerStyles().dropShadow,
        enabled: true,
        distance: 10,
        size: 16,
        opacity: 65,
        angle: 135,
      },
    },
  },
  {
    id: 'preset_neon_cyan',
    name: 'Electric Cyan Neon',
    styles: {
      stroke: {
        ...createDefaultLayerStyles().stroke,
        enabled: true,
        size: 3,
        position: 'center',
        color: '#E0F2FE',
        opacity: 100,
      },
      innerGlow: {
        ...createDefaultLayerStyles().innerGlow,
        enabled: true,
        color: '#38BDF8',
        size: 12,
        opacity: 80,
      },
      outerGlow: {
        ...createDefaultLayerStyles().outerGlow,
        enabled: true,
        color: '#06B6D4',
        size: 22,
        spread: 15,
        opacity: 90,
      },
      colorOverlay: {
        ...createDefaultLayerStyles().colorOverlay,
        enabled: true,
        color: '#0284C7',
        opacity: 50,
      },
    },
  },
  {
    id: 'preset_gold_emboss',
    name: 'Brushed Gold Emblem',
    styles: {
      bevelEmboss: {
        ...createDefaultLayerStyles().bevelEmboss,
        enabled: true,
        style: 'inner-bevel',
        technique: 'chisel-hard',
        depth: 260,
        size: 12,
        soften: 0,
        highlightColor: '#FEF9C3',
        shadowColor: '#78350F',
      },
      satin: {
        ...createDefaultLayerStyles().satin,
        enabled: true,
        color: '#92400E',
        opacity: 45,
        distance: 14,
        size: 16,
      },
      gradientOverlay: {
        ...createDefaultLayerStyles().gradientOverlay,
        enabled: true,
        color1: '#B45309',
        color2: '#FDE047',
        angle: 45,
        opacity: 95,
      },
      dropShadow: {
        ...createDefaultLayerStyles().dropShadow,
        enabled: true,
        distance: 8,
        size: 12,
        opacity: 70,
      },
    },
  },
  {
    id: 'preset_glass_card',
    name: 'Frosted Elevation Card',
    styles: {
      stroke: {
        ...createDefaultLayerStyles().stroke,
        enabled: true,
        size: 1,
        position: 'inside',
        color: '#FFFFFF',
        opacity: 45,
      },
      innerGlow: {
        ...createDefaultLayerStyles().innerGlow,
        enabled: true,
        color: '#FFFFFF',
        size: 14,
        opacity: 25,
      },
      dropShadow: {
        ...createDefaultLayerStyles().dropShadow,
        enabled: true,
        distance: 14,
        size: 28,
        opacity: 55,
        angle: 90,
      },
    },
  },
  {
    id: 'preset_carbon_plate',
    name: 'Carbon Tactical Badge',
    styles: {
      patternOverlay: {
        ...createDefaultLayerStyles().patternOverlay,
        enabled: true,
        pattern: 'carbon',
        scale: 100,
        opacity: 85,
        blendMode: 'overlay',
      },
      bevelEmboss: {
        ...createDefaultLayerStyles().bevelEmboss,
        enabled: true,
        style: 'inner-bevel',
        depth: 180,
        size: 6,
      },
      stroke: {
        ...createDefaultLayerStyles().stroke,
        enabled: true,
        size: 2,
        position: 'outside',
        color: '#475569',
        opacity: 95,
      },
    },
  },
];

export function hasActiveLayerStyles(styles?: LayerStyles): boolean {
  if (!styles) return false;
  if (
    styles.dropShadow?.enabled ||
    styles.outerGlow?.enabled ||
    styles.innerShadow?.enabled ||
    styles.innerGlow?.enabled ||
    styles.bevelEmboss?.enabled ||
    styles.stroke?.enabled ||
    styles.satin?.enabled ||
    styles.colorOverlay?.enabled ||
    styles.gradientOverlay?.enabled ||
    styles.patternOverlay?.enabled
  ) {
    return true;
  }
  const bo = styles.blendingOptions;
  if (bo) {
    if (!bo.channels.r || !bo.channels.g || !bo.channels.b) return true;
    if (bo.thisLayerMin > 0 || bo.thisLayerMax < 255 || bo.underlyingMin > 0 || bo.underlyingMax < 255) return true;
  }
  return false;
}

export function getActiveStyleLabels(styles?: LayerStyles): Array<{ id: keyof LayerStyles; label: string }> {
  if (!styles) return [];
  const items: Array<{ id: keyof LayerStyles; label: string }> = [];
  if (styles.bevelEmboss?.enabled) items.push({ id: 'bevelEmboss', label: 'Bevel & Emboss' });
  if (styles.stroke?.enabled) items.push({ id: 'stroke', label: 'Stroke' });
  if (styles.innerShadow?.enabled) items.push({ id: 'innerShadow', label: 'Inner Shadow' });
  if (styles.innerGlow?.enabled) items.push({ id: 'innerGlow', label: 'Inner Glow' });
  if (styles.satin?.enabled) items.push({ id: 'satin', label: 'Satin' });
  if (styles.colorOverlay?.enabled) items.push({ id: 'colorOverlay', label: 'Color Overlay' });
  if (styles.gradientOverlay?.enabled) items.push({ id: 'gradientOverlay', label: 'Gradient Overlay' });
  if (styles.patternOverlay?.enabled) items.push({ id: 'patternOverlay', label: 'Pattern Overlay' });
  if (styles.outerGlow?.enabled) items.push({ id: 'outerGlow', label: 'Outer Glow' });
  if (styles.dropShadow?.enabled) items.push({ id: 'dropShadow', label: 'Drop Shadow' });
  return items;
}

function blendVal(base: number, top: number, mode: BlendMode = 'normal'): number {
  const b = base / 255;
  const s = top / 255;
  let r = s;
  switch (mode) {
    case 'multiply':
      r = b * s;
      break;
    case 'screen':
      r = 1 - (1 - b) * (1 - s);
      break;
    case 'overlay':
      r = b < 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
      break;
    case 'darken':
      r = Math.min(b, s);
      break;
    case 'lighten':
      r = Math.max(b, s);
      break;
    case 'color-dodge':
      r = s >= 1 ? 1 : Math.min(1, b / Math.max(0.004, 1 - s));
      break;
    case 'color-burn':
      r = s <= 0 ? 0 : Math.max(0, 1 - (1 - b) / Math.max(0.004, s));
      break;
    case 'hard-light':
      r = s < 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
      break;
    case 'soft-light':
      r = s < 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (Math.sqrt(b) - b);
      break;
    case 'difference':
      r = Math.abs(b - s);
      break;
    case 'exclusion':
      r = b + s - 2 * b * s;
      break;
    default:
      r = s;
      break;
  }
  return clampByte(r * 255);
}

function compositePixelOver(
  dst: Uint8ClampedArray,
  idx: number,
  sr: number,
  sg: number,
  sb: number,
  sa: number,
  mode: BlendMode = 'normal'
): void {
  if (sa <= 0.001) return;
  const da = dst[idx + 3] / 255;
  const br = dst[idx];
  const bg = dst[idx + 1];
  const bb = dst[idx + 2];
  const mr = da > 0 ? blendVal(br, sr, mode) : sr;
  const mg = da > 0 ? blendVal(bg, sg, mode) : sg;
  const mb = da > 0 ? blendVal(bb, sb, mode) : sb;
  const outA = sa + da * (1 - sa);
  if (outA > 0) {
    dst[idx] = clampByte((mr * sa + br * da * (1 - sa)) / outA);
    dst[idx + 1] = clampByte((mg * sa + bg * da * (1 - sa)) / outA);
    dst[idx + 2] = clampByte((mb * sa + bb * da * (1 - sa)) / outA);
    dst[idx + 3] = clampByte(outA * 255);
  }
}

function compositeInteriorEffect(
  dst: Uint8ClampedArray,
  idx: number,
  sr: number,
  sg: number,
  sb: number,
  sa: number,
  mode: BlendMode = 'normal'
): void {
  if (sa <= 0.001) return;
  const br = dst[idx];
  const bg = dst[idx + 1];
  const bb = dst[idx + 2];
  const mr = blendVal(br, sr, mode);
  const mg = blendVal(bg, sg, mode);
  const mb = blendVal(bb, sb, mode);
  dst[idx] = clampByte(br * (1 - sa) + mr * sa);
  dst[idx + 1] = clampByte(bg * (1 - sa) + mg * sa);
  dst[idx + 2] = clampByte(bb * (1 - sa) + mb * sa);
}

// Fast O(W*H) sliding-window separable box blur on Float32Array alpha [0..1]
function boxBlurFloat(src: Float32Array, w: number, h: number, radius: number, passes = 2): Float32Array {
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return new Float32Array(src);
  let cur = new Float32Array(src);
  let tmp = new Float32Array(w * h);
  const diam = r * 2 + 1;

  for (let pass = 0; pass < passes; pass++) {
    // Horizontal
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let i = -r; i <= r; i++) {
        sum += cur[row + Math.max(0, Math.min(w - 1, i))];
      }
      tmp[row] = sum / diam;
      for (let x = 1; x < w; x++) {
        const addIdx = row + Math.min(w - 1, x + r);
        const subIdx = row + Math.max(0, x - r - 1);
        sum += cur[addIdx] - cur[subIdx];
        tmp[row + x] = sum / diam;
      }
    }
    // Vertical
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) {
        sum += tmp[Math.max(0, Math.min(h - 1, i)) * w + x];
      }
      cur[x] = sum / diam;
      for (let y = 1; y < h; y++) {
        const addIdx = Math.min(h - 1, y + r) * w + x;
        const subIdx = Math.max(0, y - r - 1) * w + x;
        sum += tmp[addIdx] - tmp[subIdx];
        cur[y * w + x] = sum / diam;
      }
    }
  }
  return cur;
}

// Fast O(W*H) 2-pass 3-4 Chamfer Euclidean distance transform for smooth circular strokes, glows, spreads, and chokes
function computeDistanceRing(
  alpha: Float32Array,
  w: number,
  h: number,
  radius: number,
  dilate: boolean
): Float32Array {
  const r = Math.max(0, radius);
  const out = new Float32Array(w * h);
  if (r <= 0.05) {
    out.set(alpha);
    return out;
  }

  // Exact circular kernel for tiny sub-4px radii preserves subpixel crispness
  if (r <= 3.5) {
    const ir = Math.ceil(r);
    const r2 = r * r;
    const offsets: Array<[number, number]> = [];
    for (let dy = -ir; dy <= ir; dy++) {
      for (let dx = -ir; dx <= ir; dx++) {
        if (dx * dx + dy * dy <= r2 + 0.35) offsets.push([dx, dy]);
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const a0 = alpha[i];
        if (dilate && a0 >= 0.995) {
          out[i] = 1;
          continue;
        }
        if (!dilate && a0 <= 0.005) {
          out[i] = 0;
          continue;
        }
        let extreme = dilate ? 0 : 1;
        for (let k = 0; k < offsets.length; k++) {
          const nx = x + offsets[k][0];
          const ny = y + offsets[k][1];
          const va = nx >= 0 && nx < w && ny >= 0 && ny < h ? alpha[ny * w + nx] : 0;
          if (dilate) {
            if (va > extreme) {
              extreme = va;
              if (extreme >= 0.995) break;
            }
          } else {
            if (va < extreme) {
              extreme = va;
              if (extreme <= 0.005) break;
            }
          }
        }
        out[i] = extreme;
      }
    }
    return out;
  }

  // O(W*H) 3-4 Chamfer Distance Transform (unit=3, diag=4) -> scaled by 1/3 gives true isotropic circular rings
  const INF = 1e9;
  const dist = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = alpha[i];
    const isSeed = dilate ? a >= 0.5 : a < 0.5;
    dist[i] = isSeed ? 0 : INF;
  }

  // Forward pass (top-left -> bottom-right)
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x > 0) {
        const c = dist[i - 1] + 3;
        if (c < d) d = c;
      }
      if (y > 0) {
        const up = i - w;
        const c = dist[up] + 3;
        if (c < d) d = c;
        if (x > 0) {
          const cd = dist[up - 1] + 4;
          if (cd < d) d = cd;
        }
        if (x + 1 < w) {
          const cd = dist[up + 1] + 4;
          if (cd < d) d = cd;
        }
      }
      dist[i] = d;
    }
  }

  // Backward pass (bottom-right -> top-left)
  for (let y = h - 1; y >= 0; y--) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x--) {
      const i = row + x;
      let d = dist[i];
      if (x + 1 < w) {
        const c = dist[i + 1] + 3;
        if (c < d) d = c;
      }
      if (y + 1 < h) {
        const dn = i + w;
        const c = dist[dn] + 3;
        if (c < d) d = c;
        if (x + 1 < w) {
          const cd = dist[dn + 1] + 4;
          if (cd < d) d = cd;
        }
        if (x > 0) {
          const cd = dist[dn - 1] + 4;
          if (cd < d) d = cd;
        }
      }
      dist[i] = d;
    }
  }

  const maxChamfer = r * 3;
  for (let i = 0; i < w * h; i++) {
    const pxDist = dist[i] / 3;
    if (dilate) {
      if (pxDist === 0) {
        out[i] = Math.max(alpha[i], 1);
      } else {
        const edge = Math.max(0, Math.min(1, r + 0.5 - pxDist));
        out[i] = Math.max(alpha[i], edge);
      }
    } else {
      // Erode inward by `r` pixels
      if (dist[i] === 0 || maxChamfer <= 0) {
        out[i] = 0;
      } else {
        const kept = Math.max(0, Math.min(1, pxDist - r + 0.5));
        out[i] = Math.min(alpha[i], kept);
      }
    }
  }
  return out;
}

function samplePattern(pattern: PatternPresetId, x: number, y: number, scale: number): number {
  const s = Math.max(0.2, scale / 100);
  const px = x / s;
  const py = y / s;
  switch (pattern) {
    case 'checker': {
      const cx = Math.floor(px / 10);
      const cy = Math.floor(py / 10);
      return (cx + cy) % 2 === 0 ? 1 : 0.25;
    }
    case 'dots': {
      const gx = ((px % 12) + 12) % 12 - 6;
      const gy = ((py % 12) + 12) % 12 - 6;
      return gx * gx + gy * gy < 11 ? 1 : 0.15;
    }
    case 'grid': {
      const gx = ((px % 12) + 12) % 12;
      const gy = ((py % 12) + 12) % 12;
      return gx < 1.5 || gy < 1.5 ? 0.95 : 0.2;
    }
    case 'diagonal': {
      const v = Math.sin((px + py) * 0.65);
      return v > 0 ? 0.9 : 0.25;
    }
    case 'carbon': {
      const tileX = Math.floor(px / 6);
      const tileY = Math.floor(py / 6);
      const lx = ((px % 6) + 6) % 6;
      const ly = ((py % 6) + 6) % 6;
      if ((tileX + tileY) % 2 === 0) return 0.18 + (ly / 6) * 0.65;
      return 0.18 + (lx / 6) * 0.65;
    }
    case 'waves': {
      const wv = Math.sin(px * 0.35 + Math.sin(py * 0.25) * 2.5);
      return 0.5 + 0.45 * wv;
    }
  }
}

function evalContour(t: number, preset: BevelEmbossStyle['contourPreset'], range = 50): number {
  const r = Math.max(0.1, range / 100);
  const x = Math.max(0, Math.min(1, t));
  let v = x;
  if (preset === 'cone') v = 1 - Math.abs(x * 2 - 1);
  else if (preset === 'gaussian') v = Math.exp(-Math.pow((x - 0.5) * 3.1, 2));
  else if (preset === 'ring') v = Math.sin(x * Math.PI);
  else if (preset === 'double-ring') v = Math.abs(Math.sin(x * Math.PI * 2));
  return Math.max(0, Math.min(1, x * (1 - r) + v * r));
}

function evalGradient(
  style: NonNullable<LayerStyles['gradientOverlay']>['style'],
  x: number,
  y: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  angleDeg: number,
  scalePct: number,
  reverse: boolean
): number {
  const cx = bx + bw * 0.5;
  const cy = by + bh * 0.5;
  const dx = x - cx;
  const dy = y - cy;
  const scale = Math.max(0.2, scalePct / 100);
  const halfDiag = Math.max(1, Math.hypot(bw, bh) * 0.5 * scale);
  const rad = (angleDeg * Math.PI) / 180;
  let t = 0.5;

  if (style === 'linear') {
    const proj = dx * Math.cos(rad) + dy * Math.sin(rad);
    const span = Math.max(1, (Math.abs(bw * Math.cos(rad)) + Math.abs(bh * Math.sin(rad))) * 0.5 * scale);
    t = 0.5 + proj / (2 * span);
  } else if (style === 'radial') {
    t = Math.hypot(dx, dy) / halfDiag;
  } else if (style === 'reflected') {
    const proj = Math.abs(dx * Math.cos(rad) + dy * Math.sin(rad));
    const span = Math.max(1, (Math.abs(bw * Math.cos(rad)) + Math.abs(bh * Math.sin(rad))) * 0.5 * scale);
    t = proj / span;
  } else if (style === 'diamond') {
    t = (Math.abs(dx) / Math.max(1, bw * 0.5 * scale) + Math.abs(dy) / Math.max(1, bh * 0.5 * scale)) * 0.5;
  } else if (style === 'angle') {
    let a = Math.atan2(dy, dx) - rad;
    while (a < 0) a += Math.PI * 2;
    while (a >= Math.PI * 2) a -= Math.PI * 2;
    t = a / (Math.PI * 2);
  }
  t = Math.max(0, Math.min(1, t));
  return reverse ? 1 - t : t;
}

function hashNoise(x: number, y: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Applies all Photoshop-grade Layer Styles & Blending Options onto a layer buffer,
 * optionally considering underlying composite pixels (for Blend If) and independent Layer Mask.
 */
export function applyLayerStylesToBuffer(
  srcLayerBuf: PixelBuffer,
  styles: LayerStyles,
  options: {
    fillOpacity?: number; // 0..100
    underlyingBuf?: PixelBuffer;
    layerMask?: PixelBuffer;
    layerMaskEnabled?: boolean;
  } = {}
): PixelBuffer {
  const w = srcLayerBuf.width;
  const h = srcLayerBuf.height;
  const sData = srcLayerBuf.data;
  const bo: BlendingOptionsStyle = createDefaultLayerStyles(styles).blendingOptions;
  const st = createDefaultLayerStyles(styles);
  const fillRatio = Math.max(0, Math.min(1, (options.fillOpacity ?? 100) / 100));

  // Fast exit if no active effects or non-default blending options
  if (!hasActiveLayerStyles(styles) && fillRatio === 1 && !options.layerMask) {
    return { width: w, height: h, data: new Uint8ClampedArray(sData) };
  }

  // Build masked alpha & tight bounding box for O(activeArea) speed
  const maskBeforeEffects = Boolean(options.layerMask && options.layerMaskEnabled !== false && !bo.layerMaskHidesEffects);
  const maskAfterEffects = Boolean(options.layerMask && options.layerMaskEnabled !== false && bo.layerMaskHidesEffects);

  let minX = w, minY = h, maxX = -1, maxY = -1;
  const fullAlpha = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      let a = sData[p * 4 + 3] / 255;
      if (maskBeforeEffects && options.layerMask) {
        const mx = Math.min(options.layerMask.width - 1, x);
        const my = Math.min(options.layerMask.height - 1, y);
        a *= options.layerMask.data[(my * options.layerMask.width + mx) * 4] / 255;
      }
      fullAlpha[p] = a;
      if (a > 0.005) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  }

  const dsSize = st.dropShadow.enabled ? (st.dropShadow.size ?? st.dropShadow.blur ?? 12) * 1.5 + Math.abs(st.dropShadow.distance) + (st.dropShadow.spread ?? 0) * 0.5 : 0;
  const ogSize = st.outerGlow.enabled ? (st.outerGlow.size ?? st.outerGlow.blur ?? 14) * 1.5 + (st.outerGlow.spread ?? 0) * 0.5 : 0;
  const strkSize = st.stroke.enabled ? st.stroke.size + 4 : 0;
  const bevSize = st.bevelEmboss.enabled && (st.bevelEmboss.style === 'outer-bevel' || st.bevelEmboss.style === 'emboss' || st.bevelEmboss.style === 'pillow-emboss')
    ? st.bevelEmboss.size * 1.5 + (st.bevelEmboss.soften ?? 0) + 6
    : 0;
  const pad = Math.min(320, Math.ceil(Math.max(dsSize, ogSize, strkSize, bevSize, 8)));

  const rx0 = Math.max(0, minX - pad);
  const ry0 = Math.max(0, minY - pad);
  const rx1 = Math.min(w - 1, maxX + pad);
  const ry1 = Math.min(h - 1, maxY + pad);
  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;

  const alphaSub = new Float32Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      alphaSub[y * rw + x] = fullAlpha[(ry0 + y) * w + (rx0 + x)];
    }
  }

  const outData = new Uint8ClampedArray(w * h * 4);

  // 1. DROP SHADOW (behind)
  if (st.dropShadow.enabled) {
    const ds = st.dropShadow;
    const rad = (ds.angle * Math.PI) / 180;
    const dx = Math.round(Math.cos(rad) * ds.distance);
    const dy = Math.round(Math.sin(rad) * ds.distance);
    const spread = Math.max(0, Math.min(95, ds.spread ?? 0)) / 100;
    const radius = Math.max(0, ds.size ?? ds.blur ?? 12);
    const dilated = spread > 0 ? computeDistanceRing(alphaSub, rw, rh, Math.max(1, radius * spread * 0.45), true) : alphaSub;
    const blurred = boxBlurFloat(dilated, rw, rh, Math.max(0, radius * 0.5), 2);
    const rgb = hexToRgb(ds.color);
    const op = Math.max(0, Math.min(1, ds.opacity / 100));

    for (let y = 0; y < rh; y++) {
      const sy = y - dy;
      if (sy < 0 || sy >= rh) continue;
      for (let x = 0; x < rw; x++) {
        const sx = x - dx;
        if (sx < 0 || sx >= rw) continue;
        const a = blurred[sy * rw + sx] * op;
        if (a <= 0.002) continue;
        const gx = rx0 + x;
        const gy = ry0 + y;
        const dIdx = (gy * w + gx) * 4;
        compositePixelOver(outData, dIdx, rgb.r, rgb.g, rgb.b, a, ds.blendMode ?? 'normal');
      }
    }
  }

  // 2. OUTER GLOW (behind)
  if (st.outerGlow.enabled) {
    const og = st.outerGlow;
    const radius = Math.max(1, og.size ?? og.blur ?? 16);
    const spread = Math.max(0, Math.min(95, og.spread ?? 0)) / 100;
    const dilated = spread > 0 ? computeDistanceRing(alphaSub, rw, rh, Math.max(1, radius * spread * 0.5), true) : alphaSub;
    const blurred = boxBlurFloat(dilated, rw, rh, radius * 0.55, 2);
    const rgb = hexToRgb(og.color);
    const op = Math.max(0, Math.min(1, og.opacity / 100));
    const noiseAmt = (og.noise ?? 0) / 100;

    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const i = y * rw + x;
        let a = Math.min(1, blurred[i] * (1 + spread * 0.8)) * op;
        if (noiseAmt > 0) a *= 1 - noiseAmt * 0.65 * hashNoise(rx0 + x, ry0 + y);
        if (a <= 0.002) continue;
        const dIdx = ((ry0 + y) * w + (rx0 + x)) * 4;
        compositePixelOver(outData, dIdx, rgb.r, rgb.g, rgb.b, a, og.blendMode ?? 'screen');
      }
    }
  }

  // 3. OUTER / CENTER STROKE (behind)
  let outerStrokeMask: Float32Array | null = null;
  let innerStrokeMask: Float32Array | null = null;
  if (st.stroke.enabled && st.stroke.size > 0) {
    const sz = st.stroke.size;
    if (st.stroke.position === 'outside') {
      outerStrokeMask = computeDistanceRing(alphaSub, rw, rh, sz, true);
    } else if (st.stroke.position === 'inside') {
      innerStrokeMask = computeDistanceRing(alphaSub, rw, rh, sz, false);
    } else {
      outerStrokeMask = computeDistanceRing(alphaSub, rw, rh, sz * 0.5, true);
      innerStrokeMask = computeDistanceRing(alphaSub, rw, rh, sz * 0.5, false);
    }

    if (outerStrokeMask) {
      const strRgb1 = hexToRgb(st.stroke.color);
      const strRgb2 = hexToRgb(st.stroke.color2 ?? st.stroke.color);
      const sOp = Math.max(0, Math.min(1, st.stroke.opacity / 100));
      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) {
          const i = y * rw + x;
          const ringA = Math.max(0, outerStrokeMask[i] - alphaSub[i]) * sOp;
          if (ringA <= 0.005) continue;
          let cr = strRgb1.r, cg = strRgb1.g, cb = strRgb1.b;
          if (st.stroke.fillType === 'gradient') {
            const t = evalGradient('linear', rx0 + x, ry0 + y, minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY), st.stroke.angle ?? 90, 100, false);
            cr = clampByte(strRgb1.r + (strRgb2.r - strRgb1.r) * t);
            cg = clampByte(strRgb1.g + (strRgb2.g - strRgb1.g) * t);
            cb = clampByte(strRgb1.b + (strRgb2.b - strRgb1.b) * t);
          } else if (st.stroke.fillType === 'pattern') {
            const v = samplePattern(st.stroke.pattern ?? 'diagonal', rx0 + x, ry0 + y, 100);
            cr = clampByte(strRgb1.r * v);
            cg = clampByte(strRgb1.g * v);
            cb = clampByte(strRgb1.b * v);
          }
          const dIdx = ((ry0 + y) * w + (rx0 + x)) * 4;
          compositePixelOver(outData, dIdx, cr, cg, cb, ringA, st.stroke.blendMode ?? 'normal');
        }
      }
    }
  }

  // 4. INTERIOR CONTENTS + OVERLAYS + INNER EFFECTS
  const interior = new Uint8ClampedArray(rw * rh * 4);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const si = ((ry0 + y) * w + (rx0 + x)) * 4;
      const ii = (y * rw + x) * 4;
      const a = alphaSub[y * rw + x];
      if (a <= 0.002) continue;
      interior[ii] = bo.channels.r ? sData[si] : 0;
      interior[ii + 1] = bo.channels.g ? sData[si + 1] : 0;
      interior[ii + 2] = bo.channels.b ? sData[si + 2] : 0;
      interior[ii + 3] = clampByte(a * 255);
    }
  }

  // 4a. Pattern Overlay
  if (st.patternOverlay.enabled) {
    const po = st.patternOverlay;
    const op = Math.max(0, Math.min(1, po.opacity / 100));
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        if (alphaSub[y * rw + x] <= 0.002) continue;
        const v = clampByte(samplePattern(po.pattern, rx0 + x, ry0 + y, po.scale) * 255);
        compositeInteriorEffect(interior, (y * rw + x) * 4, v, v, v, op, po.blendMode);
      }
    }
  }

  // 4b. Gradient Overlay
  if (st.gradientOverlay.enabled) {
    const go = st.gradientOverlay;
    const c1 = hexToRgb(go.color1);
    const c2 = hexToRgb(go.color2);
    const op = Math.max(0, Math.min(1, go.opacity / 100));
    const bw = Math.max(1, maxX - minX + 1);
    const bh = Math.max(1, maxY - minY + 1);
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        if (alphaSub[y * rw + x] <= 0.002) continue;
        const t = evalGradient(go.style, rx0 + x, ry0 + y, minX, minY, bw, bh, go.angle, go.scale, go.reverse);
        const r = clampByte(c1.r + (c2.r - c1.r) * t);
        const g = clampByte(c1.g + (c2.g - c1.g) * t);
        const b = clampByte(c1.b + (c2.b - c1.b) * t);
        compositeInteriorEffect(interior, (y * rw + x) * 4, r, g, b, op, go.blendMode);
      }
    }
  }

  // 4c. Color Overlay
  if (st.colorOverlay.enabled) {
    const co = st.colorOverlay;
    const rgb = hexToRgb(co.color);
    const op = Math.max(0, Math.min(1, co.opacity / 100));
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        if (alphaSub[y * rw + x] <= 0.002) continue;
        compositeInteriorEffect(interior, (y * rw + x) * 4, rgb.r, rgb.g, rgb.b, op, co.blendMode);
      }
    }
  }

  // 4d. Satin
  if (st.satin.enabled) {
    const sat = st.satin;
    const blurred = boxBlurFloat(alphaSub, rw, rh, Math.max(1, sat.size * 0.45), 2);
    const rad = (sat.angle * Math.PI) / 180;
    const dx = Math.round(Math.cos(rad) * sat.distance);
    const dy = Math.round(Math.sin(rad) * sat.distance);
    const rgb = hexToRgb(sat.color);
    const op = Math.max(0, Math.min(1, sat.opacity / 100));
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        if (alphaSub[y * rw + x] <= 0.002) continue;
        const x1 = Math.max(0, Math.min(rw - 1, x + dx));
        const y1 = Math.max(0, Math.min(rh - 1, y + dy));
        const x2 = Math.max(0, Math.min(rw - 1, x - dx));
        const y2 = Math.max(0, Math.min(rh - 1, y - dy));
        const wave = Math.abs(blurred[y1 * rw + x1] - blurred[y2 * rw + x2]);
        const strength = (sat.invert ? 1 - wave : wave) * op;
        compositeInteriorEffect(interior, (y * rw + x) * 4, rgb.r, rgb.g, rgb.b, strength, sat.blendMode);
      }
    }
  }

  // 4e. Inner Glow
  if (st.innerGlow.enabled) {
    const ig = st.innerGlow;
    const blurred = boxBlurFloat(alphaSub, rw, rh, Math.max(1, ig.size * 0.5), 2);
    const rgb = hexToRgb(ig.color);
    const op = Math.max(0, Math.min(1, ig.opacity / 100));
    const choke = Math.max(0, Math.min(0.95, ig.choke / 100));
    const noiseAmt = ig.noise / 100;
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const i = y * rw + x;
        if (alphaSub[i] <= 0.002) continue;
        let g = ig.source === 'edge' ? Math.max(0, 1 - blurred[i]) : blurred[i];
        if (choke > 0) g = Math.min(1, g / (1 - choke * 0.8));
        if (ig.technique === 'precise') g = Math.pow(g, 0.7);
        let strength = g * op;
        if (noiseAmt > 0) strength *= 1 - noiseAmt * 0.65 * hashNoise(rx0 + x, ry0 + y);
        compositeInteriorEffect(interior, i * 4, rgb.r, rgb.g, rgb.b, strength, ig.blendMode ?? 'screen');
      }
    }
  }

  // 4f. Inner Shadow
  if (st.innerShadow.enabled) {
    const is = st.innerShadow;
    const invAlpha = new Float32Array(rw * rh);
    for (let i = 0; i < rw * rh; i++) invAlpha[i] = 1 - alphaSub[i];
    const rad = ((is.angle ?? 120) * Math.PI) / 180;
    const dx = Math.round(Math.cos(rad) * is.distance);
    const dy = Math.round(Math.sin(rad) * is.distance);
    const radius = Math.max(1, (is.size ?? is.blur ?? 10) * 0.45);
    const blurredInv = boxBlurFloat(invAlpha, rw, rh, radius, 2);
    const rgb = hexToRgb(is.color);
    const op = Math.max(0, Math.min(1, is.opacity / 100));
    const choke = Math.max(0, Math.min(0.95, (is.choke ?? 0) / 100));

    for (let y = 0; y < rh; y++) {
      const sy = Math.max(0, Math.min(rh - 1, y - dy));
      for (let x = 0; x < rw; x++) {
        const i = y * rw + x;
        if (alphaSub[i] <= 0.002) continue;
        const sx = Math.max(0, Math.min(rw - 1, x - dx));
        let shad = blurredInv[sy * rw + sx];
        if (choke > 0) shad = Math.min(1, shad / (1 - choke * 0.75));
        compositeInteriorEffect(interior, i * 4, rgb.r, rgb.g, rgb.b, shad * op, is.blendMode ?? 'multiply');
      }
    }
  }

  // 4g. Bevel & Emboss (+ Contour & Texture)
  if (st.bevelEmboss.enabled) {
    const bev = st.bevelEmboss;
    const bRadius = Math.max(1, bev.size * 0.5 + bev.soften * 0.35);
    const heightMap = boxBlurFloat(alphaSub, rw, rh, bRadius, bev.technique === 'chisel-hard' ? 1 : 2);
    const lightRad = (bev.angle * Math.PI) / 180;
    const altRad = (bev.altitude * Math.PI) / 180;
    const lx = Math.cos(lightRad) * Math.cos(altRad);
    const ly = -Math.sin(lightRad) * Math.cos(altRad);
    const lz = Math.sin(altRad);
    const dirSign = bev.direction === 'down' ? -1 : 1;
    const depthGain = Math.max(0.2, (bev.depth / 100) * 3.5);
    const hRgb = hexToRgb(bev.highlightColor);
    const sRgb = hexToRgb(bev.shadowColor);
    const hOp = Math.max(0, Math.min(1, bev.highlightOpacity / 100));
    const sOp = Math.max(0, Math.min(1, bev.shadowOpacity / 100));

    for (let y = 1; y < rh - 1; y++) {
      for (let x = 1; x < rw - 1; x++) {
        const i = y * rw + x;
        const inside = alphaSub[i] > 0.05;
        const isOuter = bev.style === 'outer-bevel' || bev.style === 'emboss' || bev.style === 'pillow-emboss';
        if (!inside && !isOuter) continue;

        let hL = heightMap[i - 1];
        let hR = heightMap[i + 1];
        let hU = heightMap[i - rw];
        let hD = heightMap[i + rw];
        if (bev.contourEnabled) {
          hL = evalContour(hL, bev.contourPreset, bev.contourRange);
          hR = evalContour(hR, bev.contourPreset, bev.contourRange);
          hU = evalContour(hU, bev.contourPreset, bev.contourRange);
          hD = evalContour(hD, bev.contourPreset, bev.contourRange);
        }
        let gx = (hR - hL) * depthGain * dirSign;
        let gy = (hD - hU) * depthGain * dirSign;

        if (bev.textureEnabled && inside) {
          const tDepth = ((bev.textureDepth ?? 50) / 100) * (bev.textureInvert ? -1 : 1) * 0.45;
          const t1 = samplePattern(bev.texturePattern ?? 'dots', rx0 + x + 1, ry0 + y, bev.textureScale ?? 100);
          const t0 = samplePattern(bev.texturePattern ?? 'dots', rx0 + x - 1, ry0 + y, bev.textureScale ?? 100);
          const tu = samplePattern(bev.texturePattern ?? 'dots', rx0 + x, ry0 + y + 1, bev.textureScale ?? 100);
          const td = samplePattern(bev.texturePattern ?? 'dots', rx0 + x, ry0 + y - 1, bev.textureScale ?? 100);
          gx += (t1 - t0) * tDepth;
          gy += (tu - td) * tDepth;
        }

        const mag = Math.hypot(gx, gy, 0.35);
        const nx = gx / mag;
        const ny = gy / mag;
        const nz = 0.35 / mag;
        const slope = Math.hypot(gx, gy);
        if (slope < 0.012) continue;

        const ndotl = nx * lx + ny * ly + nz * lz;
        const baseDot = lz * 0.92;
        const delta = ndotl - baseDot;

        const edgeMask = Math.min(1, slope * 2.2);
        if (inside) {
          if (delta > 0) {
            compositeInteriorEffect(interior, i * 4, hRgb.r, hRgb.g, hRgb.b, Math.min(1, delta * 2.4) * hOp * edgeMask, bev.highlightMode);
          } else {
            compositeInteriorEffect(interior, i * 4, sRgb.r, sRgb.g, sRgb.b, Math.min(1, -delta * 2.4) * sOp * edgeMask, bev.shadowMode);
          }
        } else if (isOuter) {
          const halo = Math.min(1, heightMap[i] * 2.5) * edgeMask;
          if (halo > 0.02) {
            const dIdx = ((ry0 + y) * w + (rx0 + x)) * 4;
            if (delta > 0) {
              compositePixelOver(outData, dIdx, hRgb.r, hRgb.g, hRgb.b, Math.min(1, delta * 2.2) * hOp * halo, bev.highlightMode);
            } else {
              compositePixelOver(outData, dIdx, sRgb.r, sRgb.g, sRgb.b, Math.min(1, -delta * 2.2) * sOp * halo, bev.shadowMode);
            }
          }
        }
      }
    }
  }

  // 4h. Inside Stroke ring
  if (st.stroke.enabled && innerStrokeMask) {
    const strRgb1 = hexToRgb(st.stroke.color);
    const strRgb2 = hexToRgb(st.stroke.color2 ?? st.stroke.color);
    const sOp = Math.max(0, Math.min(1, st.stroke.opacity / 100));
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const i = y * rw + x;
        const ringA = Math.max(0, alphaSub[i] - innerStrokeMask[i]) * sOp;
        if (ringA <= 0.005) continue;
        let cr = strRgb1.r, cg = strRgb1.g, cb = strRgb1.b;
        if (st.stroke.fillType === 'gradient') {
          const t = evalGradient('linear', rx0 + x, ry0 + y, minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY), st.stroke.angle ?? 90, 100, false);
          cr = clampByte(strRgb1.r + (strRgb2.r - strRgb1.r) * t);
          cg = clampByte(strRgb1.g + (strRgb2.g - strRgb1.g) * t);
          cb = clampByte(strRgb1.b + (strRgb2.b - strRgb1.b) * t);
        } else if (st.stroke.fillType === 'pattern') {
          const v = samplePattern(st.stroke.pattern ?? 'diagonal', rx0 + x, ry0 + y, 100);
          cr = clampByte(strRgb1.r * v);
          cg = clampByte(strRgb1.g * v);
          cb = clampByte(strRgb1.b * v);
        }
        compositeInteriorEffect(interior, i * 4, cr, cg, cb, ringA, st.stroke.blendMode ?? 'normal');
      }
    }
  }

  // 5. Merge interior styled layer over behind-effects with authentic Photoshop Fill Opacity behavior
  const hasOverlayFill =
    st.colorOverlay.enabled ||
    st.gradientOverlay.enabled ||
    st.patternOverlay.enabled ||
    st.bevelEmboss.enabled ||
    st.innerGlow.enabled ||
    st.innerShadow.enabled ||
    st.satin.enabled;

  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      const ii = i * 4;
      const a = interior[ii + 3] / 255;
      if (a <= 0.002) continue;

      let effectiveA = a * fillRatio;
      if (!bo.blendInteriorEffects && hasOverlayFill) {
        // Compute interior opacity floor contributed by overlays / inner stroke so Fill=0% keeps fx visible
        const overlayCover = Math.max(
          st.colorOverlay.enabled ? st.colorOverlay.opacity / 100 : 0,
          st.gradientOverlay.enabled ? st.gradientOverlay.opacity / 100 : 0,
          st.patternOverlay.enabled ? st.patternOverlay.opacity / 100 : 0,
          st.bevelEmboss.enabled ? Math.max(st.bevelEmboss.highlightOpacity, st.bevelEmboss.shadowOpacity) / 140 : 0,
          st.innerGlow.enabled ? st.innerGlow.opacity / 140 : 0,
          st.innerShadow.enabled ? st.innerShadow.opacity / 140 : 0,
          st.satin.enabled ? st.satin.opacity / 140 : 0,
          innerStrokeMask ? Math.max(0, 1 - innerStrokeMask[i]) * (st.stroke.opacity / 100) : 0
        );
        effectiveA = a * Math.max(fillRatio, Math.min(1, overlayCover));
      } else if (innerStrokeMask && !bo.blendInteriorEffects) {
        const innerStrokeRing = Math.max(0, 1 - innerStrokeMask[i]) * (st.stroke.opacity / 100);
        effectiveA = a * Math.max(fillRatio, innerStrokeRing);
      }

      if (effectiveA <= 0.002) continue;
      const dIdx = ((ry0 + y) * w + (rx0 + x)) * 4;
      compositePixelOver(outData, dIdx, interior[ii], interior[ii + 1], interior[ii + 2], effectiveA, 'normal');
    }
  }

  // 6. Optional Layer Mask applied AFTER effects (when Layer Mask Hides Effects is checked)
  if (maskAfterEffects && options.layerMask) {
    const m = options.layerMask;
    for (let y = ry0; y <= ry1; y++) {
      const my = Math.min(m.height - 1, y);
      for (let x = rx0; x <= rx1; x++) {
        const mx = Math.min(m.width - 1, x);
        const mv = m.data[(my * m.width + mx) * 4] / 255;
        const idx = (y * w + x) * 4;
        outData[idx + 3] = clampByte(outData[idx + 3] * mv);
      }
    }
  }

  // 7. Blend If (This Layer & Underlying Layer luminance/channel range)
  const useBlendIf =
    bo.thisLayerMin > 0 || bo.thisLayerMax < 255 || bo.underlyingMin > 0 || bo.underlyingMax < 255;
  if (useBlendIf) {
    const ch = bo.blendIfChannel;
    const uData = options.underlyingBuf?.data;
    const channelVal = (arr: Uint8ClampedArray, idx: number) => {
      if (ch === 'red') return arr[idx];
      if (ch === 'green') return arr[idx + 1];
      if (ch === 'blue') return arr[idx + 2];
      return 0.299 * arr[idx] + 0.587 * arr[idx + 1] + 0.114 * arr[idx + 2];
    };
    for (let y = ry0; y <= ry1; y++) {
      for (let x = rx0; x <= rx1; x++) {
        const idx = (y * w + x) * 4;
        if (outData[idx + 3] === 0) continue;
        const tv = channelVal(outData, idx);
        if (tv < bo.thisLayerMin || tv > bo.thisLayerMax) {
          outData[idx + 3] = 0;
          continue;
        }
        if (uData && uData[idx + 3] > 0) {
          const uv = channelVal(uData, idx);
          if (uv < bo.underlyingMin || uv > bo.underlyingMax) {
            outData[idx + 3] = 0;
          }
        }
      }
    }
  }

  return { width: w, height: h, data: outData };
}

/**
 * Renders the authentic Photoshop Layer Style preview box (the glowing beveled blue-white square or layer miniature)
 */
export function renderLayerStyleSampleCanvas(
  styles: LayerStyles,
  canvas: HTMLCanvasElement,
  layerBlendOpacity: { blendMode?: BlendMode; opacity?: number; fillOpacity?: number } = {}
): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Classic dark neutral Photoshop preview backdrop
  ctx.fillStyle = '#262626';
  ctx.fillRect(0, 0, w, h);

  // Sample square with blue/white classic Photoshop gradient base
  const boxSize = Math.round(Math.min(w, h) * 0.56);
  const bx = Math.round((w - boxSize) / 2);
  const by = Math.round((h - boxSize) / 2);

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = w;
  sampleCanvas.height = h;
  const sCtx = sampleCanvas.getContext('2d')!;
  const grad = sCtx.createLinearGradient(0, by, 0, by + boxSize);
  grad.addColorStop(0, '#93C5FD');
  grad.addColorStop(0.5, '#E0F2FE');
  grad.addColorStop(0.52, '#1D4ED8');
  grad.addColorStop(1, '#1E3A8A');
  sCtx.fillStyle = grad;
  sCtx.beginPath();
  sCtx.roundRect(bx, by, boxSize, boxSize, 4);
  sCtx.fill();

  const srcImg = sCtx.getImageData(0, 0, w, h);
  const underlyingBuf: PixelBuffer = {
    width: w,
    height: h,
    data: new Uint8ClampedArray(w * h * 4),
  };
  for (let i = 0; i < underlyingBuf.data.length; i += 4) {
    underlyingBuf.data[i] = 38;
    underlyingBuf.data[i + 1] = 38;
    underlyingBuf.data[i + 2] = 38;
    underlyingBuf.data[i + 3] = 255;
  }

  const styled = applyLayerStylesToBuffer(
    { width: w, height: h, data: srcImg.data },
    styles,
    {
      fillOpacity: layerBlendOpacity.fillOpacity ?? 100,
      underlyingBuf,
    }
  );

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  tmp.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(styled.data), w, h), 0, 0);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, (layerBlendOpacity.opacity ?? 100) / 100));
  ctx.drawImage(tmp, 0, 0);
  ctx.restore();
}

export function clearLayerStyleValues(layer: Layer): Layer {
  return {
    ...layer,
    styles: {},
  };
}
