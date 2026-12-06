# Audit v2 — Phase Execution Log

This log records execution milestones, verification results, and branch/PR metadata for each phase of `docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md`.

---

## Phase `A2-1c` — Soft-Delete Systemic Hardening (Feature-Flagged)

- **Date**: 2026-12-06
- **Branch**: `phase-a2-1c-soft-delete-hardening`
- **Plan**: [`docs/plans/02-app-audit-v2/plans/A2-1c-soft-delete-hardening-plan.md`](./plans/A2-1c-soft-delete-hardening-plan.md)
- **Status**: Implemented & Verified Locally (pending merge / push)

### Scope Delivered
1. **Explicit Leak Fixes (`AUD2-DB-005`)**: Patched `payrollService.js` (`resolveInsuranceConfig`), `taxSimulationService.js`, `admin.js` (4 `SocialInsurance` endpoints), `cardPaymentBridge.js` (transaction & payment idempotency lookups), and `seedTaxAndInsurance.js` unconditionally with `deletedAt: null` (plus `user: null` on global `SocialInsurance` lookups).
2. **Feature-Flagged `softDeletePlugin.js` & `envValidator.js`**: Added `withDeleted()`, `hasDeletedAtCondition()` (handling nested `$and`/`$or`/`$nor` and `deletedAt !== undefined`), `pre(/^(find|countDocuments|distinct)/)`, and `pre('aggregate')` (coalescing stage-0 `$match` and respecting `$geoNear`/`$indexStats`/`$search`) gated behind `ENABLE_SOFT_DELETE_HOOKS=true`.
3. **Historical `.populate()` & Upsert-Revive Safeguards**: Added `options: { includeDeleted: true }` to `debtPayoff.js`, `lendingLoans.js`, `lendingService.js`, and `payrollService.js` (`getPaycheckById`), and `includeDeleted: true` to `socialInsurance.js` (`POST /`).

### Verification Results (Local)
- **Backend ESLint 9 (`npx eslint --max-warnings=0`)**: Passed with **0 errors, 0 warnings** across all 13 touched and new backend files (plus `dataIntegrityAndSoftDelete.test.js` and `lendingLoansApi.test.js`).
- **Backend Jest (`ENABLE_SOFT_DELETE_HOOKS=true`, 14 suites)**:
  - **9 suites passed** in initial 14-suite run (`softDeletePlugin`, `softDeleteRecoveryApi`, `backupExportImport`, `taxSimulationApi`, `adminApi`, `cardPaymentBridge`, `debtPayoffOptimization`, `portfolioApi`, `reportsApi`).
  - **4/4 updated existing suites passed** after adding `.withDeleted()` to soft-delete DB assertions (`dataIntegrityAndSoftDelete`, `paychecksApi`, `lendingLoansApi`, `payrollService`).
  - **`softDeleteHardening.test.js`**: Passed (**1/1 suite, 5/5 tests**) under `ENABLE_SOFT_DELETE_HOOKS=true`.
- **Backend Jest (`ENABLE_SOFT_DELETE_HOOKS=false`)**: `softDeletePlugin.test.js` + `softDeleteHardening.test.js` passed (**2/2 suites, 10/10 tests**).

---

## Phase `A2-1b` — IDOR Normalization & Input Hardening

- **Date**: 2026-12-06
- **Branch**: `phase-a2-1b-idor-input-hardening`
- **Plan**: [`docs/plans/02-app-audit-v2/plans/A2-1b-idor-input-hardening-plan.md`](./plans/A2-1b-idor-input-hardening-plan.md)
- **Status**: Implemented & Verified Locally (pending merge / push)

### Scope Delivered
1. **9-Module Multi-Tenant IDOR Normalization & Atomic Updates (`AUD2-SEC-004`, `AUD2-DB-020`)**:
   - Normalized single-record mutation queries to atomic `{ _id, user: effectiveUserId, deletedAt: null }` returning `404 Not Found` across `payrollService.js`, `ledgerService.js`, `budgets.js`, `categorizationRules.js`, `corporateActions.js`, `currency.js`, `mutualFundTrades.js`, `recurringSuggestions.js`, and `admin.js` (removing cross-tenant `403` existence oracles and unscoped `findByIdAndUpdate` / `findByIdAndDelete` calls).
2. **Data Export Hardening (`AUD2-SEC-005`)**:
   - Created `backend/validationSchemas/exportSchemas.js` (strict ISO-8601 calendar validation and guarded numeric date/year range refinements).
   - Updated `backend/routes/export.js` to query `req.effectiveUserId || req.user.id`, filter `deletedAt: null`, neutralize CSV Formula Injection (CWE-1236) via `router.escapeCsvValue` (preserving numeric primitives), read validated query params via `getValidated(req, 'query')`, and route pre-header errors through `errorHandler`.
3. **RegExp / ReDoS, Shared Client IP & Portfolio Cache RBAC (`AUD2-SEC-007`, `AUD2-SEC-009`, `AUD2-BE-007`)**:
   - Escaped category names with `escapeRegex` in `categories.js`.
   - Enforced a 50ms `vm.Script` timeout and 500-char pattern cap inside `ruleEngine.js` `matchesRule()` (preserving `'i'` case-insensitivity).
   - Replaced 4 duplicate `x-forwarded-for`-trusting `getClientIp` helpers (`auth.js`, `users.js`, `admin.js`, `backup.js`) with a shared `req.ip` helper in `requestHelpers.js`.
   - Enforced `req.canModify` on `POST /api/portfolio/clear-cache`.

### Verification Results (Local)
- **Backend ESLint 9 (`npx eslint --max-warnings=0`)**: Passed with **0 errors, 0 warnings** across all 24 touched and new backend files.
- **Backend Jest (`--runInBand`, 22 targeted suites)**:
  - 19 suites passed in the initial 22-suite run (`ruleEngine`, `ruleEngineSecurity`, `ledgerService`, `roleHierarchy`, `adminApi`, `budgetsApi`, `corporateActionsApi`, `mutualFundApi`, `recurringSuggestionsApi`, `expenditureApi`, `expenditureLedger`, `deferredIDORDefense`, `exportRateLimiting`, `exportStreamingBehavior`, `categoriesApi`, `categorizationRulesApi`, `currencyApi`, `portfolioApi`, plus `paychecksApi`).
  - Re-ran the 3 remaining/updated suites after final fixture & ESLint fixes: `inputAndExportHardening.test.js` + `payrollService.test.js` + `paychecksApi.test.js` (**3/3 suites, 52/52 tests passed**), and `idorAndExportHardening.test.js` (**1/1 suite, 5/5 tests passed**).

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
