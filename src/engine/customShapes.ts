/**
 * Pure vector custom shape preset library normalized to a 0..100 x 0..100 viewBox.
 * Uses SVG path syntax with optional `evenodd` fill rule so concentric shapes
 * like Double Round, Ring, Frame, and Gear render crisp cut-out holes.
 */

export type CustomShapeCategory =
  | 'All'
  | 'Basic'
  | 'Arrows'
  | 'Symbols'
  | 'Nature'
  | 'Frames'
  | 'Banners';

export interface CustomShapePreset {
  id: string;
  name: string;
  category: Exclude<CustomShapeCategory, 'All'>;
  svgPath: string;
  fillRule?: 'nonzero' | 'evenodd';
  featured?: boolean; // Shown directly in the top Tool Options Bar quick-pick strip
}

export const CUSTOM_SHAPE_CATEGORIES: CustomShapeCategory[] = [
  'All',
  'Basic',
  'Arrows',
  'Symbols',
  'Nature',
  'Frames',
  'Banners',
];

function fmt(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

/** Generate a mathematically exact star / burst polygon path in 0..100 space. */
export function buildStarSvgPath(
  points: number,
  outerRadius = 48,
  innerRadius = 20,
  cx = 50,
  cy = 50,
  startAngleDeg = -90
): string {
  const count = Math.max(3, Math.round(points)) * 2;
  const startRad = (startAngleDeg * Math.PI) / 180;
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const r = i % 2 === 0 ? outerRadius : innerRadius;
    const angle = startRad + (i / count) * Math.PI * 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    parts.push(`${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`);
  }
  return `${parts.join(' ')} Z`;
}

/** Generate a regular polygon path in 0..100 space. */
export function buildRegularPolygonSvgPath(
  sides: number,
  radius = 46,
  cx = 50,
  cy = 50,
  startAngleDeg = -90
): string {
  const n = Math.max(3, Math.round(sides));
  const startRad = (startAngleDeg * Math.PI) / 180;
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const angle = startRad + (i / n) * Math.PI * 2;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    parts.push(`${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`);
  }
  return `${parts.join(' ')} Z`;
}

/** Build a circular subpath (used with `evenodd` for crisp concentric rings). */
export function buildCircleSubpath(cx: number, cy: number, r: number): string {
  return `M${fmt(cx + r)} ${fmt(cy)} A${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(cx - r)} ${fmt(cy)} A${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(cx + r)} ${fmt(cy)} Z`;
}

/** Build a rounded-rectangle subpath in SVG path syntax. */
export function buildRoundedRectSubpath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h / 2);
  return [
    `M${fmt(x + rr)} ${fmt(y)}`,
    `L${fmt(x + w - rr)} ${fmt(y)}`,
    `Q${fmt(x + w)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + rr)}`,
    `L${fmt(x + w)} ${fmt(y + h - rr)}`,
    `Q${fmt(x + w)} ${fmt(y + h)} ${fmt(x + w - rr)} ${fmt(y + h)}`,
    `L${fmt(x + rr)} ${fmt(y + h)}`,
    `Q${fmt(x)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - rr)}`,
    `L${fmt(x)} ${fmt(y + rr)}`,
    `Q${fmt(x)} ${fmt(y)} ${fmt(x + rr)} ${fmt(y)} Z`,
  ].join(' ');
}

