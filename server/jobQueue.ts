import crypto from 'crypto';
import os from 'os';
import zlib from 'zlib';

export type ServerJobType =
  | 'metadata'
  | 'thumbnail'
  | 'compress'
  | 'batch-stats'
  | 'resize'
  | 'filter'
  | 'export-stats';

export type ServerJobPriority = 'high' | 'normal' | 'low';
export type ServerJobState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ServerJobPayload {
  width?: number;
  height?: number;
  targetWidth?: number;
  targetHeight?: number;
  dataBase64?: string;
  mimeType?: string;
  targetMaxDim?: number;
  compressionLevel?: number;
  filterKind?: 'grayscale' | 'invert' | 'brightness-contrast' | 'box-blur' | 'sharpen';
  filterStrength?: number;
  contrast?: number;
  items?: Array<{ name: string; width: number; height: number; bytes: number }>;
}

export interface ServerJobRecord {
  id: string;
  type: ServerJobType;
  priority: ServerJobPriority;
  status: ServerJobState;
  progress: number;
  attempts: number;
  maxAttempts: number;
  createdAt: number;
  updatedAt: number;
  durationMs?: number;
  error?: string;
  result?: Record<string, unknown>;
}

interface InternalJob extends ServerJobRecord {
  payload: ServerJobPayload;
  cancelled: boolean;
  startedAt?: number;
}

const PRIORITY_WEIGHT: Record<ServerJobPriority, number> = { high: 0, normal: 1, low: 2 };
const MAX_STORED_JOBS = 120;
const MAX_CONCURRENCY = Math.max(1, Math.min(4, os.cpus().length > 2 ? 2 : 1));
const MAX_RAW_INPUT_BYTES = 24 * 1024 * 1024; // 24MB safeguard per job

export class ProcessingJobQueue {
  private jobs = new Map<string, InternalJob>();
  private queue: string[] = [];
  private running = 0;
  private redisConfigured = Boolean(process.env.REDIS_URL?.trim());
  private gpuWorkerConfigured = Boolean(process.env.CLOUD_GPU_WORKER_URL?.trim());
  private postgresConfigured = Boolean(process.env.DATABASE_URL?.trim());
  private eventListener: ((job: ServerJobRecord) => void) | null = null;

  setEventListener(listener: ((job: ServerJobRecord) => void) | null) {
    this.eventListener = listener;
  }

  private emit(job: InternalJob) {
    if (!this.eventListener) return;
    try {
      this.eventListener(this.toPublicRecord(job));
    } catch {
      // Never break queue execution if a socket listener fails
    }
  }

  getQueueStatus() {
    let queued = 0;
    let running = 0;
    let completed = 0;
    let failed = 0;
    let cancelled = 0;
    for (const j of this.jobs.values()) {
      if (j.status === 'queued') queued++;
      else if (j.status === 'running') running++;
      else if (j.status === 'completed') completed++;
      else if (j.status === 'failed') failed++;
      else if (j.status === 'cancelled') cancelled++;
    }
    const mem = process.memoryUsage();
    const load = os.loadavg();
    return {
      backend: this.redisConfigured ? 'redis-configured (local-worker-active)' : 'in-process',
      redisConfigured: this.redisConfigured,
      gpuWorkerConfigured: this.gpuWorkerConfigured,
      postgresConfigured: this.postgresConfigured,
      sharpInstalled: false,
      concurrency: MAX_CONCURRENCY,
      queued,
      running,
      completed,
      failed,
      cancelled,
      totalTracked: this.jobs.size,
      memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
      freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
      cpuCount: os.cpus().length,
      loadAvg1m: Number((load[0] ?? 0).toFixed(2)),
      loadAvg5m: Number((load[1] ?? 0).toFixed(2)),
      uptimeSec: Math.round(process.uptime()),
      nodeVersion: process.version,
    };
  }

