# Phase `A2-1a` Implementation Plan — Containment, Privacy Leak, 401 Deadlock & Minimal Observability/CI

> **Branch**: `phase-a2-1a-containment`  
> **Target Findings**: `AUD2-SEC-001`, `AUD2-SEC-003`, `AUD2-SEC-008`, `AUD2-SEC-010`, `AUD2-FE-001`, `AUD2-ERR-001`, minimal `AUD2-OBS-001..003` (auth/error paths), minimal `AUD2-QA-006` (CI backend lint + unit tests + report-only `npm audit`)  
> **Status**: Drafted — Awaiting Plan Approval

---

## Goal Description

Phase `A2-1a` is the atomic security and privacy containment release for Audit v2. It closes the highest-severity authentication, privilege escalation, cross-account privacy, and token-refresh failure bugs in FinStat while introducing minimal request-level tracing (`pino` + `X-Request-Id`) and CI guardrails (changed-files backend ESLint + report-only `npm audit`) required to verify and monitor production rollouts safely.

Specifically, `A2-1a` resolves:
1. **Delegated Session Privilege Escalation & 2FA Takeover (`AUD2-SEC-001`)**: Blocks all delegated sessions (`req.user.isDelegatedSession === true`) from profile/delegation/2FA/backup mutations and owner audit logs, prevents delegated sessions from inheriting `admin` role in `tokenUtils.js` / `authorize.js`, moves pending 2FA setup secrets server-side (AES-256-GCM encrypted, 10-min TTL), and requires current password confirmation before activating 2FA (coordinated with `SecuritySettingsPage.js`).
2. **Refresh Token Family Revocation & CSRF Hardening (`AUD2-SEC-003`, `AUD2-SEC-010`)**: Introduces `familyId` on `RefreshToken` so `POST /api/auth/logout` revokes the entire session family (`rotatedAt: null`, 0s post-logout grace), makes `/refresh` rotation atomic while preserving a safe 10s read-only multi-tab grace window (no competing refresh cookie), and enforces `Origin`/`Referer` validation on `/refresh` & `/logout` (with project-scoped Vercel Preview support).
3. **JWT Algorithm Pinning & TOTP GCM + Replay Protection (`AUD2-SEC-008`)**: Pins `algorithms: ['HS256']` on `jwt.verify`, upgrades `totpUtils.js` to `aes-256-gcm` (`gcm:v1:<iv_hex>:<tag_hex>:<ciphertext_hex>`) with legacy CBC fallback, and adds atomic `lastTotpTimestep` replay protection across `/login/2fa`, `/2fa/verify-setup`, and `/2fa/disable`.
4. **Cross-Account Stale Data Privacy Fix (`AUD2-FE-001`)**: Keys `ProtectedRoute.js` by `user?.id || 'anon'` and sweeps `MFContext.priceCache` + user-scoped storage on `app:auth-change`.
5. **401 Refresh Queue Deadlock Fix (`AUD2-ERR-001`)**: Rejects all queued `refreshSubscribers` when `/auth/refresh` fails and adds a 10s `AbortController` timeout to `refreshAccessToken()`.
6. **Minimal Observability & CI Gate (`AUD2-OBS-001..003`, `AUD2-QA-006`)**: Adds synchronous stdout `pino` logger with cycle-safe recursive PII redaction, `X-Request-Id` middleware, `backend/eslint.config.mjs` + changed-files CI gate, and report-only `npm audit --omit=dev --audit-level=high`.

---

## User Review Required

> [!IMPORTANT]
> **Behavior-Changing Releases (User-Comms Required)**:
> 1. **All delegated sessions (`isDelegatedSession === true`, both `view_only` and `full_access`)** will now receive `403 Forbidden` on `PUT /api/users/profile`, `POST /api/users/delegations`, `PUT /api/users/delegations/:id/revoke`, `GET /api/auth/audit-logs`, `/api/auth/2fa/*`, and `/api/admin/backup/*`. Read-only `GET /api/users/profile` and `GET /api/auth/me` remain accessible so the UI loads display preferences cleanly.
> 2. **Delegated role clamping**: A `full_access` delegate switching into an `admin` account will have their delegated JWT role clamped to `'manager'` (never `'admin'`), blocking `/api/admin/*`.
> 3. **2FA Enrollment (`POST /api/auth/2fa/verify-setup`)**: Now requires the user's **current password** and validates against the server-side `pendingTotpSecret` (ignoring any client-supplied `secret`). `SecuritySettingsPage.js` is updated in the same PR.

