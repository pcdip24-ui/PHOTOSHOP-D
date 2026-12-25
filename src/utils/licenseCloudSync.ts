import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  ADMIN_EMAIL,
  isValidLicenseKeyFormat,
  LicenseKeyRecord,
  mergeLicenseRecords,
  normalizeLicenseKey,
} from './licenseManager';

const LICENSES_COLLECTION = 'photoshop_d_licenses';
const PROFILES_COLLECTION = 'photoshop_d_customer_profiles';

export function isCloudAdminAuthorized(): boolean {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  return user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();
}

function toLicensePayload(record: LicenseKeyRecord) {
  const key = normalizeLicenseKey(record.key || record.id);
  return {
    id: key,
    key,
    customerLabel: (record.customerName || 'Customer').trim().slice(0, 100) || 'Customer',
    durationMinutes: Math.max(1, Math.min(5256000, Math.round(record.durationMinutes))),
    createdAt: Number(record.createdAt) || Date.now(),
    expiresAt: Number(record.expiresAt) || Date.now(),
    active: Boolean(record.active),
    serverUpdatedAt: serverTimestamp(),
  };
}

function toProfilePayload(record: LicenseKeyRecord) {
  const key = normalizeLicenseKey(record.key || record.id);
  return {
    id: key,
    licenseKey: key,
    customerName: (record.customerName || 'Customer').trim().slice(0, 120) || 'Customer',
    email: (record.email || '').trim().slice(0, 160),
    phone: (record.phone || '').trim().slice(0, 40),
    address: (record.address || '').trim().slice(0, 300),
    createdAt: Number(record.createdAt) || Date.now(),
    serverUpdatedAt: serverTimestamp(),
  };
}

export type RemoteLicenseLookupResult =
  | { status: 'found'; record: LicenseKeyRecord }
  | { status: 'not_found' }
  | { status: 'offline' };

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('FIRESTORE_TIMEOUT')), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Verifies a single license key directly against Firestore with bounded timeout.
 * Works on any laptop without requiring Admin Google authentication.
 */
export async function checkRemoteLicenseKeyStatus(
  rawKey: string,
  timeoutMs = 3500,
): Promise<RemoteLicenseLookupResult> {
  const key = normalizeLicenseKey(rawKey);
  if (!isValidLicenseKeyFormat(key)) return { status: 'not_found' };

  const path = `${LICENSES_COLLECTION}/${key}`;
  try {
    const snap = await withTimeout(getDoc(doc(db, LICENSES_COLLECTION, key)), timeoutMs);
    if (!snap.exists()) return { status: 'not_found' };
    const data = snap.data() as {
      id?: string;
      key?: string;
      customerLabel?: string;
      durationMinutes?: number;
      createdAt?: number;
      expiresAt?: number;
      active?: boolean;
    };
    return {
      status: 'found',
      record: {
        id: key,
        key: data.key || key,
        customerName: data.customerLabel || 'Customer',
        email: '',
        phone: '',
        address: '',
        durationMinutes: Number(data.durationMinutes) || 60,
        createdAt: Number(data.createdAt) || Date.now(),
        expiresAt: Number(data.expiresAt) || 0,
        active: Boolean(data.active),
        cloudSynced: true,
      },
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('insufficient')) {
      handleFirestoreError(error, OperationType.GET, path);
    }
    return { status: 'offline' };
  }
}

export async function verifyRemoteLicenseKey(
  rawKey: string,
  timeoutMs = 3500,
): Promise<LicenseKeyRecord | null> {
  const res = await checkRemoteLicenseKeyStatus(rawKey, timeoutMs);
  return res.status === 'found' ? res.record : null;
}

/**
 * Real-time listener on a single license key document so remote stop/lock,
 * expiry updates, or deletion take effect immediately on active devices.
 */
export function subscribeToRemoteLicenseKey(
  rawKey: string,
  onResult: (result: RemoteLicenseLookupResult, fromCache: boolean) => void,
): () => void {
  const key = normalizeLicenseKey(rawKey);
  if (!isValidLicenseKeyFormat(key)) {
    return () => {};
  }

  return onSnapshot(
    doc(db, LICENSES_COLLECTION, key),
    (snap) => {
      if (!snap.exists()) {
        onResult({ status: 'not_found' }, snap.metadata.fromCache);
        return;
      }
      const data = snap.data() as {
        id?: string;
        key?: string;
        customerLabel?: string;
        durationMinutes?: number;
        createdAt?: number;
        expiresAt?: number;
        active?: boolean;
      };
      onResult(
        {
          status: 'found',
          record: {
            id: key,
            key: data.key || key,
            customerName: data.customerLabel || 'Customer',
            email: '',
            phone: '',
            address: '',
            durationMinutes: Number(data.durationMinutes) || 60,
            createdAt: Number(data.createdAt) || Date.now(),
            expiresAt: Number(data.expiresAt) || 0,
            active: Boolean(data.active),
            cloudSynced: true,
          },
        },
        snap.metadata.fromCache,
      );
    },
    (error) => {
      const msg = error instanceof Error ? error.message.toLowerCase() : '';
      if (msg.includes('permission') || msg.includes('insufficient')) {
        handleFirestoreError(error, OperationType.GET, `${LICENSES_COLLECTION}/${key}`);
      }
      onResult({ status: 'offline' }, true);
    },
  );
}

