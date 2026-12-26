import React, { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  CloudOff,
  FolderOpen,
  History,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
  Zap,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type { DocumentState, Layer } from '../engine/types';
import {
  CloudAssetInfo,
  CloudConnectionState,
  CloudProjectSummary,
  CloudProjectVersion,
  cloudSyncClient,
} from '../engine/cloudSyncClient';
import { formatBytesCompact } from '../engine/performanceEngine';

interface CloudStorageModalProps {
  doc: DocumentState | null;
  onClose: () => void;
  onOpenCloudProject: (proj: CloudProjectSummary & { layers: Array<Record<string, unknown>> }) => void;
}

type CloudTab = 'projects' | 'assets' | 'jobs';

function serializeLayerForCloud(layer: Layer): Record<string, unknown> {
  return {
    id: layer.id,
    name: layer.name,
    type: layer.type,
    visible: layer.visible,
    opacity: layer.opacity,
    fillOpacity: layer.fillOpacity,
    blendMode: layer.blendMode,
    transform: { ...layer.transform },
    shape: layer.shape ? { ...layer.shape } : null,
    text: layer.text ? { ...layer.text } : null,
    fill: layer.fill ? { ...layer.fill } : null,
    styles: layer.styles ? JSON.parse(JSON.stringify(layer.styles)) : null,
    parentId: layer.parentId ?? null,
    locked: Boolean(layer.locked),
    lockedPosition: Boolean(layer.lockedPosition),
    clippingMask: Boolean(layer.clippingMask),
  };
}

export const CloudStorageModal: React.FC<CloudStorageModalProps> = ({
  doc,
  onClose,
  onOpenCloudProject,
}) => {
  const [tab, setTab] = useState<CloudTab>('projects');
  const [projects, setProjects] = useState<CloudProjectSummary[]>([]);
  const [assets, setAssets] = useState<CloudAssetInfo[]>([]);
  const [versions, setVersions] = useState<CloudProjectVersion[]>([]);
  const [selectedProjId, setSelectedProjId] = useState<string | null>(null);
  const [storageSummary, setStorageSummary] = useState<{ usedMb: number; quotaMb: number; usedPercent: number } | null>(null);
  const [connInfo, setConnInfo] = useState<{ state: CloudConnectionState; rttMs: number; pendingCount: number }>(() => {
    const info = cloudSyncClient.getConnectionInfo();
    return { state: info.state, rttMs: info.rttMs, pendingCount: info.pendingCount };
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [saveSummary, setSaveSummary] = useState('');
  const [jobLog, setJobLog] = useState<Array<{ id: string; type: string; status: string; progress: number; durationMs?: number }>>([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [projs, assetList, status] = await Promise.all([
        cloudSyncClient.listProjects(),
        cloudSyncClient.listAssets(),
        cloudSyncClient.fetchServerStatus(),
      ]);
      setProjects(projs);
      setAssets(assetList);
      if (status) {
        setStorageSummary({
          usedMb: status.storage.usedMb,
          quotaMb: status.storage.quotaMb,
          usedPercent: status.storage.usedPercent,
        });
        setJobLog(status.recentJobs.slice(0, 8));
      }
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Unable to reach cloud storage.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    const unsubState = cloudSyncClient.subscribeState((s) => {
      setConnInfo({ state: s.state, rttMs: s.rttMs, pendingCount: s.pendingCount });
    });
    const unsubJobs = cloudSyncClient.subscribeJobUpdates((job) => {
      setJobLog((prev) => {
        const next = prev.filter((j) => j.id !== job.id);
        return [{ id: job.id, type: job.type, status: job.status, progress: job.progress, durationMs: job.durationMs }, ...next].slice(0, 10);
      });
    });
    return () => {
      unsubState();
      unsubJobs();
    };
  }, [loadData]);

  const handleSaveCurrent = async () => {
    if (!doc) return;
    setSaving(true);
    setMessage(null);
    try {
      const cloudId = doc.id.startsWith('proj_') ? doc.id : undefined;
      const saved = await cloudSyncClient.saveProjectSnapshot({
        id: cloudId,
        name: doc.name,
        width: doc.width,
        height: doc.height,
        dpi: doc.dpi,
        colorMode: doc.colorMode ?? 'RGB',
        layers: doc.layers.map(serializeLayerForCloud),
        summary: saveSummary.trim() || `Saved ${doc.layers.length} layers (${doc.width}×${doc.height} px)`,
      });
      setSaveSummary('');
      setMessage({ kind: 'ok', text: `Saved "${saved.name}" v${saved.version} to cloud storage.` });
      await loadData();
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save to cloud.' });
    } finally {
      setSaving(false);
    }
  };

  const handleOpenProject = async (id: string) => {
    setMessage(null);
    try {
      const full = await cloudSyncClient.getProject(id);
      onOpenCloudProject(full);
      onClose();
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to open cloud project.' });
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      await cloudSyncClient.deleteProject(id);
      if (selectedProjId === id) {
        setSelectedProjId(null);
        setVersions([]);
      }
      setMessage({ kind: 'ok', text: 'Cloud project deleted.' });
      await loadData();
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to delete project.' });
    }
  };

  const handleLoadVersions = async (id: string) => {
    setSelectedProjId(id);
    const list = await cloudSyncClient.listProjectVersions(id);
    setVersions(list.slice().reverse());
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadPct(0);
    setMessage(null);
    try {
      const asset = await cloudSyncClient.uploadAssetChunked(
        file,
        file.name,
        file.type || 'application/octet-stream',
        (pct) => setUploadPct(pct)
      );
      setMessage({ kind: 'ok', text: `Uploaded "${asset.name}" (${formatBytesCompact(asset.sizeBytes)}) via chunked transfer.` });
      await loadData();
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Chunked upload failed.' });
    } finally {
      setUploadPct(null);
      e.target.value = '';
    }
  };

  const handleRunExportStatsJob = async () => {
    if (!doc) return;
    setMessage(null);
    try {
      const items = doc.layers.map((l) => ({
        name: l.name,
        width: l.pixels?.width ?? doc.width,
        height: l.pixels?.height ?? doc.height,
        bytes: l.pixels ? l.pixels.data.byteLength : doc.width * doc.height * 4,
      }));
      const job = await cloudSyncClient.submitRemoteJob('export-stats', { items }, 'high');
      setMessage({ kind: 'ok', text: `Submitted cloud job ${job.id} (live status pushed via WebSocket).` });
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to submit cloud job.' });
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label="Cloud Projects & Storage"
        className="bg-[#1b1d23] border border-[#323640] rounded-lg shadow-2xl w-full max-w-3xl overflow-hidden text-[#e5e7eb] text-[12px]"
      >
        {/* Header */}
        <div className="px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between">
          <div className="flex items-center gap-2">
            {connInfo.state === 'connected' ? (
              <Cloud className="w-4 h-4 text-emerald-400" />
            ) : (
              <CloudOff className="w-4 h-4 text-amber-400" />
            )}
            <h2 className="text-[14px] font-semibold text-white">Cloud Projects & Storage</h2>
            <span className="px-2 py-0.5 rounded bg-[#14161b] border border-[#323640] text-[10px] font-mono text-[#cbd5e1]">
              {connInfo.state === 'connected' ? `WS Live${connInfo.rttMs ? ` · ${connInfo.rttMs} ms` : ''}` : connInfo.state}
              {connInfo.pendingCount > 0 ? ` · ${connInfo.pendingCount} queued` : ''}
            </span>
          </div>
          <button
            type="button"
            aria-label="Close Cloud Projects"
            onClick={onClose}
            className="text-[#9ca3af] hover:text-white p-1 rounded hover:bg-[#2d313c]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Storage Meter & Save Bar */}
        <div className="px-4 py-3 bg-[#15171c] border-b border-[#2a2e38] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-[240px]">
            <input
              type="text"
              value={saveSummary}
              onChange={(e) => setSaveSummary(e.target.value)}
              placeholder="Optional version note (e.g. Adjusted square layout)"
              className="flex-1 bg-[#1e2128] border border-[#323640] rounded px-2.5 py-1.5 text-[12px] text-white outline-none focus:border-[#3b82f6]"
            />
            <button
              type="button"
              disabled={!doc || saving}
              onClick={handleSaveCurrent}
              className="px-3 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Snapshot'}
            </button>
          </div>
          {storageSummary && (
            <div className="text-[11px] font-mono text-[#9ca3af] shrink-0">
              Storage: <span className="text-white">{storageSummary.usedMb} MB</span> / {storageSummary.quotaMb} MB ({storageSummary.usedPercent}%)
            </div>
          )}
        </div>

        {/* Tabs */}
        <div className="px-4 pt-2 border-b border-[#2b2e36] flex items-center justify-between">
          <div className="flex items-center gap-1">
            {([
              { id: 'projects', label: `Cloud Projects (${projects.length})` },
              { id: 'assets', label: `Cloud Assets (${assets.length})` },
              { id: 'jobs', label: `Remote Jobs (${jobLog.length})` },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-t text-[12px] font-medium border-b-2 transition-colors cursor-pointer ${
                  tab === t.id
                    ? 'border-[#3b82f6] text-white bg-[#20232a]'
                    : 'border-transparent text-[#9ca3af] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="text-[11px] text-[#9ca3af] hover:text-white flex items-center gap-1 pb-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {message && (
          <div
            className={`mx-4 mt-3 px-3 py-2 rounded text-[11px] flex items-center gap-2 border ${
              message.kind === 'ok'
                ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                : 'bg-red-950/40 border-red-700/60 text-red-200'
            }`}
          >
            {message.kind === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
            <span>{message.text}</span>
          </div>
        )}

        <div className="p-4 max-h-[55vh] overflow-y-auto space-y-3">
          {tab === 'projects' && (
            <div className="space-y-2">
              {projects.length === 0 ? (
                <div className="text-center py-8 text-[#9ca3af]">
                  No cloud projects saved yet. Click <span className="text-white font-medium">Save Snapshot</span> to store the active document with version history.
                </div>
              ) : (
                projects.map((p) => (
                  <div
                    key={p.id}
                    className="bg-[#15171c] border border-[#2a2e38] rounded-md p-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-white flex items-center gap-2">
                        <span>{p.name}</span>
                        <span className="text-[10px] font-mono text-[#93c5fd] bg-[#2563eb]/20 px-1.5 py-0.5 rounded">v{p.version}</span>
                      </div>
                      <div className="text-[11px] font-mono text-[#9ca3af] mt-0.5">
                        {p.width}×{p.height} px · {p.dpi} dpi · {p.colorMode} · {p.layerCount} layers · {formatBytesCompact(p.sizeBytes)} · {new Date(p.updatedAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleOpenProject(p.id)}
                        className="px-2.5 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white flex items-center gap-1 cursor-pointer"
                      >
                        <FolderOpen className="w-3 h-3" />
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleLoadVersions(p.id)}
                        className="px-2.5 py-1 rounded bg-[#272a34] hover:bg-[#323642] text-[#cbd5e1] flex items-center gap-1 cursor-pointer"
                      >
                        <History className="w-3 h-3" />
                        Versions
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteProject(p.id)}
                        className="p-1.5 rounded bg-[#272a34] hover:bg-red-900/60 text-[#9ca3af] hover:text-red-200 cursor-pointer"
                        title="Delete cloud project"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {selectedProjId === p.id && versions.length > 0 && (
                      <div className="w-full mt-2 pt-2 border-t border-[#262a33] space-y-1">
                        <div className="text-[10px] font-semibold text-[#9ca3af] uppercase">Version History</div>
                        {versions.slice(0, 6).map((v) => (
                          <div key={v.version} className="flex items-center justify-between text-[11px] font-mono text-[#cbd5e1]">
                            <span>v{v.version} — {v.summary}</span>
                            <span className="text-[#9ca3af]">{formatBytesCompact(v.sizeBytes)} · {new Date(v.timestamp).toLocaleTimeString()}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'assets' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 bg-[#15171c] border border-[#2a2e38] rounded-md p-3">
                <div>
                  <div className="font-medium text-white">Resumable Chunked Upload (256 KB chunks)</div>
                  <div className="text-[11px] text-[#9ca3af]">Uploads large images/assets reliably with per-chunk retry.</div>
                </div>
                <label className="px-3 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium flex items-center gap-1.5 cursor-pointer shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadPct !== null ? `Uploading ${uploadPct}%` : 'Upload Asset'}</span>
                  <input type="file" className="hidden" onChange={(e) => void handleFileUpload(e)} />
                </label>
              </div>
              {assets.length === 0 ? (
                <div className="text-center py-6 text-[#9ca3af]">No cloud assets uploaded yet.</div>
              ) : (
                assets.map((a) => (
                  <div key={a.id} className="bg-[#15171c] border border-[#2a2e38] rounded-md p-2.5 flex items-center justify-between">
                    <div>
                      <div className="text-white font-medium">{a.name}</div>
                      <div className="text-[11px] font-mono text-[#9ca3af]">
                        {a.mimeType} · {formatBytesCompact(a.sizeBytes)} · SHA:{a.checksum.slice(0, 10)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void cloudSyncClient.deleteAsset(a.id).then(loadData)}
                      className="p-1.5 rounded bg-[#272a34] hover:bg-red-900/60 text-[#9ca3af] hover:text-red-200 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'jobs' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between bg-[#15171c] border border-[#2a2e38] rounded-md p-3">
                <div>
                  <div className="font-medium text-white">Background Cloud Processing</div>
                  <div className="text-[11px] text-[#9ca3af]">Runs server-side jobs with live WebSocket progress updates.</div>
                </div>
                <button
                  type="button"
                  disabled={!doc}
                  onClick={() => void handleRunExportStatsJob()}
                  className="px-3 py-1.5 rounded bg-emerald-600/80 hover:bg-emerald-600 text-white font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  Analyze Export Load
                </button>
              </div>
              {jobLog.length === 0 ? (
                <div className="text-center py-6 text-[#9ca3af]">No recent server jobs yet.</div>
              ) : (
                jobLog.map((j) => (
                  <div key={j.id} className="bg-[#15171c] border border-[#2a2e38] rounded-md p-2.5 flex items-center justify-between font-mono text-[11px]">
                    <div>
                      <span className="text-white">{j.type}</span>{' '}
                      <span className="text-[#9ca3af]">({j.id})</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={j.status === 'completed' ? 'text-emerald-400' : j.status === 'failed' ? 'text-red-400' : 'text-amber-300'}>
                        {j.status} {j.progress}%
                      </span>
                      {j.durationMs !== undefined && <span className="text-[#9ca3af]">{j.durationMs} ms</span>}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
