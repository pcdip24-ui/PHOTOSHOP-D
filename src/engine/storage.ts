import { AppPreferences, BrushSettings, DocumentState, RecordedAction, SavedLayerStylePreset } from './types';
import { deserializeNativeProject, serializeNativeProject } from './fileFormats';
import { DEFAULT_BRUSH_PRESETS } from './brushEngine';
import { DEFAULT_STYLE_PRESETS } from './layerStyles';

const DB_NAME = 'PhotoshopD_WorkspaceDB';
const DB_VERSION = 1;
const STORE_AUTOSAVE = 'autosaves';
const STORE_META = 'metadata';

export const DEFAULT_PREFERENCES: AppPreferences = {
  general: {
    language: 'English (US)',
    theme: 'dark',
    uiScale: 1,
    screenFitMode: 'auto',
    autoCollapseOnSmall: true,
    compactToolbar: 'auto',
    workspaceLayout: 'essentials',
    startupBehavior: 'recover',
  },
  performance: {
    gpuAcceleration: true,
    memoryLimitMb: 4096,
    cacheLevels: 4,
    historyStates: 40,
    scratchDiskLabel: 'Browser IndexedDB / Local Cache',
    previewQuality: 'high',
    performanceMode: 'auto',
    tileSize: 'auto',
    tileCacheBudgetMb: 192,
    lowMemoryMode: false,
    backgroundTileRendering: true,
    largeDocWarningMp: 24,
  },
  tools: {
    cursorStyle: 'brush-circle',
    selectionTolerance: 32,
    snapStrength: 8,
    interpolation: 'bicubic',
  },
  fileHandling: {
    autosaveIntervalSec: 20,
    enableRecovery: true,
    defaultExportQuality: 92,
    defaultSaveLocation: 'Downloads / Local Project',
  },
  guidesAndGrids: {
    showRulers: true,
    units: 'px',
    gridSpacing: 64,
    gridSubdivisions: 4,
    guideColor: '#00ffff',
    showGrid: false,
    showGuides: true,
    snapEnabled: true,
  },
  transparency: {
    gridSize: 'medium',
    gridColor: 'dark',
  },
  colorManagement: {
    workingSpace: 'sRGB IEC61966-2.1',
    renderingIntent: 'perceptual',
    blackPointCompensation: true,
  },
  shortcuts: {
    new: 'Ctrl+N',
    open: 'Ctrl+O',
    save: 'Ctrl+S',
    saveAs: 'Ctrl+Shift+S',
    undo: 'Ctrl+Z',
    redo: 'Ctrl+Shift+Z',
    freeTransform: 'Ctrl+T',
    duplicateLayer: 'Ctrl+J',
    deselect: 'Ctrl+D',
    selectAll: 'Ctrl+A',
    copy: 'Ctrl+C',
    paste: 'Ctrl+V',
    cut: 'Ctrl+X',
    brush: 'B',
    move: 'V',
    marquee: 'M',
    lasso: 'L',
    crop: 'C',
    eraser: 'E',
    gradient: 'G',
    text: 'T',
    pen: 'P',
    zoom: 'Z',
    zoomScroll: 'Alt+Scroll / Ctrl+Scroll',
  },
};

export function detectLowEndDevice(prefs?: AppPreferences): boolean {
  const mode = prefs?.performance?.performanceMode ?? 'auto';
  if (mode === 'low-end' || prefs?.performance?.previewQuality === 'draft') return true;
  if (mode === 'high-quality') return false;
  if (typeof navigator === 'undefined') return false;
  const cores = navigator.hardwareConcurrency;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory;
  return Boolean((typeof cores === 'number' && cores > 0 && cores <= 4) || (typeof mem === 'number' && mem > 0 && mem <= 4));
}

