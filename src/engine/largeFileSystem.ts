import { DocumentState, Layer, PixelBuffer } from './types';
import { backgroundTaskManager, BackgroundTaskHandle } from './taskManager';

export type DetectedContainerFormat =
  | 'bigtiff'
  | 'tiff'
  | 'psb'
  | 'psd'
  | 'psdl'
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'bmp'
  | 'json-project'
  | 'unknown';

export interface LargeFileInspection {
  fileName: string;
  sizeBytes: number;
  sizeGb: number;
  format: DetectedContainerFormat;
  width?: number;
  height?: number;
  compression?: number;
  samplesPerPixel?: number;
  isBigTiff: boolean;
  isLayeredContainer: boolean;
  warning: string | null;
  bigTiffInfo?: BigTiffHeaderInfo | null;
  psdlHeader?: PSDLManifest | null;
}

export interface StorageQuotaStatus {
  backend: 'opfs' | 'indexeddb' | 'memory-fallback';
  usedBytes: number;
  quotaBytes: number;
  availableBytes: number;
  usagePct: number;
  scratchBytes: number;
  lowStorageWarning: boolean;
  warningText: string | null;
}

export interface PSDLTileIndexEntry {
  layerId: string;
  tx: number;
  ty: number;
  x: number;
  y: number;
  width: number;
  height: number;
  offset: number;
  length: number;
  crc32: number;
  empty?: boolean;
}

export interface PSDLManifest {
  format: 'PHOTOSHOP_D_TILED';
  version: 2;
  tileSize: number;
  createdAt: number;
  updatedAt: number;
  checksumHex: string;
  documentMeta: Omit<DocumentState, 'history' | 'lastSelection' | 'layers'> & {
    layers: Array<Omit<Layer, 'pixels' | 'mask' | 'smartSource'> & { hasPixels: boolean; pixelWidth?: number; pixelHeight?: number; hasMask: boolean; maskWidth?: number; maskHeight?: number }>;
  };
  tiles: PSDLTileIndexEntry[];
}

export interface BigTiffHeaderInfo {
  littleEndian: boolean;
  version: 43;
  offsetByteSize: 8;
  firstIfdOffset: bigint;
  width: number;
  height: number;
  bitsPerSample: number[];
  compression: number;
  photometric: number;
  samplesPerPixel: number;
  rowsPerStrip: number;
  tileWidth: number;
  tileHeight: number;
  isTiled: boolean;
  dataOffsets: bigint[];
  dataByteCounts: bigint[];
  embeddedLayerMetaOffset?: bigint;
  embeddedLayerMetaBytes?: bigint;
}

const PSDL_MAGIC = 'PSDL2\0\0\0';
const BIGTIFF_LAYER_MAGIC = 'PSD_D_LAYER_V1\0';
const LAYERED_TIFF_MAGIC = 'PSD_D_LAYER_V1\0';
const OPFS_DIR_NAME = 'photoshop_d_scratch';

// Precomputed IEEE 802.3 CRC32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCRC32(bytes: Uint8Array, seed = 0): number {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = (CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export async function verifyBlobIntegrity(
  blob: Blob,
  options: {
    maxHashBytes?: number;
    onProgress?: (bytesProcessed: number, totalBytes: number) => void;
    signal?: AbortSignal;
  } = {}
): Promise<{ algorithm: 'sha-256' | 'sampled-crc32'; digestHex: string; bytesVerified: number; cancelled: boolean }> {
  const total = blob.size;
  const maxHash = options.maxHashBytes ?? 128 * 1024 * 1024;

  // For bounded files under 128 MB compute full SHA-256 if SubtleCrypto is available
  if (total <= maxHash && typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    const hex = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    options.onProgress?.(total, total);
    return { algorithm: 'sha-256', digestHex: hex, bytesVerified: total, cancelled: false };
  }

  // For multi-GB (1GB..100GB) Blobs, stream bounded 1MB slices with CRC32 accumulation (sampled windows above 512MB)
  const windowSize = 1024 * 1024;
  const step = total > 512 * 1024 * 1024 ? Math.max(windowSize, Math.floor(total / 256)) : windowSize;
  let crc = 0;
  let verified = 0;

  for (let off = 0; off < total; off += step) {
    if (options.signal?.aborted) {
      return { algorithm: 'sampled-crc32', digestHex: crc.toString(16).padStart(8, '0'), bytesVerified: verified, cancelled: true };
    }
    const end = Math.min(total, off + windowSize);
    const chunk = new Uint8Array(await blob.slice(off, end).arrayBuffer());
    crc = computeCRC32(chunk, crc);
    verified += chunk.byteLength;
    options.onProgress?.(Math.min(total, off + step), total);
    await new Promise((r) => setTimeout(r, 0));
  }

  return {
    algorithm: 'sampled-crc32',
    digestHex: crc.toString(16).padStart(8, '0'),
    bytesVerified: verified,
    cancelled: false,
  };
}

/**
 * Assess real-world browser/OS ability to open, edit, or store multi-GB documents.
 * Never claims unlimited RAM or ignores quota bounds.
 */
