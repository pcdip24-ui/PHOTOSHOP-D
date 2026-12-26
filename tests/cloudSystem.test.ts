import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CloudObjectStorage, sanitizeId, sanitizeOwnerId } from '../server/cloudStorage';
import { ProcessingJobQueue } from '../server/jobQueue';
import {
  computeTierPreviewScale,
  shouldApplyRemoteOp,
} from '../src/engine/cloudSyncClient';
import {
  chooseOptimalTileSize,
  computeRotatedBoundingRect,
  getTilesForRect,
  shouldUsePartialBlit,
  unionRects,
} from '../src/engine/tileRenderer';

test('CloudObjectStorage: rejects path traversal IDs and sanitizes owner', () => {
  assert.throws(() => sanitizeId('../etc/passwd'));
  assert.throws(() => sanitizeId('foo/bar'));
  assert.equal(sanitizeId('proj_123abc'), 'proj_123abc');
  assert.equal(sanitizeOwnerId('../evil'), 'workspace-default');
  assert.equal(sanitizeOwnerId('user_abc.123'), 'user_abc.123');
});

test('CloudObjectStorage: save, list, append delta ops, version history, delete', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psd-cloud-test-'));
  try {
    const store = new CloudObjectStorage(tmpDir, 64);
    const saved = store.saveProject('owner1', {
      name: 'Banner 36x24',
      width: 3600,
      height: 2400,
      dpi: 100,
      colorMode: 'RGB',
      layers: [
        {
          id: 'layer_sq',
          name: 'Square Shape',
          type: 'shape',
          visible: true,
          opacity: 100,
          fillOpacity: 100,
          blendMode: 'normal',
          transform: { x: 100, y: 200, scaleX: 1, scaleY: 1, rotation: 0 },
        },
      ],
      summary: 'Initial layout',
    });

    assert.equal(saved.version, 1);
    assert.equal(store.listProjects('owner1').length, 1);
    assert.equal(store.listProjects('owner2').length, 0); // owner isolation

    const opsRes = store.appendProjectOps('owner1', saved.id, [
      {
        opId: 'op_move_1',
        docId: saved.id,
        seq: 1,
        type: 'op:transform',
        layerId: 'layer_sq',
        payload: { transform: { x: 2400, y: 900, scaleX: 1.5, scaleY: 1.5, rotation: 45 } },
        timestamp: Date.now(),
      },
    ]);
    assert.equal(opsRes.applied, 1);
    assert.equal(opsRes.version, 2);

    const fetched = store.getProject('owner1', saved.id);
    assert.ok(fetched);
    assert.equal(fetched.layers[0].transform.x, 2400);
    assert.equal(fetched.layers[0].transform.rotation, 45);
    assert.equal(store.listProjectVersions('owner1', saved.id).length, 1);

    assert.equal(store.deleteProject('owner1', saved.id), true);
    assert.equal(store.getProject('owner1', saved.id), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CloudObjectStorage: resumable chunked upload assembly and quota enforcement', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psd-chunk-test-'));
  try {
    const store = new CloudObjectStorage(tmpDir, 64);
    const partA = Buffer.from('HELLO_PHOTOSHOP_');
    const partB = Buffer.from('D_CLOUD_STORAGE!');
    const total = partA.length + partB.length;

    const init = store.initUpload('u1', {
      name: 'chunked.bin',
      mimeType: 'application/octet-stream',
      totalChunks: 2,
      totalBytes: total,
    });
    store.putUploadChunk('u1', init.uploadId, 0, partA);
    store.putUploadChunk('u1', init.uploadId, 1, partB);
    const asset = store.completeUpload('u1', init.uploadId);

    assert.equal(asset.sizeBytes, total);
    const retrieved = store.getAsset('u1', asset.id);
    assert.ok(retrieved);
    assert.equal(retrieved.data.toString('utf8'), 'HELLO_PHOTOSHOP_D_CLOUD_STORAGE!');
    assert.equal(store.getStorageStats().assetCount, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ProcessingJobQueue: resize, filter, export-stats, and live event callback', async () => {
  const queue = new ProcessingJobQueue();
  const events: string[] = [];
  queue.setEventListener((j) => events.push(`${j.type}:${j.status}`));

  // 4x4 RGBA red image
  const raw = Buffer.alloc(4 * 4 * 4);
  for (let i = 0; i < raw.length; i += 4) {
    raw[i] = 200;
    raw[i + 1] = 100;
    raw[i + 2] = 50;
    raw[i + 3] = 255;
  }

  const resizeJob = queue.enqueue('resize', {
    width: 4,
    height: 4,
    targetWidth: 2,
    targetHeight: 2,
    dataBase64: raw.toString('base64'),
  });
  const filterJob = queue.enqueue('filter', {
    width: 4,
    height: 4,
    filterKind: 'grayscale',
    dataBase64: raw.toString('base64'),
  });
  const statsJob = queue.enqueue('export-stats', {
    items: [{ name: 'BG', width: 3600, height: 2400, bytes: 3600 * 2400 * 4 }],
  });

  await new Promise((r) => setTimeout(r, 80));

  const rDone = queue.getJob(resizeJob.id);
  assert.equal(rDone?.status, 'completed');
  assert.equal(rDone?.result?.width, 2);
  assert.equal(rDone?.result?.height, 2);

  const fDone = queue.getJob(filterJob.id);
  assert.equal(fDone?.status, 'completed');
  const filteredBuf = Buffer.from(String(fDone?.result?.dataBase64), 'base64');
  assert.equal(filteredBuf[0], filteredBuf[1]);
  assert.equal(filteredBuf[1], filteredBuf[2]);

  const sDone = queue.getJob(statsJob.id);
  assert.equal(sDone?.status, 'completed');
  assert.equal(sDone?.result?.itemCount, 1);

  assert.ok(events.some((e) => e === 'resize:completed'));
  assert.ok(events.some((e) => e === 'filter:completed'));
  const st = queue.getQueueStatus();
  assert.equal(st.sharpInstalled, false); // honest capability reporting
  assert.ok(st.cpuCount >= 1);
  assert.ok(st.totalMemMb > 0);
});

test('Tile renderer & dirty-region clipping math for 36x24 in canvas', () => {
  assert.equal(chooseOptimalTileSize(2, 3600, 2400), 256);
  assert.equal(chooseOptimalTileSize(8, 3600, 2400), 512);
  assert.equal(chooseOptimalTileSize(16, 5400, 3600), 512);

  const prev = { x: 200, y: 200, width: 300, height: 300 };
  const next = { x: 340, y: 220, width: 300, height: 300 };
  const union = unionRects(prev, next, 3600, 2400);
  assert.ok(union);
  assert.equal(shouldUsePartialBlit(union, 3600, 2400), true);
  const tiles = getTilesForRect(3600, 2400, 512, union);
  assert.ok(tiles.length > 0 && tiles.length <= 6); // tiny fraction of 40 total tiles

  const rot = computeRotatedBoundingRect({ x: 100, y: 100, width: 200, height: 200 }, 45, 0);
  assert.ok(rot.width > 270 && rot.height > 270);
});

test('Cloud sync op idempotency, LWW ordering & RAM/network tier preview scaling', () => {
  const seen = new Set<string>(['op_1']);
  assert.equal(shouldApplyRemoteOp(5, 6, seen, 'op_1'), false); // duplicate
  assert.equal(shouldApplyRemoteOp(5, 3, seen, 'op_2'), false); // stale seq
  assert.equal(shouldApplyRemoteOp(5, 6, seen, 'op_3'), true);  // fresh

  const scale2gb = computeTierPreviewScale(3600, 2400, 2, 'fast');
  const scale4gb = computeTierPreviewScale(3600, 2400, 4, 'fast');
  const scale8gb = computeTierPreviewScale(3600, 2400, 8, 'fast');
  const scale16gb = computeTierPreviewScale(3600, 2400, 16, 'fast');
  assert.ok(scale2gb < scale4gb && scale4gb < scale8gb && scale8gb <= scale16gb);

  const scaleSlow = computeTierPreviewScale(3600, 2400, 8, 'slow');
  assert.ok(scaleSlow < scale8gb);
});
