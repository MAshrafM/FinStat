# Phase 3b (`W3b`) — Multi-Bank UI, Flag-Gated Read Paths, Maintenance Write-Freeze & 8-Point Recovery Verification

| Field | Value |
|---|---|
| **Title** | Phase 3b (`W3b`): Tenant-Flag Read-Path Cutover (`netWorthService` & `cashFlowRunwayService`), `MAINTENANCE_READ_ONLY` Write-Freeze Gate, `/accounts` Management UI & Form Account Pickers, and 8-Point Financial Recovery Verification Suite |
| **Issue / ticket** | `AUDIT-V3-W3B` (Parent: `AUDIT-V3-MASTER` `v1.3.3` Approved; depends on `AUDIT-V3-W3A` Completed at `main@143b449`) |
| **Baseline Commit SHA** | `main@78724f0` |
| **Tier / Size / Confidence** | **T2** *(with T3-grade `MAINTENANCE_READ_ONLY` write-freeze + 8-point recovery verification gate per Master Plan `v1.3.3`)* / **L** (5 isolated units `U1`–`U5` on `phase-a3-3b-multi-bank-ui-cutover`) / **High** |
| **Tier reason and exclusion checks** | Wires tenant-flag-gated financial read paths in `netWorthService.js` and `cashFlowRunwayService.js`, introduces global `MAINTENANCE_READ_ONLY=true` write-freeze middleware across HTTP mutations, both Vercel cron jobs, statement imports, webhooks, and maintenance scripts, ships the `/accounts` management UI + `AccountSelector`/Expenditure form account pickers, and adds the automated 8-point Financial Recovery Verification Suite + Atlas **M0 Free** live cutover runbook. Touches financial read paths and security/ops freeze middleware (exceeds T0/T1 limits; Risk `K1` High). Zero new npm dependencies; zero changes to existing `data-testid`/`aria-label` attributes. |
| **Plan version** | `v0.2` |
| **Date** | `2026-12-16` |
| **Status** | `Completed` |
| **Author** | Antigravity AI Agent |

### Change Log

| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| `v0.1` | 2026-12-16 | Initial governed sub-plan for `W3b` derived from approved Master Action Plan `v1.3.3`, verified Research Checkpoint on `main@143b449`, and confirmed Atlas **M0 Free** tier | Lock exact read-path cutover semantics, `MAINTENANCE_READ_ONLY` write-freeze coverage, `/accounts` UI & picker contracts, and 8-point recovery verification before code changes | n/a |
| `v0.2` | 2026-12-16 | Applied `/review-plan` Round 1 findings: (1) `MAJOR-1`: removed auth login/refresh exemption from `MAINTENANCE_READ_ONLY` so ALL mutating HTTP routes return `503` (0 DB mutations including `RefreshToken`/`LoginAudit`; admins use pre-issued JWT or `/api/health`); (2) `MAJOR-2`: mandated mounting `maintenanceWriteFreezeMiddleware` **before** rate-limiting middleware AND short-circuiting `mongooseRateLimitStore.js` DB writes when `isMaintenanceReadOnly()` is `true`; (3) `MINOR-1`: explicitly stated `ACCOUNT_TYPE_TO_BUCKET` (`Bank`→`bank`, `Cash`→`cash`, `Prepaid`/`EWallet`→`prepaid`) in `getTenantLiquidBalancesInPiastres`; (4) `MINOR-2`: explicitly documented standard `<Loading>` indicator and `app:toast` error handling on `AccountsPage.js` initial fetch. | Resolve both MAJOR & both MINOR review findings prior to execution | n/a |

---

## 1. Summary

- **Problem / context:** Phase 3a (`W3a`, merged at `main@143b449`) delivered the `BankAccount` model, `/api/bank-accounts` CRUD API, single choke-point dual-write (`applyAccountDeltas`), locked ledger-replay migration (`migrateMultiBankAccounts.js`), cross-version EJSON backup support, and tenant-scoped `User.featureFlags.multiBankLiquidBalanceEnabled` (`default: false`). However:
  1. `backend/services/netWorthService.js:103-105` and `backend/services/cashFlowRunwayService.js:52-89` still read liquid balances solely from the latest `Expenditure` row regardless of the tenant flag.
  2. There is no `MAINTENANCE_READ_ONLY=true` write-freeze middleware/guard yet across mutating HTTP routes, Vercel cron jobs (`backend/routes/jobs.js:12-31`), statement imports, webhooks, and maintenance scripts — required to guarantee `RPO = 0` during the Atlas **M0 Free** write-frozen `mongodump` cutover window.
  3. Users have no `/accounts` UI to manage individual bank accounts, prepaid cards, and e-wallets, nor account pickers in `ExpenditureForm.js` / `AccountSelector.js` to tag transactions and execute Bank→Bank transfers (`CIB` → `NBE`).
