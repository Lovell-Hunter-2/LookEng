# Security Specification — LookEng Firebase Rules (Phase 0)

## 1. Data Invariants
1. **Default-Deny Catch-All**: Every path not explicitly matched under `/databases/{database}/documents` is denied for read and write.
2. **Email-Verified Identity & Ownership**: Every write requires `request.auth != null && request.auth.token.email_verified == true`. User subcollections (`/users/{uid}/...`) require `request.auth.uid == uid` (and for private content like `vocab`, `favorites`, `history`, `lists`, `learningDays`, `progress`, `settings`, ONLY the owner can read — not even Admins can inspect personal lookup history or vocabulary!).
3. **PII Isolation**: User email is isolated in `/users/{uid}/private/info`, strictly readable only by the owner (`uid == request.auth.uid`) or verified Admins (`isAdmin()`).
4. **Privilege Escalation Prevention**: Users creating `/users/{uid}` must set `role == 'user'` and `accountStatus == 'active'`; only verified Admins can change `role` or `accountStatus`, and nobody can overwrite `/admins/{uid}` unless already a verified Admin. Protected Super Admins (`ngominhthuanbg1612007@gmail.com`, `taikhoanphubg4@gmail.com`) cannot be deleted or demoted from `/admins/{uid}` via client rules.
5. **Path Variable & String Bounds**: Every single-document ID (`uid`, `docId`, `sessionId`, `logId`, `errorId`) must match `^[a-zA-Z0-9_\-]+$` and `.size() <= 128`. Every string field enforces explicit `.size() <= MAX`.
6. **Temporal Integrity & Immutability**: `createdAt == request.time` on create; `updatedAt == request.time` on update; `uid` and `createdAt` are immutable across updates.
7. **Privacy-Compliant Tracking**: `activitySessions` strictly rejects unknown keys (no `word`, `query`, `term`, `storyTitle`, or arbitrary payloads) and enforces `expiresAtMs <= request.time.toMillis() + 7 days`.
8. **Immutable Audit Logs**: `adminLogs` can only be created by verified Admins (`actorUid == request.auth.uid`) and cannot be updated or deleted by any client.

## 2. The "Dirty Dozen" Attack Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Unauthenticated read on `/users/u1` or `/admins/u1`.
2. **Unverified Email Spoof**: User with `email: "taikhoanphubg4@gmail.com"` and `email_verified: false` reading `/adminLogs/log1` or writing `/admins/u2`.
3. **Cross-Tenant Profile Read (PII Leak)**: Signed-in user `u2` reading `/users/u1/private/info`.
4. **Cross-Tenant Private History Read by Admin**: Even an Admin attempting to read `/users/u1/history/h1` or `/users/u1/vocab/v1`.
5. **Self-Role Escalation on Create**: User `u2` creating `/users/u2` with `role: "super_admin"` or `accountStatus: "locked"`.
6. **Self-Role Escalation on Update (Ghost/Protected Key)**: User `u2` updating `/users/u2` with `affectedKeys: ['role']` -> `"admin"`.
7. **Shadow Field Injection**: User `u1` creating `/users/u1/vocab/v1` with extra ghost field `isAdminBypass: true`.
8. **ID Poisoning**: Creating `/users/u1/vocab/<200-char-invalid-chars$$$>` with oversized or invalid characters.
9. **Client Timestamp Forgery**: Creating `/users/u1` with a backdated client timestamp instead of `request.time`.
10. **Privacy Violation in Activity Session**: Creating `/activitySessions/s1` containing a prohibited `searchedWord: "hello"` field or `activeSeconds: 99999999`.
11. **Query Scraping Without Owner Filter**: Listing `/activitySessions` as regular user `u2` without `where('uid', '==', 'u2')`.
12. **Audit Log Tampering / Protected Admin Deletion**: Non-admin creating `/adminLogs/l1`, or any client attempting `update`/`delete` on `/adminLogs/l1`, or deleting a protected Super Admin from `/admins/{uid}`.
