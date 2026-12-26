import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_ZOOM,
  MAX_ZOOM,
  MAX_SAFE_BACKING_CANVAS_DIM,
  RAM_TIER_CONFIGS,
  LARGE_FORMAT_PRESETS,
  classifyRamTier,
  selectOptimalTileSize,
  validateLargeFormatDocument,
  computePyramidLevel,
  getPyramidLevelScale,
  getPyramidLevelDimensions,
  computeFitZoomForViewport,
  computeFitSelectionViewport,
  computeVisibleWorldRect,
  getVisibleTilesForViewport,
  LargeFormatTileCache,
  planExportStrips,
  assessFormatExportFeasibility,
} from '../src/engine/largeFormatEngine';
import { computeAdaptivePreviewScale } from '../src/engine/performanceEngine';
import { createDocumentFromDimensions } from '../src/engine/templates';
import { DEFAULT_PREFERENCES } from '../src/engine/storage';
import { formatPhysicalDimensions, formatZoomPct, MAX_CANVAS_DIMENSION_PX } from '../src/engine/units';

test('large-format unit ceiling supports 100 ft @ 72 DPI without clamping', () => {
  assert.ok(MAX_CANVAS_DIMENSION_PX >= 86_400);
  const res = validateLargeFormatDocument(100, 20, 'ft', 72, 'CMYK');
  assert.equal(res.rawPixelWidth, 86_400);
  assert.equal(res.rawPixelHeight, 17_280);
  assert.equal(res.finalPixelWidth, 86_400);
  assert.equal(res.finalPixelHeight, 17_280);
  assert.equal(res.isClampedToMaxPx, false);
  assert.equal(res.isVirtualCanvas, true);
  assert.equal(res.virtualBgBytes, 0);
  assert.equal(res.singleCanvasExportSupported, false);
  assert.equal(res.workflow, 'strip-export');
  assert.ok(res.naiveFullLayerBytes > 5_000_000_000, 'naive BG would exceed 5 GB');
  assert.ok(res.previewWidth <= 4096 && res.previewHeight <= 4096);
  assert.ok(res.previewScale < 0.1, 'preview scale must drop below legacy 0.25 floor');
});

test('all 7 core large-format sizes validate cleanly and format physical labels', () => {
  const cases: Array<{ w: number; h: number; unit: 'in' | 'ft'; dpi: number; label: string }> = [
    { w: 24, h: 36, unit: 'in', dpi: 72, label: '24×36 in' },
    { w: 120, h: 120, unit: 'in', dpi: 72, label: '120×120 in' },
    { w: 240, h: 240, unit: 'in', dpi: 72, label: '240×240 in' },
    { w: 28, h: 20, unit: 'ft', dpi: 36, label: '28×20 ft' },
    { w: 30, h: 20, unit: 'ft', dpi: 36, label: '30×20 ft' },
    { w: 50, h: 20, unit: 'ft', dpi: 36, label: '50×20 ft' },
    { w: 100, h: 20, unit: 'ft', dpi: 72, label: '100×20 ft @ 72 DPI' },
  ];

  for (const c of cases) {
    const v = validateLargeFormatDocument(c.w, c.h, c.unit, c.dpi, 'RGB');
    assert.equal(v.isClampedToMaxPx, false, `${c.label} should not clamp`);
    assert.equal(v.exceedsMaxFeet, false, `${c.label} should stay within 100 ft`);
    assert.ok(v.previewWidth <= MAX_SAFE_BACKING_CANVAS_DIM, `${c.label} preview width too large`);
    assert.ok(v.previewHeight <= MAX_SAFE_BACKING_CANVAS_DIM, `${c.label} preview height too large`);
    const phys = formatPhysicalDimensions(v.finalPixelWidth, v.finalPixelHeight, v.dpi);
    assert.ok(phys.includes('ft') && phys.includes('in'), `unexpected physical label: ${phys}`);
  }
  assert.ok(LARGE_FORMAT_PRESETS.length >= 13);
});

test('createDocumentFromDimensions uses 0-byte virtual fill background for huge documents', () => {
  const huge = createDocumentFromDimensions('100x20 Banner', 86_400, 17_280, 72, '#ffffff', undefined, 'CMYK');
  assert.equal(huge.width, 86_400);
  assert.equal(huge.height, 17_280);
  assert.equal(huge.layers.length, 1);
  assert.equal(huge.layers[0].type, 'fill', 'background must be a virtual fill layer, not a 5.97 GB pixel buffer');
  assert.equal(huge.layers[0].pixels, undefined);

  const small = createDocumentFromDimensions('Small Doc', 1200, 800, 72, '#ffffff', undefined, 'RGB');
  assert.equal(small.layers[0].type, 'pixel');
  assert.ok(small.layers[0].pixels);
});

test('6-tier adaptive RAM classification and optimal tile size selection', () => {
  assert.equal(classifyRamTier(2, null), '2gb');
  assert.equal(classifyRamTier(4, null), '4gb');
  assert.equal(classifyRamTier(6, null), '6gb');
  assert.equal(classifyRamTier(8, null), '8gb');
  assert.equal(classifyRamTier(12, null), '12gb');
  assert.equal(classifyRamTier(16, null), '16gb');
  assert.equal(classifyRamTier(32, null), '16gb');

  assert.equal(selectOptimalTileSize('2gb', 'auto', 86_400, 17_280), 256);
  assert.equal(selectOptimalTileSize('4gb', 'auto', 86_400, 17_280), 256);
  assert.equal(selectOptimalTileSize('6gb', 'auto', 86_400, 17_280), 512);
  assert.equal(selectOptimalTileSize('16gb', 'auto', 86_400, 17_280), 1024);
  assert.equal(selectOptimalTileSize('2gb', 512, 86_400, 17_280), 512);

  const tiers = Object.keys(RAM_TIER_CONFIGS) as Array<keyof typeof RAM_TIER_CONFIGS>;
  assert.deepEqual(tiers, ['2gb', '4gb', '6gb', '8gb', '12gb', '16gb']);
});

