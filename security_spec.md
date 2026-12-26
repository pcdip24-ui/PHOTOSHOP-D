# Security Specification — Photoshop.D Device Locker, Admin Sync & Cloud Infrastructure

## 1. Data Invariants
1. License records (`/photoshop_d_licenses/{licenseKey}`) contain NO customer PII (no email, phone, or physical address).
2. Customer PII (`/photoshop_d_customer_profiles/{licenseKey}`) is isolated in a separate collection readable/writable ONLY by verified Admin (`isAdmin()`).
3. Customers verifying a key in Device Locker can only issue single-document `get` against an exact normalized key ID (`^[A-Z0-9_\-]+$`, length 6..64) and CANNOT list all licenses or mutate license docs.
4. User profiles (`/photoshop_d_users/{userId}`), user settings (`/photoshop_d_users/{userId}/settings/{settingId}`), and crash recovery sessions (`/photoshop_d_users/{userId}/recovery/{sessionId}`) are strictly private to the owning verified user (`request.auth.uid == userId && email_verified == true`) or verified Admin.
5. Cloud project metadata (`/photoshop_d_projects/{projectId}`) and its subcollections (`versions`, `layers`, `assets`) store metadata ONLY (no raw image binaries or base64 blobs). Every subcollection enforces the Master Gate against parent project ownership (`ownerUid == request.auth.uid || isAdmin()`).
6. Background rendering/processing job metadata (`/photoshop_d_jobs/{jobId}`) is strictly owner-scoped and enforces terminal-state locking once `status` reaches `completed`, `failed`, or `cancelled` (Admin override allowed).
7. Immutable identity and temporal fields (`id`, `ownerUid`, `projectId`, `createdAt`) cannot be modified on update; all server timestamps must equal `request.time`.

## 2. Adversarial Test Payloads ("Dirty Dozen" Categories)
1. Unauthenticated `list` on `/photoshop_d_licenses` -> DENIED.
2. Unauthenticated `get`/`list`/`write` on `/photoshop_d_customer_profiles/{key}` -> DENIED.
3. Non-admin reading PII in `/photoshop_d_customer_profiles/{key}` -> DENIED.
4. User A reading/listing/writing User B's `/photoshop_d_users/{userB}` profile, settings, or recovery session -> DENIED.
5. User spoofing admin email with `email_verified == false` -> DENIED.
6. Self-escalating write to `/admins/{uid}` or injecting `role: "admin"` on user profile -> DENIED.
7. Shadow field injection (`isVerified: true` / extra key) on `create` or `update` -> DENIED.
8. Oversized or invalid-character ID poisoning (`../etc/passwd`, > 80/128 chars) -> DENIED.
9. Oversized string or blob poisoning (`storagePath` > 240 chars, `name` > 140 chars, `sizeBytes` > 64 MB) -> DENIED.
10. Cross-user access or orphan write to `/photoshop_d_projects/{projectId}/layers/{layerId}` or `/assets/{assetId}` -> DENIED.
11. Mutating a terminal-state job (`status: 'completed' -> 'running'`) on `/photoshop_d_jobs/{jobId}` -> DENIED.
12. Spoofed `updatedAt != request.time` or immutable `ownerUid`/`createdAt` tampering -> DENIED.
