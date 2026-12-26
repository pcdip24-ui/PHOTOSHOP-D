import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Cpu,
  Database,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  cloudSyncClient,
  CloudConnectionState,
  CloudServerStatusSnapshot,
} from '../engine/cloudSyncClient';
import { detectHardwareCapabilities } from '../engine/performanceEngine';
import {
  FirestoreHealthResult,
  probeFirestoreHealth,
  syncUserProfileAndSettings,
} from '../services/cloudMetadataService';
import type { AppPreferences } from '../engine/types';

interface CloudInfrastructurePanelProps {
  prefs: AppPreferences;
  firebaseUser: User | null;
  onOpenCloudStorage?: () => void;
  onOpenPerformanceMonitor?: () => void;
}

export const CloudInfrastructurePanel: React.FC<CloudInfrastructurePanelProps> = ({
  prefs,
  firebaseUser,
  onOpenCloudStorage,
  onOpenPerformanceMonitor,
}) => {
  const [status, setStatus] = useState<CloudServerStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dbHealth, setDbHealth] = useState<FirestoreHealthResult | null>(null);
  const [syncMsg, setSyncMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [wsInfo, setWsInfo] = useState<{
    state: CloudConnectionState;
    rttMs: number;
    pendingCount: number;
    lastSyncTs: number;
  }>(() => {
    const info = cloudSyncClient.getConnectionInfo();
    return {
      state: info.state,
      rttMs: info.rttMs,
      pendingCount: info.pendingCount,
      lastSyncTs: info.lastSyncTs,
    };
  });

  const hw = detectHardwareCapabilities();

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [srv, fsHealth] = await Promise.all([
      cloudSyncClient.fetchServerStatus(),
      probeFirestoreHealth(),
    ]);
    if (!srv) {
      setError('Backend status endpoint unreachable. Local editing and offline queue remain active.');
    }
    setStatus(srv);
    setDbHealth(fsHealth);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refreshAll();
    return cloudSyncClient.subscribeState(setWsInfo);
  }, [refreshAll]);

  const handleSyncProfile = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await syncUserProfileAndSettings(
        prefs,
        status?.storage.usedBytes ?? 0,
        status?.storage.quotaBytes ?? 512 * 1024 * 1024
      );
      setSyncMsg({
        kind: 'ok',
        text: `Profile and performance settings synced at ${new Date(res.syncedAt).toLocaleTimeString()}.`,
      });
    } catch (err) {
      setSyncMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Profile sync failed.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const usedPct = status?.storage.usedPercent ?? 0;
  const warnActive = Boolean(status?.infrastructure?.billingProtection.storageWarningActive);
  const hardStop = Boolean(status?.infrastructure?.billingProtection.storageHardStopActive);
  const infra = status?.infrastructure;
  const gpuAvailable = Boolean(infra?.gpu.cloudGpuAvailable);
  const lastSyncLabel = wsInfo.lastSyncTs > 0 ? new Date(wsInfo.lastSyncTs).toLocaleTimeString() : 'Never';

  return (
    <div className="space-y-3 text-[11.5px]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cloud className="w-4 h-4 text-[#38bdf8]" />
          <span className="font-semibold text-[12.5px] text-white">Cloud Infrastructure &amp; Free-Tier Status</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void refreshAll()}
            disabled={loading}
            className="px-2 py-1 rounded bg-[#252830] hover:bg-[#323642] text-[#cbd5e1] flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {onOpenCloudStorage && (
            <button
              type="button"
              onClick={onOpenCloudStorage}
              className="px-2 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white flex items-center gap-1 cursor-pointer"
            >
              <FolderOpen className="w-3 h-3" />
              <span>Projects &amp; Storage</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-2 rounded border border-amber-700/70 bg-amber-950/40 text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Core Services Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="p-2.5 rounded bg-[#14161a] border border-[#2b2e38] space-y-1">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[#9ca3af]">
              <Server className="w-3.5 h-3.5 text-[#38bdf8]" />
              <span>Backend Server</span>
            </span>
            <span className={status?.ok ? 'text-emerald-400 font-medium' : 'text-red-400 font-medium'}>
              {loading && !status ? 'Checking...' : status?.ok ? 'Online' : 'Offline'}
            </span>
          </div>
          <div className="text-[#e5e7eb] truncate">{infra?.hostingProvider || 'Detecting...'}</div>
          <div className="text-[10.5px] font-mono text-[#9ca3af] tabular-nums">
            {status
              ? `RAM ${status.queue.memoryRssMb} MB · ${status.queue.freeMemMb} MB free · ${status.queue.cpuCount} cores`
              : 'No server telemetry'}
          </div>
        </div>

        <div className="p-2.5 rounded bg-[#14161a] border border-[#2b2e38] space-y-1">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[#9ca3af]">
              <Database className="w-3.5 h-3.5 text-[#60a5fa]" />
              <span>Firestore Database</span>
            </span>
            <span
              className={
                dbHealth?.reachable
                  ? 'text-emerald-400 font-medium'
                  : dbHealth?.status === 'offline'
                    ? 'text-amber-400 font-medium'
                    : 'text-[#9ca3af] font-medium'
              }
            >
              {!dbHealth ? 'Checking...' : dbHealth.reachable ? `Connected (${dbHealth.latencyMs}ms)` : dbHealth.status}
            </span>
          </div>
          <div className="text-[10.5px] font-mono text-[#e5e7eb] truncate">
            {infra?.firebase.projectId || 'Not configured'}
          </div>
          <div className="text-[10.5px] font-mono text-[#9ca3af] truncate">
            DB: {infra?.firebase.firestoreDatabaseId || '—'}
          </div>
        </div>

        <div className="p-2.5 rounded bg-[#14161a] border border-[#2b2e38] space-y-1">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[#9ca3af]">
              {wsInfo.state === 'connected' ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>WebSocket Sync</span>
            </span>
            <span className={wsInfo.state === 'connected' ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
              {wsInfo.state === 'connected' ? `Live (${wsInfo.rttMs || 1} ms)` : wsInfo.state}
            </span>
          </div>
          <div className="text-[10.5px] text-[#e5e7eb]">Last sync: {lastSyncLabel}</div>
          <div className="text-[10.5px] font-mono text-[#9ca3af] tabular-nums">
            Pending offline ops: {wsInfo.pendingCount} · Active jobs: {status?.queue.running ?? 0} queued: {status?.queue.queued ?? 0}
          </div>
        </div>

        <div className="p-2.5 rounded bg-[#14161a] border border-[#2b2e38] space-y-1">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[#9ca3af]">
              <Cpu className="w-3.5 h-3.5 text-[#a78bfa]" />
              <span>Cloud GPU / Compute</span>
            </span>
            <span className={`whitespace-nowrap shrink-0 ${gpuAvailable ? 'text-blue-400 font-medium' : 'text-amber-300 font-medium'}`}>
              {gpuAvailable ? 'Configured' : 'Unavailable (Free)'}
            </span>
          </div>
          <div className="text-[10.5px] text-[#e5e7eb]">
            Local: {hw.webgpuSupported ? 'WebGPU + ' : ''}
            {hw.webglVersion === 2 ? 'WebGL2' : hw.webglVersion === 1 ? 'WebGL1' : 'CPU 2D'}
            {hw.isSoftwareGpu ? ' (SW fallback)' : ''}
          </div>
          <div className="text-[10.5px] font-mono text-[#9ca3af]">
            {hw.cpuCores} threads · {hw.deviceMemoryGb ? `~${hw.deviceMemoryGb} GB RAM` : 'RAM N/A'} · CPU fallback active
          </div>
        </div>
      </div>

      {/* Honest Free-Tier Targets vs Actual Capacity */}
      <div className="p-2.5 rounded bg-[#14161a] border border-[#2b2e38] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-[#e5e7eb]">Free-Tier Targets vs Actual Connected Capacity</span>
          <span className="text-[10px] font-mono text-emerald-400">
            {status ? `Load ${status.queue.loadAvg1m} · RSS ${status.queue.memoryRssMb} MB` : 'Checking...'}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 text-[10.5px] text-[#9ca3af] border-b border-[#22252c] pb-1 font-medium">
          <span>Resource</span>
          <span>Target (Free)</span>
          <span>Actual Connected</span>
        </div>
        <div className="space-y-1.5 text-[10.5px]">
          <div className="grid grid-cols-3 gap-1.5 items-start">
            <span className="text-[#e5e7eb]">Server RAM</span>
            <span className="font-mono text-[#9ca3af]">
              {infra?.freeTierTargets ? `${infra.freeTierTargets.serverRam.targetMinGb}–${infra.freeTierTargets.serverRam.targetPreferredGb}+ GB` : '16–32+ GB'}
            </span>
            <span className={`font-mono ${infra?.freeTierTargets?.serverRam.meetsTarget ? 'text-emerald-400' : 'text-amber-300'}`}>
              {status ? `${(status.queue.totalMemMb / 1024).toFixed(1)} GB OS (${status.queue.freeMemMb} MB free)` : '—'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 items-start">
            <span className="text-[#e5e7eb]">SSD Storage</span>
            <span className="font-mono text-[#9ca3af]">
              {infra?.freeTierTargets ? `~${infra.freeTierTargets.storage.targetTb} TB SSD` : '~5 TB SSD'}
            </span>
            <span className="font-mono text-amber-300">
              {status ? `${status.storage.usedMb} / ${status.storage.quotaMb} MB cap` : '—'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 items-start">
            <span className="text-[#e5e7eb]">Cloud GPU</span>
            <span className="font-mono text-[#9ca3af]">Free GPU</span>
            <span className={`font-mono ${gpuAvailable ? 'text-blue-400' : 'text-amber-300'}`}>
              {gpuAvailable ? 'External URL' : 'Unavailable (Local GPU/CPU)'}
            </span>
          </div>
        </div>
        {infra?.freeTierTargets && (
          <div className="text-[10px] text-[#9ca3af] pt-1 border-t border-[#22252c] leading-snug space-y-0.5">
            <div>• {infra.freeTierTargets.serverRam.note}</div>
            <div>• {infra.freeTierTargets.storage.note}</div>
            <div>• Unavailable without paid plans: dedicated 16–32 GB VM, 5 TB SSD, cloud GPU, managed Redis/Postgres.</div>
          </div>
        )}
      </div>

      {/* Free-Tier Storage Quota Protection */}
      <div className="p-2.5 rounded bg-[#14161a] border border-[#2b2e38] space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-medium text-[#e5e7eb]">
            <HardDrive className="w-3.5 h-3.5 text-[#38bdf8]" />
            <span>Object Storage &amp; Free-Tier Quota</span>
          </span>
          <span className="font-mono text-[10.5px] text-[#cbd5e1] tabular-nums">
            {status ? `${status.storage.usedMb} / ${status.storage.quotaMb} MB (${usedPct}%)` : '—'}
          </span>
        </div>

        <svg className="w-full h-2 rounded overflow-hidden bg-[#222630]" viewBox="0 0 100 4" preserveAspectRatio="none" aria-label="Storage quota usage">
          <rect
            x={0}
            y={0}
            width={Math.max(usedPct > 0 ? 1 : 0, Math.min(100, usedPct))}
            height={4}
            fill={hardStop ? '#ef4444' : warnActive ? '#f59e0b' : '#2563eb'}
          />
          <line x1={80} y1={0} x2={80} y2={4} stroke="#f59e0b" strokeWidth={0.6} />
        </svg>

        <div className="text-[10.5px] text-[#9ca3af] leading-snug">
          {infra?.firebase.storageNote ||
            'Quota-enforced server chunked storage is active within free-tier limits.'}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 pt-1 font-mono text-[10px] text-[#93c5fd]">
          {(infra?.storageNamespaces ?? ['profiles', 'projects', 'assets', 'thumbnails', 'backups', 'exports']).map((ns) => (
            <div key={ns} className="px-1.5 py-0.5 rounded bg-[#1b1f27] border border-[#282d38] truncate">
              /users/&#123;uid&#125;/{ns}/
            </div>
          ))}
        </div>
      </div>

      {/* Billing Protection & Honest Manual Notes */}
      <div className="p-2.5 rounded bg-[#14161a] border border-[#2b2e38] space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-medium text-[#e5e7eb]">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Free-Tier &amp; Billing Protection</span>
          </span>
          <span className="text-[10.5px] text-emerald-400 font-medium">Auto Paid Billing: OFF</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-[10.5px] text-[#cbd5e1]">
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
            <span>Paid cloud GPU blocked</span>
          </div>
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
            <span>Quota warn at 80% / stop at 100%</span>
          </div>
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
            <span>No pixel blobs in Firestore</span>
          </div>
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
            <span>Drag/move always runs locally</span>
          </div>
        </div>
        {infra?.gpu.reason && (
          <div className="text-[10.5px] text-[#9ca3af] pt-1 border-t border-[#22252c] leading-snug">
            {infra.gpu.reason}
          </div>
        )}
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleSyncProfile()}
          disabled={syncing || !firebaseUser?.emailVerified}
          className="px-3 py-1.5 rounded bg-emerald-600/85 hover:bg-emerald-600 text-white font-medium cursor-pointer disabled:opacity-45"
        >
          {syncing ? 'Syncing...' : 'Sync Profile & Settings'}
        </button>
        {onOpenPerformanceMonitor && (
          <button
            type="button"
            onClick={onOpenPerformanceMonitor}
            className="px-3 py-1.5 rounded bg-[#252830] hover:bg-[#323642] text-[#cbd5e1] cursor-pointer"
          >
            Live Performance Monitor...
          </button>
        )}
        {!firebaseUser && (
          <span className="text-[10.5px] text-[#9ca3af]">Sign in under General tab to sync Firestore profile.</span>
        )}
      </div>

      {syncMsg && (
        <div
          className={`p-2 rounded text-[11px] border ${
            syncMsg.kind === 'ok'
              ? 'bg-emerald-950/50 text-emerald-200 border-emerald-800/70'
              : 'bg-red-950/50 text-red-200 border-red-800/70'
          }`}
        >
          {syncMsg.text}
        </div>
      )}
    </div>
  );
};