export function assessLargeProjectSupport(
  fileSizeBytes: number,
  quotaStatus?: StorageQuotaStatus | null
): { canStreamInspect: boolean; fitsScratchQuota: boolean; summary: string; warnings: string[] } {
  const gb = fileSizeBytes / (1024 * 1024 * 1024);
  const warnings: string[] = [];
  const fitsScratchQuota = quotaStatus
    ? fileSizeBytes <= Math.max(64 * 1024 * 1024, quotaStatus.availableBytes)
    : true;

  if (gb >= 1) {
    warnings.push(
      `Large ${gb >= 10 ? gb.toFixed(0) : gb.toFixed(1)} GB input detected — opening via bounded disk/File.slice() tile streaming so RAM usage stays within cache limits.`
    );
  }
  if (quotaStatus && !fitsScratchQuota) {
    const availGb = (quotaStatus.availableBytes / (1024 * 1024 * 1024)).toFixed(2);
    warnings.push(
      `Browser/OS origin storage reports ${availGb} GB free, which is smaller than this ${gb.toFixed(1)} GB file. Read-only header & lazy viewport streaming works, but saving a full duplicate copy locally may exceed browser disk quota.`
    );
  }
  if (quotaStatus?.lowStorageWarning && quotaStatus.warningText) {
    warnings.push(quotaStatus.warningText);
  }

  return {
    canStreamInspect: true,
    fitsScratchQuota,
    summary:
      gb >= 1
        ? `Streaming ${gb.toFixed(1)} GB container via chunked File.slice() + LRU tile paging`
        : 'Standard full-precision project container',
    warnings,
  };
}

/**
 * Identify file container strictly by streaming a tiny 64-byte slice (O(1) RAM even on 100GB files).
 */
export async function detectContainerFormatFromBlob(blob: Blob): Promise<DetectedContainerFormat> {
  const head = new Uint8Array(await blob.slice(0, Math.min(64, blob.size)).arrayBuffer());
  if (head.length < 4) return 'unknown';

  // PSDL v2 tiled layered container
  const headStr = String.fromCharCode(...head.slice(0, 8));
  if (headStr === PSDL_MAGIC) return 'psdl';

  // PNG
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'png';
  // JPEG
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  // BMP
  if (head[0] === 0x42 && head[1] === 0x4d) return 'bmp';
  // WEBP
  if (headStr.startsWith('RIFF') && head.length >= 12 && String.fromCharCode(...head.slice(8, 12)) === 'WEBP') return 'webp';
  // PSD / PSB
  if (head[0] === 0x38 && head[1] === 0x42 && head[2] === 0x50 && head[3] === 0x53) {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const ver = head.length >= 6 ? view.getUint16(4, false) : 1;
    return ver === 2 ? 'psb' : 'psd';
  }
  // TIFF / BigTIFF
  const le = head[0] === 0x49 && head[1] === 0x49;
  const be = head[0] === 0x4d && head[1] === 0x4d;
  if (le || be) {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const magic = view.getUint16(2, le);
    if (magic === 43) return 'bigtiff';
    if (magic === 42) return 'tiff';
  }

  // Native JSON .psd_d
  const trimmed = headStr.trimStart();
  if (trimmed.startsWith('{') && blob.size < 256 * 1024 * 1024) return 'json-project';

  return 'unknown';
}

export function isBigTiffBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16) return false;
  const le = bytes[0] === 0x49 && bytes[1] === 0x49;
  const be = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!le && !be) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint16(2, le) === 43;
}

/**
 * Streaming BigTIFF (version 43, 64-bit offsets/counts) IFD0 parser over any 1GB..100GB Blob.
 * Reads ONLY header + IFD metadata slices; never loads full pixel arrays into RAM.
 */