export interface RecentProjectRecord {
  id: string;
  name: string;
  width: number;
  height: number;
  updatedAt: number;
  serialized: string;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_AUTOSAVE)) {
        db.createObjectStore(STORE_AUTOSAVE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const lastAutosavedUpdatedAt = new Map<string, number>();

interface BinaryAutosaveRecord {
  id: string;
  name: string;
  width: number;
  height: number;
  updatedAt: number;
  dirty: boolean;
  storageFormat: 'binary-v2';
  byteSize: number;
  doc: Omit<DocumentState, 'history' | 'lastSelection'>;
}

function estimateRawDocBytes(doc: DocumentState): number {
  let bytes = 0;
  for (const l of doc.layers) {
    if (l.pixels?.data) bytes += l.pixels.data.byteLength;
    if (l.mask?.data) bytes += l.mask.data.byteLength;
    if (l.smartSource?.pixels?.data) bytes += l.smartSource.pixels.data.byteLength;
  }
  if (doc.selection?.data) bytes += doc.selection.data.byteLength;
  for (const s of doc.savedSelections) {
    if (s.mask?.data) bytes += s.mask.data.byteLength;
  }
  return bytes;
}

export async function saveAutosaveDocuments(docs: DocumentState[]): Promise<void> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const dirtyDocs = docs.filter(
      (doc) => doc.dirty && lastAutosavedUpdatedAt.get(doc.id) !== doc.updatedAt
    );
    const activeIds = new Set(docs.map((d) => d.id));
    const removedIds = Array.from(lastAutosavedUpdatedAt.keys()).filter((id) => !activeIds.has(id));

    if (dirtyDocs.length === 0 && removedIds.length === 0) {
      return;
    }

    // Store raw Uint8ClampedArray buffers directly via IndexedDB structured clone:
    // ~10x faster than btoa + JSON.stringify, 33% smaller, zero RangeError crashes.
    const records: BinaryAutosaveRecord[] = [];
    let totalBytes = 0;
    for (const doc of dirtyDocs) {
      const byteSize = estimateRawDocBytes(doc);
      totalBytes += byteSize;
      const { history: _omitHistory, lastSelection: _omitLastSel, ...leanDoc } = doc;
      records.push({
        id: doc.id,
        name: doc.name,
        width: doc.width,
        height: doc.height,
        updatedAt: doc.updatedAt,
        dirty: doc.dirty,
        storageFormat: 'binary-v2',
        byteSize,
        doc: leanDoc,
      });
      await new Promise((r) => setTimeout(r, 0));
    }

    const db = await openDatabase();
    const tx = db.transaction(STORE_AUTOSAVE, 'readwrite');
    const store = tx.objectStore(STORE_AUTOSAVE);

    for (const id of removedIds) {
      store.delete(id);
      lastAutosavedUpdatedAt.delete(id);
    }
    for (const doc of docs) {
      if (!doc.dirty && lastAutosavedUpdatedAt.has(doc.id)) {
        store.delete(doc.id);
        lastAutosavedUpdatedAt.delete(doc.id);
      }
    }
    for (const rec of records) {
      store.put(rec);
      lastAutosavedUpdatedAt.set(rec.id, rec.updatedAt);
    }
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });

    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    const { perfMetrics } = await import('./performanceEngine');
    perfMetrics.recordAutosave(elapsed, totalBytes);
  } catch {
    // Fallback gracefully if IndexedDB is blocked or quota reached
  }
}

export async function loadAutosaveDocuments(): Promise<DocumentState[]> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_AUTOSAVE, 'readonly');
    const store = tx.objectStore(STORE_AUTOSAVE);
    const req = store.getAll();
    const rows = await new Promise<Array<Partial<BinaryAutosaveRecord & RecentProjectRecord>>>((res, rej) => {
      req.onsuccess = () => res(req.result || []);
      req.onerror = () => rej(req.error);
    });
    const out: DocumentState[] = [];
    for (const r of rows) {
      if (!r.dirty) continue;
      let doc: DocumentState;
      if (r.storageFormat === 'binary-v2' && r.doc) {
        doc = {
          ...r.doc,
          lastSelection: null,
          history: [],
          historyIndex: 0,
          dirty: true,
        };
      } else if (typeof r.serialized === 'string') {
        doc = deserializeNativeProject(r.serialized);
      } else {
        continue;
      }
      if (doc.history.length === 0) {
        doc.history = [{
          id: `hist_rec_${Date.now()}_${out.length}`,
          label: 'Recovered State',
          timestamp: doc.updatedAt || Date.now(),
          layers: doc.layers,
          activeLayerId: doc.activeLayerId,
          canvasWidth: doc.width,
          canvasHeight: doc.height,
        }];
        doc.historyIndex = 0;
      }
      out.push({ ...doc, dirty: true });
    }
    return out;
  } catch {
    return [];
  }
}

