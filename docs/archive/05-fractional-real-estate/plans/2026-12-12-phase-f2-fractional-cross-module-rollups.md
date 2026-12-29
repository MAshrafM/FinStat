# Governed Implementation Plan — Initiative 03 Phase `F2`: Fractional Real Estate Cross-Module Roll-Ups

## Header

| Field | Value |
|----|----|
| Title | Initiative 03 Phase `F2` — Fractional Real Estate Cross-Module Roll-Ups (Net Worth, Portfolio/XIRR, Notifications, Cash Flow Runway, Comprehensive Report & Backup) |
| Issue / ticket | `INIT-03` (`docs/plans/03-fractional-real-estate/PRD.md` §3–§4) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it integrates `FractionalProperty` across 5 core financial aggregation services (`portfolioService.js` → `netWorthService.js`, `notificationService.js`, `cashFlowRunwayService.js`, `comprehensiveReportService.js`, and `backupExporter.js`) plus `invalidatePortfolioCache()` hooks in `fractionalRealEstateService.js` and sub-breakdown display in `ComprehensiveReportPage.js`. Checked T3 exclusions: zero auth/RBAC/crypto changes, zero destructive schema migrations, zero breaking API changes (all new response fields are additive; fractional equity rolls cleanly into the existing `'Real Estate'` asset class), zero new npm dependencies; two-way door revertible via single PR `git revert`. |
| Plan version | `v0.2` |
| Date | `2026-12-12` |
| Status | `Approved` |
| Author | Antigravity AI Agent |

**Change log**
| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| v0.1 | 2026-12-12 | Initial governed plan for Phase `F2` following Phase `F1` merge (`d856e44`) | User requested `/plan-gov for Phase F2` | n/a |
| v0.2 | 2026-12-12 | Addressed automated review Round 1 (2 MAJOR + 3 MINOR): verified `backupImporter.js:202-217` consumes `COLLECTIONS_TO_EXPORT` directly and expanded `T3` to run a real EJSON export→restore round-trip; explicitly scoped `getPortfolioCashFlows()`/`getRealizedPnL()` to `{ user, deletedAt: null }` (including `status: 'exited'`) and added a fully exited position to `T1`; fixed `backupRoundTripReplSet.test.js` filename in A1; added frontend test for `ComprehensiveReportPage` Whole vs. Fractional breakdown in T4; aligned historical `periodEnd` behavior with `RealEstate` in `comprehensiveReportService.js:402-410` | Automated plan review Round 1 (`APPROVED WITH CHANGES`) | No (pre-approval) |

---

## 1. Summary

- **Problem / context:** Phase `F1` (`d856e44`) delivered standalone `FractionalProperty` CRUD, SAFE rental distributions, Nawy installment schedules, partial/early-resale exits, opt-in ledger bridges, and the `/real-estate?tab=fractional` UI. However, fractional real estate positions are not yet rolled up into FinStat's canonical **Net Worth**, **Portfolio Holdings / XIRR / Realized P&L**, **Notification Bell**, **30/90-day Cash Flow Runway**, **Comprehensive Financial Report**, or **Database Backup/Export**.
- **Goal:** Wire `FractionalProperty` cleanly into all 6 cross-module pipelines on branch `phase-f2-fractional-rollups` — strictly honoring PRD §2.1 (SAFE & fully-funded Nawy at market value; Nawy installment plans at **Paid Capital Only** in Net Worth/Portfolio) — while keeping 100% of existing backend/frontend regression suites green.
- **Non-goals:**
  - Creating a separate `'Fractional Real Estate'` asset-class slice in Rebalancing/Allocation charts — per `/grill-me` alignment, fractional positions roll up into the existing `'Real Estate'` asset class (`R6 Won't`).
  - Frontend UI redesign of Dashboard or Portfolio charts (`R7 Won't` — they automatically consume the rolled-up `'Real Estate'` holdings from `portfolioService` & `netWorthService`).
