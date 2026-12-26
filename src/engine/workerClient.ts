import { applyFilterToBuffer, FilterParams } from './filters';
import { applyCameraRaw, CameraRawParams, computeHistogram, HistogramData } from './adjustments';
import { applyPortraitRetouch, PortraitRetouchParams } from './retouching';
import { PixelBuffer } from './types';
import { detectHardwareCapabilities, getProfileBudget, perfMetrics } from './performanceEngine';
import { backgroundTaskManager, BackgroundTaskKind } from './taskManager';
import type { PixelWorkerRequest, PixelWorkerResponse } from '../workers/pixelWorker';

interface WorkerSlot {
  worker: Worker;
  busyJobs: number;
}

interface PendingJob {
  slot: WorkerSlot;
  resolve: (msg: PixelWorkerResponse | null) => void;
  isCancelled?: () => boolean;
}

const workerPool: WorkerSlot[] = [];
let workerFailed = false;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingJob>();

function getMaxWorkers(): number {
  const hw = detectHardwareCapabilities();
  return getProfileBudget(hw.detectedProfile).maxConcurrentWorkers;
}

function updateActiveCount() {
  perfMetrics.setActiveWorkerTasks(pendingJobs.size);
}

function pickWorkerSlot(): WorkerSlot | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  const maxW = getMaxWorkers();

  // Reuse an idle slot if present
  let best: WorkerSlot | null = null;
  for (const slot of workerPool) {
    if (slot.busyJobs === 0) return slot;
    if (!best || slot.busyJobs < best.busyJobs) best = slot;
  }

  // Spawn another worker only up to the hardware profile limit
  if (workerPool.length < maxW) {
    try {
      const w = new Worker(new URL('../workers/pixelWorker.ts', import.meta.url), { type: 'module' });
      const slot: WorkerSlot = { worker: w, busyJobs: 0 };
      w.onmessage = (ev: MessageEvent<PixelWorkerResponse>) => {
        const msg = ev.data;
        const pending = pendingJobs.get(msg.jobId);
        if (!pending) return;
        pendingJobs.delete(msg.jobId);
        pending.slot.busyJobs = Math.max(0, pending.slot.busyJobs - 1);
        updateActiveCount();
        if (pending.isCancelled?.()) {
          pending.resolve(null);
          return;
        }
        pending.resolve(msg);
      };
      w.onerror = () => {
        const idx = workerPool.indexOf(slot);
        if (idx >= 0) workerPool.splice(idx, 1);
        if (workerPool.length === 0) workerFailed = true;
        for (const [id, pending] of pendingJobs.entries()) {
          if (pending.slot === slot) {
            pendingJobs.delete(id);
            pending.resolve(null);
          }
        }
        updateActiveCount();
      };
      workerPool.push(slot);
      return slot;
    } catch {
      if (workerPool.length === 0) workerFailed = true;
      return best;
    }
  }
  return best;
}

