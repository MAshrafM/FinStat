# Audit v2 — Phase Execution Log

This log records execution milestones, verification results, and branch/PR metadata for each phase of `docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md`.

---

## Phase `A2-1a` — Immediate Security, Token Family & Error-Boundary Containment

- **Date**: 2026-12-06
- **Branch**: `phase-a2-1a-containment`
- **Plan**: [`docs/plans/02-app-audit-v2/plans/A2-1a-containment-plan.md`](./plans/A2-1a-containment-plan.md)
- **Status**: Implemented & Verified Locally (pending PR / CI merge)

### Scope Delivered
1. **Component 1 — Models, Crypto, JWT & Middleware**:
   - `backend/models/User.js`: Added `pendingTotpSecret`, `pendingTotpExpiresAt`, `lastTotpTimestep` (`select: false`).
   - `backend/models/RefreshToken.js`: Added `familyId`, `replacedByTokenHash`, `rotatedAt`, `isDelegatedSession`, `delegatedFrom`, `delegationPermissions`, and compound indexes `{ userId: 1, familyId: 1 }` and `{ familyId: 1, revoked: 1 }`.
   - `backend/utils/totpUtils.js`: Upgraded `encryptSecret` to `aes-256-gcm` (`gcm:v1:<iv>:<tag>:<ciphertext>`), backwards-compatible `aes-256-cbc` decryption in `decryptSecret`, defensive 32-byte key check, and `verifyCodeWithTimestep`.
   - `backend/utils/tokenUtils.js`: Clamped delegated `admin -> manager`, explicitly serialized `isDelegatedSession`/`delegatedFrom`/`delegationPermissions`, pinned `HS256`, and added `generateTokenFamilyId()`.
   - `backend/middleware/auth.js` & `backend/middleware/authorize.js`: Pinned `algorithms: ['HS256']`, exported `blockDelegatedSession`, and rejected delegated sessions on `'admin'` role checks.
2. **Component 2 — Auth, Users, Admin, Backup & Emergency Script Hardening**:
   - `backend/validationSchemas/authSchemas.js` & `backend/routes/auth.js`: Server-side 2FA setup + password-verified `verify-setup`, atomic monotonic TOTP replay protection, atomic backup-code `$pull`, atomic refresh rotation with 10s read-only multi-tab grace (no `Set-Cookie`), 0s post-logout family revocation, idempotent `/logout` tolerating expired access JWTs, and shared `originValidator` CSRF middleware.
   - `backend/routes/users.js`, `backend/routes/admin.js`, `backend/routes/backup.js`: Blocked delegated sessions on profile/2FA/audit/delegation/admin/backup routes, filtered `GET /switchable-accounts` when delegated, and prevented delegation hopping in `POST /switch-account`.
   - `backend/utils/backupExporter.js`, `backend/utils/backupImporter.js`, `backend/scripts/disable-all-2fa.js`: Stripped all 2FA secrets and forced `totpEnabled: false` across export/import; updated emergency reset script to clear pending 2FA fields.
3. **Component 3 — Minimal Observability, Env Validation & CI Gate**:
   - `backend/utils/logger.js`: Synchronous Pino JSON logger with cycle-safe, Mongoose-safe recursive `redactSensitive()`.
   - `backend/utils/originValidator.js` & `backend/config/envValidator.js`: Shared CORS/CSRF allowlist with comma-splitting, schemeless URL normalization, Vercel preview support, anchored regex validation, and production env enforcement.
   - `backend/server.js` & `backend/middleware/errorHandler.js`: `X-Request-Id` middleware, structured logging, and `requestId` in error responses.
   - `backend/eslint.config.mjs` & `.github/workflows/ci.yml`: ESLint 9 flat config + changed-files CI gate (`--max-warnings=0`) + report-only `npm audit --omit=dev --audit-level=high`.
4. **Component 4 — Frontend Containment & UI Updates**:
   - `frontend/src/services/apiClient.js`: 10s `AbortController` refresh timeout, `{ resolve, reject }` subscriber draining on refresh failure, primary initiator error propagation, and `/auth/logout` loop guard.
   - `frontend/src/components/ProtectedRoute.js`, `AuthContext.js`, `MFContext.js`: User-keyed provider remounting, `clearMFPriceCache()`, and user-scoped `sessionStorage` sweep preserving `fs-theme`.
   - `frontend/src/services/authService.js`, `SecuritySettingsPage.js`, `ProfilePage.js`: Updated `verify2FASetup(code, password)`, added `security-verify-password` modal input, and added delegated-session UI guards/notices.

### Verification Results (Local)
- **Backend ESLint 9 (`npx eslint --max-warnings=0`)**: Passed with 0 errors, 0 warnings across all 22 touched/new backend `.js`/`.mjs` files.
- **Backend Jest (`--runInBand`)**: **4/4 suites passed, 59/59 tests passed** (`securityContainment.test.js`, `authContainment.test.js`, `authHardening.test.js`, `backupExportImport.test.js`).
- **Frontend Jest**: **1/1 suite passed, 3/3 tests passed** (`apiClientContainment.test.js`).
- **Frontend ESLint & Token Check (`node scripts/tokens.js --check`)**: Passed with 0 errors and 0 drift across all 4 themes (`dark`, `light`, `blue-glass`, `green-glass`).
