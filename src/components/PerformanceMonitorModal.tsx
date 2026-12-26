import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, Cloud, Cpu, HardDrive, Layers, ListChecks, RefreshCw, Trash2, X, Zap } from 'lucide-react';
import type { DocumentState } from '../engine/types';
import {
  estimateGpuMemoryBytes,
  formatBytesCompact,
  perfMetrics,
  PerformanceSnapshot,
  probeWebGpuCapabilitiesAsync,
} from '../engine/performanceEngine';
import { cloudSyncClient, CloudServerStatusSnapshot } from '../engine/cloudSyncClient';
import { tileTelemetry, TileTelemetry } from '../engine/tileRenderer';
import { pyramidTileCache, TileCacheStats } from '../engine/largeFormatEngine';
import { createRectSelection, featherSelection } from '../engine/selection';
import { createPixelBuffer, clearCompositorCaches } from '../engine/compositor';
import { backgroundTaskManager, BackgroundTaskRecord } from '../engine/taskManager';
import {
  clearAllScratchDisk,
  diskTilePager,
  getRealStorageQuotaStatus,
  StorageQuotaStatus,
} from '../engine/largeFileSystem';

interface PerformanceMonitorModalProps {
  doc: DocumentState | null;
  onClose: () => void;
}

interface BenchmarkResult {
  bufferAllocMs: number;
  selectionFeatherMs: number;
  styleCloneMs: number;
  ranAt: string;
}

