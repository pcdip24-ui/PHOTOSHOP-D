import type { DocumentState } from './types';
import { renderDocumentRegionToCanvas } from './compositor';
import {
  planExportStrips,
  BROWSER_SINGLE_CANVAS_MAX_DIM,
  BROWSER_SINGLE_CANVAS_MAX_PIXELS,
} from './largeFormatEngine';

export interface TiledExportProgress {
  completed: number;
  total: number;
  pct: number;
  label: string;
  currentStripWidth: number;
  currentStripHeight: number;
}

export interface TiledExportManifest {
  generator: 'Photoshop D Tiled Strip Exporter';
  documentName: string;
  widthPx: number;
  heightPx: number;
  dpi: number;
  widthFt: number;
  heightFt: number;
  colorMode: string;
  format: 'png' | 'jpg';
  quality: number;
  rows: number;
  cols: number;
  tiles: Array<{
    file: string;
    x: number;
    y: number;
    width: number;
    height: number;
    row: number;
    col: number;
  }>;
  createdAt: string;
}

/**
 * Strip/tile-based high-resolution exporter for extremely large documents
 * (up to 100 ft). Never allocates one giant intermediate bitmap.
 */
export async function exportDocumentInStrips(
  doc: DocumentState,
  format: 'png' | 'jpg',
  options: {
    quality?: number;
    maxTileDim?: number;
    maxTilePixels?: number;
    onProgress?: (p: TiledExportProgress) => void;
    isCancelled?: () => boolean;
  } = {}
): Promise<{
  mode: 'single-blob' | 'strip-downloads';
  blob?: Blob;
  extension: string;
  exportedCount: number;
  manifest?: TiledExportManifest;
  cancelled: boolean;
}> {
  const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const quality = Math.max(0.1, Math.min(1, options.quality ?? 0.92));
  const strips = planExportStrips(
    doc.width,
    doc.height,
    options.maxTileDim ?? 4096,
    options.maxTilePixels ?? 8_388_608
  );

  // If the entire doc fits inside a single safe browser canvas, assemble it via strip rendering
  // onto one exact-resolution target canvas so progress & memory remain smooth.
  const canCombineSingle =
    doc.width <= BROWSER_SINGLE_CANVAS_MAX_DIM &&
    doc.height <= BROWSER_SINGLE_CANVAS_MAX_DIM &&
    doc.width * doc.height <= BROWSER_SINGLE_CANVAS_MAX_PIXELS;

  if (canCombineSingle && strips.length === 1) {
    const outCanvas = document.createElement('canvas');
    outCanvas.width = doc.width;
    outCanvas.height = doc.height;
    options.onProgress?.({
      completed: 0,
      total: 1,
      pct: 10,
      label: `Rendering full ${doc.width} × ${doc.height} px...`,
      currentStripWidth: doc.width,
      currentStripHeight: doc.height,
    });
    await new Promise<void>((r) => setTimeout(r, 0));
    if (options.isCancelled?.()) return { mode: 'single-blob', extension: format, exportedCount: 0, cancelled: true };

    renderDocumentRegionToCanvas(doc, outCanvas, { x: 0, y: 0, width: doc.width, height: doc.height }, 1, {
      fillBackground: format === 'jpg' ? '#ffffff' : undefined,
    });

    const blob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), mime, quality);
    });
    outCanvas.width = 0;
    outCanvas.height = 0;
    options.onProgress?.({
      completed: 1,
      total: 1,
      pct: 100,
      label: 'Export complete',
      currentStripWidth: doc.width,
      currentStripHeight: doc.height,
    });
    return { mode: 'single-blob', blob, extension: format, exportedCount: 1, cancelled: false };
  }

  // True zero-giant-bitmap strip export: render & download exact full-resolution tiles + JSON manifest
  const stripCanvas = document.createElement('canvas');
  const manifestTiles: TiledExportManifest['tiles'] = [];
  const safeBaseName = doc.name.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'photoshop_d_export';
  let exportedCount = 0;

  for (const strip of strips) {
    if (options.isCancelled?.()) {
      stripCanvas.width = 0;
      stripCanvas.height = 0;
      return { mode: 'strip-downloads', extension: format, exportedCount, cancelled: true };
    }

    options.onProgress?.({
      completed: strip.index,
      total: strip.total,
      pct: Math.round((strip.index / Math.max(1, strip.total)) * 100),
      label: `Rendering tile ${strip.index + 1} / ${strip.total} (${strip.width}×${strip.height} px)`,
      currentStripWidth: strip.width,
      currentStripHeight: strip.height,
    });

    renderDocumentRegionToCanvas(
      doc,
      stripCanvas,
      { x: strip.x, y: strip.y, width: strip.width, height: strip.height },
      1,
      {
        fillBackground: format === 'jpg' ? '#ffffff' : undefined,
        imageSmoothingQuality: 'high',
      }
    );

    const blob = await new Promise<Blob>((resolve, reject) => {
      stripCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error(`Tile ${strip.index + 1} encode failed`))), mime, quality);
    });

    const fileName = `${safeBaseName}_r${strip.rowIdx + 1}_c${strip.colIdx + 1}.${format}`;
    manifestTiles.push({
      file: fileName,
      x: strip.x,
      y: strip.y,
      width: strip.width,
      height: strip.height,
      row: strip.rowIdx + 1,
      col: strip.colIdx + 1,
    });

    if (typeof document !== 'undefined') {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 2500);
    }

    exportedCount++;
    // Yield to browser UI thread between strips so Cancel button and progress stay responsive
    await new Promise<void>((r) => setTimeout(r, 20));
  }

  stripCanvas.width = 0;
  stripCanvas.height = 0;

  const manifest: TiledExportManifest = {
    generator: 'Photoshop D Tiled Strip Exporter',
    documentName: doc.name,
    widthPx: doc.width,
    heightPx: doc.height,
    dpi: doc.dpi,
    widthFt: Number((doc.width / Math.max(1, doc.dpi) / 12).toFixed(2)),
    heightFt: Number((doc.height / Math.max(1, doc.dpi) / 12).toFixed(2)),
    colorMode: doc.colorMode,
    format,
    quality,
    rows: strips[0]?.rows ?? 1,
    cols: strips[0]?.cols ?? 1,
    tiles: manifestTiles,
    createdAt: new Date().toISOString(),
  };

  if (typeof document !== 'undefined') {
    const manifestBlob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(manifestBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeBaseName}_tile_manifest.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2500);
  }

  options.onProgress?.({
    completed: strips.length,
    total: strips.length,
    pct: 100,
    label: `Exported ${exportedCount} exact-resolution tiles + manifest`,
    currentStripWidth: strips[0]?.width ?? doc.width,
    currentStripHeight: strips[0]?.height ?? doc.height,
  });

  return {
    mode: 'strip-downloads',
    extension: format,
    exportedCount,
    manifest,
    cancelled: false,
  };
}
