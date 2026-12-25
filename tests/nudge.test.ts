import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accumulateNudgeDelta,
  canUseTranslationInvariantCache,
  computeLayerStylePadding,
  computeNudgeDelta,
  isArrowKey,
} from '../src/engine/nudge';
import { buildPhotoshopContextLayerList } from '../src/engine/compositor';
import { createRectSelection, createSelectAll, isFullCanvasSelection, isRectangularSelection } from '../src/engine/selection';
import { DocumentState, Layer } from '../src/engine/types';

function makeTextLayer(overrides: Partial<Layer> = {}): Layer {
  return {
    id: 'txt_1',
    name: 'Title',
    type: 'text',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: {
      x: 100,
      y: 200,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      flipH: false,
      flipV: false,
    },
    text: {
      text: 'HELLO WORLD',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 64,
      fontWeight: 700,
      italic: false,
      underline: false,
      letterSpacing: 2,
      lineHeight: 1.2,
      align: 'left',
      orientation: 'horizontal',
      color: '#FFFFFF',
    },
    styles: {
      dropShadow: { enabled: true, color: '#000000', opacity: 50, angle: 90, distance: 4, blur: 12 },
    },
    ...overrides,
  };
}

test('computeNudgeDelta maps all four arrow keys with 1px fine and 10px Shift steps', () => {
  assert.deepEqual(computeNudgeDelta('ArrowLeft', false), { dx: -1, dy: 0 });
  assert.deepEqual(computeNudgeDelta('ArrowRight', false), { dx: 1, dy: 0 });
  assert.deepEqual(computeNudgeDelta('ArrowUp', false), { dx: 0, dy: -1 });
  assert.deepEqual(computeNudgeDelta('ArrowDown', false), { dx: 0, dy: 1 });

  assert.deepEqual(computeNudgeDelta('ArrowLeft', true), { dx: -10, dy: 0 });
  assert.deepEqual(computeNudgeDelta('ArrowRight', true), { dx: 10, dy: 0 });
  assert.deepEqual(computeNudgeDelta('ArrowUp', true), { dx: 0, dy: -10 });
  assert.deepEqual(computeNudgeDelta('ArrowDown', true), { dx: 0, dy: 10 });

  assert.equal(computeNudgeDelta('Enter', false), null);
  assert.equal(computeNudgeDelta('a', true), null);
  assert.equal(isArrowKey('ArrowDown'), true);
  assert.equal(isArrowKey('KeyA'), false);
});

test('accumulateNudgeDelta combines repeated fine and fast steps accurately', () => {
  let total = { dx: 0, dy: 0 };
  total = accumulateNudgeDelta(total, computeNudgeDelta('ArrowDown', false)!);
  total = accumulateNudgeDelta(total, computeNudgeDelta('ArrowDown', true)!);
  total = accumulateNudgeDelta(total, computeNudgeDelta('ArrowRight', true)!);
  total = accumulateNudgeDelta(total, computeNudgeDelta('ArrowUp', false)!);
  total = accumulateNudgeDelta(total, computeNudgeDelta('ArrowLeft', false)!);
  assert.deepEqual(total, { dx: 9, dy: 10 });
});

test('canUseTranslationInvariantCache allows styled text and shapes but rejects doc-pinned masks/paths', () => {
  const txt = makeTextLayer();
  assert.equal(
    canUseTranslationInvariantCache(txt, {
      hasRasterMask: false,
      hasVectorMask: false,
      hasClipBase: false,
      needsUnderlying: false,
    }),
    true
  );

  // Masked / clipped / underlying-dependent layers stay document-pinned
  assert.equal(
    canUseTranslationInvariantCache(txt, {
      hasRasterMask: true,
      hasVectorMask: false,
      hasClipBase: false,
      needsUnderlying: false,
    }),
    false
  );
  assert.equal(
    canUseTranslationInvariantCache(txt, {
      hasRasterMask: false,
      hasVectorMask: true,
      hasClipBase: false,
      needsUnderlying: false,
    }),
    false
  );
  assert.equal(
    canUseTranslationInvariantCache(txt, {
      hasRasterMask: false,
      hasVectorMask: false,
      hasClipBase: true,
      needsUnderlying: false,
    }),
    false
  );
  assert.equal(
    canUseTranslationInvariantCache(txt, {
      hasRasterMask: false,
      hasVectorMask: false,
      hasClipBase: false,
      needsUnderlying: true,
    }),
    false
  );

  // Text on a vector path is pinned to document coordinates
  const pathText = makeTextLayer({ text: { ...txt.text!, pathId: 'path_1' } });
  assert.equal(
    canUseTranslationInvariantCache(pathText, {
      hasRasterMask: false,
      hasVectorMask: false,
      hasClipBase: false,
      needsUnderlying: false,
    }),
    false
  );
});

