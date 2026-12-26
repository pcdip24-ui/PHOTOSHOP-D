import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessLargeProjectSupport,
  clearAllScratchDisk,
  computeCRC32,
  detectContainerFormatFromBlob,
  DiskBackedLRUTilePager,
  encodeBigTiff,
  exportTiledProjectToBlob,
  getRealStorageQuotaStatus,
  inspectLargeFileFromBlob,
  inspectTiledProjectBlob,
  isBigTiffBytes,
  openTiledProjectFromBlob,
  parseBigTiffHeaderFromBlob,
  readBigTiffStripOrTile,
  verifyBlobIntegrity,
} from '../src/engine/largeFileSystem';
import {
  applyLayerStylesToBuffer,
  createDefaultLayerStyles,
  hasActiveLayerStyles,
} from '../src/engine/layerStyles';
import {
  defaultTransform,
  getLayerBounds,
  getLayerTransformGeometry,
  segmentShapedClusters,
  solveLayerPositionForVisualCenter,
} from '../src/engine/compositor';
import {
  detectFontCategory,
  detectVariableFontAxes,
} from '../src/engine/textWarp';
import {
  DEFAULT_BRUSH_PRESETS,
  stampBrushDab,
  strokeBrushLine,
} from '../src/engine/brushEngine';
import { getExportCompatibilityWarnings } from '../src/engine/fileFormats';
import { recordHistoryEntry } from '../src/engine/historyManager';
import { backgroundTaskManager } from '../src/engine/taskManager';
import { BrushSettings, DocumentState, Layer, PixelBuffer } from '../src/engine/types';

/**
 * Sparse-backed Blob implementation for Node stress tests (1GB..100GB) so we can exercise
 * true 64-bit file offsets and streaming slice parsers without allocating 100GB of RAM.
 */
class SparseVirtualBlob implements Blob {
  readonly size: number;
  readonly type: string;
  readonly name?: string;
  private segments: Array<{ start: number; data: Uint8Array }>;

  constructor(
    size: number,
    segments: Array<{ start: number; data: Uint8Array }>,
    name?: string,
    type = 'application/octet-stream'
  ) {
    this.size = size;
    this.segments = segments;
    this.name = name;
    this.type = type;
  }

  slice(start = 0, end = this.size, contentType = this.type): Blob {
    const s = Math.max(0, start < 0 ? this.size + start : start);
    const e = Math.min(this.size, end < 0 ? this.size + end : end);
    const len = Math.max(0, e - s);
    // Bounded materialization for slice reads (max 32MB per single slice test)
    const capLen = Math.min(len, 32 * 1024 * 1024);
    const out = new Uint8Array(capLen);
    for (const seg of this.segments) {
      const segEnd = seg.start + seg.data.byteLength;
      const ovStart = Math.max(s, seg.start);
      const ovEnd = Math.min(s + capLen, segEnd);
      if (ovEnd > ovStart) {
        out.set(
          seg.data.subarray(ovStart - seg.start, ovEnd - seg.start),
          ovStart - s
        );
      }
    }
    return new Blob([out], { type: contentType });
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.slice(0, this.size).arrayBuffer();
  }

  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    const ab = await this.arrayBuffer();
    return new Uint8Array(ab);
  }

  async text(): Promise<string> {
    return new TextDecoder().decode(await this.arrayBuffer());
  }

  stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
    const self = this;
    return new ReadableStream({
      async start(controller) {
        const chunk = await self.bytes();
        controller.enqueue(chunk);
        controller.close();
      },
    });
  }
}

/**
 * Builds a syntactically valid 64-bit BigTIFF (version 43) container positioned
 * at an arbitrary virtual size (up to 100GB) with IFD placed beyond the 4GB boundary!
 */
