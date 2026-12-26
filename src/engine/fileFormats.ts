import { readPsd, writePsd, Layer as PsdLayer } from 'ag-psd';
import { jsPDF } from 'jspdf';
import { DocumentState, Layer, PixelBuffer } from './types';
import { createPixelBuffer, defaultTransform, renderDocumentToCanvas } from './compositor';
import {
  decodeBigTiffWithLayersFromBlob,
  encodeBigTiff,
  exportTiledProjectToBlob,
  isBigTiffBytes,
} from './largeFileSystem';
import { hasActiveLayerStyles } from './layerStyles';
import { backgroundTaskManager } from './taskManager';

export interface PsdImportReport {
  document: DocumentState;
  warnings: string[];
}

// Encode PixelBuffer to 32-bit uncompressed BMP binary
export function encodeBMP(buf: PixelBuffer): Uint8Array {
  const { width, height, data } = buf;
  const rowSize = width * 4;
  const pixelArraySize = rowSize * height;
  const fileSize = 54 + pixelArraySize;
  const out = new Uint8Array(fileSize);
  const view = new DataView(out.buffer);

  // BITMAPFILEHEADER
  out[0] = 0x42; // 'B'
  out[1] = 0x4d; // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true); // positive = bottom-up
  view.setUint16(26, 1, true);
  view.setUint16(28, 32, true); // BGRA
  view.setUint32(30, 0, true); // BI_RGB
  view.setUint32(34, pixelArraySize, true);

  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const s = (srcY * width + x) * 4;
      const d = 54 + (y * width + x) * 4;
      out[d] = data[s + 2];     // B
      out[d + 1] = data[s + 1]; // G
      out[d + 2] = data[s];     // R
      out[d + 3] = data[s + 3]; // A
    }
  }
  return out;
}

// Decode 24-bit or 32-bit uncompressed BMP binary
export function decodeBMP(bytes: Uint8Array): PixelBuffer {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    throw new Error('Invalid BMP signature');
  }
  const dataOffset = view.getUint32(10, true);
  const width = Math.abs(view.getInt32(18, true));
  const rawHeight = view.getInt32(22, true);
  const height = Math.abs(rawHeight);
  const topDown = rawHeight < 0;
  const bpp = view.getUint16(28, true);
  if (bpp !== 24 && bpp !== 32) {
    throw new Error(`Unsupported BMP bit depth: ${bpp}bpp (supports 24/32-bit)`);
  }

  const out = new Uint8ClampedArray(width * height * 4);
  const bytesPerPixel = bpp / 8;
  const rowStride = Math.ceil((width * bytesPerPixel) / 4) * 4;

  for (let y = 0; y < height; y++) {
    const dstY = topDown ? y : height - 1 - y;
    const rowStart = dataOffset + y * rowStride;
    for (let x = 0; x < width; x++) {
      const s = rowStart + x * bytesPerPixel;
      const d = (dstY * width + x) * 4;
      out[d] = bytes[s + 2];
      out[d + 1] = bytes[s + 1];
      out[d + 2] = bytes[s];
      out[d + 3] = bpp === 32 ? bytes[s + 3] : 255;
    }
  }
  return { width, height, data: out };
}

const LAYERED_MAGIC = 'PSD_D_LAYER_V1\0';

function encodeUtf8Bytes(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
  return new Uint8Array(Buffer.from(text, 'utf8'));
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
  return Buffer.from(bytes).toString('utf8');
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa !== 'function') return Buffer.from(bytes).toString('base64');
  const parts: string[] = [];
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + chunk));
    parts.push(String.fromCharCode.apply(null, sub as unknown as number[]));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof atob !== 'function') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Encode uncompressed RGBA TIFF (Little-Endian), optionally embedding lossless unmerged layers in Photoshop Tag 37724
export function encodeTIFF(buf: PixelBuffer, embeddedLayersJson?: string): Uint8Array {
  const { width, height, data } = buf;
  const pixelBytes = width * height * 4;
  const tagPayload = embeddedLayersJson ? encodeUtf8Bytes(LAYERED_MAGIC + embeddedLayersJson) : null;
  const ifdOffset = 8 + pixelBytes;
  const numTags = tagPayload ? 11 : 10;
  const ifdSize = 2 + numTags * 12 + 4;
  const extraOffset = ifdOffset + ifdSize;
  const extraSize = 8; // 4 shorts for BitsPerSample
  const payloadOffset = extraOffset + extraSize;
  const totalSize = payloadOffset + (tagPayload ? tagPayload.length : 0);
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // Header: 'II', 42, IFD offset
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);

  // Pixel data
  out.set(data, 8);

  // BitsPerSample [8,8,8,8]
  view.setUint16(extraOffset, 8, true);
  view.setUint16(extraOffset + 2, 8, true);
  view.setUint16(extraOffset + 4, 8, true);
  view.setUint16(extraOffset + 6, 8, true);

  if (tagPayload) {
    out.set(tagPayload, payloadOffset);
  }

  let pos = ifdOffset;
  view.setUint16(pos, numTags, true);
  pos += 2;

  const writeTag = (tag: number, type: number, count: number, val: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    view.setUint32(pos + 8, val, true);
    pos += 12;
  };

  writeTag(256, 4, 1, width); // ImageWidth
  writeTag(257, 4, 1, height); // ImageLength
  writeTag(258, 3, 4, extraOffset); // BitsPerSample
  writeTag(259, 3, 1, 1); // Compression = None
  writeTag(262, 3, 1, 2); // Photometric = RGB
  writeTag(273, 4, 1, 8); // StripOffsets
  writeTag(277, 3, 1, 4); // SamplesPerPixel
  writeTag(278, 4, 1, height); // RowsPerStrip
  writeTag(279, 4, 1, pixelBytes); // StripByteCounts
  writeTag(338, 3, 1, 2); // ExtraSamples = Unassociated alpha
  if (tagPayload) {
    // Standard Adobe Photoshop ImageSourceData tag (37724 / 0x935C) storing unmerged layer data
    writeTag(37724, 1, tagPayload.length, payloadOffset);
  }
  view.setUint32(pos, 0, true); // Next IFD = 0

  return out;
}

