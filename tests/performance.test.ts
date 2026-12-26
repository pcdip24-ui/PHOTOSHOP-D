import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPolygonSelection,
  createRectSelection,
  expandOrContractSelection,
  featherSelection,
  isRectangularSelection,
  magicWandSelect,
} from '../src/engine/selection';
import { applyContentAwareFillSelection } from '../src/engine/retouching';
import { createPixelBuffer, compositeLayersHeadless, defaultTransform } from '../src/engine/compositor';
import { DEFAULT_PREFERENCES, detectLowEndDevice } from '../src/engine/storage';
import { DocumentState } from '../src/engine/types';

test('Scanline createPolygonSelection accurately fills convex/concave polygons and tracks tight bounds quickly on 2000x2000', () => {
  const pts = [
    { x: 500, y: 400 },
    { x: 1100, y: 400 },
    { x: 850, y: 700 },
    { x: 1150, y: 1000 },
    { x: 450, y: 950 },
  ];
  const t0 = performance.now();
  const sel = createPolygonSelection(2000, 2000, pts, 'replace');
  const elapsed = performance.now() - t0;

  assert.ok(sel.bounds !== null);
  assert.ok(sel.bounds.x >= 450 && sel.bounds.x <= 460);
  assert.ok(sel.bounds.y >= 400 && sel.bounds.y <= 410);
  // Center inside polygon
  assert.equal(sel.data[700 * 2000 + 650], 255);
  // Point clearly outside (left margin)
  assert.equal(sel.data[700 * 2000 + 100], 0);
  // Concave notch on right edge should remain outside
  assert.equal(sel.data[700 * 2000 + 1050], 0);
  assert.ok(elapsed < 120, `createPolygonSelection took too long: ${elapsed.toFixed(1)}ms`);
});

test('Bounded featherSelection and expandOrContractSelection run cleanly and fast on large 2000x2000 canvas', () => {
  const base = createRectSelection(2000, 2000, 800, 800, 200, 200, 'replace');
  assert.equal(isRectangularSelection(base), true);

  const t0 = performance.now();
  const feathered = featherSelection(base, 12);
  const featherMs = performance.now() - t0;

  assert.ok(feathered.bounds !== null);
  assert.ok(feathered.bounds.x < 800 && feathered.bounds.width > 200);
  assert.equal(feathered.data[900 * 2000 + 900], 255);
  assert.ok(feathered.data[800 * 2000 + 794] > 0 && feathered.data[800 * 2000 + 794] < 255);
  assert.ok(featherMs < 80, `featherSelection took ${featherMs.toFixed(1)}ms on 2000x2000`);

  const t1 = performance.now();
  const expanded = expandOrContractSelection(base, 10);
  const expandMs = performance.now() - t1;
  assert.ok(expanded.bounds !== null);
  assert.equal(expanded.bounds.x, 790);
  assert.equal(expanded.bounds.width, 221);
  assert.ok(expandMs < 80, `expandOrContractSelection took ${expandMs.toFixed(1)}ms`);

  const contracted = expandOrContractSelection(base, -15);
  assert.ok(contracted.bounds !== null);
  assert.equal(contracted.bounds.x, 815);
  assert.equal(contracted.bounds.width, 171);
});

test('Scanline magicWandSelect isolates contiguous regions accurately with tight bounds and high speed', () => {
  const w = 1400;
  const h = 1000;
  const buf = createPixelBuffer(w, h, '#ffffff');
  // Paint two separate red squares
  for (let y = 100; y < 300; y++) {
    for (let x = 100; x < 300; x++) {
      const i = (y * w + x) * 4;
      buf.data[i] = 220;
      buf.data[i + 1] = 30;
      buf.data[i + 2] = 30;
    }
  }
  for (let y = 600; y < 800; y++) {
    for (let x = 900; x < 1100; x++) {
      const i = (y * w + x) * 4;
      buf.data[i] = 220;
      buf.data[i + 1] = 30;
      buf.data[i + 2] = 30;
    }
  }

  const t0 = performance.now();
  const contiguous = magicWandSelect(buf, 200, 200, 24, true, 'replace');
  const wandMs = performance.now() - t0;

  assert.deepEqual(contiguous.bounds, { x: 100, y: 100, width: 200, height: 200 });
  assert.equal(contiguous.data[200 * w + 200], 255);
  assert.equal(contiguous.data[700 * w + 1000], 0);
  assert.ok(wandMs < 100, `magicWandSelect took ${wandMs.toFixed(1)}ms`);

  const global = magicWandSelect(buf, 200, 200, 24, false, 'replace');
  assert.equal(global.data[700 * w + 1000], 255);
  assert.deepEqual(global.bounds, { x: 100, y: 100, width: 1000, height: 700 });
});