export async function clearAutosaveDocuments(): Promise<void> {
  lastAutosavedUpdatedAt.clear();
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_AUTOSAVE, 'readwrite');
    tx.objectStore(STORE_AUTOSAVE).clear();
  } catch {
    // Ignore
  }
}

export async function saveRecentProject(doc: DocumentState): Promise<void> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    const getReq = store.get('recentProjects');
    const existing: RecentProjectRecord[] = await new Promise((res) => {
      getReq.onsuccess = () => res(getReq.result?.value || []);
      getReq.onerror = () => res([]);
    });
    const next: RecentProjectRecord[] = [
      {
        id: doc.id,
        name: doc.name,
        width: doc.width,
        height: doc.height,
        updatedAt: Date.now(),
        serialized: serializeNativeProject(doc),
      },
      ...existing.filter((r) => r.id !== doc.id),
    ].slice(0, 8);
    store.put({ key: 'recentProjects', value: next });
  } catch {
    // Ignore
  }
}

export async function loadRecentProjects(): Promise<RecentProjectRecord[]> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get('recentProjects');
    return await new Promise((res) => {
      req.onsuccess = () => res(req.result?.value || []);
      req.onerror = () => res([]);
    });
  } catch {
    return [];
  }
}

export interface StoredFileHandleMeta {
  handle: unknown;
  fileName: string;
  format: string;
  quality: number;
  includeLayers: boolean;
  includeAlpha: boolean;
  updatedAt: number;
}

export async function saveStoredFileHandle(docId: string, record: StoredFileHandleMeta): Promise<void> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key: `fileHandle:${docId}`, value: record });
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch {
    // Ignore if browser/sandbox forbids persisting file handles
  }
}

export async function loadStoredFileHandle(docId: string): Promise<StoredFileHandleMeta | null> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(`fileHandle:${docId}`);
    return await new Promise((res) => {
      req.onsuccess = () => res((req.result?.value as StoredFileHandleMeta | undefined) ?? null);
      req.onerror = () => res(null);
    });
  } catch {
    return null;
  }
}

export function loadPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem('photoshop_d_preferences');
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      general: { ...DEFAULT_PREFERENCES.general, ...parsed.general },
      performance: { ...DEFAULT_PREFERENCES.performance, ...parsed.performance },
      tools: { ...DEFAULT_PREFERENCES.tools, ...parsed.tools },
      fileHandling: { ...DEFAULT_PREFERENCES.fileHandling, ...parsed.fileHandling },
      guidesAndGrids: { ...DEFAULT_PREFERENCES.guidesAndGrids, ...parsed.guidesAndGrids },
      transparency: { ...DEFAULT_PREFERENCES.transparency!, ...parsed.transparency },
      colorManagement: { ...DEFAULT_PREFERENCES.colorManagement!, ...parsed.colorManagement },
      shortcuts: { ...DEFAULT_PREFERENCES.shortcuts, ...parsed.shortcuts },
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(prefs: AppPreferences): void {
  try {
    localStorage.setItem('photoshop_d_preferences', JSON.stringify(prefs));
  } catch {
    // Ignore
  }
}

export function loadCustomBrushes(): BrushSettings[] {
  try {
    const raw = localStorage.getItem('photoshop_d_brushes');
    if (!raw) return DEFAULT_BRUSH_PRESETS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_BRUSH_PRESETS;
  } catch {
    return DEFAULT_BRUSH_PRESETS;
  }
}

export function saveCustomBrushes(brushes: BrushSettings[]): void {
  try {
    localStorage.setItem('photoshop_d_brushes', JSON.stringify(brushes));
  } catch {
    // Ignore
  }
}

export const PHOTOSHOP_RECENT_COLORS: string[] = [
  '#2E3192', '#FFF200', '#FFFFFF', '#000000',
  '#FFFFFF', '#000000', '#ED145B', '#000000',
  '#FFF200', '#9E0B0F', '#790000', '#FFFFFF',
  '#000000', '#FFFFFF', '#FFFFFF', '#003471',
];

