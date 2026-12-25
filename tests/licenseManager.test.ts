import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_PASSWORD,
  computeDurationMinutes,
  createLicenseRecord,
  evaluateLicenseAccess,
  extendLicenseRecord,
  formatRemainingTime,
  generateRandomKey,
  mergeLicenseRecords,
  parseAndMergeBackupJson,
  saveLocalLicenseState,
  serializeBackupJson,
  verifyAdminPassword,
} from '../src/utils/licenseManager';

test('verifyAdminPassword strictly matches 2006', () => {
  assert.equal(ADMIN_PASSWORD, '2006');
  assert.equal(verifyAdminPassword('2006'), true);
  assert.equal(verifyAdminPassword('2005'), false);
  assert.equal(verifyAdminPassword(''), false);
});

test('generateRandomKey produces PD-XXXX-XXXX-XXXX format', () => {
  const key = generateRandomKey();
  assert.match(key, /^PD-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
});

test('computeDurationMinutes converts minutes, hours, and days accurately', () => {
  assert.equal(computeDurationMinutes(15, 'minutes'), 15);
  assert.equal(computeDurationMinutes(1, 'hours'), 60);
  assert.equal(computeDurationMinutes(30, 'days'), 43200);
});

test('evaluateLicenseAccess enforces expiry, blocking, and admin bypass', () => {
  const t0 = 1_700_000_000_000;
  const record = createLicenseRecord({
    key: 'PD-TEST-1111-AAAA',
    customerName: 'Rahim',
    durationMinutes: 15,
    now: t0,
  });

  // Valid right after creation
  const activeRes = evaluateLicenseAccess(
    { currentKey: record.key, keys: [record], adminLoggedIn: false },
    t0 + 5 * 60_000,
  );
  assert.equal(activeRes.valid, true);
  assert.equal(activeRes.isAdmin, false);

  // Invalid once 15 minutes pass
  const expiredRes = evaluateLicenseAccess(
    { currentKey: record.key, keys: [record], adminLoggedIn: false },
    t0 + 15 * 60_000 + 1,
  );
  assert.equal(expiredRes.valid, false);
  assert.equal(expiredRes.reason, 'expired');

  // Blocked key is rejected even before expiry
  const blockedRes = evaluateLicenseAccess(
    { currentKey: record.key, keys: [{ ...record, active: false }], adminLoggedIn: false },
    t0 + 60_000,
  );
  assert.equal(blockedRes.valid, false);
  assert.equal(blockedRes.reason, 'blocked');

  // Admin bypass unlocks without any license key
  const adminRes = evaluateLicenseAccess(
    { currentKey: null, keys: [], adminLoggedIn: true },
    t0,
  );
  assert.equal(adminRes.valid, true);
  assert.equal(adminRes.isAdmin, true);
});

test('extendLicenseRecord reactivates expired key from current time', () => {
  const t0 = 1_700_000_000_000;
  const expired = createLicenseRecord({
    key: 'PD-EXTD-2222-BBBB',
    durationMinutes: 15,
    now: t0,
  });
  const blockedExpired = { ...expired, active: false };
  const tLater = t0 + 10_000_000;
  const extended = extendLicenseRecord(blockedExpired, 60, tLater);
  assert.equal(extended.active, true);
  assert.equal(extended.expiresAt, tLater + 60 * 60_000);
  assert.equal(formatRemainingTime(extended.expiresAt, tLater), '1h 0m left');
});

test('serializeBackupJson and parseAndMergeBackupJson round-trip keys cleanly', () => {
  const rec1 = createLicenseRecord({
    key: 'PD-BACK-0001-AAAA',
    customerName: 'Customer One',
    email: 'one@example.com',
    phone: '+8801700000001',
    address: 'Dhaka',
    durationMinutes: 60,
    now: 1_700_000_000_000,
  });
  const rec2 = createLicenseRecord({
    key: 'PD-BACK-0002-BBBB',
    customerName: 'Customer Two',
    durationMinutes: 43200,
    now: 1_700_000_010_000,
  });

  const json = serializeBackupJson([rec1]);
  const { merged, importedCount } = parseAndMergeBackupJson(json, [rec2]);
  assert.equal(importedCount, 1);
  assert.equal(merged.length, 2);
  assert.ok(merged.some((k) => k.key === 'PD-BACK-0001-AAAA' && k.email === 'one@example.com'));
  assert.ok(merged.some((k) => k.key === 'PD-BACK-0002-BBBB'));
});

test('mergeLicenseRecords preserves local PII and cloudSynced flag on non-PII remote refresh', () => {
  const local = createLicenseRecord({
    key: 'PD-SYNC-3333-CCCC',
    customerName: 'Arif',
    email: 'arif@example.com',
    phone: '+8801800000000',
    address: 'Chattogram',
    durationMinutes: 60,
    now: 1_700_000_000_000,
  });
  const remoteWithoutPii = {
    ...local,
    email: '',
    phone: '',
    address: '',
    expiresAt: local.expiresAt + 15 * 60_000,
    cloudSynced: true,
  };
  const merged = mergeLicenseRecords([local], [remoteWithoutPii]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].email, 'arif@example.com');
  assert.equal(merged[0].phone, '+8801800000000');
  assert.equal(merged[0].address, 'Chattogram');
  assert.equal(merged[0].expiresAt, remoteWithoutPii.expiresAt);
  assert.equal(merged[0].cloudSynced, true);
});

test('saveLocalLicenseState allows updating adminPassword and verifyAdminPassword validates it', () => {
  if (typeof localStorage !== 'undefined') localStorage.clear();
  saveLocalLicenseState({ adminPassword: 'NewAdminSecret2026' });
  assert.equal(verifyAdminPassword('2006'), false);
  assert.equal(verifyAdminPassword('NewAdminSecret2026'), true);
  // Reset
  saveLocalLicenseState({ adminPassword: '' });
  assert.equal(verifyAdminPassword('2006'), true);
});

test('evaluateLicenseAccess rejects exact expiry boundary, zero expiry, and deleted keys', () => {
  const t0 = 1_700_000_000_000;
  const rec10d = createLicenseRecord({
    key: 'PD-10DY-0001-XXXX',
    durationMinutes: computeDurationMinutes(10, 'days'),
    now: t0,
  });
  assert.equal(rec10d.durationMinutes, 14400);
  assert.equal(rec10d.expiresAt, t0 + 10 * 24 * 60 * 60_000);

  // Just before expiration -> valid
  assert.equal(
    evaluateLicenseAccess({ currentKey: rec10d.key, keys: [rec10d], adminLoggedIn: false }, rec10d.expiresAt - 1).valid,
    true,
  );
  // Exact expiration timestamp -> expired
  const exactRes = evaluateLicenseAccess(
    { currentKey: rec10d.key, keys: [rec10d], adminLoggedIn: false },
    rec10d.expiresAt,
  );
  assert.equal(exactRes.valid, false);
  assert.equal(exactRes.reason, 'expired');

  // Zero or missing expiresAt -> expired
  const zeroExp = evaluateLicenseAccess(
    { currentKey: rec10d.key, keys: [{ ...rec10d, expiresAt: 0 }], adminLoggedIn: false },
    t0,
  );
  assert.equal(zeroExp.valid, false);
  assert.equal(zeroExp.reason, 'expired');

  // Deleted key -> not_found
  const deletedRes = evaluateLicenseAccess(
    { currentKey: rec10d.key, keys: [], adminLoggedIn: false },
    t0 + 1000,
  );
  assert.equal(deletedRes.valid, false);
  assert.equal(deletedRes.reason, 'not_found');
});