export const PerformanceMonitorModal: React.FC<PerformanceMonitorModalProps> = ({ doc, onClose }) => {
  const [snap, setSnap] = useState<PerformanceSnapshot>(() => perfMetrics.getSnapshot(doc));
  const [tileSnap, setTileSnap] = useState<TileTelemetry>(() => tileTelemetry.getSnapshot());
  const [cacheSnap, setCacheSnap] = useState<TileCacheStats>(() => pyramidTileCache.getStats());
  const [pagerStats, setPagerStats] = useState(() => diskTilePager.getStats());
  const [storageQuota, setStorageQuota] = useState<StorageQuotaStatus | null>(null);
  const [tasks, setTasks] = useState<BackgroundTaskRecord[]>(() => backgroundTaskManager.getTasks());
  const [webgpuInfo, setWebgpuInfo] = useState<{ active: boolean; maxBufferMb: number | null; label: string } | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudServerStatusSnapshot | null>(null);
  const [connInfo, setConnInfo] = useState(() => cloudSyncClient.getConnectionInfo());
  const [freedMsg, setFreedMsg] = useState<string | null>(null);
  const [benchResult, setBenchResult] = useState<BenchmarkResult | null>(null);
  const [runningBench, setRunningBench] = useState(false);

  const refresh = useCallback(() => {
    setSnap(perfMetrics.getSnapshot(doc));
    setTileSnap(tileTelemetry.getSnapshot());
    setCacheSnap(pyramidTileCache.getStats());
    setPagerStats(diskTilePager.getStats());
    setConnInfo(cloudSyncClient.getConnectionInfo());
    void cloudSyncClient.fetchServerStatus().then(setCloudStatus);
    void getRealStorageQuotaStatus().then(setStorageQuota);
    void probeWebGpuCapabilitiesAsync().then(setWebgpuInfo);
  }, [doc]);

  useEffect(() => {
    const unsubTasks = backgroundTaskManager.subscribe(setTasks);
    refresh();
    const timer = window.setInterval(() => {
      setSnap(perfMetrics.getSnapshot(doc));
      setTileSnap(tileTelemetry.getSnapshot());
      setCacheSnap(pyramidTileCache.getStats());
      setPagerStats(diskTilePager.getStats());
      setConnInfo(cloudSyncClient.getConnectionInfo());
    }, 1000);
    const serverTimer = window.setInterval(() => {
      void cloudSyncClient.fetchServerStatus().then(setCloudStatus);
      void getRealStorageQuotaStatus().then(setStorageQuota);
    }, 4000);
    return () => {
      unsubTasks();
      window.clearInterval(timer);
      window.clearInterval(serverTimer);
    };
  }, [doc, refresh]);

  const handleReleaseMemory = async () => {
    const { freedBytes } = perfMetrics.releaseUnusedMemory();
    const tileFreed = pyramidTileCache.clear();
    const pagerFreed = diskTilePager.clear();
    const compFreed = clearCompositorCaches();
    const { freedBytes: scratchFreed } = await clearAllScratchDisk();
    const total = freedBytes + tileFreed + pagerFreed + compFreed + scratchFreed;
    setFreedMsg(`Released ${formatBytesCompact(total)} from layer caches, tile pager, scratch disk & idle workers.`);
    refresh();
  };

  const handleRunBenchmark = () => {
    setRunningBench(true);
    setTimeout(() => {
      try {
        const t0 = performance.now();
        const buf = createPixelBuffer(1000, 1000, '#3b82f6');
        const t1 = performance.now();

        const sel = createRectSelection(1000, 1000, 100, 100, 500, 500, 'replace', null);
        featherSelection(sel, 8);
        const t2 = performance.now();

        let checksum = 0;
        for (let i = 0; i < buf.data.length; i += 64) {
          checksum += buf.data[i];
        }
        const t3 = performance.now();
        void checksum;

        setBenchResult({
          bufferAllocMs: Number((t1 - t0).toFixed(1)),
          selectionFeatherMs: Number((t2 - t1).toFixed(1)),
          styleCloneMs: Number((t3 - t2).toFixed(1)),
          ranAt: new Date().toLocaleTimeString(),
        });
      } finally {
        setRunningBench(false);
        refresh();
      }
    }, 20);
  };

  const hw = snap.hardware;
  const gpuMemoryBytes = estimateGpuMemoryBytes(snap);
  const runningTasks = tasks.filter((t) => t.status === 'running');
  const pressureFill =
    snap.memoryPressurePct >= 80
      ? '#ef4444'
      : snap.memoryPressurePct >= 55
        ? '#f59e0b'
        : '#10b981';

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label="Performance Monitor"
        className="bg-[#1b1d23] border border-[#323640] rounded-lg shadow-2xl w-full max-w-3xl overflow-hidden text-[#e5e7eb] text-[12px]"
      >
        {/* Header */}
        <div className="px-4 py-2.5 bg-[#22252c] border-b border-[#2f333d] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#3b82f6]" />
            <h2 className="text-[14px] font-semibold text-white">Local &amp; Cloud Performance Monitor</h2>
            <span className="px-2 py-0.5 rounded bg-[#2563eb]/20 border border-[#3b82f6]/40 text-[#93c5fd] text-[10px] font-mono">
              {snap.profileLabel}{snap.isAutoProfile ? ' (Auto)' : ''}
            </span>
          </div>
          <button
            type="button"
            aria-label="Close Performance Monitor"
            onClick={onClose}
            className="text-[#9ca3af] hover:text-white p-1 rounded hover:bg-[#2d313c]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 max-h-[82vh] overflow-y-auto">
          {/* Low Storage Warning */}
          {storageQuota?.lowStorageWarning && storageQuota.warningText && (
            <div className="px-3 py-2 rounded bg-red-950/60 border border-red-700/70 text-red-200 text-[11px] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{storageQuota.warningText}</span>
            </div>
          )}

          {/* Local RAM Pressure */}
          <div className="bg-[#15171c] border border-[#2a2e38] rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
                <span>RAM, GPU VRAM &amp; Disk Storage Telemetry</span>
              </div>
              <span className="font-mono text-[11px] text-[#cbd5e1]">
                {snap.jsHeapUsedMb !== null
                  ? `JS Heap: ${snap.jsHeapUsedMb} MB / ${snap.budget.maxMemoryMb} MB`
                  : `Tracked: ${formatBytesCompact(snap.projectRamBytes + snap.cachedLayerBytes)} / ${snap.budget.maxMemoryMb} MB`}
              </span>
            </div>
            <div className="h-2 w-full rounded bg-[#252830] overflow-hidden">
              <svg className="w-full h-full block" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
                <rect x="0" y="0" width={Math.max(2, Math.min(100, snap.memoryPressurePct))} height="8" fill={pressureFill} />
              </svg>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-[11px]">
              <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                <div className="text-[10px] text-[#9ca3af]">Project Size</div>
                <div className="text-white">{formatBytesCompact(snap.projectRamBytes)}</div>
                <div className="text-[9.5px] text-[#6b7280]">{snap.historyCount} hist steps</div>
              </div>
              <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                <div className="text-[10px] text-[#9ca3af]">Est. GPU Memory</div>
                <div className="text-white">{formatBytesCompact(gpuMemoryBytes)}</div>
                <div className="text-[9.5px] text-[#6b7280]">{snap.cachedLayerCount} cached layers</div>
              </div>
              <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                <div className="text-[10px] text-[#9ca3af]">SSD / {storageQuota ? storageQuota.backend.toUpperCase() : 'Disk'}</div>
                <div className="text-white">
                  {storageQuota
                    ? `${formatBytesCompact(storageQuota.usedBytes)} / ${storageQuota.quotaBytes > 0 ? formatBytesCompact(storageQuota.quotaBytes) : 'Dyn'}`
                    : '...'}
                </div>
                <div className="text-[9.5px] text-[#6b7280]">{storageQuota ? `${storageQuota.usagePct}% used` : 'Checking'}</div>
              </div>
              <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                <div className="text-[10px] text-[#9ca3af]">Scratch / Paged Tiles</div>
                <div className="text-white">{storageQuota ? formatBytesCompact(storageQuota.scratchBytes) : '0 B'}</div>
                <div className="text-[9.5px] text-[#6b7280]">{pagerStats.ramTileCount} RAM · {pagerStats.diskTileCount} Disk</div>
              </div>
            </div>
          </div>

          {/* Background Processing Task Manager */}
          <div className="bg-[#15171c] border border-[#2a2e38] rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <ListChecks className="w-3.5 h-3.5 text-sky-400" />
                <span>Background Processing Task Manager</span>
                <span className="px-1.5 py-0.5 rounded bg-[#222631] text-[10px] font-mono text-[#93c5fd]">
                  {runningTasks.length} running · {tasks.length} total
                </span>
              </div>
              {tasks.some((t) => t.status !== 'running') && (
                <button
                  type="button"
                  onClick={() => backgroundTaskManager.clearFinished()}
                  className="text-[10.5px] px-2 py-0.5 rounded bg-[#252834] hover:bg-[#313646] text-[#cbd5e1] cursor-pointer"
                >
                  Clear Finished
                </button>
              )}
            </div>
            {tasks.length === 0 ? (
              <div className="text-[11px] text-[#9ca3af] py-1">
                No active background tasks. Heavy imports, exports, giant brush/eraser strokes, filters, saves &amp; recovery appear here live.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {tasks.slice(0, 10).map((t) => (
                  <div key={t.id} className="bg-[#1c1f26] border border-[#262a33] rounded px-2.5 py-1.5 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="uppercase font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-[#262b36] text-[#93c5fd] shrink-0">
                          {t.kind}
                        </span>
                        <span className="text-white truncate">{t.label}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[10.5px]">
                        <span
                          className={
                            t.status === 'running'
                              ? 'text-sky-300'
                              : t.status === 'completed'
                                ? 'text-emerald-400'
                                : t.status === 'cancelled'
                                  ? 'text-amber-300'
                                  : 'text-red-400'
                          }
                        >
                          {t.status === 'running' ? `${t.progress}%` : t.status}
                        </span>
                        {t.status === 'running' && t.cancellable && (
                          <button
                            type="button"
                            onClick={() => backgroundTaskManager.cancelTask(t.id)}
                            className="px-1.5 py-0.5 rounded bg-red-900/60 hover:bg-red-800 text-red-100 text-[10px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                    {(t.detail || t.totalBytes > 0) && (
                      <div className="flex items-center justify-between text-[10px] text-[#9ca3af] font-mono">
                        <span className="truncate">{t.detail ?? ''}</span>
                        {t.totalBytes > 0 && (
                          <span className="shrink-0 ml-2">
                            {formatBytesCompact(t.bytesProcessed)} / {formatBytesCompact(t.totalBytes)}
                          </span>
                        )}
                      </div>
                    )}
                    {t.status === 'running' && (
                      <div className="h-1 w-full rounded bg-[#262a33] overflow-hidden">
                        <div className="h-full bg-[#3b82f6]" style={{ width: `${Math.max(4, t.progress)}%` }} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Local Hardware & Tile/Dirty-Region Engine */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-[#15171c] border border-[#2a2e38] rounded-md p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-white mb-1">
                <Cpu className="w-3.5 h-3.5 text-blue-400" />
                <span>Local CPU, GPU &amp; Network</span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">CPU Threads</span>
                <span className="font-mono text-white">{hw.cpuCores} threads</span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">System RAM</span>
                <span className="font-mono text-white">{hw.deviceMemoryGb ? `~${hw.deviceMemoryGb} GB` : 'Browser hidden'}</span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">GPU Engine</span>
                <span className="font-mono text-white">
                  {webgpuInfo?.active ? 'WebGPU + ' : ''}
                  {hw.webglVersion === 2 ? 'WebGL2' : hw.webglVersion === 1 ? 'WebGL1' : 'CPU Fallback'}
                  {hw.isSoftwareGpu ? ' (SW)' : ''}
                </span>
              </div>
              <div className="flex justify-between text-[11px] gap-2">
                <span className="text-[#9ca3af] shrink-0">Adapter</span>
                <span className="font-mono text-[#cbd5e1] truncate" title={webgpuInfo?.active ? webgpuInfo.label : hw.gpuRenderer}>
                  {webgpuInfo?.active ? webgpuInfo.label : hw.gpuRenderer}
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">Network / WS RTT</span>
                <span className="font-mono text-white">
                  {connInfo.state} ({connInfo.network.tier}{connInfo.rttMs ? ` · ${connInfo.rttMs} ms` : ''})
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">Workers / Autosave</span>
                <span className="font-mono text-white">
                  {snap.activeWorkerTasks} workers · {snap.lastAutosaveMs > 0 ? `${snap.lastAutosaveMs} ms` : 'Pending'}
                </span>
              </div>
            </div>

            <div className="bg-[#15171c] border border-[#2a2e38] rounded-md p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-white mb-1">
                <Layers className="w-3.5 h-3.5 text-amber-400" />
                <span>Tile Engine &amp; Render Timing</span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">Last / Avg Frame</span>
                <span className="font-mono text-white">{snap.lastRenderMs} ms / {snap.avgRenderMs} ms ({snap.fps} FPS)</span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">Hardware Display Sync</span>
                <span className="font-mono text-cyan-300">
                  {snap.measuredRefreshHz} Hz ({snap.frameBudgetMs} ms budget)
                </span>
              </div>
              {snap.inputEventHz > 0 && (
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#9ca3af]">Input Sampling Rate</span>
                  <span className="font-mono text-emerald-300">
                    {snap.inputEventHz} Hz (Coalesced Drain Active)
                  </span>
                </div>
              )}
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">Composite Preview</span>
                <span className="font-mono text-white">
                  {snap.compositeWidth > 0 ? `${snap.compositeWidth}×${snap.compositeHeight} (${Math.round(snap.previewScale * 100)}%)` : 'Idle'}
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">Tile Grid ({tileSnap.tileSize}px)</span>
                <span className="font-mono text-white">
                  {tileSnap.dirtyTileCount} / {tileSnap.totalTiles} dirty ({tileSnap.cols}×{tileSnap.rows})
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">Last Partial Drag Blit</span>
                <span className="font-mono text-emerald-300">
                  {tileSnap.lastPartialBlitMs} ms (saved {tileSnap.savedPixelsPct}% px)
                </span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">Partial / Full Blits</span>
                <span className="font-mono text-white">{tileSnap.partialBlitCount} / {tileSnap.fullBlitCount}</span>
              </div>
              <div className="flex justify-between text-[11px]">
                <span className="text-[#9ca3af]">Pyramid / OOM Guards</span>
                <span className="font-mono text-sky-300">
                  L{cacheSnap.activeLevel} · {cacheSnap.hitRatePct}% hit · {snap.oomGuardCount} guards
                </span>
              </div>
            </div>
          </div>

          {/* REAL Cloud Server Metrics */}
          <div className="bg-[#15171c] border border-[#2a2e38] rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Cloud className="w-3.5 h-3.5 text-cyan-400" />
                <span>Cloud Server Telemetry (Live OS &amp; Queue Metrics)</span>
              </div>
              <span className="text-[10px] font-mono text-[#9ca3af]">
                {cloudStatus ? `Node ${cloudStatus.queue.nodeVersion} · up ${cloudStatus.queue.uptimeSec}s` : 'Unreachable (Offline Mode)'}
              </span>
            </div>
            {cloudStatus ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                  <div className="text-[10px] text-[#9ca3af]">Server RAM (RSS)</div>
                  <div className="text-white">{cloudStatus.queue.memoryRssMb} MB</div>
                  <div className="text-[10px] text-[#6b7280]">{cloudStatus.queue.freeMemMb} MB free</div>
                </div>
                <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                  <div className="text-[10px] text-[#9ca3af]">CPU Cores / Load</div>
                  <div className="text-white">{cloudStatus.queue.cpuCount} cores</div>
                  <div className="text-[10px] text-[#6b7280]">load {cloudStatus.queue.loadAvg1m}</div>
                </div>
                <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                  <div className="text-[10px] text-[#9ca3af]">WS Clients / Jobs</div>
                  <div className="text-white">{cloudStatus.ws.activeConnections} online</div>
                  <div className="text-[10px] text-[#6b7280]">{cloudStatus.queue.queued + cloudStatus.queue.running} active / {cloudStatus.queue.completed} done</div>
                </div>
                <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                  <div className="text-[10px] text-[#9ca3af]">Cloud Storage</div>
                  <div className="text-white">{cloudStatus.storage.usedMb} / {cloudStatus.storage.quotaMb} MB</div>
                  <div className="text-[10px] text-[#6b7280]">{cloudStatus.storage.projectCount} proj · {cloudStatus.storage.assetCount} assets</div>
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-amber-200">
                Cloud backend is currently unreachable. Editing continues locally with offline pending-operation recovery.
              </div>
            )}
          </div>

          {freedMsg && (
            <div className="px-3 py-2 rounded bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 text-[11px]">
              {freedMsg}
            </div>
          )}

          {benchResult && (
            <div className="bg-[#15171c] border border-[#2a2e38] rounded-md p-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-semibold text-white flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-yellow-400" />
                  Live Hardware Benchmark ({benchResult.ranAt})
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                  <div className="text-[10px] text-[#9ca3af]">1MP Canvas Alloc</div>
                  <div className="text-white">{benchResult.bufferAllocMs} ms</div>
                </div>
                <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                  <div className="text-[10px] text-[#9ca3af]">500px Feather (r=8)</div>
                  <div className="text-white">{benchResult.selectionFeatherMs} ms</div>
                </div>
                <div className="bg-[#1c1f26] rounded p-2 border border-[#262a33]">
                  <div className="text-[10px] text-[#9ca3af]">4MB Buffer Scan</div>
                  <div className="text-white">{benchResult.styleCloneMs} ms</div>
                </div>
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleReleaseMemory()}
                className="px-3 py-1.5 rounded bg-emerald-600/80 hover:bg-emerald-600 text-white font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Release Memory &amp; Clear Scratch
              </button>
              <button
                type="button"
                disabled={runningBench}
                onClick={handleRunBenchmark}
                className="px-3 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                {runningBench ? 'Running...' : 'Run Live Benchmark'}
              </button>
            </div>
            <button
              type="button"
              onClick={refresh}
              className="px-2.5 py-1.5 rounded bg-[#272a34] hover:bg-[#323642] text-[#cbd5e1] flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