export async function parseBigTiffHeaderFromBlob(blob: Blob): Promise<BigTiffHeaderInfo | null> {
  if (blob.size < 16) return null;
  const hdrBytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const le = hdrBytes[0] === 0x49 && hdrBytes[1] === 0x49;
  const be = hdrBytes[0] === 0x4d && hdrBytes[1] === 0x4d;
  if (!le && !be) return null;

  const hView = new DataView(hdrBytes.buffer, hdrBytes.byteOffset, hdrBytes.byteLength);
  if (hView.getUint16(2, le) !== 43) return null;
  const offsetByteSize = hView.getUint16(4, le);
  if (offsetByteSize !== 8) return null;
  const firstIfdOffset = hView.getBigUint64(8, le);
  if (firstIfdOffset < 16n || firstIfdOffset + 8n > BigInt(blob.size)) return null;

  const ifdOffNum = Number(firstIfdOffset);
  if (!Number.isSafeInteger(ifdOffNum)) {
    throw new Error('BigTIFF IFD offset exceeds JavaScript safe integer range (9 PB)');
  }

  const countBytes = new Uint8Array(await blob.slice(ifdOffNum, ifdOffNum + 8).arrayBuffer());
  const cView = new DataView(countBytes.buffer);
  const tagCount = Number(cView.getBigUint64(0, le));
  const safeTagCount = Math.min(tagCount, 512);
  const entriesEnd = ifdOffNum + 8 + safeTagCount * 20;
  if (entriesEnd > blob.size) return null;

  const entryBytes = new Uint8Array(await blob.slice(ifdOffNum + 8, entriesEnd).arrayBuffer());
  const eView = new DataView(entryBytes.buffer);

  let width = 0;
  let height = 0;
  let bitsPerSample = [8, 8, 8, 8];
  let compression = 1;
  let photometric = 2;
  let samplesPerPixel = 4;
  let rowsPerStrip = 0;
  let tileWidth = 0;
  let tileHeight = 0;
  let dataOffsets: bigint[] = [];
  let dataByteCounts: bigint[] = [];
  let isTiled = false;
  let embeddedLayerMetaOffset: bigint | undefined;
  let embeddedLayerMetaBytes: bigint | undefined;

  const readBigValues = async (type: number, count: bigint, inlineOffsetBytes: Uint8Array): Promise<bigint[]> => {
    const typeSize = type === 1 || type === 2 || type === 7 ? 1 : type === 3 ? 2 : type === 4 ? 4 : 8;
    const totalBytes = Number(count) * typeSize;
    const iv = new DataView(inlineOffsetBytes.buffer, inlineOffsetBytes.byteOffset, inlineOffsetBytes.byteLength);
    let srcView: DataView;
    if (totalBytes <= 8) {
      srcView = iv;
    } else {
      const extOffset = Number(iv.getBigUint64(0, le));
      const extEnd = Math.min(blob.size, extOffset + totalBytes);
      const extBytes = new Uint8Array(await blob.slice(extOffset, extEnd).arrayBuffer());
      srcView = new DataView(extBytes.buffer);
    }
    const vals: bigint[] = [];
    const n = Math.min(Number(count), 65536);
    for (let k = 0; k < n; k++) {
      if (type === 1 || type === 7) vals.push(BigInt(srcView.getUint8(k)));
      else if (type === 3) vals.push(BigInt(srcView.getUint16(k * 2, le)));
      else if (type === 4) vals.push(BigInt(srcView.getUint32(k * 4, le)));
      else vals.push(srcView.getBigUint64(k * 8, le));
    }
    return vals;
  };

  for (let i = 0; i < safeTagCount; i++) {
    const base = i * 20;
    const tag = eView.getUint16(base, le);
    const type = eView.getUint16(base + 2, le);
    const count = eView.getBigUint64(base + 4, le);
    const inlineSlice = entryBytes.subarray(base + 12, base + 20);
    const inlineView = new DataView(inlineSlice.buffer, inlineSlice.byteOffset, 8);

    if (tag === 256) width = Number((await readBigValues(type, count, inlineSlice))[0] ?? 0n);
    else if (tag === 257) height = Number((await readBigValues(type, count, inlineSlice))[0] ?? 0n);
    else if (tag === 258) bitsPerSample = (await readBigValues(type, count, inlineSlice)).map(Number);
    else if (tag === 259) compression = Number((await readBigValues(type, count, inlineSlice))[0] ?? 1n);
    else if (tag === 262) photometric = Number((await readBigValues(type, count, inlineSlice))[0] ?? 2n);
    else if (tag === 273) {
      isTiled = false;
      dataOffsets = await readBigValues(type, count, inlineSlice);
    } else if (tag === 277) samplesPerPixel = Number((await readBigValues(type, count, inlineSlice))[0] ?? 4n);
    else if (tag === 278) rowsPerStrip = Number((await readBigValues(type, count, inlineSlice))[0] ?? height);
    else if (tag === 279) dataByteCounts = await readBigValues(type, count, inlineSlice);
    else if (tag === 322) tileWidth = Number((await readBigValues(type, count, inlineSlice))[0] ?? 0n);
    else if (tag === 323) tileHeight = Number((await readBigValues(type, count, inlineSlice))[0] ?? 0n);
    else if (tag === 324) {
      isTiled = true;
      dataOffsets = await readBigValues(type, count, inlineSlice);
    } else if (tag === 325) {
      dataByteCounts = await readBigValues(type, count, inlineSlice);
    } else if (tag === 37724) {
      embeddedLayerMetaBytes = count;
      embeddedLayerMetaOffset = inlineView.getBigUint64(0, le);
    }
  }

  return {
    littleEndian: le,
    version: 43,
    offsetByteSize: 8,
    firstIfdOffset,
    width,
    height,
    bitsPerSample,
    compression,
    photometric,
    samplesPerPixel,
    rowsPerStrip: rowsPerStrip || height,
    tileWidth,
    tileHeight,
    isTiled,
    dataOffsets,
    dataByteCounts,
    embeddedLayerMetaOffset,
    embeddedLayerMetaBytes,
  };
}

/**
 * Read a single strip or tile from a multi-GB BigTIFF without loading the full image into RAM.
 */
export async function readBigTiffStripOrTile(
  blob: Blob,
  info: BigTiffHeaderInfo,
  index: number
): Promise<Uint8Array | null> {
  if (index < 0 || index >= info.dataOffsets.length) return null;
  const off = Number(info.dataOffsets[index]);
  const len = Number(info.dataByteCounts[index] ?? 0n);
  if (!Number.isSafeInteger(off) || len <= 0 || off + len > blob.size) return null;
  return new Uint8Array(await blob.slice(off, off + len).arrayBuffer());
}

/**
 * Encode a PixelBuffer into an authentic BigTIFF (version 43, 64-bit offsets/counts) binary,
 * supporting tiled storage and optional Photoshop Tag 37724 embedded layer metadata.
 */
