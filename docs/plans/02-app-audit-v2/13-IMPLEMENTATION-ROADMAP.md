# 13 — Phased Implementation Roadmap (Audit v2 — Revised)

> **Status**: **Revised per Principal Engineering Review** — **`A2-1a` Approved for Kickoff**; all subsequent phases (`A2-1b`–`A2-8c`) remain **Pending Gate Approval**.  
> **Execution Discipline**: One `phase-*` branch per sub-phase, atomic PRs, zero scope creep, mandatory staging/canary verification gates, explicit rollback triggers, and `CHANGELOG.md` + `14-PHASE-EXECUTION-LOG.md` updated on every completed sub-phase.

---

## 1. Standing Governance: Per-Phase Gates & Definition of Done

Every sub-phase (`A2-1a` through `A2-8c`) must satisfy all 5 gates before it is marked `Done` and before `A2-N+1` may begin:

1. **Definition of Done (DoD)**:
   - All targeted findings have code changes + dedicated regression tests + zero skipped tests.
   - Git diff reviewed; `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated.
   - CI green (`backend` ESLint + Jest on MongoDB 6.0 RS; `frontend` Jest + `calculations.spec.js` + `node frontend/scripts/tokens.js --check` + `lint-tones.js` + `lint-ratchet.js` + `testid-guard.js` + Playwright Canary where UI touched; D19 mobile cards `<= 768px`, D22 `[data-fs-theme]` attribute-existence selectors, and `verify-baseline-manifest.js` 334-PNG integrity preserved).
2. **Staging, Preview & Canary Procedure**:
   - Note: `.github/workflows/ci.yml:201-220` auto-deploys `main` directly via `npx vercel --prod` with no automated staging/canary pipeline.
   - Therefore, every sub-phase must be verified on its PR's **Vercel Preview deployment** against a non-production Atlas Replica Set before merging to `main`.
   - For behavior-changing or systemic phases (`A2-1a`, `A2-1c`, `A2-1d`, `A2-3`, `A2-4`, `A2-7b`), observe **Vercel Functions Logs** (filtered by `X-Request-Id` and `level >= 40`) post-merge and execute `vercel rollback` / `git revert` immediately if any rollback trigger fires.
3. **Rollback Triggers**:
   - Immediate rollback if 5xx error rate increases `> 1%` over baseline, auth 401/403 failure rate spikes `> 3%` on valid sessions, p95 API latency degrades `> 2x`, or any financial reconciliation assertion diverges by `> 1` piastre.
4. **User-Comms Plan (Behavior-Changing Releases)**:
   - Required in-app release note / banner prior to or alongside:
     - `A2-1a`: All delegated sessions (`isDelegatedSession`) can no longer modify profile/delegations/2FA or view owner audit logs; 2FA setup now requires password confirmation.
     - `A2-1d`: `.xlsx` export engine migrates from legacy `xlsx` to `exceljs` (sheet formatting/headers verified compatible).
     - `A2-3`: Corrected Net Worth, split shares, tax, and card balance calculations (Net Worth user-facing note published **when `USE_CANONICAL_NET_WORTH` is flipped to `true`** after the 7-day shadow-read window, alongside legacy-vs-corrected reconciliation notes where historical data was remediated).
5. **Phase-Exit Handoff Rule**:
   - `A2-N` is complete **only when** its production deployment is stable (canary passed, zero rollback triggers fired) and `A2-N+1` prerequisites are confirmed.

---

## 2. Roadmap Overview

| Sub-Phase | Branch Name | Focus Area | Targeted Findings | Approval Status |
| :---: | :--- | :--- | :--- | :---: |
| **`A2-1a`** | `phase-a2-1a-containment` | **Security Containment, Privacy Leak, 401 Deadlock & Minimal Observability/CI** | `AUD2-SEC-001`, `AUD2-SEC-003`, `AUD2-SEC-008`, `AUD2-SEC-010`, `AUD2-FE-001`, `AUD2-ERR-001`, min `AUD2-OBS-001..003`, min `AUD2-QA-006` | **Approved (Kickoff)** |
| **`A2-1b`** | `phase-a2-1b-idor-input-hardening` | **9-Module IDOR Normalization, Export & Input Hardening** | `AUD2-SEC-004`, `AUD2-SEC-005`, `AUD2-SEC-007`, `AUD2-SEC-009`, `AUD2-DB-020`, `AUD2-BE-007` | Pending Gate |
| **`A2-1c`** | `phase-a2-1c-soft-delete-hooks` | **Soft-Delete Leaks & Flagged Plugin Query Hooks** | `AUD2-DB-005` | Pending Gate |
| **`A2-1d`** | `phase-a2-1d-backend-cves-exceljs` | **Backend CVE Upgrades, Multer 400/413 & `xlsx -> exceljs` Migration** | `AUD2-SEC-002` (BE), `AUD2-BE-003` (Multer) | Pending Gate |
| **`A2-2`** | `phase-a2-2-transactions-idempotency` | **Transaction Safety, Per-User Ledger Lock & HTTP Idempotency** | `AUD2-TX-001..007`, `AUD2-TX-009..011`, `AUD2-FE-004` | Pending Gate |
| **`A2-4a`** | `phase-a2-4a-db-prep` | **DB Serverless Resilience & Non-Breaking Index Prep** *(pre-`A2-3`)* | `AUD2-DB-001..004`, `AUD2-DB-006`, `AUD2-DB-007` (adds), `AUD2-DB-014..017`, `AUD2-BE-001` | Pending Gate |
| **`A2-3`** | `phase-a2-3-financial-accuracy` | **Financial Calculations, CRUD Bridges, Net Worth Parity & Data Remediation** | `AUD2-FUNC-001..026`, `AUD2-TX-008`, `AUD2-DB-009`, `AUD2-BE-002`, `AUD2-BE-005` | Pending Gate |
| **`A2-4b`** | `phase-a2-4b-db-perf-piastres` | **Index Pruning, Piastre Backfill, N+1 Batching & Dashboard Summary API** | `AUD2-DB-007` (prune), `AUD2-DB-008`, `AUD2-DB-010..013`, `AUD2-DB-018..019`, `AUD2-DB-021`, `AUD2-BE-006` | Pending Gate |
| **`A2-1e`** | `phase-a2-1e-distributed-ratelimit` | **Distributed Rate Limiter (Mongoose TTL Store, post-`A2-4a`) & Global Limiter** | `AUD2-SEC-006` | Pending Gate |
| **`A2-5`** | `phase-a2-5-error-connectivity-fe` | **Unified Error Handling, Connection UX & Frontend Performance** | `AUD2-ERR-002..004`, `AUD2-ERR-006`, `AUD2-FE-002..003`, `AUD2-FE-005..006`, `AUD2-FUNC-027..028`, `AUD2-BE-003`, `AUD2-OBS-005` | Pending Gate |
| **`A2-6`** | `phase-a2-6-observability-qa` | **Full Observability, Backup Blob/Round-Trip, Real E2E & CI Gates** | `AUD2-OBS-001..004` (full), `AUD2-QA-001..006`, `AUD2-ERR-005` | Pending Gate |
| **`A2-7a`** | `phase-a2-7a-cleanup-decomposition` | **Service Extraction, Monolith Decomposition & Dead Code** | `AUD2-BE-004`, `AUD2-BE-008`, `AUD2-FE-007..008`, `FEAT2-012` | Pending Gate |
| **`A2-7b`** | `phase-a2-7b-cra-to-vite` | **Frontend CRA (`react-scripts`) → Vite Migration (FE CVEs)** | `AUD2-SEC-002` (FE) | Pending Gate |
| **`A2-8a`** | `phase-a2-8a-quick-wins` | **Product Quick Wins (Tax Summary UI, Sidebar, Privacy Mode, 404)** | `FEAT2-001..004` | Pending Gate |
| **`A2-8b`** | `phase-a2-8b-core-workflows` | **Expenditure Search/CSV Import & Historical Net Worth/Cash Flow** | `FEAT2-005`, `FEAT2-006` | Pending Gate |
| **`A2-8c`** | `phase-a2-8c-extended-product` | **Bridges/Multi-Bank, Notifications/Goals, Print, `Ctrl+K`, PWA** | `FEAT2-007..011` | Pending Gate |

> [!NOTE]
> **Fractional Real Estate Investments (`SAFE by Madinet Masr` & `Nawy Shares`)** has been extracted from Audit v2 into its own dedicated product initiative at [`docs/plans/03-fractional-real-estate/README.md`](../03-fractional-real-estate/README.md) (`INIT-03`). It requires its own PRD, partner/accounting spec, and hard-depends on `A2-2` and `A2-3` being **in production and stable**.

---

## 3. Detailed Sub-Phase Specifications

### Phase `A2-1a`: Containment, Privacy Leak, 401 Deadlock & Minimal Observability/CI (**APPROVED**)
- **Scope**: `AUD2-SEC-001`, `AUD2-SEC-003`, `AUD2-SEC-008`, `AUD2-SEC-010`, `AUD2-FE-001`, `AUD2-ERR-001`, minimal `AUD2-OBS-001..003` (auth/error paths), minimal `AUD2-QA-006` (CI backend lint + unit test + report-only `npm audit`).
- **Implementation Plan**:
  1. **Delegated Session Containment & 2FA Contract (`AUD2-SEC-001`)**: Audit all routes in `backend/routes/users.js`, `backend/routes/auth.js`, and `backend/routes/backup.js` and add `blockDelegatedSession` middleware in `backend/middleware/authorize.js` (`if (req.user?.isDelegatedSession) throw new ForbiddenError(...)` — blocking **all** delegated sessions, both `view_only` and `full_access`) on **mutation** routes (`PUT /api/users/profile`, `POST /api/users/delegations`, `PUT /api/users/delegations/:id/revoke`, `POST/DELETE` password/session/account-deletion mutations, all `/api/auth/2fa/*` endpoints) plus `GET /api/auth/audit-logs` and `backend/routes/backup.js` (full-account export/import), while **keeping read-only `GET /api/users/profile` and `GET /api/auth/me` accessible** so delegated sessions can load owner display preferences. Explicitly verify in `backend/middleware/auth.js` that delegated sessions never inherit an owner's `admin` role for `/api/admin/*`. Reject `POST /api/auth/2fa/setup` with `400` if `user.totpEnabled === true` (preventing silent overwrite of an active 2FA secret). In `POST /api/auth/2fa/verify-setup`, **verify current password BEFORE TOTP verification/timestep update** (so a wrong password never burns the valid 30s TOTP window), and store the pending TOTP secret server-side encrypted with `totpUtils.js` (`gcm:v1:<iv_hex>:<tag_hex>:<ciphertext_hex>`). Perform `/2fa/verify-setup` activation as a **single atomic `User.findOneAndUpdate`** filtering `{ _id, totpEnabled: { $ne: true }, pendingTotpSecret: { $ne: null }, pendingTotpExpiresAt: { $gt: now }, $or: [{ lastTotpTimestep: null }, { lastTotpTimestep: { $lt: matchedTimestep } }] }`, setting `{ totpEnabled: true, totpSecret: encryptedSecret, backupCodes: hashedBackupCodes, lastTotpTimestep: matchedTimestep }`, and `$unset`-ting `pendingTotpSecret` & `pendingTotpExpiresAt`. Enforce `select: false` on `totpSecret`, `pendingTotpSecret`, `pendingTotpExpiresAt`, `lastTotpTimestep`, and `backupCodes`; on `/2fa/disable`, atomically `$unset` `totpSecret`, `pendingTotpSecret`, `pendingTotpExpiresAt`, and `lastTotpTimestep` (alongside `totpEnabled: false`, `backupCodes: []`) so subsequent re-enrollment has no stale timestep collision; ensure `backend/utils/backupExporter.js` excludes all TOTP/replay fields from exports. **Coordinated Files (same PR)**: `backend/middleware/auth.js`, `backend/middleware/authorize.js`, `backend/models/AccountDelegation.js`, `backend/models/RefreshToken.js`, `backend/utils/tokenUtils.js`, `backend/utils/authHelpers.js`, `backend/routes/auth.js`, `backend/routes/users.js`, `backend/routes/backup.js`, `backend/server.js`, `backend/models/User.js`, `backend/validationSchemas/authSchemas.js`, `backend/scripts/disable-all-2fa.js` (clear `pendingTotpSecret`, `pendingTotpExpiresAt`, `lastTotpTimestep`), `frontend/src/pages/security/SecuritySettingsPage.js` (add current-password input to 2FA setup modal + delegated-session UI gating), `frontend/src/pages/profile/ProfilePage.js` (delegated-session UI gating for profile/delegation controls), `frontend/src/services/authService.js` (`verify2FASetup(code, password)`), and existing test suites (`authMiddleware.test.js`, `authSchemas.test.js`, `authHardening.test.js`, `disableAll2FA.test.js`, `accountDelegationApi.test.js`, `roleHierarchy.test.js`, plus frontend `SecuritySettingsPage` tests).
  2. **Refresh & Logout Hardening (`AUD2-SEC-003`, `AUD2-SEC-010`)**: Add indexed `familyId` (UUID) and `replacedByTokenHash` to `backend/models/RefreshToken.js`. On `POST /api/auth/logout`, **revoke the entire refresh token family** scoped strictly to `{ userId: req.user.id, familyId: token.familyId }` when `familyId` is present (and fall back to `{ userId: req.user.id, _id: token._id }` for legacy pre-migration tokens lacking `familyId` — never matching `familyId: null` across sessions/users), setting `rotatedAt: null` so previously rotated tokens (`RT1`) cannot mint access tokens after logout. Convert `POST /api/auth/refresh` rotation to atomic `RefreshToken.findOneAndUpdate({ tokenHash, revoked: false, expiresAt: { $gt: now } }, { $set: { revoked: true, rotatedAt: now } })`, creating `RT2` (inheriting `familyId`) **only after** `findOneAndUpdate` succeeds (and rolling back/revoking cleanly if `RefreshToken.create` throws). **Multi-tab grace semantics**: on a hit within the 10s `rotatedAt` window (`rotatedAt != null`), re-verify `user.isActive` / `passwordChangedAt` and issue a new access token without rotating a second competing refresh token; if replayed *after* the 10s grace window, revoke the entire `{ userId, familyId }` family. Validate `Origin` / `new URL(referer).origin` against `allowedOrigins` in production on `/refresh` and `/logout`:
     - **Absent-header rule**: Always reject mismatched `Origin`/`Referer` when present; in `NODE_ENV === 'production'`, require valid `Origin` or `Referer` whenever a `Cookie` header is sent.
     - **Vercel Preview & Split-Origin support**: Normalize `VERCEL_URL` / `VERCEL_BRANCH_URL` with `https://`, and restrict `ALLOWED_ORIGIN_PATTERNS` for split frontend/backend Vercel Preview deployments to **project-scoped regexes anchored at `^...$`** / exact preview hostnames (never wildcard `*.vercel.app`) in `backend/config/envValidator.js` and `backend/server.js`; enforce that at least one of `ALLOWED_ORIGINS` or `CLIENT_URL` is configured in production.
  3. **JWT & TOTP Crypto (`AUD2-SEC-008`)**: Pin `algorithms: ['HS256']` in `backend/middleware/auth.js`; upgrade `backend/utils/totpUtils.js` to `aes-256-gcm` with explicit serialization contract `gcm:v1:<iv_hex>:<tag_hex>:<ciphertext_hex>` and backwards-compatible legacy CBC (`<iv_hex>:<ciphertext_hex>`) decrypt fallback (covered by unit tests; `envValidator.js` already enforces 32-byte base64 `ENCRYPTION_KEY`), and enforce ±30s TOTP replay protection via a shared helper that passes a single `const nowSec = Math.floor(Date.now() / 1000)` to `speakeasy.totp.verifyDelta({ ..., time: nowSec })`, computes `matchedTimestep = Math.floor(nowSec / 30) + delta`, and runs an **atomic** `User.findOneAndUpdate({ _id, $or: [{ lastTotpTimestep: null }, { lastTotpTimestep: { $lt: matchedTimestep } }] }, { $set: { lastTotpTimestep: matchedTimestep } })` across **all 3 TOTP verification paths** (`/login/2fa`, `/2fa/verify-setup`, and `/2fa/disable`).
  4. **Cross-Account Stale Data Privacy Fix (`AUD2-FE-001`)**: Key `ProtectedRoute.js` subtree by `user?.id || 'anon'`; in `AuthContext.js` / `app:auth-change` listeners, clear `MFContext.priceCache` and sweep any user-scoped `localStorage`/`sessionStorage` draft/filter keys upon user ID transition (preserving device-scoped `fs-theme`).
  5. **401 Refresh Queue Deadlock Fix (`AUD2-ERR-001`)**: Store `{ resolve, reject }` in `apiClient.js` `refreshSubscribers`, reject all queued promises when `refreshAccessToken()` fails, and add a 10s `AbortController` timeout to `refreshAccessToken()`.
  6. **Minimal Observability & CI Gate (`AUD2-OBS-001..003`, `AUD2-QA-006`)**:
     - Add **synchronous stdout** `pino` logger (`backend/utils/logger.js` — explicitly **no** worker-thread `pino.transport(...)` which can hang Vercel serverless; verify `npm audit --omit=dev` confirms **0** new CVEs) with a cycle-safe (`WeakSet`) recursive redaction serializer (preserving `Error` `stack`/`statusCode`/`code` and skipping Mongoose doc getters/prototype properties) covering `authorization`, `cookie`, `password`, `token`, `refreshToken`, `secret`, `nationalId`, `amount`, `netPay`, `grossSalary`, `targetUserId` at any nesting depth (plus unit tests for circular/nested/`Error`/Mongoose inputs), and ban interpolating monetary amounts or entity names into log message strings. Keep `backend/utils/auditLogger.js` (`LoginAudit` DB collection) focused on user-facing security audit history while `pino` + `X-Request-Id` middleware in `backend/server.js` handles structured server/error telemetry.
     - Add ESLint 9 flat-config compatible plugins to `backend/package.json` `devDependencies` (never bundled into Vercel) + `backend/eslint.config.mjs`, set `fetch-depth: 0` in `.github/workflows/ci.yml` for `syntax-and-lint`, use `--diff-filter=ACMR` (excluding deleted files), handle merge commits on `push` to `main` (`github.event.before` vs `HEAD~1`), exit 0 cleanly when 0 backend `.js` files change, and wire a required **changed-files backend ESLint** (`--max-warnings=0`) + backend unit-test check into `.github/workflows/ci.yml` (expanding to full-repo backend ESLint in `A2-6`), plus `npm audit --omit=dev --audit-level=high` as **report-only** (`continue-on-error: true`, flipping to blocking after `A2-1d`).
- **Acceptance Criteria**:
  - **All** delegated sessions (`isDelegatedSession === true`) receive `403` on profile edit, delegation create/revoke, audit logs, and 2FA setup/verify/disable (explicit behavior change documented in user-comms).
  - `2fa/setup` rejects with `400` if `totpEnabled === true`; `2fa/verify-setup` rejects requests without valid current password or matching server-side pending secret.
  - Logged-out refresh token is rejected immediately (0s grace); concurrent multi-tab `/refresh` bursts succeed cleanly without false `401` logouts; Vercel Preview origin passes `/refresh` and `/logout` CSRF checks.
  - Switching accounts in UI immediately clears `MFContext.priceCache` + remounts contexts and never renders previous user's data.
  - 3 concurrent 401 requests when `/auth/refresh` fails (or times out) all reject cleanly with 0 hanging promises.
  - Every API response carries `X-Request-Id`; auth/error logs are structured JSON with zero redacted PII fields even when nested >1 level deep.
- **User-Comms**: Release note informing users that all delegated sessions are blocked from profile, delegation, audit-log, and 2FA management, and that 2FA setup requires current password confirmation.
- **Rollback Trigger**: Auth 401/403 failure rate spikes `> 3%` on valid primary sessions or 5xx rate `> 1%` during canary.

### Phase `A2-1b`: IDOR Normalization & Input Hardening
- **Scope**: `AUD2-SEC-004`, `AUD2-SEC-005`, `AUD2-SEC-007`, `AUD2-SEC-009`, `AUD2-DB-020`, `AUD2-BE-007`.
- **Plan**: Atomic `{ _id, user: req.effectiveUserId, deletedAt: null }` returning `404` across all 9 modules (`payrollService`, `ledgerService`, `budgets`, `categorizationRules`, `corporateActions`, `currency`, `mutualFundTrades`, `recurringSuggestions`, `admin`); fix `export.js` (`req.effectiveUserId`, `deletedAt: null`, CSV formula sanitization, Zod validation, `asyncHandler`); fix `categories.js` `escapeRegex`, `ruleEngine.js` timeout in `matchesRule`, shared `req.ip` helper, and `portfolio.js` `req.canModify`.

### Phase `A2-1c`: Soft-Delete Systemic Hardening (Feature-Flagged)
- **Scope**: `AUD2-DB-005`.
- **Plan**: Audit `backend/utils/softDeletePlugin.js`, `backend/models/*.js` plugin registrations, `updateOne`/`updateMany`/`bulkWrite` sites, and run a repo-wide grep for `\$lookup` and `\.aggregate\(` (covering `comprehensiveReportService.js`, `lendingService.js`, `portfolioService.js`, `admin.js`, `reports.js`, `taxSummaryReportService.js`, `lendingLoans.js`, `export.js`, `portfolio.js`). Patch all 6 verified leak sites (`payrollService`, `taxSimulationService`, `admin.js`, `cardPaymentBridge`, `seedTaxAndInsurance`, `export.js`). Add opt-out `pre(/^find|countDocuments|distinct/)` + `pre('aggregate')` (supporting `query.setOptions({ includeDeleted: true })` and `aggregate.option({ includeDeleted: true })`, and skipping `$geoNear`/`$indexStats`/`$facet` collisions) hooks in `softDeletePlugin.js` gated behind `ENABLE_SOFT_DELETE_HOOKS=true`. **Write/Restore/Unique-Index & Backup Safety Rules**:
  - (a) Hooks MUST skip injecting `deletedAt: null` whenever `'deletedAt' in this.getFilter()` (covering `.onlyDeleted()`, `{ deletedAt: { $ne: null } }`, and `POST /:id/restore` routes), or `this.getOptions().includeDeleted === true`;
  - (b) Audit all `findOneAndUpdate` / `findOneAndDelete` / `findOneAndReplace` callers (which `/^find/` matches) **and verify `updateOne`/`updateMany` sites for explicit `{ deletedAt: null }` guards** so restore/admin flows pass `{ includeDeleted: true }` or explicit `deletedAt` filters;
  - (c) Verify unique indexes on soft-deletable models (`Budget`, `Paycheck`, `Category`, `RebalancingTarget`, `ForexRateHistory`) use `partialFilterExpression: { deletedAt: null }` so soft-deleted records never block re-creation;
  - (d) `backend/utils/backupExporter.js` MUST pass `{ includeDeleted: true }` so Recycle Bin records & historical FKs are preserved in backups;
  - (e) `.populate()` calls referencing historical `Category`, `Person`, or `CreditCard` records on past transactions/reports MUST pass `{ options: { includeDeleted: true } }` so historical references do not resolve to `null`.
- **Acceptance Criteria**: All 6 identified leak sites return `deletedAt: null`, CI integration tests pass with `ENABLE_SOFT_DELETE_HOOKS=true` (including `softDeleteRecoveryApi.test.js`), `$lookup` pipelines & `.populate()` historical references remain intact, backup exports include soft-deleted docs, and Recycle Bin listing + `POST /:id/restore` pass.
- **Flag Removal Criteria**: Remove flag and make hooks unconditional after 7 days of clean preview/production operation with zero query regressions.

### Phase `A2-1d`: Backend Dependency CVEs, Multer 400/413 & `xlsx -> exceljs` Format Migration
- **Scope**: `AUD2-SEC-002` (Backend), `AUD2-BE-003` (Multer 400/413 handling in `errorHandler.js`).
- **Plan**: Pin explicit vetted target versions in `backend/package.json` (`mongoose@^8.25.0`, `zod@^4.6.6` — minor/patch bump within already-installed `zod@4.4.3`, `axios@^1.19.1` or `1.x` patched, `multer@^2.0.0`, `proxy-addr`, `jws`, `body-parser`, `follow-redirects`, `path-to-regexp` — verifying `multer@^2` `fileFilter`/stream/error contracts alongside `MulterError` 400/413 handling in `backend/middleware/errorHandler.js`); replace `xlsx@0.18.5` with `exceljs` in `backend/utils/backupExporter.js` and benchmark `exceljs` memory/buffer output & UTC date serialization on Vercel serverless (`routes/export.js` is CSV-only, `backup/import` is EJSON-only, and `backend/_seeders/` is untracked/gitignored).
- **Acceptance Criteria**: Round-trip tests read **tracked** legacy `.xlsx` fixtures committed under `backend/tests/fixtures/`, write new `.xlsx` exports via `exceljs`, and verify 100% sheet/cell/type/UTC-date parity + acceptable serverless memory/duration; flip CI `npm audit --omit=dev --audit-level=high` from report-only to **blocking** (`exit 0`).
- **User-Comms**: Document `.xlsx` export engine upgrade in release notes.

### Phase `A2-1e`: Distributed Rate Limiter *(Sequenced After `A2-4a`)*
- **Scope**: `AUD2-SEC-006`.
- **Prerequisite**: `A2-4a` (`connectDB()` middleware, `maxPoolSize`, and 503 resilience) in production, and MongoDB Node driver v6+ compatibility confirmed.
- **Plan**: Implement a lightweight **custom Mongoose TTL-backed rate-limit store** (avoiding third-party `rate-limit-mongo` driver-v6 breakage) reusing the existing Mongoose connection, backing `authRateLimiter`, `exportRateLimiter`, and a new baseline global API limiter (gated by `NODE_ENV === 'production'`), with `passOnStoreError: true` and `/api/health` explicitly exempted. Verify compatibility with `backend/tests/integration/exportRateLimiting.test.js` and persistence across simulated stateless restarts.

### Phase `A2-2`: Transaction Safety, Per-User Ledger Locking & HTTP Idempotency
- **Prerequisite**: Confirm replica-set test harness (`backend/tests/helpers/testDbReplSet.js` + MongoDB 6.0 RS in CI) is green; `A2-1a..e` in production.
- **Scope**: `AUD2-TX-001..007`, `AUD2-TX-009..011`, `AUD2-FE-004`.
- **Plan**:
  1. Audit and migrate tests using standalone `backend/tests/helpers/testDb.js` to `backend/tests/helpers/testDbReplSet.js` (sequential `--runInBand` in CI / shared `MONGO_URI` option so per-file `MongoMemoryReplSet` does not exhaust RAM or ports) before rewriting `executeInTransaction()` on `session.withTransaction()` (with `TransientTransactionError` / `UnknownTransactionCommitResult` retries and removing the silent non-tx fallback in production).
  2. Add per-user `ledgerVersion` `$inc` lock keyed on **`req.effectiveUserId`** (not `req.user.id`, supporting delegated sessions) at the start of every ledger transaction (`AUD2-TX-004`), **and acquire the same `User.ledgerVersion` `$inc` lock inside cron jobs** (`certificatePayoutJob.js`, `recurringJob.js`, `dailyMaintenanceJob.js`) when they mutate user ledgers. Expected throughput: personal-finance workload (`<= 5` concurrent writes/sec per user); `WriteConflict` retried automatically inside `withTransaction`. **Acceptance**: p95 latency `< 500ms` under 5 concurrent same-user ledger writes with exact final running balance.
  3. Wrap all multi-doc writes + bridges (`certificates`, `currency`, `golds`, `mutualFundTrades`, `tradeExecutionService`, `creditCards` tx/delete, `salaryProfiles`, `certificatePayoutJob`, `payRecurringBill`, and any ledger-mutating `corporateActions`/`debtPayoff`/`realEstates` paths) in `executeInTransaction()`. **Clean rollback criterion**: mid-bridge injected failures leave **0 orphaned documents** in any of the 5 asset modules, card payments, or certificate payouts, verified by post-failure DB assertions.
  4. **Enumerated Financial `POST` Endpoints Covered by `idempotencyMiddleware` (23 route groups — mounted *after* `validate(...)` on each route)**:
     1. `POST /api/expenditures` (plus `POST /api/expenditures/bulk-category`, `POST /api/expenditures/bulk-delete`, `POST /api/expenditures/bills`)
     2. `POST /api/expenditures/bills/:id/pay`
     3. `POST /api/paychecks`
     4. `POST /api/salary-profiles` (plus `POST /api/salary-profiles/update-from-history`, `POST /api/salary-profiles/add-component`)
     5. `POST /api/trades` *(mounted at `/api/trades` in `backend/server.js:69` -> `backend/routes/trade.js`)*
     6. `POST /api/golds`
     7. `POST /api/certificates`
     8. `POST /api/certificates/payout-due` *(user-authenticated trigger; cron/system path in `/api/jobs/daily-maintenance` uses DB-level `payoutKey` unique index instead)*
     9. `POST /api/certificates/:id/payout`
     10. `POST /api/certificates/:id/withdraw`
     11. `POST /api/currency`
     12. `POST /api/mutual-funds`
     13. `POST /api/credit-cards/transactions`
     14. `POST /api/credit-cards/payments`
     15. `POST /api/credit-cards/payments/full`
     16. `POST /api/credit-cards/payments/partial`
     17. `POST /api/lending/loans`
     18. `POST /api/lending/loans/:id/transactions`
     19. `POST /api/real-estates`
     20. `POST /api/corporate-actions`
     21. `POST /api/debt-payoff/plans`
     22. `POST /api/recurring-suggestions/:id/accept`
     23. `POST /api/lending/persons`
     *(Rollout Policy: `Idempotency-Key` header is **optional-but-enforced-when-present** on the backend so existing integration tests and API callers do not break; frontend `useSubmitGuard()` always sends a per-attempt UUID header.)*
  5. **`IdempotencyRecord` Spec**: Keyed on `{ user: req.effectiveUserId, key }` (unique index), TTL index `expireAfterSeconds: 86400` (24h), `state: 'in_progress' | 'completed'`, `lockedAt` (**stale-lock lease**: reclaim `in_progress` records older than `120s`, safely above `socketTimeoutMS` and `withTransaction` retry window), `requestHash` (SHA-256 of `{ method, originalUrl, validatedBody }` computed **after** `validate.js` Zod transforms). **Transaction-Boundary & Failure Semantics**: delete `in_progress` records immediately on 4xx validation or 5xx/aborted failures so clients are never trapped in `409`; normalize `responseBody` via `JSON.parse(JSON.stringify(...))` and persist `state: 'completed'` + `statusCode` + `responseBody` **inside the same `session.withTransaction()` as the financial mutation** (e.g., via `res.locals.completeIdempotency(session, statusCode, body)` or wrapping the transaction inside the idempotency coordinator), eliminating post-commit split-brain retries. Replay semantics: same key + same hash + `completed` → replay cached response (`Idempotent-Replayed: true`); same key + fresh `in_progress` (`< 120s`) → `409 Conflict`; same key + different hash → `422 Unprocessable Entity`. *(Note: `POST /api/budgets`, `POST /api/categories`, and `POST /api/expenditures/recurring` are excluded/covered by existing unique indexes unless added later.)*
  6. Frontend `useSubmitGuard()` (UUID `Idempotency-Key` + `isSubmitting` lock) on all 9 unguarded forms/modals (`AUD2-FE-004`).

### Phase `A2-4a`: DB Serverless Resilience & Non-Breaking Index Prep *(Pre-`A2-3`)*
- **Prerequisite**: `A2-2` in production and stable.
- **Scope**: `AUD2-DB-001..004`, `AUD2-DB-006`, `AUD2-DB-007` (additive compound indexes only), `AUD2-DB-014..017`, `AUD2-BE-001`.
- **Plan**:
  1. **Connection Pooling, Promise Caching & Timeout Rationale**:
     - `maxPoolSize`: `5` on Vercel serverless (assuming up to ~20 concurrent warm Lambda instances × 5 = 100 connections, safely within Atlas limits while unblocking `Promise.all` parallelism); `10` on standalone Node.
     - Explicit driver timeouts: `serverSelectionTimeoutMS: 5000`, `connectTimeoutMS: 5000`, `socketTimeoutMS: 20000`, `maxIdleTimeMS: 10000`.
     - Failure path: Cache singleton `connPromise` in `backend/config/db.js` (resetting to `null` on rejection or `disconnected`/`close`) to prevent cold-start connection storms; remove `process.exit(1)` inside `connectDB()` and make `backend/config/verifyTransactionSupport.js` non-fatal on transient startup errors; middleware catches connection failures and returns HTTP `503 { success: false, message: 'Database temporarily unavailable', statusCode: 503 }`; `/api/health` executes 2s `db.admin().ping()` and returns `503 { status: 'DOWN', db: 'disconnected', reason }` on failure.
  2. **Non-Breaking Additive Indexes & Migration Reconciliation**: Reconcile existing migration/backfill artifacts (`backend/scripts/backfillCurrencyPiastres.js`, `backfillExpenditureBalances.js`, `dedupeAndNormalizeBudgets.js`, `backend/migrations/20261015_210000_aud_perf_002_realign_expenditure_index.js`, `20261023_100000_aud_corr_008_unique_paycheck_index.js`). Add `Certificate` user index + `{ user, deletedAt, date }` compounds, TTL on `LoginAudit`, partial unique indexes (`partialFilterExpression: { deletedAt: null }`) on `ForexRateHistory` & `RebalancingTarget`, and `Budget` `syncIndexes` verification — ensuring heavy `A2-3` remediation queries run on indexed paths without timeouts.

### Phase `A2-3`: Financial Calculations, CRUD Bridges, Net Worth Parity & Data Remediation
- **Prerequisite**: **`A2-4a` in production and stable**.
- **Scope**: `AUD2-FUNC-001..026`, `AUD2-TX-008`, `AUD2-DB-009`, `AUD2-BE-002`, `AUD2-BE-005`.
- **Plan**:
  1. Fix all 26 confirmed functional defects (double stock split, 4 Net Worth formulas via canonical `netWorthService`, non-taxable salary tax, all 6 `incomeBridge` `sync*` functions, `creditCardService` payment allocations & GET-write removal, MF `Sell` & cost basis, XIRR salary cash exclusion, `comprehensiveReportService`, `rebalancingEngine`, `costBasisEngine`, `installmentAmortization`, `interestAccrual`, `reconciliationEngine`, `currencyUtils`, `insuranceCalculator`, `ledgerHelpers`, `statementCycle`, `debtPayoff`, `lendingService`, `payrollService`).
  2. **Mandatory Data Remediation & Reconciliation Plan**:
     - Idempotent dry-run + execute migration & reconciliation scripts (with pre-mutation backup snapshot + audit trail + rollback script) for:
       1. Double-applied stock split shares (`ratio²` detection & repair).
       2. Drifted `incomeBridge` running balances (chronological replay & verification).
       3. Mis-taxed historical paychecks (flagged for user review / optional recompute, never silently altering filed tax history without consent).
       4. Desynchronized credit card `paidAmount` & bank settlements.
       5. Historical Net Worth / XIRR recomputation (or explicit `"legacy value"` tag on pre-remediation snapshots).
     - **Shadow-Read Comparison Window (Feature-Flagged)**: Deploy canonical `netWorthService` behind `USE_CANONICAL_NET_WORTH=false` (matching `A2-1c`'s flag model) so `A2-3` can exit on schedule while running a 7-day parallel shadow-read comparison in prod, persisting `networth_shadow_divergence` counts & max `deltaPiastres` (without raw user balances) into a lightweight Mongo metric/audit collection alongside structured `pino` warnings before flipping `USE_CANONICAL_NET_WORTH=true`.
- **Named Regression Suites Required to Pass**: `frontend/tests/calculations.spec.js`, `salaryCalculator.test.js`, `taxCalculator.test.js`, `costBasisEngine.test.js`, `portfolioService.test.js`, `cardSettlementAtomicity.test.js`, `comprehensiveReport.test.js`, plus new `netWorthParity.test.js`, `splitParity.test.js`, `incomeBridgeSync.test.js`, and `dataRemediation.test.js`.

### Phase `A2-4b`: Index Pruning, Piastre Backfill, N+1 Batching & Dashboard Summary API
- **Prerequisite**: `A2-3` in production and stable (**`USE_CANONICAL_NET_WORTH=true` flipped and verified** so piastre backfill & dashboard aggregation target the canonical Net Worth model).
- **Scope**: `AUD2-DB-007` (pruning), `AUD2-DB-008`, `AUD2-DB-010..013`, `AUD2-DB-018..019`, `AUD2-DB-021`, `AUD2-BE-006`.
- **Plan**:
  1. **Index Pruning & Rollback**: Capture `EXPLAIN("executionStats")` before/after on top 10 query shapes; prune `Expenditure` redundant/non-sparse indexes with documented recreation script as rollback; clean up redundant single-field indexes on `Loan`/`Person`.
  2. **Piastre Backfill (`AUD2-DB-008`)**: Dual-write `*InPiastres` fields + idempotent dry-run backfill script + persistent shadow-read divergence metric (`|decimal*100 - piastres| > 0` alert) + rollback script; update `backend/utils/backupImporter.js` to compute missing `*InPiastres` fields on legacy EJSON/JSON backup imports.
  3. **N+1 & Dashboard Coordination**: Batch `creditCards` `/overall-summary` & `/utilization`, `comprehensiveReportService` budgets, `bulkWrite()` loops, `.lean()`/`.select()`, pagination caps, missing Zod `validate`, and **implement & test the backend `GET /api/dashboard/summary` endpoint** (frontend `useDashboardData.js` switches to consume it in `A2-5`).

### Phase `A2-5`: Unified Error Handling, Server Connection UX & Frontend Performance
- **Scope**: `AUD2-ERR-002..004`, `AUD2-ERR-006`, `AUD2-FE-002..003`, `AUD2-FE-005..006`, `AUD2-FUNC-027..028`, `AUD2-BE-003`, `AUD2-OBS-005`. *(Note: `AUD2-FE-001` & `AUD2-ERR-001` already resolved in `A2-1a`; `AUD2-ERR-005` moved to `A2-6`.)*
- **Plan**: Caller `AbortController` composition, `ApiError.category` taxonomy, `ConnectionContext` + persistent `ConnectionStatusBanner` (`/api/health` backoff probe + brief recovery notice), single-responsibility toast policy (0 double-toasts, `suppressToast: true` on 60s poll), route-level `ErrorBoundary` with `ChunkLoadError` handling, `errorHandler.js` 400/413 JSON/Multer/BSON fixes, `useDashboardData.js` consuming `A2-4`'s `/api/dashboard/summary`, memoized context values, removal of 6 artificial 300ms delays, and `formatCurrency` EGP fix.

### Phase `A2-6`: Full Observability, Backup Round-Trip & Test/CI Hardening
- **Scope**: Remaining `AUD2-OBS-001..004` (replace all 49 runtime `console.*` with `pino`, Mongoose lifecycle/slow-query telemetry, tx-abort metrics, scrub job/seeder PII), `AUD2-ERR-005` (`backupService.js` `FormData`/blob migration onto `apiClient`) paired with `AUD2-QA-002` (real MongoDB RS backup/restore round-trip test), `AUD2-QA-001` (slim real full-stack Playwright `tests/e2e/`), `AUD2-QA-003..006` (cron behavioral/idempotency tests, `fxService`/`reconciliationEngine` tests, Jest `--coverage` thresholds).

### Phase `A2-7a`: Architecture Cleanup & Monolith Decomposition
- **Scope**: `AUD2-BE-004`, `AUD2-BE-008`, `AUD2-FE-007..008`, `FEAT2-012`.
- **Plan**: Extract `authService`, `userDelegationService`, `assetLedgerService`; cascade-delete `AccountDelegation`; decompose top 800L+ frontend pages; remove verified dead code (`Navbar.js`, 4 unrouted pages); move `@testing-library/*` to `devDependencies`.

### Phase `A2-7b`: Frontend CRA (`react-scripts`) → Vite Migration
- **Scope**: `AUD2-SEC-002` (Frontend 90 transitive CVEs).
- **Plan**: Dedicated branch, preview/canary deploy, and rollback plan completely isolated from `A2-7a`. Must:
  1. Add an `env.js` shim migrating `process.env.REACT_APP_*` → `import.meta.env.VITE_*` (compatible with unit tests), and configure Vite `define` / `import.meta.env.MODE` compatibility so `chartTheme.js` (`process.env.NODE_ENV === 'test'`, `AGENTS.md` D22) never throws `ReferenceError: process is not defined` in browser builds.
  2. Configure `vite.config.js` dev server port (`3000`) & API proxy to stay aligned with backend CORS (`server.js`) and Playwright specs.
  3. Migrate `react-scripts test` to **Vitest** (or explicit Jest + `babel-plugin-transform-import-meta` / `env.js` Jest mock so `import.meta.env` does not throw `SyntaxError`) and replace `eslint-config-react-app` in `frontend/.eslintrc.json` (preserving `lint-ratchet.js` & CI `--max-warnings=0`).
  4. Update output directory `build/` → `dist/` in `.github/workflows/ci.yml` and `frontend/vercel.json`.
  5. Preserve all `AGENTS.md` frontend guardrails (`tokens.js --check`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, D19 mobile cards, D22 `[data-fs-theme]` selectors, and `verify-baseline-manifest.js` 334-PNG verification).

### Phase `A2-8a`, `A2-8b`, `A2-8c`: Product Enhancements (11 Items; `FEAT2-012` in `A2-7a`)
- **`A2-8a` (Quick Wins)**: `FEAT2-001..004` (Tax Summary UI, Sidebar & `FinStat` brand fix, Privacy Mode, Themed 404).
- **`A2-8b` (Core Workflows)**: `FEAT2-005` (Expenditure multi-facet search/filters + CSV import), `FEAT2-006` (Historical `NetWorthSnapshot` + 30/90-day Cash Flow Runway).
- **`A2-8c` (Extended Capabilities)**: `FEAT2-007..011` (Lending/RE bridges & multi-bank design, Due-Date Notifications & Goals — excluding Nawy Shares which moves to `INIT-03`, Print Stylesheets, `Ctrl+K`, PWA Phase 1 explicitly integrated with `A2-5`'s `ConnectionContext` for offline banner/reconnect coordination).