test('computeAdaptivePreviewScale eliminates the old 0.25 floor and stays bounded <= 4096px', () => {
  const prefs = {
    ...DEFAULT_PREFERENCES,
    performance: {
      ...DEFAULT_PREFERENCES.performance,
      performanceMode: '8gb' as const,
    },
  };
  const s = computeAdaptivePreviewScale(86_400, 17_280, prefs);
  assert.ok(s >= MIN_ZOOM && s < 0.05, `expected scale < 0.05, got ${s}`);
  assert.ok(Math.round(86_400 * s) <= 3072);
  assert.ok(Math.round(17_280 * s) <= 3072);
});

test('pyramid levels, smart zoom fit modes, and selection viewport math', () => {
  assert.equal(computePyramidLevel(1, 1), 0);
  assert.equal(computePyramidLevel(0.25, 1), 2);
  assert.equal(computePyramidLevel(0.01, 1, 7), 6);
  assert.equal(computePyramidLevel(0.005, 1, 7), 7);
  assert.equal(getPyramidLevelScale(3), 0.125);
  const dims = getPyramidLevelDimensions(86_400, 17_280, 4);
  assert.equal(dims.width, 5400);
  assert.equal(dims.height, 1080);

  const fitContain = computeFitZoomForViewport(86_400, 17_280, 1000, 700, 'contain', 0.92);
  assert.ok(fitContain >= MIN_ZOOM && fitContain <= 0.02, `expected ~0.0106, got ${fitContain}`);
  const fitWidth = computeFitZoomForViewport(86_400, 17_280, 1000, 700, 'width', 0.92);
  const fitHeight = computeFitZoomForViewport(86_400, 17_280, 1000, 700, 'height', 0.92);
  assert.ok(fitHeight > fitWidth);
  assert.equal(formatZoomPct(0.0092), '0.92%');
  assert.equal(formatZoomPct(1), '100%');
  assert.equal(formatZoomPct(MAX_ZOOM), '3200%');

  const selVp = computeFitSelectionViewport(
    { x: 40_000, y: 8_000, width: 4_000, height: 2_000 },
    86_400,
    17_280,
    1000,
    700,
    0.8
  );
  assert.ok(selVp.zoom > fitContain * 10);
  assert.ok(Number.isFinite(selVp.panX) && Number.isFinite(selVp.panY));

  const vis = computeVisibleWorldRect(86_400, 17_280, 1000, 700, 0.25, 0, 0);
  const tiles = getVisibleTilesForViewport('doc1', 86_400, 17_280, 2, 512, vis, 0);
  assert.ok(tiles.length > 0 && tiles.length < 30, `expected bounded visible tile count, got ${tiles.length}`);
  assert.ok(tiles[0].distToCenter <= tiles[tiles.length - 1].distToCenter);
});

test('LargeFormatTileCache handles hits, misses, LRU eviction, and dirty rect invalidation', () => {
  const evicted: string[] = [];
  const cache = new LargeFormatTileCache<{ id: string }>(8, (p) => evicted.push(p.id));
  const fiveMb = 5 * 1024 * 1024;

  cache.set({ key: 't1', docId: 'd1', level: 0, worldX: 0, worldY: 0, worldW: 512, worldH: 512, bytes: fiveMb, version: 1, payload: { id: 't1' } });
  cache.set({ key: 't2', docId: 'd1', level: 0, worldX: 512, worldY: 0, worldW: 512, worldH: 512, bytes: fiveMb, version: 1, payload: { id: 't2' } });
  // 10 MB exceeds 8 MB budget -> t1 (LRU) must be evicted
  assert.equal(evicted.includes('t1'), true);
  assert.equal(cache.get('t1', 1), null);
  assert.deepEqual(cache.get('t2', 1), { id: 't2' });
  // Dirty invalidation removes overlapping tile only
  const removed = cache.invalidateRect('d1', { x: 600, y: 100, width: 50, height: 50 });
  assert.equal(removed, 1);
  assert.equal(cache.get('t2', 1), null);
  assert.ok(cache.getStats().missCount >= 2);
  assert.ok(cache.getStats().hitCount >= 1);
});

test('planExportStrips covers 100x20 ft @ 72 DPI with zero gaps or overlaps', () => {
  const docW = 86_400;
  const docH = 17_280;
  const strips = planExportStrips(docW, docH, 4096, 8_388_608);
  assert.ok(strips.length > 100);
  const coveredArea = strips.reduce((sum, s) => sum + s.width * s.height, 0);
  assert.equal(coveredArea, docW * docH, 'total strip pixel area must equal exact document area');

  const pngFeas = assessFormatExportFeasibility(docW, docH, 72, 'png');
  assert.equal(pngFeas.mode, 'strip-tiles');
  assert.equal(pngFeas.singleSupported, false);
  assert.ok(pngFeas.message.includes('zero silent downscaling'));

  const masterFeas = assessFormatExportFeasibility(docW, docH, 72, 'psd_d');
  assert.equal(masterFeas.mode, 'virtual-master');
  assert.equal(masterFeas.singleSupported, true);
});
