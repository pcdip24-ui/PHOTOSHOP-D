import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Key,
  Loader2,
  Shield,
  UserCheck,
} from 'lucide-react';
import {
  getLocalLicenseState,
  mergeLicenseRecords,
  normalizeLicenseKey,
  saveLocalLicenseState,
  verifyAdminPassword,
} from '../utils/licenseManager';
import { checkRemoteLicenseKeyStatus } from '../utils/licenseCloudSync';

interface DeviceLockerModalProps {
  lockMessage?: string | null;
  onValidated: () => void;
  onAdminAuthenticated: (openAdminImmediately: boolean) => void;
}

export const DeviceLockerModal: React.FC<DeviceLockerModalProps> = ({
  lockMessage,
  onValidated,
  onAdminAuthenticated,
}) => {
  const [inputKey, setInputKey] = useState('');
  const [adminPassInput, setAdminPassInput] = useState('');
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [checking, setChecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(lockMessage || null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (lockMessage) {
      setErrorMsg(lockMessage);
    }
  }, [lockMessage]);

  const handleValidateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (checking) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    const normalized = normalizeLicenseKey(inputKey);
    if (!normalized) {
      setErrorMsg('Please enter a valid license key.');
      return;
    }

    setChecking(true);
    try {
      const localState = getLocalLicenseState();
      let matched = localState.keys.find(
        (k) => normalizeLicenseKey(k.key) === normalized,
      );

      // Use a fast timeout when local match exists, longer timeout for cross-laptop unknown keys
      const remoteResult = await checkRemoteLicenseKeyStatus(
        normalized,
        matched ? 1800 : 4000,
      );

      let updatedKeys = localState.keys;
      if (remoteResult.status === 'found') {
        updatedKeys = mergeLicenseRecords(localState.keys, [remoteResult.record]);
        matched = updatedKeys.find(
          (k) => normalizeLicenseKey(k.key) === normalized,
        );
      } else if (remoteResult.status === 'not_found' && matched?.cloudSynced) {
        // Admin explicitly deleted this cloud-synced key
        updatedKeys = localState.keys.filter(
          (k) => normalizeLicenseKey(k.key) !== normalized,
        );
        saveLocalLicenseState({ keys: updatedKeys, currentKey: null });
        matched = undefined;
      }

      if (!matched) {
        saveLocalLicenseState({ keys: updatedKeys, currentKey: null, adminLoggedIn: false });
        setErrorMsg('Invalid license key. Please check your key or contact the administrator.');
        return;
      }

      if (!matched.active) {
        saveLocalLicenseState({ keys: updatedKeys, currentKey: null, adminLoggedIn: false });
        setErrorMsg('This license key has been stopped/locked by the administrator.');
        return;
      }

      const now = Date.now();
      if (!Number.isFinite(matched.expiresAt) || matched.expiresAt <= 0 || now >= matched.expiresAt) {
        saveLocalLicenseState({ keys: updatedKeys, currentKey: null, adminLoggedIn: false });
        setErrorMsg('This license key has expired. Validity time limit reached.');
        return;
      }

      const stamped = updatedKeys.map((k) =>
        normalizeLicenseKey(k.key) === normalized ? { ...k, lastUsedAt: now } : k,
      );
      saveLocalLicenseState({
        keys: stamped,
        currentKey: matched.key,
        adminLoggedIn: false,
      });

      setSuccessMsg('License verified successfully! Opening Photoshop.D...');
      onValidated();
    } finally {
      setChecking(false);
    }
  };

  const handleAdminLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (verifyAdminPassword(adminPassInput)) {
      saveLocalLicenseState({ adminLoggedIn: true, currentKey: null });
      setSuccessMsg('Admin authenticated for this session! Unlocking Photoshop.D...');
      onAdminAuthenticated(true);
    } else {
      setErrorMsg('Incorrect Admin password. Access denied.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="device-locker-title"
      className="fixed inset-0 z-[2000] bg-[#0b0c10] flex items-center justify-center p-4 select-none"
    >
      <div className="w-full max-w-md bg-[#1e2026] border border-[#323640] rounded-xl shadow-2xl p-6 text-[#e2e8f0] relative overflow-hidden">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-11 h-11 rounded-lg bg-[#2563eb]/20 border border-[#3b82f6]/40 flex items-center justify-center text-[#38bdf8]">
            <Shield className="w-6 h-6" />
          </div>
          <div>
            <h2 id="device-locker-title" className="text-lg font-bold text-white tracking-wide">
              Photoshop.D Device Locker
            </h2>
            <p className="text-xs text-[#94a3b8]">
              Device License Verification & Access Gate
            </p>
          </div>
        </div>

        {!showAdminLogin ? (
          <form onSubmit={handleValidateKey} className="space-y-4">
            <div>
              <label
                htmlFor="dl-license-key"
                className="text-xs font-medium text-[#cbd5e1] mb-1.5 flex items-center justify-between"
              >
                <span>Enter Valid License Key</span>
                <span className="text-[10px] text-[#64748b]">Format: PD-XXXX-XXXX-XXXX</span>
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-[#64748b]">
                  <Key className="w-4 h-4" />
                </span>
                <input
                  id="dl-license-key"
                  type="text"
                  value={inputKey}
                  onChange={(e) => {
                    if (errorMsg) setErrorMsg(null);
                    setInputKey(e.target.value.toUpperCase());
                  }}
                  placeholder="PD-XXXX-XXXX-XXXX"
                  className="w-full bg-[#131519] border border-[#2b2e38] focus:border-[#3b82f6] rounded-lg pl-9 pr-3 py-2 text-sm font-mono text-white tracking-wider outline-none transition-colors uppercase"
                  autoFocus
                />
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="p-2.5 bg-red-950/50 border border-red-800/60 rounded-lg text-xs text-red-300 flex items-center gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                <span>{errorMsg}</span>
              </div>
            )}

            {successMsg && (
              <div className="p-2.5 bg-emerald-950/50 border border-emerald-800/60 rounded-lg text-xs text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>{successMsg}</span>
              </div>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={checking}
                className="flex-1 py-2.5 px-4 bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white font-medium rounded-lg text-sm shadow-lg shadow-blue-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {checking && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{checking ? 'Verifying...' : 'Verify & Unlock Studio'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setSuccessMsg(null);
                  setShowAdminLogin(true);
                }}
                className="py-2.5 px-4 bg-[#2b2e38] hover:bg-[#373a46] text-[#cbd5e1] font-medium rounded-lg text-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <UserCheck className="w-4 h-4 text-[#38bdf8]" />
                <span>Admin</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleAdminLogin} className="space-y-4">
            <div>
              <label
                htmlFor="dl-admin-password"
                className="block text-xs font-medium text-[#cbd5e1] mb-1.5"
              >
                Admin Password
              </label>
              <input
                id="dl-admin-password"
                type="password"
                value={adminPassInput}
                onChange={(e) => {
                  if (errorMsg) setErrorMsg(null);
                  setAdminPassInput(e.target.value);
                }}
                placeholder="Enter Admin password..."
                className="w-full bg-[#131519] border border-[#2b2e38] focus:border-[#3b82f6] rounded-lg px-3 py-2 text-sm text-white outline-none transition-colors"
                autoFocus
              />
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="p-2.5 bg-red-950/50 border border-red-800/60 rounded-lg text-xs text-red-300 flex items-center gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-medium rounded-lg text-sm shadow-lg transition-all cursor-pointer"
              >
                Login as Admin
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setAdminPassInput('');
                  setShowAdminLogin(false);
                }}
                className="py-2.5 px-4 bg-[#2b2e38] hover:bg-[#373a46] text-[#cbd5e1] font-medium rounded-lg text-sm transition-colors cursor-pointer"
              >
                Back
              </button>
            </div>
          </form>
        )}

        <div className="mt-6 pt-4 border-t border-[#2b2e38] text-center text-[11px] text-[#64748b]">
          Protected by Photoshop.D Device Locker & Cloud Sync
        </div>
      </div>
    </div>
  );
};