- **Reversibility:** **Two-way door.** Additive roll-up reads in 5 backend services, additive `whole`/`fractional` sub-breakdown in `comprehensiveReportService.js`, and `'fractionalproperties'` in `backupExporter.js`; revertible in a single `git revert`.
- **Baseline and current behavior (cited):**
  - `backend/utils/portfolioService.js:401-435`: `getAllHoldings()` queries `RealEstate` (`assetType: 'Real Estate'`), `getPortfolioCashFlows()` & `getRealizedPnL()` omit `FractionalProperty`.
  - `backend/services/netWorthService.js:122-125`: derives `investedMarketValueInPiastres` directly from `portfolioService.getAllHoldings(userId)` (so adding `FractionalProperty` to `getAllHoldings()` automatically rolls it into canonical Net Worth and `NetWorthSnapshot`!).
  - `backend/services/notificationService.js:44-76`: aggregates `RecurringBill`, `CreditCard`, `Certificate`, and `Loan`; does not check pending `FractionalProperty.installments`.
  - `backend/services/cashFlowRunwayService.js:51-73`: projects `RecurringBill`, `CreditCard`, `Certificate`, and `Paycheck`; does not project pending `FractionalProperty.installments`.
  - `backend/services/comprehensiveReportService.js:401-411`: aggregates `RealEstate` only; no `FractionalProperty` roll-up or `whole`/`fractional` sub-breakdown.
  - `backend/utils/backupExporter.js:10-33`: `COLLECTIONS_TO_EXPORT` lists 22 collections; omits `'fractionalproperties'`.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R1** | Shall (`INIT-03` Portfolio, Net Worth & XIRR Roll-Up) | `backend/utils/portfolioService.js` shall include active `FractionalProperty` positions (`status !== 'exited'`) in `getAllHoldings()` under `assetType: 'Real Estate'` using `computeFractionalMetrics(doc)` (`currentValue = metrics.netWorthEquity`, `totalCost = metrics.activeCostBasis`, `sourceUrl: '/real-estate/fractional/' + doc._id`), include fractional cash flows (initial purchase/down payment outflow, paid installment outflows, SAFE net rental inflows, exit net proceeds inflows) in `getPortfolioCashFlows()`, and include fractional `exits[].realizedPnL` + SAFE `rentalPayouts[].netPayout` in `getRealizedPnL()`. `fractionalRealEstateService.js` mutations shall call `invalidatePortfolioCache(userId)`. | Given a user holds a SAFE position (550k market value, 9k net rent, 30k realized exit P&L) and a Nawy installment position (200k contract, 50k paid, 240k est. market value), When `portfolioService.getAllHoldings()` and `netWorthService.computeCanonicalNetWorth()` run, Then `Real Estate` holdings include `550,000` (SAFE) + `50,000` (Nawy paid capital only) = `600,000 EGP`, `netWorth` reflects `600,000 EGP`, and `getRealizedPnL()` includes fractional realized P&L + SAFE net rent. | Must |