/**
 * Fetches all license keys and isolated customer profiles when signed in as verified Admin.
 */
export async function fetchAllCloudLicenses(): Promise<LicenseKeyRecord[] | null> {
  if (!isCloudAdminAuthorized()) return null;

  let licenseSnap;
  try {
    licenseSnap = await getDocs(query(collection(db, LICENSES_COLLECTION), limit(250)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LICENSES_COLLECTION);
  }

  let profileSnap;
  try {
    profileSnap = await getDocs(query(collection(db, PROFILES_COLLECTION), limit(250)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, PROFILES_COLLECTION);
  }

  const profilesMap = new Map<
    string,
    { customerName?: string; email?: string; phone?: string; address?: string }
  >();
  profileSnap.forEach((docSnap) => {
    const data = docSnap.data() as {
      customerName?: string;
      email?: string;
      phone?: string;
      address?: string;
    };
    profilesMap.set(normalizeLicenseKey(docSnap.id), data);
  });

  const records: LicenseKeyRecord[] = [];
  licenseSnap.forEach((docSnap) => {
    const data = docSnap.data() as {
      id?: string;
      key?: string;
      customerLabel?: string;
      durationMinutes?: number;
      createdAt?: number;
      expiresAt?: number;
      active?: boolean;
    };
    const key = normalizeLicenseKey(data.key || docSnap.id);
    if (!isValidLicenseKeyFormat(key)) return;
    const profile = profilesMap.get(key);
    records.push({
      id: key,
      key,
      customerName: profile?.customerName || data.customerLabel || 'Customer',
      email: profile?.email || '',
      phone: profile?.phone || '',
      address: profile?.address || '',
      durationMinutes: Number(data.durationMinutes) || 60,
      createdAt: Number(data.createdAt) || Date.now(),
      expiresAt: Number(data.expiresAt) || 0,
      active: Boolean(data.active),
      cloudSynced: true,
    });
  });

  return mergeLicenseRecords([], records);
}

/**
 * Atomically creates or updates both the non-PII license record and isolated PII customer profile.
 */
export async function createCloudLicense(record: LicenseKeyRecord): Promise<boolean> {
  if (!isCloudAdminAuthorized()) return false;
  const key = normalizeLicenseKey(record.key || record.id);
  if (!isValidLicenseKeyFormat(key)) return false;

  const batch = writeBatch(db);
  batch.set(doc(db, LICENSES_COLLECTION, key), toLicensePayload(record));
  batch.set(doc(db, PROFILES_COLLECTION, key), toProfilePayload(record));

  try {
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${LICENSES_COLLECTION}/${key}`);
  }
}

export async function updateCloudLicenseStatusOrExpiry(record: LicenseKeyRecord): Promise<boolean> {
  if (!isCloudAdminAuthorized()) return false;
  const key = normalizeLicenseKey(record.key || record.id);
  if (!isValidLicenseKeyFormat(key)) return false;

  const path = `${LICENSES_COLLECTION}/${key}`;
  try {
    await updateDoc(doc(db, LICENSES_COLLECTION, key), {
      customerLabel: (record.customerName || 'Customer').trim().slice(0, 100) || 'Customer',
      durationMinutes: Math.max(1, Math.min(5256000, Math.round(record.durationMinutes))),
      expiresAt: Number(record.expiresAt) || Date.now(),
      active: Boolean(record.active),
      serverUpdatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    // If the record only existed locally before signing in, create both docs now
    const code = (error as { code?: string })?.code;
    if (code === 'not-found') {
      return createCloudLicense(record);
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudLicense(rawKey: string): Promise<boolean> {
  if (!isCloudAdminAuthorized()) return false;
  const key = normalizeLicenseKey(rawKey);
  if (!isValidLicenseKeyFormat(key)) return false;

  const batch = writeBatch(db);
  batch.delete(doc(db, LICENSES_COLLECTION, key));
  batch.delete(doc(db, PROFILES_COLLECTION, key));

  try {
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${LICENSES_COLLECTION}/${key}`);
  }
}

export async function syncLocalLicensesToCloud(records: LicenseKeyRecord[]): Promise<number> {
  if (!isCloudAdminAuthorized() || records.length === 0) return 0;
  let synced = 0;
  // Firestore batches support up to 500 writes (250 records * 2 docs)
  const chunk = records.slice(0, 200);
  const batch = writeBatch(db);
  for (const rec of chunk) {
    const key = normalizeLicenseKey(rec.key || rec.id);
    if (!isValidLicenseKeyFormat(key)) continue;
    batch.set(doc(db, LICENSES_COLLECTION, key), toLicensePayload(rec));
    batch.set(doc(db, PROFILES_COLLECTION, key), toProfilePayload(rec));
    synced += 1;
  }
  if (synced === 0) return 0;
  try {
    await batch.commit();
    return synced;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, LICENSES_COLLECTION);
  }
}