/** Build a gear / cog path with a center hole (`evenodd`). */
function buildGearSvgPath(teeth = 8, outerR = 47, rootR = 35, holeR = 16): string {
  const parts: string[] = [];
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step - step * 0.28;
    const a1 = i * step - step * 0.16;
    const a2 = i * step + step * 0.16;
    const a3 = i * step + step * 0.28;
    const p0 = [50 + Math.cos(a0) * rootR, 50 + Math.sin(a0) * rootR];
    const p1 = [50 + Math.cos(a1) * outerR, 50 + Math.sin(a1) * outerR];
    const p2 = [50 + Math.cos(a2) * outerR, 50 + Math.sin(a2) * outerR];
    const p3 = [50 + Math.cos(a3) * rootR, 50 + Math.sin(a3) * rootR];
    parts.push(`${i === 0 ? 'M' : 'L'}${fmt(p0[0])} ${fmt(p0[1])}`);
    parts.push(`L${fmt(p1[0])} ${fmt(p1[1])}`);
    parts.push(`L${fmt(p2[0])} ${fmt(p2[1])}`);
    parts.push(`L${fmt(p3[0])} ${fmt(p3[1])}`);
  }
  parts.push('Z');
  return `${parts.join(' ')} ${buildCircleSubpath(50, 50, holeR)}`;
}

