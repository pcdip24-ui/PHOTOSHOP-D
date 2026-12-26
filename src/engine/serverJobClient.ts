import { perfMetrics } from './performanceEngine';

export interface ServerQueueStatus {
  backend: string;
  redisConfigured: boolean;
  concurrency: number;
  queued: number;
  running: number;
  completed: number;
  failed: number;
  cancelled: number;
  totalTracked: number;
  memoryRssMb: number;
  cpuCount: number;
  freeMemMb: number;
}

export interface ServerJobStatus {
  id: string;
  type: 'metadata' | 'thumbnail' | 'compress' | 'batch-stats';
  priority: 'high' | 'normal' | 'low';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  attempts: number;
  maxAttempts: number;
  error?: string;
  result?: Record<string, unknown>;
}

/**
 * Hybrid server processing client.
 * Local canvas editing, brush strokes, selections, drags, zooming, and previews
 * always execute locally. Optional server jobs transparently fall back offline.
 */
export async function fetchServerQueueStatus(): Promise<ServerQueueStatus | null> {
  if (typeof fetch !== 'function') return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    perfMetrics.setServerQueueStats('offline-local', 0);
    return null;
  }
  try {
    const res = await fetch('/api/jobs/status', { method: 'GET' });
    if (!res.ok) {
      perfMetrics.setServerQueueStats('offline-local', 0);
      return null;
    }
    const status = (await res.json()) as ServerQueueStatus;
    perfMetrics.setServerQueueStats(status.backend, status.queued + status.running);
    return status;
  } catch {
    perfMetrics.setServerQueueStats('offline-local', 0);
    return null;
  }
}

export async function submitServerJob(params: {
  type: 'metadata' | 'thumbnail' | 'compress' | 'batch-stats';
  priority?: 'high' | 'normal' | 'low';
  payload: Record<string, unknown>;
}): Promise<ServerJobStatus | null> {
  if (typeof fetch !== 'function') return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  try {
    const res = await fetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerJobStatus;
  } catch {
    return null;
  }
}

export async function cancelServerJob(jobId: string): Promise<ServerJobStatus | null> {
  try {
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
    if (!res.ok) return null;
    return (await res.json()) as ServerJobStatus;
  } catch {
    return null;
  }
}
