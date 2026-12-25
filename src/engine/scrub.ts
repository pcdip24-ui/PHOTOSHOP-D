export interface ScrubValueOptions {
  startValue: number;
  dx: number;
  dy: number;
  min?: number;
  max?: number;
  step?: number;
  shiftKey?: boolean;
  altKey?: boolean;
  /** Optional sensitivity override (pixels required per 1 step unit). */
  pixelsPerStep?: number;
  /** Enable logarithmic acceleration for huge ranges like brush size (1..5000px). */
  adaptiveScale?: boolean;
}

/**
 * Counts decimal places in a step value (e.g. 0.1 -> 1, 0.05 -> 2, 1 -> 0).
 */
export function getStepPrecision(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const str = String(step);
  if (str.includes('e-')) {
    const exp = Number(str.split('e-')[1]);
    return Number.isFinite(exp) ? exp : 2;
  }
  const dot = str.indexOf('.');
  return dot === -1 ? 0 : str.length - dot - 1;
}

/**
 * Computes combined drag delta for both Adobe Photoshop horizontal scrubbing
 * (right = +, left = -) and vertical up/down scrubbing (up = +, down = -).
 */
export function computeScrubDragDelta(dx: number, dy: number): number {
  return dx - dy;
}

/**
 * Computes a smart base step magnitude for a numeric range so scrubbing feels
 * natural whether the control is 0..100%, -100..100%, 0.1..5 line height,
 * or 1..5000 px brush size.
 */
export function computeEffectiveScrubStep(
  step: number,
  min?: number,
  max?: number,
  startValue?: number,
  adaptiveScale = false
): number {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  if (adaptiveScale && startValue !== undefined) {
    const span = min !== undefined && max !== undefined && max > min ? max - min : 0;
    if (span >= 1000) {
      const absVal = Math.abs(startValue);
      if (absVal >= 1000) return Math.max(safeStep, 20);
      if (absVal >= 300) return Math.max(safeStep, 6);
      if (absVal >= 100) return Math.max(safeStep, 3);
      if (absVal >= 30) return Math.max(safeStep, 1.5);
    }
  }
  return safeStep;
}

/**
 * Computes the next scrubbed numeric value clamped to [min, max] and rounded
 * cleanly to avoid floating-point drift.
 */
export function computeScrubbedValue(opts: ScrubValueOptions): number {
  const {
    startValue,
    dx,
    dy,
    min,
    max,
    step = 1,
    shiftKey = false,
    altKey = false,
    pixelsPerStep,
    adaptiveScale = true,
  } = opts;

  const baseStep = Number.isFinite(step) && step > 0 ? step : 1;
  const effStep = computeEffectiveScrubStep(baseStep, min, max, startValue, adaptiveScale);
  const modifier = shiftKey ? 10 : altKey ? 0.1 : 1;
  const span = min !== undefined && max !== undefined && max > min ? max - min : 200;

  // Responsive feel: small ranges feel crisp (~1 step per 2px), huge ranges glide effortlessly
  const pxPerUnit =
    pixelsPerStep ??
    (span <= 10 ? 2 : span <= 500 ? 2 : 1.5);

  const deltaPx = computeScrubDragDelta(dx, dy);
  const rawSteps = deltaPx / pxPerUnit;
  let next = startValue + rawSteps * effStep * modifier;

  // Snap to step grid only when not fine-scrubbing with Alt
  if (altKey) {
    const finePrecision = Math.min(3, Math.max(1, getStepPrecision(baseStep) + 1));
    const pow = Math.pow(10, finePrecision);
    next = Math.round(next * pow) / pow;
  } else {
    const precision = getStepPrecision(baseStep);
    if (precision === 0) {
      next = Math.round(next / baseStep) * baseStep;
    } else {
      const pow = Math.pow(10, precision);
      next = Math.round(next * pow) / pow;
    }
  }

  if (min !== undefined && Number.isFinite(min)) next = Math.max(min, next);
  if (max !== undefined && Number.isFinite(max)) next = Math.min(max, next);

  // Strip IEEE-754 trailing noise
  const outPrecision = altKey ? Math.min(3, Math.max(1, getStepPrecision(baseStep) + 1)) : getStepPrecision(baseStep);
  const factor = Math.pow(10, outPrecision);
  return Math.round(next * factor) / factor;
}

/**
 * Formats a scrubbed value cleanly matching its step precision.
 */
export function formatScrubValue(value: number, step = 1, altKey = false): string {
  if (!Number.isFinite(value)) return '0';
  const prec = altKey ? Math.min(3, Math.max(1, getStepPrecision(step) + 1)) : getStepPrecision(step);
  if (prec === 0) return String(Math.round(value));
  return String(Number(value.toFixed(prec)));
}

export interface WheelScrubOptions {
  currentValue: number;
  /** Positive deltaY = wheel down (decrease), negative deltaY = wheel up (increase). */
  deltaY: number;
  min?: number;
  max?: number;
  step?: number;
  shiftKey?: boolean;
  altKey?: boolean;
  adaptiveScale?: boolean;
}

/**
 * Computes the next numeric value for a Photoshop-style mouse wheel notch over
 * a numeric readout (e.g. 100%, 100px), label, number input, or range slider.
 *  - Wheel UP (deltaY < 0) => Increase
 *  - Wheel DOWN (deltaY > 0) => Decrease
 *  - Shift + Wheel => 10x fast step
 *  - Alt + Wheel => fine precision step
 */
export function computeWheelScrubValue(opts: WheelScrubOptions): number {
  const {
    currentValue,
    deltaY,
    min,
    max,
    step = 1,
    shiftKey = false,
    altKey = false,
    adaptiveScale = true,
  } = opts;

  if (!Number.isFinite(deltaY) || deltaY === 0) return currentValue;
  const dir = deltaY < 0 ? 1 : -1;
  const baseStep = Number.isFinite(step) && step > 0 ? step : 1;
  const basePrec = getStepPrecision(baseStep);

  let notchStep = baseStep;
  const span = min !== undefined && max !== undefined && max > min ? max - min : 0;

  if (adaptiveScale && span >= 1000 && !altKey) {
    const absVal = Math.abs(currentValue);
    if (absVal >= 1000) notchStep = Math.max(baseStep, 25);
    else if (absVal >= 300) notchStep = Math.max(baseStep, 10);
    else if (absVal >= 100) notchStep = Math.max(baseStep, 5);
    else if (absVal >= 30) notchStep = Math.max(baseStep, 2);
    else notchStep = baseStep;
  }

  let delta: number;
  if (shiftKey) {
    delta = notchStep * 10;
  } else if (altKey) {
    // Allow fractional precision when base step has decimals; otherwise stay at crisp 1 unit
    delta = basePrec > 0 ? Math.max(0.01, baseStep * 0.1) : Math.max(baseStep, 1);
  } else {
    delta = notchStep;
  }

  let next = currentValue + dir * delta;
  if (min !== undefined && Number.isFinite(min)) next = Math.max(min, next);
  if (max !== undefined && Number.isFinite(max)) next = Math.min(max, next);

  const outPrec = altKey && basePrec > 0 ? Math.min(3, basePrec + 1) : basePrec;
  const factor = Math.pow(10, outPrec);
  return Math.round(next * factor) / factor;
}

