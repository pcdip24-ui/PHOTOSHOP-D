import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeScrubDragDelta,
  computeScrubbedValue,
  computeWheelScrubValue,
  formatScrubValue,
  getStepPrecision,
} from '../src/engine/scrub';

test('vertical up/down and horizontal left/right scrubbing directions match Photoshop', () => {
  // Up increases, down decreases
  assert.ok(computeScrubDragDelta(0, -20) > 0);
  assert.ok(computeScrubDragDelta(0, 20) < 0);
  // Right increases, left decreases
  assert.ok(computeScrubDragDelta(20, 0) > 0);
  assert.ok(computeScrubDragDelta(-20, 0) < 0);
});

test('computeScrubbedValue clamps accurately and supports Shift (10x) and Alt (0.1x)', () => {
  assert.equal(computeScrubbedValue({ startValue: 50, dx: 0, dy: -20, min: 0, max: 100, step: 1 }), 60);
  assert.equal(computeScrubbedValue({ startValue: 50, dx: 0, dy: 20, min: 0, max: 100, step: 1 }), 40);
  assert.equal(computeScrubbedValue({ startValue: 50, dx: 0, dy: -200, min: 0, max: 100, step: 1 }), 100);
  assert.equal(computeScrubbedValue({ startValue: 50, dx: 0, dy: 200, min: 0, max: 100, step: 1 }), 0);

  // Shift accelerates 10x
  assert.equal(
    computeScrubbedValue({ startValue: 0, dx: 0, dy: -2, min: -100, max: 100, step: 1, shiftKey: true }),
    10
  );

  // Alt gives fine 0.1x precision
  assert.equal(
    computeScrubbedValue({ startValue: 50, dx: 0, dy: -20, min: 0, max: 100, step: 1, altKey: true }),
    51
  );

  // Works for 0..300% or negative-to-positive Warp Text ranges
  assert.equal(
    computeScrubbedValue({ startValue: 100, dx: 0, dy: -100, min: 0, max: 300, step: 1 }),
    150
  );
  assert.equal(
    computeScrubbedValue({ startValue: -20, dx: 0, dy: 40, min: -100, max: 100, step: 1 }),
    -40
  );
});

test('decimal step precision and formatting avoid floating-point drift', () => {
  assert.equal(getStepPrecision(1), 0);
  assert.equal(getStepPrecision(0.1), 1);
  assert.equal(getStepPrecision(0.05), 2);

  const val = computeScrubbedValue({ startValue: 1.2, dx: 0, dy: -6, min: 0.1, max: 5, step: 0.1 });
  assert.equal(val, 1.5);
  assert.equal(formatScrubValue(val, 0.1), '1.5');
});

test('computeWheelScrubValue matches Photoshop mouse wheel up/down, Shift 10x, Alt fine, and adaptive brush size', () => {
  // Wheel up (deltaY < 0) increases, wheel down (deltaY > 0) decreases
  assert.equal(computeWheelScrubValue({ currentValue: 50, deltaY: -100, min: 0, max: 100, step: 1 }), 51);
  assert.equal(computeWheelScrubValue({ currentValue: 50, deltaY: 100, min: 0, max: 100, step: 1 }), 49);
  assert.equal(computeWheelScrubValue({ currentValue: 100, deltaY: -100, min: 0, max: 100, step: 1 }), 100);
  assert.equal(computeWheelScrubValue({ currentValue: 0, deltaY: 100, min: 0, max: 100, step: 1 }), 0);

  // Shift + Wheel => 10x faster step
  assert.equal(computeWheelScrubValue({ currentValue: 50, deltaY: -100, min: 0, max: 100, step: 1, shiftKey: true }), 60);
  assert.equal(computeWheelScrubValue({ currentValue: 50, deltaY: 100, min: 0, max: 100, step: 1, shiftKey: true }), 40);

  // Adaptive scaling for huge brush size ranges (1..5000px)
  assert.equal(computeWheelScrubValue({ currentValue: 12, deltaY: -100, min: 1, max: 5000, step: 1 }), 13);
  assert.equal(computeWheelScrubValue({ currentValue: 120, deltaY: -100, min: 1, max: 5000, step: 1 }), 125);
  assert.equal(computeWheelScrubValue({ currentValue: 120, deltaY: 100, min: 1, max: 5000, step: 1, altKey: true }), 119);

  // Decimal precision Alt + Wheel
  assert.equal(computeWheelScrubValue({ currentValue: 1.2, deltaY: -100, min: 0.1, max: 5, step: 0.1, altKey: true }), 1.21);
});

