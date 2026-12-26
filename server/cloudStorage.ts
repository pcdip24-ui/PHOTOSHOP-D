import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface CloudDeltaOp {
  opId: string;
  docId: string;
  seq: number;
  type: 'op:create' | 'op:update' | 'op:transform' | 'op:delete' | 'op:layer-order' | 'op:doc-meta';
  layerId?: string;
  payload: Record<string, unknown>;
  clientId?: string;
  timestamp: number;
}

export interface CloudProjectLayerMeta {
  id: string;
  name: string;
  type: string;
  visible: boolean;
  opacity: number;
  fillOpacity: number;
  blendMode: string;
  transform: Record<string, number | boolean>;
  shape?: Record<string, unknown> | null;
  text?: Record<string, unknown> | null;
  fill?: Record<string, unknown> | null;
  styles?: Record<string, unknown> | null;
  pixelAssetId?: string | null;
  maskAssetId?: string | null;
  parentId?: string | null;
  locked?: boolean;
  lockedPosition?: boolean;
  clippingMask?: boolean;
}

export interface CloudProjectRecord {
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
  layers: CloudProjectLayerMeta[];
  thumbnailAssetId?: string | null;
  checksum: string;
}

export interface CloudProjectVersionRecord {
  version: number;
  timestamp: number;
  summary: string;
  opCount: number;
  sizeBytes: number;
  checksum: string;
}