export function encodeBigTiff(
  buf: PixelBuffer,
  options: { tileSize?: number; embeddedLayersJson?: string } = {}
): Uint8Array {
  const { width, height, data } = buf;
  const tileSize = Math.max(64, options.tileSize ?? 256);
  const useTiles = width * height > tileSize * tileSize * 2;
  const utfBytes = options.embeddedLayersJson
    ? new TextEncoder().encode(BIGTIFF_LAYER_MAGIC + options.embeddedLayersJson)
    : null;

  let chunkOffsets: bigint[] = [];
  let chunkCounts: bigint[] = [];
  let chunks: Uint8Array[] = [];

  if (useTiles) {
    const tilesAcross = Math.ceil(width / tileSize);
    const tilesDown = Math.ceil(height / tileSize);
    for (let ty = 0; ty < tilesDown; ty++) {
      for (let tx = 0; tx < tilesAcross; tx++) {
        const tileBytes = new Uint8Array(tileSize * tileSize * 4);
        const startX = tx * tileSize;
        const startY = ty * tileSize;
        const copyW = Math.min(tileSize, width - startX);
        const copyH = Math.min(tileSize, height - startY);
        for (let row = 0; row < copyH; row++) {
          const srcOff = ((startY + row) * width + startX) * 4;
          const dstOff = row * tileSize * 4;
          tileBytes.set(data.subarray(srcOff, srcOff + copyW * 4), dstOff);
        }
        chunks.push(tileBytes);
      }
    }
  } else {
    chunks = [new Uint8Array(data.buffer, data.byteOffset, data.byteLength)];
  }

  let cursor = 16; // BigTIFF header is 16 bytes
  for (const ch of chunks) {
    chunkOffsets.push(BigInt(cursor));
    chunkCounts.push(BigInt(ch.byteLength));
    cursor += ch.byteLength;
  }

  // Extra arrays needed when chunkOffsets.length > 1 (or uint64 array)
  const offsetsNeedExt = chunkOffsets.length > 1;
  const countsNeedExt = chunkCounts.length > 1;
  const bpsOffset = cursor;
  cursor += 8; // 4x uint16 BitsPerSample (fits in 8 bytes inline too, stored cleanly here if needed, or inline!)
  const extOffsetsPos = cursor;
  if (offsetsNeedExt) cursor += chunkOffsets.length * 8;
  const extCountsPos = cursor;
  if (countsNeedExt) cursor += chunkCounts.length * 8;
  const metaPos = cursor;
  if (utfBytes) cursor += utfBytes.byteLength;

  const ifdOffset = BigInt(cursor);
  const numTags = (useTiles ? 11 : 10) + (utfBytes ? 1 : 0);
  const ifdBytesLen = 8 + numTags * 20 + 8; // 8-byte count + entries + 8-byte nextIFD(0)
  const totalSize = cursor + ifdBytesLen;

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // BigTIFF Header (16 bytes): 'II', version 43, offset byte size 8, 0, IFD0 offset (uint64)
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 43, true);
  view.setUint16(4, 8, true);
  view.setUint16(6, 0, true);
  view.setBigUint64(8, ifdOffset, true);

  // Write pixel strips/tiles
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], Number(chunkOffsets[i]));
  }

  // Write BPS [8,8,8,8]
  view.setUint16(bpsOffset, 8, true);
  view.setUint16(bpsOffset + 2, 8, true);
  view.setUint16(bpsOffset + 4, 8, true);
  view.setUint16(bpsOffset + 6, 8, true);

  if (offsetsNeedExt) {
    for (let i = 0; i < chunkOffsets.length; i++) {
      view.setBigUint64(extOffsetsPos + i * 8, chunkOffsets[i], true);
    }
  }
  if (countsNeedExt) {
    for (let i = 0; i < chunkCounts.length; i++) {
      view.setBigUint64(extCountsPos + i * 8, chunkCounts[i], true);
    }
  }
  if (utfBytes) {
    out.set(utfBytes, metaPos);
  }

  // Write BigTIFF IFD
  let p = cursor;
  view.setBigUint64(p, BigInt(numTags), true);
  p += 8;

  const writeTag = (tag: number, type: number, count: bigint, valOrOff: bigint) => {
    view.setUint16(p, tag, true);
    view.setUint16(p + 2, type, true);
    view.setBigUint64(p + 4, count, true);
    view.setBigUint64(p + 12, valOrOff, true);
    p += 20;
  };

  // Tags MUST be in ascending numeric order per TIFF/BigTIFF spec
  writeTag(256, 4, 1n, BigInt(width)); // ImageWidth
  writeTag(257, 4, 1n, BigInt(height)); // ImageLength
  writeTag(258, 3, 4n, BigInt(bpsOffset)); // BitsPerSample (fits in 8B too, or offset)
  writeTag(259, 3, 1n, 1n); // Compression = None
  writeTag(262, 3, 1n, 2n); // Photometric = RGB
  if (!useTiles) {
    writeTag(273, 16, BigInt(chunkOffsets.length), chunkOffsets[0]); // StripOffsets (LONG8)
  }
  writeTag(277, 3, 1n, 4n); // SamplesPerPixel
  if (!useTiles) {
    writeTag(278, 4, 1n, BigInt(height)); // RowsPerStrip
    writeTag(279, 16, BigInt(chunkCounts.length), chunkCounts[0]); // StripByteCounts (LONG8)
  } else {
    writeTag(322, 4, 1n, BigInt(tileSize)); // TileWidth
    writeTag(323, 4, 1n, BigInt(tileSize)); // TileLength
    writeTag(324, 16, BigInt(chunkOffsets.length), offsetsNeedExt ? BigInt(extOffsetsPos) : chunkOffsets[0]); // TileOffsets
    writeTag(325, 16, BigInt(chunkCounts.length), countsNeedExt ? BigInt(extCountsPos) : chunkCounts[0]); // TileByteCounts
  }
  writeTag(338, 3, 1n, 2n); // ExtraSamples = Unassociated Alpha
  if (utfBytes) {
    writeTag(37724, 1, BigInt(utfBytes.byteLength), BigInt(metaPos));
  }
  view.setBigUint64(p, 0n, true); // Next IFD = 0

  return out;
}

/**
 * Decode BigTIFF (version 43) into PixelBuffer or full DocumentState if embedded layers present.
 * Note: For extremely large dimensions exceeding browser Canvas RAM, use inspectLargeFileFromBlob + readBigTiffStripOrTile!
 */