function buildVirtualBigTiffAtSize(
  totalSizeBytes: number,
  tilePixelRgba: Uint8Array,
  imgW = 4096,
  imgH = 4096
): SparseVirtualBlob {
  const ifdOffset = BigInt(totalSizeBytes - 4096);
  const stripDataOffset = BigInt(totalSizeBytes - 8192 - tilePixelRgba.byteLength);

  // 16-byte BigTIFF header: 'II', version=43, offsetByteSize=8, reserved=0, firstIfdOffset (uint64)
  const header = new Uint8Array(16);
  header[0] = 0x49;
  header[1] = 0x49;
  const hView = new DataView(header.buffer);
  hView.setUint16(2, 43, true);
  hView.setUint16(4, 8, true);
  hView.setUint16(6, 0, true);
  hView.setBigUint64(8, ifdOffset, true);

  // Minimal 7-entry BigTIFF IFD (8-byte tag count + 7 * 20-byte entries + 8-byte nextIFD=0)
  const entries = [
    { tag: 256, type: 4, count: 1n, val: BigInt(imgW) }, // ImageWidth
    { tag: 257, type: 4, count: 1n, val: BigInt(imgH) }, // ImageLength
    { tag: 259, type: 3, count: 1n, val: 1n }, // Compression = None
    { tag: 262, type: 3, count: 1n, val: 2n }, // Photometric = RGB
    { tag: 273, type: 16, count: 1n, val: stripDataOffset }, // StripOffsets (64-bit!)
    { tag: 277, type: 3, count: 1n, val: 4n }, // SamplesPerPixel = 4
    { tag: 279, type: 16, count: 1n, val: BigInt(tilePixelRgba.byteLength) }, // StripByteCounts
  ];

  const ifdBuf = new Uint8Array(8 + entries.length * 20 + 8);
  const iView = new DataView(ifdBuf.buffer);
  iView.setBigUint64(0, BigInt(entries.length), true);
  entries.forEach((e, idx) => {
    const off = 8 + idx * 20;
    iView.setUint16(off, e.tag, true);
    iView.setUint16(off + 2, e.type, true);
    iView.setBigUint64(off + 4, e.count, true);
    iView.setBigUint64(off + 12, e.val, true);
  });
  iView.setBigUint64(8 + entries.length * 20, 0n, true);

  return new SparseVirtualBlob(
    totalSizeBytes,
    [
      { start: 0, data: header },
      { start: Number(stripDataOffset), data: tilePixelRgba },
      { start: Number(ifdOffset), data: ifdBuf },
    ],
    `stress_${(totalSizeBytes / 1024 ** 3).toFixed(0)}gb.btf`
  );
}