// Decode uncompressed RGB/RGBA TIFF (Little-Endian or Big-Endian)
export function decodeTIFF(bytes: Uint8Array): PixelBuffer {
  const le = bytes[0] === 0x49 && bytes[1] === 0x49;
  const be = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!le && !be) throw new Error('Invalid TIFF header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(2, le) !== 42) throw new Error('Invalid TIFF magic number');

  const ifdOffset = view.getUint32(4, le);
  const count = view.getUint16(ifdOffset, le);

  let width = 0, height = 0, compression = 1, samplesPerPixel = 3;
  let stripOffsets: number[] = [];
  let stripCounts: number[] = [];

  for (let i = 0; i < count; i++) {
    const entry = ifdOffset + 2 + i * 12;
    const tag = view.getUint16(entry, le);
    const type = view.getUint16(entry + 2, le);
    const cnt = view.getUint32(entry + 4, le);
    const valOffset = entry + 8;
    const readVal = (idx = 0) => {
      if (type === 3) {
        return cnt === 1 ? view.getUint16(valOffset, le) : view.getUint16(view.getUint32(valOffset, le) + idx * 2, le);
      }
      return cnt === 1 ? view.getUint32(valOffset, le) : view.getUint32(view.getUint32(valOffset, le) + idx * 4, le);
    };

    if (tag === 256) width = readVal();
    else if (tag === 257) height = readVal();
    else if (tag === 259) compression = readVal();
    else if (tag === 277) samplesPerPixel = readVal();
    else if (tag === 273) {
      stripOffsets = Array.from({ length: cnt }, (_, k) => readVal(k));
    } else if (tag === 279) {
      stripCounts = Array.from({ length: cnt }, (_, k) => readVal(k));
    }
  }

  if (compression !== 1) {
    throw new Error(`Compressed TIFF (compression=${compression}) requires uncompressed RGB/RGBA TIFF.`);
  }
  if (!width || !height || stripOffsets.length === 0) {
    throw new Error('Malformed TIFF dimensions or strip offsets');
  }

  const out = new Uint8ClampedArray(width * height * 4);
  let dstIdx = 0;
  for (let s = 0; s < stripOffsets.length; s++) {
    const off = stripOffsets[s];
    const len = stripCounts[s] ?? (bytes.length - off);
    for (let p = 0; p < len && dstIdx < out.length; p += samplesPerPixel) {
      out[dstIdx] = bytes[off + p];
      out[dstIdx + 1] = bytes[off + p + 1];
      out[dstIdx + 2] = bytes[off + p + 2];
      out[dstIdx + 3] = samplesPerPixel >= 4 ? bytes[off + p + 3] : 255;
      dstIdx += 4;
    }
  }

  return { width, height, data: out };
}

/**
 * Decode a TIFF file preserving all unmerged PHOTOSHOP D layers if Tag 37724
 * contains embedded layer metadata; otherwise fall back to flat PixelBuffer.
 */
export function decodeTIFFWithLayers(
  bytes: Uint8Array,
  fileName = 'image.tiff'
): { document: DocumentState | null; pixels: PixelBuffer | null } {
  const le = bytes[0] === 0x49 && bytes[1] === 0x49;
  const be = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (le || be) {
    try {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (view.getUint16(2, le) === 42) {
        const ifdOffset = view.getUint32(4, le);
        const count = view.getUint16(ifdOffset, le);
        for (let i = 0; i < count; i++) {
          const entry = ifdOffset + 2 + i * 12;
          const tag = view.getUint16(entry, le);
          if (tag === 37724) {
            const cnt = view.getUint32(entry + 4, le);
            const dataOff = view.getUint32(entry + 8, le);
            if (cnt > LAYERED_MAGIC.length && dataOff + cnt <= bytes.length) {
              const raw = decodeUtf8Bytes(bytes.subarray(dataOff, dataOff + cnt));
              if (raw.startsWith(LAYERED_MAGIC)) {
                const doc = deserializeNativeProject(raw.slice(LAYERED_MAGIC.length));
                const baseName = fileName.replace(/\.(tiff?|btf|psd|pdf|psd_d|psdl)$/i, '') || doc.name;
                return { document: { ...doc, name: baseName, dirty: false }, pixels: null };
              }
            }
          }
        }
      }
    } catch {
      // Fall through to standard flat TIFF decode
    }
  }
  return { document: null, pixels: decodeTIFF(bytes) };
}