  enqueue(type: ServerJobType, payload: ServerJobPayload, priority: ServerJobPriority = 'normal'): ServerJobRecord {
    this.pruneOldJobs();
    const id = `job_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const job: InternalJob = {
      id,
      type,
      priority,
      status: 'queued',
      progress: 0,
      attempts: 0,
      maxAttempts: 3,
      createdAt: now,
      updatedAt: now,
      payload,
      cancelled: false,
    };
    this.jobs.set(id, job);
    this.queue.push(id);
    this.queue.sort((a, b) => {
      const ja = this.jobs.get(a);
      const jb = this.jobs.get(b);
      if (!ja || !jb) return 0;
      return PRIORITY_WEIGHT[ja.priority] - PRIORITY_WEIGHT[jb.priority] || ja.createdAt - jb.createdAt;
    });
    this.emit(job);
    this.pump();
    return this.toPublicRecord(job);
  }

  listRecent(limit = 20): ServerJobRecord[] {
    return Array.from(this.jobs.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, Math.max(1, Math.min(50, limit)))
      .map((j) => this.toPublicRecord(j));
  }

  getJob(id: string): ServerJobRecord | null {
    const job = this.jobs.get(id);
    return job ? this.toPublicRecord(job) : null;
  }

  cancelJob(id: string): ServerJobRecord | null {
    const job = this.jobs.get(id);
    if (!job) return null;
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return this.toPublicRecord(job);
    }
    job.cancelled = true;
    job.status = 'cancelled';
    job.updatedAt = Date.now();
    const qIdx = this.queue.indexOf(id);
    if (qIdx >= 0) this.queue.splice(qIdx, 1);
    this.emit(job);
    return this.toPublicRecord(job);
  }

  retryJob(id: string): ServerJobRecord | null {
    const job = this.jobs.get(id);
    if (!job || (job.status !== 'failed' && job.status !== 'cancelled')) return null;
    job.cancelled = false;
    job.status = 'queued';
    job.error = undefined;
    job.progress = 0;
    job.updatedAt = Date.now();
    this.queue.push(id);
    this.emit(job);
    this.pump();
    return this.toPublicRecord(job);
  }

  private toPublicRecord(job: InternalJob): ServerJobRecord {
    const { payload: _p, cancelled: _c, startedAt: _s, ...pub } = job;
    return pub;
  }

  private pruneOldJobs() {
    if (this.jobs.size < MAX_STORED_JOBS) return;
    const finished = Array.from(this.jobs.values())
      .filter((j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled')
      .sort((a, b) => a.updatedAt - b.updatedAt);
    while (this.jobs.size >= MAX_STORED_JOBS && finished.length > 0) {
      const oldest = finished.shift()!;
      this.jobs.delete(oldest.id);
    }
  }

  private pump() {
    while (this.running < MAX_CONCURRENCY && this.queue.length > 0) {
      const nextId = this.queue.shift()!;
      const job = this.jobs.get(nextId);
      if (!job || job.cancelled || job.status !== 'queued') continue;
      this.running++;
      void this.executeJob(job);
    }
  }

  private async executeJob(job: InternalJob) {
    job.status = 'running';
    job.attempts++;
    job.progress = 15;
    job.startedAt = Date.now();
    job.updatedAt = job.startedAt;
    this.emit(job);

    try {
      const result = await this.processPayload(job);
      if (job.cancelled) {
        job.status = 'cancelled';
        job.updatedAt = Date.now();
      } else {
        job.result = result;
        job.progress = 100;
        job.status = 'completed';
        job.updatedAt = Date.now();
        job.durationMs = job.updatedAt - (job.startedAt ?? job.updatedAt);
      }
      this.emit(job);
    } catch (err) {
      if (job.cancelled) {
        job.status = 'cancelled';
      } else if (job.attempts < job.maxAttempts) {
        job.status = 'queued';
        job.error = err instanceof Error ? err.message : 'Processing failed';
        const delayMs = 300 * Math.pow(2, job.attempts - 1);
        setTimeout(() => {
          if (!job.cancelled) {
            this.queue.push(job.id);
            this.pump();
          }
        }, delayMs);
      } else {
        job.status = 'failed';
        job.error = err instanceof Error ? err.message : 'Processing failed';
      }
      job.updatedAt = Date.now();
      this.emit(job);
    } finally {
      this.running = Math.max(0, this.running - 1);
      this.pump();
    }
  }

  private async processPayload(job: InternalJob): Promise<Record<string, unknown>> {
    const p = job.payload;
    if (job.type === 'batch-stats' || job.type === 'export-stats') {
      const items = Array.isArray(p.items) ? p.items.slice(0, 500) : [];
      const totalBytes = items.reduce((acc, it) => acc + (Number(it.bytes) || 0), 0);
      const totalPixels = items.reduce((acc, it) => acc + (Number(it.width) || 0) * (Number(it.height) || 0), 0);
      return {
        itemCount: items.length,
        totalBytes,
        totalPixels,
        estimatedExportMb: Number((totalBytes / (1024 * 1024)).toFixed(2)),
        estimatedPngMb: Number(((totalBytes * 0.35) / (1024 * 1024)).toFixed(2)),
      };
    }

    if (typeof p.dataBase64 !== 'string' || !p.dataBase64) {
      throw new Error('Missing image dataBase64 payload');
    }

    const clean = p.dataBase64.replace(/^data:[^;]+;base64,/, '');
    const rawBuf = Buffer.from(clean, 'base64');
    if (rawBuf.length === 0 || rawBuf.length > MAX_RAW_INPUT_BYTES) {
      throw new Error(`Invalid buffer size (${rawBuf.length} bytes)`);
    }
    job.progress = 45;
    this.emit(job);

    if (job.type === 'metadata') {
      const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex').slice(0, 16);
      return {
        bytes: rawBuf.length,
        width: Number(p.width) || 0,
        height: Number(p.height) || 0,
        mimeType: p.mimeType || 'application/octet-stream',
        checksum: sha256,
      };
    }

    if (job.type === 'compress') {
      const level = Math.max(1, Math.min(9, Math.round(Number(p.compressionLevel) || 6)));
      const compressed = await new Promise<Buffer>((resolve, reject) => {
        zlib.deflate(rawBuf, { level }, (err, out) => (err ? reject(err) : resolve(out)));
      });
      if (job.cancelled) throw new Error('Job cancelled');
      job.progress = 90;
      const ratio = rawBuf.length > 0 ? Number((compressed.length / rawBuf.length).toFixed(3)) : 1;
      return {
        originalBytes: rawBuf.length,
        compressedBytes: compressed.length,
        compressionRatio: ratio,
        savedPct: Math.max(0, Math.round((1 - ratio) * 100)),
        dataBase64: compressed.toString('base64'),
      };
    }

    const srcW = Math.max(1, Math.round(Number(p.width) || 0));
    const srcH = Math.max(1, Math.round(Number(p.height) || 0));
    if (srcW * srcH * 4 !== rawBuf.length) {
      throw new Error('Raw RGBA buffer length does not match width * height * 4');
    }

    if (job.type === 'filter') {
      const kind = p.filterKind || 'grayscale';
      const strength = Number.isFinite(Number(p.filterStrength)) ? Number(p.filterStrength) : 1;
      const contrast = Number.isFinite(Number(p.contrast)) ? Number(p.contrast) : 0;
      const out = Buffer.from(rawBuf);

      if (kind === 'grayscale') {
        for (let i = 0; i < out.length; i += 4) {
          const lum = Math.round(0.2126 * out[i] + 0.7152 * out[i + 1] + 0.0722 * out[i + 2]);
          out[i] = lum;
          out[i + 1] = lum;
          out[i + 2] = lum;
        }
      } else if (kind === 'invert') {
        for (let i = 0; i < out.length; i += 4) {
          out[i] = 255 - out[i];
          out[i + 1] = 255 - out[i + 1];
          out[i + 2] = 255 - out[i + 2];
        }
      } else if (kind === 'brightness-contrast') {
        const bShift = Math.round(strength * 2.55);
        const cFactor = (259 * (contrast + 255)) / (255 * (259 - Math.max(-254, Math.min(254, contrast))));
        for (let i = 0; i < out.length; i += 4) {
          out[i] = Math.max(0, Math.min(255, Math.round(cFactor * (out[i] + bShift - 128) + 128)));
          out[i + 1] = Math.max(0, Math.min(255, Math.round(cFactor * (out[i + 1] + bShift - 128) + 128)));
          out[i + 2] = Math.max(0, Math.min(255, Math.round(cFactor * (out[i + 2] + bShift - 128) + 128)));
        }
      } else if (kind === 'box-blur') {
        const r = Math.max(1, Math.min(8, Math.round(strength)));
        const temp = Buffer.alloc(out.length);
        // Horizontal pass
        for (let y = 0; y < srcH; y++) {
          for (let x = 0; x < srcW; x++) {
            let sr = 0, sg = 0, sb = 0, sa = 0, cnt = 0;
            for (let dx = -r; dx <= r; dx++) {
              const nx = Math.max(0, Math.min(srcW - 1, x + dx));
              const idx = (y * srcW + nx) * 4;
              sr += rawBuf[idx]; sg += rawBuf[idx + 1]; sb += rawBuf[idx + 2]; sa += rawBuf[idx + 3];
              cnt++;
            }
            const o = (y * srcW + x) * 4;
            temp[o] = Math.round(sr / cnt);
            temp[o + 1] = Math.round(sg / cnt);
            temp[o + 2] = Math.round(sb / cnt);
            temp[o + 3] = Math.round(sa / cnt);
          }
        }
        // Vertical pass
        for (let y = 0; y < srcH; y++) {
          for (let x = 0; x < srcW; x++) {
            let sr = 0, sg = 0, sb = 0, sa = 0, cnt = 0;
            for (let dy = -r; dy <= r; dy++) {
              const ny = Math.max(0, Math.min(srcH - 1, y + dy));
              const idx = (ny * srcW + x) * 4;
              sr += temp[idx]; sg += temp[idx + 1]; sb += temp[idx + 2]; sa += temp[idx + 3];
              cnt++;
            }
            const o = (y * srcW + x) * 4;
            out[o] = Math.round(sr / cnt);
            out[o + 1] = Math.round(sg / cnt);
            out[o + 2] = Math.round(sb / cnt);
            out[o + 3] = Math.round(sa / cnt);
          }
        }
      } else if (kind === 'sharpen') {
        const amt = Math.max(0.1, Math.min(3, strength));
        for (let y = 1; y < srcH - 1; y++) {
          for (let x = 1; x < srcW - 1; x++) {
            const c = (y * srcW + x) * 4;
            const l = (y * srcW + x - 1) * 4;
            const r = (y * srcW + x + 1) * 4;
            const u = ((y - 1) * srcW + x) * 4;
            const d = ((y + 1) * srcW + x) * 4;
            for (let ch = 0; ch < 3; ch++) {
              const val = rawBuf[c + ch] * (1 + 4 * amt) - amt * (rawBuf[l + ch] + rawBuf[r + ch] + rawBuf[u + ch] + rawBuf[d + ch]);
              out[c + ch] = Math.max(0, Math.min(255, Math.round(val)));
            }
          }
        }
      }
      return {
        width: srcW,
        height: srcH,
        filterKind: kind,
        dataBase64: out.toString('base64'),
        processedBytes: out.length,
      };
    }

    // thumbnail & resize: real bilinear RGBA resampling on server
    let dstW: number;
    let dstH: number;
    if (job.type === 'resize') {
      dstW = Math.max(1, Math.min(4096, Math.round(Number(p.targetWidth) || srcW)));
      dstH = Math.max(1, Math.min(4096, Math.round(Number(p.targetHeight) || srcH)));
    } else {
      const maxDim = Math.max(32, Math.min(512, Math.round(Number(p.targetMaxDim) || 192)));
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      dstW = Math.max(1, Math.round(srcW * scale));
      dstH = Math.max(1, Math.round(srcH * scale));
    }
    const out = Buffer.alloc(dstW * dstH * 4);
    for (let y = 0; y < dstH; y++) {
      const fy = ((y + 0.5) * srcH) / dstH - 0.5;
      const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
      const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
      const wy = Math.max(0, Math.min(1, fy - y0));
      for (let x = 0; x < dstW; x++) {
        const fx = ((x + 0.5) * srcW) / dstW - 0.5;
        const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
        const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
        const wx = Math.max(0, Math.min(1, fx - x0));
        const i00 = (y0 * srcW + x0) * 4;
        const i10 = (y0 * srcW + x1) * 4;
        const i01 = (y1 * srcW + x0) * 4;
        const i11 = (y1 * srcW + x1) * 4;
        const di = (y * dstW + x) * 4;
        for (let c = 0; c < 4; c++) {
          const top = rawBuf[i00 + c] * (1 - wx) + rawBuf[i10 + c] * wx;
          const bot = rawBuf[i01 + c] * (1 - wx) + rawBuf[i11 + c] * wx;
          out[di + c] = Math.round(top * (1 - wy) + bot * wy);
        }
      }
    }
    return {
      width: dstW,
      height: dstH,
      dataBase64: out.toString('base64'),
      originalBytes: rawBuf.length,
      thumbnailBytes: out.length,
    };
  }
}

export const processingQueue = new ProcessingJobQueue();
