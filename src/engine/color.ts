export interface RGBColor {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

export interface HSLColor {
  h: number; // 0..360
  s: number; // 0..100
  l: number; // 0..100
}

export interface CMYKColor {
  c: number; // 0..100
  m: number; // 0..100
  y: number; // 0..100
  k: number; // 0..100
}

export interface LabColor {
  l: number; // 0..100
  a: number; // -128..127
  b: number; // -128..127
}

export function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export function hexToRgb(hex: string): RGBColor {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 0,
      g: parseInt(clean[1] + clean[1], 16) || 0,
      b: parseInt(clean[2] + clean[2], 16) || 0,
    };
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return { r: 0, g: 0, b: 0 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHex({ r, g, b }: RGBColor): string {
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function rgbToHsl({ r, g, b }: RGBColor): HSLColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function hslToRgb({ h, s, l }: HSLColor): RGBColor {
  const hn = ((h % 360) + 360) % 360 / 360;
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;

  if (sn === 0) {
    const v = clampByte(ln * 255);
    return { r: v, g: v, b: v };
  }

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;

  return {
    r: clampByte(hue2rgb(p, q, hn + 1 / 3) * 255),
    g: clampByte(hue2rgb(p, q, hn) * 255),
    b: clampByte(hue2rgb(p, q, hn - 1 / 3) * 255),
  };
}

export function rgbToCmyk({ r, g, b }: RGBColor): CMYKColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const k = 1 - Math.max(rn, gn, bn);
  if (k >= 1 - 1e-6) {
    return { c: 0, m: 0, y: 0, k: 100 };
  }
  const c = (1 - rn - k) / (1 - k);
  const m = (1 - gn - k) / (1 - k);
  const y = (1 - bn - k) / (1 - k);
  return {
    c: Math.round(c * 100),
    m: Math.round(m * 100),
    y: Math.round(y * 100),
    k: Math.round(k * 100),
  };
}

export function cmykToRgb({ c, m, y, k }: CMYKColor): RGBColor {
  const cn = Math.max(0, Math.min(100, c)) / 100;
  const mn = Math.max(0, Math.min(100, m)) / 100;
  const yn = Math.max(0, Math.min(100, y)) / 100;
  const kn = Math.max(0, Math.min(100, k)) / 100;
  return {
    r: clampByte(255 * (1 - cn) * (1 - kn)),
    g: clampByte(255 * (1 - mn) * (1 - kn)),
    b: clampByte(255 * (1 - yn) * (1 - kn)),
  };
}

export function rgbToLab({ r, g, b }: RGBColor): LabColor {
  const pivot = (n: number) => (n > 0.04045 ? Math.pow((n + 0.055) / 1.055, 2.4) : n / 12.92);
  const rn = pivot(r / 255);
  const gn = pivot(g / 255);
  const bn = pivot(b / 255);

  const x = (rn * 0.4124 + gn * 0.3576 + bn * 0.1805) / 0.95047;
  const y = (rn * 0.2126 + gn * 0.7152 + bn * 0.0722) / 1.0;
  const z = (rn * 0.0193 + gn * 0.1192 + bn * 0.9505) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return {
    l: Math.round(116 * fy - 16),
    a: Math.round(500 * (fx - fy)),
    b: Math.round(200 * (fy - fz)),
  };
}

export function labToRgb({ l, a, b }: LabColor): RGBColor {
  const fy = (l + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const inv = (t: number) => {
    const t3 = t * t * t;
    return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787;
  };

  const x = inv(fx) * 0.95047;
  const y = inv(fy) * 1.0;
  const z = inv(fz) * 1.08883;

  const gamma = (u: number) => (u > 0.0031308 ? 1.055 * Math.pow(u, 1 / 2.4) - 0.055 : 12.92 * u);

  return {
    r: clampByte(gamma(x * 3.2406 + y * -1.5372 + z * -0.4986) * 255),
    g: clampByte(gamma(x * -0.9689 + y * 1.8758 + z * 0.0415) * 255),
    b: clampByte(gamma(x * 0.0557 + y * -0.2040 + z * 1.0570) * 255),
  };
}

// Zero-allocation CMYK gamut simulation returning packed 0xRRGGBB integer
export function simulateCmykGamutPacked(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const maxC = rn > gn ? (rn > bn ? rn : bn) : (gn > bn ? gn : bn);
  const k = 1 - maxC;

  let cPct = 0;
  let mPct = 0;
  let yPct = 0;
  let kPct = 100;
  if (k < 1 - 1e-6) {
    const inv = 100 / (1 - k);
    cPct = Math.round((1 - rn - k) * inv);
    mPct = Math.round((1 - gn - k) * inv);
    yPct = Math.round((1 - bn - k) * inv);
    kPct = Math.round(k * 100);
  }

  const cn = Math.min(100, Math.max(0, cPct * 0.96 + 2)) / 100;
  const mn = Math.min(100, Math.max(0, mPct * 0.96 + 2)) / 100;
  const yn = Math.min(100, Math.max(0, yPct * 0.95 + 1)) / 100;
  const kn = Math.min(100, Math.max(0, kPct * 0.94 + 3)) / 100;
  const oneMinusK = 255 * (1 - kn);

  const nr = clampByte(oneMinusK * (1 - cn));
  const ng = clampByte(oneMinusK * (1 - mn));
  const nb = clampByte(oneMinusK * (1 - yn));
  return (nr << 16) | (ng << 8) | nb;
}

// Simulate CMYK gamut / soft-proofing compression in RGB space
export function simulateCmykGamut(rgb: RGBColor): RGBColor {
  const packed = simulateCmykGamutPacked(rgb.r, rgb.g, rgb.b);
  return {
    r: (packed >> 16) & 255,
    g: (packed >> 8) & 255,
    b: packed & 255,
  };
}

