import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOM_SHAPE_PRESETS,
  FEATURED_CUSTOM_SHAPES,
  buildStarSvgPath,
  filterCustomShapesByCategory,
  getCustomShapeById,
} from '../src/engine/customShapes';
import {
  PHOTOSHOP_BLEND_MODE_SHORTCUTS,
  PHOTOSHOP_SHORTCUT_CATEGORIES,
  resolveShortcutLetter,
} from '../src/engine/shortcuts';
import {
  ensureReadWritePermission,
  inferFormatFromFileName,
  overwriteHandleWithBlob,
  WritableFileHandleLike,
} from '../src/engine/fileHandles';

test('customShapes includes all requested Photoshop shapes in featured top strip', () => {
  const featuredIds = new Set(FEATURED_CUSTOM_SHAPES.map((s) => s.id));
  assert.ok(featuredIds.has('star-5'), 'Star missing from featured strip');
  assert.ok(featuredIds.has('arrow-right'), 'Arrow missing from featured strip');
  assert.ok(featuredIds.has('t-shape'), 'T-Shape missing from featured strip');
  assert.ok(featuredIds.has('heart'), 'Heart missing from featured strip');
  assert.ok(featuredIds.has('double-round'), 'Double Round missing from featured strip');
  assert.ok(featuredIds.has('double-ring-solid'), 'Target Round missing from featured strip');
  assert.ok(CUSTOM_SHAPE_PRESETS.length >= 30, 'Expected rich library of >=30 custom shapes');
});

test('double-round uses evenodd fill rule for concentric cut-out rings', () => {
  const dr = getCustomShapeById('double-round');
  assert.equal(dr.fillRule, 'evenodd');
  // 4 circle subpaths (outer ring + inner ring)
  assert.equal((dr.svgPath.match(/Z/g) || []).length, 4);
});

test('filterCustomShapesByCategory and buildStarSvgPath produce valid SVG paths', () => {
  const arrows = filterCustomShapesByCategory('Arrows');
  assert.ok(arrows.length >= 5);
  assert.ok(arrows.every((s) => s.category === 'Arrows'));
  const starPath = buildStarSvgPath(5, 48, 20);
  assert.ok(starPath.startsWith('M') && starPath.endsWith('Z'));
  assert.equal((starPath.match(/L/g) || []).length, 9);
});

test('resolveShortcutLetter handles English, CapsLock, and Bengali IME via physical code', () => {
  assert.equal(resolveShortcutLetter('a', 'KeyA'), 'a');
  assert.equal(resolveShortcutLetter('S', 'KeyS'), 's');
  // Bengali IME produces non-ASCII e.key while physical e.code remains KeyS / KeyD
  assert.equal(resolveShortcutLetter('স', 'KeyS'), 's');
  assert.equal(resolveShortcutLetter('দ', 'KeyD'), 'd');
  assert.equal(resolveShortcutLetter(';', 'Semicolon'), ';');
});

test('PHOTOSHOP_BLEND_MODE_SHORTCUTS and categories cover core Photoshop shortcuts', () => {
  assert.equal(PHOTOSHOP_BLEND_MODE_SHORTCUTS.n, 'normal');
  assert.equal(PHOTOSHOP_BLEND_MODE_SHORTCUTS.m, 'multiply');
  assert.equal(PHOTOSHOP_BLEND_MODE_SHORTCUTS.s, 'screen');
  assert.equal(PHOTOSHOP_BLEND_MODE_SHORTCUTS.o, 'overlay');
  const allKeys = PHOTOSHOP_SHORTCUT_CATEGORIES.flatMap((c) => c.items.map((i) => i.keys));
  assert.ok(allKeys.some((k) => k.includes('Ctrl+S')));
  assert.ok(allKeys.some((k) => k.includes('Ctrl+Shift+C')));
  assert.ok(allKeys.some((k) => k.includes('Ctrl+Shift+V')));
  assert.ok(allKeys.some((k) => k.includes('Ctrl+Shift+J')));
  assert.ok(allKeys.some((k) => k.includes('Ctrl+Shift+G')));
  assert.ok(allKeys.some((k) => k.includes('Ctrl+H')));
  assert.ok(allKeys.some((k) => k.includes('Ctrl+/')));
  assert.ok(allKeys.some((k) => k.includes('F12')));
});

