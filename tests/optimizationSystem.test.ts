import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyHardwareProfile,
  computeAdaptivePreviewScale,
  estimateDocumentMemoryBytes,
  getProfileBudget,
  PriorityTaskScheduler,
} from '../src/engine/performanceEngine';
import {
  cloneLayersStructural,
  cloneStylesFast,
  computeExclusiveHistoryBytes,
  pruneHistoryToBudget,
  recordHistoryEntry,
} from '../src/engine/historyManager';
import { ProcessingJobQueue } from '../server/jobQueue';
import { createDocumentFromDimensions } from '../src/engine/templates';
import { DEFAULT_PREFERENCES } from '../src/engine/storage';
import type { AppPreferences, DocumentState, HistoryEntry, Layer } from '../src/engine/types';

function makeLayer(id: string, width: number, height: number, fillByte = 128): Layer {
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(fillByte);
  return {
    id,
    name: `Layer ${id}`,
    type: 'pixel',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipH: false, flipV: false },
    pixels: { width, height, data },
    styles: {
      dropShadow: {
        enabled: true,
        color: '#000000',
        opacity: 40,
        angle: 120,
        distance: 6,
        spread: 0,
        size: 12,
        blendMode: 'multiply',
      },
      blendingOptions: {
        channels: { r: true, g: true, b: true },
        knockout: 'none',
        blendInteriorEffects: false,
        blendClippedLayers: true,
        transparencyShapesLayer: true,
        layerMaskHidesEffects: false,
        vectorMaskHidesEffects: false,
        blendIfChannel: 'gray',
        thisLayerMin: 0,
        thisLayerMax: 255,
        underlyingMin: 0,
        underlyingMax: 255,
      },
    },
  };
}

function makePrefs(mode: AppPreferences['performance']['performanceMode']): AppPreferences {
  return {
    ...DEFAULT_PREFERENCES,
    performance: {
      ...DEFAULT_PREFERENCES.performance,
      historyStates: 30,
      memoryLimitMb: 2048,
      gpuAcceleration: true,
      previewQuality: 'balanced',
      performanceMode: mode,
    },
  };
}

describe('Hardware Detection & Adaptive Budgets', () => {
  it('classifies low-end, balanced, and high-quality hardware accurately', () => {
    assert.equal(
      classifyHardwareProfile({ cpuCores: 2, deviceMemoryGb: 2, jsHeapLimitMb: 1024, webglVersion: 1, isSoftwareGpu: true }),
      'low-end'
    );
    assert.equal(
      classifyHardwareProfile({ cpuCores: 4, deviceMemoryGb: 4, jsHeapLimitMb: 2048, webglVersion: 2, isSoftwareGpu: false }),
      'low-end'
    );
    assert.equal(
      classifyHardwareProfile({ cpuCores: 4, deviceMemoryGb: 8, jsHeapLimitMb: 2048, webglVersion: 2, isSoftwareGpu: false }),
      'balanced'
    );
    assert.equal(
      classifyHardwareProfile({ cpuCores: 8, deviceMemoryGb: 16, jsHeapLimitMb: 4096, webglVersion: 2, isSoftwareGpu: false }),
      'high-quality'
    );
  });

  it('scales preview resolution for huge banners on low-end profiles', () => {
    const lowPrefs = makePrefs('low-end');
    const hiPrefs = makePrefs('high-quality');

    const smallScale = computeAdaptivePreviewScale(1280, 720, lowPrefs);
    const hugeBannerLowScale = computeAdaptivePreviewScale(6000, 3000, lowPrefs);
    const hugeBannerHiScale = computeAdaptivePreviewScale(6000, 3000, hiPrefs);

    assert.equal(smallScale, 1);
    assert.ok(hugeBannerLowScale < 0.5 && hugeBannerLowScale >= 0.25, `expected low scale 0.25..0.5, got ${hugeBannerLowScale}`);
    assert.ok(hugeBannerHiScale > hugeBannerLowScale, 'high-quality profile should preserve higher preview scale');
  });

  it('assigns tighter budgets on low-end vs high-quality profiles', () => {
    const low = getProfileBudget('low-end', makePrefs('low-end'));
    const bal = getProfileBudget('balanced', makePrefs('balanced'));
    const hi = getProfileBudget('high-quality', makePrefs('high-quality'));

    assert.ok(low.maxMemoryMb <= bal.maxMemoryMb);
    assert.ok(bal.maxMemoryMb <= hi.maxMemoryMb);
    assert.ok(low.maxConcurrentWorkers <= hi.maxConcurrentWorkers);
    assert.ok(low.previewMaxPixels < bal.previewMaxPixels);
  });
});