| **R2** | Shall (`INIT-03` Notification Bell Roll-Up) | `backend/services/notificationService.js` (`getUpcomingNotifications`) shall query active `FractionalProperty` documents (`fundingType: 'installment'`, `deletedAt: null`) and emit `type: 'fractional_installment'` alerts for every `'pending'` installment with `dueDate <= windowEnd` (`severity: 'overdue'` if `dueDate < todayStart`, else `'upcoming'`), `amount: fromPiastres(inst.amountInPiastres)`, and deep-link `link: '/real-estate/fractional/' + prop._id`. | Given a Nawy installment position with 1 overdue installment and 1 upcoming installment within 7 days (plus 1 paid and 1 cancelled installment), When `GET /api/notifications/upcoming?days=7` is called, Then exactly 2 `fractional_installment` alerts are returned sorted with overdue first, deep-linking to `/real-estate/fractional/:id`, and excluding paid/cancelled installments. | Must |
| **R3** | Shall (`INIT-03` Cash Flow Runway Roll-Up) | `backend/services/cashFlowRunwayService.js` (`getCashFlowRunway`) shall query active `FractionalProperty` installment plans (`deletedAt: null`) and project every `'pending'` installment whose `dueDate` falls within `[windowStart, windowEnd]` as a projected outflow event (`type: 'fractional_installment'`, `direction: 'outflow'`, exact `amountInPiastres`). | Given a Nawy installment position with a 37,500 EGP pending installment due in 15 days and another due in 60 days, When `getCashFlowRunway(userId, 30)` runs, Then `outflowsInPiastres` includes `3750000` (only the 15-day installment), and `getCashFlowRunway(userId, 90)` includes both (`7500000`). | Must |
| **R4** | Shall (`INIT-03` Comprehensive Report Sub-Breakdown) | `backend/services/comprehensiveReportService.js` shall roll `FractionalProperty` into the Real Estate totals (`totalRealEstateAcquisitionCost += paidToDate`, `totalRealEstateMarketValue += netWorthEquity`) AND expose an additive `realEstateBreakdown: { whole: { count, acquisitionCost, marketValue }, fractional: { count, paidCapital, netWorthEquity, cumulativeNetRent, realizedPnL } }` field on the report payload. `ComprehensiveReportPage.js` shall render the Whole vs. Fractional sub-breakdown cleanly when fractional positions exist. | Given a user has 1 whole property (1M) and 1 SAFE position (550k equity, 9k rent), When `generateComprehensiveReport()` runs, Then Real Estate market value totals `1,550,000`, `realEstateBreakdown.whole` & `realEstateBreakdown.fractional` report exact figures, and existing `ComprehensiveReportPage.test.js` remains 100% green. | Must |
| **R5** | Shall (`INIT-03` Backup Export/Import Round-Trip) | Add `'fractionalproperties'` to `COLLECTIONS_TO_EXPORT` in `backend/utils/backupExporter.js` so full/user EJSON backups export and restore `FractionalProperty` documents seamlessly. | Given a user exports a backup with a `FractionalProperty` document and restores it via `backupImporter`, Then the `FractionalProperty` document (including nested `installments`, `rentalPayouts`, `exits` with integer piastres) round-trips intact. | Must |
| **R6** | — | Standalone `'Fractional Real Estate'` asset-class slice in Rebalancing/Allocation charts | *(Rolled into `'Real Estate'` per `/grill-me` decision)* | Won't (this release) |
| **R7** | — | Dashboard or Portfolio chart UI redesign | *(Consumes rolled-up `'Real Estate'` automatically)* | Won't (this release) |

### Non-Functional Requirements (NFRs)
- **NFR1 (Conservative Valuation & Piastre Parity):** Nawy installment positions MUST contribute `paidToDateInPiastres` (never unpaid contract commitment or paper appreciation) to `portfolioService`, `netWorthService`, and `comprehensiveReportService`.
- **NFR2 (Mock & Regression Safety):** Queries to `FractionalProperty.find(...)` inside `portfolioService.js`, `notificationService.js`, `cashFlowRunwayService.js`, and `comprehensiveReportService.js` must guard against unmocked returns (`Array.isArray(...)` / `try-catch` fallback to `[]` only in non-DB mock contexts where `FractionalProperty.find` is undefined) so all existing unit/integration suites stay 100% green.
- **NFR3 (Standards & Guardrails):** Backend ESLint 9 & Frontend ESLint 8 (`--max-warnings=0`), all 6 `AGENTS.md` guardrails, and `vite build` exit `0`.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**
| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | Adding `'fractionalproperties'` to `COLLECTIONS_TO_EXPORT` in `backupExporter.js` does not fail any hardcoded collection-count assertion in `backupExportImport.test.js` or `backupRoundTripReplSet.test.js`. | Existing backup tests assert exact `COLLECTIONS_TO_EXPORT.length === 22`. | Run `backupExportImport.test.js` & `backupRoundTripReplSet.test.js` in W3. | 2026-12-12 | Agent |
| **A2** | `portfolioService.getAllHoldings()` returning fractional positions with `assetType: 'Real Estate'` automatically rolls them into `netWorthService.computeCanonicalNetWorth()`, `netWorthSnapshotService.captureNetWorthSnapshot()`, and `rebalancingEngine`. | Any consumer filters strictly on `id.startsWith('re_')`. | Assert `netWorthService.computeCanonicalNetWorth()` includes fractional equity in RS integration test T1. | 2026-12-12 | Agent |

**Constraints**
- Zero new npm dependencies.
- Reuse `computeFractionalMetrics` from `backend/services/fractionalRealEstateService.js` as the single source of truth for fractional equity/paid-capital math across all 5 services.

**Dependencies**
- Phase `F1` (`FractionalProperty`, `fractionalRealEstateService.js`) merged at `d856e44`.