export const CUSTOM_SHAPE_PRESETS: CustomShapePreset[] = [
  // ── Featured Strip (visible right on the top Tool Options Bar) ────────────
  {
    id: 'star-5',
    name: 'Star',
    category: 'Basic',
    svgPath: buildStarSvgPath(5, 48, 20, 50, 51, -90),
    featured: true,
  },
  {
    id: 'arrow-right',
    name: 'Arrow Right',
    category: 'Arrows',
    svgPath: 'M6 34 L56 34 L56 16 L94 50 L56 84 L56 66 L6 66 Z',
    featured: true,
  },
  {
    id: 't-shape',
    name: 'T-Shape',
    category: 'Basic',
    svgPath: 'M8 12 L92 12 L92 34 L63 34 L63 90 L37 90 L37 34 L8 34 Z',
    featured: true,
  },
  {
    id: 'heart',
    name: 'Heart',
    category: 'Symbols',
    svgPath:
      'M50 88 C50 88 10 62 10 34 C10 19 22 10 34 10 C42 10 47 15 50 22 C53 15 58 10 66 10 C78 10 90 19 90 34 C90 62 50 88 50 88 Z',
    featured: true,
  },
  {
    id: 'double-round',
    name: 'Double Round',
    category: 'Frames',
    // Authentic concentric double-circle frame (outer ring + inner ring)
    svgPath: [
      buildCircleSubpath(50, 50, 48),
      buildCircleSubpath(50, 50, 40),
      buildCircleSubpath(50, 50, 32),
      buildCircleSubpath(50, 50, 24),
    ].join(' '),
    fillRule: 'evenodd',
    featured: true,
  },
  {
    id: 'double-ring-solid',
    name: 'Target Round',
    category: 'Frames',
    svgPath: [
      buildCircleSubpath(50, 50, 48),
      buildCircleSubpath(50, 50, 36),
      buildCircleSubpath(50, 50, 20),
    ].join(' '),
    fillRule: 'evenodd',
    featured: true,
  },
  {
    id: 'star-burst',
    name: 'Starburst',
    category: 'Banners',
    svgPath: buildStarSvgPath(12, 48, 34, 50, 50, -90),
    featured: true,
  },
  {
    id: 'arrow-double',
    name: 'Double Arrow',
    category: 'Arrows',
    svgPath: 'M5 50 L30 24 L30 39 L70 39 L70 24 L95 50 L70 76 L70 61 L30 61 L30 76 Z',
    featured: true,
  },
  {
    id: 'speech-bubble',
    name: 'Speech Bubble',
    category: 'Symbols',
    svgPath:
      'M16 14 L84 14 Q94 14 94 24 L94 62 Q94 72 84 72 L44 72 L22 90 L26 72 L16 72 Q6 72 6 62 L6 24 Q6 14 16 14 Z',
    featured: true,
  },
  {
    id: 'shield',
    name: 'Shield',
    category: 'Frames',
    svgPath: 'M50 6 L88 20 L84 54 C81 74 66 88 50 94 C34 88 19 74 16 54 L12 20 Z',
    featured: true,
  },
  {
    id: 'crown',
    name: 'Crown',
    category: 'Symbols',
    svgPath: 'M8 78 L14 26 L36 48 L50 18 L64 48 L86 26 L92 78 Z M10 82 L90 82 L90 90 L10 90 Z',
    featured: true,
  },
  {
    id: 'ring',
    name: 'Circle Ring',
    category: 'Frames',
    svgPath: `${buildCircleSubpath(50, 50, 48)} ${buildCircleSubpath(50, 50, 32)}`,
    fillRule: 'evenodd',
    featured: true,
  },

  // ── Full Library (accessible in the Shape ▼ dropdown) ─────────────────────
  {
    id: 'star-4',
    name: '4-Point Star',
    category: 'Basic',
    svgPath: buildStarSvgPath(4, 48, 16, 50, 50, -90),
  },
  {
    id: 'star-6',
    name: '6-Point Star',
    category: 'Basic',
    svgPath: buildStarSvgPath(6, 48, 25, 50, 50, -90),
  },
  {
    id: 'star-8',
    name: '8-Point Star',
    category: 'Basic',
    svgPath: buildStarSvgPath(8, 48, 27, 50, 50, -90),
  },
  {
    id: 'sparkle',
    name: 'Sparkle',
    category: 'Symbols',
    svgPath: 'M50 4 Q55 45 96 50 Q55 55 50 96 Q45 55 4 50 Q45 45 50 4 Z',
  },
  {
    id: 'arrow-left',
    name: 'Arrow Left',
    category: 'Arrows',
    svgPath: 'M94 34 L44 34 L44 16 L6 50 L44 84 L44 66 L94 66 Z',
  },
  {
    id: 'arrow-up',
    name: 'Arrow Up',
    category: 'Arrows',
    svgPath: 'M34 94 L34 44 L16 44 L50 6 L84 44 L66 44 L66 94 Z',
  },
  {
    id: 'arrow-down',
    name: 'Arrow Down',
    category: 'Arrows',
    svgPath: 'M34 6 L34 56 L16 56 L50 94 L84 56 L66 56 L66 6 Z',
  },
  {
    id: 'arrow-curved',
    name: 'Curved Arrow',
    category: 'Arrows',
    svgPath: 'M12 84 C12 46 34 26 62 26 L62 10 L92 38 L62 66 L62 48 C42 48 28 58 28 84 Z',
  },
  {
    id: 'chevron-right',
    name: 'Chevron',
    category: 'Arrows',
    svgPath: 'M18 14 L52 14 L84 50 L52 86 L18 86 L50 50 Z',
  },
  {
    id: 'triangle',
    name: 'Triangle',
    category: 'Basic',
    svgPath: 'M50 8 L94 88 L6 88 Z',
  },
  {
    id: 'diamond',
    name: 'Diamond',
    category: 'Basic',
    svgPath: 'M50 5 L95 50 L50 95 L5 50 Z',
  },
  {
    id: 'pentagon',
    name: 'Pentagon',
    category: 'Basic',
    svgPath: buildRegularPolygonSvgPath(5, 46, 50, 52, -90),
  },
  {
    id: 'hexagon',
    name: 'Hexagon',
    category: 'Basic',
    svgPath: buildRegularPolygonSvgPath(6, 46, 50, 50, -30),
  },
  {
    id: 'octagon',
    name: 'Octagon',
    category: 'Basic',
    svgPath: buildRegularPolygonSvgPath(8, 46, 50, 50, -22.5),
  },
  {
    id: 'plus-cross',
    name: 'Plus / Cross',
    category: 'Symbols',
    svgPath: 'M34 8 L66 8 L66 34 L92 34 L92 66 L66 66 L66 92 L34 92 L34 66 L8 66 L8 34 L34 34 Z',
  },
  {
    id: 'rounded-frame',
    name: 'Rounded Frame',
    category: 'Frames',
    svgPath: `${buildRoundedRectSubpath(6, 6, 88, 88, 16)} ${buildRoundedRectSubpath(20, 20, 60, 60, 8)}`,
    fillRule: 'evenodd',
  },
  {
    id: 'double-rounded-frame',
    name: 'Double Square Frame',
    category: 'Frames',
    svgPath: [
      buildRoundedRectSubpath(4, 4, 92, 92, 14),
      buildRoundedRectSubpath(12, 12, 76, 76, 10),
      buildRoundedRectSubpath(21, 21, 58, 58, 7),
      buildRoundedRectSubpath(29, 29, 42, 42, 4),
    ].join(' '),
    fillRule: 'evenodd',
  },
  {
    id: 'ribbon',
    name: 'Ribbon Banner',
    category: 'Banners',
    svgPath: 'M4 28 L24 28 L24 18 L76 18 L76 28 L96 28 L84 50 L96 72 L76 72 L76 62 L24 62 L24 72 L4 72 L16 50 Z',
  },
  {
    id: 'bookmark',
    name: 'Bookmark',
    category: 'Banners',
    svgPath: 'M18 6 L82 6 L82 94 L50 72 L18 94 Z',
  },
  {
    id: 'cloud',
    name: 'Cloud',
    category: 'Nature',
    svgPath:
      'M26 78 C12 78 4 68 4 56 C4 45 12 36 22 35 C25 20 38 10 54 10 C71 10 84 22 86 38 C93 40 97 48 97 56 C97 69 87 78 74 78 Z',
  },
  {
    id: 'moon',
    name: 'Crescent Moon',
    category: 'Nature',
    svgPath: 'M62 8 C38 8 18 27 18 50 C18 73 38 92 62 92 C71 92 79 89 86 84 C70 83 56 68 56 50 C56 32 70 17 86 16 C79 11 71 8 62 8 Z',
  },
  {
    id: 'teardrop',
    name: 'Teardrop',
    category: 'Nature',
    svgPath: 'M50 6 C50 6 86 44 86 64 C86 82 70 94 50 94 C30 94 14 82 14 64 C14 44 50 6 50 6 Z',
  },
  {
    id: 'leaf',
    name: 'Leaf',
    category: 'Nature',
    svgPath: 'M86 14 C86 58 64 88 20 88 C20 44 44 14 86 14 Z',
  },
  {
    id: 'lightning',
    name: 'Lightning',
    category: 'Nature',
    svgPath: 'M58 4 L16 54 L46 54 L38 96 L84 44 L54 44 Z',
  },
  {
    id: 'gear',
    name: 'Gear / Cog',
    category: 'Symbols',
    svgPath: buildGearSvgPath(8, 48, 35, 16),
    fillRule: 'evenodd',
  },
  {
    id: 'checkmark-circle',
    name: 'Check Badge',
    category: 'Symbols',
    svgPath: `${buildCircleSubpath(50, 50, 46)} M30 52 L44 66 L72 34 L65 27 L44 51 L37 44 Z`,
    fillRule: 'evenodd',
  },
];

export const FEATURED_CUSTOM_SHAPES: CustomShapePreset[] = CUSTOM_SHAPE_PRESETS.filter(
  (s) => s.featured
);

const SHAPE_MAP = new Map<string, CustomShapePreset>(
  CUSTOM_SHAPE_PRESETS.map((s) => [s.id, s])
);

export function getCustomShapeById(id?: string | null): CustomShapePreset {
  if (id && SHAPE_MAP.has(id)) {
    return SHAPE_MAP.get(id)!;
  }
  return CUSTOM_SHAPE_PRESETS[0];
}

export function filterCustomShapesByCategory(
  category: CustomShapeCategory
): CustomShapePreset[] {
  if (category === 'All') return CUSTOM_SHAPE_PRESETS;
  return CUSTOM_SHAPE_PRESETS.filter((s) => s.category === category);
}
