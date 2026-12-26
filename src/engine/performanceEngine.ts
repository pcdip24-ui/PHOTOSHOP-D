import type { AppPreferences, DocumentState, Layer, PixelBuffer } from './types';
import {
  classifyRamTier,
  MIN_ZOOM,
  RAM_TIER_CONFIGS,
  RamTierId,
  selectOptimalTileSize,
  MAX_SAFE_BACKING_CANVAS_DIM,
} from './largeFormatEngine';

export type PerformanceProfileId = 'low-end' | 'balanced' | 'high-quality';
export type { RamTierId };

export interface HardwareCapabilities {
  cpuCores: number;
  deviceMemoryGb: number | null;
  jsHeapLimitMb: number | null;
  jsHeapUsedMb: number | null;
  webglVersion: 0 | 1 | 2;
  webgpuSupported: boolean;
  webgpuActive: boolean;
  webgpuMaxBufferMb: number | null;
  gpuRenderer: string;
  maxTextureSize: number;
  isSoftwareGpu: boolean;
  offscreenCanvasSupported: boolean;
  workerSupported: boolean;
  detectedProfile: PerformanceProfileId;
  detectedRamTier: RamTierId;
}

export interface PerformanceProfileBudget {
  id: PerformanceProfileId;
  ramTier: RamTierId;
  label: string;
  maxMemoryMb: number;
  historyRamBudgetMb: number;
  maxHistoryStates: number;
  maxCachedLayers: number;
  maxCacheBytesMb: number;
  tileCacheBudgetMb: number;
  maxDecodeDim: number;
  maxPreviewDim: number;
  previewMaxPixels: number;
  tileSize: 256 | 512 | 1024;
  maxConcurrentWorkers: number;
  useGpuAcceleration: boolean;
  autosaveIntervalMs: number;
  lightweightEffectsPreview: boolean;
}

export interface PerformanceSnapshot {
  timestamp: number;
  profile: PerformanceProfileId;
  profileLabel: string;
  isAutoProfile: boolean;
  hardware: HardwareCapabilities;
  budget: PerformanceProfileBudget;
  jsHeapUsedMb: number | null;
  jsHeapTotalMb: number | null;
  jsHeapLimitMb: number | null;
  projectRamBytes: number;
  liveLayersBytes: number;
  historyRamBytes: number;
  historyCount: number;
  cachedLayerCount: number;
  cachedLayerBytes: number;
  lastRenderMs: number;
  avgRenderMs: number;
  fps: number;
  measuredRefreshHz: number;
  frameBudgetMs: number;
  inputEventHz: number;
  hardwareDisplaySyncActive: boolean;
  compositeWidth: number;
  compositeHeight: number;
  previewScale: number;
  activeWorkerTasks: number;
  activeScheduledTasks: number;
  serverQueueMode: string;
  serverActiveJobs: number;
  lastAutosaveMs: number;
  lastAutosaveBytes: number;
  oomGuardCount: number;
  memoryPressurePct: number;
}

let _cachedHardware: HardwareCapabilities | null = null;
const _cleanupHooks = new Set<() => number>();
const _listeners = new Set<() => void>();

export function probeWebGlCapabilities(): {
  version: 0 | 1 | 2;
  renderer: string;
  maxTextureSize: number;
  isSoftware: boolean;
} {
  if (typeof document === 'undefined') {
    return { version: 0, renderer: 'Headless / CPU', maxTextureSize: 4096, isSoftware: true };
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    let gl: WebGL2RenderingContext | WebGLRenderingContext | null = null;
    let version: 0 | 1 | 2 = 0;

    try {
      gl = canvas.getContext('webgl2', {
        failIfMajorPerformanceCaveat: false,
        antialias: false,
        depth: false,
        stencil: false,
      }) as WebGL2RenderingContext | null;
      if (gl) version = 2;
    } catch {
      gl = null;
    }

    if (!gl) {
      try {
        gl = canvas.getContext('webgl', {
          failIfMajorPerformanceCaveat: false,
          antialias: false,
          depth: false,
          stencil: false,
        }) as WebGLRenderingContext | null;
        if (gl) version = 1;
      } catch {
        gl = null;
      }
    }

    if (!gl) {
      return { version: 0, renderer: 'CPU 2D Canvas Fallback', maxTextureSize: 4096, isSoftware: true };
    }

    let renderer = version === 2 ? 'WebGL2 GPU' : 'WebGL GPU';
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        const unmasked = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
        if (typeof unmasked === 'string' && unmasked.trim()) {
          renderer = unmasked.trim();
        }
      }
    } catch {
      // Extension blocked by browser privacy policy
    }

    const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
    const isSoftware = /swiftshader|llvmpipe|software|mesa offscreen|microsoft basic render/i.test(renderer);

    // Immediately release probe context so we do not hold a WebGL slot
    try {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // ignore
    }

    return { version, renderer, maxTextureSize, isSoftware };
  } catch {
    return { version: 0, renderer: 'CPU 2D Canvas Fallback', maxTextureSize: 4096, isSoftware: true };
  }
}

