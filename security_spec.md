# Security Specification — Photoshop.D Device Locker & Admin Sync

## 1. Data Invariants
1. License records (`/photoshop_d_licenses/{licenseKey}`) contain NO customer PII (no email, phone, or physical address).
2. Customer PII (`/photoshop_d_customer_profiles/{licenseKey}`) is isolated in a separate collection readable/writable ONLY by verified Admin (`isAdmin()`).
3. Customers verifying a key in Device Locker can only issue single-document `get` against an exact normalized key ID (`^[A-Z0-9_\-]+$`, length 6..64) and CANNOT list all licenses or mutate license docs.
4. `createdAt` and `id`/`key` are immutable after creation; updates by Admin only modify allowed mutable fields (`active`, `durationMinutes`, `expiresAt`, `customerLabel`, `serverUpdatedAt` on licenses; `customerName`, `email`, `phone`, `address`, `serverUpdatedAt` on profiles).
5. All `serverUpdatedAt` timestamps must match `request.time`.

## 2. Adversarial Test Payloads ("Dirty Dozen" Categories)
1. Unauthenticated `list` on `/photoshop_d_licenses` -> DENIED.
2. Unauthenticated `create`/`update`/`delete` on `/photoshop_d_licenses/{key}` -> DENIED.
3. Unauthenticated `get`/`list`/`write` on `/photoshop_d_customer_profiles/{key}` -> DENIED.
4. Signed-in non-admin user reading PII in `/photoshop_d_customer_profiles/{key}` -> DENIED.
5. Signed-in user with `email_verified == false` spoofing admin email -> DENIED.
6. Self-escalating write to `/admins/{uid}` -> DENIED.
7. Shadow field injection (`isVerified: true` / extra key) on `create` or `update` -> DENIED.
8. Oversized ID poisoning (> 64 chars or invalid chars) -> DENIED.
9. Oversized string poisoning (> maxLength on `customerName`, `email`, `phone`, `address`) -> DENIED.
10. Invalid type poisoning (`durationMinutes: "forever"` or `<= 0`) -> DENIED.
11. Immutable `createdAt` or `key` tampering on `update` -> DENIED.
12. Spoofed `serverUpdatedAt != request.time` -> DENIED.