test('applyContentAwareFillSelection heals masked spot cleanly without touching outer border', () => {
  const buf = createPixelBuffer(120, 120, '#3070b0');
  // Paint bright white defect patch in center
  for (let y = 50; y < 70; y++) {
    for (let x = 50; x < 70; x++) {
      const i = (y * 120 + x) * 4;
      buf.data[i] = 255;
      buf.data[i + 1] = 255;
      buf.data[i + 2] = 255;
    }
  }
  const sel = createRectSelection(120, 120, 50, 50, 20, 20, 'replace');
  const healed = applyContentAwareFillSelection(buf, sel);
  const centerIdx = (60 * 120 + 60) * 4;
  // Healed center should converge close to #3070b0 (R ~ 48, G ~ 112, B ~ 176)
  assert.ok(healed.data[centerIdx] < 80);
  assert.ok(healed.data[centerIdx + 2] > 140);
  // Outer pixel stays intact
  assert.equal(healed.data[0], buf.data[0]);
});

test('detectLowEndDevice respects explicit Low-End and High-Quality preference modes', () => {
  const lowEndPrefs = {
    ...DEFAULT_PREFERENCES,
    performance: { ...DEFAULT_PREFERENCES.performance, performanceMode: 'low-end' as const },
  };
  assert.equal(detectLowEndDevice(lowEndPrefs), true);

  const highQualityPrefs = {
    ...DEFAULT_PREFERENCES,
    performance: { ...DEFAULT_PREFERENCES.performance, performanceMode: 'high-quality' as const },
  };
  assert.equal(detectLowEndDevice(highQualityPrefs), false);
});

test('compositeLayersHeadless renders multi-layer document with shape & pixel layer cleanly', () => {
  const bg = createPixelBuffer(100, 100, '#ffffff');
  const overlay = createPixelBuffer(40, 40, '#ff0000');
  const doc: DocumentState = {
    id: 'perf_doc',
    name: 'Perf',
    width: 100,
    height: 100,
    dpi: 72,
    colorMode: 'RGB',
    colorProfile: 'sRGB',
    savedSelections: [],
    createdAt: Date.now(),
    layers: [
      {
        id: 'l1',
        name: 'Background',
        type: 'pixel',
        visible: true,
        locked: false,
        opacity: 100,
        fillOpacity: 100,
        blendMode: 'normal',
        parentId: null,
        clippingMask: false,
        transform: defaultTransform(),
        pixels: bg,
        styles: {},
      },
      {
        id: 'l2',
        name: 'Overlay',
        type: 'pixel',
        visible: true,
        locked: false,
        opacity: 100,
        fillOpacity: 100,
        blendMode: 'normal',
        parentId: null,
        clippingMask: false,
        transform: { ...defaultTransform(), x: 20, y: 20 },
        pixels: overlay,
        styles: {},
      },
    ],
    activeLayerId: 'l2',
    selection: null,
    lastSelection: null,
    paths: [],
    activePathId: null,
    guides: [],
    slices: [],
    zoom: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    history: [],
    historyIndex: -1,
    dirty: false,
    softProofing: false,
    updatedAt: Date.now(),
  };
  const out = compositeLayersHeadless(doc.width, doc.height, doc.layers);
  const redIdx = (30 * 100 + 30) * 4;
  const whiteIdx = (5 * 100 + 5) * 4;
  assert.equal(out.data[redIdx], 255);
  assert.equal(out.data[redIdx + 1], 0);
  assert.equal(out.data[whiteIdx], 255);
  assert.equal(out.data[whiteIdx + 1], 255);
});