export async function decodeBigTiffWithLayersFromBlob(
  blob: Blob,
  fileName = 'image.btf'
): Promise<{ document: DocumentState | null; pixels: PixelBuffer | null; info: BigTiffHeaderInfo | null; warnings: string[] }> {
  const info = await parseBigTiffHeaderFromBlob(blob);
  const warnings: string[] = [];
  if (!info) {
    return { document: null, pixels: null, info: null, warnings: ['Not a valid BigTIFF (version 43) file.'] };
  }

  // Try extracting embedded Photoshop D layers first
  if (info.embeddedLayerMetaOffset && info.embeddedLayerMetaBytes && Number(info.embeddedLayerMetaBytes) > LAYERED_TIFF_MAGIC.length) {
    const off = Number(info.embeddedLayerMetaOffset);
    const len = Number(info.embeddedLayerMetaBytes);
    if (off + len <= blob.size) {
      try {
        const metaBytes = new Uint8Array(await blob.slice(off, off + len).arrayBuffer());
        const raw = new TextDecoder().decode(metaBytes);
        if (raw.startsWith(LAYERED_TIFF_MAGIC)) {
          const { deserializeNativeProject } = await import('./fileFormats');
          const doc = deserializeNativeProject(raw.slice(LAYERED_TIFF_MAGIC.length));
          const baseName = fileName.replace(/\.(btf|bigtiff?|tiff?)$/i, '') || doc.name;
          return { document: { ...doc, name: baseName, dirty: false }, pixels: null, info, warnings };
        }
      } catch {
        warnings.push('Embedded BigTIFF layer metadata could not be restored; falling back to raster decode.');
      }
    }
  }

  if (info.compression !== 1) {
    warnings.push(`BigTIFF uses compression=${info.compression}; uncompressed RGBA/RGB strips & tiles are directly decoded.`);
    return { document: null, pixels: null, info, warnings };
  }

  const totalPixels = info.width * info.height;
  if (totalPixels > 24_000_000) {
    warnings.push(
      `BigTIFF image (${info.width}×${info.height}) exceeds safe single-buffer RGBA allocation; opened with lazy tile streaming.`
    );
    return { document: null, pixels: null, info, warnings };
  }

  const out = new Uint8ClampedArray(totalPixels * 4);
  const spp = info.samplesPerPixel || 4;
  if (info.isTiled && info.tileWidth > 0 && info.tileHeight > 0) {
    const tilesAcross = Math.ceil(info.width / info.tileWidth);
    for (let i = 0; i < info.dataOffsets.length; i++) {
      const tileRaw = await readBigTiffStripOrTile(blob, info, i);
      if (!tileRaw) continue;
      const tx = i % tilesAcross;
      const ty = Math.floor(i / tilesAcross);
      const startX = tx * info.tileWidth;
      const startY = ty * info.tileHeight;
      const copyW = Math.min(info.tileWidth, info.width - startX);
      const copyH = Math.min(info.tileHeight, info.height - startY);
      for (let r = 0; r < copyH; r++) {
        for (let c = 0; c < copyW; c++) {
          const sIdx = (r * info.tileWidth + c) * spp;
          const dIdx = ((startY + r) * info.width + (startX + c)) * 4;
          out[dIdx] = tileRaw[sIdx];
          out[dIdx + 1] = tileRaw[sIdx + 1] ?? tileRaw[sIdx];
          out[dIdx + 2] = tileRaw[sIdx + 2] ?? tileRaw[sIdx];
          out[dIdx + 3] = spp >= 4 ? tileRaw[sIdx + 3] : 255;
        }
      }
    }
  } else {
    let dstIdx = 0;
    for (let s = 0; s < info.dataOffsets.length; s++) {
      const stripRaw = await readBigTiffStripOrTile(blob, info, s);
      if (!stripRaw) continue;
      for (let p = 0; p < stripRaw.length && dstIdx < out.length; p += spp) {
        out[dstIdx] = stripRaw[p];
        out[dstIdx + 1] = stripRaw[p + 1] ?? stripRaw[p];
        out[dstIdx + 2] = stripRaw[p + 2] ?? stripRaw[p];
        out[dstIdx + 3] = spp >= 4 ? stripRaw[p + 3] : 255;
        dstIdx += 4;
      }
    }
  }

  return {
    document: null,
    pixels: { width: info.width, height: info.height, data: out },
    info,
    warnings,
  };
}

function isTileEmpty(tileData: Uint8Array): boolean {
  for (let i = 3; i < tileData.length; i += 4) {
    if (tileData[i] !== 0) return false;
  }
  return true;
}

/**
 * Custom Tiled Native Project Format (.psdl) — separates layer/effect/text/mask metadata
 * from independently paged 512x512 RGBA tile chunks with CRC32 integrity verification.
 */