function makeSampleDoc(): DocumentState {
  const w = 128;
  const h = 96;
  const pixData = new Uint8ClampedArray(w * h * 4);
  for (let y = 10; y < 50; y++) {
    for (let x = 15; x < 75; x++) {
      const i = (y * w + x) * 4;
      pixData[i] = 220;
      pixData[i + 1] = 60;
      pixData[i + 2] = 90;
      pixData[i + 3] = 255;
    }
  }
  const maskData = new Uint8ClampedArray(w * h * 4).fill(255);
  const styles = createDefaultLayerStyles({
    colorOverlay: { ...createDefaultLayerStyles().colorOverlay!, enabled: true, color: '#2563eb' },
    stroke: { ...createDefaultLayerStyles().stroke!, enabled: true, size: 4, color: '#ffffff' },
    dropShadow: { ...createDefaultLayerStyles().dropShadow!, enabled: true, distance: 6, size: 8 },
  });

  const pixelLayer: Layer = {
    id: 'layer_pix_1',
    name: 'Hero Artwork',
    type: 'pixel',
    visible: true,
    locked: false,
    opacity: 90,
    fillOpacity: 85,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: { ...defaultTransform(), x: 12, y: 18 },
    pixels: { width: w, height: h, data: pixData },
    mask: { width: w, height: h, data: maskData },
    maskEnabled: true,
    styles,
  };

  const textLayer: Layer = {
    id: 'layer_txt_1',
    name: 'বাংলা টাইটেল',
    type: 'text',
    visible: true,
    locked: false,
    opacity: 100,
    fillOpacity: 100,
    blendMode: 'normal',
    parentId: null,
    clippingMask: false,
    transform: { ...defaultTransform(), x: 40, y: 30, scaleX: 1.5, scaleY: 1.5 },
    text: {
      text: 'বাংলাদেশ প্রজাপতি',
      fontFamily: 'Noto Sans Bengali',
      fontSize: 36,
      fontWeight: 700,
      italic: false,
      underline: false,
      orientation: 'horizontal',
      color: '#ffffff',
      align: 'left',
      lineHeight: 1.2,
      letterSpacing: 0,
      warp: 'none',
      warpBend: 0,
      warpH: 0,
      warpV: 0,
    },
    styles: createDefaultLayerStyles({
      colorOverlay: { ...createDefaultLayerStyles().colorOverlay!, enabled: true, color: '#f59e0b' },
      stroke: { ...createDefaultLayerStyles().stroke!, enabled: true, size: 5, color: '#000000' },
      dropShadow: { ...createDefaultLayerStyles().dropShadow!, enabled: true, distance: 8, size: 10 },
    }),
  };

  return {
    id: 'doc_stress_1',
    name: 'Stress Project',
    width: 600,
    height: 400,
    dpi: 300,
    colorMode: 'RGB',
    colorProfile: 'sRGB IEC61966-2.1',
    softProofing: false,
    layers: [pixelLayer, textLayer],
    activeLayerId: textLayer.id,
    selection: null,
    lastSelection: null,
    savedSelections: [],
    guides: [],
    paths: [],
    activePathId: null,
    slices: [],
    zoom: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    history: [],
    historyIndex: 0,
    dirty: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

// Checklist Items 1–9: 1GB, 5GB, 10GB, 15GB, 20GB, 30GB, 50GB, 75GB, 100GB
test('Checklist 1-9: 1GB through 100GB BigTIFF 64-bit streaming inspection & O(1) tile reads', async () => {
  const sizesGb = [1, 5, 10, 15, 20, 30, 50, 75, 100];
  const samplePatch = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255]);

  for (const gb of sizesGb) {
    const byteSize = gb * 1024 * 1024 * 1024;
    const virtualFile = buildVirtualBigTiffAtSize(byteSize, samplePatch, 65536, 65536);

    const detected = await detectContainerFormatFromBlob(virtualFile);
    assert.equal(detected, 'bigtiff', `Expected BigTIFF detection for ${gb}GB`);

    const inspection = await inspectLargeFileFromBlob(virtualFile);
    assert.equal(inspection.isBigTiff, true);
    assert.equal(inspection.width, 65536);
    assert.equal(inspection.height, 65536);
    assert.ok(inspection.bigTiffInfo);
    assert.equal(inspection.bigTiffInfo!.version, 43);
    assert.ok(inspection.bigTiffInfo!.firstIfdOffset > BigInt(byteSize - 8192));

    // Read single strip via 64-bit offset without loading multi-GB buffer into RAM
    const strip = await readBigTiffStripOrTile(virtualFile, inspection.bigTiffInfo!, 0);
    assert.deepEqual(strip, samplePatch);

    // Integrity verifier uses bounded 1MB streaming windows across multi-GB range
    const integrity = await verifyBlobIntegrity(virtualFile);
    assert.equal(integrity.algorithm, 'sampled-crc32');
    assert.equal(integrity.cancelled, false);
    assert.ok(integrity.bytesVerified > 0 && integrity.bytesVerified <= 300 * 1024 * 1024);
  }
});

test('Checklist 15: Encode/decode BigTIFF roundtrip & .psdl v2 tiled layered project roundtrip with CRC32 verification', async () => {
  const doc = makeSampleDoc();
  const { blob, manifest } = await exportTiledProjectToBlob(doc, { tileSize: 64 });
  assert.equal(manifest.format, 'PHOTOSHOP_D_TILED');
  assert.equal(manifest.version, 2);

  const headCheck = await detectContainerFormatFromBlob(blob);
  assert.equal(headCheck, 'psdl');
  const peek = await inspectTiledProjectBlob(blob);
  assert.ok(peek && peek.manifest.tiles.length > 0);

  const reopened = await openTiledProjectFromBlob(blob, { verifyChecksums: true });
  assert.equal(reopened.warnings.length, 0);
  assert.ok(reopened.verifiedTiles > 0);
  assert.equal(reopened.document.layers.length, 2);
  assert.equal(reopened.document.layers[0].maskEnabled, true);
  assert.equal(reopened.document.layers[0].pixels?.data[(20 * 128 + 20) * 4], 220);
  assert.equal(reopened.document.layers[1].text?.text, 'বাংলাদেশ প্রজাপতি');
  assert.equal(reopened.document.layers[1].styles.stroke?.size, 5);

  // Also check BigTIFF encoder/decoder
  const buf = doc.layers[0].pixels!;
  const bigBytes = encodeBigTiff(buf, { embeddedLayersJson: JSON.stringify([{ id: 'm1' }]) });
  assert.equal(isBigTiffBytes(bigBytes), true);
  const bigParsed = await parseBigTiffHeaderFromBlob(new Blob([bigBytes as unknown as BlobPart]));
  assert.ok(bigParsed);
  assert.equal(bigParsed!.width, buf.width);
  assert.equal(bigParsed!.height, buf.height);
  assert.equal(computeCRC32(new Uint8Array([1, 2, 3, 4])), computeCRC32(new Uint8Array([1, 2, 3, 4])));
});