export interface CloudAssetMeta {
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

interface UploadSession {
  uploadId: string;
  ownerId: string;
  name: string;
  mimeType: string;
  totalChunks: number;
  totalBytes: number;
  receivedChunks: Set<number>;
  createdAt: number;
  width?: number;
  height?: number;
}

const DEFAULT_QUOTA_MB = Number(process.env.CLOUD_STORAGE_QUOTA_MB) || 512;
const QUOTA_WARN_PCT = 80;
const MAX_UPLOAD_BYTES = 64 * 1024 * 1024; // 64 MB per upload
const MAX_ASSET_CHUNKS = 256;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

export const STORAGE_NAMESPACES = [
  'profiles',
  'projects',
  'assets',
  'thumbnails',
  'backups',
  'exports',
] as const;

export type StorageNamespace = (typeof STORAGE_NAMESPACES)[number];

export class QuotaExceededError extends Error {
  constructor(message = 'Cloud storage free-tier quota limit reached') {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

export function sanitizeId(raw: string, label = 'id'): string {
  const cleaned = String(raw || '').trim();
  if (!SAFE_ID_RE.test(cleaned)) {
    throw new Error(`Invalid ${label} format`);
  }
  return cleaned;
}

export function sanitizeOwnerId(raw: string | undefined): string {
  const cleaned = String(raw || 'workspace-default').trim();
  if (/^[a-zA-Z0-9_.-]{2,80}$/.test(cleaned) && !cleaned.includes('..')) {
    return cleaned;
  }
  return 'workspace-default';
}

export function getOwnerNamespacePaths(ownerIdRaw: string | undefined): Record<StorageNamespace, string> {
  const ownerId = sanitizeOwnerId(ownerIdRaw);
  return {
    profiles: `/users/${ownerId}/profiles/`,
    projects: `/users/${ownerId}/projects/`,
    assets: `/users/${ownerId}/assets/`,
    thumbnails: `/users/${ownerId}/thumbnails/`,
    backups: `/users/${ownerId}/backups/`,
    exports: `/users/${ownerId}/exports/`,
  };
}

export class CloudObjectStorage {
  private baseDir: string;
  private uploadsDir: string;
  private projectsDir: string;
  private assetsDir: string;
  private quotaBytes: number;
  private uploadSessions = new Map<string, UploadSession>();

  constructor(baseDir = path.resolve(process.cwd(), '.cloud-storage'), quotaMb = DEFAULT_QUOTA_MB) {
    this.baseDir = path.resolve(baseDir);
    this.uploadsDir = path.join(this.baseDir, 'uploads');
    this.projectsDir = path.join(this.baseDir, 'projects');
    this.assetsDir = path.join(this.baseDir, 'assets');
    this.quotaBytes = Math.max(16, quotaMb) * 1024 * 1024;
    this.ensureDirs();
  }

  private ensureDirs() {
    for (const dir of [this.baseDir, this.uploadsDir, this.projectsDir, this.assetsDir]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
  }

  /** Strict path confinement preventing directory traversal outside baseDir */
  private resolveSafe(rootDir: string, ...segments: string[]): string {
    const resolvedRoot = path.resolve(rootDir);
    const target = path.resolve(resolvedRoot, ...segments);
    if (target !== resolvedRoot && !target.startsWith(resolvedRoot + path.sep)) {
      throw new Error('Path traversal rejected');
    }
    return target;
  }

  private getOwnerProjectsDir(ownerId: string): string {
    const safeOwner = sanitizeOwnerId(ownerId);
    const dir = this.resolveSafe(this.projectsDir, safeOwner);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private getOwnerAssetsDir(ownerId: string): string {
    const safeOwner = sanitizeOwnerId(ownerId);
    const dir = this.resolveSafe(this.assetsDir, safeOwner);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private computeDirBytes(dir: string): number {
    if (!fs.existsSync(dir)) return 0;
    let total = 0;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        total += this.computeDirBytes(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore race deletions
        }
      }
    }
    return total;
  }

  private countProjectsAndAssets(): { projectCount: number; assetCount: number } {
    let projectCount = 0;
    let assetCount = 0;
    if (fs.existsSync(this.projectsDir)) {
      for (const owner of fs.readdirSync(this.projectsDir)) {
        const od = this.resolveSafe(this.projectsDir, owner);
        if (fs.statSync(od).isDirectory()) {
          projectCount += fs.readdirSync(od).filter((f) => fs.statSync(path.join(od, f)).isDirectory()).length;
        }
      }
    }
    if (fs.existsSync(this.assetsDir)) {
      for (const owner of fs.readdirSync(this.assetsDir)) {
        const od = this.resolveSafe(this.assetsDir, owner);
        if (fs.statSync(od).isDirectory()) {
          assetCount += fs.readdirSync(od).filter((f) => f.endsWith('.meta.json')).length;
        }
      }
    }
    return { projectCount, assetCount };
  }

  getStorageStats() {
    this.cleanupStaleUploads();
    const usedBytes = this.computeDirBytes(this.baseDir);
    const { projectCount, assetCount } = this.countProjectsAndAssets();
    const usedPercent = Math.min(100, Math.round((usedBytes / this.quotaBytes) * 100));
    return {
      backend: 'local-disk-chunked',
      usedBytes,
      usedMb: Number((usedBytes / (1024 * 1024)).toFixed(2)),
      quotaBytes: this.quotaBytes,
      quotaMb: Math.round(this.quotaBytes / (1024 * 1024)),
      usedPercent,
      warnThresholdPct: QUOTA_WARN_PCT,
      warningActive: usedPercent >= QUOTA_WARN_PCT,
      hardStopActive: usedBytes >= this.quotaBytes,
      projectCount,
      assetCount,
      activeUploads: this.uploadSessions.size,
    };
  }

  private ensureQuota(additionalBytes: number) {
    const used = this.computeDirBytes(this.baseDir);
    if (used + additionalBytes > this.quotaBytes) {
      throw new QuotaExceededError(
        `Free-tier storage quota limit reached (${Math.round(this.quotaBytes / (1024 * 1024))} MB). Delete old snapshots or assets to continue.`
      );
    }
  }

  private cleanupStaleUploads() {
    const now = Date.now();
    const maxAgeMs = 30 * 60 * 1000;
    for (const [id, session] of this.uploadSessions.entries()) {
      if (now - session.createdAt > maxAgeMs) {
        this.uploadSessions.delete(id);
        try {
          const dir = this.resolveSafe(this.uploadsDir, id);
          if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  // ---- Projects & Incremental Versioned Storage ----

  saveProject(
    ownerIdRaw: string | undefined,
    input: {
      id?: string;
      name: string;
      width: number;
      height: number;
      dpi: number;
      colorMode: string;
      layers: CloudProjectLayerMeta[];
      thumbnailAssetId?: string | null;
      summary?: string;
    }
  ): CloudProjectRecord {
    const ownerId = sanitizeOwnerId(ownerIdRaw);
    const id = input.id ? sanitizeId(input.id, 'projectId') : `proj_${crypto.randomBytes(6).toString('hex')}`;
    const ownerDir = this.getOwnerProjectsDir(ownerId);
    const projDir = this.resolveSafe(ownerDir, id);
    const versionsDir = this.resolveSafe(projDir, 'versions');
    if (!fs.existsSync(versionsDir)) fs.mkdirSync(versionsDir, { recursive: true });

    const manifestPath = this.resolveSafe(projDir, 'manifest.json');
    let prevVersion = 0;
    let createdAt = Date.now();
    if (fs.existsSync(manifestPath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CloudProjectRecord;
        prevVersion = existing.version || 0;
        createdAt = existing.createdAt || createdAt;
      } catch {
        // overwrite corrupted manifest
      }
    }

    const now = Date.now();
    const nextVersion = prevVersion + 1;
    const bodyJson = JSON.stringify({
      id,
      ownerId,
      name: String(input.name || 'Untitled Project').slice(0, 140),
      width: Math.max(1, Math.min(180000, Math.round(Number(input.width) || 1920))),
      height: Math.max(1, Math.min(180000, Math.round(Number(input.height) || 1080))),
      dpi: Math.max(1, Math.min(1200, Math.round(Number(input.dpi) || 72))),
      colorMode: String(input.colorMode || 'RGB').slice(0, 16),
      layers: Array.isArray(input.layers) ? input.layers.slice(0, 500) : [],
      thumbnailAssetId: input.thumbnailAssetId || null,
    });
    const bodyBuf = Buffer.from(bodyJson, 'utf8');
    this.ensureQuota(bodyBuf.length * 2);

    const checksum = crypto.createHash('sha256').update(bodyBuf).digest('hex').slice(0, 16);
    const record: CloudProjectRecord = {
      id,
      ownerId,
      name: String(input.name || 'Untitled Project').slice(0, 140),
      width: Math.max(1, Math.min(180000, Math.round(Number(input.width) || 1920))),
      height: Math.max(1, Math.min(180000, Math.round(Number(input.height) || 1080))),
      dpi: Math.max(1, Math.min(1200, Math.round(Number(input.dpi) || 72))),
      colorMode: String(input.colorMode || 'RGB').slice(0, 16),
      version: nextVersion,
      createdAt,
      updatedAt: now,
      sizeBytes: bodyBuf.length,
      layers: Array.isArray(input.layers) ? input.layers.slice(0, 500) : [],
      thumbnailAssetId: input.thumbnailAssetId || null,
      checksum,
    };

    const fullManifest = JSON.stringify(record);
    fs.writeFileSync(manifestPath, fullManifest, 'utf8');
    fs.writeFileSync(this.resolveSafe(versionsDir, `v${nextVersion}.json`), fullManifest, 'utf8');

    // Append version index entry
    const indexPath = this.resolveSafe(projDir, 'versions.json');
    let versions: CloudProjectVersionRecord[] = [];
    if (fs.existsSync(indexPath)) {
      try {
        versions = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as CloudProjectVersionRecord[];
      } catch {
        versions = [];
      }
    }
    versions.push({
      version: nextVersion,
      timestamp: now,
      summary: String(input.summary || `Snapshot v${nextVersion}`).slice(0, 120),
      opCount: record.layers.length,
      sizeBytes: Buffer.byteLength(fullManifest, 'utf8'),
      checksum,
    });
    // Keep last 25 version snapshots to conserve free-tier storage
    if (versions.length > 25) {
      const removed = versions.splice(0, versions.length - 25);
      for (const old of removed) {
        try {
          const oldPath = this.resolveSafe(versionsDir, `v${old.version}.json`);
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        } catch {
          // ignore
        }
      }
    }
    fs.writeFileSync(indexPath, JSON.stringify(versions), 'utf8');
    return record;
  }

  listProjects(ownerIdRaw: string | undefined): Array<Omit<CloudProjectRecord, 'layers'> & { layerCount: number }> {
    const ownerDir = this.getOwnerProjectsDir(sanitizeOwnerId(ownerIdRaw));
    if (!fs.existsSync(ownerDir)) return [];
    const results: Array<Omit<CloudProjectRecord, 'layers'> & { layerCount: number }> = [];
    for (const entry of fs.readdirSync(ownerDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifestPath = this.resolveSafe(ownerDir, entry.name, 'manifest.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CloudProjectRecord;
        const { layers, ...summary } = rec;
        results.push({ ...summary, layerCount: Array.isArray(layers) ? layers.length : 0 });
      } catch {
        // skip invalid manifest
      }
    }
    return results.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getProject(ownerIdRaw: string | undefined, projectIdRaw: string): CloudProjectRecord | null {
    const id = sanitizeId(projectIdRaw, 'projectId');
    const ownerDir = this.getOwnerProjectsDir(sanitizeOwnerId(ownerIdRaw));
    const manifestPath = this.resolveSafe(ownerDir, id, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CloudProjectRecord;
    } catch {
      return null;
    }
  }

  deleteProject(ownerIdRaw: string | undefined, projectIdRaw: string): boolean {
    const id = sanitizeId(projectIdRaw, 'projectId');
    const ownerDir = this.getOwnerProjectsDir(sanitizeOwnerId(ownerIdRaw));
    const projDir = this.resolveSafe(ownerDir, id);
    if (!fs.existsSync(projDir)) return false;
    fs.rmSync(projDir, { recursive: true, force: true });
    return true;
  }

  listProjectVersions(ownerIdRaw: string | undefined, projectIdRaw: string): CloudProjectVersionRecord[] {
    const id = sanitizeId(projectIdRaw, 'projectId');
    const ownerDir = this.getOwnerProjectsDir(sanitizeOwnerId(ownerIdRaw));
    const indexPath = this.resolveSafe(ownerDir, id, 'versions.json');
    if (!fs.existsSync(indexPath)) return [];
    try {
      return JSON.parse(fs.readFileSync(indexPath, 'utf8')) as CloudProjectVersionRecord[];
    } catch {
      return [];
    }
  }

  appendProjectOps(
    ownerIdRaw: string | undefined,
    projectIdRaw: string,
    ops: CloudDeltaOp[]
  ): { applied: number; version: number; updatedAt: number } {
    const id = sanitizeId(projectIdRaw, 'projectId');
    const ownerId = sanitizeOwnerId(ownerIdRaw);
    const ownerDir = this.getOwnerProjectsDir(ownerId);
    const projDir = this.resolveSafe(ownerDir, id);
    const manifestPath = this.resolveSafe(projDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error('Project not found');
    }

    const project = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CloudProjectRecord;
    const opsLogPath = this.resolveSafe(projDir, 'ops.jsonl');
    const safeOps = ops.slice(0, 200);
    let applied = 0;

    for (const op of safeOps) {
      if (!op || typeof op.type !== 'string') continue;
      if (op.type === 'op:transform' && op.layerId && op.payload && typeof op.payload.transform === 'object') {
        const idx = project.layers.findIndex((l) => l.id === op.layerId);
        if (idx >= 0) {
          project.layers[idx] = {
            ...project.layers[idx],
            transform: op.payload.transform as Record<string, number | boolean>,
          };
          applied++;
        }
      } else if (op.type === 'op:update' && op.layerId && op.payload) {
        const idx = project.layers.findIndex((l) => l.id === op.layerId);
        if (idx >= 0) {
          project.layers[idx] = {
            ...project.layers[idx],
            ...(op.payload as Partial<CloudProjectLayerMeta>),
            id: project.layers[idx].id,
          };
          applied++;
        }
      } else if (op.type === 'op:create' && op.payload && typeof op.payload.id === 'string') {
        if (!project.layers.some((l) => l.id === op.payload.id)) {
          project.layers.push(op.payload as unknown as CloudProjectLayerMeta);
          applied++;
        }
      } else if (op.type === 'op:delete' && op.layerId) {
        const before = project.layers.length;
        project.layers = project.layers.filter((l) => l.id !== op.layerId);
        if (project.layers.length !== before) applied++;
      } else if (op.type === 'op:doc-meta' && op.payload) {
        if (typeof op.payload.name === 'string') project.name = op.payload.name.slice(0, 140);
        if (typeof op.payload.colorMode === 'string') project.colorMode = op.payload.colorMode.slice(0, 16);
        applied++;
      }
      fs.appendFileSync(opsLogPath, JSON.stringify({ ...op, serverTs: Date.now() }) + '\n', 'utf8');
    }

    if (applied > 0) {
      project.version += 1;
      project.updatedAt = Date.now();
      const bodyStr = JSON.stringify(project);
      project.sizeBytes = Buffer.byteLength(bodyStr, 'utf8');
      project.checksum = crypto.createHash('sha256').update(bodyStr).digest('hex').slice(0, 16);
      fs.writeFileSync(manifestPath, JSON.stringify(project), 'utf8');
    }

    return { applied, version: project.version, updatedAt: project.updatedAt };
  }

  // ---- Assets & Resumable Chunked Uploads ----

  saveAsset(
    ownerIdRaw: string | undefined,
    input: { name: string; mimeType: string; data: Buffer; width?: number; height?: number; id?: string }
  ): CloudAssetMeta {
    const ownerId = sanitizeOwnerId(ownerIdRaw);
    if (input.data.length === 0 || input.data.length > MAX_UPLOAD_BYTES) {
      throw new Error(`Invalid asset size (${input.data.length} bytes)`);
    }
    this.ensureQuota(input.data.length);
    const id = input.id ? sanitizeId(input.id, 'assetId') : `ast_${crypto.randomBytes(6).toString('hex')}`;
    const ownerDir = this.getOwnerAssetsDir(ownerId);
    const binPath = this.resolveSafe(ownerDir, `${id}.bin`);
    const metaPath = this.resolveSafe(ownerDir, `${id}.meta.json`);
    const checksum = crypto.createHash('sha256').update(input.data).digest('hex').slice(0, 24);
    const meta: CloudAssetMeta = {
      id,
      ownerId,
      name: String(input.name || 'asset.bin').slice(0, 140),
      mimeType: String(input.mimeType || 'application/octet-stream').slice(0, 80),
      sizeBytes: input.data.length,
      width: input.width,
      height: input.height,
      checksum,
      createdAt: Date.now(),
    };
    fs.writeFileSync(binPath, input.data);
    fs.writeFileSync(metaPath, JSON.stringify(meta), 'utf8');
    return meta;
  }

  listAssets(ownerIdRaw: string | undefined): CloudAssetMeta[] {
    const ownerDir = this.getOwnerAssetsDir(sanitizeOwnerId(ownerIdRaw));
    if (!fs.existsSync(ownerDir)) return [];
    const assets: CloudAssetMeta[] = [];
    for (const file of fs.readdirSync(ownerDir)) {
      if (!file.endsWith('.meta.json')) continue;
      try {
        assets.push(JSON.parse(fs.readFileSync(path.join(ownerDir, file), 'utf8')) as CloudAssetMeta);
      } catch {
        // skip
      }
    }
    return assets.sort((a, b) => b.createdAt - a.createdAt);
  }

  getAsset(ownerIdRaw: string | undefined, assetIdRaw: string): { meta: CloudAssetMeta; data: Buffer } | null {
    const id = sanitizeId(assetIdRaw, 'assetId');
    const ownerDir = this.getOwnerAssetsDir(sanitizeOwnerId(ownerIdRaw));
    const metaPath = this.resolveSafe(ownerDir, `${id}.meta.json`);
    const binPath = this.resolveSafe(ownerDir, `${id}.bin`);
    if (!fs.existsSync(metaPath) || !fs.existsSync(binPath)) return null;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as CloudAssetMeta;
      const data = fs.readFileSync(binPath);
      return { meta, data };
    } catch {
      return null;
    }
  }

  deleteAsset(ownerIdRaw: string | undefined, assetIdRaw: string): boolean {
    const id = sanitizeId(assetIdRaw, 'assetId');
    const ownerDir = this.getOwnerAssetsDir(sanitizeOwnerId(ownerIdRaw));
    const metaPath = this.resolveSafe(ownerDir, `${id}.meta.json`);
    const binPath = this.resolveSafe(ownerDir, `${id}.bin`);
    let deleted = false;
    if (fs.existsSync(metaPath)) {
      fs.unlinkSync(metaPath);
      deleted = true;
    }
    if (fs.existsSync(binPath)) {
      fs.unlinkSync(binPath);
      deleted = true;
    }
    return deleted;
  }

  initUpload(
    ownerIdRaw: string | undefined,
    params: { name: string; mimeType: string; totalChunks: number; totalBytes: number; width?: number; height?: number }
  ): { uploadId: string; totalChunks: number; totalBytes: number } {
    this.cleanupStaleUploads();
    const totalChunks = Math.round(Number(params.totalChunks));
    const totalBytes = Math.round(Number(params.totalBytes));
    if (!Number.isFinite(totalChunks) || totalChunks < 1 || totalChunks > MAX_ASSET_CHUNKS) {
      throw new Error(`Invalid totalChunks (1-${MAX_ASSET_CHUNKS})`);
    }
    if (!Number.isFinite(totalBytes) || totalBytes < 1 || totalBytes > MAX_UPLOAD_BYTES) {
      throw new Error(`Invalid totalBytes (max ${MAX_UPLOAD_BYTES})`);
    }
    this.ensureQuota(totalBytes);
    const uploadId = `upl_${crypto.randomBytes(6).toString('hex')}`;
    const ownerId = sanitizeOwnerId(ownerIdRaw);
    const dir = this.resolveSafe(this.uploadsDir, uploadId);
    fs.mkdirSync(dir, { recursive: true });
    this.uploadSessions.set(uploadId, {
      uploadId,
      ownerId,
      name: String(params.name || 'upload.bin').slice(0, 140),
      mimeType: String(params.mimeType || 'application/octet-stream').slice(0, 80),
      totalChunks,
      totalBytes,
      receivedChunks: new Set<number>(),
      createdAt: Date.now(),
      width: params.width,
      height: params.height,
    });
    return { uploadId, totalChunks, totalBytes };
  }

  putUploadChunk(
    ownerIdRaw: string | undefined,
    uploadIdRaw: string,
    indexRaw: number,
    chunkData: Buffer
  ): { uploadId: string; chunkIndex: number; received: number; totalChunks: number } {
    const uploadId = sanitizeId(uploadIdRaw, 'uploadId');
    const ownerId = sanitizeOwnerId(ownerIdRaw);
    const session = this.uploadSessions.get(uploadId);
    if (!session || session.ownerId !== ownerId) {
      throw new Error('Upload session not found');
    }
    const index = Math.round(Number(indexRaw));
    if (!Number.isFinite(index) || index < 0 || index >= session.totalChunks) {
      throw new Error('Invalid chunk index');
    }
    if (chunkData.length === 0 || chunkData.length > 8 * 1024 * 1024) {
      throw new Error('Invalid chunk size');
    }
    const chunkPath = this.resolveSafe(this.uploadsDir, uploadId, `chunk_${index}`);
    fs.writeFileSync(chunkPath, chunkData);
    session.receivedChunks.add(index);
    return {
      uploadId,
      chunkIndex: index,
      received: session.receivedChunks.size,
      totalChunks: session.totalChunks,
    };
  }

  completeUpload(ownerIdRaw: string | undefined, uploadIdRaw: string): CloudAssetMeta {
    const uploadId = sanitizeId(uploadIdRaw, 'uploadId');
    const ownerId = sanitizeOwnerId(ownerIdRaw);
    const session = this.uploadSessions.get(uploadId);
    if (!session || session.ownerId !== ownerId) {
      throw new Error('Upload session not found');
    }
    if (session.receivedChunks.size !== session.totalChunks) {
      throw new Error(`Incomplete upload (${session.receivedChunks.size}/${session.totalChunks} chunks)`);
    }
    const buffers: Buffer[] = [];
    for (let i = 0; i < session.totalChunks; i++) {
      const chunkPath = this.resolveSafe(this.uploadsDir, uploadId, `chunk_${i}`);
      buffers.push(fs.readFileSync(chunkPath));
    }
    const combined = Buffer.concat(buffers);
    const meta = this.saveAsset(ownerId, {
      name: session.name,
      mimeType: session.mimeType,
      data: combined,
      width: session.width,
      height: session.height,
    });
    this.uploadSessions.delete(uploadId);
    const dir = this.resolveSafe(this.uploadsDir, uploadId);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    return meta;
  }
}

export const cloudStorage = new CloudObjectStorage();