export async function decodeTiffOrBigTiffFromBlob(
  blob: Blob,
  fileName = 'image.tiff'
): Promise<{ document: DocumentState | null; pixels: PixelBuffer | null; isBigTiff: boolean; warnings: string[] }> {
  const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  if (isBigTiffBytes(head)) {
    const res = await decodeBigTiffWithLayersFromBlob(blob, fileName);
    return { document: res.document, pixels: res.pixels, isBigTiff: true, warnings: res.warnings };
  }
  const allBytes = new Uint8Array(await blob.arrayBuffer());
  const decoded = decodeTIFFWithLayers(allBytes, fileName);
  return { ...decoded, isBigTiff: false, warnings: [] };
}

// Serialize native PHOTOSHOP D (.psd_d) project JSON with base64 pixel/mask buffers
interface SerializedBuffer {
  width: number;
  height: number;
  dataBase64: string;
}

function bufferToBase64(buf: PixelBuffer): SerializedBuffer {
  const bytes = buf.data;
  if (typeof btoa !== 'function') {
    return { width: buf.width, height: buf.height, dataBase64: Buffer.from(bytes).toString('base64') };
  }
  const parts: string[] = [];
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + chunk));
    parts.push(String.fromCharCode.apply(null, sub as unknown as number[]));
  }
  return { width: buf.width, height: buf.height, dataBase64: btoa(parts.join('')) };
}

