/**
 * Non-Blocking Cloud Sync, Offline Operation Queue, Chunked Resumable Upload,
 * Network-Adaptive Preview Helper & Real-Time Cloud Server Status Client.
 *
 * IMPORTANT: Never blocks interactive drag/resize/rotate operations.
 * Intermediate pointer moves stay 100% local; only committed final operations
 * are dispatched asynchronously via WebSocket / REST.
 */

export type CloudConnectionState = 'connecting' | 'connected' | 'offline' | 'error';

export interface CloudOpMessage {
  opId: string;
  docId: string;
  seq?: number;
  type: 'op:create' | 'op:update' | 'op:transform' | 'op:delete' | 'op:layer-order' | 'op:doc-meta';
  layerId?: string;
  payload: Record<string, unknown>;
  clientId?: string;
  timestamp: number;
}

export interface CloudProjectSummary {
  id: string;
  ownerId: string;
  name: string;
  width: number;
  height: number;
  dpi: number;
  colorMode: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  sizeBytes: number;
  layerCount: number;
  checksum: string;
}

export interface CloudProjectVersion {
  version: number;
  timestamp: number;
  summary: string;
  opCount: number;
  sizeBytes: number;
  checksum: string;
}

export interface CloudAssetInfo {
  id: string;
  ownerId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  checksum: string;
  createdAt: number;
}

export interface CloudServerStatusSnapshot {
  ok: boolean;
  timestamp: number;
  queue: {
    backend: string;
    redisConfigured: boolean;
    gpuWorkerConfigured: boolean;
    postgresConfigured: boolean;
    sharpInstalled: boolean;
    concurrency: number;
    queued: number;
    running: number;
    completed: number;
    failed: number;
    cancelled: number;
    totalTracked: number;
    memoryRssMb: number;
    heapUsedMb: number;
    totalMemMb: number;
    freeMemMb: number;
    cpuCount: number;
    loadAvg1m: number;
    loadAvg5m: number;
    uptimeSec: number;
    nodeVersion: string;
  };
  storage: {
    backend: string;
    usedBytes: number;
    usedMb: number;
    quotaBytes: number;
    quotaMb: number;
    usedPercent: number;
    warnThresholdPct?: number;
    warningActive?: boolean;
    hardStopActive?: boolean;
    projectCount: number;
    assetCount: number;
    activeUploads: number;
  };
  ws: {
    activeConnections: number;
    activeRooms: number;
    totalOpsBroadcast: number;
    avgRttMs: number;
  };
  recentJobs: Array<{
    id: string;
    type: string;
    priority: string;
    status: string;
    progress: number;
    durationMs?: number;
    error?: string;
    updatedAt: number;
  }>;
  infrastructure?: {
    hostingProvider: string;
    nodeEnv: string;
    firebase: {
      connected: boolean;
      projectId: string | null;
      firestoreDatabaseId: string | null;
      authDomain: string | null;
      storageBucket: string | null;
      firestoreStatus: string;
      firebaseStorageStatus: string;
      storageFallbackActive: boolean;
      storageNote: string;
    };
    gpu: {
      cloudGpuAvailable: boolean;
      provider: string;
      status: string;
      reason: string;
    };
    billingProtection: {
      freeTierFirst: boolean;
      autoPaidBilling: boolean;
      paidGpuBlocked: boolean;
      paidImageAiEnabled: boolean;
      storageWarnPct: number;
      storageWarningActive: boolean;
      storageHardStopActive: boolean;
    };
    freeTierTargets?: {
      serverRam: {
        targetMinGb: number;
        targetPreferredGb: number;
        actualTotalMb: number;
        actualFreeMb: number;
        actualProcessRssMb: number;
        meetsTarget: boolean;
        note: string;
      };
      storage: {
        targetTb: number;
        actualQuotaMb: number;
        actualUsedMb: number;
        firestoreFreeTierNote: string;
        meetsTarget: boolean;
        note: string;
      };
      gpu: {
        target: string;
        available: boolean;
        note: string;
      };
    };
    storageNamespaces: string[];
    ownerNamespacePaths: Record<string, string>;
  };
  capabilities: {
    websocketSync: boolean;
    chunkedUploads: boolean;
    incrementalSaving: boolean;
    firestoreMetadata: boolean;
    remoteCpuProcessing: boolean;
    remoteGpuWorker: boolean;
    redisQueue: boolean;
    postgresDb: boolean;
    sharpNative: boolean;
    notes: string[];
  };
}

export interface NetworkQualityProfile {
  effectiveType: string;
  downlinkMbps: number;
  rttMs: number;
  tier: 'slow' | 'moderate' | 'fast';
  recommendedPreviewScaleFactor: number;
}