**Open Questions**
- None (all roll-up rules agreed in `/grill-me` and codified in `PRD.md`).

---

## 4. Technical Design

### 4.1 Portfolio, Net Worth & XIRR Roll-Up (`R1`)
- **`backend/utils/portfolioService.js`:**
  - Import `FractionalProperty` and `{ computeFractionalMetrics }` from `../services/fractionalRealEstateService`.
  - In `getAllHoldings(userId)`: right after section `6. REAL ESTATE`, query `FractionalProperty.find({ user: userObjectId, deletedAt: null, status: { $ne: 'exited' } })` via `runLean(...)`. For each doc, compute `m = computeFractionalMetrics(doc).metrics`; push holding with `id: 'frac_' + doc._id`, `assetType: 'Real Estate'`, `category: 'Real Estate'`, `quantity: m.remainingShares`, `unitLabel: 'Shares'`, `totalCost: m.activeCostBasis`, `currentValue: m.netWorthEquity`, `unrealizedPnL: m.unrealizedGain`, `priceStatus: 'manual'`, `sourceUrl: '/real-estate/fractional/' + doc._id`.
  - In `getPortfolioCashFlows(userId)`: query `{ user: userObjectId, deletedAt: null }` (**including `status: 'exited'` positions** so closed investments remain in portfolio XIRR); emit fractional initial outflow (`-downPayment` for installment or `-totalContractPrice` for fully funded on `purchaseDate`), paid installment outflows (`-amount` on `paidDate`), SAFE net rental inflows (`+netPayout` on `date`), and exit net proceeds inflows (`+netProceeds` on `date`).
  - In `getRealizedPnL(userId)`: query `{ user: userObjectId, deletedAt: null }` (**including `status: 'exited'` positions**); include `sum(exits.realizedPnL)` + `sum(rentalPayouts.netPayout)` under `realEstate` realized P&L.
- **`backend/services/fractionalRealEstateService.js`:**
  - Call `invalidatePortfolioCache(userId)` after `createFractionalProperty`, `updateFractionalProperty`, `addRentalPayout`, `deleteRentalPayout`, `payInstallment`, `updateInstallment`, `recordExit`, and `deleteFractionalProperty`.

### 4.2 Notification Bell & Cash Flow Runway (`R2`, `R3`)
- **`backend/services/notificationService.js`:**
  - Add `FractionalProperty.find({ user: userObjectId, deletedAt: null, fundingType: 'installment', status: { $ne: 'exited' } }).select('propertyName installments').lean()` to the parallel `Promise.all`.
  - For each `'pending'` installment with `dueDate <= windowEnd`, push alert `{ id: 'frac-inst-' + inst._id, type: 'fractional_installment', severity: dueDate < todayStart ? 'overdue' : 'upcoming', title: isOverdue ? 'Overdue installment: ...' : 'Upcoming installment: ...', subtitle: 'Nawy Shares Installment', amount: fromPiastres(inst.amountInPiastres), dueDate: dueDate.toISOString(), link: '/real-estate/fractional/' + prop._id }`.
- **`backend/services/cashFlowRunwayService.js`:**
  - Add `FractionalProperty.find({ user: userObjectId, deletedAt: null, fundingType: 'installment', status: { $ne: 'exited' } }).select('propertyName installments').lean()` to the parallel `Promise.all`.
  - For each `'pending'` installment with `dueDate >= windowStart && dueDate <= windowEnd`, add `inst.amountInPiastres` to `outflowsInPiastres` and push projected outflow event `{ date, type: 'fractional_installment', direction: 'outflow', label: 'Nawy Installment: ' + prop.propertyName, amount, amountInPiastres }`.

### 4.3 Comprehensive Report & Backup (`R4`, `R5`)
- **`backend/services/comprehensiveReportService.js`:**
  - Query `FractionalProperty.find({ user: userObjectId, deletedAt: null, purchaseDate: { $lte: periodEnd } }).lean()` via safe helper (matching how `RealEstate` at `comprehensiveReportService.js:402-410` reports current position valuation/cost for properties acquired on or before `periodEnd`).
  - Aggregate `fractionalPaidCapital`, `fractionalNetWorthEquity`, `fractionalCumulativeRent`, `fractionalRealizedPnL` via `computeFractionalMetrics(doc)`.
  - Add `fractionalPaidCapital` to `totalRealEstateAcquisitionCost` and `fractionalNetWorthEquity` to `totalRealEstateMarketValue`, and attach `realEstateBreakdown: { whole: { ... }, fractional: { ... } }` to the report output.
