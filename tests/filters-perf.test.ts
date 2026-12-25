import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFilterToBuffer,
  applyLiquifyBrush,
  downscalePixelBuffer,
  FilterId,
  scaleFilterParamsForProxy,
  upscalePixelBuffer,
} from '../src/engine/filters';
import { createPixelBuffer } from '../src/engine/compositor';
import { createRectSelection } from '../src/engine/selection';

const ALL_FILTERS: FilterId[] = [
  'gaussian-blur',
  'motion-blur',
  'radial-blur',
  'lens-blur',
  'surface-blur',
  'smart-sharpen',
  'unsharp-mask',
  'noise-reduction',
  'add-noise',
  'median',
  'high-pass',
  'lens-correction',
  'perspective-correction',
  'wave',
  'ripple',
  'twirl',
  'pinch',
  'oil-paint',
  'emboss',
  'posterize',
  'pixelate',
  'vignette',
  'film-grain',
];

function makeTestPattern(w: number, h: number) {
  const buf = createPixelBuffer(w, h, '#203050');
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      buf.data[i] = (x * 7 + y * 3) & 255;
      buf.data[i + 1] = ((x ^ y) * 5) & 255;
      buf.data[i + 2] = ((x * 2 + y * 11) + 40) & 255;
      buf.data[i + 3] = 255;
    }
  }
  return buf;
}

test('All 23 Filter options produce valid pixel buffers with matching dimensions', () => {
  const src = makeTestPattern(64, 48);
  for (const id of ALL_FILTERS) {
    const out = applyFilterToBuffer(src, {
      id,
      radius: 5,
      amount: 50,
      angle: 35,
      threshold: 20,
      wavelength: 18,
      amplitude: 8,
      levels: 8,
      cellSize: 6,
      vignetteSize: 60,
      distortionK: -25,
      perspectiveX: 10,
      perspectiveY: 15,
    });
    assert.equal(out.width, src.width, `width mismatch for ${id}`);
    assert.equal(out.height, src.height, `height mismatch for ${id}`);
    assert.equal(out.data.length, src.data.length, `data length mismatch for ${id}`);
  }
});

test('Zero radius blur returns identical pixels immediately', () => {
  const src = makeTestPattern(40, 30);
  for (const id of ['gaussian-blur', 'motion-blur', 'lens-blur'] as FilterId[]) {
    const out = applyFilterToBuffer(src, { id, radius: 0 });
    assert.deepEqual(out.data, src.data, `Expected identity at radius 0 for ${id}`);
  }
  const radial = applyFilterToBuffer(src, { id: 'radial-blur', amount: 0 });
  assert.deepEqual(radial.data, src.data);
});

test('Gaussian Blur smoothly attenuates sharp spike and respects selection mask', () => {
  const src = createPixelBuffer(48, 48, '#202020');
  src.data[(24 * 48 + 24) * 4] = 255;
  const full = applyFilterToBuffer(src, { id: 'gaussian-blur', radius: 6 });
  assert.ok(full.data[(24 * 48 + 24) * 4] < 120);
  assert.ok(full.data[(24 * 48 + 26) * 4] > 32);

  // Selection only covers left half
  const sel = createRectSelection(48, 48, 0, 0, 16, 48);
  const masked = applyFilterToBuffer(src, { id: 'gaussian-blur', radius: 6 }, sel);
  assert.equal(masked.data[(24 * 48 + 24) * 4], 255, 'Unselected spike must stay untouched');
});

test('Proxy downscale/upscale and parameter scaling preserve exact target dimensions', () => {
  const src = makeTestPattern(1200, 800);
  const proxy = downscalePixelBuffer(src, 540);
  assert.equal(proxy.width, 540);
  assert.equal(proxy.height, 360);

  const scaled = scaleFilterParamsForProxy({ id: 'gaussian-blur', radius: 25, wavelength: 40, cellSize: 16 }, 540 / 1200);
  assert.ok((scaled.radius ?? 0) >= 10 && (scaled.radius ?? 0) <= 12);

  const fastOut = applyFilterToBuffer(proxy, scaled);
  const up = upscalePixelBuffer(fastOut, 1200, 800);
  assert.equal(up.width, 1200);
  assert.equal(up.height, 800);
});

test('Heavy Filter performance on 1200x800 and 540x360 proxy stays fast', () => {
  const full = makeTestPattern(1200, 800);
  const proxy = downscalePixelBuffer(full, 540);
  const scale = proxy.width / full.width;

  const heavyCases: Array<[string, Parameters<typeof applyFilterToBuffer>[1]]> = [
    ['gaussian-blur r=25', { id: 'gaussian-blur', radius: 25 }],
    ['gaussian-blur r=50', { id: 'gaussian-blur', radius: 50 }],
    ['motion-blur r=40 ang=0', { id: 'motion-blur', radius: 40, angle: 0 }],
    ['motion-blur r=40 ang=35', { id: 'motion-blur', radius: 40, angle: 35 }],
    ['radial-blur amt=60', { id: 'radial-blur', amount: 60 }],
    ['lens-blur r=15', { id: 'lens-blur', radius: 15 }],
    ['surface-blur r=6', { id: 'surface-blur', radius: 6, threshold: 24 }],
    ['noise-reduction r=6', { id: 'noise-reduction', radius: 6, threshold: 24 }],
    ['median r=4', { id: 'median', radius: 4 }],
    ['oil-paint r=4', { id: 'oil-paint', radius: 4, levels: 12 }],
    ['smart-sharpen r=15', { id: 'smart-sharpen', radius: 15, amount: 150 }],
    ['unsharp-mask r=15', { id: 'unsharp-mask', radius: 15, amount: 150 }],
    ['high-pass r=20', { id: 'high-pass', radius: 20 }],
    ['wave', { id: 'wave', wavelength: 28, amplitude: 14 }],
    ['ripple', { id: 'ripple', wavelength: 24, amplitude: 12 }],
    ['twirl', { id: 'twirl', angle: 120 }],
    ['pinch', { id: 'pinch', amount: 50 }],
    ['lens-correction', { id: 'lens-correction', distortionK: -35 }],
    ['perspective-correction', { id: 'perspective-correction', perspectiveX: 12, perspectiveY: 18 }],
  ];

  const timings: string[] = [];
  for (const [label, params] of heavyCases) {
    const t0 = performance.now();
    applyFilterToBuffer(proxy, scaleFilterParamsForProxy(params, scale));
    const proxyMs = performance.now() - t0;

    const t1 = performance.now();
    applyFilterToBuffer(full, params);
    const fullMs = performance.now() - t1;

    timings.push(`${label}: proxy=${proxyMs.toFixed(1)}ms full=${fullMs.toFixed(1)}ms`);
    assert.ok(proxyMs < 150, `Proxy too slow for ${label}: ${proxyMs.toFixed(1)}ms`);
  }
  console.log('\nFILTER BENCHMARKS (540x360 proxy / 1200x800 full):\n' + timings.join('\n'));
});

test('Liquify brush warps pixels inside brush radius cleanly', () => {
  const src = makeTestPattern(80, 80);
  const out = applyLiquifyBrush(src, 40, 40, 8, 4, 20, 'push', 0.8);
  assert.equal(out.width, 80);
  assert.notEqual(out.data[(40 * 80 + 42) * 4], src.data[(40 * 80 + 42) * 4]);
  // Corner outside brush untouched
  assert.equal(out.data[0], src.data[0]);
});
