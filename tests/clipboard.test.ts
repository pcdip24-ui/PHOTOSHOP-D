import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySelectionCutOnBuffer,
  extractSelectionPixels,
  hasComplexLayerTransform,
  hasVisiblePixelsInSelection,
} from '../src/engine/clipboard';
import { createRectSelection } from '../src/engine/selection';
import { PixelBuffer } from '../src/engine/types';

function makeSolidBuf(w: number, h: number, r = 255, g = 0, b = 0, a = 255): PixelBuffer {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { width: w, height: h, data };
}

test('extractSelectionPixels detects empty active layer without false positive', () => {
  const empty = makeSolidBuf(20, 20, 0, 0, 0, 0);
  const sel = createRectSelection(20, 20, 2, 2, 10, 10, 'replace', null);
  assert.equal(hasVisiblePixelsInSelection(empty, sel, 0, 0), false);
  const res = extractSelectionPixels(empty, sel, 0, 0);
  assert.equal(res.hasContent, false);
});

test('applySelectionCutOnBuffer cuts selected pixels and preserves unselected pixels with layer offset', () => {
  const buf = makeSolidBuf(20, 20, 20, 120, 220, 255);
  // Layer is offset by (+5, +4); selection in doc space is x=7..11, y=6..9 => local x=2..6, y=2..5
  const sel = createRectSelection(30, 30, 7, 6, 5, 4, 'replace', null);
  const { copied, remaining, hasContent } = applySelectionCutOnBuffer(buf, sel, 5, 4);
  assert.equal(hasContent, true);

  // Inside local (2, 2): copied should be opaque, remaining should be transparent
  const insideIdx = (2 * 20 + 2) * 4;
  assert.equal(copied.data[insideIdx + 3], 255);
  assert.equal(copied.data[insideIdx], 20);
  assert.equal(remaining.data[insideIdx + 3], 0);

  // Outside selection local (0, 0): copied should be transparent, remaining should be opaque
  assert.equal(copied.data[3], 0);
  assert.equal(remaining.data[3], 255);
});

test('applySelectionCutOnBuffer cuts entire buffer when selection is null', () => {
  const buf = makeSolidBuf(10, 10, 10, 20, 30, 255);
  const { copied, remaining, hasContent } = applySelectionCutOnBuffer(buf, null, 0, 0);
  assert.equal(hasContent, true);
  assert.equal(copied.data[3], 255);
  assert.equal(remaining.data[3], 0);
});

test('hasComplexLayerTransform distinguishes translation from rotation/scale/flip', () => {
  assert.equal(
    hasComplexLayerTransform({ x: 40, y: -15, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipH: false, flipV: false }),
    false
  );
  assert.equal(
    hasComplexLayerTransform({ x: 0, y: 0, scaleX: 1.5, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipH: false, flipV: false }),
    true
  );
  assert.equal(
    hasComplexLayerTransform({ x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 15, skewX: 0, skewY: 0, flipH: false, flipV: false }),
    true
  );
});