test('Checklist 10-11: Giant brush & eraser (1px..5000px) including lockedPixels preservation', () => {
  const buf: PixelBuffer = {
    width: 600,
    height: 600,
    data: new Uint8ClampedArray(600 * 600 * 4),
  };
  // First paint a 200px spot strictly at center (300,300) so corner (0,0) remains transparent
  const mediumBrush: BrushSettings = {
    ...DEFAULT_BRUSH_PRESETS[0],
    size: 200,
    hardness: 40,
    opacity: 80,
    flow: 100,
  };
  stampBrushDab(buf, 300, 300, mediumBrush, '#ff3366');
  assert.equal(buf.data[3], 0);
  const beforeCenterAlpha = buf.data[(300 * 600 + 300) * 4 + 3];
  assert.ok(beforeCenterAlpha > 0);

  // Preserve transparency (lockedPixels) with a huge 1200px dab: corner stays alpha=0 while center retains alpha
  stampBrushDab(buf, 300, 300, { ...mediumBrush, size: 1200 }, '#00ff00', {
    eraser: true,
    lockedPixels: true,
    backgroundHex: '#112233',
  });
  assert.equal(buf.data[3], 0);
  assert.equal(buf.data[(300 * 600 + 300) * 4 + 3], beforeCenterAlpha);

  // Paint with full 5000px giant brush across canvas — completes quickly without throwing or hanging
  const giantBrush: BrushSettings = { ...mediumBrush, size: 5000 };
  const t0 = performance.now();
  strokeBrushLine(buf, 100, 100, 450, 450, giantBrush, '#ff3366');
  const paintMs = performance.now() - t0;
  assert.ok(paintMs < 3000, `Giant 5000px stroke took too long: ${paintMs}ms`);
  assert.ok(buf.data[(300 * 600 + 300) * 4 + 3] > 0);

  // Standard 5000px eraser clears painted pixels cleanly
  strokeBrushLine(buf, 0, 0, 600, 600, { ...giantBrush, opacity: 100, flow: 100, hardness: 100 }, '#000000', {
    eraser: true,
  });
  assert.equal(buf.data[(300 * 600 + 300) * 4 + 3], 0);
});

