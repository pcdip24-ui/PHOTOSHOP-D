import { computeScrubbedValue, computeWheelScrubValue, formatScrubValue } from '../engine/scrub';

const DRAG_THRESHOLD_PX = 2;

function setReactInputValue(input: HTMLInputElement, value: string, emitChange = false): void {
  const proto = HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(input, value);
  } else {
    input.value = value;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  if (emitChange) {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function parseInputBounds(input: HTMLInputElement): {
  min?: number;
  max?: number;
  step: number;
  adaptiveScale: boolean;
} {
  const attrMin = input.dataset.scrubMin ?? input.getAttribute('min');
  const attrMax = input.dataset.scrubMax ?? input.getAttribute('max');
  const attrStep = input.dataset.scrubStep ?? input.getAttribute('step');

  const min = attrMin !== null && attrMin !== '' && Number.isFinite(Number(attrMin)) ? Number(attrMin) : undefined;
  const max = attrMax !== null && attrMax !== '' && Number.isFinite(Number(attrMax)) ? Number(attrMax) : undefined;
  const parsedStep = attrStep !== null && attrStep !== '' && attrStep !== 'any' ? Number(attrStep) : 1;
  const step = Number.isFinite(parsedStep) && parsedStep > 0 ? parsedStep : 1;

  // Non-linear sliders (like Brush Size 1..5000px) may attach a custom attribute or large span
  const adaptiveScale = input.dataset.scrubAdaptive !== 'false';
  return { min, max, step, adaptiveScale };
}

function parseNumericValue(input: HTMLInputElement): number {
  const raw = input.value.replace(/[^0-9.\-]/g, '');
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function isScrubLabelText(el: HTMLElement): boolean {
  const text = (el.textContent ?? '').trim();
  if (!text || text.length > 28) return false;
  // Numeric/percent/unit readouts like "100%", "200%", "-50%", "12px", "90°", "1.2", "50"
  if (/^[+\-]?\d+(?:\.\d+)?\s*(?:%|px|pt|mm|cm|in|°|deg|sp)?$/i.test(text)) return true;
  // Unit-only suffixes like "px", "%", "°", "S%", "∠", "SkX"
  if (/^(?:%|px|pt|mm|cm|in|°|deg|S%|∠|SkX|X|Y|W|H)$/i.test(text)) return true;
  // Labels ending with colon ("Bend:", "Opacity:", "Size:", "Hard:", "Flow:", etc.)
  if (/:$/.test(text)) return true;
  // Compact Photoshop option labels paired with a single range slider or number input
  if (/^(Opacity|Op|Fill|Hard|Hardness|Flow|Size|Brush Size|Smooth|Feather|Tol|Tolerance|Strength|Amount|Amt|Bend|Angle|Distance|Spread|Choke|Soften|Blur|Depth|Scale|Radius|Sides|Spacing|Stroke|Line|Kerning|Tracking|Leading|Density|Pressure|Threshold|Wavelength|Amplitude|Levels|Cell Size|Distortion|Horizontal|Vertical|Midpoint|Exposure|Gamma|Contrast|Brightness|Hue|Saturation|Lightness|Vibrance|Clarity|Dehaze|Temperature|Tint|Highlights|Shadows|Noise|Quality|Speed|Fade|Jitter|Count|Scatter)$/i.test(text)) {
    return true;
  }
  return false;
}

function isInteractiveControl(el: HTMLElement): boolean {
  const tag = el.tagName;
  return tag === 'BUTTON' || tag === 'A' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'INPUT' || el.isContentEditable;
}

/**
 * Resolves the target <input> for a pointerDown / wheel event on:
 * - any enabled <input type="number">
 * - any input with data-scrub="true"
 * - any <input type="range"> (when allowRange is true — used for scroll wheel)
 * - any label/span readout paired with a single range slider or scrubbable number input
 */
function resolveScrubTarget(rawTarget: EventTarget | null, allowRange = false): HTMLInputElement | null {
  if (!(rawTarget instanceof HTMLElement)) return null;
  if (rawTarget.closest('[data-scrub-disabled="true"]')) return null;

  // 1. Direct target on an <input type="number">, [data-scrub="true"], or (for wheel) <input type="range">
  if (rawTarget instanceof HTMLInputElement) {
    if (rawTarget.disabled || rawTarget.readOnly) return null;
    if (rawTarget.type === 'number' || rawTarget.dataset.scrub === 'true') {
      return rawTarget;
    }
    if (allowRange && rawTarget.type === 'range') {
      return rawTarget;
    }
    return null;
  }

  // Never hijack clicks/scrolls on buttons, selects, textareas, links, checkboxes, radios
  if (isInteractiveControl(rawTarget) || rawTarget.closest('button, a, select, textarea, [role="button"], [role="option"]')) {
    return null;
  }

  // 2. Explicit [data-scrub-for="selectorOrId"]
  const explicit = rawTarget.closest('[data-scrub-for]') as HTMLElement | null;
  if (explicit?.dataset.scrubFor) {
    const found = document.getElementById(explicit.dataset.scrubFor) as HTMLInputElement | null;
    if (found && !found.disabled && !found.readOnly) return found;
  }

  // 3. Click/drag/wheel on a label or numeric badge next to a single range or number input
  const tag = rawTarget.tagName;
  if (tag !== 'SPAN' && tag !== 'LABEL') return null;
  if (!isScrubLabelText(rawTarget)) return null;

  const findSingleControl = (container: HTMLElement | null): HTMLInputElement | null => {
    if (!container) return null;
    // Prefer a linked scrubbable text/number input inside the same immediate wrapper (e.g. BrushSizePxInput "px")
    const numInputs = Array.from(
      container.querySelectorAll('input[type="number"], input[data-scrub="true"]')
    ).filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && !el.disabled && !el.readOnly);
    if (numInputs.length === 1) return numInputs[0];

    const rangeInputs = Array.from(container.querySelectorAll('input[type="range"]')).filter(
      (el): el is HTMLInputElement => el instanceof HTMLInputElement && !el.disabled && !el.readOnly
    );
    if (rangeInputs.length === 1) return rangeInputs[0];
    return null;
  };

  // Immediate parent first (e.g., <div><span>Opacity</span><input type="range"/><span>100%</span></div>)
  const immediate = findSingleControl(rawTarget.parentElement);
  if (immediate) return immediate;

  // One level up for stacked layouts (e.g., FilterModal/WarpTextModal: <div><div><span>Radius</span><span>5px</span></div><input type="range"/></div>)
  const parent = rawTarget.parentElement;
  if (parent && parent.parentElement) {
    const grand = parent.parentElement;
    // Guard against matching an entire modal or toolbar
    const rangeCount = grand.querySelectorAll('input[type="range"]').length;
    const numCount = grand.querySelectorAll('input[type="number"], input[data-scrub="true"]').length;
    if (rangeCount <= 1 && numCount <= 1) {
      return findSingleControl(grand);
    }
  }

  return null;
}

/**
 * Installs a global, zero-overhead, rAF-throttled Adobe Photoshop Scrubby Controls
 * + Mouse Wheel controller across all tools, panels, and modals:
 *  - Drag Up / Right => Increase, Drag Down / Left => Decrease
 *  - Hover or Left-click on any %, px, label, numeric input, or slider + Scroll Wheel
 *    Up => Increase, Down => Decrease
 *  - Shift + Drag/Wheel => 10x fast step
 *  - Alt + Drag/Wheel => fine precision step
 *  - Plain click on a number input still focuses it for manual typing.
 */
export function installPhotoshopScrubbyController(): () => void {
  let active: {
    input: HTMLInputElement;
    pointerId: number;
    startX: number;
    startY: number;
    startValue: number;
    min?: number;
    max?: number;
    step: number;
    adaptiveScale: boolean;
    startedScrub: boolean;
    prevUserSelect: string;
    prevCursor: string;
    rafId: number | null;
    latestClientX: number;
    latestClientY: number;
    latestShift: boolean;
    latestAlt: boolean;
    lastWrittenValue: string;
    originEl: HTMLElement | null;
  } | null = null;

  let hoveredEl: HTMLElement | null = null;

  const updateHoverCursor = (target: EventTarget | null) => {
    if (active) return;
    const scrubTarget = resolveScrubTarget(target, false);
    const el = target instanceof HTMLElement ? target : null;
    if (hoveredEl && hoveredEl !== el) {
      if (hoveredEl.dataset.scrubHoverCursor === '1') {
        hoveredEl.style.cursor = '';
        delete hoveredEl.dataset.scrubHoverCursor;
      }
      hoveredEl = null;
    }
    if (scrubTarget && el) {
      // Only override cursor for labels/spans/inputs (not while user is typing in focused input)
      if (el instanceof HTMLInputElement && document.activeElement === el) {
        return;
      }
      if (!el.style.cursor) {
        el.style.cursor = 'ns-resize';
        el.dataset.scrubHoverCursor = '1';
        hoveredEl = el;
      }
    }
  };

  const applyPendingScrub = () => {
    if (!active) return;
    active.rafId = null;
    const nextNum = computeScrubbedValue({
      startValue: active.startValue,
      dx: active.latestClientX - active.startX,
      dy: active.latestClientY - active.startY,
      min: active.min,
      max: active.max,
      step: active.step,
      shiftKey: active.latestShift,
      altKey: active.latestAlt,
      adaptiveScale: active.adaptiveScale,
    });
    const nextStr = formatScrubValue(nextNum, active.step, active.latestAlt);
    if (nextStr === active.lastWrittenValue) return;
    active.lastWrittenValue = nextStr;
    setReactInputValue(active.input, nextStr, false);
  };

  const onPointerOver = (e: PointerEvent) => {
    updateHoverCursor(e.target);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const input = resolveScrubTarget(e.target, false);
    if (!input) return;

    // If user is already focused inside a number input editing text, keep normal text selection
    if (e.target === input && document.activeElement === input) {
      return;
    }

    const bounds = parseInputBounds(input);
    const startValue = parseNumericValue(input);
    active = {
      input,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startValue,
      min: bounds.min,
      max: bounds.max,
      step: bounds.step,
      adaptiveScale: bounds.adaptiveScale,
      startedScrub: false,
      prevUserSelect: document.body.style.userSelect,
      prevCursor: document.body.style.cursor,
      rafId: null,
      latestClientX: e.clientX,
      latestClientY: e.clientY,
      latestShift: e.shiftKey,
      latestAlt: e.altKey,
      lastWrittenValue: input.value,
      originEl: e.target instanceof HTMLElement ? e.target : null,
    };
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!active || e.pointerId !== active.pointerId) return;

    const dx = e.clientX - active.startX;
    const dy = e.clientY - active.startY;
    if (!active.startedScrub) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      active.startedScrub = true;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'ns-resize';
      active.input.blur();
      active.input.dataset.scrubbing = 'true';
    }

    e.preventDefault();
    active.latestClientX = e.clientX;
    active.latestClientY = e.clientY;
    active.latestShift = e.shiftKey;
    active.latestAlt = e.altKey;

    if (active.rafId === null) {
      active.rafId = window.requestAnimationFrame(applyPendingScrub);
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey) return; // preserve browser/canvas pinch-zoom
    if (e.deltaY === 0) return;

    // 1. Left-click + scroll wheel on an active scrub target
    let input: HTMLInputElement | null = active ? active.input : null;
    // 2. Otherwise hover + scroll wheel over any %, px, label, numeric input, or slider
    if (!input) {
      input = resolveScrubTarget(e.target, true);
    }
    if (!input) return;

    e.preventDefault();
    e.stopPropagation();

    const bounds = parseInputBounds(input);
    const currentValue = parseNumericValue(input);
    // For non-linear brush size slider (0..1000 paired with BrushSizePxInput), bump smoothly
    const isLargeRangeSlider = input.type === 'range' && bounds.min === 0 && bounds.max === 1000 && bounds.step === 1;
    const effStep = isLargeRangeSlider ? 12 : bounds.step;

    const nextNum = computeWheelScrubValue({
      currentValue,
      deltaY: e.deltaY,
      min: bounds.min,
      max: bounds.max,
      step: effStep,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      adaptiveScale: isLargeRangeSlider ? false : bounds.adaptiveScale,
    });
    const nextStr = formatScrubValue(nextNum, effStep, e.altKey && (effStep < 1));
    if (nextStr === input.value) return;

    setReactInputValue(input, nextStr, true);

    // Keep active drag session in sync so releasing the left button doesn't snap back
    if (active && active.input === input) {
      active.startValue = nextNum;
      active.startX = e.clientX;
      active.startY = e.clientY;
      active.lastWrittenValue = nextStr;
    }
  };

  const finishScrub = (e?: PointerEvent) => {
    if (!active) return;
    if (e && e.pointerId !== active.pointerId) return;

    const session = active;
    active = null;

    if (session.rafId !== null) {
      window.cancelAnimationFrame(session.rafId);
      session.rafId = null;
      if (session.startedScrub) {
        const nextNum = computeScrubbedValue({
          startValue: session.startValue,
          dx: session.latestClientX - session.startX,
          dy: session.latestClientY - session.startY,
          min: session.min,
          max: session.max,
          step: session.step,
          shiftKey: session.latestShift,
          altKey: session.latestAlt,
          adaptiveScale: session.adaptiveScale,
        });
        const nextStr = formatScrubValue(nextNum, session.step, session.latestAlt);
        setReactInputValue(session.input, nextStr, true);
      }
    } else if (session.startedScrub) {
      session.input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    if (session.startedScrub) {
      document.body.style.userSelect = session.prevUserSelect;
      document.body.style.cursor = session.prevCursor;
      delete session.input.dataset.scrubbing;
      // Suppress synthetic click focus right after finishing a drag on the input itself
      if (session.originEl === session.input) {
        const preventClick = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        window.addEventListener('click', preventClick, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', preventClick, { capture: true }), 80);
      }
    }
  };

  const onWindowBlur = () => finishScrub();

  document.addEventListener('pointerover', onPointerOver, { passive: true });
  document.addEventListener('pointerdown', onPointerDown, { capture: true });
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('wheel', onWheel, { passive: false, capture: true });
  window.addEventListener('pointerup', finishScrub);
  window.addEventListener('pointercancel', finishScrub);
  window.addEventListener('blur', onWindowBlur);

  return () => {
    document.removeEventListener('pointerover', onPointerOver);
    document.removeEventListener('pointerdown', onPointerDown, { capture: true });
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('wheel', onWheel, { capture: true });
    window.removeEventListener('pointerup', finishScrub);
    window.removeEventListener('pointercancel', finishScrub);
    window.removeEventListener('blur', onWindowBlur);
  };
}