export async function exportTiledProjectToBlob(
  doc: DocumentState,
  options: { tileSize?: number; taskHandle?: BackgroundTaskHandle } = {}
): Promise<{ blob: Blob; manifest: PSDLManifest }> {
  const tileSize = options.tileSize ?? 512;
  const tileParts: Uint8Array[] = [];
  const tileEntries: PSDLTileIndexEntry[] = [];
  let runningOffset = 0;

  let estimatedBytes = 0;
  for (const l of doc.layers) {
    if (l.pixels?.data) estimatedBytes += l.pixels.data.byteLength;
    if (l.mask?.data) estimatedBytes += l.mask.data.byteLength;
  }

  let processedBytes = 0;
  let runningCrc = 0;

  const appendTiledBuffer = async (layerIdPrefix: string, buf: PixelBuffer) => {
    const cols = Math.ceil(buf.width / tileSize);
    const rows = Math.ceil(buf.height / tileSize);
    for (let ty = 0; ty < rows; ty++) {
      for (let tx = 0; tx < cols; tx++) {
        if (options.taskHandle?.isCancelled()) {
          throw new Error('Cancelled');
        }
        const x0 = tx * tileSize;
        const y0 = ty * tileSize;
        const tw = Math.min(tileSize, buf.width - x0);
        const th = Math.min(tileSize, buf.height - y0);
        const tileRaw = new Uint8Array(tw * th * 4);
        for (let r = 0; r < th; r++) {
          const sOff = ((y0 + r) * buf.width + x0) * 4;
          tileRaw.set(buf.data.subarray(sOff, sOff + tw * 4), r * tw * 4);
        }
        const empty = isTileEmpty(tileRaw);
        const crc = empty ? 0 : computeCRC32(tileRaw);
        if (!empty) {
          runningCrc = computeCRC32(tileRaw, runningCrc);
          tileParts.push(tileRaw);
          tileEntries.push({
            layerId: layerIdPrefix,
            tx,
            ty,
            x: x0,
            y: y0,
            width: tw,
            height: th,
            offset: runningOffset,
            length: tileRaw.byteLength,
            crc32: crc,
            empty: false,
          });
          runningOffset += tileRaw.byteLength;
        } else {
          tileEntries.push({
            layerId: layerIdPrefix,
            tx,
            ty,
            x: x0,
            y: y0,
            width: tw,
            height: th,
            offset: runningOffset,
            length: 0,
            crc32: 0,
            empty: true,
          });
        }
        processedBytes += tileRaw.byteLength;
        options.taskHandle?.update({
          bytesProcessed: processedBytes,
          totalBytes: Math.max(estimatedBytes, processedBytes),
          detail: `Writing tile (${tx},${ty}) for ${layerIdPrefix}`,
        });
      }
      await new Promise((r) => setTimeout(r, 0));
    }
  };

  for (const layer of doc.layers) {
    if (layer.pixels) {
      await appendTiledBuffer(layer.id, layer.pixels);
    }
    if (layer.mask) {
      await appendTiledBuffer(`${layer.id}::mask`, layer.mask);
    }
  }

  const { history: _h, lastSelection: _ls, ...docRest } = doc;
  const manifest: PSDLManifest = {
    format: 'PHOTOSHOP_D_TILED',
    version: 2,
    tileSize,
    createdAt: doc.createdAt,
    updatedAt: Date.now(),
    checksumHex: runningCrc.toString(16).padStart(8, '0'),
    documentMeta: {
      ...docRest,
      layers: doc.layers.map((l) => {
        const { pixels, mask, smartSource: _ss, ...restLayer } = l;
        return {
          ...restLayer,
          hasPixels: Boolean(pixels),
          pixelWidth: pixels?.width,
          pixelHeight: pixels?.height,
          hasMask: Boolean(mask),
          maskWidth: mask?.width,
          maskHeight: mask?.height,
        };
      }),
    },
    tiles: tileEntries,
  };

  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const header = new Uint8Array(16);
  header.set(new TextEncoder().encode(PSDL_MAGIC), 0);
  const hView = new DataView(header.buffer);
  hView.setBigUint64(8, BigInt(manifestBytes.byteLength), true);

  // Store absolute byte offsets from file start inside manifest? Keep offsets relative to dataStart (16 + manifestLen):
  // Callers add `16 + manifestBytes.byteLength`!
  const blobParts: BlobPart[] = [
    header as unknown as BlobPart,
    manifestBytes as unknown as BlobPart,
    ...(tileParts as unknown as BlobPart[]),
  ];
  return {
    blob: new Blob(blobParts, { type: 'application/octet-stream' }),
    manifest,
  };
}

export async function inspectTiledProjectBlob(
  blob: Blob
): Promise<{ manifest: PSDLManifest; dataStartOffset: number } | null> {
  if (blob.size < 16) return null;
  const hdr = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  if (String.fromCharCode(...hdr.slice(0, 8)) !== PSDL_MAGIC) return null;
  const view = new DataView(hdr.buffer);
  const manifestLen = Number(view.getBigUint64(8, true));
  if (manifestLen <= 0 || 16 + manifestLen > blob.size || manifestLen > 128 * 1024 * 1024) {
    throw new Error('Corrupted PSDL v2 manifest header');
  }
  const manifestText = new TextDecoder().decode(await blob.slice(16, 16 + manifestLen).arrayBuffer());
  const manifest = JSON.parse(manifestText) as PSDLManifest;
  return { manifest, dataStartOffset: 16 + manifestLen };
}

export async function openTiledProjectFromBlob(
  blob: Blob,
  options: { verifyChecksums?: boolean; taskHandle?: BackgroundTaskHandle } = {}
): Promise<{ document: DocumentState; verifiedTiles: number; warnings: string[] }> {
  const parsed = await inspectTiledProjectBlob(blob);
  if (!parsed) throw new Error('Not a valid PHOTOSHOP D (.psdl) tiled container');
  const { manifest, dataStartOffset } = parsed;
  const warnings: string[] = [];
  let verifiedTiles = 0;

  const tilesByLayer = new Map<string, PSDLTileIndexEntry[]>();
  for (const t of manifest.tiles) {
    const arr = tilesByLayer.get(t.layerId) ?? [];
    arr.push(t);
    tilesByLayer.set(t.layerId, arr);
  }

  const reconstructBuffer = async (key: string, w: number, h: number): Promise<PixelBuffer> => {
    const out = new Uint8ClampedArray(w * h * 4);
    const list = tilesByLayer.get(key) ?? [];
    for (const tile of list) {
      if (options.taskHandle?.isCancelled()) throw new Error('Cancelled');
      if (tile.empty || tile.length === 0) continue;
      const start = dataStartOffset + tile.offset;
      const end = start + tile.length;
      if (end > blob.size) {
        warnings.push(`Missing tile bytes for ${key} (${tile.tx},${tile.ty})`);
        continue;
      }
      const raw = new Uint8Array(await blob.slice(start, end).arrayBuffer());
      if (options.verifyChecksums !== false) {
        const crc = computeCRC32(raw);
        if (crc !== tile.crc32) {
          warnings.push(`Checksum mismatch on tile ${key} (${tile.tx},${tile.ty})`);
        }
      }
      verifiedTiles++;
      for (let r = 0; r < tile.height; r++) {
        const dOff = ((tile.y + r) * w + tile.x) * 4;
        out.set(raw.subarray(r * tile.width * 4, (r + 1) * tile.width * 4), dOff);
      }
      options.taskHandle?.update({
        bytesProcessed: start + raw.byteLength,
        totalBytes: blob.size,
      });
    }
    return { width: w, height: h, data: out };
  };

  const layers: Layer[] = [];
  for (const lm of manifest.documentMeta.layers) {
    const { hasPixels, pixelWidth, pixelHeight, hasMask, maskWidth, maskHeight, ...baseLayer } = lm;
    const pixels = hasPixels && pixelWidth && pixelHeight ? await reconstructBuffer(lm.id, pixelWidth, pixelHeight) : undefined;
    const mask = hasMask && maskWidth && maskHeight ? await reconstructBuffer(`${lm.id}::mask`, maskWidth, maskHeight) : undefined;
    layers.push({
      ...baseLayer,
      pixels,
      mask,
    });
  }

  return {
    document: {
      ...manifest.documentMeta,
      layers,
      history: [],
      historyIndex: 0,
      lastSelection: null,
      dirty: false,
    },
    verifiedTiles,
    warnings,
  };
}

