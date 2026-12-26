import { ExportFormat } from './fileFormats';

export interface WritableFileHandleLike {
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
  queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

export interface LinkedFileInfo {
  handle: WritableFileHandleLike;
  fileName: string;
  format: ExportFormat;
  quality: number;
  includeLayers: boolean;
  includeAlpha: boolean;
}

export interface PickerTypeOption {
  description: string;
  accept: Record<string, string[]>;
}

export const FILE_FORMAT_PICKER_TYPES: Record<ExportFormat, PickerTypeOption> = {
  psd_d: { description: 'PHOTOSHOP D Project (*.PSD_D)', accept: { 'application/json': ['.psd_d'] } },
  psdl: { description: 'PHOTOSHOP D Tiled Large Project (*.PSDL)', accept: { 'application/octet-stream': ['.psdl'] } },
  psd: { description: 'Photoshop (*.PSD)', accept: { 'image/vnd.adobe.photoshop': ['.psd'] } },
  png: { description: 'PNG (*.PNG)', accept: { 'image/png': ['.png'] } },
  jpg: { description: 'JPEG (*.JPG;*.JPEG)', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } },
  webp: { description: 'WebP (*.WEBP)', accept: { 'image/webp': ['.webp'] } },
  tiff: { description: 'TIFF (*.TIF;*.TIFF)', accept: { 'image/tiff': ['.tiff', '.tif'] } },
  bigtiff: { description: 'BigTIFF 64-bit Large Image (*.BTF;*.TIF)', accept: { 'image/tiff': ['.btf', '.tiff', '.tif'] } },
  bmp: { description: 'BMP (*.BMP)', accept: { 'image/bmp': ['.bmp'] } },
  svg: { description: 'SVG (*.SVG)', accept: { 'image/svg+xml': ['.svg'] } },
  pdf: { description: 'Photoshop PDF (*.PDF)', accept: { 'application/pdf': ['.pdf'] } },
  'pdf-unmerged': { description: 'Non-Merged PDF (*.PDF)', accept: { 'application/pdf': ['.pdf'] } },
};

const OPEN_PICKER_TYPES: PickerTypeOption[] = [
  {
    description: 'Images & Photoshop Projects',
    accept: {
      'application/json': ['.psd_d'],
      'application/octet-stream': ['.psdl', '.btf'],
      'image/vnd.adobe.photoshop': ['.psd'],
      'image/png': ['.png'],
      'image/jpeg': ['.jpg', '.jpeg'],
      'image/webp': ['.webp'],
      'image/gif': ['.gif'],
      'image/bmp': ['.bmp'],
      'image/tiff': ['.tif', '.tiff', '.btf'],
      'image/svg+xml': ['.svg'],
      'application/pdf': ['.pdf'],
    },
  },
];

/** Infer an ExportFormat from a filename extension (case-insensitive). */
export function inferFormatFromFileName(fileName: string): ExportFormat | null {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();
  switch (ext) {
    case 'psd_d':
      return 'psd_d';
    case 'psdl':
      return 'psdl';
    case 'psd':
      return 'psd';
    case 'png':
      return 'png';
    case 'jpg':
    case 'jpeg':
      return 'jpg';
    case 'webp':
      return 'webp';
    case 'bmp':
      return 'bmp';
    case 'btf':
    case 'bigtiff':
      return 'bigtiff';
    case 'tif':
    case 'tiff':
      return 'tiff';
    case 'svg':
      return 'svg';
    case 'pdf':
      return 'pdf';
    default:
      return null;
  }
}

export function isWritableFormat(format: ExportFormat): boolean {
  return format !== 'pdf-unmerged';
}

export async function ensureReadWritePermission(handle: WritableFileHandleLike): Promise<boolean> {
  if (typeof handle.queryPermission === 'function') {
    try {
      const current = await handle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return true;
    } catch {
      // Proceed to requestPermission
    }
  }
  if (typeof handle.requestPermission === 'function') {
    try {
      const next = await handle.requestPermission({ mode: 'readwrite' });
      return next === 'granted';
    } catch {
      return false;
    }
  }
  // If browser omits permission query methods, assume handle returned by user picker is writable
  return true;
}

export async function overwriteHandleWithBlob(handle: WritableFileHandleLike, blob: Blob): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
}

export function supportsFileSystemAccessOpen(): boolean {
  return typeof window !== 'undefined' &&
    typeof (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker === 'function';
}

export function supportsFileSystemAccessSave(): boolean {
  return typeof window !== 'undefined' &&
    typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
}

export type OpenPickerResult =
  | { status: 'picked'; items: Array<{ file: File; handle: WritableFileHandleLike }> }
  | { status: 'cancelled' }
  | { status: 'unsupported' };

export async function pickOpenFilesWithHandles(): Promise<OpenPickerResult> {
  const showOpen = (window as unknown as {
    showOpenFilePicker?: (opts: {
      multiple?: boolean;
      excludeAcceptAllOption?: boolean;
      types?: PickerTypeOption[];
    }) => Promise<WritableFileHandleLike[]>;
  }).showOpenFilePicker;

  if (typeof showOpen !== 'function') {
    return { status: 'unsupported' };
  }

  try {
    const handles = await showOpen({
      multiple: true,
      excludeAcceptAllOption: false,
      types: OPEN_PICKER_TYPES,
    });
    const items: Array<{ file: File; handle: WritableFileHandleLike }> = [];
    for (const handle of handles) {
      const file = await handle.getFile();
      items.push({ file, handle });
    }
    return { status: 'picked', items };
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    // Cross-origin iframe or browser restriction — let caller fall back to <input type="file">
    return { status: 'unsupported' };
  }
}

export type SavePickerResult =
  | { status: 'picked'; handle: WritableFileHandleLike; format: ExportFormat }
  | { status: 'cancelled' }
  | { status: 'unsupported' };

export async function pickSaveHandleForDoc(
  suggestedBaseName: string,
  preferredFormat: ExportFormat = 'psd_d'
): Promise<SavePickerResult> {
  const showSave = (window as unknown as {
    showSaveFilePicker?: (opts: {
      suggestedName?: string;
      excludeAcceptAllOption?: boolean;
      types?: PickerTypeOption[];
    }) => Promise<WritableFileHandleLike>;
  }).showSaveFilePicker;

  if (typeof showSave !== 'function') {
    return { status: 'unsupported' };
  }

  const orderedFormats: ExportFormat[] = [
    preferredFormat,
    ...(['psd_d', 'png', 'jpg', 'psd', 'webp', 'tiff', 'bmp', 'svg', 'pdf'] as ExportFormat[]).filter(
      (f) => f !== preferredFormat
    ),
  ];

  const ext = preferredFormat === 'pdf-unmerged' ? 'pdf' : preferredFormat;
  try {
    const handle = await showSave({
      suggestedName: `${suggestedBaseName}.${ext}`,
      excludeAcceptAllOption: false,
      types: orderedFormats.map((f) => FILE_FORMAT_PICKER_TYPES[f]),
    });
    const inferred = inferFormatFromFileName(handle.name) ?? preferredFormat;
    return { status: 'picked', handle, format: inferred };
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    return { status: 'unsupported' };
  }
}
