import {
  doc,
  getDoc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../utils/firebase';
import type { AppPreferences } from '../engine/types';

export interface FirestoreHealthResult {
  reachable: boolean;
  latencyMs: number;
  status: 'connected' | 'offline' | 'error';
  message: string;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const DEFAULT_QUOTA_BYTES = 512 * 1024 * 1024;

function clampStr(val: string | null | undefined, max: number): string {
  return String(val || '').trim().slice(0, max);
}

/**
 * Checks real Firestore connectivity using getDocFromServer (returns honest latency & status).
 * Permission-denied on the dummy probe doc still confirms the database endpoint is reachable.
 */
export async function probeFirestoreHealth(): Promise<FirestoreHealthResult> {
  const t0 = performance.now();
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {
      reachable: true,
      latencyMs: Math.round(performance.now() - t0),
      status: 'connected',
      message: 'Firestore database reachable and responding.',
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - t0);
    const msg = err instanceof Error ? err.message : String(err);
    if (/client is offline|unavailable|network/i.test(msg)) {
      return {
        reachable: false,
        latencyMs,
        status: 'offline',
        message: 'Firestore client is offline. Editing continues locally until reconnected.',
      };
    }
    if (/permission|insufficient/i.test(msg)) {
      // Security rules answered from server -> DB endpoint IS online & enforcing rules.
      return {
        reachable: true,
        latencyMs,
        status: 'connected',
        message: 'Firestore online (default-deny security rules verified).',
      };
    }
    return {
      reachable: false,
      latencyMs,
      status: 'error',
      message: msg.slice(0, 140),
    };
  }
}

/**
 * Synchronizes the verified signed-in user's profile & performance settings atomically
 * to Firestore (metadata only, strictly adheres to firebase-blueprint.json limits).
 */
export async function syncUserProfileAndSettings(
  prefs: AppPreferences,
  storageUsedBytes = 0,
  storageQuotaBytes = DEFAULT_QUOTA_BYTES
): Promise<{ syncedAt: number }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Sign in with a verified Google account to sync cloud profile and settings.');
  }

  const uid = user.uid;
  const userPath = `photoshop_d_users/${uid}`;
  const settingsPath = `${userPath}/settings/workspace`;
  const userRef = doc(db, 'photoshop_d_users', uid);
  const settingsRef = doc(db, 'photoshop_d_users', uid, 'settings', 'workspace');

  try {
    const existingSnap = await getDoc(userRef);
    const batch = writeBatch(db);
    const safeUsed = Math.max(0, Math.min(2147483648, Math.round(storageUsedBytes)));
    const safeQuota = Math.max(1024, Math.min(2147483648, Math.round(storageQuotaBytes)));

    if (!existingSnap.exists()) {
      batch.set(userRef, {
        uid,
        displayName: clampStr(user.displayName || user.email?.split('@')[0] || 'Creator', 120),
        email: clampStr(user.email, 160),
        planTier: 'free',
        storageUsedBytes: safeUsed,
        storageQuotaBytes: safeQuota,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(userRef, {
        displayName: clampStr(user.displayName || user.email?.split('@')[0] || 'Creator', 120),
        email: clampStr(user.email, 160),
        storageUsedBytes: safeUsed,
        storageQuotaBytes: safeQuota,
        updatedAt: serverTimestamp(),
      });
    }

    const perfMode = prefs.performance.performanceMode ?? 'auto';
    const allowedPerf = ['auto', 'low-end', 'balanced', 'high-quality'].includes(perfMode) ? perfMode : 'auto';
    const previewQ = prefs.performance.previewQuality;
    const allowedPreview = ['draft', 'balanced', 'high'].includes(previewQ) ? previewQ : 'balanced';

    batch.set(settingsRef, {
      ownerUid: uid,
      performanceMode: allowedPerf,
      previewQuality: allowedPreview,
      gpuAcceleration: Boolean(prefs.performance.gpuAcceleration),
      autoBackupEnabled: true,
      memoryLimitMb: Math.max(256, Math.min(16384, Math.round(prefs.performance.memoryLimitMb || 1024))),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { syncedAt: Date.now() };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

/**
 * Records a lightweight crash-recovery checkpoint metadata doc in Firestore (no pixel blobs).
 */
export async function syncRecoveryCheckpoint(input: {
  projectId: string;
  docName: string;
  layerCount: number;
  lastCheckpointSeq: number;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const cleanProjectId = VALID_ID_RE.test(input.projectId)
    ? input.projectId
    : `doc_${input.projectId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'active'}`;
  const path = `photoshop_d_users/${user.uid}/recovery/${cleanProjectId}`;

  try {
    await setDoc(doc(db, 'photoshop_d_users', user.uid, 'recovery', cleanProjectId), {
      ownerUid: user.uid,
      projectId: cleanProjectId,
      docName: clampStr(input.docName || 'Untitled Project', 140),
      layerCount: Math.max(0, Math.min(500, Math.round(input.layerCount))),
      lastCheckpointSeq: Math.max(0, Math.round(input.lastCheckpointSeq)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