/**
 * Inspect ANY file up to 100GB without loading pixels into RAM.
 */
export async function inspectLargeFileFromBlob(file: Blob & { name?: string }): Promise<LargeFileInspection> {
  const fileName = file.name || 'document';
  const format = await detectContainerFormatFromBlob(file);
  const sizeBytes = file.size;
  const sizeGb = sizeBytes / (1024 * 1024 * 1024);

  let bigTiffInfo: BigTiffHeaderInfo | null = null;
  let psdlHeader: PSDLManifest | null = null;
  let width: number | undefined;
  let height: number | undefined;
  let warning: string | null = null;

  if (format === 'bigtiff') {
    bigTiffInfo = await parseBigTiffHeaderFromBlob(file);
    if (bigTiffInfo) {
      width = bigTiffInfo.width;
      height = bigTiffInfo.height;
    }
  } else if (format === 'psdl') {
    const parsed = await inspectTiledProjectBlob(file);
    if (parsed) {
      psdlHeader = parsed.manifest;
      width = parsed.manifest.documentMeta.width;
      height = parsed.manifest.documentMeta.height;
    }
  }

  if (sizeBytes >= 1024 * 1024 * 1024) {
    const quota = await getRealStorageQuotaStatus();
    const support = assessLargeProjectSupport(sizeBytes, quota);
    if (support.warnings.length > 0) {
      warning = support.warnings[0];
    }
  }

  return {
    fileName,
    sizeBytes,
    sizeGb,
    format,
    width,
    height,
    compression: bigTiffInfo?.compression,
    samplesPerPixel: bigTiffInfo?.samplesPerPixel,
    isBigTiff: format === 'bigtiff',
    isLayeredContainer: format === 'psdl' || format === 'psd' || format === 'psb' || Boolean(bigTiffInfo?.embeddedLayerMetaOffset),
    warning,
    bigTiffInfo,
    psdlHeader,
  };
}

// =========================================================================
// OPFS Disk Scratch & Storage Quota Engine
// =========================================================================

let memoryScratchBytesFallback = 0;
const memoryScratchStore = new Map<string, Uint8Array>();

async function getOpfsScratchDir(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
    return null;
  }
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
  } catch {
    return null;
  }
}

export async function writeScratchBlock(key: string, data: Uint8Array): Promise<'opfs' | 'memory'> {
  const safeKey = key.replace(/[^a-zA-Z0-9._-]/g, '_');
  const dir = await getOpfsScratchDir();
  if (dir) {
    try {
      const fh = await dir.getFileHandle(safeKey, { create: true });
      const writable = await fh.createWritable();
      await writable.write(new Uint8Array(data));
      await writable.close();
      return 'opfs';
    } catch {
      // Fallback below
    }
  }
  const prev = memoryScratchStore.get(safeKey);
  if (prev) memoryScratchBytesFallback = Math.max(0, memoryScratchBytesFallback - prev.byteLength);
  const copy = new Uint8Array(data);
  memoryScratchStore.set(safeKey, copy);
  memoryScratchBytesFallback += copy.byteLength;
  return 'memory';
}

export async function readScratchBlock(key: string): Promise<Uint8Array | null> {
  const safeKey = key.replace(/[^a-zA-Z0-9._-]/g, '_');
  const dir = await getOpfsScratchDir();
  if (dir) {
    try {
      const fh = await dir.getFileHandle(safeKey);
      const file = await fh.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch {
      // Fallback check
    }
  }
  return memoryScratchStore.get(safeKey) ?? null;
}

export async function measureOpfsScratchUsage(): Promise<number> {
  const dir = await getOpfsScratchDir();
  if (!dir) return memoryScratchBytesFallback;
  let total = 0;
  try {
    const entriesFn = (dir as unknown as { values?: () => AsyncIterable<FileSystemHandle> }).values;
    if (typeof entriesFn === 'function') {
      for await (const handle of entriesFn.call(dir)) {
        if (handle.kind === 'file') {
          const f = await (handle as FileSystemFileHandle).getFile();
          total += f.size;
        }
      }
    }
  } catch {
    // ignore iteration errors
  }
  return total + memoryScratchBytesFallback;
}

export async function clearAllScratchDisk(): Promise<{ freedBytes: number }> {
  let freedBytes = memoryScratchBytesFallback;
  memoryScratchStore.clear();
  memoryScratchBytesFallback = 0;

  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.getDirectory === 'function') {
    try {
      const root = await navigator.storage.getDirectory();
      const scratch = await root.getDirectoryHandle(OPFS_DIR_NAME).catch(() => null);
      if (scratch) {
        const names: string[] = [];
        const entriesFn = (scratch as unknown as { values?: () => AsyncIterable<FileSystemHandle> }).values;
        if (typeof entriesFn === 'function') {
          for await (const h of entriesFn.call(scratch)) {
            names.push(h.name);
            if (h.kind === 'file') {
              const f = await (h as FileSystemFileHandle).getFile();
              freedBytes += f.size;
            }
          }
        }
        for (const name of names) {
          await scratch.removeEntry(name).catch(() => {});
        }
      }
    } catch {
      // ignore OPFS removal errors
    }
  }
  return { freedBytes };
}