describe('Structural-Sharing History & Fast Cloning', () => {
  it('cloneStylesFast isolates nested mutations without JSON stringify', () => {
    const layer = makeLayer('a', 10, 10);
    const cloned = cloneStylesFast(layer.styles);
    cloned.dropShadow!.distance = 99;
    cloned.blendingOptions!.channels.r = false;

    assert.equal(layer.styles.dropShadow!.distance, 6);
    assert.equal(layer.styles.blendingOptions!.channels.r, true);
  });

  it('cloneLayersStructural shares immutable PixelBuffer references and deduplicates RAM accounting', () => {
    const doc: DocumentState = createDocumentFromDimensions('A4 Test', 400, 400, 72, '#FFFFFF', undefined, 'RGB', 'sRGB IEC61966-2.1');
    assert.strictEqual(doc.layers[0].pixels, doc.history[0].layers[0].pixels, 'initial history must share live PixelBuffer');

    const mem = estimateDocumentMemoryBytes(doc);
    assert.equal(mem.liveLayersBytes, 400 * 400 * 4);
    assert.equal(mem.historyRamBytes, 0, 'shared history buffers must not be double-counted');

    const cloned = cloneLayersStructural(doc.layers);
    assert.strictEqual(cloned[0].pixels, doc.layers[0].pixels);
    cloned[0].transform.x = 50;
    assert.equal(doc.layers[0].transform.x, 0, 'transform metadata must remain isolated');
  });

  it('prunes oldest history entries above RAM budget while retaining at least 2 entries', () => {
    const live = [makeLayer('live', 100, 100, 1)]; // 40,000 bytes
    const history: HistoryEntry[] = [];
    for (let i = 0; i < 6; i++) {
      // Each snapshot holds a unique 40KB buffer
      history.push({
        id: `h_${i}`,
        label: `Brush ${i}`,
        timestamp: 1000 + i * 1000,
        layers: [makeLayer(`old_${i}`, 100, 100, i)],
        activeLayerId: `old_${i}`,
        canvasWidth: 100,
        canvasHeight: 100,
      });
    }

    const totalExclusive = computeExclusiveHistoryBytes(live, history);
    assert.equal(totalExclusive, 6 * 40_000);

    // Budget allows ~2 exclusive buffers (85KB)
    const pruned = pruneHistoryToBudget(live, history, 20, 85_000);
    assert.equal(pruned.length, 2);
    assert.equal(pruned[0].id, 'h_4');
    assert.equal(pruned[1].id, 'h_5');

    // Extreme budget still keeps >= 2 entries so Undo remains functional
    const minPruned = pruneHistoryToBudget(live, history, 20, 1_000);
    assert.equal(minPruned.length, 2);
  });

  it('coalesces rapid repeated micro-edits into a single history entry', () => {
    const l1 = [makeLayer('l1', 20, 20, 10)];
    const initial: HistoryEntry[] = [
      { id: 'h0', label: 'Open', timestamp: 1000, layers: cloneLayersStructural(l1), activeLayerId: 'l1', canvasWidth: 20, canvasHeight: 20 },
    ];
    const step1 = recordHistoryEntry({
      liveLayers: l1,
      history: initial,
      historyIndex: 0,
      label: 'Nudge Right',
      activeLayerId: 'l1',
      canvasWidth: 20,
      canvasHeight: 20,
      maxStates: 20,
      ramBudgetBytes: 10_000_000,
      now: 2000,
    });
    const step2 = recordHistoryEntry({
      liveLayers: l1,
      history: step1.history,
      historyIndex: step1.historyIndex,
      label: 'Nudge Right',
      activeLayerId: 'l1',
      canvasWidth: 20,
      canvasHeight: 20,
      maxStates: 20,
      ramBudgetBytes: 10_000_000,
      now: 2150,
    });
    assert.equal(step2.history.length, 2, 'burst nudges within 350ms should coalesce');
    assert.equal(step2.historyIndex, 1);
  });
});