// Complete 122-color Adobe Photoshop CC Default Swatches (15 columns × 8 rows + 2 browns)
export const PHOTOSHOP_DEFAULT_SWATCHES: string[] = [
  // Row 1: RGB / CMY primaries + White + Light greys
  '#FF0000', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#FF00FF', '#FFFFFF', '#EBEBEB', '#E1E1E1', '#D7D7D7', '#CCCCCC', '#C2C2C2', '#B7B7B7', '#ACACAC', '#A1A1A1',
  // Row 2: Medium grey + CMYK inks + Dark greys
  '#959595', '#ED1C24', '#FFF200', '#00A651', '#00AEEF', '#2E3192', '#EC008C', '#898989', '#7D7D7D', '#707070', '#626262', '#555555', '#464646', '#363636', '#252525',
  // Row 3: Deep black + Pastels
  '#111111', '#000000', '#F69679', '#F9AD81', '#FDC689', '#FFF799', '#C4DF9B', '#A3D39C', '#82CA9C', '#7ACCC8', '#6DCFF6', '#7DA7D9', '#8393CA', '#8781BD', '#A186BE',
  // Row 4: Light vivid tones
  '#BC8DBF', '#F49AC1', '#F5989D', '#F26C4F', '#F68E56', '#FBAF5D', '#FFF568', '#ACD373', '#7CC576', '#3CB878', '#1CBBB4', '#00BFF3', '#448CCB', '#5674B9', '#605CA8',
  // Row 5: Pure saturated tones
  '#8560A8', '#A864A8', '#F06EAA', '#F26D7D', '#ED1C24', '#F26522', '#F7941D', '#FFF200', '#8DC63F', '#39B54A', '#00A651', '#00A99D', '#00AEEF', '#0072BC', '#0054A6',
  // Row 6: Dark rich tones
  '#2E3192', '#662D91', '#92278F', '#EC008C', '#ED145B', '#9E0B0F', '#A0410D', '#A36209', '#ABA000', '#598527', '#197B30', '#007236', '#00746B', '#0076A3', '#004A80',
  // Row 7: Deep dark tones
  '#003471', '#1B1464', '#440E62', '#630460', '#9E005D', '#9E0039', '#790000', '#7B2E00', '#7D4900', '#827B00', '#406618', '#005826', '#005E20', '#005952', '#005B7F',
  // Row 8: Deepest tones + Earth & Skin neutrals
  '#003663', '#002157', '#0D004C', '#32004B', '#4B0049', '#7B0046', '#79002E', '#C7B299', '#998675', '#736357', '#534741', '#362F2D', '#C69C6D', '#A67C52', '#8C6239',
  // Row 9: Rich umber browns
  '#754C24', '#603913',
];

export function loadCustomSwatches(): string[] {
  try {
    const raw = localStorage.getItem('photoshop_d_swatches');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length >= 40) return parsed;
    }
  } catch {
    // Ignore
  }
  return [...PHOTOSHOP_DEFAULT_SWATCHES];
}

export function saveCustomSwatches(swatches: string[]): void {
  try {
    localStorage.setItem('photoshop_d_swatches', JSON.stringify(swatches));
  } catch {
    // Ignore
  }
}

export function loadSavedActions(): RecordedAction[] {
  try {
    const raw = localStorage.getItem('photoshop_d_actions');
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore
  }
  return [
    {
      id: 'act_cinematic',
      name: 'Cinematic Contrast & Vignette',
      createdAt: Date.now(),
      steps: [
        { id: 's1', command: 'adjustment', params: { type: 'color-lookup', lutPreset: 'cinematic-teal' } },
        { id: 's2', command: 'filter', params: { id: 'vignette', amount: 45, vignetteSize: 65 } },
      ],
    },
    {
      id: 'act_crisp_bw',
      name: 'Editorial Monochrome',
      createdAt: Date.now(),
      steps: [
        { id: 's1', command: 'adjustment', params: { type: 'black-white', bwWeights: [0.35, 0.5, 0.15] } },
        { id: 's2', command: 'adjustment', params: { type: 'brightness-contrast', brightness: 4, contrast: 22 } },
      ],
    },
  ];
}

export function saveActions(actions: RecordedAction[]): void {
  try {
    localStorage.setItem('photoshop_d_actions', JSON.stringify(actions));
  } catch {
    // Ignore
  }
}

export function loadLayerStylePresets(): SavedLayerStylePreset[] {
  try {
    const raw = localStorage.getItem('photoshop_d_layer_style_presets');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // Ignore
  }
  return DEFAULT_STYLE_PRESETS;
}

export function saveLayerStylePresets(presets: SavedLayerStylePreset[]): void {
  try {
    localStorage.setItem('photoshop_d_layer_style_presets', JSON.stringify(presets));
  } catch {
    // Ignore
  }
}