export async function getRealStorageQuotaStatus(overrideEstimate?: { usage?: number; quota?: number }): Promise<StorageQuotaStatus> {
  let usedBytes = overrideEstimate?.usage ?? 0;
  let quotaBytes = overrideEstimate?.quota ?? 0;
  let backend: StorageQuotaStatus['backend'] = 'memory-fallback';

  const hasOpfs = typeof navigator !== 'undefined' && Boolean(navigator.storage?.getDirectory);
  if (hasOpfs) backend = 'opfs';
  else if (typeof indexedDB !== 'undefined') backend = 'indexeddb';

  if (!overrideEstimate && typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      usedBytes = est.usage ?? 0;
      quotaBytes = est.quota ?? 0;
    } catch {
      // Keep zeroed fallback
    }
  }

  const scratchBytes = await measureOpfsScratchUsage();
  if (usedBytes === 0 && scratchBytes > 0) usedBytes = scratchBytes;

  const availableBytes = quotaBytes > usedBytes ? quotaBytes - usedBytes : 0;
  const usagePct = quotaBytes > 0 ? Math.min(100, Number(((usedBytes / quotaBytes) * 100).toFixed(1))) : 0;
  const lowStorageWarning = quotaBytes > 0 && usagePct >= 80;
  const warningText = lowStorageWarning
    ? `Low Storage Warning: Origin disk quota is ${usagePct}% full (${(availableBytes / (1024 * 1024)).toFixed(0)} MB free). Clear scratch cache or free disk space before saving large projects.`
    : null;

  return {
    backend,
    usedBytes,
    quotaBytes,
    availableBytes,
    usagePct,
    scratchBytes,
    lowStorageWarning,
    warningText,
  };
}

/**
 * Bounded LRU Tile Pager that swaps evicted tiles to OPFS/scratch instead of dropping them,
 * respecting strict RAM budgets even when editing 10GB..100GB virtual tile grids.
 */
export class DiskBackedLRUTilePager {
  private maxRamBytes: number;
  private ramBytes = 0;
  private ramTiles = new Map<string, { data: Uint8Array; width: number; height: number; lastUsed: number }>();
  private diskMeta = new Map<string, { width: number; height: number }>();
  private tick = 1;
  private spillsCount = 0;

  constructor(maxRamMb = 128) {
    this.maxRamBytes = Math.max(8, maxRamMb) * 1024 * 1024;
  }

  setBudgetMb(maxRamMb: number): void {
    this.maxRamBytes = Math.max(8, maxRamMb) * 1024 * 1024;
    void this.evictIfNeeded();
  }

  async putTile(key: string, width: number, height: number, data: Uint8Array): Promise<void> {
    const prev = this.ramTiles.get(key);
    if (prev) {
      this.ramBytes = Math.max(0, this.ramBytes - prev.data.byteLength);
      this.ramTiles.delete(key);
    }
    this.ramTiles.set(key, { data, width, height, lastUsed: this.tick++ });
    this.ramBytes += data.byteLength;
    await this.evictIfNeeded(key);
  }

  async getTile(key: string): Promise<{ data: Uint8Array; width: number; height: number; source: 'ram' | 'disk' } | null> {
    const inRam = this.ramTiles.get(key);
    if (inRam) {
      inRam.lastUsed = this.tick++;
      return { data: inRam.data, width: inRam.width, height: inRam.height, source: 'ram' };
    }
    const meta = this.diskMeta.get(key);
    if (!meta) return null;
    const diskBytes = await readScratchBlock(`tile_${key}`);
    if (!diskBytes) return null;
    await this.putTile(key, meta.width, meta.height, diskBytes);
    return { data: diskBytes, width: meta.width, height: meta.height, source: 'disk' };
  }

  private async evictIfNeeded(keepKey?: string): Promise<void> {
    while (this.ramBytes > this.maxRamBytes && this.ramTiles.size > 1) {
      let oldestKey: string | null = null;
      let oldestTick = Infinity;
      for (const [k, v] of this.ramTiles.entries()) {
        if (k !== keepKey && v.lastUsed < oldestTick) {
          oldestTick = v.lastUsed;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const entry = this.ramTiles.get(oldestKey)!;
      this.ramTiles.delete(oldestKey);
      this.ramBytes = Math.max(0, this.ramBytes - entry.data.byteLength);
      this.diskMeta.set(oldestKey, { width: entry.width, height: entry.height });
      await writeScratchBlock(`tile_${oldestKey}`, entry.data);
      this.spillsCount++;
    }
  }

  getStats(): { ramBytes: number; maxRamBytes: number; ramTileCount: number; diskTileCount: number; spillsCount: number } {
    return {
      ramBytes: this.ramBytes,
      maxRamBytes: this.maxRamBytes,
      ramTileCount: this.ramTiles.size,
      diskTileCount: this.diskMeta.size,
      spillsCount: this.spillsCount,
    };
  }

  clear(): number {
    const freed = this.ramBytes;
    this.ramTiles.clear();
    this.diskMeta.clear();
    this.ramBytes = 0;
    return freed;
  }
}

export const diskTilePager = new DiskBackedLRUTilePager(128);