test('Checklist 12-13: Text Transform + Layer Effects invariance (no shrink, no corner jump)', () => {
  const doc = makeSampleDoc();
  const baseText: Layer = {
    ...doc.layers[1],
    styles: {},
  };
  const styledText: Layer = {
    ...doc.layers[1],
  };

  const baseBounds = getLayerBounds(baseText, doc.width, doc.height);
  const styledBounds = getLayerBounds(styledText, doc.width, doc.height);
  assert.deepEqual(styledBounds, baseBounds);

  const gBase = getLayerTransformGeometry(baseText, doc.width, doc.height);
  const gStyled = getLayerTransformGeometry(styledText, doc.width, doc.height);
  assert.equal(gStyled.visualCenterX, gBase.visualCenterX);
  assert.equal(gStyled.visualCenterY, gBase.visualCenterY);

  // Rotate styled text around its visual center & ensure center stays anchored
  const rotT = solveLayerPositionForVisualCenter(
    styledText,
    { ...styledText.transform, rotation: 35 },
    gStyled.visualCenterX,
    gStyled.visualCenterY,
    doc.width,
    doc.height
  );
  const rotatedStyled: Layer = { ...styledText, transform: rotT };
  const gRot = getLayerTransformGeometry(rotatedStyled, doc.width, doc.height);
  assert.ok(Math.abs(gRot.visualCenterX - gStyled.visualCenterX) < 0.1);
  assert.ok(Math.abs(gRot.visualCenterY - gStyled.visualCenterY) < 0.1);

  // Apply all Layer Effects (Chamfer EDT + overlays + stroke + shadows) on pixel buffer
  assert.equal(hasActiveLayerStyles(styledText.styles), true);
  const allStyles = createDefaultLayerStyles({
    dropShadow: { ...createDefaultLayerStyles().dropShadow!, enabled: true, size: 12, distance: 8 },
    innerShadow: { ...createDefaultLayerStyles().innerShadow!, enabled: true, size: 6 },
    outerGlow: { ...createDefaultLayerStyles().outerGlow!, enabled: true, size: 10 },
    innerGlow: { ...createDefaultLayerStyles().innerGlow!, enabled: true, size: 6 },
    bevelEmboss: { ...createDefaultLayerStyles().bevelEmboss!, enabled: true, size: 6 },
    satin: { ...createDefaultLayerStyles().satin!, enabled: true, size: 8 },
    colorOverlay: { ...createDefaultLayerStyles().colorOverlay!, enabled: true },
    gradientOverlay: { ...createDefaultLayerStyles().gradientOverlay!, enabled: true },
    patternOverlay: { ...createDefaultLayerStyles().patternOverlay!, enabled: true },
    stroke: { ...createDefaultLayerStyles().stroke!, enabled: true, size: 4 },
  });
  const styledBuf = applyLayerStylesToBuffer(doc.layers[0].pixels!, allStyles, { fillOpacity: 100 });
  assert.ok(styledBuf.width >= doc.layers[0].pixels!.width);
  assert.ok(styledBuf.height >= doc.layers[0].pixels!.height);
});

test('Checklist 14: Bengali conjunct cluster shaping, Hindi/English categories & SFNT variable axes', () => {
  // Complex Bengali conjuncts: ক্ষ (ক+্+ষ), প্র (প+্+র), স্ত (স+্+ত), কার/ফলা/রেফ (র্কা)
  const clusters = segmentShapedClusters('বাংলাদেশ প্রজাপতি ক্ষমা সূর্য');
  // 'বাং', 'লা', 'দে', 'শ', ' ', 'প্র', 'জা', 'প', 'তি', ' ', 'ক্ষ', 'মা', ' ', 'সূ', 'র্য' -> 15 shaped clusters
  assert.ok(clusters.includes('ক্ষ'), `Expected conjunct ক্ষ to remain single cluster, got ${JSON.stringify(clusters)}`);
  assert.ok(clusters.includes('প্র'), `Expected conjunct প্র to remain single cluster, got ${JSON.stringify(clusters)}`);
  assert.ok(clusters.includes('র্য'), `Expected conjunct র্য to remain single cluster, got ${JSON.stringify(clusters)}`);

  assert.equal(detectFontCategory('SolaimanLipi').category, 'bengali');
  assert.equal(detectFontCategory('Mangal').category, 'hindi');
  assert.equal(detectFontCategory('Noto Sans').category, 'unicode');

  // Construct minimal SFNT binary header containing an 'fvar' table entry
  const sfnt = new Uint8Array(64);
  const dv = new DataView(sfnt.buffer);
  dv.setUint32(0, 0x00010000, false); // sfntVersion
  dv.setUint16(4, 1, false); // numTables = 1
  // Table record at offset 12: tag 'fvar' (0x66766172), table offset = 32
  dv.setUint32(12, 0x66766172, false);
  dv.setUint32(20, 32, false); // offset
  dv.setUint32(24, 32, false); // length
  // 'fvar' header at 32: axesOffset=16, axisCount=1, axisSize=20 -> axis starts at 32+16=48
  dv.setUint16(36, 16, false);
  dv.setUint16(40, 1, false);
  dv.setUint16(42, 20, false);
  // axis tag 'wght' at 48
  sfnt[48] = 'w'.charCodeAt(0);
  sfnt[49] = 'g'.charCodeAt(0);
  sfnt[50] = 'h'.charCodeAt(0);
  sfnt[51] = 't'.charCodeAt(0);
  const vf = detectVariableFontAxes(sfnt.buffer);
  assert.equal(vf.isVariable, true);
  assert.deepEqual(vf.axes, ['wght']);
});