function runPixelJob(
  kind: 'filter' | 'camera-raw' | 'portrait-retouch',
  src: PixelBuffer,
  params: FilterParams | CameraRawParams | PortraitRetouchParams,
  fallback: () => PixelBuffer,
  isCancelled?: () => boolean
): Promise<PixelBuffer | null> {
  if (isCancelled?.()) return Promise.resolve(null);
  const totalBytes = src.data.byteLength;
  const taskKind: BackgroundTaskKind = 'filter';
  const filterName = kind === 'filter' ? `Filter: ${(params as FilterParams).id}` : kind === 'camera-raw' ? 'Camera Raw Filter' : 'Portrait Retouch';
  const shouldTrack = src.width * src.height >= 262_144;
  const taskHandle = shouldTrack
    ? backgroundTaskManager.startTask(taskKind, filterName, {
        totalBytes,
        cancellable: true,
        detail: `${src.width}×${src.height}`,
      })
    : null;
  const checkCancelled = () => Boolean(isCancelled?.() || taskHandle?.signal.aborted);

  const slot = pickWorkerSlot();
  if (!slot) {
    return new Promise((resolve) => {
      setTimeout(() => {
        if (checkCancelled()) {
          if (taskHandle) backgroundTaskManager.cancelTask(taskHandle.id);
          resolve(null);
          return;
        }
        try {
          taskHandle?.update({ progress: 55, bytesProcessed: Math.round(totalBytes * 0.55), detail: 'Processing on CPU fallback' });
          const out = fallback();
          taskHandle?.complete('Completed');
          resolve(out);
        } catch (err) {
          taskHandle?.fail(err instanceof Error ? err.message : 'Filter failed');
          resolve(null);
        }
      }, 0);
    });
  }

  return new Promise((resolve) => {
    const jobId = nextJobId++;
    slot.busyJobs++;
    taskHandle?.update({ progress: 25, bytesProcessed: Math.round(totalBytes * 0.25), detail: 'Running in Web Worker' });
    pendingJobs.set(jobId, {
      slot,
      isCancelled: checkCancelled,
      resolve: (msg) => {
        if (checkCancelled()) {
          if (taskHandle) backgroundTaskManager.cancelTask(taskHandle.id);
          resolve(null);
          return;
        }
        if (!msg || !msg.ok || msg.kind !== 'pixels') {
          if (!checkCancelled()) {
            taskHandle?.update({ progress: 75, bytesProcessed: Math.round(totalBytes * 0.75), detail: 'Worker fallback' });
            const out = fallback();
            taskHandle?.complete('Completed');
            resolve(out);
            return;
          }
          if (taskHandle) backgroundTaskManager.cancelTask(taskHandle.id);
          resolve(null);
          return;
        }
        taskHandle?.complete('Completed');
        resolve({
          width: msg.width,
          height: msg.height,
          data: new Uint8ClampedArray(msg.buffer),
        });
      },
    });
    updateActiveCount();
    const copyBuf = new Uint8ClampedArray(src.data).buffer;
    const payload: PixelWorkerRequest =
      kind === 'filter'
        ? { jobId, kind: 'filter', width: src.width, height: src.height, buffer: copyBuf, params: params as FilterParams }
        : kind === 'camera-raw'
          ? { jobId, kind: 'camera-raw', width: src.width, height: src.height, buffer: copyBuf, params: params as CameraRawParams }
          : { jobId, kind: 'portrait-retouch', width: src.width, height: src.height, buffer: copyBuf, params: params as PortraitRetouchParams };
    slot.worker.postMessage(payload, [copyBuf]);
  });
}

export function runFilterInWorker(
  src: PixelBuffer,
  params: FilterParams,
  isCancelled?: () => boolean
): Promise<PixelBuffer | null> {
  return runPixelJob('filter', src, params, () => applyFilterToBuffer(src, params), isCancelled);
}

export function runCameraRawInWorker(
  src: PixelBuffer,
  params: CameraRawParams,
  isCancelled?: () => boolean
): Promise<PixelBuffer | null> {
  return runPixelJob('camera-raw', src, params, () => applyCameraRaw(src, params), isCancelled);
}

export function runPortraitRetouchInWorker(
  src: PixelBuffer,
  params: PortraitRetouchParams,
  isCancelled?: () => boolean
): Promise<PixelBuffer | null> {
  return runPixelJob('portrait-retouch', src, params, () => applyPortraitRetouch(src, params), isCancelled);
}

export function runHistogramInWorker(
  src: PixelBuffer,
  isCancelled?: () => boolean
): Promise<HistogramData | null> {
  if (isCancelled?.()) return Promise.resolve(null);
  const slot = pickWorkerSlot();
  if (!slot) {
    return new Promise((resolve) => {
      setTimeout(() => {
        if (isCancelled?.()) resolve(null);
        else resolve(computeHistogram(src));
      }, 0);
    });
  }
  return new Promise((resolve) => {
    const jobId = nextJobId++;
    slot.busyJobs++;
    pendingJobs.set(jobId, {
      slot,
      isCancelled,
      resolve: (msg) => {
        if (!msg || !msg.ok || msg.kind !== 'histogram') {
          resolve(isCancelled?.() ? null : computeHistogram(src));
          return;
        }
        resolve({ r: msg.r, g: msg.g, b: msg.b, l: msg.l, maxCount: msg.maxCount });
      },
    });
    updateActiveCount();
    const copyBuf = new Uint8ClampedArray(src.data).buffer;
    slot.worker.postMessage({ jobId, kind: 'histogram', width: src.width, height: src.height, buffer: copyBuf } satisfies PixelWorkerRequest, [copyBuf]);
  });
}

export function disposeWorkerPool(): number {
  let terminated = 0;
  for (const slot of workerPool) {
    if (slot.busyJobs === 0) {
      slot.worker.terminate();
      terminated++;
    }
  }
  const active = workerPool.filter((s) => s.busyJobs > 0);
  workerPool.length = 0;
  workerPool.push(...active);
  return terminated;
}

// Automatically release idle workers when memory cleanup runs
perfMetrics.registerCleanupHook(() => {
  const count = disposeWorkerPool();
  return count * 2 * 1024 * 1024;
});