export function detectNetworkQuality(measuredRttMs = 0): NetworkQualityProfile {
  const nav = typeof navigator !== 'undefined' ? (navigator as unknown as { connection?: { effectiveType?: string; downlink?: number; rtt?: number } }) : null;
  const conn = nav?.connection;
  const effectiveType = conn?.effectiveType || 'unknown';
  const downlinkMbps = Number(conn?.downlink || 0);
  const rttMs = measuredRttMs > 0 ? measuredRttMs : Number(conn?.rtt || 0);

  if (effectiveType === 'slow-2g' || effectiveType === '2g' || (rttMs > 350 && rttMs > 0)) {
    return { effectiveType, downlinkMbps, rttMs, tier: 'slow', recommendedPreviewScaleFactor: 0.6 };
  }
  if (effectiveType === '3g' || (rttMs > 120 && rttMs > 0) || (downlinkMbps > 0 && downlinkMbps < 2.5)) {
    return { effectiveType, downlinkMbps, rttMs, tier: 'moderate', recommendedPreviewScaleFactor: 0.8 };
  }
  return { effectiveType, downlinkMbps, rttMs, tier: 'fast', recommendedPreviewScaleFactor: 1.0 };
}

export function computeTierPreviewScale(
  docWidth: number,
  docHeight: number,
  ramGb: number,
  networkTier: 'slow' | 'moderate' | 'fast'
): number {
  const maxDim = Math.max(docWidth, docHeight, 1);
  let baseMaxPx = 2200;
  if (ramGb <= 2.5) baseMaxPx = 1024;
  else if (ramGb <= 4.5) baseMaxPx = 1400;
  else if (ramGb <= 8.5) baseMaxPx = 1800;
  else if (ramGb <= 12.5) baseMaxPx = 2200;
  else baseMaxPx = 2800;

  if (networkTier === 'slow') baseMaxPx = Math.round(baseMaxPx * 0.72);
  else if (networkTier === 'moderate') baseMaxPx = Math.round(baseMaxPx * 0.88);

  if (maxDim <= baseMaxPx) return 1;
  return Math.max(0.2, Math.min(1, Number((baseMaxPx / maxDim).toFixed(3))));
}

/** Deterministic Last-Write-Wins sequence check for idempotent sync ops */
export function shouldApplyRemoteOp(
  currentSeq: number,
  incomingSeq: number | undefined,
  seenOpIds: Set<string>,
  opId: string
): boolean {
  if (seenOpIds.has(opId)) return false;
  if (typeof incomingSeq === 'number' && incomingSeq > 0 && incomingSeq < currentSeq) {
    return false;
  }
  return true;
}

const OFFLINE_QUEUE_KEY = 'photoshop_d_cloud_pending_ops_v1';

class CloudSyncClient {
  private ws: WebSocket | null = null;
  private state: CloudConnectionState = 'offline';
  private docId = 'default';
  private ownerId = 'workspace-default';
  private clientId: string | null = null;
  private lastSeq = 0;
  private rttMs = 0;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private pendingOps: CloudOpMessage[] = [];
  private seenOpIds = new Set<string>();
  private stateListeners = new Set<(info: { state: CloudConnectionState; rttMs: number; pendingCount: number; lastSyncTs: number }) => void>();
  private remoteOpListeners = new Set<(op: CloudOpMessage) => void>();
  private jobListeners = new Set<(job: CloudServerStatusSnapshot['recentJobs'][number] & { result?: Record<string, unknown> }) => void>();
  private lastSyncTs = 0;
  private started = false;

  constructor() {
    this.loadPendingFromStorage();
  }