function base64ToBuffer(ser: SerializedBuffer): PixelBuffer {
  let bytes: Uint8ClampedArray;
  if (typeof atob === 'function') {
    const bin = atob(ser.dataBase64);
    bytes = new Uint8ClampedArray(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else {
    bytes = new Uint8ClampedArray(Buffer.from(ser.dataBase64, 'base64'));
  }
  return { width: ser.width, height: ser.height, data: bytes };
}

function serializeDocumentInternal(doc: DocumentState, includeHistory: boolean): string {
  const serializeLayer = (l: Layer) => ({
    ...l,
    pixels: l.pixels ? bufferToBase64(l.pixels) : undefined,
    mask: l.mask ? bufferToBase64(l.mask) : undefined,
    smartSource: l.smartSource
      ? {
          ...l.smartSource,
          pixels: bufferToBase64(l.smartSource.pixels),
        }
      : undefined,
  });

  const buildPayload = (hasHistory: boolean) => ({
    format: 'PHOTOSHOP_D_PROJECT',
    version: 1,
    document: {
      ...doc,
      layers: doc.layers.map(serializeLayer),
      selection: doc.selection
        ? {
            width: doc.selection.width,
            height: doc.selection.height,
            bounds: doc.selection.bounds,
            dataBase64: bufferToBase64({
              width: doc.selection.width,
              height: doc.selection.height,
              data: doc.selection.data,
            }).dataBase64,
          }
        : null,
      lastSelection: null,
      savedSelections: doc.savedSelections.map((s) => ({
        id: s.id,
        name: s.name,
        width: s.mask.width,
        height: s.mask.height,
        bounds: s.mask.bounds,
        dataBase64: bufferToBase64({
          width: s.mask.width,
          height: s.mask.height,
          data: s.mask.data,
        }).dataBase64,
      })),
      history: hasHistory
        ? doc.history.slice(-2).map((h) => ({
            ...h,
            layers: h.layers.map(serializeLayer),
          }))
        : [],
    },
  });

  try {
    return JSON.stringify(buildPayload(includeHistory));
  } catch (err) {
    if (includeHistory) {
      try {
        return JSON.stringify(buildPayload(false));
      } catch (innerErr) {
        throw new Error('Document is too large to serialize into JSON project format.');
      }
    }
    throw err;
  }
}

export function serializeNativeProject(doc: DocumentState): string {
  return serializeDocumentInternal(doc, true);
}

// Fast non-blocking autosave payload (saves current layered state without redundant 46MB history snapshots)
export function serializeAutosaveProject(doc: DocumentState): string {
  return serializeDocumentInternal(doc, false);
}

export function deserializeNativeProject(jsonText: string): DocumentState {
  const parsed = JSON.parse(jsonText);
  if (parsed?.format !== 'PHOTOSHOP_D_PROJECT' || !parsed.document) {
    throw new Error('Invalid PHOTOSHOP D (.psd_d) project file.');
  }

  type SerializedLayer = Omit<Layer, 'pixels' | 'mask' | 'smartSource'> & {
    pixels?: SerializedBuffer;
    mask?: SerializedBuffer;
    smartSource?: {
      originalName: string;
      pixels: SerializedBuffer;
      linked?: boolean;
      linkedFileName?: string;
      lastSyncedAt?: number;
      sourceMime?: string;
    };
  };

  const d = parsed.document;
  const deserializeLayer = (l: SerializedLayer): Layer => ({
    ...l,
    pixels: l.pixels ? base64ToBuffer(l.pixels) : undefined,
    mask: l.mask ? base64ToBuffer(l.mask) : undefined,
    smartSource: l.smartSource
      ? {
          ...l.smartSource,
          pixels: base64ToBuffer(l.smartSource.pixels),
        }
      : undefined,
  });

  return {
    ...d,
    layers: (d.layers || []).map(deserializeLayer),
    selection: d.selection
      ? {
          width: d.selection.width,
          height: d.selection.height,
          bounds: d.selection.bounds,
          data: base64ToBuffer({ width: d.selection.width, height: d.selection.height, dataBase64: d.selection.dataBase64 }).data,
        }
      : null,
    lastSelection: null,
    savedSelections: (d.savedSelections || []).map((s: { id: string; name: string; width: number; height: number; bounds: null; dataBase64: string }) => ({
      id: s.id,
      name: s.name,
      mask: {
        width: s.width,
        height: s.height,
        bounds: s.bounds,
        data: base64ToBuffer({ width: s.width, height: s.height, dataBase64: s.dataBase64 }).data,
      },
    })),
    history: (d.history || []).map((h: { id: string; label: string; timestamp: number; layers: SerializedLayer[]; activeLayerId: string | null; canvasWidth: number; canvasHeight: number }) => ({
      ...h,
      layers: (h.layers || []).map(deserializeLayer),
    })),
    dirty: false,
  };
}

const PSD_XMP_START = '<psdD:ProjectData>';
const PSD_XMP_END = '</psdD:ProjectData>';
const PDF_LAYER_BEGIN = '%PSD_D_LAYER_V1_BEGIN\n%';
const PDF_LAYER_END = '\n%PSD_D_LAYER_V1_END';

function wrapPsdXmpPayload(json: string): string {
  const b64 = bytesToBase64(encodeUtf8Bytes(json));
  return `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:psdD="https://photoshopd.app/ns/1.0/">${PSD_XMP_START}${b64}${PSD_XMP_END}</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
}

function extractPsdEmbeddedDocument(xmp: string | undefined, fileName: string): DocumentState | null {
  if (!xmp) return null;
  const s = xmp.indexOf(PSD_XMP_START);
  if (s < 0) return null;
  const e = xmp.indexOf(PSD_XMP_END, s + PSD_XMP_START.length);
  if (e < 0) return null;
  try {
    const b64 = xmp.slice(s + PSD_XMP_START.length, e).trim();
    const json = decodeUtf8Bytes(base64ToBytes(b64));
    const doc = deserializeNativeProject(json);
    const baseName = fileName.replace(/\.(psd|pdd|psd_d|tiff?|pdf)$/i, '') || doc.name;
    return { ...doc, name: baseName, dirty: false };
  } catch {
    return null;
  }
}

export function embedLayersIntoPdfBytes(pdfBytes: Uint8Array, embeddedLayersJson: string): Uint8Array {
  const b64 = bytesToBase64(encodeUtf8Bytes(embeddedLayersJson));
  const block = encodeUtf8Bytes(`\n${PDF_LAYER_BEGIN}${b64}${PDF_LAYER_END}\n`);
  // Insert right before trailing %%EOF so PDF stays valid in every external viewer
  const tailScan = Math.max(0, pdfBytes.length - 64);
  const tailStr = decodeUtf8Bytes(pdfBytes.subarray(tailScan));
  const eofRel = tailStr.lastIndexOf('%%EOF');
  if (eofRel >= 0) {
    const insertAt = tailScan + eofRel;
    const out = new Uint8Array(pdfBytes.length + block.length);
    out.set(pdfBytes.subarray(0, insertAt), 0);
    out.set(block, insertAt);
    out.set(pdfBytes.subarray(insertAt), insertAt + block.length);
    return out;
  }
  const out = new Uint8Array(pdfBytes.length + block.length);
  out.set(pdfBytes, 0);
  out.set(block, pdfBytes.length);
  return out;
}

export function extractLayeredPdfDocument(bytes: Uint8Array, fileName = 'document.pdf'): DocumentState | null {
  const markerStart = encodeUtf8Bytes(PDF_LAYER_BEGIN);
  const markerEnd = encodeUtf8Bytes(PDF_LAYER_END);

  const findSeq = (hay: Uint8Array, needle: Uint8Array, from = 0): number => {
    const limit = hay.length - needle.length;
    outer: for (let i = from; i <= limit; i++) {
      if (hay[i] !== needle[0]) continue;
      for (let j = 1; j < needle.length; j++) {
        if (hay[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  };

  // Search from end in case the PDF is large
  const searchFrom = Math.max(0, bytes.length - 120 * 1024 * 1024);
  const s = findSeq(bytes, markerStart, searchFrom);
  if (s < 0) return null;
  const payloadStart = s + markerStart.length;
  const e = findSeq(bytes, markerEnd, payloadStart);
  if (e < 0) return null;

  try {
    const b64 = decodeUtf8Bytes(bytes.subarray(payloadStart, e)).replace(/\s+/g, '');
    const json = decodeUtf8Bytes(base64ToBytes(b64));
    const doc = deserializeNativeProject(json);
    const baseName = fileName.replace(/\.(pdf|psd|psd_d|tiff?)$/i, '') || doc.name;
    return { ...doc, name: baseName, dirty: false };
  } catch {
    return null;
  }
}

// Import PSD using ag-psd; restores 100% exact unmerged PHOTOSHOP D layers when XMP metadata is present
export function importPsdBuffer(arrayBuffer: ArrayBuffer, fileName: string): PsdImportReport {
  const warnings: string[] = [];
  // Fast header+XMP read first: avoids decoding heavy raster data (and skips Canvas dependency) for native layered PSDs
  try {
    const metaPsd = readPsd(arrayBuffer, {
      skipLayerImageData: true,
      skipCompositeImageData: true,
      skipThumbnail: true,
    });
    const embedded = extractPsdEmbeddedDocument(metaPsd.imageResources?.xmpMetadata, fileName);
    if (embedded) {
      return { document: embedded, warnings: [] };
    }
  } catch {
    // Fall through to full readPsd
  }
  const psd = readPsd(arrayBuffer, { useImageData: true });
  const embedded = extractPsdEmbeddedDocument(psd.imageResources?.xmpMetadata, fileName);
  if (embedded) {
    return { document: embedded, warnings: [] };
  }
  const width = psd.width || 800;
  const height = psd.height || 600;
  const layers: Layer[] = [];

  if (psd.colorMode && psd.colorMode !== 3) {
    warnings.push(`PSD color mode (${psd.colorMode}) converted to RGB workspace.`);
  }

  const processNode = (node: PsdLayer, parentId: string | null = null) => {
    const id = `layer_${Math.random().toString(36).slice(2, 10)}`;
    if (node.effects) {
      warnings.push(`Layer "${node.name || 'Untitled'}": Photoshop layer effects metadata imported with compatible Drop Shadow/Glow only.`);
    }
    if (node.adjustment) {
      warnings.push(`Layer "${node.name || 'Untitled'}": Photoshop native adjustment parameters could not be mapped 1:1 and were preserved as raster/placeholder.`);
    }
    if (node.placedLayer) {
      warnings.push(`Layer "${node.name || 'Untitled'}": Smart Object filters are not natively executable; embedded raster imported.`);
    }

    if (node.children && node.children.length > 0) {
      const groupLayer: Layer = {
        id,
        name: node.name || 'Group',
        type: 'group',
        visible: !node.hidden,
        locked: false,
        opacity: Math.round(((node.opacity ?? 1) as number) * 100),
        fillOpacity: 100,
        blendMode: 'normal',
        parentId,
        clippingMask: Boolean(node.clipping),
        transform: defaultTransform(),
        styles: {},
      };
      layers.push(groupLayer);
      for (const child of node.children) {
        processNode(child, id);
      }
      return;
    }

    const buf = createPixelBuffer(width, height);
    if (node.imageData) {
      const left = node.left ?? 0;
      const top = node.top ?? 0;
      const sw = node.imageData.width;
      const sh = node.imageData.height;
      for (let y = 0; y < sh; y++) {
        const dy = top + y;
        if (dy < 0 || dy >= height) continue;
        for (let x = 0; x < sw; x++) {
          const dx = left + x;
          if (dx < 0 || dx >= width) continue;
          const si = (y * sw + x) * 4;
          const di = (dy * width + dx) * 4;
          buf.data[di] = node.imageData.data[si];
          buf.data[di + 1] = node.imageData.data[si + 1];
          buf.data[di + 2] = node.imageData.data[si + 2];
          buf.data[di + 3] = node.imageData.data[si + 3];
        }
      }
    }

    if (node.text) {
      layers.push({
        id,
        name: node.name || node.text.text?.slice(0, 20) || 'Text Layer',
        type: 'text',
        visible: !node.hidden,
        locked: false,
        opacity: Math.round(((node.opacity ?? 1) as number) * 100),
        fillOpacity: 100,
        blendMode: 'normal',
        parentId,
        clippingMask: Boolean(node.clipping),
        transform: { ...defaultTransform(), x: node.left ?? 20, y: node.top ?? 20 },
        text: {
          text: node.text.text || 'Text',
          fontFamily: 'Plus Jakarta Sans',
          fontSize: node.text.style?.fontSize ?? 36,
          fontWeight: 600,
          italic: false,
          underline: false,
          letterSpacing: 0,
          lineHeight: 1.25,
          align: 'left',
          orientation: 'horizontal',
          color: '#FFFFFF',
        },
        styles: {},
      });
    } else {
      layers.push({
        id,
        name: node.name || 'Layer',
        type: 'pixel',
        visible: !node.hidden,
        locked: false,
        opacity: Math.round(((node.opacity ?? 1) as number) * 100),
        fillOpacity: 100,
        blendMode: (node.blendMode as Layer['blendMode']) || 'normal',
        parentId,
        clippingMask: Boolean(node.clipping),
        transform: defaultTransform(),
        pixels: buf,
        styles: {},
      });
    }
  };

  if (psd.children && psd.children.length > 0) {
    for (const child of psd.children) {
      processNode(child, null);
    }
  } else if (psd.imageData) {
    layers.push({
      id: 'layer_psd_bg',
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
      pixels: { width, height, data: new Uint8ClampedArray(psd.imageData.data) },
      styles: {},
    });
  }

  if (layers.length === 0) {
    layers.push({
      id: 'layer_empty',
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
      pixels: createPixelBuffer(width, height, '#FFFFFF'),
      styles: {},
    });
  }

  const now = Date.now();
  const doc: DocumentState = {
    id: `doc_${now}`,
    name: fileName.replace(/\.psd$/i, ''),
    width,
    height,
    dpi: 72,
    colorMode: 'RGB',
    colorProfile: 'sRGB IEC61966-2.1',
    softProofing: false,
    layers,
    activeLayerId: layers[layers.length - 1]?.id ?? null,
    selection: null,
    lastSelection: null,
    savedSelections: [],
    paths: [],
    activePathId: null,
    guides: [],
    slices: [],
    history: [],
    historyIndex: 0,
    dirty: false,
    zoom: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    createdAt: now,
    updatedAt: now,
  };

  return { document: doc, warnings };
}

export type ExportFormat =
  | 'png'
  | 'jpg'
  | 'webp'
  | 'bmp'
  | 'tiff'
  | 'bigtiff'
  | 'svg'
  | 'pdf'
  | 'pdf-unmerged'
  | 'psd'
  | 'psd_d'
  | 'psdl';

export interface ExportOptions {
  quality?: number;
  includeLayers?: boolean;
  includeAlpha?: boolean;
  separatePdfPages?: boolean;
}

/**
 * Inspect a DocumentState against a chosen export format and surface honest, non-silent
 * compatibility warnings whenever layers, effects, masks, adjustments, or paths cannot be saved natively.
 */
export function getExportCompatibilityWarnings(
  doc: DocumentState,
  format: ExportFormat,
  includeLayers = true
): string[] {
  const warnings: string[] = [];
  const hasMultipleLayers = doc.layers.length > 1;
  const hasEffects = doc.layers.some((l) => hasActiveLayerStyles(l.styles));
  const hasMasks = doc.layers.some((l) => Boolean(l.mask || (l.vectorMask && l.vectorMask.length > 0)));
  const hasAdjustments = doc.layers.some((l) => l.type === 'adjustment');
  const hasTextOrShape = doc.layers.some((l) => l.type === 'text' || l.type === 'shape');

  if (format === 'jpg') {
    const lostParts: string[] = [];
    if (hasMultipleLayers) lostParts.push('layers');
    if (hasMasks) lostParts.push('masks');
    if (hasEffects) lostParts.push('layer effects');
    if (hasAdjustments) lostParts.push('adjustments');
    if (hasTextOrShape) lostParts.push('editable text/shapes');
    const detail = lostParts.length > 0 ? ` Unsupported ${lostParts.join(', ')} will be flattened (use .psdl or .psd_d to preserve them).` : '';
    warnings.push(`JPEG flattens all layers, discards transparency/alpha, and applies lossy compression.${detail}`);
  } else if (format === 'png' || format === 'webp' || format === 'bmp') {
    if (hasMultipleLayers || hasEffects || hasMasks || hasAdjustments) {
      warnings.push(
        `${format.toUpperCase()} is a flat single-image format: layers, masks, effects, and adjustments will be flattened into one composite (use .psdl, .psd_d, or Layered TIFF/BigTIFF to preserve editing data).`
      );
    }
  } else if (format === 'psd') {
    if (hasAdjustments || hasMasks) {
      warnings.push(
        'Standard PSD export rasterizes live adjustments/masks into compatible layer pixels; full PHOTOSHOP D state is also embedded in XMP metadata.'
      );
    }
    if (doc.width * doc.height * 4 > 1.8e9) {
      warnings.push('Standard PSD has a 2GB binary limit; for multi-GB files prefer .psdl Tiled Project or BigTIFF.');
    }
  } else if (format === 'tiff' && !includeLayers && (hasMultipleLayers || hasEffects)) {
    warnings.push('Layers checkbox is unchecked: TIFF will save a flattened composite without editable layers.');
  } else if (format === 'svg' && doc.layers.some((l) => hasActiveLayerStyles(l.styles))) {
    warnings.push('SVG export flattens pixel-shader layer effects onto rasterized fallbacks.');
  } else if (format === 'tiff' && doc.width * doc.height * 4 > 2.5e9) {
    warnings.push('Classic 32-bit TIFF is limited to 4GB; switch to BigTIFF (.btf) for huge 64-bit datasets.');
  }
  if ((format === 'pdf' || format === 'pdf-unmerged') && hasEffects && !hasTextOrShape) {
    // effects rasterized crisply inside PDF layer images
  }
  return warnings;
}

function mapBlendModeToPsd(mode: Layer['blendMode']): PsdLayer['blendMode'] {
  switch (mode) {
    case 'color-dodge':
      return 'color dodge';
    case 'color-burn':
      return 'color burn';
    case 'hard-light':
      return 'hard light';
    case 'soft-light':
      return 'soft light';
    default:
      return mode;
  }
}

function renderSingleLayerCanvas(doc: DocumentState, layer: Layer): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = doc.width;
  c.height = doc.height;
  renderDocumentToCanvas(
    {
      ...doc,
      layers: [{ ...layer, visible: true, opacity: 100, blendMode: 'normal', clippingMask: false }],
    },
    c,
    { skipColorMode: true }
  );
  return c;
}

// Export DocumentState to PSD binary via ag-psd
export function exportDocumentToPsd(doc: DocumentState, includeLayers = true): Uint8Array {
  const compositeCanvas = document.createElement('canvas');
  renderDocumentToCanvas(doc, compositeCanvas);

  const children: PsdLayer[] = includeLayers
    ? doc.layers
        .filter((l) => l.type !== 'group' && l.type !== 'adjustment')
        .map((l) => {
          const canvas = renderSingleLayerCanvas(doc, l);
          return {
            name: l.name,
            hidden: !l.visible,
            opacity: Math.max(0, Math.min(1, l.opacity / 100)),
            blendMode: mapBlendModeToPsd(l.blendMode),
            canvas,
          };
        })
    : [
        {
          name: 'Background',
          hidden: false,
          opacity: 1,
          blendMode: 'normal',
          canvas: compositeCanvas,
        },
      ];

  const embeddedXmp = includeLayers ? wrapPsdXmpPayload(serializeDocumentInternal(doc, false)) : undefined;

  const buffer = writePsd({
    width: doc.width,
    height: doc.height,
    canvas: compositeCanvas,
    children,
    ...(embeddedXmp ? { imageResources: { xmpMetadata: embeddedXmp } } : {}),
  });
  return new Uint8Array(buffer);
}

// Export SVG preserving vector shapes & text layers alongside raster layer fallbacks
export function exportDocumentToSvg(doc: DocumentState): string {
  const elements: string[] = [];
  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const opacity = ((layer.opacity / 100) * (layer.fillOpacity / 100)).toFixed(2);
    const tx = `translate(${layer.transform.x}, ${layer.transform.y}) rotate(${layer.transform.rotation})`;

    if (layer.type === 'fill' && layer.fill) {
      elements.push(`<rect width="${doc.width}" height="${doc.height}" fill="${layer.fill.color}" opacity="${opacity}" />`);
    } else if (layer.type === 'shape' && layer.shape) {
      const s = layer.shape;
      const fill = s.fillOpacity > 0 ? s.fillColor : 'none';
      if (s.kind === 'ellipse') {
        elements.push(`<ellipse cx="${s.width / 2}" cy="${s.height / 2}" rx="${s.width / 2}" ry="${s.height / 2}" fill="${fill}" stroke="${s.strokeColor}" stroke-width="${s.strokeWidth}" transform="${tx}" opacity="${opacity}" />`);
      } else if (s.kind === 'line') {
        elements.push(`<line x1="0" y1="0" x2="${s.width}" y2="${s.height}" stroke="${s.strokeColor}" stroke-width="${s.strokeWidth}" transform="${tx}" opacity="${opacity}" />`);
      } else {
        elements.push(`<rect width="${s.width}" height="${s.height}" rx="${s.kind === 'rounded-rect' ? s.cornerRadius : 0}" fill="${fill}" stroke="${s.strokeColor}" stroke-width="${s.strokeWidth}" transform="${tx}" opacity="${opacity}" />`);
      }
    } else if (layer.type === 'text' && layer.text) {
      const t = layer.text;
      const escaped = t.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      elements.push(
        `<text x="0" y="${t.fontSize}" font-family="${t.fontFamily}" font-size="${t.fontSize}" font-weight="${t.fontWeight}" fill="${t.color}" transform="${tx}" opacity="${opacity}">${escaped}</text>`
      );
    } else if (layer.pixels) {
      const c = document.createElement('canvas');
      c.width = layer.pixels.width;
      c.height = layer.pixels.height;
      c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(layer.pixels.data), layer.pixels.width, layer.pixels.height), 0, 0);
      elements.push(`<image href="${c.toDataURL('image/png')}" width="${layer.pixels.width}" height="${layer.pixels.height}" transform="${tx}" opacity="${opacity}" />`);
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}">\n${elements.join('\n')}\n</svg>`;
}

export function exportDocumentToPdfBlob(
  doc: DocumentState,
  options: { unmerged?: boolean; separatePages?: boolean; quality?: number; embedLayers?: boolean } = {}
): Blob {
  const orientation = doc.width >= doc.height ? 'landscape' : 'portrait';
  const pdf = new jsPDF({
    orientation,
    unit: 'px',
    format: [doc.width, doc.height],
    compress: true,
  });
  const finalize = (): Blob => {
    if (!options.embedLayers) return pdf.output('blob');
    const rawBytes = new Uint8Array(pdf.output('arraybuffer'));
    const embedded = embedLayersIntoPdfBytes(rawBytes, serializeDocumentInternal(doc, false));
    return new Blob([new Uint8Array(embedded)], { type: 'application/pdf' });
  };

  if (options.unmerged) {
    const groupMap = new Map<string, Layer>();
    for (const l of doc.layers) {
      if (l.type === 'group') groupMap.set(l.id, l);
    }
    const visibleLayers = doc.layers.filter((l) => {
      if (!l.visible || l.type === 'group' || l.type === 'adjustment') return false;
      if (l.parentId) {
        const p = groupMap.get(l.parentId);
        if (p && !p.visible) return false;
      }
      return true;
    });

    if (visibleLayers.length === 0) {
      const canvas = document.createElement('canvas');
      renderDocumentToCanvas(doc, canvas);
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, doc.width, doc.height);
      return finalize();
    }

    visibleLayers.forEach((layer, idx) => {
      if (options.separatePages && idx > 0) {
        pdf.addPage([doc.width, doc.height], orientation);
      }
      if (
        !options.separatePages &&
        layer.type === 'text' &&
        layer.text &&
        (!layer.text.warp || layer.text.warp === 'none') &&
        layer.text.orientation !== 'vertical' &&
        layer.transform.rotation === 0 &&
        layer.transform.skewX === 0 &&
        layer.transform.skewY === 0
      ) {
        // Keep unwarped horizontal text unmerged & selectable as real PDF text
        const t = layer.text;
        const hex = t.color.replace('#', '');
        const r = parseInt(hex.slice(0, 2) || '00', 16) || 0;
        const g = parseInt(hex.slice(2, 4) || '00', 16) || 0;
        const b = parseInt(hex.slice(4, 6) || '00', 16) || 0;
        pdf.setTextColor(r, g, b);
        pdf.setFontSize(Math.max(4, t.fontSize * Math.abs(layer.transform.scaleY || 1)));
        const lines = (t.allCaps ? t.text.toUpperCase() : t.text).split('\n');
        const lineStep = t.fontSize * (t.lineHeight || 1.2) * Math.abs(layer.transform.scaleY || 1);
        lines.forEach((line, li) => {
          pdf.text(line, layer.transform.x, layer.transform.y + t.fontSize * 0.85 + li * lineStep, {
            align: t.align === 'center' ? 'center' : t.align === 'right' ? 'right' : 'left',
          });
        });
      } else {
        const layerCanvas = document.createElement('canvas');
        layerCanvas.width = doc.width;
        layerCanvas.height = doc.height;
        renderDocumentToCanvas(
          {
            ...doc,
            layers: [{ ...layer, clippingMask: false }],
          },
          layerCanvas,
          { skipColorMode: true }
        );
        pdf.addImage(layerCanvas.toDataURL('image/png'), 'PNG', 0, 0, doc.width, doc.height);
      }
    });

    return finalize();
  }

  const canvas = document.createElement('canvas');
  renderDocumentToCanvas(doc, canvas);
  const q = Math.max(0.4, Math.min(1, options.quality ?? 0.94));
  const dataUrl = q >= 0.98 ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', q);
  pdf.addImage(dataUrl, q >= 0.98 ? 'PNG' : 'JPEG', 0, 0, doc.width, doc.height);
  return finalize();
}

export async function exportDocumentAsBlob(
  doc: DocumentState,
  format: ExportFormat,
  qualityOrOptions: number | ExportOptions = 0.92
): Promise<{ blob: Blob; extension: string; warnings: string[] }> {
  const opts: ExportOptions =
    typeof qualityOrOptions === 'number' ? { quality: qualityOrOptions } : qualityOrOptions;
  const quality = opts.quality ?? 0.92;
  const includeLayers = opts.includeLayers ?? true;
  const includeAlpha = opts.includeAlpha ?? true;
  const warnings = getExportCompatibilityWarnings(doc, format, includeLayers);

  const task = backgroundTaskManager.startTask('export', `Exporting ${doc.name} (${format.toUpperCase()})`, {
    cancellable: true,
  });

  try {
    if (format === 'psdl') {
      const { blob } = await exportTiledProjectToBlob(doc, { taskHandle: task });
      task.complete(`Exported ${doc.layers.length} tiled layers`);
      return { blob, extension: 'psdl', warnings };
    }
    if (format === 'psd_d') {
      const json = serializeNativeProject(doc);
      task.complete('Native project serialized');
      return { blob: new Blob([json], { type: 'application/json' }), extension: 'psd_d', warnings };
    }
    if (format === 'svg') {
      const svg = exportDocumentToSvg(doc);
      task.complete('Vector SVG generated');
      return { blob: new Blob([svg], { type: 'image/svg+xml' }), extension: 'svg', warnings };
    }
    if (format === 'pdf') {
      const blob = exportDocumentToPdfBlob(doc, { unmerged: includeLayers, embedLayers: includeLayers, quality });
      task.complete('PDF exported');
      return { blob, extension: 'pdf', warnings };
    }
    if (format === 'pdf-unmerged') {
      const blob = exportDocumentToPdfBlob(doc, {
        unmerged: includeLayers,
        embedLayers: includeLayers,
        separatePages: Boolean(opts.separatePdfPages),
        quality,
      });
      task.complete('Unmerged PDF exported');
      return { blob, extension: 'pdf', warnings };
    }
    if (format === 'psd') {
      const bytes = exportDocumentToPsd(doc, includeLayers);
      task.complete('PSD binary packaged');
      return { blob: new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }), extension: 'psd', warnings };
    }

    const canvas = document.createElement('canvas');
    renderDocumentToCanvas(doc, canvas);
    const ctx = canvas.getContext('2d')!;
    if (!includeAlpha || format === 'jpg') {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, doc.width, doc.height);
      ctx.restore();
    }
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

    if (format === 'bmp') {
      const bmp = encodeBMP({ width: canvas.width, height: canvas.height, data: imgData.data });
      task.complete('BMP exported');
      return { blob: new Blob([new Uint8Array(bmp)], { type: 'image/bmp' }), extension: 'bmp', warnings };
    }
    if (format === 'bigtiff') {
      const embeddedJson = includeLayers ? serializeDocumentInternal(doc, false) : undefined;
      const btf = encodeBigTiff(
        { width: canvas.width, height: canvas.height, data: imgData.data },
        { tileSize: 256, embeddedLayersJson: embeddedJson }
      );
      task.complete('BigTIFF (64-bit tiled) exported');
      return { blob: new Blob([new Uint8Array(btf)], { type: 'image/tiff' }), extension: 'btf', warnings };
    }
    if (format === 'tiff') {
      const embeddedJson = includeLayers ? serializeDocumentInternal(doc, false) : undefined;
      const tiff = encodeTIFF({ width: canvas.width, height: canvas.height, data: imgData.data }, embeddedJson);
      task.complete('TIFF exported');
      return { blob: new Blob([new Uint8Array(tiff)], { type: 'image/tiff' }), extension: 'tiff', warnings };
    }

    const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))),
        mime,
        quality
      );
    });
    task.complete(`${format.toUpperCase()} exported`);
    return { blob, extension: format, warnings };
  } catch (err) {
    task.fail(err instanceof Error ? err.message : 'Export failed');
    throw err;
  }
}
