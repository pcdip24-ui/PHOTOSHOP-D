export type BackgroundTaskKind =
  | 'import'
  | 'export'
  | 'filter'
  | 'brush'
  | 'eraser'
  | 'layer-effect'
  | 'transform'
  | 'save'
  | 'recovery'
  | 'cache';

export type BackgroundTaskStatus = 'running' | 'completed' | 'cancelled' | 'failed';

export interface BackgroundTaskRecord {
  id: string;
  kind: BackgroundTaskKind;
  label: string;
  detail?: string;
  progress: number; // 0..100
  status: BackgroundTaskStatus;
  bytesProcessed: number;
  totalBytes: number;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  cancellable: boolean;
  error?: string;
}

export interface BackgroundTaskHandle {
  id: string;
  signal: AbortSignal;
  update: (patch: {
    progress?: number;
    detail?: string;
    bytesProcessed?: number;
    totalBytes?: number;
  }) => void;
  complete: (detail?: string) => void;
  fail: (error: string) => void;
  isCancelled: () => boolean;
}

type TaskListener = (tasks: BackgroundTaskRecord[]) => void;

class BackgroundTaskManager {
  private tasks = new Map<string, BackgroundTaskRecord>();
  private controllers = new Map<string, AbortController>();
  private listeners = new Set<TaskListener>();
  private seq = 1;
  private maxHistory = 30;

  subscribe(listener: TaskListener): () => void {
    this.listeners.add(listener);
    listener(this.getTasks());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getTasks();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Ignore subscriber UI errors
      }
    }
  }

  getTasks(): BackgroundTaskRecord[] {
    return Array.from(this.tasks.values()).sort((a, b) => b.startedAt - a.startedAt);
  }

  getActiveCount(): number {
    let count = 0;
    for (const t of this.tasks.values()) {
      if (t.status === 'running') count++;
    }
    return count;
  }

  startTask(
    kind: BackgroundTaskKind,
    label: string,
    options: { totalBytes?: number; detail?: string; cancellable?: boolean } = {}
  ): BackgroundTaskHandle {
    const id = `task_${Date.now()}_${this.seq++}`;
    const controller = new AbortController();
    const now = Date.now();
    const rec: BackgroundTaskRecord = {
      id,
      kind,
      label,
      detail: options.detail,
      progress: 0,
      status: 'running',
      bytesProcessed: 0,
      totalBytes: options.totalBytes ?? 0,
      startedAt: now,
      updatedAt: now,
      cancellable: options.cancellable !== false,
    };
    this.tasks.set(id, rec);
    this.controllers.set(id, controller);
    this.trimHistory();
    this.emit();

    return {
      id,
      signal: controller.signal,
      isCancelled: () => controller.signal.aborted,
      update: (patch) => {
        const cur = this.tasks.get(id);
        if (!cur || cur.status !== 'running') return;
        const nextBytes = patch.bytesProcessed ?? cur.bytesProcessed;
        const nextTotal = patch.totalBytes ?? cur.totalBytes;
        const computedPct =
          patch.progress !== undefined
            ? patch.progress
            : nextTotal > 0
              ? (nextBytes / nextTotal) * 100
              : cur.progress;
        this.tasks.set(id, {
          ...cur,
          detail: patch.detail ?? cur.detail,
          bytesProcessed: nextBytes,
          totalBytes: nextTotal,
          progress: Math.max(0, Math.min(100, Math.round(computedPct))),
          updatedAt: Date.now(),
        });
        this.emit();
      },
      complete: (detail) => {
        const cur = this.tasks.get(id);
        if (!cur || cur.status !== 'running') return;
        const nowDone = Date.now();
        this.tasks.set(id, {
          ...cur,
          detail: detail ?? cur.detail,
          progress: 100,
          bytesProcessed: cur.totalBytes || cur.bytesProcessed,
          status: 'completed',
          updatedAt: nowDone,
          completedAt: nowDone,
        });
        this.controllers.delete(id);
        this.trimHistory();
        this.emit();
      },
      fail: (error) => {
        const cur = this.tasks.get(id);
        if (!cur || cur.status === 'cancelled') return;
        const nowFail = Date.now();
        this.tasks.set(id, {
          ...cur,
          status: 'failed',
          error,
          updatedAt: nowFail,
          completedAt: nowFail,
        });
        this.controllers.delete(id);
        this.trimHistory();
        this.emit();
      },
    };
  }

  cancelTask(id: string): boolean {
    const cur = this.tasks.get(id);
    if (!cur || cur.status !== 'running' || !cur.cancellable) return false;
    const ctrl = this.controllers.get(id);
    if (ctrl) ctrl.abort();
    const now = Date.now();
    this.tasks.set(id, {
      ...cur,
      status: 'cancelled',
      detail: 'Cancelled by user',
      updatedAt: now,
      completedAt: now,
    });
    this.controllers.delete(id);
    this.emit();
    return true;
  }

  clearFinished(): number {
    let removed = 0;
    for (const [id, t] of this.tasks.entries()) {
      if (t.status !== 'running') {
        this.tasks.delete(id);
        removed++;
      }
    }
    if (removed > 0) this.emit();
    return removed;
  }

  private trimHistory(): void {
    if (this.tasks.size <= this.maxHistory) return;
    const finished = Array.from(this.tasks.values())
      .filter((t) => t.status !== 'running')
      .sort((a, b) => a.startedAt - b.startedAt);
    while (this.tasks.size > this.maxHistory && finished.length > 0) {
      const oldest = finished.shift();
      if (oldest) this.tasks.delete(oldest.id);
    }
  }
}

export const backgroundTaskManager = new BackgroundTaskManager();