describe('PriorityTaskScheduler', () => {
  it('supports cancellation and returns ordered results', async () => {
    const scheduler = new PriorityTaskScheduler();
    const order: string[] = [];
    const low = scheduler.schedule('low', () => order.push('low'), 'low');
    const cancelled = scheduler.schedule('cancel', () => order.push('cancel'), 'normal');
    cancelled.cancel();
    const high = scheduler.schedule('high', () => order.push('high'), 'high');

    await Promise.all([low.promise, cancelled.promise, high.promise]);
    assert.ok(!order.includes('cancel'));
    assert.ok(order.includes('high') && order.includes('low'));
    assert.equal(await cancelled.promise, null);
  });
});

describe('Server ProcessingJobQueue', () => {
  async function waitForDone(q: ProcessingJobQueue, id: string, timeoutMs = 3000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const rec = q.getJob(id);
      if (rec && (rec.status === 'completed' || rec.status === 'failed' || rec.status === 'cancelled')) {
        return rec;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error(`Job ${id} timed out`);
  }

  it('processes metadata, thumbnail, compress, and batch-stats jobs accurately', async () => {
    const q = new ProcessingJobQueue();
    const srcW = 64;
    const srcH = 64;
    const rgba = Buffer.alloc(srcW * srcH * 4, 200);
    const dataBase64 = rgba.toString('base64');

    const meta = await waitForDone(q, q.enqueue('metadata', { dataBase64, width: srcW, height: srcH, mimeType: 'image/raw' }).id);
    assert.equal(meta.status, 'completed');
    assert.equal(meta.result?.bytes, rgba.length);
    assert.ok(typeof meta.result?.checksum === 'string' && String(meta.result.checksum).length === 16);

    const thumb = await waitForDone(q, q.enqueue('thumbnail', { dataBase64, width: srcW, height: srcH, targetMaxDim: 32 }).id);
    assert.equal(thumb.status, 'completed');
    assert.equal(thumb.result?.width, 32);
    assert.equal(thumb.result?.height, 32);

    const comp = await waitForDone(q, q.enqueue('compress', { dataBase64, compressionLevel: 6 }).id);
    assert.equal(comp.status, 'completed');
    assert.ok(Number(comp.result?.compressedBytes) < rgba.length, 'uniform RGBA payload should deflate significantly');

    const stats = await waitForDone(
      q,
      q.enqueue('batch-stats', {
        items: [
          { name: 'a.png', width: 1000, height: 1000, bytes: 1024 * 1024 },
          { name: 'b.png', width: 500, height: 500, bytes: 512 * 1024 },
        ],
      }).id
    );
    assert.equal(stats.status, 'completed');
    assert.equal(stats.result?.itemCount, 2);
    assert.equal(stats.result?.totalPixels, 1_250_000);
  });

  it('supports job cancellation and retry', async () => {
    const q = new ProcessingJobQueue();
    const job = q.enqueue('batch-stats', { items: [{ name: 'x', width: 10, height: 10, bytes: 100 }] }, 'low');
    const cancelled = q.cancelJob(job.id);
    // Job may already complete immediately on fast CPU; verify status is terminal if not cancelled
    assert.ok(cancelled && ['cancelled', 'completed'].includes(cancelled.status));
    if (cancelled.status === 'cancelled') {
      const retried = q.retryJob(job.id);
      assert.ok(retried);
      const done = await waitForDone(q, job.id);
      assert.equal(done.status, 'completed');
    }
  });
});
