export type DimensionUnit = 'px' | 'in' | 'cm' | 'mm' | 'ft';

export const DIMENSION_UNITS: Array<{ id: DimensionUnit; label: string; short: string }> = [
  { id: 'px', label: 'Pixels', short: 'px' },
  { id: 'in', label: 'Inches', short: 'in' },
  { id: 'cm', label: 'Centimeters', short: 'cm' },
  { id: 'mm', label: 'Millimeters', short: 'mm' },
  { id: 'ft', label: 'Feet', short: 'ft' },
];

export const MAX_CANVAS_DIMENSION_PX = 8000;
export const MIN_CANVAS_DIMENSION_PX = 16;

export function toPixels(value: number, unit: DimensionUnit, dpi: number): number {
  const safeVal = Number.isFinite(value) ? Math.max(0, value) : 0;
  const safeDpi = Math.max(1, Number.isFinite(dpi) ? dpi : 72);
  switch (unit) {
    case 'px':
      return safeVal;
    case 'in':
      return safeVal * safeDpi;
    case 'cm':
      return (safeVal / 2.54) * safeDpi;
    case 'mm':
      return (safeVal / 25.4) * safeDpi;
    case 'ft':
      return safeVal * 12 * safeDpi;
  }
}

export function fromPixels(px: number, unit: DimensionUnit, dpi: number): number {
  const safePx = Number.isFinite(px) ? Math.max(0, px) : 0;
  const safeDpi = Math.max(1, Number.isFinite(dpi) ? dpi : 72);
  switch (unit) {
    case 'px':
      return Math.round(safePx);
    case 'in':
      return Number((safePx / safeDpi).toFixed(3));
    case 'cm':
      return Number(((safePx / safeDpi) * 2.54).toFixed(2));
    case 'mm':
      return Number(((safePx / safeDpi) * 25.4).toFixed(1));
    case 'ft':
      return Number((safePx / safeDpi / 12).toFixed(3));
  }
}

export function convertUnitValue(
  value: number,
  fromUnit: DimensionUnit,
  toUnit: DimensionUnit,
  dpi: number
): number {
  if (fromUnit === toUnit) return value;
  const px = toPixels(value, fromUnit, dpi);
  return fromPixels(px, toUnit, dpi);
}

export function clampCanvasPixels(px: number): number {
  return Math.max(MIN_CANVAS_DIMENSION_PX, Math.min(MAX_CANVAS_DIMENSION_PX, Math.round(px)));
}
