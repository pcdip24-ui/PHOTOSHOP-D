import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  AlertTriangle,
  ClipboardCopy,
  ClipboardPaste,
  Cloud,
  CloudOff,
  Download,
  Key,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  ADMIN_EMAIL,
  computeDurationMinutes,
  createLicenseRecord,
  DurationUnit,
  extendLicenseRecord,
  formatDurationLabel,
  formatRemainingTime,
  getLocalLicenseState,
  LicenseKeyRecord,
  mergeLicenseRecords,
  parseAndMergeBackupJson,
  saveLocalLicenseState,
  serializeBackupJson,
  verifyAdminPassword,
} from '../utils/licenseManager';
import { auth, signInAdminWithGoogle, signOutFirebaseAuth } from '../utils/firebase';
import {
  createCloudLicense,
  deleteCloudLicense,
  fetchAllCloudLicenses,
  isCloudAdminAuthorized,
  syncLocalLicensesToCloud,
  updateCloudLicenseStatusOrExpiry,
} from '../utils/licenseCloudSync';

interface AdminPasswordGateModalProps {
  onSuccess: () => void;
  onCancel: () => void;
}

export const AdminPasswordGateModal: React.FC<AdminPasswordGateModalProps> = ({
  onSuccess,
  onCancel,
}) => {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyAdminPassword(password)) {
      onSuccess();
    } else {
      setError('Incorrect Admin password.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-gate-title"
      className="fixed inset-0 z-[2200] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-none"
    >
      <div className="w-full max-w-sm bg-[#1e2026] border border-[#323640] rounded-xl shadow-2xl p-5 text-[#e2e8f0]">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <Shield className="w-5 h-5 text-emerald-400" />
            <h2 id="admin-gate-title" className="text-sm font-bold text-white">
              Admin Verification Required
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close Admin Verification"
            className="p-1 rounded hover:bg-[#2b2e38] text-[#94a3b8] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="admin-gate-pass" className="block text-xs text-[#cbd5e1] mb-1">
              Enter Admin Password
            </label>
            <input
              id="admin-gate-pass"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password..."
              autoFocus
              className="w-full bg-[#131519] border border-[#2b2e38] focus:border-emerald-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
            />
          </div>
          {error && (
            <div role="alert" className="text-xs text-red-400 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-1.5 rounded-lg bg-[#2b2e38] hover:bg-[#373a46] text-xs font-medium text-[#cbd5e1] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
            >
              Open Admin Studio
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface AdminPanelModalProps {
  onClose: () => void;
  onLogoutAdmin: () => void;
}

const DURATION_PRESETS = [
  { label: '1 Minute (Test)', value: '1' },
  { label: '15 Minutes', value: '15' },
  { label: '1 Hour', value: '60' },
  { label: '24 Hours (1 Day)', value: '1440' },
  { label: '7 Days', value: '10080' },
  { label: '10 Days', value: '14400' },
  { label: '30 Days (1 Month)', value: '43200' },
  { label: 'Custom Duration...', value: 'custom' },
];

export const AdminPanelModal: React.FC<AdminPanelModalProps> = ({
  onClose,
  onLogoutAdmin,
}) => {
  const [keys, setKeys] = useState<LicenseKeyRecord[]>(() => getLocalLicenseState().keys);
  const [customerName, setCustomerName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [durationPreset, setDurationPreset] = useState<string>('43200');
  const [customAmount, setCustomAmount] = useState<string>('2');
  const [customUnit, setCustomUnit] = useState<DurationUnit>('hours');
  const [customKeyInput, setCustomKeyInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pastedBackupText, setPastedBackupText] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('');
  const [adminPassNotice, setAdminPassNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const syncWithCloud = useCallback(async () => {
    const local = getLocalLicenseState().keys;
    if (!isCloudAdminAuthorized()) {
      setKeys(local);
      return;
    }

    setSyncing(true);
    try {
      const remote = await fetchAllCloudLicenses();
      if (remote) {
        const remoteSet = new Set(remote.map((r) => r.key));
        // Only push truly unsynced local-only records; drop cloudSynced records deleted from Firestore
        const unsyncedLocal = local.filter((l) => !l.cloudSynced && !remoteSet.has(l.key));
        const merged = mergeLicenseRecords(unsyncedLocal, remote);
        if (unsyncedLocal.length > 0) {
          await syncLocalLicensesToCloud(unsyncedLocal);
          const unsyncedKeys = new Set(unsyncedLocal.map((u) => u.key));
          for (const item of merged) {
            if (unsyncedKeys.has(item.key)) {
              item.cloudSynced = true;
            }
          }
        }
        const curState = getLocalLicenseState();
        const curKeyValid = curState.currentKey
          ? merged.some((m) => m.key === curState.currentKey)
          : false;
        setKeys(merged);
        saveLocalLicenseState({
          keys: merged,
          currentKey: curState.currentKey && curKeyValid ? curState.currentKey : null,
        });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Cloud sync error occurred.',
      });
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (user && user.emailVerified && user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
        void syncWithCloud();
      }
    });
    return unsub;
  }, [syncWithCloud]);

  useEffect(() => {
    void syncWithCloud();
  }, [syncWithCloud]);

  const resolvedDurationMinutes = useMemo(() => {
    if (durationPreset !== 'custom') {
      return Number(durationPreset) || 43200;
    }
    return computeDurationMinutes(Number(customAmount), customUnit);
  }, [durationPreset, customAmount, customUnit]);

  const handleConnectGoogleCloud = async () => {
    setNotice(null);
    try {
      const cred = await signInAdminWithGoogle();
      const userEmail = cred.user.email?.toLowerCase() || '';
      if (userEmail !== ADMIN_EMAIL.toLowerCase()) {
        setNotice({
          kind: 'error',
          text: `Signed in as ${cred.user.email}. Cloud admin rules authorize ${ADMIN_EMAIL}.`,
        });
      } else {
        setNotice({ kind: 'info', text: `Cloud sync connected for ${cred.user.email}.` });
        await syncWithCloud();
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not complete Google sign-in.',
      });
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    const record = createLicenseRecord({
      key: customKeyInput,
      customerName,
      email,
      phone,
      address,
      durationMinutes: resolvedDurationMinutes,
    });

    const next = mergeLicenseRecords(keys, [record]);
    setKeys(next);
    saveLocalLicenseState({ keys: next });
    setCustomKeyInput('');
    setCustomerName('');
    setEmail('');
    setPhone('');
    setAddress('');

    if (isCloudAdminAuthorized()) {
      setSyncing(true);
      try {
        await createCloudLicense(record);
        const syncedList = next.map((k) =>
          k.key === record.key ? { ...k, cloudSynced: true } : k,
        );
        setKeys(syncedList);
        saveLocalLicenseState({ keys: syncedList });
        setNotice({
          kind: 'info',
          text: `Generated & cloud-synced key: ${record.key} (${formatDurationLabel(record.durationMinutes)})`,
        });
      } catch (err) {
        setNotice({
          kind: 'error',
          text: `Saved locally, but cloud sync failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
        });
      } finally {
        setSyncing(false);
      }
    } else {
      setNotice({
        kind: 'info',
        text: `Generated key: ${record.key} (${formatDurationLabel(record.durationMinutes)}). Connect Google Cloud Sync to push across laptops.`,
      });
    }
  };

  const handleUpdateAdminPassword = (e: React.FormEvent) => {
    e.preventDefault();
    setAdminPassNotice(null);
    if (!newAdminPassword || newAdminPassword.length < 2) {
      setAdminPassNotice({ kind: 'error', text: 'Admin password cannot be empty.' });
      return;
    }
    if (newAdminPassword !== confirmAdminPassword) {
      setAdminPassNotice({ kind: 'error', text: 'New admin passwords do not match.' });
      return;
    }
    saveLocalLicenseState({ adminPassword: newAdminPassword.trim() });
    setNewAdminPassword('');
    setConfirmAdminPassword('');
    setAdminPassNotice({
      kind: 'info',
      text: 'Admin password successfully updated! Next time you open Admin, use your new password.',
    });
  };

  const handleToggleActive = async (record: LicenseKeyRecord) => {
    const updated: LicenseKeyRecord = { ...record, active: !record.active };
    const next = keys.map((k) => (k.key === record.key ? updated : k));
    setKeys(next);
    const curState = getLocalLicenseState();
    saveLocalLicenseState({
      keys: next,
      currentKey: !updated.active && curState.currentKey === record.key ? null : curState.currentKey,
    });
    setNotice({
      kind: 'info',
      text: updated.active
        ? `Activated key ${record.key}.`
        : `Stopped & locked key ${record.key}. Device access blocked.`,
    });

    if (isCloudAdminAuthorized()) {
      try {
        await updateCloudLicenseStatusOrExpiry(updated);
      } catch (err) {
        setNotice({
          kind: 'error',
          text: `Updated locally, cloud sync failed: ${err instanceof Error ? err.message : 'Error'}`,
        });
      }
    }
  };

  const handleExtendKey = async (record: LicenseKeyRecord, extraMinutes: number) => {
    const updated = extendLicenseRecord(record, extraMinutes);
    const next = keys.map((k) => (k.key === record.key ? updated : k));
    setKeys(next);
    saveLocalLicenseState({ keys: next });
    setNotice({
      kind: 'info',
      text: `Extended ${record.key} by ${formatDurationLabel(extraMinutes)} and activated.`,
    });

    if (isCloudAdminAuthorized()) {
      try {
        await updateCloudLicenseStatusOrExpiry(updated);
      } catch (err) {
        setNotice({
          kind: 'error',
          text: `Extended locally, cloud sync failed: ${err instanceof Error ? err.message : 'Error'}`,
        });
      }
    }
  };

  const handleDeleteKey = async (record: LicenseKeyRecord) => {
    const next = keys.filter((k) => k.key !== record.key);
    setKeys(next);
    const curState = getLocalLicenseState();
    saveLocalLicenseState({
      keys: next,
      currentKey: curState.currentKey === record.key ? null : curState.currentKey,
    });
    setNotice({ kind: 'info', text: `Deleted profile & key ${record.key}.` });

    if (isCloudAdminAuthorized()) {
      try {
        await deleteCloudLicense(record.key);
      } catch (err) {
        setNotice({
          kind: 'error',
          text: `Deleted locally, cloud delete failed: ${err instanceof Error ? err.message : 'Error'}`,
        });
      }
    }
  };

  const handleCopyKey = async (keyText: string) => {
    try {
      await navigator.clipboard.writeText(keyText);
      setNotice({ kind: 'info', text: `Copied license key: ${keyText}` });
    } catch {
      setNotice({ kind: 'info', text: `License key: ${keyText}` });
    }
  };

  const handleExportBackup = () => {
    const json = serializeBackupJson(keys);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `photoshop-d-license-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice({
      kind: 'info',
      text: 'Backup file downloaded. Import or paste it into any other Windows Photoshop.D app.',
    });
  };

  const handleCopyBackupJson = async () => {
    const json = serializeBackupJson(keys);
    try {
      await navigator.clipboard.writeText(json);
      setNotice({
        kind: 'info',
        text: 'Copied full JSON backup to clipboard! Paste it inside another Photoshop.D Admin panel.',
      });
    } catch {
      setPastedBackupText(json);
      setShowPasteBox(true);
      setNotice({ kind: 'info', text: 'Backup JSON opened below for manual copy.' });
    }
  };

  const applyBackupString = async (rawJson: string) => {
    try {
      const { merged, importedCount } = parseAndMergeBackupJson(rawJson, keys);
      setKeys(merged);
      saveLocalLicenseState({ keys: merged });
      setPastedBackupText('');
      setShowPasteBox(false);
      if (isCloudAdminAuthorized()) {
        await syncLocalLicensesToCloud(merged);
        const synced = merged.map((m) => ({ ...m, cloudSynced: true }));
        setKeys(synced);
        saveLocalLicenseState({ keys: synced });
      }
      setNotice({
        kind: 'info',
        text: `Imported and merged ${importedCount} license record(s) successfully.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Invalid backup JSON format.',
      });
    }
  };

  const handleImportBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      void applyBackupString(String(evt.target?.result || ''));
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filteredKeys = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return keys;
    return keys.filter(
      (k) =>
        k.customerName.toLowerCase().includes(q) ||
        k.email.toLowerCase().includes(q) ||
        k.phone.toLowerCase().includes(q) ||
        k.address.toLowerCase().includes(q) ||
        k.key.toLowerCase().includes(q),
    );
  }, [keys, searchQuery]);

  const cloudConnected = Boolean(
    firebaseUser &&
      firebaseUser.emailVerified &&
      firebaseUser.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase(),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-studio-title"
      className="fixed inset-0 z-[2100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 select-none"
    >
      <div className="w-full max-w-5xl bg-[#1e2026] border border-[#323640] rounded-xl shadow-2xl flex flex-col max-h-[92vh] text-[#e2e8f0]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#2b2e38] flex flex-wrap lg:flex-nowrap items-center justify-between gap-3 shrink-0 bg-[#16181c] rounded-t-xl">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="admin-studio-title" className="text-sm font-bold text-white truncate">
                Photoshop.D Admin & License Studio
              </h2>
              <p className="text-[11px] text-[#94a3b8] truncate">
                Generate verification keys, manage customer profiles & cloud backups
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleExportBackup}
              className="px-2.5 py-1.5 rounded-lg bg-[#272a33] hover:bg-[#323642] text-[11px] font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#38bdf8]" />
              <span>Export</span>
            </button>
            <label className="px-2.5 py-1.5 rounded-lg bg-[#272a33] hover:bg-[#323642] text-[11px] font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-emerald-400" />
              <span>Import</span>
              <input type="file" accept=".json" onChange={handleImportBackupFile} className="hidden" />
            </label>
            <button
              type="button"
              onClick={handleCopyBackupJson}
              className="px-2.5 py-1.5 rounded-lg bg-[#272a33] hover:bg-[#323642] text-[11px] font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ClipboardCopy className="w-3.5 h-3.5 text-sky-400" />
              <span>Copy JSON</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPasteBox((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg bg-[#272a33] hover:bg-[#323642] text-[11px] font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ClipboardPaste className="w-3.5 h-3.5 text-amber-400" />
              <span>Paste JSON</span>
            </button>
            <button
              type="button"
              onClick={() => {
                saveLocalLicenseState({ adminLoggedIn: false, currentKey: null });
                onLogoutAdmin();
              }}
              className="px-2.5 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/65 text-[11px] font-medium text-red-300 flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Lock Admin</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Panel"
              className="p-1.5 rounded-lg hover:bg-[#2b2e38] text-[#94a3b8] hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Cloud Sync Banner */}
          <div
            className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
              cloudConnected
                ? 'bg-emerald-950/35 border-emerald-800/60 text-emerald-200'
                : 'bg-[#16181c] border-[#2b2e38] text-[#cbd5e1]'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {cloudConnected ? (
                <Cloud className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <CloudOff className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <div>
                <div className="font-semibold text-white">
                  {cloudConnected
                    ? `Firebase Cloud Sync Active (${firebaseUser?.email})`
                    : 'Multi-Laptop Cloud Sync Not Connected'}
                </div>
                <div className="text-[11px] text-[#94a3b8]">
                  {cloudConnected
                    ? 'Keys & customer profiles automatically sync across your laptops and verify globally.'
                    : `Sign in with Google (${ADMIN_EMAIL}) to automatically sync keys across laptops, or use Copy/Export Backup.`}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {cloudConnected ? (
                <>
                  <button
                    type="button"
                    onClick={() => void syncWithCloud()}
                    disabled={syncing}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700/60 hover:bg-emerald-600/70 text-white font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void signOutFirebaseAuth()}
                    className="px-3 py-1.5 rounded-lg bg-[#272a33] hover:bg-[#323642] text-[#cbd5e1] cursor-pointer"
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConnectGoogleCloud()}
                  className="px-3 py-1.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium cursor-pointer"
                >
                  Connect Cloud Sync
                </button>
              )}
            </div>
          </div>

          {notice && (
            <div
              role="status"
              className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
                notice.kind === 'error'
                  ? 'bg-red-950/40 border-red-800/60 text-red-200'
                  : 'bg-blue-950/40 border-blue-800/50 text-blue-200'
              }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notice"
                className="font-bold ml-3 hover:text-white cursor-pointer"
              >
                ×
              </button>
            </div>
          )}

          {/* Paste Backup Drawer */}
          {showPasteBox && (
            <div className="bg-[#16181c] border border-amber-700/50 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-white">
                  Paste Backup JSON (from another Windows / Photoshop.D instance)
                </h3>
                <button
                  type="button"
                  onClick={() => setShowPasteBox(false)}
                  className="text-xs text-[#94a3b8] hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              <textarea
                value={pastedBackupText}
                onChange={(e) => setPastedBackupText(e.target.value)}
                rows={4}
                placeholder='Paste {"keys": [...]} backup JSON here...'
                className="w-full bg-[#131519] border border-[#2b2e38] rounded-lg p-2.5 text-xs font-mono text-white outline-none focus:border-amber-500"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void applyBackupString(pastedBackupText)}
                  className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Restore Pasted Backup
                </button>
              </div>
            </div>
          )}

          {/* Create New Key Form */}
          <div className="bg-[#16181c] border border-[#2b2e38] rounded-xl p-4 space-y-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Key className="w-4 h-4 text-[#38bdf8]" />
              <span>Generate New License & Customer Profile</span>
            </h3>

            <form onSubmit={handleCreateKey} className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label htmlFor="admin-cust-name" className="block text-[11px] font-medium text-[#94a3b8] mb-1">
                  Customer Name
                </label>
                <input
                  id="admin-cust-name"
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. Rahim Ahmed"
                  className="w-full bg-[#1e2026] border border-[#2b2e38] rounded-lg px-3 py-1.5 text-xs text-white outline-none focus:border-[#3b82f6]"
                />
              </div>

              <div>
                <label htmlFor="admin-cust-email" className="block text-[11px] font-medium text-[#94a3b8] mb-1">
                  Email Address
                </label>
                <input
                  id="admin-cust-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="customer@gmail.com"
                  className="w-full bg-[#1e2026] border border-[#2b2e38] rounded-lg px-3 py-1.5 text-xs text-white outline-none focus:border-[#3b82f6]"
                />
              </div>

              <div>
                <label htmlFor="admin-cust-phone" className="block text-[11px] font-medium text-[#94a3b8] mb-1">
                  Phone Number
                </label>
                <input
                  id="admin-cust-phone"
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+88017..."
                  className="w-full bg-[#1e2026] border border-[#2b2e38] rounded-lg px-3 py-1.5 text-xs text-white outline-none focus:border-[#3b82f6]"
                />
              </div>

              <div>
                <label htmlFor="admin-cust-address" className="block text-[11px] font-medium text-[#94a3b8] mb-1">
                  Address / Location
                </label>
                <input
                  id="admin-cust-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Dhaka, Bangladesh"
                  className="w-full bg-[#1e2026] border border-[#2b2e38] rounded-lg px-3 py-1.5 text-xs text-white outline-none focus:border-[#3b82f6]"
                />
              </div>

              <div>
                <label htmlFor="admin-duration-preset" className="block text-[11px] font-medium text-[#94a3b8] mb-1">
                  Validity Duration
                </label>
                <select
                  id="admin-duration-preset"
                  value={durationPreset}
                  onChange={(e) => setDurationPreset(e.target.value)}
                  className="w-full bg-[#1e2026] border border-[#2b2e38] rounded-lg px-3 py-1.5 text-xs text-white outline-none focus:border-[#3b82f6]"
                >
                  {DURATION_PRESETS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-[#1e2026]">
                      {opt.label}
                    </option>
                  ))}
                </select>
                {durationPreset === 'custom' && (
                  <div className="flex gap-2 mt-2">
                    <input
                      aria-label="Custom duration value"
                      type="number"
                      min={1}
                      max={3650}
                      value={customAmount}
                      onChange={(e) => setCustomAmount(e.target.value)}
                      className="w-20 bg-[#1e2026] border border-[#2b2e38] rounded-lg px-2 py-1 text-xs text-white outline-none focus:border-[#3b82f6]"
                    />
                    <select
                      aria-label="Custom duration unit"
                      value={customUnit}
                      onChange={(e) => setCustomUnit(e.target.value as DurationUnit)}
                      className="flex-1 bg-[#1e2026] border border-[#2b2e38] rounded-lg px-2 py-1 text-xs text-white outline-none focus:border-[#3b82f6]"
                    >
                      <option value="minutes">Minutes</option>
                      <option value="hours">Hours</option>
                      <option value="days">Days</option>
                    </select>
                  </div>
                )}
                <div className="mt-1 text-[10px] text-[#38bdf8]">
                  Runs for {formatDurationLabel(resolvedDurationMinutes)} · Expires{' '}
                  {new Date(nowTick + resolvedDurationMinutes * 60000).toLocaleString()}
                </div>
              </div>

              <div>
                <label htmlFor="admin-custom-key" className="block text-[11px] font-medium text-[#94a3b8] mb-1">
                  Custom Key (Optional)
                </label>
                <div className="flex gap-2">
                  <input
                    id="admin-custom-key"
                    type="text"
                    value={customKeyInput}
                    onChange={(e) => setCustomKeyInput(e.target.value.toUpperCase())}
                    placeholder="Auto PD-XXXX-..."
                    className="min-w-0 flex-1 bg-[#1e2026] border border-[#2b2e38] rounded-lg px-3 py-1.5 text-xs font-mono text-white outline-none focus:border-[#3b82f6] uppercase"
                  />
                  <button
                    type="submit"
                    disabled={syncing}
                    className="px-4 py-1.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-xs font-semibold rounded-lg shadow transition-all flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Generate</span>
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Admin Password Change Card */}
          <div className="bg-[#16181c] border border-[#2b2e38] rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-400" />
              <span>Change Admin Password</span>
            </h3>
            <p className="text-[11px] text-[#94a3b8]">
              Update the admin access password (default is <code className="text-[#38bdf8]">2006</code>).
            </p>
            <form onSubmit={handleUpdateAdminPassword} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="admin-new-pass" className="block text-[11px] font-medium text-[#94a3b8] mb-1">
                    New Admin Password
                  </label>
                  <input
                    id="admin-new-pass"
                    type="password"
                    value={newAdminPassword}
                    onChange={(e) => setNewAdminPassword(e.target.value)}
                    placeholder="New password..."
                    className="w-full bg-[#1e2026] border border-[#2b2e38] rounded-lg px-3 py-1.5 text-xs text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="admin-confirm-pass" className="block text-[11px] font-medium text-[#94a3b8] mb-1">
                    Confirm New Password
                  </label>
                  <input
                    id="admin-confirm-pass"
                    type="password"
                    value={confirmAdminPassword}
                    onChange={(e) => setConfirmAdminPassword(e.target.value)}
                    placeholder="Confirm password..."
                    className="w-full bg-[#1e2026] border border-[#2b2e38] rounded-lg px-3 py-1.5 text-xs text-white outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
              {adminPassNotice && (
                <div
                  role="status"
                  className={`p-2.5 rounded-lg border text-xs flex items-center justify-between ${
                    adminPassNotice.kind === 'error'
                      ? 'bg-red-950/40 border-red-800/60 text-red-200'
                      : 'bg-emerald-950/40 border-emerald-800/50 text-emerald-200'
                  }`}
                >
                  <span>{adminPassNotice.text}</span>
                  <button
                    type="button"
                    onClick={() => setAdminPassNotice(null)}
                    className="font-bold ml-2 hover:text-white cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg shadow transition-all cursor-pointer"
                >
                  Update Admin Password
                </button>
              </div>
            </form>
          </div>

          {/* Customer Profiles & Keys Table */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">
                Customer Profiles & License Keys ({filteredKeys.length})
              </h3>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search customer or key..."
                    aria-label="Search customer profiles"
                    className="bg-[#16181c] border border-[#2b2e38] rounded-lg pl-8 pr-3 py-1 text-xs text-white outline-none focus:border-[#3b82f6]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void syncWithCloud()}
                  className="text-xs text-[#38bdf8] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            <div className="bg-[#16181c] border border-[#2b2e38] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#242730] text-[#94a3b8] border-b border-[#2b2e38]">
                      <th className="p-3 font-medium">Customer Profile</th>
                      <th className="p-3 font-medium">License Key</th>
                      <th className="p-3 font-medium">Validity & Remaining</th>
                      <th className="p-3 font-medium">Status</th>
                      <th className="p-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2b2e38]">
                    {filteredKeys.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-[#64748b]">
                          No license keys yet. Create one above to unlock customer devices.
                        </td>
                      </tr>
                    ) : (
                      filteredKeys.map((k) => {
                        const isExpired = nowTick > k.expiresAt;
                        return (
                          <tr key={k.key} className="hover:bg-[#1e2026] transition-colors">
                            <td className="p-3">
                              <div className="font-semibold text-white">{k.customerName}</div>
                              <div className="text-[11px] text-[#94a3b8]">
                                {k.email || 'No email'} · {k.phone || 'No phone'}
                              </div>
                              <div className="text-[10px] text-[#64748b]">
                                {k.address || 'No address'}
                              </div>
                            </td>
                            <td className="p-3">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[#38bdf8] font-medium tracking-wider">
                                  {k.key}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyKey(k.key)}
                                  aria-label={`Copy key ${k.key}`}
                                  title="Copy Key"
                                  className="p-1 rounded hover:bg-[#2b2e38] text-[#94a3b8] hover:text-white cursor-pointer"
                                >
                                  <ClipboardCopy className="w-3 h-3" />
                                </button>
                              </div>
                            </td>
                            <td className="p-3">
                              <div className="text-white">
                                {formatDurationLabel(k.durationMinutes)} ·{' '}
                                <span className={isExpired ? 'text-red-400 font-semibold' : 'text-emerald-400'}>
                                  {formatRemainingTime(k.expiresAt, nowTick)}
                                </span>
                              </div>
                              <div className="text-[10px] text-[#94a3b8]">
                                Expires: {new Date(k.expiresAt).toLocaleString()}
                              </div>
                            </td>
                            <td className="p-3">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${
                                  !k.active
                                    ? 'bg-zinc-800 text-zinc-300 border border-zinc-700'
                                    : isExpired
                                      ? 'bg-red-950 text-red-300 border border-red-800'
                                      : 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                }`}
                              >
                                {!k.active ? 'Locked' : isExpired ? 'Expired' : 'Active'}
                              </span>
                            </td>
                            <td className="p-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleExtendKey(k, 15)}
                                  title="Add +15 Minutes & Reactivate"
                                  className="px-2 py-1 rounded bg-[#2563eb]/20 hover:bg-[#2563eb]/35 text-[#60a5fa] text-[11px] font-medium cursor-pointer"
                                >
                                  +15m
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleExtendKey(k, 1440)}
                                  title="Add +24 Hours & Reactivate"
                                  className="px-2 py-1 rounded bg-[#2563eb]/20 hover:bg-[#2563eb]/35 text-[#60a5fa] text-[11px] font-medium cursor-pointer"
                                >
                                  +1d
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleExtendKey(k, 43200)}
                                  title="Add +30 Days & Reactivate"
                                  className="px-2 py-1 rounded bg-[#2563eb]/20 hover:bg-[#2563eb]/35 text-[#60a5fa] text-[11px] font-medium cursor-pointer"
                                >
                                  +30d
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleActive(k)}
                                  aria-label={`${k.active ? 'Stop and lock' : 'Activate'} key ${k.key}`}
                                  className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors flex items-center gap-1 cursor-pointer ${
                                    k.active
                                      ? 'bg-amber-950 text-amber-300 hover:bg-amber-900'
                                      : 'bg-emerald-950 text-emerald-300 hover:bg-emerald-900'
                                  }`}
                                >
                                  {k.active ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                                  <span>{k.active ? 'Stop / Lock' : 'Activate'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteKey(k)}
                                  aria-label={`Delete profile ${k.customerName} (${k.key})`}
                                  className="p-1.5 rounded bg-red-950/60 hover:bg-red-900 text-red-300 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-[#16181c] border-t border-[#2b2e38] flex items-center justify-between text-xs text-[#64748b] shrink-0 rounded-b-xl">
          <span>Photoshop.D License & Cloud Backup Manager</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium transition-colors cursor-pointer"
          >
            Continue to Photoshop.D
          </button>
        </div>
      </div>
    </div>
  );
};