> [!WARNING]
> **Production Env Var Requirement (`backend/config/envValidator.js`)**:
> In `NODE_ENV === 'production'`, `envValidator.js` will require at least one of `ALLOWED_ORIGINS` or `CLIENT_URL` to be configured so strict `Origin`/`Referer` checks on `/refresh` and `/logout` cannot accidentally lock out all users. For split frontend/backend Vercel Previews, configure `ALLOWED_ORIGIN_PATTERNS` as a project-scoped anchored regex (e.g., `^https://finstat-[a-z0-9-]+-mashrafm\.vercel\.app$`) — never wildcard `*.vercel.app`.

---

## Open Questions

None — all architectural questions were resolved across the roadmap review passes (`APPROVED WITH CHANGES`). Ready to execute upon plan approval.

---

## Proposed Changes

### Component 1: Backend Auth, Delegation & 2FA Models / Helpers

#### [MODIFY] `backend/models/User.js`
- Add 3 `select: false` fields for server-side pending 2FA setup & replay protection:
  - `pendingTotpSecret: { type: String, select: false }` (AES-256-GCM encrypted)
  - `pendingTotpExpiresAt: { type: Date, select: false }` (10-min TTL)
  - `lastTotpTimestep: { type: Number, default: null, select: false }`

#### [MODIFY] `backend/models/RefreshToken.js`
- Add `familyId: { type: String, default: null }`, `replacedByTokenHash: { type: String, default: null }`, `rotatedAt: { type: Date, default: null, index: true }` (revoked tokens with `rotatedAt: null` remain retained in MongoDB until `expiresAt` via the existing TTL index so replayed tokens cannot bypass family revocation), and delegation metadata fields:
  - `isDelegatedSession: { type: Boolean, default: false }`
  - `delegatedFrom: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }`
  - `delegationPermissions: { type: String, default: null }`
- Drop any single-field `index: true` from `userId` and add compound indexes `{ userId: 1, familyId: 1 }` and `{ familyId: 1, revoked: 1 }` (avoiding redundant single-field `userId` and `familyId` index duplication while matching revocation & rotation queries).

#### [MODIFY] `backend/utils/totpUtils.js`
- Upgrade `encryptSecret(plainSecret)` to `aes-256-gcm` with 12-byte random IV and explicit serialization format (`cipher.update()` -> `cipher.final()` -> `cipher.getAuthTag()`):
  `gcm:v1:<iv_hex>:<tag_hex>:<ciphertext_hex>`
- Upgrade `decryptSecret(encryptedSecret)` to detect `gcm:v1:` prefix (calling `decipher.setAuthTag(tag)` strictly **before** `decipher.update()` / `decipher.final()`), with backwards-compatible fallback for legacy `<iv_hex>:<ciphertext_hex>` `aes-256-cbc` values — both modes using the identical 32-byte key derivation `Buffer.from(process.env.ENCRYPTION_KEY, 'base64')` (already enforced by `envValidator.js:16-23`) with a defensive `key.length === 32` runtime check; return `null` cleanly on malformed/tampered ciphertexts without throwing uncaught crypto errors.
- Export `verifyCodeWithTimestep(secret, code, nowSec = Math.floor(Date.now() / 1000))` passing `time: nowSec` to `speakeasy.totp.verifyDelta({ secret, encoding: 'base32', token, window: 1, time: nowSec })`, explicitly guarding `if (!result || typeof result.delta !== 'number') return { valid: false, matchedTimestep: null };` before returning `{ valid: true, matchedTimestep: Math.floor(nowSec / 30) + result.delta }` (eliminating 30s clock-boundary drift and avoiding `TypeError` on failed codes). Keep `verifyCode(secret, code)` exported for backward compatibility.