test('fileHandles infers formats and overwrites the exact linked file handle', async () => {
  assert.equal(inferFormatFromFileName('banner.PSD_D'), 'psd_d');
  assert.equal(inferFormatFromFileName('photo.jpeg'), 'jpg');
  assert.equal(inferFormatFromFileName('poster.PNG'), 'png');
  assert.equal(inferFormatFromFileName('artwork.psd'), 'psd');
  assert.equal(inferFormatFromFileName('notes.txt'), null);

  let writtenText = '';
  let closed = false;
  let requestedMode: string | null = null;
  const fakeHandle: WritableFileHandleLike = {
    name: 'poster.psd_d',
    getFile: async () => new File(['old'], 'poster.psd_d'),
    queryPermission: async () => 'prompt',
    requestPermission: async ({ mode }) => {
      requestedMode = mode;
      return 'granted';
    },
    createWritable: async () => ({
      write: async (blob: Blob) => {
        writtenText = await blob.text();
      },
      close: async () => {
        closed = true;
      },
    }),
  };

  assert.equal(await ensureReadWritePermission(fakeHandle), true);
  assert.equal(requestedMode, 'readwrite');
  await overwriteHandleWithBlob(fakeHandle, new Blob(['updated-design-v2']));
  assert.equal(writtenText, 'updated-design-v2');
  assert.equal(closed, true);
});

import { createLayerMask } from '../src/engine/compositor';
import { stampBrushDab } from '../src/engine/brushEngine';
import { createRectSelection } from '../src/engine/selection';

test('createLayerMask supports Reveal All, Hide All, Reveal Selection, and Hide Selection', () => {
  const revealAll = createLayerMask(10, 10, null, false);
  assert.equal(revealAll.data[0], 255);
  assert.equal(revealAll.data[3], 255);

  const hideAll = createLayerMask(10, 10, null, true);
  assert.equal(hideAll.data[0], 0);
  assert.equal(hideAll.data[3], 255);

  const sel = createRectSelection(10, 10, 2, 2, 4, 4);
  const revealSel = createLayerMask(10, 10, sel, false);
  assert.equal(revealSel.data[(0 * 10 + 0) * 4], 0);
  assert.equal(revealSel.data[(3 * 10 + 3) * 4], 255);

  const hideSel = createLayerMask(10, 10, sel, true);
  assert.equal(hideSel.data[(0 * 10 + 0) * 4], 255);
  assert.equal(hideSel.data[(3 * 10 + 3) * 4], 0);
});

test('stampBrushDab on a Layer Mask paints smooth grayscale luminance (not binary 0/255)', () => {
  const mask = createLayerMask(40, 40, null, false); // white mask (255)
  stampBrushDab(
    mask,
    20,
    20,
    {
      id: 'b-mask',
      name: 'Mask Brush',
      size: 20,
      hardness: 100,
      opacity: 100,
      flow: 100,
      spacing: 10,
      smoothing: 0,
      shape: 'round',
      angle: 0,
      roundness: 1,
      blendMode: 'normal',
      pressureSize: false,
      pressureOpacity: false,
      tiltAngle: false,
      wetness: 0,
    },
    '#808080', // mid-gray (~128)
    { maskOnly: true }
  );
  const center = mask.data[(20 * 40 + 20) * 4];
  assert.ok(center >= 120 && center <= 136, `Expected smooth mid-gray (~128), got ${center}`);
  assert.equal(mask.data[(20 * 40 + 20) * 4 + 3], 255);
});
