import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reorderLayers } from '../src/engine/layerReorder';
import { Layer, PixelBuffer, TextData } from '../src/engine/types';
import { defaultTransform } from '../src/engine/compositor';
import { warpTextBuffer } from '../src/engine/textWarp';
import {
  processBackgroundRemoval,
  processCanvasExpand,
  processFaceRetouching,
  processImageRestoration,
  processImageUpscale2x,
  processSkyReplacement,
} from '../src/engine/aiPixelTools';
import { displaySyncMonitor } from '../src/engine/performanceEngine';

describe('Photoshop D Ultimate Upgrade Features', () => {
  describe('Layer Drag & Drop Reordering (including Background Layer)', () => {
    const makeLayers = (): Layer[] => [
      {
        id: 'bg',
        name: 'Background',
        type: 'pixel',
        visible: true,
        locked: true,
        opacity: 100,
        fillOpacity: 100,
        blendMode: 'normal',
        parentId: null,
        clippingMask: false,
        transform: defaultTransform(),
        styles: {},
      },
      {
        id: 'layer1',
        name: 'Layer 1',
        type: 'pixel',
        visible: true,
        locked: false,
        opacity: 100,
        fillOpacity: 100,
        blendMode: 'normal',
        parentId: null,
        clippingMask: false,
        transform: defaultTransform(),
        styles: {},
      },
      {
        id: 'layer2',
        name: 'Layer 2',
        type: 'pixel',
        visible: true,
        locked: false,
        opacity: 100,
        fillOpacity: 100,
        blendMode: 'normal',
        parentId: null,
        clippingMask: false,
        transform: defaultTransform(),
        styles: {},
      },
      {
        id: 'grp1',
        name: 'Group 1',
        type: 'group',
        visible: true,
        locked: false,
        opacity: 100,
        fillOpacity: 100,
        blendMode: 'normal',
        parentId: null,
        clippingMask: false,
        transform: defaultTransform(),
        styles: {},
      },
    ];

    it('allows freely dragging the bottom/Background layer up above Layer 1', () => {
      const layers = makeLayers();
      const reordered = reorderLayers(layers, ['bg'], 'layer1', 'above');
      const ids = reordered.map((l) => l.id);
      // In bottom-to-top array, 'above' target places after target
      assert.deepEqual(ids, ['layer1', 'bg', 'layer2', 'grp1']);
    });

    it('allows dragging top layer down to the bottom (below Background)', () => {
      const layers = makeLayers();
      const reordered = reorderLayers(layers, ['layer2'], 'bg', 'below');
      const ids = reordered.map((l) => l.id);
      // In bottom-to-top array, 'below' target places before target at index 0
      assert.deepEqual(ids, ['layer2', 'bg', 'layer1', 'grp1']);
      assert.equal(reordered[0].id, 'layer2');
    });

    it('supports multi-selected block moves preserving internal relative ordering', () => {
      const layers = makeLayers();
      const reordered = reorderLayers(layers, ['bg', 'layer1'], 'layer2', 'above');
      const ids = reordered.map((l) => l.id);
      assert.deepEqual(ids, ['layer2', 'bg', 'layer1', 'grp1']);
    });

    it('nests layer into a group with parentId assignment', () => {
      const layers = makeLayers();
      const reordered = reorderLayers(layers, ['layer1'], 'grp1', 'into');
      const moved = reordered.find((l) => l.id === 'layer1');
      assert.equal(moved?.parentId, 'grp1');
    });
  });

  describe('Custom Text Warp Engine', () => {
    it('warps text with custom dual-harmonic envelope without distortion NaN or clipping', () => {
      const srcW = 80;
      const srcH = 40;
      const srcBuf = new Uint8ClampedArray(srcW * srcH * 4);
      // Fill text-like shape in center
      for (let y = 10; y < 30; y++) {
        for (let x = 20; x < 60; x++) {
          const idx = (y * srcW + x) * 4;
          srcBuf[idx] = 255;
          srcBuf[idx + 1] = 0;
          srcBuf[idx + 2] = 0;
          srcBuf[idx + 3] = 255;
        }
      }

      const warped = warpTextBuffer(
        { width: srcW, height: srcH, data: srcBuf },
        srcW / 2,
        srcH / 2,
        srcW / 2,
        srcH / 2,
        'custom',
        40,
        10,
        -10,
        'horizontal'
      );

      assert.equal(warped.width, srcW);
      assert.equal(warped.height, srcH);
      assert.equal(warped.data.length, srcW * srcH * 4);
      // Check that pixels exist in output
      let nonZero = 0;
      for (let i = 3; i < warped.data.length; i += 4) {
        if (warped.data[i] > 0) nonZero++;
      }
      assert.ok(nonZero > 50, 'Custom warped text must contain non-zero alpha pixels');
    });
  });

  describe('DSP & Computer Vision Pixel Tools', () => {
    it('processBackgroundRemoval clears border color with feathered alpha', () => {
      const w = 10;
      const h = 10;
      const data = new Uint8ClampedArray(w * h * 4);
      // Fill background white
      for (let i = 0; i < data.length; i += 4) {
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = 255;
      }
      // Put a red object in center
      data[(5 * w + 5) * 4] = 255;
      data[(5 * w + 5) * 4 + 1] = 0;
      data[(5 * w + 5) * 4 + 2] = 0;

      const out = processBackgroundRemoval({ width: w, height: h, data }, 30);
      assert.equal(out.data[0 + 3], 0, 'Border pixel alpha should be 0');
      assert.equal(out.data[(5 * w + 5) * 4 + 3], 255, 'Center object alpha should be preserved');
    });

    it('processImageUpscale2x accurately doubles buffer dimensions', () => {
      const w = 4;
      const h = 4;
      const data = new Uint8ClampedArray(w * h * 4).fill(128);
      const upscaled = processImageUpscale2x({ width: w, height: h, data });
      assert.equal(upscaled.width, 8);
      assert.equal(upscaled.height, 8);
      assert.equal(upscaled.data.length, 8 * 8 * 4);
    });

    it('processCanvasExpand expands canvas symmetrically', () => {
      const w = 10;
      const h = 10;
      const data = new Uint8ClampedArray(w * h * 4).fill(200);
      const expanded = processCanvasExpand({ width: w, height: h, data }, 0.2);
      assert.equal(expanded.width, 14);
      assert.equal(expanded.height, 14);
    });
  });

  describe('Adaptive Hardware Display Sync Engine', () => {
    it('exposes hardware sync metrics with valid bounds', () => {
      const hz = displaySyncMonitor.getMeasuredRefreshHz();
      const budget = displaySyncMonitor.getFrameBudgetMs();
      assert.ok(hz >= 15 && hz <= 720, `Measured Hz should be between 15 and 720, got ${hz}`);
      assert.ok(budget > 0 && budget <= 70, `Frame budget should be positive ms, got ${budget}`);
    });
  });
});