#### [MODIFY] `backend/utils/tokenUtils.js`
- In `generateAccessToken(user, delegationMeta = null)`: clamp delegated session role so an `admin` owner never grants `'admin'` role to a delegated session (`isViewOnly ? 'viewer' : (delegationMeta?.delegatedFrom && user.role === 'admin' ? 'manager' : (user.role || 'viewer'))`), and explicitly serialize `isDelegatedSession: Boolean(delegationMeta?.delegatedFrom)`, `delegatedFrom: delegationMeta?.delegatedFrom || null`, and `delegationPermissions: delegationMeta?.permissions || null` into the JWT payload alongside `id` and the clamped `role`.
- Add `generateTokenFamilyId()` (`crypto.randomUUID()`).
- Explicitly sign tokens with `{ algorithm: 'HS256', expiresIn: ... }`.

#### [MODIFY] `backend/middleware/auth.js`
- Pin `jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] })`.
- Guard against delegated sessions ever carrying `role === 'admin'` (`if (req.user.isDelegatedSession && req.user.role === 'admin') req.user.role = 'manager';`).

#### [MODIFY] `backend/middleware/authorize.js`
- Export `blockDelegatedSession` middleware (preserving default export `authorize` so existing `const authorize = require('../middleware/authorize')` imports keep working without churn):
  ```js
  const blockDelegatedSession = (req, res, next) => {
    if (req.user?.isDelegatedSession) {
      return res.status(403).json({
        success: false,
        message: 'Delegated sessions cannot perform account security or profile mutations',
        msg: 'Delegated sessions cannot perform account security or profile mutations',
      });
    }
    next();
  };
  authorize.blockDelegatedSession = blockDelegatedSession;
  authorize.authorize = authorize;
  module.exports = authorize;
  ```
- Also reject `req.user.isDelegatedSession === true` inside `authorize` uniformly whenever `'admin'` is evaluated in `roles` (handling both `authorize('admin')` string and `authorize(['admin'])` array signatures), **and** mount `router.use(blockDelegatedSession)` at the root of `backend/routes/admin.js` immediately after `auth` so zero administrative endpoints are reachable by any delegated session regardless of sub-route authorization helpers.

---

### Component 2: Backend Auth, Users, Backup Routes & Validation Schemas

#### [MODIFY] `backend/validationSchemas/authSchemas.js`
- Update `verifySetupSchema` to require `password` (`z.string().min(1)` — without `.trim()` or arbitrary regex restrictions so all valid password characters are accepted) and `code` (`z.string().trim().length(6)`) under `.strict()`, while allowing `secret: z.string().optional()` for transition compatibility (strictly ignored by the controller, which always reads `pendingTotpSecret` from MongoDB).

#### [NEW] `backend/utils/originValidator.js`, [MODIFY] `backend/routes/auth.js`
1. **Shared Origin Allowlist & CSRF Middleware (`originValidator.js` + `verifyRefreshOrigin`)**:
   - Extract a shared origin-validation helper in `backend/utils/originValidator.js` used by **both** `cors(...)` in `backend/server.js` and `verifyRefreshOrigin` in `backend/routes/auth.js` (so preflight `OPTIONS` and `POST /refresh`/`/logout` never drift).
   - **CORS vs. CSRF distinction**: `originValidator.corsOptions` (mounted in `backend/server.js` via `app.use(cors(originValidator.corsOptions))`, preserving `credentials: true`, methods `GET,POST,PUT,DELETE,PATCH,OPTIONS`, and headers `Content-Type,Authorization,x-auth-token,X-Request-Id`) passes `!origin` (`origin === undefined`) through `callback(null, true)` for non-browser/server-to-server/same-origin requests, whereas `verifyRefreshOrigin` in `NODE_ENV === 'production'` strictly rejects missing `Origin`/`Referer` whenever `req.cookies?.refreshToken` (or `refreshToken=` in `req.headers.cookie`) is present — avoiding false rejections from unrelated analytics/CDN cookies.
   - Parse `origin` header (or `new URL(referer).origin` safely inside `try/catch`); explicitly reject `origin === 'null'` (sandboxed iframes / `file://`), `file://` schemes, or malformed `Referer` URIs, and compare origins case-insensitively (`origin.toLowerCase()`).
   - Build allowed origins from `ALLOWED_ORIGINS` (splitting comma-separated entries via `split(',').map(s => s.trim()).filter(Boolean)` first), `CLIENT_URL` (prepending `https://` if `!/^https?:\/\//i.test(entry.trim())` before calling `new URL(entry).origin`, and stripping trailing slashes via `.replace(/\/+$/, '')` so schemeless entries or trailing slashes never throw `ERR_INVALID_URL` or cause false `403`s), `['http://localhost:3000', 'http://127.0.0.1:3000']` automatically in `NODE_ENV !== 'production'` (preserving `server.js:36-40` local dev behavior), normalized `https://${VERCEL_URL}` / `https://${VERCEL_BRANCH_URL}` (when `VERCEL_ENV === 'preview'`), and anchored `^...$` regexes from `ALLOWED_ORIGIN_PATTERNS` (logging a warning and rejecting any unanchored pattern or broad host wildcards like `.*`, `.+`, or `*.vercel.app`).
   - Reject mismatched `Origin`/`Referer` whenever present (logging structured rejection diagnostics — `method`, `path`, `reason`, `origin`, `refererOrigin` — when returning `403`); in `NODE_ENV === 'production'`, require valid `Origin` or `Referer` whenever `req.cookies?.refreshToken` is present (in `NODE_ENV !== 'production'`, including `NODE_ENV === 'test'`, missing `Origin`/`Referer` headers are tolerated so headless integration tests continue to pass).