test('computeLayerStylePadding expands safely for drop shadows, strokes, and warped text', () => {
  const txt = makeTextLayer();
  const basePad = computeLayerStylePadding(txt);
  assert.ok(basePad >= 40, `Expected padding >= 40, got ${basePad}`);

  const warped = makeTextLayer({
    text: { ...txt.text!, warp: 'arc', fontSize: 100 },
    styles: {
      dropShadow: { enabled: true, color: '#000', opacity: 60, angle: 90, distance: 30, blur: 40 },
    },
  });
  const warpedPad = computeLayerStylePadding(warped);
  assert.ok(warpedPad >= 200, `Expected warped shadow padding >= 200, got ${warpedPad}`);
});

test('buildPhotoshopContextLayerList preserves overlapping layer order and deduplicates containing groups', () => {
  const outerGroup: Layer = makeTextLayer({ id: 'grp_outer', name: 'Outer Banner', type: 'group', text: undefined, parentId: null });
  const innerGroup: Layer = makeTextLayer({ id: 'grp_inner', name: 'Text Group', type: 'group', text: undefined, parentId: 'grp_outer' });
  const headline = makeTextLayer({ id: 'l_head', name: 'Headline', parentId: 'grp_inner' });
  const subtitle = makeTextLayer({ id: 'l_sub', name: 'Subtitle', parentId: 'grp_inner' });
  const bg = makeTextLayer({ id: 'l_bg', name: 'Background', type: 'pixel', text: undefined, parentId: null });
  const unrelatedGroup: Layer = makeTextLayer({ id: 'grp_other', name: 'Other Group', type: 'group', text: undefined, parentId: null });

  const doc = {
    id: 'doc_test',
    name: 'Test',
    width: 1000,
    height: 800,
    dpi: 72,
    colorMode: 'rgb',
    backgroundColor: '#000000',
    layers: [bg, outerGroup, innerGroup, subtitle, headline, unrelatedGroup],
    activeLayerId: headline.id,
    history: [],
    historyIndex: 0,
    guides: [],
    paths: [],
    savedSelections: [],
    selection: null,
    zoom: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    dirty: false,
  } as unknown as DocumentState;

  const result = buildPhotoshopContextLayerList(doc, [headline, subtitle, bg]);
  assert.deepEqual(result.layers.map((l) => l.name), ['Headline', 'Subtitle', 'Background']);
  assert.deepEqual(result.groups.map((g) => g.name), ['Text Group', 'Outer Banner']);
});

test('selection helpers accurately classify Ctrl+A Select All, rectangular marquee, and irregular masks', () => {
  const full = createSelectAll(60, 40);
  assert.equal(isFullCanvasSelection(full, 60, 40), true);
  assert.equal(isRectangularSelection(full), true);

  const marquee = createRectSelection(60, 40, 10, 5, 25, 20);
  assert.equal(isFullCanvasSelection(marquee, 60, 40), false);
  assert.equal(isRectangularSelection(marquee), true);

  // Punch a hole to make it irregular
  marquee.data[12 * 60 + 20] = 0;
  assert.equal(isRectangularSelection(marquee), false);
  assert.equal(isFullCanvasSelection(null, 60, 40), false);
});
