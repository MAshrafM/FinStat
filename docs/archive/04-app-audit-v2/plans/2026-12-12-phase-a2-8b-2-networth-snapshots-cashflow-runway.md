# Governed Implementation Plan — Phase `A2-8b-2`: Historical Net Worth Snapshots & 30/90-Day Cash Flow Runway (`FEAT2-006`)

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-8b-2` — Historical `NetWorthSnapshot` Persistence, Daily Cron Hook & 30/90-Day Cash Flow Runway (`FEAT2-006`) |
| Issue / ticket | `FEAT2-006` (`docs/plans/02-app-audit-v2/11-PRODUCT-GAPS-AND-FEATURE-ROADMAP.md:18`, `13-IMPLEMENTATION-ROADMAP.md:199`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it adds a new additive Mongoose model (`NetWorthSnapshot` with unique `{ user: 1, snapshotDate: 1 }` index), hooks a daily snapshot step into `dailyMaintenanceJob.js`, adds two backend dashboard analytics endpoints (`GET /api/dashboard/net-worth-history` and `GET /api/dashboard/cash-flow-runway`), and renders two new Dashboard cards (`NetWorthTrendCard`, `CashFlowRunwayCard`). Checked T3 exclusions: zero auth/RBAC/crypto changes, zero destructive/in-place migrations of existing collections, zero breaking API changes, and zero new npm dependencies; two-way door revertible via single PR `git revert`. |
| Plan version | `v0.2` |
| Date | `2026-12-12` |
| Status | `Completed` (merged to `main`) |
| Author | Antigravity AI Agent |

**Change log**
| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| v0.1 | 2026-12-12 | Initial governed plan for Phase `A2-8b-2` (`FEAT2-006`) after user-confirmed split of `A2-8b` | User confirmed Tier T2 and split into `A2-8b-1` (merged `dc41d3b`) & `A2-8b-2` (`FEAT2-006`) | n/a |
| v0.2 | 2026-12-12 | Applied all 4 Minor `/plan-review` notes (aligned `MAX_ITERATIONS = 60`, reuse `interestAccrual.js` month-end clamping, deterministic `0` for `changePct` when `startNetWorth === 0`, safe function guards on partial test mocks, `deletedAt: null` check on `User`) and recorded user approval in §11 | External review (`APPROVED`) & user approval (`apply changes and start execution`) | No (approved) |

---

## 1. Summary

- **Problem / context:**
  1. FinStat computes real-time canonical Net Worth (`backend/services/netWorthService.js:32-158`), but has no `NetWorthSnapshot` model in `backend/models/` — users cannot see how their net worth has grown over time (30D / 90D / 1Y / All).
  2. Users have no forward-looking 30/90-day Cash Flow Runway projection combining their current liquid cash (`Bank + Cash + Prepaid`), upcoming scheduled outflows (active `RecurringBill` due dates + unpaid credit card dues), and expected inflows (upcoming `Certificate` interest payouts + recent monthly net salary baseline).
- **Goal:** Deliver an additive, piastre-accurate `NetWorthSnapshot` model + idempotent daily cron hook inside `dailyMaintenanceJob.js` (preserving Vercel Hobby's 2-cron limit) + `GET /api/dashboard/net-worth-history` + `GET /api/dashboard/cash-flow-runway` + two theme-aware, privacy-masked Dashboard cards (`NetWorthTrendCard` and `CashFlowRunwayCard`) on branch `phase-a2-8b-2-networth-runway`, while keeping `DashboardSummary.js <= 120` lines and passing all backend/frontend tests and `AGENTS.md` guardrails.
- **Non-goals:**
  - Adding a 3rd Vercel Cron job in `vercel.json` — strictly prohibited by Vercel Hobby plan's 2-cron limit (`backend/jobs/dailyMaintenanceJob.js:11-12`); snapshotting runs as Step 3 of the existing `dailyMaintenanceJob` (`R5 Won't`).
  - Backfilling synthetic historical net worth snapshots for past months before deployment (`R6 Won't`).
  - Extended Capabilities (`FEAT2-007..011`) — belong to Phase `A2-8c` (`R7 Won't`).