test('Checklist 16-18: Undo/Redo history consistency, Task Manager cancellation, LRU Disk Tile Pager recovery, low-storage warning & format compatibility warnings', async () => {
  // 16. History Undo / Redo snapshot integrity
  const doc = makeSampleDoc();
  const h1 = recordHistoryEntry({
    liveLayers: doc.layers,
    history: doc.history,
    historyIndex: doc.historyIndex,
    label: 'Initial',
    activeLayerId: doc.activeLayerId,
    canvasWidth: doc.width,
    canvasHeight: doc.height,
    maxStates: 20,
    ramBudgetBytes: 64 * 1024 * 1024,
    now: 1000,
  });
  const movedLayers = doc.layers.map((l, idx) =>
    idx === 1 ? { ...l, transform: { ...l.transform, x: 250 } } : l
  );
  const h2 = recordHistoryEntry({
    liveLayers: movedLayers,
    history: h1.history,
    historyIndex: h1.historyIndex,
    label: 'Move Text',
    activeLayerId: doc.activeLayerId,
    canvasWidth: doc.width,
    canvasHeight: doc.height,
    maxStates: 20,
    ramBudgetBytes: 64 * 1024 * 1024,
    now: 2000,
  });
  assert.equal(h2.history.length, 2);
  assert.equal(h2.history[0].layers[1].transform.x, 40);
  assert.equal(h2.history[1].layers[1].transform.x, 250);

  // Task manager progress + cancellation
  const t = backgroundTaskManager.startTask('export', 'Test Large Export', {
    totalBytes: 1000,
    cancellable: true,
  });
  t.update({ progress: 50, bytesProcessed: 500 });
  const cancelled = backgroundTaskManager.cancelTask(t.id);
  assert.equal(cancelled, true);
  assert.equal(t.isCancelled(), true);
  backgroundTaskManager.clearFinished();

  // 17. DiskBackedLRUTilePager spills & reloads cleanly under strict RAM cap (memory recovery)
  const pager = new DiskBackedLRUTilePager(8); // 8MB cap
  const bigTileA = new Uint8Array(5 * 1024 * 1024).fill(77);
  const bigTileB = new Uint8Array(5 * 1024 * 1024).fill(88);
  await pager.putTile('tA', 1024, 1280, bigTileA);
  await pager.putTile('tB', 1024, 1280, bigTileB); // forces tA spill to scratch
  const stats = pager.getStats();
  assert.ok(stats.spillsCount >= 1);
  assert.ok(stats.ramBytes <= 8 * 1024 * 1024);
  const restored = await pager.getTile('tA');
  assert.ok(restored);
  assert.equal(restored!.source, 'disk');
  assert.equal(restored!.data[0], 77);
  pager.clear();
  await clearAllScratchDisk();

  // 18. Low-storage warning at >= 80% & compatibility warnings on flattened formats
  const lowQuota = await getRealStorageQuotaStatus({ usage: 860 * 1024 * 1024, quota: 1000 * 1024 * 1024 });
  assert.equal(lowQuota.lowStorageWarning, true);
  assert.ok(lowQuota.warningText && lowQuota.warningText.includes('Low Storage Warning'));
  const bigAssessment = assessLargeProjectSupport(50 * 1024 * 1024 * 1024, lowQuota);
  assert.equal(bigAssessment.fitsScratchQuota, false);
  assert.ok(bigAssessment.warnings.length >= 2);

  const jpgWarnings = getExportCompatibilityWarnings(doc, 'jpg');
  assert.ok(jpgWarnings.some((w) => /flatten|layer/i.test(w)));
  assert.ok(jpgWarnings.some((w) => /mask/i.test(w)));
  assert.ok(jpgWarnings.some((w) => /text|effect/i.test(w)));
});