  private loadPendingFromStorage() {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CloudOpMessage[];
        if (Array.isArray(parsed)) this.pendingOps = parsed.slice(-100);
      }
    } catch {
      this.pendingOps = [];
    }
  }

  private savePendingToStorage() {
    if (typeof window === 'undefined') return;
    try {
      if (this.pendingOps.length === 0) {
        window.localStorage.removeItem(OFFLINE_QUEUE_KEY);
      } else {
        window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(this.pendingOps.slice(-100)));
      }
    } catch {
      // ignore storage quota errors
    }
  }

  private notifyState() {
    const info = {
      state: this.state,
      rttMs: this.rttMs,
      pendingCount: this.pendingOps.length,
      lastSyncTs: this.lastSyncTs,
    };
    for (const cb of this.stateListeners) cb(info);
  }

  getConnectionInfo() {
    return {
      state: this.state,
      rttMs: this.rttMs,
      pendingCount: this.pendingOps.length,
      lastSyncTs: this.lastSyncTs,
      clientId: this.clientId,
      ownerId: this.ownerId,
      network: detectNetworkQuality(this.rttMs),
    };
  }

  subscribeState(cb: (info: { state: CloudConnectionState; rttMs: number; pendingCount: number; lastSyncTs: number }) => void): () => void {
    this.stateListeners.add(cb);
    cb({
      state: this.state,
      rttMs: this.rttMs,
      pendingCount: this.pendingOps.length,
      lastSyncTs: this.lastSyncTs,
    });
    return () => this.stateListeners.delete(cb);
  }

  subscribeRemoteOps(cb: (op: CloudOpMessage) => void): () => void {
    this.remoteOpListeners.add(cb);
    return () => this.remoteOpListeners.delete(cb);
  }

  subscribeJobUpdates(cb: (job: CloudServerStatusSnapshot['recentJobs'][number] & { result?: Record<string, unknown> }) => void): () => void {
    this.jobListeners.add(cb);
    return () => this.jobListeners.delete(cb);
  }

  setOwnerId(ownerId: string) {
    const cleaned = String(ownerId || 'workspace-default').trim();
    if (/^[a-zA-Z0-9_.-]{2,80}$/.test(cleaned) && !cleaned.includes('..')) {
      this.ownerId = cleaned;
    }
  }

  start(docId = 'default') {
    this.docId = docId;
    if (this.started && this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this.joinDoc(docId);
      return;
    }
    this.started = true;
    this.connect();
  }

  joinDoc(docId: string) {
    this.docId = docId;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'ws:join', docId, ownerId: this.ownerId }));
    }
  }

  private connect() {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    this.state = 'connecting';
    this.notifyState();

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.state = 'connected';
        this.ws?.send(JSON.stringify({ type: 'ws:join', docId: this.docId, ownerId: this.ownerId }));
        this.flushPendingOps();
        this.startPingLoop();
        this.notifyState();
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as Record<string, unknown>;
          const type = String(msg.type || '');
          if (type === 'ws:welcome') {
            this.clientId = String(msg.clientId || '');
            this.lastSeq = Number(msg.seq || 0);
          } else if (type === 'ws:pong') {
            const sentTs = Number(msg.ts || 0);
            if (sentTs > 0) {
              this.rttMs = Math.max(1, Date.now() - sentTs);
              this.notifyState();
            }
          } else if (type === 'ws:ack') {
            const opId = String(msg.opId || '');
            this.lastSeq = Math.max(this.lastSeq, Number(msg.seq || 0));
            this.lastSyncTs = Date.now();
            this.pendingOps = this.pendingOps.filter((o) => o.opId !== opId);
            this.savePendingToStorage();
            this.notifyState();
          } else if (type === 'job:update' && msg.job) {
            const job = msg.job as CloudServerStatusSnapshot['recentJobs'][number] & { result?: Record<string, unknown> };
            for (const cb of this.jobListeners) cb(job);
          } else if (type.startsWith('op:')) {
            const op = msg as unknown as CloudOpMessage;
            if (shouldApplyRemoteOp(this.lastSeq, op.seq, this.seenOpIds, op.opId)) {
              this.seenOpIds.add(op.opId);
              if (this.seenOpIds.size > 400) {
                const first = this.seenOpIds.values().next().value;
                if (first) this.seenOpIds.delete(first);
              }
              if (typeof op.seq === 'number') this.lastSeq = Math.max(this.lastSeq, op.seq);
              for (const cb of this.remoteOpListeners) cb(op);
            }
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        this.stopPingLoop();
        this.ws = null;
        this.state = 'offline';
        this.notifyState();
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        this.state = 'error';
        this.notifyState();
      };
    } catch {
      this.state = 'offline';
      this.notifyState();
      this.scheduleReconnect();
    }
  }

  private startPingLoop() {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ws:ping', ts: Date.now() }));
      }
    }, 15000);
  }

  private stopPingLoop() {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect() {
    if (typeof window === 'undefined' || this.reconnectTimer !== null) return;
    const delay = Math.min(20000, 1000 * Math.pow(1.6, Math.min(8, this.reconnectAttempts++)));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private flushPendingOps() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.pendingOps.length === 0) return;
    for (const op of [...this.pendingOps]) {
      try {
        this.ws.send(JSON.stringify(op));
      } catch {
        break;
      }
    }
  }

  /**
   * Queue and asynchronously emit a committed operation (never call during continuous drag!).
   */
  emitOp(
    docId: string,
    type: CloudOpMessage['type'],
    payload: Record<string, unknown>,
    layerId?: string
  ) {
    const op: CloudOpMessage = {
      opId: `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      docId,
      type,
      layerId,
      payload,
      timestamp: Date.now(),
    };
    this.seenOpIds.add(op.opId);
    this.pendingOps.push(op);
    if (this.pendingOps.length > 100) this.pendingOps.shift();
    this.savePendingToStorage();

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(op));
      } catch {
        this.notifyState();
      }
    } else {
      this.notifyState();
    }
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      'x-cloud-owner': this.ownerId,
      ...extra,
    };
  }

  async fetchServerStatus(): Promise<CloudServerStatusSnapshot | null> {
    try {
      const res = await fetch('/api/cloud/status', { headers: this.headers() });
      if (!res.ok) return null;
      return (await res.json()) as CloudServerStatusSnapshot;
    } catch {
      return null;
    }
  }

  async listProjects(): Promise<CloudProjectSummary[]> {
    const res = await fetch('/api/cloud/projects', { headers: this.headers() });
    if (!res.ok) throw new Error('Failed to load cloud projects');
    const data = (await res.json()) as { projects: CloudProjectSummary[] };
    return data.projects || [];
  }

  async saveProjectSnapshot(payload: {
    id?: string;
    name: string;
    width: number;
    height: number;
    dpi: number;
    colorMode: string;
    layers: unknown[];
    summary?: string;
  }): Promise<CloudProjectSummary & { layers: unknown[] }> {
    const res = await fetch('/api/cloud/projects', {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(err.message || 'Cloud save failed');
    }
    this.lastSyncTs = Date.now();
    this.notifyState();
    return (await res.json()) as CloudProjectSummary & { layers: unknown[] };
  }

  async getProject(id: string): Promise<CloudProjectSummary & { layers: Array<Record<string, unknown>> }> {
    const res = await fetch(`/api/cloud/projects/${encodeURIComponent(id)}`, { headers: this.headers() });
    if (!res.ok) throw new Error('Project not found in cloud storage');
    return (await res.json()) as CloudProjectSummary & { layers: Array<Record<string, unknown>> };
  }

  async deleteProject(id: string): Promise<void> {
    const res = await fetch(`/api/cloud/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok) throw new Error('Failed to delete cloud project');
  }

  async listProjectVersions(id: string): Promise<CloudProjectVersion[]> {
    const res = await fetch(`/api/cloud/projects/${encodeURIComponent(id)}/versions`, { headers: this.headers() });
    if (!res.ok) return [];
    const data = (await res.json()) as { versions: CloudProjectVersion[] };
    return data.versions || [];
  }

  async listAssets(): Promise<CloudAssetInfo[]> {
    const res = await fetch('/api/cloud/assets', { headers: this.headers() });
    if (!res.ok) return [];
    const data = (await res.json()) as { assets: CloudAssetInfo[] };
    return data.assets || [];
  }

  async deleteAsset(id: string): Promise<void> {
    const res = await fetch(`/api/cloud/assets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok) throw new Error('Failed to delete asset');
  }

  /** Resumable chunked upload (256 KB chunks with progress callback & retry) */
  async uploadAssetChunked(
    file: Blob,
    name: string,
    mimeType: string,
    onProgress?: (pct: number) => void
  ): Promise<CloudAssetInfo> {
    const chunkSize = 256 * 1024;
    const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
    const initRes = await fetch('/api/cloud/uploads/init', {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name, mimeType, totalChunks, totalBytes: file.size }),
    });
    if (!initRes.ok) {
      const e = (await initRes.json().catch(() => ({}))) as { message?: string };
      throw new Error(e.message || 'Chunked upload init failed');
    }
    const { uploadId } = (await initRes.json()) as { uploadId: string };

    for (let i = 0; i < totalChunks; i++) {
      const slice = file.slice(i * chunkSize, Math.min(file.size, (i + 1) * chunkSize));
      const buf = await slice.arrayBuffer();
      let ok = false;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        const chunkRes = await fetch(`/api/cloud/uploads/${encodeURIComponent(uploadId)}/chunk/${i}`, {
          method: 'PUT',
          headers: this.headers({ 'Content-Type': 'application/octet-stream' }),
          body: buf,
        });
        if (chunkRes.ok) {
          ok = true;
        } else if (attempt === 2) {
          throw new Error(`Chunk ${i + 1}/${totalChunks} failed`);
        }
      }
      onProgress?.(Math.round(((i + 1) / totalChunks) * 100));
    }

    const completeRes = await fetch(`/api/cloud/uploads/${encodeURIComponent(uploadId)}/complete`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!completeRes.ok) throw new Error('Failed to assemble uploaded chunks');
    return (await completeRes.json()) as CloudAssetInfo;
  }

  async submitRemoteJob(
    type: 'metadata' | 'thumbnail' | 'compress' | 'batch-stats' | 'resize' | 'filter' | 'export-stats',
    payload: Record<string, unknown>,
    priority: 'high' | 'normal' | 'low' = 'normal'
  ) {
    const res = await fetch('/api/jobs', {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ type, priority, payload }),
    });
    if (!res.ok) throw new Error('Failed to submit cloud processing job');
    return (await res.json()) as { id: string; status: string; progress: number };
  }

  async cancelRemoteJob(jobId: string) {
    await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST', headers: this.headers() });
  }
}

export const cloudSyncClient = new CloudSyncClient();