export function classifyHardwareProfile(params: {
  cpuCores: number;
  deviceMemoryGb: number | null;
  jsHeapLimitMb: number | null;
  webglVersion: 0 | 1 | 2;
  isSoftwareGpu: boolean;
}): PerformanceProfileId {
  const { cpuCores, deviceMemoryGb, jsHeapLimitMb, webglVersion, isSoftwareGpu } = params;

  const isVeryLowRam = (deviceMemoryGb !== null && deviceMemoryGb <= 4) || (jsHeapLimitMb !== null && jsHeapLimitMb <= 1024);
  const isLowCpu = cpuCores > 0 && cpuCores <= 4;
  const noRealGpu = webglVersion === 0 || isSoftwareGpu;

  if (isVeryLowRam || (isLowCpu && noRealGpu) || (deviceMemoryGb !== null && deviceMemoryGb <= 2)) {
    return 'low-end';
  }

  const isHighRam = deviceMemoryGb === null ? (jsHeapLimitMb === null || jsHeapLimitMb >= 3000) : deviceMemoryGb >= 8;
  const isHighCpu = cpuCores >= 8;
  if (isHighRam && isHighCpu && webglVersion === 2 && !isSoftwareGpu) {
    return 'high-quality';
  }

  return 'balanced';
}

export function detectHardwareCapabilities(forceRefresh = false): HardwareCapabilities {
  if (_cachedHardware && !forceRefresh) return _cachedHardware;

  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const cpuCores = typeof nav?.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0
    ? nav.hardwareConcurrency
    : 4;
  const deviceMemoryRaw = (nav as { deviceMemory?: number } | undefined)?.deviceMemory;
  const deviceMemoryGb = typeof deviceMemoryRaw === 'number' && Number.isFinite(deviceMemoryRaw) && deviceMemoryRaw > 0
    ? deviceMemoryRaw
    : null;

  const perfMem = typeof performance !== 'undefined'
    ? (performance as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory
    : undefined;
  const jsHeapLimitMb = perfMem?.jsHeapSizeLimit ? Math.round(perfMem.jsHeapSizeLimit / (1024 * 1024)) : null;
  const jsHeapUsedMb = perfMem?.usedJSHeapSize ? Math.round(perfMem.usedJSHeapSize / (1024 * 1024)) : null;

  const gpu = probeWebGlCapabilities();
  const webgpuSupported = Boolean(nav && 'gpu' in nav && (nav as unknown as { gpu?: unknown }).gpu);
  const offscreenCanvasSupported = typeof OffscreenCanvas !== 'undefined';
  const workerSupported = typeof Worker !== 'undefined';

  const detectedProfile = classifyHardwareProfile({
    cpuCores,
    deviceMemoryGb,
    jsHeapLimitMb,
    webglVersion: gpu.version,
    isSoftwareGpu: gpu.isSoftware,
  });
  const detectedRamTier = classifyRamTier(deviceMemoryGb, jsHeapLimitMb);

  _cachedHardware = {
    cpuCores,
    deviceMemoryGb,
    jsHeapLimitMb,
    jsHeapUsedMb,
    webglVersion: gpu.version,
    webgpuSupported,
    webgpuActive: _webgpuProbeCache?.active ?? false,
    webgpuMaxBufferMb: _webgpuProbeCache?.maxBufferMb ?? null,
    gpuRenderer: gpu.renderer,
    maxTextureSize: gpu.maxTextureSize,
    isSoftwareGpu: gpu.isSoftware,
    offscreenCanvasSupported,
    workerSupported,
    detectedProfile,
    detectedRamTier,
  };
  return _cachedHardware;
}

let _webgpuProbeCache: { active: boolean; maxBufferMb: number | null; label: string } | null = null;

export async function probeWebGpuCapabilitiesAsync(): Promise<{
  active: boolean;
  maxBufferMb: number | null;
  label: string;
}> {
  if (_webgpuProbeCache) return _webgpuProbeCache;
  try {
    const navGpu = (typeof navigator !== 'undefined'
      ? (navigator as unknown as {
          gpu?: {
            requestAdapter?: () => Promise<{
              limits?: { maxBufferSize?: number };
              info?: { architecture?: string; vendor?: string; description?: string };
            } | null>;
          };
        }).gpu
      : undefined);
    if (!navGpu || typeof navGpu.requestAdapter !== 'function') {
      _webgpuProbeCache = { active: false, maxBufferMb: null, label: 'WebGPU Unavailable' };
      return _webgpuProbeCache;
    }
    const adapter = await navGpu.requestAdapter();
    if (!adapter) {
      _webgpuProbeCache = { active: false, maxBufferMb: null, label: 'WebGPU Adapter Unavailable' };
      return _webgpuProbeCache;
    }
    const maxBuf = adapter.limits?.maxBufferSize ? Math.round(adapter.limits.maxBufferSize / (1024 * 1024)) : null;
    const desc = adapter.info?.description || adapter.info?.architecture || adapter.info?.vendor || 'WebGPU Adapter';
    _webgpuProbeCache = { active: true, maxBufferMb: maxBuf, label: desc };
    if (_cachedHardware) {
      _cachedHardware = {
        ..._cachedHardware,
        webgpuActive: true,
        webgpuMaxBufferMb: maxBuf,
      };
    }
    return _webgpuProbeCache;
  } catch {
    _webgpuProbeCache = { active: false, maxBufferMb: null, label: 'WebGPU Fallback' };
    return _webgpuProbeCache;
  }
}

export function estimateGpuMemoryBytes(snap: Pick<PerformanceSnapshot, 'compositeWidth' | 'compositeHeight' | 'cachedLayerBytes'>): number {
  const compositeTex = Math.max(0, snap.compositeWidth) * Math.max(0, snap.compositeHeight) * 4 * 2;
  return compositeTex + Math.max(0, snap.cachedLayerBytes);
}

export function resolveEffectiveRamTier(prefs?: AppPreferences): RamTierId {
  const mode = prefs?.performance?.performanceMode ?? 'auto';
  if (mode === '2gb' || mode === '4gb' || mode === '6gb' || mode === '8gb' || mode === '12gb' || mode === '16gb') {
    return mode;
  }
  if (prefs?.performance?.lowMemoryMode) return '2gb';
  if (mode === 'low-end') return '4gb';
  if (mode === 'balanced') return '8gb';
  if (mode === 'high-quality') return '16gb';
  if (prefs?.performance?.previewQuality === 'draft') return '4gb';
  return detectHardwareCapabilities().detectedRamTier;
}

export function getProfileBudget(
  profile: PerformanceProfileId,
  prefs?: AppPreferences
): PerformanceProfileBudget {
  const hw = detectHardwareCapabilities();
  const ramTier = resolveEffectiveRamTier(prefs);
  const tierCfg = RAM_TIER_CONFIGS[ramTier];
  const userGpu = prefs?.performance?.gpuAcceleration !== false;
  const userLimitMb = prefs?.performance?.memoryLimitMb;
  const userHistoryMax = prefs?.performance?.historyStates;
  const userTilePref = prefs?.performance?.tileSize ?? 'auto';
  const userTileBudgetMb = prefs?.performance?.tileCacheBudgetMb;
  const maxMemoryMb = userLimitMb ? Math.max(256, Math.min(4096, userLimitMb)) : tierCfg.maxMemoryMb;
  const effectiveMaxMemoryMb =
    ramTier === '2gb' || ramTier === '4gb'
      ? Math.min(tierCfg.maxMemoryMb, maxMemoryMb)
      : maxMemoryMb;
  const tileSize = selectOptimalTileSize(ramTier, userTilePref);
  const tileCacheBudgetMb =
    typeof userTileBudgetMb === 'number' && Number.isFinite(userTileBudgetMb) && userTileBudgetMb >= 16
      ? Math.min(1024, Math.round(userTileBudgetMb))
      : tierCfg.tileCacheBudgetMb;
  const maxPreviewDim = Math.min(MAX_SAFE_BACKING_CANVAS_DIM, hw.maxTextureSize || MAX_SAFE_BACKING_CANVAS_DIM, tierCfg.maxPreviewDim);

  return {
    id: profile,
    ramTier,
    label: tierCfg.label,
    maxMemoryMb: effectiveMaxMemoryMb,
    historyRamBudgetMb: Math.min(tierCfg.historyRamBudgetMb, Math.round(effectiveMaxMemoryMb * 0.35)),
    maxHistoryStates: Math.max(8, Math.min(tierCfg.maxHistoryStates, userHistoryMax ?? tierCfg.maxHistoryStates)),
    maxCachedLayers: tierCfg.maxCachedLayers,
    maxCacheBytesMb: tierCfg.maxCacheBytesMb,
    tileCacheBudgetMb,
    maxDecodeDim: tierCfg.maxDecodeDim,
    maxPreviewDim,
    previewMaxPixels: tierCfg.previewMaxPixels,
    tileSize,
    maxConcurrentWorkers:
      ramTier === '2gb' || ramTier === '4gb'
        ? 1
        : Math.max(1, Math.min(ramTier === '16gb' ? 4 : 2, Math.floor(hw.cpuCores / 2))),
    useGpuAcceleration: userGpu && hw.webglVersion > 0 && !(ramTier === '2gb' && hw.isSoftwareGpu),
    autosaveIntervalMs: (prefs?.fileHandling?.autosaveIntervalSec ? prefs.fileHandling.autosaveIntervalSec * 1000 : tierCfg.autosaveIntervalMs),
    lightweightEffectsPreview: tierCfg.lightweightEffectsPreview || Boolean(prefs?.performance?.lowMemoryMode),
  };
}

export function resolveEffectiveProfile(prefs?: AppPreferences): PerformanceProfileId {
  const mode = prefs?.performance?.performanceMode ?? 'auto';
  if (mode === 'low-end' || mode === '2gb' || mode === '4gb') return 'low-end';
  if (mode === 'balanced' || mode === '6gb' || mode === '8gb') return 'balanced';
  if (mode === 'high-quality' || mode === '12gb' || mode === '16gb') return 'high-quality';
  if (prefs?.performance?.lowMemoryMode || prefs?.performance?.previewQuality === 'draft') return 'low-end';
  return detectHardwareCapabilities().detectedProfile;
}

export function computeAdaptivePreviewScale(
  width: number,
  height: number,
  prefs?: AppPreferences
): number {
  const profile = resolveEffectiveProfile(prefs);
  const budget = getProfileBudget(profile, prefs);
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const pixels = safeW * safeH;
  const maxDim = Math.max(safeW, safeH);
  if (pixels <= budget.previewMaxPixels && maxDim <= budget.maxPreviewDim) return 1;
  const scaleByPixels = Math.sqrt(budget.previewMaxPixels / pixels);
  const scaleByDim = budget.maxPreviewDim / maxDim;
  const rawScale = Math.min(scaleByPixels, scaleByDim);
  // Allow down to MIN_ZOOM (0.005) so 100-ft banners (86,400 px) stay safely under GPU max texture size!
  const floored = Math.floor(rawScale * 10000) / 10000;
  return Math.max(MIN_ZOOM, Math.min(1, floored));
}

export function estimatePixelBufferBytes(buf?: PixelBuffer | null): number {
  if (!buf) return 0;
  return buf.data.byteLength;
}

export function estimateDocumentMemoryBytes(doc: DocumentState): {
  liveLayersBytes: number;
  historyRamBytes: number;
  selectionBytes: number;
  totalBytes: number;
} {
  const seen = new Set<ArrayBufferLike>();
  let liveLayersBytes = 0;
  let historyRamBytes = 0;
  let selectionBytes = 0;

  const countLayer = (l: Layer, bucket: 'live' | 'history') => {
    const bufs: Array<PixelBuffer | undefined> = [l.pixels, l.mask, l.smartSource?.pixels];
    for (const b of bufs) {
      if (!b?.data?.buffer) continue;
      if (seen.has(b.data.buffer)) continue;
      seen.add(b.data.buffer);
      if (bucket === 'live') liveLayersBytes += b.data.byteLength;
      else historyRamBytes += b.data.byteLength;
    }
  };

  for (const l of doc.layers) countLayer(l, 'live');
  for (const h of doc.history) {
    for (const l of h.layers) countLayer(l, 'history');
  }

  if (doc.selection?.data?.buffer && !seen.has(doc.selection.data.buffer)) {
    seen.add(doc.selection.data.buffer);
    selectionBytes += doc.selection.data.byteLength;
  }
  if (doc.lastSelection?.data?.buffer && !seen.has(doc.lastSelection.data.buffer)) {
    seen.add(doc.lastSelection.data.buffer);
    selectionBytes += doc.lastSelection.data.byteLength;
  }
  for (const s of doc.savedSelections) {
    if (s.mask?.data?.buffer && !seen.has(s.mask.data.buffer)) {
      seen.add(s.mask.data.buffer);
      selectionBytes += s.mask.data.byteLength;
    }
  }

  return {
    liveLayersBytes,
    historyRamBytes,
    selectionBytes,
    totalBytes: liveLayersBytes + historyRamBytes + selectionBytes,
  };
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// ---------- Adaptive Hardware Display Sync Monitor ----------

/**
 * Measures real requestAnimationFrame intervals (dt >= 1.0ms) without hardcoding,
 * dynamically determining actual hardware refresh rates (e.g. 60Hz, 75Hz, 120Hz, 144Hz, 240Hz, 360Hz, 720Hz).
 * Never fabricates 720Hz on lower-refresh hardware.
 */
export class DisplaySyncMonitor {
  private lastRafTs = 0;
  private intervalSamples: number[] = [];
  private measuredHz = 60;
  private inputEventCount = 0;
  private lastInputWindowTs = 0;
  private measuredInputHz = 0;
  private rafHandle: number | null = null;
  private running = false;

  start() {
    if (this.running || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
    this.running = true;
    this.lastInputWindowTs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tick = (now: number) => {
      if (!this.running) return;
      if (this.lastRafTs > 0) {
        const dt = now - this.lastRafTs;
        // Accept valid hardware frame deltas between 1.0ms (up to ~1000Hz displays) and 65ms (>15Hz)
        if (dt >= 0.95 && dt <= 65) {
          this.intervalSamples.push(dt);
          if (this.intervalSamples.length > 60) {
            this.intervalSamples.shift();
          }
          if (this.intervalSamples.length >= 10) {
            const sorted = [...this.intervalSamples].sort((a, b) => a - b);
            const trimmed = sorted.slice(
              Math.floor(sorted.length * 0.25),
              Math.ceil(sorted.length * 0.75)
            );
            const avgDt = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
            if (avgDt > 0) {
              const rawHz = 1000 / avgDt;
              const standardHz = [60, 75, 90, 120, 144, 165, 240, 280, 360, 480, 540, 720];
              const match = standardHz.find((hz) => Math.abs(rawHz - hz) / hz < 0.05);
              this.measuredHz = match ?? Math.round(rawHz);
            }
          }
        }
      }
      this.lastRafTs = now;
      this.rafHandle = window.requestAnimationFrame(tick);
    };

    this.rafHandle = window.requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    if (this.rafHandle !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.rafHandle);
      this.rafHandle = null;
    }
  }

  recordInputEvent() {
    this.inputEventCount++;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = now - this.lastInputWindowTs;
    if (elapsed >= 1000) {
      this.measuredInputHz = Math.round((this.inputEventCount * 1000) / elapsed);
      this.inputEventCount = 0;
      this.lastInputWindowTs = now;
    }
  }

  getMeasuredRefreshHz(): number {
    return this.measuredHz;
  }

  getFrameBudgetMs(): number {
    return Number((1000 / Math.max(1, this.measuredHz)).toFixed(2));
  }

  getInputEventHz(): number {
    return this.measuredInputHz;
  }
}

export const displaySyncMonitor = new DisplaySyncMonitor();
if (typeof window !== 'undefined') {
  displaySyncMonitor.start();
}

// ---------- Real Runtime Telemetry & Memory Manager ----------

class PerformanceTelemetryStore {
  private renderTimes: number[] = [];
  private lastFrameTs = 0;
  private fpsSamples: number[] = [];
  private cachedLayerCount = 0;
  private cachedLayerBytes = 0;
  private activeWorkerTasks = 0;
  private activeScheduledTasks = 0;
  private serverQueueMode = 'local-only';
  private serverActiveJobs = 0;
  private lastRenderMs = 0;
  private compositeWidth = 0;
  private compositeHeight = 0;
  private previewScale = 1;
  private lastAutosaveMs = 0;
  private lastAutosaveBytes = 0;
  private oomGuardCount = 0;
  private projectRamBytes = 0;
  private liveLayersBytes = 0;
  private historyRamBytes = 0;
  private historyCount = 0;
  private activePrefs: AppPreferences | undefined;

  setPreferences(prefs: AppPreferences | undefined) {
    this.activePrefs = prefs;
  }

  recordRender(durationMs: number, width: number, height: number, previewScale = 1) {
    const safeMs = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
    this.lastRenderMs = safeMs;
    this.renderTimes.push(safeMs);
    if (this.renderTimes.length > 24) this.renderTimes.shift();
    this.compositeWidth = width;
    this.compositeHeight = height;
    this.previewScale = previewScale;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.lastFrameTs > 0) {
      const dt = now - this.lastFrameTs;
      // Allow high-refresh rates up to 720Hz (dt >= 1.0ms)
      if (dt >= 1.0 && dt < 2000) {
        this.fpsSamples.push(Math.min(720, 1000 / dt));
        if (this.fpsSamples.length > 30) this.fpsSamples.shift();
      }
    }
    this.lastFrameTs = now;
  }

  recordCacheStats(layerCount: number, byteCount: number) {
    this.cachedLayerCount = Math.max(0, layerCount);
    this.cachedLayerBytes = Math.max(0, byteCount);
  }

  recordProjectStats(doc: DocumentState | null) {
    if (!doc) {
      this.projectRamBytes = 0;
      this.liveLayersBytes = 0;
      this.historyRamBytes = 0;
      this.historyCount = 0;
      return;
    }
    const stats = estimateDocumentMemoryBytes(doc);
    this.projectRamBytes = stats.totalBytes;
    this.liveLayersBytes = stats.liveLayersBytes;
    this.historyRamBytes = stats.historyRamBytes;
    this.historyCount = doc.history.length;
  }

  recordAutosave(durationMs: number, bytes: number) {
    this.lastAutosaveMs = Math.max(0, durationMs);
    this.lastAutosaveBytes = Math.max(0, bytes);
  }

  setActiveWorkerTasks(count: number) {
    this.activeWorkerTasks = Math.max(0, count);
    this.emit();
  }

  setActiveScheduledTasks(count: number) {
    this.activeScheduledTasks = Math.max(0, count);
  }

  setServerQueueStats(mode: string, activeJobs: number) {
    this.serverQueueMode = mode;
    this.serverActiveJobs = Math.max(0, activeJobs);
  }

  markOomGuardTriggered() {
    this.oomGuardCount++;
    this.emit();
  }

  registerCleanupHook(fn: () => number): () => void {
    _cleanupHooks.add(fn);
    return () => {
      _cleanupHooks.delete(fn);
    };
  }

  releaseUnusedMemory(): { freedBytes: number } {
    let freedBytes = 0;
    for (const hook of _cleanupHooks) {
      try {
        freedBytes += hook();
      } catch {
        // ignore hook failure
      }
    }
    this.emit();
    return { freedBytes };
  }

  subscribe(fn: () => void): () => void {
    _listeners.add(fn);
    return () => {
      _listeners.delete(fn);
    };
  }

  private emit() {
    for (const fn of _listeners) {
      try {
        fn();
      } catch {
        // ignore listener failure
      }
    }
  }

  getSnapshot(doc?: DocumentState | null): PerformanceSnapshot {
    if (doc !== undefined) {
      this.recordProjectStats(doc);
    }
    const hw = detectHardwareCapabilities();
    const profile = resolveEffectiveProfile(this.activePrefs);
    const budget = getProfileBudget(profile, this.activePrefs);
    const perfMem = typeof performance !== 'undefined'
      ? (performance as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory
      : undefined;
    const jsHeapUsedMb = perfMem?.usedJSHeapSize ? perfMem.usedJSHeapSize / (1024 * 1024) : null;
    const jsHeapTotalMb = perfMem?.totalJSHeapSize ? perfMem.totalJSHeapSize / (1024 * 1024) : null;
    const jsHeapLimitMb = perfMem?.jsHeapSizeLimit ? perfMem.jsHeapSizeLimit / (1024 * 1024) : null;

    const avgRenderMs = this.renderTimes.length > 0
      ? this.renderTimes.reduce((a, b) => a + b, 0) / this.renderTimes.length
      : 0;
    const fps = this.fpsSamples.length > 0
      ? Math.round(this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length)
      : 0;

    const trackedMb = (this.projectRamBytes + this.cachedLayerBytes) / (1024 * 1024);
    const effectiveUsedMb = jsHeapUsedMb !== null ? Math.max(jsHeapUsedMb, trackedMb) : trackedMb;
    const memoryPressurePct = Math.min(100, Math.round((effectiveUsedMb / Math.max(1, budget.maxMemoryMb)) * 100));

    return {
      timestamp: Date.now(),
      profile,
      profileLabel: budget.label,
      isAutoProfile: (this.activePrefs?.performance?.performanceMode ?? 'auto') === 'auto',
      hardware: {
        ...hw,
        jsHeapUsedMb: jsHeapUsedMb !== null ? Math.round(jsHeapUsedMb) : null,
      },
      budget,
      jsHeapUsedMb: jsHeapUsedMb !== null ? Math.round(jsHeapUsedMb * 10) / 10 : null,
      jsHeapTotalMb: jsHeapTotalMb !== null ? Math.round(jsHeapTotalMb * 10) / 10 : null,
      jsHeapLimitMb: jsHeapLimitMb !== null ? Math.round(jsHeapLimitMb) : null,
      projectRamBytes: this.projectRamBytes,
      liveLayersBytes: this.liveLayersBytes,
      historyRamBytes: this.historyRamBytes,
      historyCount: this.historyCount,
      cachedLayerCount: this.cachedLayerCount,
      cachedLayerBytes: this.cachedLayerBytes,
      lastRenderMs: Number(this.lastRenderMs.toFixed(1)),
      avgRenderMs: Number(avgRenderMs.toFixed(1)),
      fps,
      measuredRefreshHz: displaySyncMonitor.getMeasuredRefreshHz(),
      frameBudgetMs: displaySyncMonitor.getFrameBudgetMs(),
      inputEventHz: displaySyncMonitor.getInputEventHz(),
      hardwareDisplaySyncActive: true,
      compositeWidth: this.compositeWidth,
      compositeHeight: this.compositeHeight,
      previewScale: this.previewScale,
      activeWorkerTasks: this.activeWorkerTasks,
      activeScheduledTasks: this.activeScheduledTasks,
      serverQueueMode: this.serverQueueMode,
      serverActiveJobs: this.serverActiveJobs,
      lastAutosaveMs: Number(this.lastAutosaveMs.toFixed(1)),
      lastAutosaveBytes: this.lastAutosaveBytes,
      oomGuardCount: this.oomGuardCount,
      memoryPressurePct,
    };
  }
}

export const perfMetrics = new PerformanceTelemetryStore();

// ---------- Priority Task Queue & Cooperative Scheduler ----------

export type TaskPriority = 'high' | 'normal' | 'low';

interface QueuedTask<T> {
  id: number;
  priority: TaskPriority;
  label: string;
  cancelled: boolean;
  run: () => T | Promise<T>;
  resolve: (value: T | null) => void;
  reject: (err: unknown) => void;
}

const PRIORITY_RANK: Record<TaskPriority, number> = { high: 0, normal: 1, low: 2 };

export class PriorityTaskScheduler {
  private queue: Array<QueuedTask<unknown>> = [];
  private running = false;
  private nextId = 1;

  schedule<T>(
    label: string,
    run: () => T | Promise<T>,
    priority: TaskPriority = 'normal'
  ): { id: number; promise: Promise<T | null>; cancel: () => void } {
    const id = this.nextId++;
    let taskRef!: QueuedTask<T>;
    const promise = new Promise<T | null>((resolve, reject) => {
      taskRef = { id, priority, label, cancelled: false, run, resolve, reject };
      this.queue.push(taskRef as QueuedTask<unknown>);
      this.queue.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.id - b.id);
      perfMetrics.setActiveScheduledTasks(this.queue.length + (this.running ? 1 : 0));
    });
    this.pump();
    return {
      id,
      promise,
      cancel: () => {
        taskRef.cancelled = true;
        const idx = this.queue.indexOf(taskRef as QueuedTask<unknown>);
        if (idx >= 0) {
          this.queue.splice(idx, 1);
          taskRef.resolve(null);
          perfMetrics.setActiveScheduledTasks(this.queue.length + (this.running ? 1 : 0));
        }
      },
    };
  }

  getPendingCount(): number {
    return this.queue.length + (this.running ? 1 : 0);
  }

  private pump() {
    if (this.running || this.queue.length === 0) return;
    this.running = true;
    const next = this.queue.shift()!;
    perfMetrics.setActiveScheduledTasks(this.queue.length + 1);

    const yieldFn = (cb: () => void) => {
      if (next.priority === 'high') {
        if (typeof queueMicrotask === 'function') queueMicrotask(cb);
        else setTimeout(cb, 0);
      } else {
        setTimeout(cb, next.priority === 'low' ? 16 : 0);
      }
    };

    yieldFn(async () => {
      try {
        if (next.cancelled) {
          next.resolve(null);
        } else {
          const result = await next.run();
          next.resolve(next.cancelled ? null : result);
        }
      } catch (err) {
        next.reject(err);
      } finally {
        this.running = false;
        perfMetrics.setActiveScheduledTasks(this.queue.length);
        this.pump();
      }
    });
  }
}

export const taskScheduler = new PriorityTaskScheduler();

// Helper to process large loops in cooperative time-sliced chunks so UI stays interactive
export async function processRowsInChunks(
  totalRows: number,
  rowsPerChunk: number,
  fn: (startRow: number, endRow: number) => void,
  isCancelled?: () => boolean
): Promise<boolean> {
  const step = Math.max(1, rowsPerChunk);
  for (let y = 0; y < totalRows; y += step) {
    if (isCancelled?.()) return false;
    fn(y, Math.min(totalRows, y + step));
    if (y + step < totalRows) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
  return true;
}

// Live memory check before risky multi-MB allocations
export function canSafelyAllocateBytes(bytes: number, prefs?: AppPreferences): boolean {
  const profile = resolveEffectiveProfile(prefs);
  const budget = getProfileBudget(profile, prefs);
  const snap = perfMetrics.getSnapshot();
  const addMb = bytes / (1024 * 1024);
  if (snap.jsHeapUsedMb !== null && snap.jsHeapLimitMb !== null) {
    if (snap.jsHeapUsedMb + addMb > snap.jsHeapLimitMb * 0.88) {
      perfMetrics.releaseUnusedMemory();
      perfMetrics.markOomGuardTriggered();
      return snap.jsHeapUsedMb + addMb <= snap.jsHeapLimitMb * 0.94;
    }
  }
  const trackedMb = (snap.projectRamBytes + snap.cachedLayerBytes) / (1024 * 1024);
  if (trackedMb + addMb > budget.maxMemoryMb * 1.1) {
    perfMetrics.releaseUnusedMemory();
    perfMetrics.markOomGuardTriggered();
  }
  return true;
}
