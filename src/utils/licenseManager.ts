export interface LicenseKeyRecord {
  id: string;
  key: string;
  customerName: string;
  email: string;
  phone: string;
  address: string;
  durationMinutes: number;
  createdAt: number;
  expiresAt: number;
  active: boolean;
  lastUsedAt?: number;
  cloudSynced?: boolean;
}

export interface LocalLicenseState {
  currentKey: string | null;
  keys: LicenseKeyRecord[];
  adminLoggedIn: boolean;
  adminPassword?: string;
}

export type DurationUnit = 'minutes' | 'hours' | 'days';

export const ADMIN_PASSWORD = '2006';
export const ADMIN_EMAIL = 'pcdip24@gmail.com';
const STORAGE_KEY = 'photoshop_d_license_state_v1';

export function normalizeLicenseKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

export function isValidLicenseKeyFormat(key: string): boolean {
  const normalized = normalizeLicenseKey(key);
  return /^[A-Z0-9_-]{6,64}$/.test(normalized);
}

export function generateRandomKey(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const segment = () =>
    Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `PD-${segment()}-${segment()}-${segment()}`;
}

export function computeDurationMinutes(amount: number, unit: DurationUnit): number {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount : 1;
  const multiplier = unit === 'days' ? 1440 : unit === 'hours' ? 60 : 1;
  const minutes = Math.round(safeAmount * multiplier);
  return Math.max(1, Math.min(5256000, minutes));
}

export function formatDurationLabel(durationMinutes: number): string {
  if (durationMinutes < 60) {
    return `${durationMinutes} min`;
  }
  if (durationMinutes < 1440) {
    const hrs = Math.round((durationMinutes / 60) * 10) / 10;
    return `${hrs} hr${hrs === 1 ? '' : 's'}`;
  }
  const days = Math.round((durationMinutes / 1440) * 10) / 10;
  return `${days} day${days === 1 ? '' : 's'}`;
}