2. **JWT Algorithm Pinning** on `POST /login/2fa` (`jwt.verify(tempToken, process.env.JWT_SECRET, { algorithms: ['HS256'] })`).
3. **Atomic TOTP vs. Backup-Code Branching** in `POST /login/2fa` (and `/2fa/disable`):
   - Fetch user with `.select('+totpSecret +backupCodes +lastTotpTimestep')`.
   - **If `backupCode` is provided**: Do **not** run TOTP timestep checks or mutate `lastTotpTimestep`; verify hash match and consume atomically via `User.findOneAndUpdate({ _id: user._id, backupCodes: matchedHash }, { $pull: { backupCodes: matchedHash } })` (rejecting with `401` if `null` to prevent concurrent replay).
   - **If `code` (6-digit TOTP) is provided**: Call `verifyCodeWithTimestep`, then atomic `User.findOneAndUpdate({ _id: user._id, $or: [{ lastTotpTimestep: { $exists: false } }, { lastTotpTimestep: null }, { lastTotpTimestep: { $lt: matchedTimestep } }] }, { $set: { lastTotpTimestep: matchedTimestep } })`. Reject with `401` if `null` (replayed code).
4. **`POST /2fa/setup`**: Add `blockDelegatedSession`; reject with `400` if `user.totpEnabled === true`; persist `pendingTotpSecret = encryptSecret(secret)` and `pendingTotpExpiresAt = new Date(Date.now() + 10 * 60 * 1000)` on `User`.
5. **`POST /2fa/verify-setup`**: Add `blockDelegatedSession`; fetch user with `+password +pendingTotpSecret +pendingTotpExpiresAt +lastTotpTimestep`; guard `!user || !user.password` (returning `401 Unauthorized` cleanly rather than throwing in `bcrypt`) and **verify `bcrypt.compare(password, user.password)` FIRST** (before TOTP check); decrypt `user.pendingTotpSecret` and explicitly guard `if (!plainSecret)` returning `400 Bad Request` (`'Invalid or expired 2FA setup session. Please re-enable 2FA.'`) before calling `verifyCodeWithTimestep`; generate 10 `plainBackupCodes` & `hashedBackupCodes` via `generateBackupCodes(10)`; run **single atomic `User.findOneAndUpdate`** filtering `{ _id, totpEnabled: { $ne: true }, pendingTotpSecret: user.pendingTotpSecret, pendingTotpExpiresAt: { $gt: now }, $or: [{ lastTotpTimestep: { $exists: false } }, { lastTotpTimestep: null }, { lastTotpTimestep: { $lt: matchedTimestep } }] }`, setting `{ totpEnabled: true, totpSecret: user.pendingTotpSecret, backupCodes: hashedBackupCodes, lastTotpTimestep: matchedTimestep }`, and `$unset: { pendingTotpSecret: 1, pendingTotpExpiresAt: 1 }`. If `0` documents match, inspect state to return an actionable `400`/`401` (expired pending secret vs. already enabled vs. replayed timestep), and on success return `backupCodes: plainBackupCodes` in the response body.
6. **`POST /2fa/disable`**: Add `blockDelegatedSession`; if disabling by TOTP `code`, verify with atomic `lastTotpTimestep` check; atomically `$set: { totpEnabled: false, backupCodes: [] }` + `$unset: { totpSecret: 1, pendingTotpSecret: 1, pendingTotpExpiresAt: 1, lastTotpTimestep: 1 }`.
7. **`GET /audit-logs`**: Add `blockDelegatedSession`.
8. **`POST /login` & `POST /login/2fa`**: Assign `familyId: generateTokenFamilyId()` when creating `RefreshToken`, explicitly setting `isDelegatedSession: false, delegatedFrom: null, delegationPermissions: null`.
9. **`POST /refresh`**:
   - Atomic `RefreshToken.findOneAndUpdate({ tokenHash: incomingHash, revoked: false, expiresAt: { $gt: now } }, { $set: { revoked: true, rotatedAt: now } })`.
   - If matched: fetch `user`; compute `const familyId = tokenRecord.familyId || generateTokenFamilyId();` (migrating any legacy pre-migration token without `familyId` into a new token family); reconstruct `delegationMeta` if `tokenRecord.isDelegatedSession` is `true` (`{ delegatedFrom: tokenRecord.delegatedFrom, permissions: tokenRecord.delegationPermissions }`) so delegated refresh tokens **never** drop `isDelegatedSession` or escalate back to owner/admin; create `RT2` with `familyId` + delegation metadata (if `RefreshToken.create` throws, restore `RT1` via `RefreshToken.updateOne({ _id: tokenRecord._id }, { $set: { revoked: false, rotatedAt: null } })` so the session is not bricked, and rethrow); update `RT1.replacedByTokenHash = rt2Hash`; set cookie & return `{ success: true, token, user }` (ensuring `user` reflects consistent clamped role & `isDelegatedSession`).
   - If not matched: fetch existing token record (`await RefreshToken.findOne({ tokenHash: incomingHash })`); **immediately guard `if (!tokenRecord)`** (`res.clearCookie('refreshToken', getClearCookieOptions()); throw new UnauthorizedError('Invalid or expired refresh token');`) so tampered or TTL-evicted tokens never throw a `TypeError` (500). If `revoked && rotatedAt && (Date.now() - rotatedAt.getTime() < 10000)` (10s multi-tab grace window), re-verify `user` exists and return new access token **explicitly omitting `Set-Cookie`** (neither setting nor clearing the cookie so Tab A's `RT2` cookie is not overwritten); otherwise revoke entire `{ userId, familyId }` family with `{ $set: { revoked: true, rotatedAt: null } }` (falling back to `{ userId, _id }` for legacy tokens without `familyId`) so sibling tokens cannot use the 10s grace window post-compromise, and return `401`.
10. **`POST /logout`**:
    - Replace strict `auth` middleware with a dedicated `extractOptionalUser` helper that catches `jwt.TokenExpiredError` and `jwt.JsonWebTokenError` (setting `req.user = null` instead of bubbling to `errorHandler`), falling back to resolving `userId` and `familyId` directly from the `RefreshToken` document when `req.user` is absent or expired.
    - **Idempotency & Resilience**: Call `res.clearCookie('refreshToken', getClearCookieOptions())` (matching `getCookieOptions()`: `httpOnly`, `secure`, `sameSite`, `path: '/'`, omitting deprecated `maxAge`) **before** any async database revocation call so the client cookie is cleared even if MongoDB experiences transient downtime. If neither access token nor `refreshToken` cookie is present (or the DB record was already TTL-deleted), return `200 { success: true, message: 'Logged out successfully' }`. Otherwise revoke the entire family (`{ userId, familyId: token.familyId }` when `familyId` exists, else `{ userId, _id: token._id }`) with `{ $set: { revoked: true, rotatedAt: null } }` (0s post-logout grace).
11. **Delegated Role & Flag Consistency (`GET /me`)**:
    - Ensure `GET /api/auth/me` propagates `isDelegatedSession: Boolean(req.user?.isDelegatedSession)` and clamps `role` to `req.user.role` when delegated so the frontend UI never sees an unclamped `'admin'` role.

#### [MODIFY] `backend/routes/users.js`
- Mount `blockDelegatedSession` on:
  - `PUT /profile`
  - `POST /delegations`
  - `PUT /delegations/:id/revoke`
- Keep `GET /profile` working cleanly for primary sessions; in `GET /switchable-accounts`, when `req.user.isDelegatedSession === true`, filter returned accounts strictly to `req.user.delegatedFrom` (the primary account owner) so the UI cannot display or attempt invalid target switches; **and guard `POST /switch-account` against delegation hopping/chaining**: `if (req.user.isDelegatedSession) { if (!targetUserId || String(targetUserId) !== String(req.user.delegatedFrom)) return res.status(403)... }` (allowing only switching back to the active primary `delegatedFrom` account via `switchBackToPrimary()`, and verifying the target account exists and is active). When switching back to `delegatedFrom`, explicitly mint fresh tokens with the owner's un-clamped native role and `isDelegatedSession: false, delegatedFrom: null, delegationPermissions: null`. Ensure `POST /switch-account` returns the clamped `role` (`admin -> manager` when delegated) and `isDelegatedSession` flag consistently in its response `user` object.

#### [MODIFY] `backend/routes/backup.js`, `backend/utils/backupExporter.js`, & `backend/utils/backupImporter.js`
- Mount `blockDelegatedSession` on all `/api/admin/backup/*` routes.
- In `backupExporter.js` **and** `backupImporter.js`, strip `totpSecret`, `pendingTotpSecret`, `pendingTotpExpiresAt`, `lastTotpTimestep`, and `backupCodes` from `users` documents **and explicitly force `totpEnabled: false`** so pre-fix backup archives cannot re-inject old secrets or lock out restored users with `totpEnabled: true` and no secret. Update `backupExportImport.test.js` (and `backend/tests/helpers/authFixtures.js` if applicable) to assert 2FA secrets are omitted and `totpEnabled` is `false`.

#### [MODIFY] `backend/scripts/disable-all-2fa.js`
- Also clear `pendingTotpSecret`, `pendingTotpExpiresAt`, `lastTotpTimestep` during emergency reset and check `pendingTotpSecret` in `has2FAActive`.

---

### Component 3: Minimal Observability, Env Validation & CI Gate

#### [MODIFY] `backend/package.json`, `backend/package-lock.json`, & [NEW] `backend/utils/logger.js`
- Add `pino` to `dependencies` and `globals` alongside existing `"eslint": "^9.32.0"` in `devDependencies` in `backend/package.json`, and regenerate `backend/package-lock.json` via `npm install` (so `npm ci` in CI succeeds; verify `npm audit --omit=dev` adds **0** new CVEs).
- Synchronous stdout JSON logger (no worker-thread transports; `level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info')`).
- Cycle-safe (`WeakSet`) recursive redaction helper `redactSensitive(obj)` that first converts Mongoose documents (`if (obj && typeof obj.toObject === 'function') obj = obj.toObject({ virtuals: false });`) to avoid internal Mongoose getters/circular `schema`/`collection` loops, preserves `Error` (`name`, `message`, `stack`, `statusCode`, `code`), and redacts keys matching `authorization`, `cookie`, `password`, `token`, `refreshToken`, `secret`, `pendingTotpSecret`, `nationalId`, `amount`, `netPay`, `grossSalary`, `targetUserId` at arbitrary nesting depth.

#### [MODIFY] `backend/config/envValidator.js`
- Add optional `ALLOWED_ORIGINS`, `CLIENT_URL`, `ALLOWED_ORIGIN_PATTERNS` validation:
  - In `NODE_ENV === 'production'`, require at least one of `ALLOWED_ORIGINS` or `CLIENT_URL` with an explicit diagnostic fatal error message naming `ALLOWED_ORIGINS` and `CLIENT_URL` so missing-env boot failures are immediately actionable.
  - If `ALLOWED_ORIGIN_PATTERNS` is set, validate each regex compiles, is anchored (`^...$`), and rejects broad host wildcards (`.*`, `.+`, or bare `*.vercel.app`).

#### [MODIFY] `backend/server.js` & `backend/middleware/errorHandler.js`
- Add `X-Request-Id` middleware at the top of `server.js`: reads valid incoming `x-request-id` (max 128 safe chars) or generates `crypto.randomUUID()`, attaches `req.requestId`, echoes `res.setHeader('X-Request-Id', req.requestId)`, and logs auth/error request summaries via `logger`. Verify `cookieParser()` remains mounted **before** `originValidator` / route mounts so `req.cookies` is reliably populated when `verifyRefreshOrigin` checks for `refreshToken`.
- Update `errorHandler.js` to log unhandled 500s via `logger.error({ requestId: req.requestId, method: req.method, path: req.path, err })` and include `requestId` in error response JSON.

#### [NEW] `backend/eslint.config.mjs` & [MODIFY] `.github/workflows/ci.yml`
- Add ESLint 9 flat config `backend/eslint.config.mjs` (using built-in ESLint 9 rules + `globals` in `devDependencies`, zero incompatible legacy plugins).
- Update `.github/workflows/ci.yml`:
  - Set `fetch-depth: 0` on `syntax-and-lint` checkout.
  - Add changed-files backend ESLint step inside `working-directory: backend` using `git diff --relative --diff-filter=ACMR --name-only ... -- '*.js' '*.mjs'` (comparing `origin/${{ github.base_ref }}...HEAD` on `pull_request` vs. `${{ github.event.before }}...HEAD` or `HEAD~1...HEAD` on `push`, guarding `0000...` / missing `HEAD~1`), exiting `0` cleanly when 0 backend `.js`/`.mjs` files changed, and running `npx eslint --max-warnings=0`.
  - Add **report-only** (`continue-on-error: true`) `npm audit --omit=dev --audit-level=high` step in `backend-tests` (annotated to flip to blocking in `A2-1d`).

---

### Component 4: Frontend Security, Privacy & 401 Deadlock Fixes

#### [MODIFY] `frontend/src/services/apiClient.js`
- Add a 10s `AbortController` timeout to `refreshAccessToken()`, guaranteeing `clearTimeout(timeoutId)` runs inside a `finally` block regardless of success, error, or timeout (preventing dangling Jest worker timers).
- Change `refreshSubscribers` to store `{ resolve, reject }` entries, explicitly guard `if (endpoint.includes('/auth/refresh') || endpoint.includes('/auth/logout') || options._retry)` before enqueuing refresh subscribers or calling `refreshAccessToken()` (preventing cyclic 401 refresh loops on `/auth/refresh` or `/auth/logout`), and reset `isRefreshing = false` inside a guaranteed `finally` block:
  - On refresh success: call `resolve(newToken)` for each subscriber, and ensure every queued subscriber sets `_retry: true` and updates its `Authorization: Bearer <newToken>` header **before** resubmitting `request(endpoint, { ...options, _retry: true })` (preventing secondary refresh storms if the new token is subsequently rejected).
  - On refresh failure (`catch (refreshErr)`): reset `isRefreshing = false` synchronously (and in a guaranteed `finally` block) **before** draining `const subscribers = refreshSubscribers; refreshSubscribers = [];` and calling `reject(refreshError)` (with `const refreshError = Object.assign(new ApiError(userFriendlyMessage, 401, data), { isRefreshFailure: true })`) for every queued subscriber **and throwing `refreshError` directly from the primary initiator's 401 handler** (never leaving the original in-flight request hanging), and ensure `app:auth-change` (`{ detail: { user: null } }`) is dispatched so `AuthContext` clears state and evicts routes immediately.

#### [MODIFY] `frontend/src/components/ProtectedRoute.js`, `AuthContext.js`, & `MFContext.js`
- In `ProtectedRoute.js`: read `user` from `useAuth()` (`AuthContext.js` hydrates `user` & `token` synchronously from `localStorage` with no async loading flicker) and key the provider/outlet subtree by `key={user?.id || user?._id || 'anon'}` (verified in `App.js:113-118` that only `ToastProvider`, `AuthProvider`, and `ThemeProvider` sit above `ProtectedRoute` — zero domain data contexts sit upstream).
- In `MFContext.js`: register `app:auth-change` listener (or export `clearMFPriceCache()`) clearing `priceCache` on every user change/logout.
- In `AuthContext.js`: expose `isDelegatedSession: Boolean(user?.isDelegatedSession)` in the context value object alongside `user` and `token`, and extend its existing `app:auth-change` `useEffect` listener (lines 129–143, which already resets `setUser(null); setToken(null)` when `event.detail.user === null`) to also clear `MFContext` cache and sweep any user-scoped `sessionStorage` keys upon user ID transition / logout (preserving device-scoped `fs-theme` in `localStorage`).

#### [MODIFY] `frontend/src/services/authService.js`, `SecuritySettingsPage.js`, & `ProfilePage.js`
- `authService.js`: Update `verify2FASetup(code, password, options = {})` to POST `{ code, password }`.
- `SecuritySettingsPage.js`:
  - Add required current-password input (`id="security-verify-password"`, `data-testid="security-verify-password"`) inside the 2FA setup verification modal (preserving all existing `data-testid` and `aria-label` attributes; using `.fs-input` / `.fs-field` / `.security-modal-field` tokenized CSS classes).
  - Read `isDelegatedSession` from `useAuth()`; disable 2FA setup/disable buttons and hide audit-log fetch with a clear notice when `isDelegatedSession === true`.
- `ProfilePage.js`:
  - Read `isDelegatedSession` from `useAuth()`; render profile fields read-only and disable Save with an inline notice when `isDelegatedSession === true`.

---

## Verification Plan

### Automated Tests

1. **Backend Unit & Integration Tests** (in `backend/`, updating existing `{ secret, code }` 2FA fixtures in `authSchemas.test.js`, `authHardening.test.js`, & `backend/tests/helpers/authFixtures.js` — and checking `backend/scripts/migrateAdminUser.js` — to `{ code, password }`, adding `POST /logout` with expired/absent token verification in `authHardening.test.js`, and adding delegated `/refresh` clamping & `switch-account` hopping tests in `accountDelegationApi.test.js`):
   ```powershell
   npx jest --runInBand tests/unit/middleware/authMiddleware.test.js tests/unit/validation/authSchemas.test.js tests/unit/disableAll2FA.test.js tests/unit/totpUtils.test.js tests/unit/logger.test.js
   npx jest --runInBand tests/integration/authHardening.test.js tests/integration/accountDelegationApi.test.js tests/integration/roleHierarchy.test.js tests/integration/backupExportImport.test.js
   ```

2. **Frontend Unit & Component Tests + Design Guardrails** (in `frontend/`, updating `SecuritySettingsPage.test.js` for `{ code, password }` & delegated-session gating):
   ```powershell
   npx jest --runInBand src/services/apiClient.test.js src/context/AuthContext.test.js src/context/MFContext.test.js src/components/ProtectedRoute.test.js src/pages/security/SecuritySettingsPage.test.js src/pages/profile/ProfilePage.test.js
   npx eslint src/services/apiClient.js src/services/authService.js src/context/AuthContext.js src/context/MFContext.js src/components/ProtectedRoute.js src/pages/security/SecuritySettingsPage.js src/pages/profile/ProfilePage.js --max-warnings=0
   node scripts/tokens.js --check
   node scripts/lint-tones.js
   node scripts/lint-ratchet.js
   node scripts/testid-guard.js
   npx stylelint "src/**/*.css"
   ```

3. **Backend ESLint & Dependency Audit** (in `backend/`):
   ```powershell
   npx eslint eslint.config.mjs middleware/auth.js middleware/authorize.js middleware/errorHandler.js models/User.js models/RefreshToken.js routes/auth.js routes/users.js routes/backup.js utils/totpUtils.js utils/tokenUtils.js utils/logger.js utils/backupExporter.js validationSchemas/authSchemas.js config/envValidator.js scripts/disable-all-2fa.js server.js --max-warnings=0
   npm audit --omit=dev
   ```

### Manual Verification (PR Preview Checklist)
0. **Pre-Deploy Env Check**: Confirm `CLIENT_URL` or `ALLOWED_ORIGINS` is populated in Vercel Production environment settings before merging `A2-1a` so `envValidator.js` boots cleanly.
1. **Delegated Session Flow**: Switch into a delegated account via `AccountSwitcher` → verify Dashboard immediately displays the delegated account's data, `GET /profile` renders read-only, and Security/2FA controls are gated.
2. **2FA Enrollment Flow**: On a primary account, open Security Settings → Enable 2FA → enter 6-digit code + current password → verify backup codes modal opens and 2FA activates; confirm wrong password shows error without burning the 30s TOTP window.
3. **Logout & Multi-Tab Refresh**: Open 2 tabs, trigger refresh, verify both stay logged in; click Logout in Tab 1, verify refresh cookie is invalidated immediately (0s grace).
4. **Traceability**: Inspect `/api/*` response headers in DevTools Network tab to confirm `X-Request-Id` is returned.