- **Goal:** Ship flag-gated `BankAccount` read paths in `netWorthService.js` & `cashFlowRunwayService.js` (0-piastre difference vs. legacy once backfilled), enforce `MAINTENANCE_READ_ONLY=true` across every write path (`503` + zero DB mutations), deliver the accessible Dark-Graphite `/accounts` management page + upgraded `AccountSelector.js` & Expenditure form pickers (with Privacy Mode, D19 mobile cards, and real-`apiClient` RTL + `jest-axe` tests), and pass the automated **8-point Financial Recovery Verification Suite** (`T6b`) + Atlas **M0 Free** live cutover runbook.
- **Non-goals:** Multi-currency native `BankAccount` (`R17`), `Savings` account type (dropped in ADR-02), Phase 4 analytics/TWR/FIRE (`W4`), Phase 5 stock trends (`W5`), automated unprompted production Atlas mutations (live M0 Free cutover executes interactively with maintainer go-ahead using the verified runbook).
- **Reversibility:** Two-way door for code & flag: `User.featureFlags.multiBankLiquidBalanceEnabled` remains `false` by default; any tenant can roll back to legacy 3-bucket reads via `PUT /api/admin/users/:userId/feature-flags` (`≤15s`, zero redeploy, dual-write continues). `MAINTENANCE_READ_ONLY` defaults to `false`.
- **Baseline (`main@143b449`):**
  - `backend/services/netWorthService.js:103-105`: reads `resolveLiquidBalanceInPiastres(latestExpenditure, 'bank' | 'cash' | 'prepaid')`.
  - `backend/services/cashFlowRunwayService.js:52-89`: reads `latestExp.runningBalances.{bank,cash,prepaid}` (`bankP + cashP + prepaidP`).
  - `backend/routes/jobs.js:12-31`: `GET /api/jobs/daily-maintenance` and `GET /api/jobs/forex-revaluation` execute unconditionally with `cronAuth`.
  - `frontend/src/components/common/AccountSelector.js:1-76`: hardcoded `SOURCE_OPTIONS` (`Bank`, `Cash`) and `DESTINATION_OPTIONS` (`Bank`, `Cash`, `Prepaid`).
  - `frontend/src/components/Sidebar.js:35-48`: `Daily Spending` hub has 8 links; `/accounts` is not yet registered in `Sidebar.js` or `App.js`.
  - Production Atlas tier confirmed by maintainer: **`M0 Free`** (write-frozen `mongodump --archive --gzip` without `--oplog`/`--oplogReplay`; DB users/roles/IP rules provisioned separately on restore).

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance Criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R6b-1** | Shall | *(U1 — Flag-Gated Liquid Read Paths)* `backend/services/netWorthService.js` and `backend/services/cashFlowRunwayService.js` shall check `isMultiBankEnabled(userId)`: when `true` and active `BankAccount` docs exist, sum `BankAccount.currentBalanceInPiastres` by `legacyBucket` (`bank`, `cash`, `prepaid`) across all non-deleted accounts (including `isArchived: true` accounts that retain non-zero balances, preserving 0-piastre bucket parity); when `false` (or `0` accounts), read the legacy 3-bucket `Expenditure` columns unchanged. Expose `liquidAccountsBreakdown` (optional additive array of active accounts) in `computeCanonicalNetWorth` when enabled. | **Given** a backfilled tenant with 0-piastre per-bucket parity, **When** `computeCanonicalNetWorth` and `getCashFlowRunway` run with `flag = false` vs. `flag = true`, **Then** `totalLiquidAssetsInPiastres`, `netWorthInPiastres`, and `startingLiquidCashInPiastres` match to the exact piastre (`0` drift); **And** toggling the flag back to `false` reverts read source within `≤15s` without redeploy. | **Must** |
| **R6b-2** | Shall | *(U2 — Continuous Maintenance Write-Freeze Gate)* Add `backend/middleware/maintenanceMode.js` (`isMaintenanceReadOnly()`, Express middleware mounted **before** all DB-backed rate limiters returning `503` with `{ success: false, code: 'MAINTENANCE_READ_ONLY', message }` on **all** mutating HTTP methods `POST`/`PUT`/`PATCH`/`DELETE` — including `/api/auth/login` and `/api/auth/refresh`, with admins using pre-issued JWTs or `GET /api/health` during the freeze), short-circuit `mongooseRateLimitStore.js` DB upserts when `isMaintenanceReadOnly()` is `true`, AND guard **all non-HTTP write paths**: both Vercel cron jobs (`/api/jobs/daily-maintenance`, `/api/jobs/forex-revaluation`), `statementImportService.commitStatementImport`, webhooks, and `migrateMultiBankAccounts.js` CLI / maintenance scripts (allowing explicit `--allow-during-freeze` flag only for the controlled backfill script). | **Given** `MAINTENANCE_READ_ONLY=true`, **When** requests hit any mutating HTTP route (`POST /api/expenditures`, `POST /api/bank-accounts`, `PUT /api/bank-accounts/:id`, `POST /api/auth/login`, `POST /api/expenditures/import/commit`), both Vercel cron routes (`/api/jobs/daily-maintenance`, `/api/jobs/forex-revaluation`), `mongooseRateLimitStore`, and maintenance script entrypoints without `--allow-during-freeze`, **Then** every write path rejects cleanly with `503` (or non-zero exit) and performs **0 database mutations across all collections** (including `RefreshToken`, `LoginAudit`, and `RateLimitEntry`). | **Must** |
| **R6b-3** | Story | *(U3 — `/accounts` Management Page & Sidebar Navigation)* As a user, I want a dedicated `/accounts` page in the `Daily Spending` hub so that I can view, create, edit, set default, archive, and safely delete my Bank, Cash, Prepaid, and E-Wallet accounts with full Privacy Mode and mobile responsiveness. | **Given** an authenticated user navigating to `/accounts`, **When** creating/editing/promoting/archiving/deleting accounts across all 4 types (`Bank`, `Cash`, `Prepaid`, `EWallet`), **Then** balances render in `IBM Plex Mono` with `.fs-privacy-mask`, all action buttons use canonical `.fs-btn` classes, delete/archive actions gate behind `ConfirmModal` (surfacing the `400` non-zero balance / sole-default guard message cleanly via `app:toast`), Viewers see read-only UI (no mutation buttons), mobile (`≤768px`) renders D19 stacked cards with `0px` horizontal overflow at `390px`, and `jest-axe` reports `0` critical/serious violations. | **Must** |
| **R6b-4** | Story | *(U4 — Upgraded `AccountSelector` & Expenditure Form Pickers)* As a user, I want to pick specific named accounts (e.g. `CIB Checking`, `NBE Savings`, `Telda`, `Vodafone Cash`) when logging expenditures or transfers so that each account's balance stays accurate and I can execute Bank→Bank transfers directly from the form. | **Given** a user with multiple `BankAccount` docs opening `AddExpenditurePage` / `EditExpenditurePage` / `ExpenditureForm`, **When** selecting a named account for an expense/top-up or selecting distinct `CIB Checking` → `NBE Savings` for a transfer, **Then** the request payload submits `bankAccountId` (and `toBankAccountId` for transfers) plus the corresponding `paymentMethod`/`fromAccount`/`toAccount`, persists accurately, and `AccountSelector.js` remains 100% backward-compatible when `accounts` is omitted (all existing `AccountSelector.test.js` & bridge tests pass). | **Must** |
| **R6b-5** | Shall | *(U5 — 8-Point Financial Recovery Verification Suite & M0 Free Cutover Runbook)* Build `backend/tests/integration/multiBankRecoverySuite.test.js` (`T6b`) and `docs/operations/MULTI_BANK_CUTOVER_RUNBOOK.md` covering: (1) `MAINTENANCE_READ_ONLY=true` blocking all HTTP/cron/import/script write paths (0 DB mutations); (2) write-frozen EJSON/`mongodump` backup + restore onto a scratch RS with separate least-privilege DB user/role & reconnect verification; (3) measured end-to-end restore RTO (`≤ 30 min` gate); (4) all **8 recovery checks** (collection doc counts, `expenditures` SHA-256 checksum, `BankAccount` balances, 0 orphaned `bankAccountId`/`toBankAccountId` refs, 0-piastre per-bucket parity, canonical Net Worth baseline match before/after restore, pre-Phase-3 & post-rollback EJSON round-trips, `/api/health` + authenticated `/api/dashboard/summary` smoke). | **Given** a production-representative seeded RS database, **When** running `multiBankRecoverySuite.test.js`, **Then** all 8 recovery checks + `MAINTENANCE_READ_ONLY` freeze verification + measured RTO pass deterministically with 0-piastre drift. | **Must** |
| **R11-W3b** | Shall | *(U5 — Standards, Accessibility, Privacy Mode & Telemetry Gate)* All new frontend files (`AccountsPage.{js,css}`, `bankAccountService.js`, upgraded `AccountSelector.js`, `ExpenditureForm.js`) shall pass `eslint --max-warnings=0`, `stylelint`, `lint-tones.js`, `testid-guard.js`, `tokens.js --check`, `jest-axe`, and Privacy Mode DOM assertions; all new backend files shall pass `eslint --max-warnings=0` and `observabilityTelemetry.test.js` (`0` runtime `console.*`). | **Given** the automated lint, a11y, privacy, and telemetry suites, **When** run on `phase-a3-3b-multi-bank-ui-cutover`, **Then** every gate passes with 0 warnings/violations. | **Must** |
| **R13–R17** | — | Out of scope: Multi-currency native `BankAccount`, `Savings` account type, Phase 4 analytics/TWR/FIRE (`W4`), Phase 5 stock trends (`W5`) | *(none required for Won't rows)* | **Won't (this release)** |

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

### Assumptions

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | Switching `netWorthService` & `cashFlowRunwayService` behind `isMultiBankEnabled(userId)` produces exact `0`-piastre difference vs. legacy reads once `migrateUserMultiBankAccounts` passes parity. | Any test shows `> 0` piastre difference between `flag=false` and `flag=true` on a parity-verified tenant. | Run `T6c-W3b` comparing `computeCanonicalNetWorth` and `getCashFlowRunway` with `flag=false` vs. `flag=true`. | `U1` | Agent |
| **A2** | Upgrading `AccountSelector.js` with optional `accounts` / `onSelectAccount` props preserves 100% backward compatibility with existing callers. | Any existing `AccountSelector.test.js` or bridge form test fails. | Run `AccountSelector.test.js` and `coreFinancialPagesIntegration.test.js` immediately after `U4`. | `U4` | Agent |
| **A3** | Production Atlas cluster is **`M0 Free`** (confirmed by maintainer on `2026-12-16`), so live cutover uses write-frozen `mongodump --archive --gzip` (no `--oplog`/`--oplogReplay`) with separate DB user/role/IP provisioning on restore. | Production cluster changes tier before cutover. | Confirmed by maintainer; runbook documents M0 Free procedure explicitly. | `U5` | User |

- **Constraints (`AGENTS.md`)**:
  - Dark Graphite tokens (`var(--fs-*)` only; zero raw hex/named colors in CSS/JS; zero `!important`; radius ceiling `8px`; `.fs-btn` classes; `.fs-privacy-mask` on all balances; D19 mobile cards at `≤768px`, `0px` horizontal overflow at `390px`).
  - Preserve all existing `data-testid` and `aria-label` attributes (`testid-guard.js`).
  - `DashboardSummary.js <= 120` lines; zero runtime `console.*` in backend (`pino` without raw balances/PII).
  - Zero new npm dependencies; `apiClient.js` keeps `0s` TTL (never cached) for `/api/bank-accounts` transactional GETs.
  - Update root `CHANGELOG.md` under `## [Unreleased]`.
- **Dependencies**: Completed `W3a` (`BankAccount`, `bankAccountService`, `/api/bank-accounts`, `User.featureFlags`, `migrateMultiBankAccounts.js`), `ConfirmModal`, `Loading`, `renderWithProviders`, `mockApiServer`, `jest-axe`.
- **Open Questions**:
  - **Blocking**: _None._
  - **Non-blocking**:
    | ID | Question | Default assumption used | Owner | Resolve by |
    |---|---|---|---|---|
    | **Q1** | Execute live M0 Free Atlas cutover (`mongodump` → backfill → canary flag `true`) immediately after `W3b` merge, or in a separate interactive step? | Ship `W3b` code-complete with automated 8-point RS recovery suite (`T6b`) + `MULTI_BANK_CUTOVER_RUNBOOK.md`, then execute the live Atlas M0 Free cutover interactively with maintainer go-ahead. | User | End of `W3b` |

---

## 4. Design and Proposed Changes (5 Isolated Units)

### Key Architectural Decisions
- **Flag-Gated Liquid Read Helper (`getTenantLiquidBalancesInPiastres`)**:
  - Export a shared helper from `backend/services/bankAccountService.js`:
    - Checks `await isMultiBankEnabled(userId)`.
    - When `true`, queries `BankAccount.find({ user: userId, deletedAt: null }).lean()`. If `accounts.length > 0`, sums `currentBalanceInPiastres` by canonical `legacyBucket` (`ACCOUNT_TYPE_TO_BUCKET`: `Bank` → `'bank'`, `Cash` → `'cash'`, `Prepaid` & `EWallet` → `'prepaid'`) across all non-deleted accounts (including archived accounts with non-zero balances so active bucket sum always equals ledger parity) and returns `{ source: 'bank_accounts', bank, cash, prepaid, accounts }`.
    - When `false` (or `accounts.length === 0`), returns `null` so callers (`netWorthService.js`, `cashFlowRunwayService.js`) fall back seamlessly to `resolveLiquidBalanceInPiastres(latestExpenditure, bucket)`.
- **Global `MAINTENANCE_READ_ONLY` Write-Freeze (`R6b-2`, `MAJOR-1`, `MAJOR-2`)**:
  - `backend/middleware/maintenanceMode.js` exports `isMaintenanceReadOnly()` (`process.env.MAINTENANCE_READ_ONLY === 'true'`), `maintenanceWriteFreezeMiddleware` (mounted in `backend/server.js` **before** any DB-backed rate limiters and all `/api/*` routes; allows read-only `GET`/`HEAD`/`OPTIONS` — e.g. `/api/health` and authenticated read-only inspection with a pre-issued JWT — and fails closed with `503` on **all** `POST`/`PUT`/`PATCH`/`DELETE` including `/api/auth/login` and `/api/auth/refresh` so zero writes occur to `RefreshToken`/`LoginAudit`/`User`), and `assertNotMaintenanceReadOnly(context, { allowDuringFreeze })` for non-HTTP entrypoints (`routes/jobs.js` cron GET endpoints, `statementImportService.commitStatementImport`, `migrateMultiBankAccounts.js` CLI unless `--allow-during-freeze`).
  - `backend/utils/mongooseRateLimitStore.js` short-circuits DB upserts (`RateLimitEntry`) when `isMaintenanceReadOnly()` is `true` so read-only GET requests during a freeze never write to `RateLimitEntry`.
- **`/accounts` Page (`AccountsPage.js` + `AccountsPage.css`)**:
  - Fetches `GET /api/bank-accounts?includeArchived=true` via new `frontend/src/services/bankAccountService.js` (using `apiClient.js`, which keeps `0s` TTL for transactional `/api/bank-accounts` per `W1a` allowlist), rendering the standard `<Loading text="Loading accounts..." />` indicator during initial load and surfacing any network/API error via `app:toast` + inline retry button (`MINOR-2`).
  - Displays 3 summary KPI tiles (Total Liquid Cash, Active Accounts, Bucket Breakdown: Bank / Cash / Prepaid & E-Wallet) with `IBM Plex Mono` + `.fs-privacy-mask`.
  - Filter bar by `accountType` (`All`, `Bank`, `Cash`, `Prepaid`, `EWallet`) + `Show Archived` toggle.
  - Desktop dense table + D19 compact-expand mobile cards at `≤768px` (`0px` overflow at `390px`).
  - Add/Edit Account modal (name, `accountType`, institution, `last4`, opening balance on create, default toggle, notes) using canonical `.fs-btn.fs-btn-primary` / `.fs-btn.fs-btn-secondary`.
  - Archive/Unarchive & Delete actions gated behind `ConfirmModal` (displaying server `400` guidance clearly via `app:toast` if balance is non-zero or sole default).
  - Read-only mode when `userRole === 'viewer'` (hides Add/Edit/Archive/Delete controls).
- **Upgraded `AccountSelector.js` & `ExpenditureForm.js`**:
  - `AccountSelector.js`: backward-compatible upgrade accepting optional `accounts = null` and `selectedAccountId = ''` / `onAccountSelect`. When `accounts` is non-empty, renders named accounts grouped by `Bank` / `Cash` / `Prepaid & E-Wallet` (filtering out `isArchived: true` unless currently selected) while keeping legacy `Bank`/`Cash`/`Prepaid` fallback when `accounts` is omitted.
  - `ExpenditureForm.js`: loads active accounts via `bankAccountService.listAccounts()`, lets users pick a named account (`bankAccountId`) on Expenses/Top-ups (auto-syncing `paymentMethod` from the account's `legacyBucket`), and lets users pick distinct Source (`bankAccountId` / `fromAccount`) and Destination (`toBankAccountId` / `toAccount`) accounts on Transfers — unlocking same-bucket Bank→Bank transfers (`CIB Checking` → `NBE Savings`) directly in the UI!

### Changes by Unit & Component
- **Unit 1 (`U1` — Flag-Gated Liquid Read Paths in `netWorthService` & `cashFlowRunwayService`)**:
  - `[MODIFY]` `backend/services/bankAccountService.js`: Add `getTenantLiquidBalancesInPiastres(userId)`.
  - `[MODIFY]` `backend/services/netWorthService.js`: Consume `getTenantLiquidBalancesInPiastres(userObjectId)` when flag is enabled; return additive `liquidAccountsSource` (`'bank_accounts' | 'legacy_expenditure'`) and `liquidAccountsBreakdown` when enabled.
  - `[MODIFY]` `backend/services/cashFlowRunwayService.js`: Consume `getTenantLiquidBalancesInPiastres(userObjectId)` when flag is enabled; use `resolveLiquidBalanceInPiastres` on legacy fallback as well (fixing any legacy piastre drift).
- **Unit 2 (`U2` — `MAINTENANCE_READ_ONLY` Write-Freeze Middleware & Non-HTTP Guards)**:
  - `[NEW]` `backend/middleware/maintenanceMode.js`: `isMaintenanceReadOnly()`, `maintenanceWriteFreezeMiddleware`, `assertNotMaintenanceReadOnly()`.
  - `[MODIFY]` `backend/server.js`: Mount `maintenanceWriteFreezeMiddleware` **before** `globalApiRateLimiter` and all `/api/*` routes.
  - `[MODIFY]` `backend/utils/mongooseRateLimitStore.js`: Short-circuit `increment()` DB upserts when `isMaintenanceReadOnly()` is `true` so zero writes hit `RateLimitEntry` during a freeze.
  - `[MODIFY]` `backend/routes/jobs.js`: Reject `/api/jobs/daily-maintenance` and `/api/jobs/forex-revaluation` with `503` when `MAINTENANCE_READ_ONLY=true`.
  - `[MODIFY]` `backend/services/statementImportService.js` & `backend/migrations/migrateMultiBankAccounts.js`: Guard direct service/CLI writes when `MAINTENANCE_READ_ONLY=true` (allowing explicit `--allow-during-freeze` on `migrateMultiBankAccounts.js`).
- **Unit 3 (`U3` — Frontend `/accounts` Management Page & Navigation)**:
  - `[NEW]` `frontend/src/services/bankAccountService.js`: `apiClient`-backed client for `GET/POST/PUT/DELETE /api/bank-accounts`.
  - `[NEW]` `frontend/src/pages/accounts/AccountsPage.js` & `AccountsPage.css`: Dark Graphite `/accounts` management UI (KPI tiles, filters, desktop table + D19 mobile cards, Create/Edit modal, `ConfirmModal` delete/archive gates, Privacy Mode, Viewer read-only, `app:toast` feedback).
  - `[MODIFY]` `frontend/src/App.js` & `frontend/src/components/Sidebar.js`: Mount `/accounts` route (protected, lightweight route — NOT in `fullDataRoutes`) and add `Accounts & Wallets` entry in `Daily Spending` hub.
- **Unit 4 (`U4` — Upgraded `AccountSelector` & Expenditure Form Pickers)**:
  - `[MODIFY]` `frontend/src/components/common/AccountSelector.js`: Backward-compatible named-account mode.
  - `[MODIFY]` `frontend/src/pages/expenditure/ExpenditureForm.js`: Load active `BankAccount` list, bind `bankAccountId` on single-leg entries and `bankAccountId` + `toBankAccountId` on transfers (allowing distinct same-bucket Bank→Bank transfers while rejecting same account).
  - `[NEW]` `frontend/src/pages/accounts/__tests__/AccountsPage.test.js`: Real-`apiClient` (`renderWithProviders` + `mockApiServer`) integration tests covering CRUD across all 4 types, non-zero delete error toast, Viewer read-only, Privacy Mode `.fs-privacy-mask`, and `jest-axe` (0 violations).
- **Unit 5 (`U5` — 8-Point Financial Recovery Verification Suite, Cutover Runbook & Docs)**:
  - `[NEW]` `backend/tests/integration/multiBankRecoverySuite.test.js`: Automated `T6b` + `T6c-W3b` real-RS suite verifying `MAINTENANCE_READ_ONLY=true` across all write paths (0 DB mutations), flag `false` vs. `true` 0-piastre read parity in `netWorthService` & `cashFlowRunwayService`, and all **8 Financial Recovery Verification checks** + measured RTO (`≤ 30 min`).
  - `[NEW]` `docs/operations/MULTI_BANK_CUTOVER_RUNBOOK.md`: Step-by-step Atlas **M0 Free** write-frozen `mongodump --archive --gzip` (no `--oplog`), encryption/30-day retention, separate DB user/role/IP restore checklist, locked backfill, canary flag enablement, and post-resume rollback policy.
  - `[MODIFY]` `CHANGELOG.md` & `docs/plans/04-audit-v3-roadmap/2026-12-16-phase-a3-3b-multi-bank-ui-cutover.md`: Record completion evidence and actuals.

### Decision-Gate Answers (for §5) & ISO/IEC 25010 Quality Attributes
- **Compatibility**: SemVer **minor**; `User.featureFlags.multiBankLiquidBalanceEnabled` defaults to `false`; `AccountSelector.js` is 100% backward-compatible when `accounts` is omitted; `MAINTENANCE_READ_ONLY` defaults to `false`.
- **Security**: `MAINTENANCE_READ_ONLY=true` fails closed (`503`) on every mutating HTTP route, both cron routes, statement imports, and scripts; `/accounts` enforces Viewer read-only UI backed by server `403` and IDOR `404`; `MULTI_BANK_CUTOVER_RUNBOOK.md` mandates ephemeral credentials and encrypted off-repo backup storage.
- **Data & Privacy**: All balances on `/accounts` carry `.fs-privacy-mask`; zero raw balances/PII in backend `pino` logs.
- **Quality Attributes Affected**: Reliability/Recoverability (`RPO = 0` write-freeze, 8-point recovery suite, `≤30 min` RTO), Usability & Accessibility (WCAG 2.1 AA, `jest-axe`, D19 mobile cards, Privacy Mode), Compatibility (flag-gated read cutover + backward-compatible `AccountSelector`).

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / Evidence |
|---|---|---|---|---|
| Compatibility | **GATE** | Decision | `Decided` | SemVer minor; `flag=false` & `MAINTENANCE_READ_ONLY=false` defaults; backward-compatible `AccountSelector` (§4). |
| Security | **GATE** | Decision | `Decided` | Fail-closed `MAINTENANCE_READ_ONLY=true` (`503`) across HTTP/cron/import/scripts; Viewer `403` + read-only UI; IDOR `404`; encrypted off-repo M0 Free backups (§4). |
| Standards (`eslint`, `stylelint`, `lint-tones`, `testid-guard`, `tokens`) | **GATE** | Verification | `Verified` | BE `eslint --max-warnings=0`, FE `eslint --no-ignore --max-warnings=0`, `stylelint`, `lint-tones.js` (0 violations / 0 undefined tokens), `testid-guard.js` (0 removals), `tokens.js --check`, `observabilityTelemetry.test.js` (16/16 passed, 0 runtime `console.*`). |
| Secrets | **GATE** | Verification | `Verified` | `git diff` audit confirmed zero secrets, credentials, or raw balances logged. |
| Review | **GATE** | Verification | `Verified` | `/review-plan` Round 1 `APPROVED WITH CHANGES` (`gemini-3.6-flash`) → all 4 findings applied in `v0.2` + maintainer approval recorded in §11 before execution. |
| CI | **GATE** | Verification | `Verified` | Local RS recovery suite (`T6c-W3b`, `T6b-Freeze`, `T6b-Recovery`), `multiBankCoreAndRehearsal.test.js`, `AccountsPage.test.js` (`jest-axe`), `AccountSelector.test.js`, and `SidebarHubs.test.js` 100% green. |
| Data and privacy | **RECORD** | Decision | `Decided` | `.fs-privacy-mask` on all `/accounts` monetary displays; zero PII/balances in logs (§4). |
| Branching and commits | **RECORD** | Verification | `Verified` | `phase-a3-3b-multi-bank-ui-cutover` with 5 atomic Conventional Commits (`U1`–`U5`). |
| Dependencies and licensing | **RECORD** | Verification | `Verified` | Zero new npm dependencies added (`package.json` untouched). |
| Error handling & resilience | **RECORD** | Verification | `Verified` | `MAINTENANCE_READ_ONLY` `503` fail-closed verified (`T6b-Freeze`); `ConfirmModal` + `app:toast` surfacing `400` non-zero delete verified (`T6a-UI`); `≤15s` tenant flag rollback verified (`T6c-W3b`). |
| Observability | **RECORD** | Verification | `Verified` | `observabilityTelemetry.test.js` (16/16 passed, `0` runtime `console.*`); structured `pino` logs on maintenance freeze blocks. |
| Feature flags and config | **RECORD** | Verification | `Verified` | `User.featureFlags.multiBankLiquidBalanceEnabled` wired in `netWorthService` & `cashFlowRunwayService` (`T6c-W3b`); `MAINTENANCE_READ_ONLY` env toggle (`T6b-Freeze`). |
| Documentation | **RECORD** | Verification | `Verified` | Root `CHANGELOG.md` updated under `## [Unreleased]`, `docs/operations/MULTI_BANK_CUTOVER_RUNBOOK.md` created for Atlas M0 Free, and `W3b` walkthrough delivered. |

---

## 6. Testing Criteria

- **Strategy**: Real-RS MongoDB integration tests (`testDbReplSet.js`) for flag-gated read paths, `MAINTENANCE_READ_ONLY` write-freeze, and the 8-point Financial Recovery Verification Suite, paired with real-`apiClient` frontend RTL + `jest-axe` tests (`renderWithProviders` + `mockApiServer`) and full linter/token/testid gates.

| Test ID | Covers | Type | Input / Scenario | Expected Result | Falsifiability Method |
|---|---|---|---|---|---|
| **T6c-W3b** | R6b-1 | Integration (BE RS) | Seed multi-account tenant (`CIB`, `NBE`, `Cash`, `Telda`, `Vodafone Cash`) with expenditures & Bank→Bank transfer; run `computeCanonicalNetWorth` & `getCashFlowRunway` with `flag=false` vs. `flag=true`, then toggle back to `false` | `totalLiquidAssetsInPiastres`, `netWorthInPiastres`, and `startingLiquidCashInPiastres` match to exact `0` piastres across `flag=false` and `flag=true`; `liquidAccountsSource` switches `'legacy_expenditure'` ↔ `'bank_accounts'` immediately on toggle | Fails if `isMultiBankEnabled` check or `BankAccount` aggregation in `netWorthService` / `cashFlowRunwayService` is stubbed/removed. |
| **T6b-Freeze** | R6b-2 | Integration (BE RS) | Set `MAINTENANCE_READ_ONLY=true`; attempt `POST /api/expenditures`, `POST /api/bank-accounts`, `PUT /api/bank-accounts/:id`, `GET /api/jobs/daily-maintenance`, `GET /api/jobs/forex-revaluation`, `commitStatementImport`, and `migrateUserMultiBankAccounts` (without `allowDuringFreeze`) while verifying `GET /api/health` & `GET /api/bank-accounts` still return `200` | Every write path returns `503` (or throws `MAINTENANCE_READ_ONLY`) with **0 DB mutations** across all collections; read/health endpoints remain `200`; `migrateUserMultiBankAccounts({ allowDuringFreeze: true })` succeeds | Fails if any HTTP route, cron route, statement import, or migration entrypoint bypasses `MAINTENANCE_READ_ONLY`. |
| **T6b-Recovery** | R6b-5 | Integration (BE RS) | Seed production-representative tenant dataset; export backup under freeze; wipe DB & restore into scratch RS; verify all **8 recovery points** (doc counts, `expenditures` SHA-256 checksum, `BankAccount` balances, 0 orphaned `bankAccountId`/`toBankAccountId` refs, 0-piastre per-bucket parity, canonical Net Worth match before/after restore, pre-Phase-3 & post-rollback EJSON round-trips, `/api/health` + authenticated `/api/dashboard/summary` smoke) and measure RTO | All 8 recovery assertions pass with 0-piastre drift and measured RTO `<= 30 min` (`< 30s` in RS rehearsal) | Fails if any of the 8 recovery checks, checksum verification, or backup compatibility is stubbed/removed. |
| **T6a-UI** | R6b-3 | Integration (FE RTL + a11y) | Render `AccountsPage` via `renderWithProviders` + `mockApiServer` (real `apiClient.js`): list 4 account types, create `EWallet`, edit name, attempt delete on non-zero account (`400` toast via `ConfirmModal`), delete zero-balance account (`200`), render Viewer read-only view, enable `data-fs-privacy="true"`, run `jest-axe` | CRUD flows hit real `/api/bank-accounts` endpoints; `ConfirmModal` gates delete; `400` surfaces error toast; Viewer sees 0 mutation buttons; all monetary elements have `.fs-privacy-mask`; `jest-axe` reports `0` critical/serious violations | Fails if `AccountsPage`, `ConfirmModal` gate, Privacy Mode class, Viewer guard, or `apiClient` wiring is broken. |
| **T6a-Pickers** | R6b-4 | Integration (FE RTL) | Render `AccountSelector` (both legacy mode & named-accounts mode) and `ExpenditureForm` with named accounts (`CIB Checking`, `NBE Savings`): log expense against `CIB Checking` and transfer `CIB Checking` → `NBE Savings` | Legacy `AccountSelector.test.js` passes unchanged; `ExpenditureForm` submits `bankAccountId` and `toBankAccountId` (allowing same-bucket `CIB` → `NBE` transfer while rejecting `CIB` → `CIB`) | Fails if `AccountSelector` breaks backward compatibility or `ExpenditureForm` omits `bankAccountId`/`toBankAccountId`. |
| **T11-W3b** | R11-W3b | Automated Gate | Run BE `eslint --max-warnings=0`, `observabilityTelemetry.test.js`, FE `eslint --no-ignore --max-warnings=0`, `stylelint`, `lint-tones.js`, `testid-guard.js`, `tokens.js --check` | 0 warnings/errors, 0 forbidden colors/tones, 0 `data-testid`/`aria-label` removals, 0 runtime `console.*` | Gate fails immediately on any lint, token, tone, or testid regression. |

- **Traceability**: Every Must (`R6b-1`–`R6b-5`, `R11-W3b`) maps to a falsifiable test; `0` orphan tests.
- **Coverage Target**: `>= 80%` line / `>= 70%` branch on new `maintenanceMode.js`, `AccountsPage.js`, and `frontend/src/services/bankAccountService.js`; 100% on `MAINTENANCE_READ_ONLY` write-freeze paths and flag-gated liquid balance reads.
- **Regression Suites**: `a2_3dNetWorthAndReports.test.js`, `cashFlowRunwayService` / `a2_8b2*` tests, `multiBankCoreAndRehearsal.test.js`, `backupRoundTripReplSet.test.js`, `observabilityTelemetry.test.js`, `AccountSelector.test.js`, `coreFinancialPagesIntegration.test.js`, `SidebarHubs.test.js`.

---

## 7. Definition of Done

- [x] All Must requirements (`R6b-1`–`R6b-5`, `R11-W3b`) implemented across `U1`–`U5`
- [x] All falsifiable tests (`T6c-W3b`, `T6b-Freeze`, `T6b-Recovery`, `T6a-UI`, `T6a-Pickers`, `T11-W3b`) + regression suites green
- [x] **[GATE]** `MAINTENANCE_READ_ONLY=true` proven to block all HTTP/cron/import/script write paths with **0 DB mutations**
- [x] **[GATE]** Automated **8-point Financial Recovery Verification Suite** passed with 0-piastre drift & measured RTO `≤ 30 min`
- [x] **[GATE]** `eslint`, `stylelint`, `lint-tones.js`, `testid-guard.js`, `tokens.js --check`, `jest-axe`, and `observabilityTelemetry.test.js` green
- [x] Every §5 item `Verified` with cited artifact
- [x] `docs/operations/MULTI_BANK_CUTOVER_RUNBOOK.md` & root `CHANGELOG.md` updated + `W3b` walkthrough delivered
- [x] Plan status set to `Completed` upon merge to `main`

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency | Owner | Review Trigger | Last Reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** (`TOP3`) | **Flag-gated read path diverges from legacy Net Worth / Cash Flow Runway** | 2 | 3 | **6 (High)** | Yes (`flag=false`, `≤15s`) | Verify exact 0-piastre match between `flag=false` and `flag=true` in `T6c-W3b`; include archived non-zero accounts in bucket sums so parity never breaks. | Toggle `User.featureFlags.multiBankLiquidBalanceEnabled = false` (`≤15s`, zero redeploy) while dual-write continues. | Agent / User | `U1` & `U5` | 2026-12-16 |
| **K2** (`TOP3`) | **A write path bypasses `MAINTENANCE_READ_ONLY=true` during M0 Free cutover dump** | 2 | 3 | **6 (High)** | Yes | Mount `maintenanceWriteFreezeMiddleware` before all `/api/*` routes AND explicitly guard both cron routes (`jobs.js`), `statementImportService`, and CLI scripts; prove 0 DB mutations in `T6b-Freeze`. | Abort cutover before resuming writes if any mutation count `> 0`; re-take write-frozen dump. | Agent | `U2` & `U5` | 2026-12-16 |
| **K3** (`TOP3`) | **`AccountSelector` upgrade breaks existing bridge forms or `testid-guard`** | 2 | 2 | **4 (Med)** | Yes | Make all new `AccountSelector` props strictly optional with legacy defaults; preserve all existing `data-testid`/`aria-label`; run `AccountSelector.test.js`, `coreFinancialPagesIntegration.test.js`, and `testid-guard.js`. | Revert `AccountSelector` to legacy props and use a dedicated `BankAccountPicker` subcomponent in `ExpenditureForm.js`. | Agent | `U4` | 2026-12-16 |

---

## 9. Delivery Plan

- **Estimation basis:** Independent re-estimation anchored on Master Action Plan `v1.3.3` (`3–4 d`, midpoint `3.5 d`) across 5 isolated units.
- **WBS:**

| Unit | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **U1** | Flag-gated `getTenantLiquidBalancesInPiastres` wired into `netWorthService.js` & `cashFlowRunwayService.js` | — | 0.5 d | R6b-1 |
| **U2** | `MAINTENANCE_READ_ONLY` middleware (`maintenanceMode.js`), `server.js` mount, `jobs.js` cron guards, `statementImportService` & `migrateMultiBankAccounts` freeze guards | — | 0.5 d | R6b-2 |
| **U3** | Frontend `bankAccountService.js`, `/accounts` page (`AccountsPage.{js,css}` with Dark Graphite tokens, Privacy Mode, D19 mobile cards, `ConfirmModal`), `App.js` & `Sidebar.js` wiring | — | 1.0 d | R6b-3 |
| **U4** | Backward-compatible `AccountSelector.js` upgrade + `ExpenditureForm.js` named account & Bank→Bank transfer pickers + `AccountsPage.test.js` (`renderWithProviders` + `mockApiServer` + `jest-axe`) | U3 | 0.75 d | R6b-3, R6b-4 |
| **U5** | Automated 8-point Financial Recovery Verification Suite (`multiBankRecoverySuite.test.js` covering `T6c-W3b`, `T6b-Freeze`, `T6b-Recovery`), Atlas **M0 Free** `MULTI_BANK_CUTOVER_RUNBOOK.md`, lint/token/testid gates, `CHANGELOG.md` & walkthrough | U1–U4 | 0.75 d | R6b-5, R11-W3b |

- **WBS Baseline Total:** **`3.5 engineering days`** (range `3.0–4.0 d`), **Task Count:** **5 units**.
- **Rollout & Rollback:** Execute on `phase-a3-3b-multi-bank-ui-cutover` with 1 atomic commit per unit (`U1`–`U5`). Merge to `main` with `User.featureFlags.multiBankLiquidBalanceEnabled = false` and `MAINTENANCE_READ_ONLY = false`. Live Atlas **M0 Free** cutover (write-freeze → `mongodump --archive --gzip` → locked backfill → canary `flag = true` → unfreeze) executes interactively via `MULTI_BANK_CUTOVER_RUNBOOK.md` with maintainer go-ahead.
- **Actuals:** Completed all 5 isolated units (`U1`–`U5`) on `phase-a3-3b-multi-bank-ui-cutover` on `2026-12-16` with 0 lint/stylelint/tone/testid/a11y violations, 0 runtime `console.*`, and 100% green backend RS recovery + frontend RTL/`jest-axe` suites.

---

## 10. Plan Quality Bar (Standalone)

- [x] Every codebase claim is cited with a file path and line number on `main@143b449`
- [x] Baseline documented in §1 (including confirmed Atlas **M0 Free** tier)
- [x] Every Must requirement (`R6b-1`–`R6b-5`, `R11-W3b`) has a falsifiable test; `0` orphan tests
- [x] Every NFR has a measurable criterion (0-piastre read parity, 0 DB mutations under freeze, `≤30 min` RTO, `0px` overflow at `390px`, `0` lint/a11y/testid violations)
- [x] No unresolved TBDs; zero blocking questions
- [x] Every assumption (`A1`–`A3`) has a falsifier, method, verify-by, and owner
- [x] Top 3 risks scored (`K1 = 6`, `K2 = 6`, `K3 = 4`) with concrete mitigations & contingencies
- [x] Rollback, reversibility, `MAINTENANCE_READ_ONLY` write-freeze, and 8-point recovery suite stated
- [x] Every §5 Decision item is `Decided` and every Verification item is `Planned`
- [x] Tier matches work with exclusion checks documented
- [x] **Approver citation spot-check**: three citations verified prior to approval (recorded in §11).

---

## 11. Approval Record (Standalone)

*Required approvers: 1 (Tier T2 with T3-grade write-freeze & 8-point recovery gate — repository maintainer).*

| Version approved | Approver (name / role) | Date | Source cited | Scope approved | Conditions |
|---|---|---|---|---|---|
| `v0.2` | Repository Maintainer (User) | 2026-12-16 | Chat (`apply changes and start execution`) after `/review-plan` Round 1 `APPROVED WITH CHANGES` (`gemini-3.6-flash`) | Full `W3b` (`U1`–`U5`) | Atlas M0 Free cutover runbook + automated 8-point recovery verification gate |

- **Citation spot-check (suggested 3 for approver):**
  1. `backend/services/netWorthService.js:103-105` & `backend/services/cashFlowRunwayService.js:52-89` (legacy liquid balance read paths)
  2. `backend/routes/jobs.js:12-31` (Vercel cron endpoints needing `MAINTENANCE_READ_ONLY` write-freeze guard)
  3. `frontend/src/components/common/AccountSelector.js:1-76` & `frontend/src/components/Sidebar.js:35-48` (picker upgrade & `/accounts` nav slot)
- **Open Blocking questions at approval:** _none_