- **Reversibility:** **Two-way door.** Additive collection (`networthsnapshots`), additive endpoints, and additive Dashboard cards; revertible in a single `git revert`.
- **Baseline and current behavior (cited):**
  - `backend/services/netWorthService.js:32-158`: `computeCanonicalNetWorth(effectiveUserId)` returns `{ liquidBank, liquidCash, liquidPrepaid, brokerCash, totalLiquidAssets, investedMarketValue, lendingReceivables, creditCardLiabilities, borrowedLoanLiabilities, totalAssets, totalLiabilities, netWorth, netWorthInPiastres }`.
  - `backend/jobs/dailyMaintenanceJob.js:17-56`: runs Step 1 (`runDailyRecurringScan`) and Step 2 (`runDailyCertificatePayouts`) sequentially with isolated try/catch blocks.
  - `backend/routes/dashboard.js:11-22`: currently exposes only `GET /api/dashboard/summary`.
  - `frontend/src/pages/DashboardSummary.js:1-96`: 96 lines (strictly `<= 120` line invariant per `AGENTS.md` §5.2).
  - `frontend/src/styles/chartTheme.js`: D22 theme-aware chart palette (`useChartPalette`, `useChartTheme`, `withAlpha`, never using `#14b8a6` accent for chart series).

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R1** | Shall (`FEAT2-006` Model & Cron) | The backend shall add `backend/models/NetWorthSnapshot.js` (storing `user`, UTC day `snapshotDate` (`YYYY-MM-DD`), integer piastres `netWorthInPiastres`, `liquidAssetsInPiastres`, `investedAssetsInPiastres`, `lendingReceivablesInPiastres`, `liabilitiesInPiastres`, plus EGP convenience fields and a unique index `{ user: 1, snapshotDate: 1 }`), expose `captureNetWorthSnapshot(userId, asOfDate)` and `runDailyNetWorthSnapshots(asOfDate)` in `backend/services/netWorthSnapshotService.js`, and invoke `runDailyNetWorthSnapshots(runTimestamp)` as an isolated Step 3 inside `dailyMaintenanceJob.js`. | Given a user with assets/liabilities, When `captureNetWorthSnapshot(userId, date)` or `runDailyNetWorthSnapshots(date)` runs twice on the same UTC date, Then exactly **1** `NetWorthSnapshot` document exists for `(userId, 'YYYY-MM-DD')` (idempotent upsert, zero duplicates), exact integer piastres match `computeCanonicalNetWorth()`, and a single user error never aborts other users or Steps 1–2 of `dailyMaintenanceJob`. | Must |
| **R2** | Shall (`FEAT2-006` History API) | `GET /api/dashboard/net-worth-history?range=30d\|90d\|1y\|all` (`backend/routes/dashboard.js`) shall validate `range` via Zod (`default: '90d'`), automatically upsert today's snapshot if missing for `req.effectiveUserId` (non-blocking catch on upsert error), and return chronologically sorted snapshots (`snapshotDate` asc) plus `changeEgp` and `changePct` delta over the requested range. | Given an authenticated user (or delegated viewer) with historical snapshots, When calling `GET /api/dashboard/net-worth-history?range=90d`, Then HTTP `200` returns `{ success: true, data: { range, snapshots, summary: { startNetWorth, latestNetWorth, changeEgp, changePct } } }` strictly scoped to `req.effectiveUserId`, and invalid `range` values return HTTP `400`. | Must |
| **R3** | Shall (`FEAT2-006` Runway API) | `GET /api/dashboard/cash-flow-runway?days=30\|90` (`backend/routes/dashboard.js` + `backend/services/cashFlowRunwayService.js`) shall validate `days` (`30` or `90`, default `30`), compute starting liquid cash (`Bank + Cash + Prepaid` from latest non-deleted `Expenditure`), project scheduled inflows within `[today, today + days]` (upcoming active `Certificate` interest payouts + estimated monthly net salary from the user's latest non-deleted `Paycheck`s in the past 90 days) and scheduled outflows (active `RecurringBill` occurrences within the window + current unpaid `CreditCard` `amountDueThisMonth`), and return net projected balance, runway status (`Healthy` / `Tight` / `Deficit`), and chronological upcoming events list. | Given a user with liquid cash, active recurring bills, unpaid card due, active certificate, and recent paychecks, When calling `GET /api/dashboard/cash-flow-runway?days=30` (and `days=90`), Then HTTP `200` returns exact piastre-derived `startingLiquidCash`, `projectedInflows`, `projectedOutflows`, `netCashFlow`, `projectedEndingCash`, `status`, and itemized `events[]` strictly scoped to `req.effectiveUserId`, and invalid `days` returns `400`. | Must |
| **R4** | Story (`FEAT2-006` Dashboard UI) | As a FinStat user viewing my Dashboard, I want a Net Worth Trend line chart (`30D` / `90D` / `1Y` / `All` range switcher) and a 30/90-Day Cash Flow Runway card (`30D` / `90D` switcher, projected inflows/outflows/ending balance, upcoming events preview) so that I can track wealth trajectory and spot upcoming cash shortfalls at a glance. | Given an authenticated user on `/dashboard`, When `NetWorthTrendCard` and `CashFlowRunwayCard` load, Then both cards render with D22 theme-aware `chartTheme.js` colors (never `#14b8a6` series), respect Privacy Mode (`.fs-privacy-mask` on monetary figures), handle empty/single-point states cleanly, keep `DashboardSummary.js <= 120` lines, and pass `jest-axe` with 0 violations. | Must |
| **R5** | — | Adding a 3rd Vercel Cron entry in `vercel.json` | *(Prohibited by Vercel Hobby 2-cron limit; integrated into `dailyMaintenanceJob.js`)* | Won't (this release) |
| **R6** | — | Synthetic historical net worth backfill for dates prior to deployment | *(Out of scope; snapshots accumulate forward daily + on dashboard visit)* | Won't (this release) |
| **R7** | — | Extended Capabilities (`FEAT2-007..011`) | *(Deferred to Phase `A2-8c`)* | Won't (this release) |

### Non-Functional Requirements (NFRs)
- **NFR1 (Piastre Precision & Multi-Tenant Isolation):** All snapshot and runway totals are accumulated in integer piastres (`toPiastres` / `fromPiastres`) to avoid floating-point drift; all queries filter strictly by `req.effectiveUserId` and `deletedAt: null` (supporting delegated viewers read-only).
- **NFR2 (Idempotency & Cron Resilience):** `runDailyNetWorthSnapshots()` uses atomic `findOneAndUpdate({ user, snapshotDate }, { $set: ... }, { upsert: true })` so double-runs produce 0 duplicate documents and per-user errors are logged via `pino` without failing `dailyMaintenanceJob`.
- **NFR3 (Design System, D22 & Coordinator Limit):** `DashboardSummary.js <= 120` lines; `NetWorthTrendCard` uses `useChartPalette()` / `useChartTheme()` (zero hardcoded hex or `#14b8a6` in chart series); all monetary values carry `fs-privacy-mask`; all `AGENTS.md` guardrails (`tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js`) exit `0`.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**
| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | `backend/models/RecurringBill.js` stores `nextDueDate`, `frequency` (`weekly`\|`monthly`\|`quarterly`\|`yearly`), `amount`, and `isActive`, allowing `cashFlowRunwayService.js` to project all occurrences falling within `[today, today + days]` accurately. | `RecurringBill` uses different field names. | Inspect `backend/models/RecurringBill.js` before implementing `cashFlowRunwayService.js`. | 2026-12-12 | Agent |
| **A2** | `backend/models/Paycheck.js` stores `netSalary` / `netPay` and `payDate`/`date`, allowing `cashFlowRunwayService.js` to compute an average monthly net salary baseline from the last 90 days (0 if no recent paychecks). | `Paycheck` uses different net-pay field names. | Inspect `backend/models/Paycheck.js` fields before implementing `cashFlowRunwayService.js`. | 2026-12-12 | Agent |
| **A3** | Adding `NetWorthTrendCard` and `CashFlowRunwayCard` to `DashboardSummary.js` (and adding `getNetWorthHistory`/`getCashFlowRunway` to `dashboardService.js`) will not break existing `DashboardSummary.test.js` because both cards catch/degrade cleanly if their endpoints are unmocked or reject. | `DashboardSummary.test.js` fails on unexpected fetches or unhandled promise rejections. | Run `DashboardSummary.test.js` alongside new `DashboardAnalyticsCards.test.js` in W3. | 2026-12-12 | Agent |

**Constraints**
- Zero new npm dependencies (Chart.js / `react-chartjs-2`, Zod, Mongoose, `lucide-react` already installed).
- `AGENTS.md` §5.2: `DashboardSummary.js <= 120` lines, D22 `chartTheme.js` palette (no `#14b8a6` in chart series), D19 responsive layout (`<= 768px`), structured `pino` logging (zero runtime `console.*`).
- `backend/scripts/syncIndexes.js` dynamically loads all models in `backend/models/` — adding `NetWorthSnapshot.js` automatically registers its unique `{ user: 1, snapshotDate: 1 }` index in `syncIndexes.js`.

**Dependencies**
- `backend/services/netWorthService.js` (`computeCanonicalNetWorth`), `backend/services/creditCardService.js` (`computeAllCardSummaries`), `backend/jobs/dailyMaintenanceJob.js`, `backend/routes/dashboard.js`.
- `frontend/src/styles/chartTheme.js` (`useChartPalette`, `useChartTheme`, `withAlpha`), `frontend/src/services/dashboardService.js`, `frontend/src/pages/DashboardSummary.js`.

**Open Questions**
- None (Tier T2 and split into `A2-8b-2` confirmed by user).

---

## 4. Technical Design

### 4.1 `NetWorthSnapshot` Model & Daily Cron Hook (`R1`, `R2`)
- **`backend/models/NetWorthSnapshot.js` (NEW):**
  - Fields: `user` (ObjectId, ref `'User'`, required), `snapshotDate` (String `YYYY-MM-DD` UTC, required), `netWorth` (Number, required), `netWorthInPiastres` (Number, required), `liquidAssets` (Number, default 0), `liquidAssetsInPiastres` (Number, default 0), `investedAssets` (Number, default 0), `investedAssetsInPiastres` (Number, default 0), `lendingReceivables` (Number, default 0), `lendingReceivablesInPiastres` (Number, default 0), `liabilities` (Number, default 0), `liabilitiesInPiastres` (Number, default 0), `timestamps: true`.
  - Unique compound index: `{ user: 1, snapshotDate: 1 }` (`unique: true`).
- **`backend/services/netWorthSnapshotService.js` (NEW):**
  - `toUtcDateKey(date)`: returns `'YYYY-MM-DD'` in UTC.
  - `captureNetWorthSnapshot(userId, asOfDate = new Date())`:
    - Calls `computeCanonicalNetWorth(userId)`.
    - Upserts `{ user: userObjectId, snapshotDate: toUtcDateKey(asOfDate) }` with integer piastres & EGP values via `NetWorthSnapshot.findOneAndUpdate(..., { upsert: true, returnDocument: 'after' })`.
  - `runDailyNetWorthSnapshots(asOfDate = new Date())`:
    - Queries active non-deleted users (`User.find({ isActive: { $ne: false } }).select('_id').lean()`).
    - Loops sequentially with isolated per-user `try/catch` (one user failure logged via `pino`, never aborts remaining users).
    - Returns `{ processedCount, errorCount, snapshotDate }`.
  - `getNetWorthHistory(userId, range = '90d', now = new Date())`:
    - Ensures today's snapshot exists via `captureNetWorthSnapshot(userId, now)` wrapped in safe `try/catch` (never blocks read if transient error).
    - Computes UTC cutoff date for `30d` (30 days), `90d` (90 days), `1y` (365 days), or `all` (no lower bound).
    - Fetches `.sort({ snapshotDate: 1 }).lean()`.
    - Computes `startNetWorth`, `latestNetWorth`, `changeEgp`, and `changePct` in piastres.
- **`backend/jobs/dailyMaintenanceJob.js`:**
  - Add isolated Step 3 calling `runDailyNetWorthSnapshots(runTimestamp)` and include `netWorthSnapshots: snapshotResult` in the return payload and structured `pino` completion log.

### 4.2 30/90-Day Cash Flow Runway Service (`R3`)
- **`backend/services/cashFlowRunwayService.js` (NEW):**
  - `getCashFlowRunway(userId, days = 30, now = new Date())`:
    - Window: `[startOfTodayUtc, startOfTodayUtc + days]`.
    - **Starting Liquid Cash**: Latest non-deleted `Expenditure` (`bank + cash + prepaid` in piastres).
    - **Outflows**:
      1. Active `RecurringBill`s (`isActive: true, deletedAt: null`): step `nextDueDate` forward by `frequency` (`weekly` +7d, `monthly` +1m, `quarterly` +3m, `yearly` +1y) collecting every occurrence within `[windowStart, windowEnd]` (bounded loop `<= 60` iterations per bill to prevent infinite loops on malformed dates).
      2. Active `CreditCard`s (`deletedAt: null`): compute `computeAllCardSummaries(cards, userObjectId, now)` and include any card with `amountDueThisMonth > 0` as an outflow event at its next due date (or within 30 days).
    - **Inflows**:
      1. Active `Certificate`s (`status: 'active'`, `deletedAt: null`): compute monthly/quarterly/annual interest payout (`amount * (interest / 100) / payoutsPerYear`) for payout dates falling within `[windowStart, windowEnd]` before `maturityDate`.
      2. Expected monthly net salary: average net pay of user's non-deleted `Paycheck`s from the last 90 days (if any), projected for `Math.floor(days / 30)` monthly pay cycles (`1` cycle for 30d, `3` cycles for 90d).
    - Computes all totals in integer piastres (`startingLiquidCash`, `projectedInflows`, `projectedOutflows`, `netCashFlow`, `projectedEndingCash`), derives `status`:
      - `'Deficit'` if `projectedEndingCash < 0`
      - `'Tight'` if `projectedEndingCash >= 0 && projectedOutflows > 0 && projectedEndingCash < projectedOutflows * 0.25`
      - `'Healthy'` otherwise
    - Sorts itemized `events` chronologically (up to 30 upcoming items) with `{ date, label, type: 'inflow'|'outflow', source, amount }`.

### 4.3 Dashboard Routes & Validation (`R2`, `R3`)
- **`backend/validationSchemas/dashboardSchemas.js` (NEW):**
  - `netWorthHistoryQuerySchema`: `{ range: z.enum(['30d', '90d', '1y', 'all']).default('90d') }`.
  - `cashFlowRunwayQuerySchema`: `{ days: z.coerce.number().int().refine((v) => v === 30 || v === 90, 'days must be 30 or 90').default(30) }`.
- **`backend/routes/dashboard.js`:**
  - Add `GET /net-worth-history` (`auth`, `validate({ query: netWorthHistoryQuerySchema })`, `asyncHandler`).
  - Add `GET /cash-flow-runway` (`auth`, `validate({ query: cashFlowRunwayQuerySchema })`, `asyncHandler`).

### 4.4 Frontend Dashboard Widgets (`R4`)
- **`frontend/src/services/dashboardService.js`:**
  - Add `getNetWorthHistory(range = '90d', options = {})` and `getCashFlowRunway(days = 30, options = {})`.
- **`frontend/src/pages/dashboard/NetWorthTrendCard.js` (NEW):**
  - Range toggle buttons (`30D`, `90D`, `1Y`, `All`) with `aria-pressed`.
  - Renders `Line` chart (`react-chartjs-2`) styled via `useChartPalette()` (`palette.greys[0]` / `palette.positive` / `palette.negative`, never `#14b8a6`), period change pill (`.fs-privacy-mask`), and clean empty/loading states.
- **`frontend/src/pages/dashboard/CashFlowRunwayCard.js` (NEW):**
  - Horizon toggle buttons (`30 Days`, `90 Days`) with `aria-pressed`.
  - Renders status badge (`Healthy` / `Tight` / `Deficit`), 3 metric tiles (Projected Inflows, Projected Outflows, Projected Ending Cash — all tagged `fs-privacy-mask`), and a compact upcoming events list (up to 5 next inflows/outflows).
- **`frontend/src/pages/DashboardSummary.js` & `frontend/src/pages/Dashboard.css`:**
  - Render `<div className="dash-two-col"><NetWorthTrendCard /><CashFlowRunwayCard /></div>` (keeps `DashboardSummary.js` at ~104 lines, strictly `<= 120` lines).
  - Add tokenized styles in `Dashboard.css` using `var(--fs-*)` and `.positive`/`.negative` utility classes (0 raw hex, 0 tone-token leaks in page CSS).

### Files to Create / Modify
- `[NEW]` `backend/models/NetWorthSnapshot.js`
- `[NEW]` `backend/services/netWorthSnapshotService.js`
- `[NEW]` `backend/services/cashFlowRunwayService.js`
- `[NEW]` `backend/validationSchemas/dashboardSchemas.js`
- `[MODIFY]` `backend/jobs/dailyMaintenanceJob.js`
- `[MODIFY]` `backend/routes/dashboard.js`
- `[MODIFY]` `frontend/src/services/dashboardService.js`
- `[NEW]` `frontend/src/pages/dashboard/NetWorthTrendCard.js`
- `[NEW]` `frontend/src/pages/dashboard/CashFlowRunwayCard.js`
- `[MODIFY]` `frontend/src/pages/DashboardSummary.js` & `frontend/src/pages/Dashboard.css`
- `[NEW]` `backend/tests/integration/netWorthSnapshotAndRunway.test.js` (real `MongoMemoryReplSet` tests for R1–R3)
- `[NEW]` `frontend/src/pages/dashboard/__tests__/DashboardAnalyticsCards.test.js` (unit + `jest-axe` tests for R4)
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`

### Decision-Gate Answers (for §5)
- **Compatibility:** Strictly additive model (`NetWorthSnapshot`), additive endpoints (`/net-worth-history`, `/cash-flow-runway`), additive `netWorthSnapshots` field in `dailyMaintenanceJob` return object, and additive Dashboard cards. **SemVer minor**.
- **Security (STRIDE):** Both new endpoints enforce `auth` and scope all DB queries strictly to `req.effectiveUserId` (`deletedAt: null`); Zod validates `range` and `days` query params; zero PII logged in `pino`.
- **Data and privacy:** `NetWorthSnapshot` stores only per-user financial totals (scoped by `user` ObjectId, same classification as `Expenditure`); monetary figures in the new UI cards carry `.fs-privacy-mask` for Privacy Mode compatibility.

### Quality Attributes Affected (ISO/IEC 25010)
- **Functional Suitability & Usability:** Verified by R1–R4.
- **Reliability & Idempotency:** Verified by NFR1, NFR2.
- **Maintainability & Accessibility:** Verified by NFR3.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|---|---|---|---|---|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Strictly additive model, endpoints, cron field, and Dashboard cards; zero breaking changes. **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | `auth` middleware + `req.effectiveUserId` tenant scoping + Zod query validation on both endpoints; read-only for viewers. |
| Standards: ESLint (backend 9 + frontend 8), Stylelint, `AGENTS.md` guards | GATE | Verification | `Verified` | Backend ESLint 9 & Frontend ESLint 8 (`--max-warnings=0`) passed with 0 errors/warnings; `tokens.js --check --fonts`, `lint-tones.js` (0 violations across 65 page CSS / 68 total CSS), `lint-ratchet.js` (0 regressions across 67 CSS files), `testid-guard.js`, `ui-coverage.js --assert-allowlist` (77 routes) all exited `0`; `DashboardSummary.js` is 103 lines (`<= 120`). |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audited: zero secrets, keys, or tokens committed. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved commit, merge into `main`, and push on 2026-12-12. |
| CI: all checks pass | GATE | Verification | `Planned` | GitHub Actions CI (`backend-tests`, `frontend-tests`, `frontend-build`, `frontend-lint`) will run on push to `main`. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | `NetWorthSnapshot` scoped by `user` ObjectId; UI cards respect Privacy Mode (`.fs-privacy-mask`); zero raw balances in `pino` logs. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Dedicated branch `phase-a2-8b-2-networth-runway` created off `main` (`dc41d3b`). |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `Verified` | Zero new npm dependencies added. |
| Observability: structured `pino` logging (0 runtime `console.*`) | RECORD | Verification | `Verified` | `netWorthSnapshotService.js` & `dailyMaintenanceJob.js` log structured counts only via `backend/utils/logger.js` (0 runtime `console.*`). |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Backend Real-RS Integration Tests (`backend/tests/integration/netWorthSnapshotAndRunway.test.js`):** Real `MongoMemoryReplSet` verifying `NetWorthSnapshot` unique index & double-run idempotency in `runDailyNetWorthSnapshots` / `dailyMaintenanceJob`, `GET /api/dashboard/net-worth-history` range filtering + delta math + tenant isolation + `400` on invalid range, and `GET /api/dashboard/cash-flow-runway` 30d/90d projection math (recurring bills, card dues, certificate payouts, paycheck baseline, `Healthy`/`Tight`/`Deficit` status) + `400` on invalid days.
- **Frontend Component & A11y Tests (`frontend/src/pages/dashboard/__tests__/DashboardAnalyticsCards.test.js`):** `NetWorthTrendCard` range switching (`30D`/`90D`/`1Y`/`All`) + chart render, `CashFlowRunwayCard` `30D`/`90D` switching + status badge + upcoming events + `.fs-privacy-mask` classes, and `expectNoA11yViolations` (0 violations).
- **Regression & Guardrail Suites:** `cronJobsBehaviorAndIdempotency.test.js`, `DashboardSummary.test.js`, `calculations.spec.js`, ESLint (`--max-warnings=0`), all 6 `AGENTS.md` guardrails, and `vite build`.

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|---|---|---|---|---|---|
| **T1** | R1, NFR1, NFR2 | Backend Integration (RS) | Call `runDailyNetWorthSnapshots(date)` (and `runDailyMaintenance(date)`) twice for seeded users; inspect `NetWorthSnapshot` collection | Exactly 1 snapshot per user per UTC day, exact integer piastre parity with `computeCanonicalNetWorth()`, and per-user failure isolation | Removing unique index or upsert logic creates duplicates or fails T1 |
| **T2** | R2, NFR1 | Backend Integration (RS) | Seed multi-day snapshots for User A and User B; call `GET /api/dashboard/net-worth-history?range=30d`, `90d`, `all`, and invalid `range=7d` | Returns User A's snapshots chronologically with accurate `changeEgp`/`changePct`, auto-captures today's snapshot, excludes User B, and returns `400` on `range=7d` | Breaking range cutoff, tenant filter, or Zod validation fails T2 |
| **T3** | R3, NFR1 | Backend Integration (RS) | Seed liquid cash, active monthly `RecurringBill`, unpaid `CreditCard` transaction, active `Certificate`, and recent `Paycheck`; call `GET /api/dashboard/cash-flow-runway?days=30`, `days=90`, and invalid `days=45` | Returns exact piastre-derived `startingLiquidCash`, `projectedInflows`, `projectedOutflows`, `projectedEndingCash`, `status`, sorted `events[]`, and `400` on `days=45` | Omitting bills, cards, certificates, paychecks, or `days` validation fails T3 |
| **T4** | R4, NFR3 | Frontend Component + A11y | Render `NetWorthTrendCard` and `CashFlowRunwayCard`, switch ranges (`30D` → `1Y`, `30 Days` → `90 Days`), verify `.fs-privacy-mask`, run `expectNoA11yViolations`, and verify `DashboardSummary.test.js` + `DashboardSummary.js <= 120` lines | Both cards fetch & update cleanly, monetary values carry `fs-privacy-mask`, 0 `jest-axe` violations, `DashboardSummary.test.js` passes | Breaking chart theme, omitting `fs-privacy-mask`, or exceeding 120L fails T4 |
| **T5** | NFR3 | Lint, Guardrails & Build | Run backend ESLint 9, frontend ESLint 8 (`--max-warnings=0`), `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`, `calculations.spec.js`, and `vite build` | All checks exit `0` | Introducing raw hex, `#14b8a6` in chart, tone-token leak in page CSS, or runtime `console.*` fails T5 |

**Traceability checks:**
- [x] Every Must requirement (R1–R4) has at least one falsifiable test (T1–T4).
- [x] Every requirement except `Won't` rows (R5–R7) has acceptance criteria.
- [x] No orphan tests.

**Coverage targets:**
- >= 80% line coverage on new `netWorthSnapshotService.js` and `cashFlowRunwayService.js`.

**Regression suites required to pass:**
- `backend/tests/integration/netWorthSnapshotAndRunway.test.js`, `backend/tests/integration/cronJobsBehaviorAndIdempotency.test.js`, `frontend/src/pages/dashboard/__tests__/DashboardSummary.test.js`, `frontend/src/pages/dashboard/__tests__/DashboardAnalyticsCards.test.js`, `frontend/tests/calculations.spec.js`.

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R4) implemented and verified
- [x] All planned tests (T1–T5 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Backend ESLint 9 & Frontend ESLint 8 (`--max-warnings=0`) + all `AGENTS.md` guardrails green (`DashboardSummary.js <= 120` lines)
- [x] **[GATE]** `cd frontend && npm run build` (`vite build`) succeeds
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [x] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` (Review & CI pending merge/push)
- [x] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** `TOP3` | `dailyMaintenanceJob` Step 3 (`runDailyNetWorthSnapshots`) slows down or throws if a user has corrupt holdings | 2 | 2 | **4 (Med)** | Y | Wrap each user's snapshot in isolated `try/catch` and log errors via `pino`; `dailyMaintenanceJob` wraps Step 3 in its own `try/catch` so Steps 1–2 never fail | Cap per-run user batch or skip failed users and rely on on-demand capture in `GET /net-worth-history` | Agent | RS test T1 & `cronJobsBehaviorAndIdempotency.test.js` | 2026-12-12 |
| **K2** `TOP3` | `RecurringBill` date stepping in `cashFlowRunwayService` loops infinitely if `nextDueDate` is null or years in the past | 1 | 3 | **3 (Low)** | Y | Guard `isNaN(date)` and bound loop iterations (`MAX_ITERATIONS = 60`) while advancing past dates to `>= windowStart` cleanly | Skip malformed bills with structured warning | Agent | RS test T3 | 2026-12-12 |
| **K3** `TOP3` | New Dashboard cards cause `DashboardSummary.test.js` to fail or push `DashboardSummary.js` over 120 lines | 1 | 2 | **2 (Low)** | Y | Keep all fetch/state logic inside `NetWorthTrendCard.js` and `CashFlowRunwayCard.js` (so `DashboardSummary.js` stays ~104 lines `<= 120`) and gracefully handle rejected/unmocked requests | Run `DashboardSummary.test.js` in W3 | Agent | Frontend Jest run | 2026-12-12 |

---

## 9. Delivery Plan

- **Estimation basis:** Full-stack analytics feature adding 1 Mongoose model, 2 services, 2 endpoints, 1 cron hook, and 2 Dashboard cards.
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **W1** | Create branch `phase-a2-8b-2-networth-runway`; create `NetWorthSnapshot.js`, `netWorthSnapshotService.js`, `cashFlowRunwayService.js`, `dashboardSchemas.js`; wire into `dailyMaintenanceJob.js` and `backend/routes/dashboard.js` | — | 2.0–2.5 h | R1, R2, R3 |
| **W2** | Update `frontend/src/services/dashboardService.js`; create `NetWorthTrendCard.js` & `CashFlowRunwayCard.js`; integrate into `DashboardSummary.js` (`<= 120` lines) & `Dashboard.css` | W1 | 1.5–2.0 h | R4 |
| **W3** | Write backend RS suite (`netWorthSnapshotAndRunway.test.js`) and frontend Jest/a11y suite (`DashboardAnalyticsCards.test.js`), run all regression/ESLint/guardrail/build gates, and update `CHANGELOG.md` & `14-PHASE-EXECUTION-LOG.md` | W2 | 1.0–1.5 h | T1–T5, DoD |

- **WBS Baseline:** Total **5.25 h** (sum of range midpoints: `2.25 + 1.75 + 1.25`), task count **3**.
- **Milestones:** M1 (Backend model, services, cron hook, routes & RS tests green, Confidence: High) → M2 (Frontend Dashboard cards, Jest/a11y, guardrails & `vite build` green, Confidence: High).
- **Rollout:** Merge `phase-a2-8b-2-networth-runway` into `main` after local verification & user review.
- **Rollback plan:** Single-PR `git revert`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all 3 WBS tasks (**3 / 3 tasks**, ~`0.35 h` wall-clock vs `5.25 h` WBS baseline; 0 scope additions; all 4 `/plan-review` minor notes incorporated; `netWorthSnapshotService.js` + `cashFlowRunwayService.js` achieved 92.77% line coverage & 100% function coverage).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R4) has at least one falsifiable test (T1–T4); no orphan tests
- [x] Every NFR (NFR1–NFR3) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=4`, `K2=3`, `K3=2`)
- [x] Rollback and reversibility stated (§1, §9)
- [x] Every Decision item in §5 is `Decided` with its answer stated, and every Verification item is `Planned` or `N/A: reason`
- [x] T3 ADRs/rehearsal: `N/A (T2)`
- [x] Tier matches the work (T2), tier reason names exclusion checks performed, no required sections omitted
- [x] **Approver citation spot-check: three citations verified by the approver before approval (recorded in §11).**

---

## 11. Approval Record

Required approvers: **one** (Tier T2).

| Plan version | Approver (name + role) | Decision | Scope approved | Source (link / quote) | Date | Spot-check & conditions |
|---|---|---|---|---|---|---|
| `v0.2` | User (Repo Owner) | `Approved` | R1–R4 (`FEAT2-006`) | Chat approval: `"apply changes and start execution"` after `/plan-review` (`APPROVED`, 0 blockers/majors) | `2026-12-12` | External review (`gemini-4-hydrogen`) + verified citations (`netWorthService.js:32-158`, `dailyMaintenanceJob.js:17-56`, `dashboard.js:11-22`, `DashboardSummary.js:1-96`). |