export function formatRemainingTime(expiresAt: number, now: number = Date.now()): string {
  const diffMs = expiresAt - now;
  if (diffMs <= 0) return 'Expired';
  const totalSec = Math.ceil(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${mins}m left`;
  if (mins > 0) return `${mins}m ${secs}s left`;
  return `${secs}s left`;
}

export function createLicenseRecord(params: {
  key?: string;
  customerName?: string;
  email?: string;
  phone?: string;
  address?: string;
  durationMinutes: number;
  now?: number;
}): LicenseKeyRecord {
  const now = params.now ?? Date.now();
  const normalizedKey = normalizeLicenseKey(params.key || '') || generateRandomKey();
  const finalKey = isValidLicenseKeyFormat(normalizedKey) ? normalizedKey : generateRandomKey();
  const clampedMinutes = Math.max(1, Math.min(5256000, Math.round(params.durationMinutes || 60)));

  return {
    id: finalKey,
    key: finalKey,
    customerName: (params.customerName || '').trim().slice(0, 120) || 'Customer',
    email: (params.email || '').trim().slice(0, 160),
    phone: (params.phone || '').trim().slice(0, 40),
    address: (params.address || '').trim().slice(0, 300),
    durationMinutes: clampedMinutes,
    createdAt: now,
    expiresAt: now + clampedMinutes * 60 * 1000,
    active: true,
  };
}

export function extendLicenseRecord(
  record: LicenseKeyRecord,
  extraMinutes: number,
  now: number = Date.now(),
): LicenseKeyRecord {
  const clampedExtra = Math.max(1, Math.min(5256000, Math.round(extraMinutes)));
  const baseTime = record.expiresAt > now ? record.expiresAt : now;
  const newExpiresAt = baseTime + clampedExtra * 60 * 1000;
  const totalMinutes = Math.max(
    1,
    Math.min(5256000, Math.round((newExpiresAt - record.createdAt) / 60000)),
  );
  return {
    ...record,
    active: true,
    expiresAt: newExpiresAt,
    durationMinutes: totalMinutes,
  };
}

export function verifyAdminPassword(password: string): boolean {
  const st = getLocalLicenseState();
  const target = st.adminPassword || ADMIN_PASSWORD;
  return password === target;
}

export function evaluateLicenseAccess(
  state: LocalLicenseState,
  now: number = Date.now(),
): {
  valid: boolean;
  isAdmin: boolean;
  reason?: 'none' | 'not_found' | 'blocked' | 'expired';
  activeRecord?: LicenseKeyRecord;
} {
  if (state.adminLoggedIn) {
    return { valid: true, isAdmin: true };
  }
  if (!state.currentKey) {
    return { valid: false, isAdmin: false, reason: 'none' };
  }
  const normalized = normalizeLicenseKey(state.currentKey);
  const found = state.keys.find((k) => normalizeLicenseKey(k.key) === normalized);
  if (!found) {
    return { valid: false, isAdmin: false, reason: 'not_found' };
  }
  if (!found.active) {
    return { valid: false, isAdmin: false, reason: 'blocked', activeRecord: found };
  }
  if (!Number.isFinite(found.expiresAt) || found.expiresAt <= 0 || now >= found.expiresAt) {
    return { valid: false, isAdmin: false, reason: 'expired', activeRecord: found };
  }
  return { valid: true, isAdmin: false, activeRecord: found };
}

export function mergeLicenseRecords(
  base: LicenseKeyRecord[],
  incoming: LicenseKeyRecord[],
): LicenseKeyRecord[] {
  const map = new Map<string, LicenseKeyRecord>();
  for (const item of base) {
    const key = normalizeLicenseKey(item.key || item.id);
    if (!isValidLicenseKeyFormat(key)) continue;
    map.set(key, { ...item, id: key, key });
  }
  for (const item of incoming) {
    const key = normalizeLicenseKey(item.key || item.id);
    if (!isValidLicenseKeyFormat(key)) continue;
    const prev = map.get(key);
    map.set(key, {
      id: key,
      key,
      customerName: (item.customerName || prev?.customerName || 'Customer').slice(0, 120),
      email: (item.email || prev?.email || '').slice(0, 160),
      phone: (item.phone || prev?.phone || '').slice(0, 40),
      address: (item.address || prev?.address || '').slice(0, 300),
      durationMinutes: Number(item.durationMinutes) > 0 ? Number(item.durationMinutes) : prev?.durationMinutes ?? 60,
      createdAt: Number(item.createdAt) > 0 ? Number(item.createdAt) : prev?.createdAt ?? Date.now(),
      expiresAt:
        Number.isFinite(Number(item.expiresAt)) && Number(item.expiresAt) >= 0
          ? Number(item.expiresAt)
          : prev?.expiresAt ?? 0,
      active: typeof item.active === 'boolean' ? item.active : prev?.active ?? true,
      lastUsedAt: item.lastUsedAt ?? prev?.lastUsedAt,
      cloudSynced: Boolean(item.cloudSynced || prev?.cloudSynced),
    });
  }
  return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export function serializeBackupJson(keys: LicenseKeyRecord[]): string {
  return JSON.stringify(
    {
      app: 'Photoshop.D Admin Backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      keys,
    },
    null,
    2,
  );
}

export function parseAndMergeBackupJson(
  rawJson: string,
  existingKeys: LicenseKeyRecord[],
): { merged: LicenseKeyRecord[]; importedCount: number } {
  const parsed = JSON.parse(rawJson);
  const rawList: unknown = Array.isArray(parsed) ? parsed : parsed?.keys;
  if (!Array.isArray(rawList)) {
    throw new Error('Backup JSON must contain a "keys" array.');
  }
  const validIncoming: LicenseKeyRecord[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<LicenseKeyRecord>;
    const key = normalizeLicenseKey(String(rec.key || rec.id || ''));
    if (!isValidLicenseKeyFormat(key)) continue;
    validIncoming.push({
      id: key,
      key,
      customerName: String(rec.customerName || 'Customer').slice(0, 120),
      email: String(rec.email || '').slice(0, 160),
      phone: String(rec.phone || '').slice(0, 40),
      address: String(rec.address || '').slice(0, 300),
      durationMinutes: Number(rec.durationMinutes) > 0 ? Number(rec.durationMinutes) : 60,
      createdAt: Number(rec.createdAt) > 0 ? Number(rec.createdAt) : Date.now(),
      expiresAt: Number(rec.expiresAt) > 0 ? Number(rec.expiresAt) : Date.now() + 3600000,
      active: typeof rec.active === 'boolean' ? rec.active : true,
      lastUsedAt: typeof rec.lastUsedAt === 'number' ? rec.lastUsedAt : undefined,
    });
  }
  if (validIncoming.length === 0 && rawList.length > 0) {
    throw new Error('No valid license records found in backup.');
  }
  return {
    merged: mergeLicenseRecords(existingKeys, validIncoming),
    importedCount: validIncoming.length,
  };
}

let memoryState: LocalLicenseState = {
  currentKey: null,
  keys: [],
  adminLoggedIn: false,
};

export function getLocalLicenseState(): LocalLicenseState {
  if (typeof window === 'undefined') {
    return { ...memoryState };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        currentKey: parsed.currentKey ? normalizeLicenseKey(String(parsed.currentKey)) : null,
        keys: Array.isArray(parsed.keys) ? parsed.keys : [],
        // adminLoggedIn is strictly an in-memory session flag; never auto-restore across reloads
        adminLoggedIn: memoryState.adminLoggedIn,
        adminPassword: parsed.adminPassword ? String(parsed.adminPassword) : undefined,
      };
    }
  } catch {
    // ignore storage corruption
  }
  return { ...memoryState };
}

export function saveLocalLicenseState(state: Partial<LocalLicenseState>): LocalLicenseState {
  const cur = getLocalLicenseState();
  const next: LocalLicenseState = {
    currentKey: state.currentKey !== undefined ? (state.currentKey ? normalizeLicenseKey(state.currentKey) : null) : cur.currentKey,
    keys: state.keys !== undefined ? state.keys : cur.keys,
    adminLoggedIn: state.adminLoggedIn !== undefined ? Boolean(state.adminLoggedIn) : cur.adminLoggedIn,
    adminPassword: state.adminPassword !== undefined ? (state.adminPassword ? String(state.adminPassword) : undefined) : cur.adminPassword,
  };
  memoryState = { ...next };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          currentKey: next.currentKey,
          keys: next.keys,
          adminLoggedIn: false,
          adminPassword: next.adminPassword,
        }),
      );
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}