- **`frontend/src/pages/reports/ComprehensiveReportPage.js`:**
  - If `report.realEstateBreakdown?.fractional?.count > 0`, render a compact Whole vs. Fractional sub-breakdown line (`data-testid="real-estate-fractional-breakdown"`) in the Real Estate section (preserving all existing headings & `data-testid`s), covered by a new test case in `ComprehensiveReportPage.test.js`.
- **`backend/utils/backupExporter.js` & `backend/utils/backupImporter.js`:**
  - Add `'fractionalproperties'` to `COLLECTIONS_TO_EXPORT` in `backupExporter.js`. Verified at `backupImporter.js:202-217` that `normalizeAndValidateCollections()` imports `COLLECTIONS_TO_EXPORT` directly with no separate model allowlist or ordering required (`FractionalProperty` documents already persist canonical `*InPiastres` fields on creation).

### Files to Create / Modify
- `[MODIFY]` `backend/utils/portfolioService.js`, `backend/services/fractionalRealEstateService.js`
- `[MODIFY]` `backend/services/notificationService.js`, `backend/services/cashFlowRunwayService.js`
- `[MODIFY]` `backend/services/comprehensiveReportService.js`, `backend/utils/backupExporter.js`
- `[MODIFY]` `frontend/src/pages/reports/ComprehensiveReportPage.js`
- `[NEW]` `backend/tests/integration/fractionalRollups.test.js` (real RS tests for R1–R5)
- `[MODIFY]` `CHANGELOG.md`

### Decision-Gate Answers (for §5)
- **Compatibility:** Strictly additive roll-up values and additive `realEstateBreakdown` field; zero breaking API changes. **SemVer minor**.
- **Security (STRIDE):** All new queries strictly scoped to `userObjectId` and `deletedAt: null`; zero privilege escalation or tenant leakage.
- **Data and privacy:** No new PII; existing `.fs-privacy-mask` and `pino` scrubbing preserved.

### Quality Attributes Affected (ISO/IEC 25010)
- **Functional Suitability & Financial Accuracy:** Verified by R1–R5, NFR1.
- **Compatibility & Maintainability:** Verified by NFR2, NFR3.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|---|---|---|---|---|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Strictly additive roll-up & `realEstateBreakdown` field; zero breaking changes. **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | All queries strictly scoped to `{ user: userObjectId, deletedAt: null }`; read-only aggregation endpoints. |
| Standards: ESLint (backend 9 + frontend 8), `AGENTS.md` guards | GATE | Verification | `Verified` | Backend ESLint 9 (`--max-warnings=0`, 8 files), Frontend ESLint 8 (`--max-warnings=0`, 2 files), `tokens.js --check --fonts`, `lint-tones.js` (70 page / 73 total CSS, 0 violations), `lint-ratchet.js` (72 CSS, 0 regressions), `testid-guard.js`, `ui-coverage.js --assert-allowlist` (79 routes) — all exited `0`. |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audit confirmed 0 secrets committed. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved merge ("commit Phase F2, merge into main, and push", 2026-12-12). |
| CI: all checks pass | GATE | Verification | `Planned` | Local `vite build` (`30.18s`, 2,056 modules), backend RS Jest (5 suites), frontend Jest (2 suites, 22/22), and linters green; CI runs on push. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | Zero new PII; existing privacy masking preserved. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Working on dedicated branch `phase-f2-fractional-rollups`. |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `Verified` | Zero new npm dependencies added (`package.json` untouched). |
| Observability: structured `pino` logging (0 runtime `console.*`) | RECORD | Verification | `Verified` | Zero runtime `console.*` added. |
| Documentation: changelog | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` (`[Unreleased]`). |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Backend Real-RS Integration Tests (`backend/tests/integration/fractionalRollups.test.js`):** Real `MongoMemoryReplSet` verifying:
  - **T1 (`R1`, `NFR1`):** `portfolioService.getAllHoldings()`, `getPortfolioCashFlows()`, `getRealizedPnL()`, and `netWorthService.computeCanonicalNetWorth()` include SAFE market value (`550k`) + Nawy paid capital only (`50k`, NOT `240k`), plus SAFE rent & exit P&L.
  - **T2 (`R2`, `R3`):** `notificationService.getUpcomingNotifications(userId, 7)` surfaces overdue/upcoming pending Nawy installments (excluding paid/cancelled) deep-linking to `/real-estate/fractional/:id`, and `cashFlowRunwayService.getCashFlowRunway(userId, 30|90)` projects pending installments into outflows.
  - **T3 (`R4`, `R5`):** `comprehensiveReportService.generateComprehensiveReport()` sums Whole + Fractional Real Estate and returns exact `realEstateBreakdown`, and `COLLECTIONS_TO_EXPORT` includes `'fractionalproperties'`.
- **Regression, Guardrails & Build (T4):** `portfolioService.test.js`, `comprehensiveReportService.test.js`, `notificationsAndGoals.test.js`, `backupExportImport.test.js`, `ComprehensiveReportPage.test.js`, `calculations.spec.js`, backend/frontend ESLint (`--max-warnings=0`), all 6 `AGENTS.md` guardrails, and `vite build`.

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|---|---|---|---|---|---|
| **T1** | R1, NFR1 | Backend Integration (RS) | Seed active SAFE (550k market, 9k net rent, 30k partial exit P&L), active Nawy installment (200k contract, 50k paid, 240k est. valuation), AND a fully exited (`status: 'exited'`) Nawy position (+12.5k realized P&L) | `getAllHoldings()` Real Estate = `600k` (excludes exited); `computeCanonicalNetWorth().investedMarketValue` = `600k`; `getPortfolioCashFlows()` & `getRealizedPnL()` include BOTH active AND fully exited positions (`30k + 12.5k + 9k = 51.5k`) | Using contract/market value for Nawy installment or filtering out `status: 'exited'` in cash flows / realized P&L fails T1 |
| **T2** | R2, R3 | Backend Integration (RS) | Seed Nawy installment plan with overdue (-2d), upcoming (+5d), 15d, 60d pending + 1 paid + 1 cancelled installments | `getUpcomingNotifications(7)` returns 2 alerts (overdue first) with `/real-estate/fractional/:id`; `getCashFlowRunway(30)` includes 5d + 15d; `(90)` includes 60d too | Omitting installment filter or including paid/cancelled fails T2 |
| **T3** | R4, R5 | Backend Integration (RS) | Seed 1 whole property (1M) + 1 SAFE (550k equity, 9k rent) + 1 Nawy installment; run `generateComprehensiveReport()`, then run a real EJSON `exportBackupToJson()` -> drop collection -> `importBackupBuffer()` round-trip | `realEstateBreakdown.whole` = `1M`, `fractional` = `600k` & `9k` rent, combined total = `1.6M`; restored `FractionalProperty` documents (including nested `installments`, `rentalPayouts`, `exits` piastres) match original 100% | Omitting sub-breakdown or failing real EJSON export/restore round-trip fails T3 |
| **T4** | R4, NFR2, NFR3 | Regression, UI, Guardrails & Build | Run `portfolioService.test.js`, `comprehensiveReportService.test.js`, `notificationsAndGoals.test.js`, `backupExportImport.test.js`, `backupRoundTripReplSet.test.js`, `ComprehensiveReportPage.test.js` (including new Whole vs. Fractional breakdown assertion), `calculations.spec.js`, ESLint (`--max-warnings=0`), 6 guardrails, `vite build` | All checks exit `0` | Any regression in existing services, report UI sub-breakdown, or backup tests fails T4 |

**Traceability checks:**
- [x] Every Must requirement (R1–R5) has at least one falsifiable test (T1–T3).
- [x] Every requirement except `Won't` rows (R6–R7) has acceptance criteria.
- [x] No orphan tests.

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R5) implemented and verified
- [x] All planned tests (T1–T4 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Backend ESLint 9 & Frontend ESLint 8 (`--max-warnings=0`) + all 6 `AGENTS.md` guardrails green
- [x] **[GATE]** `cd frontend && npm run build` (`vite build`) succeeds
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [x] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` *(except post-commit Review & CI gates)*
- [x] `CHANGELOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** `TOP3` | Existing unit tests (`portfolioService.test.js`, `comprehensiveReportService.test.js`) mock `RealEstate` but do not mock `FractionalProperty` | 2 | 2 | **4 (Med)** | Y | Guard `FractionalProperty.find(...)` with `runLean` / safe `Array.isArray` fallback when unmocked | Run both unit suites in T4 | Agent | Regression T4 | 2026-12-12 |
| **K2** `TOP3` | Double-counting fractional cash outflows when `syncToLedger: true` in `getPortfolioCashFlows()` | 1 | 3 | **3 (Low)** | Y | `getPortfolioCashFlows()` tracks investment asset cash flows directly (excluding `Expenditure` rows), matching how `Trade`/`Gold`/`Certificate` work | Verified in RS test T1 | Agent | Backend RS test T1 | 2026-12-12 |
| **K3** `TOP3` | Adding `'fractionalproperties'` to `COLLECTIONS_TO_EXPORT` breaks a hardcoded length check in `backupExportImport.test.js` | 1 | 2 | **2 (Low)** | Y | Run `backupExportImport.test.js` in T4 and verify dynamic collection handling | Update only if a stale hardcoded count exists | Agent | Regression T4 | 2026-12-12 |

---

## 9. Delivery Plan

- **Estimation basis:** Additive cross-module roll-ups across 5 backend services, 1 frontend report sub-breakdown, and real-RS + regression tests.
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **W1** | Create branch `phase-f2-fractional-rollups`; update `portfolioService.js`, `fractionalRealEstateService.js` (`invalidatePortfolioCache`), `notificationService.js`, `cashFlowRunwayService.js`, `comprehensiveReportService.js`, `backupExporter.js` | — | 1.5–2.0 h | R1–R5 |
| **W2** | Add compact Whole vs. Fractional sub-breakdown display in `ComprehensiveReportPage.js` | W1 | 0.5–0.75 h | R4 |
| **W3** | Write `fractionalRollups.test.js` (real RS); run all regression suites, ESLint, 6 `AGENTS.md` guardrails, and `vite build`; update `CHANGELOG.md` | W2 | 1.0–1.25 h | T1–T4, DoD |

- **WBS Baseline:** Total **3.5 h** (sum of range midpoints: `1.75 + 0.625 + 1.125`), task count **3**.
- **Milestones:** M1 (All 5 backend roll-ups + RS tests green, Confidence: High) → M2 (Report UI + all regressions + guardrails + `vite build` green, Confidence: High).
- **Rollout:** Merge `phase-f2-fractional-rollups` into `main` after local verification & user review (completes Initiative 03!).
- **Rollback plan:** Single-PR `git revert`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all 3 tasks (W1–W3) in ~8 min wall-clock agent execution vs **3.5 h** WBS baseline (0 scope additions; caught and updated hardcoded `22` worksheet count in `backupExportImport.test.js` to `COLLECTIONS_TO_EXPORT.length` per Risk K3).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R5) has at least one falsifiable test (T1–T3); no orphan tests
- [x] Every NFR (NFR1–NFR3) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (all resolved via `/grill-me`)
- [x] Every assumption (A1–A2) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=4`, `K2=3`, `K3=2`)
- [x] Rollback and reversibility stated (§1, §9)
- [x] Every Decision item in §5 is `Decided` with its answer stated, and every Verification item is `Planned` or `N/A: reason`
- [x] T3 ADRs/rehearsal: `N/A (T2)`
- [x] Tier matches the work (T2), tier reason names exclusion checks performed, no required sections omitted
- [ ] **Approver citation spot-check: three citations verified by the approver before approval (recorded in §11).**

---

## 11. Approval Record

Required approvers: **one** (Tier T2).

| Plan version | Approver (name + role) | Decision | Scope approved | Source (link / quote) | Date | Spot-check & conditions |
|---|---|---|---|---|---|---|
| `v0.2` | User (Repo Owner) | `Approved` | R1–R5 (`INIT-03` Phase `F2`) | User chat message: "start execution" (2026-12-12) | 2026-12-12 | Automated review Round 2 🟢 APPROVED (0 Blockers, 0 Major, 0 Minor) |
