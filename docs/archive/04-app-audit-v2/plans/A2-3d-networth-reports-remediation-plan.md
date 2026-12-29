# Phase `A2-3d`: Canonical Net Worth, Portfolio XIRR, Reports, Rebalancing, Family Rollup & Data Remediation — Implementation Plan

> **Roadmap Parent**: Phase `A2-3` (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md`) — Final Sub-Phase 4 of 4 (`A2-3a` → `A2-3b` → `A2-3c` → **`A2-3d`**)  
> **Branch**: `phase-a2-3d-networth-reports-remediation`  
> **Scope (7 Verified Findings + Mandatory Data Remediation & Shadow-Read Window)**: `AUD2-FUNC-002` (Critical), `AUD2-FUNC-007` (Critical), `AUD2-FUNC-008` (Critical), `AUD2-FUNC-009` (High), `AUD2-FUNC-017` (High), `AUD2-FUNC-018` (High), `AUD2-BE-005` (Med), plus `remediateA2_3Data.js`  
> **Prerequisite**: `A2-3a` (`73db64c`), `A2-3b` (`b7b53ec`), and `A2-3c` (`efddeec`) merged to `main` and CI green.

---

## Goal Description

Phase `A2-3d` completes Phase `A2-3` by introducing a single canonical Net Worth engine (`netWorthService.js`) with feature-flagged (`USE_CANONICAL_NET_WORTH=false`) shadow-read divergence telemetry, fixing Portfolio XIRR / ROI / Realized P&L / Stock Net Top-Ups, repairing all 7 aggregation & unit defects in `comprehensiveReportService.js`, fixing `rebalancingEngine.js`, parallelizing & adding real debt totals to the Family Rollup endpoint, and delivering the idempotent dry-run + execute + rollback data remediation suite.

Key outcomes:
1. **Canonical `netWorthService.js` + `USE_CANONICAL_NET_WORTH` Shadow-Read Window (`AUD2-FUNC-002`)**: Unifies Net Worth (`Bank + Cash + Prepaid + BrokerCash + Invested Market Values + Lending Receivables - Credit Card Liabilities`) across `portfolioService.js`, `fxService.js`, `comprehensiveReportService.js`, and `useDashboardData.js`. Behind `USE_CANONICAL_NET_WORTH=false`, surfaces persist privacy-safe shadow-read divergence metrics (`NetWorthShadowMetric`, zero raw user balances) + `pino` warnings for the 7-day validation window before flipping `USE_CANONICAL_NET_WORTH=true`.
2. **Portfolio XIRR, Stock Net Top-Ups & Dividend-Only Realized P&L (`AUD2-FUNC-007`, `AUD2-FUNC-017`)**: Excludes salary Bank/Cash/Prepaid (`assetType === 'Cash'`) from XIRR/ROI terminal values; includes certificate interest payout & withdrawal inflows in `getPortfolioCashFlows()`; returns `Math.max(0, net)` in `getStockNetTopUps()`; and includes dividend-only positions in `getRealizedPnL()`.
3. **Comprehensive Report & Budget Calculator Reuse (`AUD2-FUNC-008`, `AUD2-FUNC-018`)**: Filters living expenses to `transactionType: 'W'` while including credit card purchases (excluding card settlements), honors `splits` without `$unwind` double-counting, uses `totalValue` for dividends/coupons, signs `CardTransaction.type` for `totalCardCharged`, computes pro-rata `estimatedAccruedInterest` via `interestAccrual.js`, converts `loans` summary from piastres to EGP via `fromPiastres()`, and reuses `budgetCalculator.calculateBudgetProgress()`.
4. **Rebalancing Engine (`AUD2-FUNC-009`)**: Replaces `stockTopUps - categoryTotals.stocks` with `portfolioService.getNetBrokerCash(userId)` and includes `'realEstate'` in `allocations` when `excludeRealEstate === false` so percentages sum to `100%`.
5. **Family Rollup Real Debts & Parallelization (`AUD2-BE-005`)**: Computes real credit card liabilities per member and parallelizes member summary lookups with `Promise.all`.
6. **Mandatory Data Remediation & Reconciliation Script (`backend/scripts/remediateA2_3Data.js`)**: Idempotent `--dry-run` (default) / `--execute` / `--rollback <snapshot>` script with pre-mutation JSON backup snapshot covering all 5 roadmap remediation areas (legacy split tags, drifted `incomeBridge` running balances, opt-in mis-taxed paycheck review report, desynced credit card `paidAmount`/allocations, and pre-remediation Net Worth snapshot audit).

---

## User Review Required

> [!IMPORTANT]
> **Feature-Flagged Net Worth Rollout (`USE_CANONICAL_NET_WORTH`)**:
> - Per `13-IMPLEMENTATION-ROADMAP.md`, `USE_CANONICAL_NET_WORTH` defaults to `'false'` on deployment so existing production responses remain stable during the 7-day shadow-read comparison window while `NetWorthShadowMetric` collects `comparisonCount`, `divergenceCount`, and `maxDeltaPiastres` (with **zero** raw user balances or user IDs stored).
> - Setting `USE_CANONICAL_NET_WORTH=true` switches `/api/portfolio/summary`, `/api/reports/comprehensive`, and `/api/golds/purchasing-power` onto the identical canonical Net Worth value.
> - Dashboard (`useDashboardData.js`) is updated in this phase to include `cash` and `prepaid` alongside `bank` (matching `bank + cash + prepaid`), verified against `frontend/tests/calculations.spec.js`.

---

## Proposed Changes

### 1. Canonical Net Worth Service, Shadow Metric Model & Env Flag (`AUD2-FUNC-002`)

#### [MODIFY] [envValidator.js](file:///d:/Projects/FinStat/backend/config/envValidator.js)
- Add `USE_CANONICAL_NET_WORTH: z.enum(['true', 'false']).optional()` to `envSchema`.

#### [NEW] [NetWorthShadowMetric.js](file:///d:/Projects/FinStat/backend/models/NetWorthShadowMetric.js)
- Lightweight aggregate telemetry collection (zero PII / zero raw balances):
  - Fields: `surface` (`'portfolio_summary' | 'comprehensive_report' | 'purchasing_power'`), `dateBucket` (`YYYY-MM-DD`), `comparisonCount`, `divergenceCount`, `maxDeltaPiastres`, `lastDivergedAt`.
  - Indexes: unique `{ surface: 1, dateBucket: 1 }` and TTL `{ updatedAt: 1 }` (`expireAfterSeconds: 30 * 86400`).

#### [NEW] [netWorthService.js](file:///d:/Projects/FinStat/backend/services/netWorthService.js)
- `isCanonicalNetWorthEnabled()` → `process.env.USE_CANONICAL_NET_WORTH === 'true'`.
- `computeCanonicalNetWorth(effectiveUserId, { forceRefresh = false, holdings = null, netBrokerCash = null } = {})`:
  - Loads latest active `Expenditure` (`sort({ date: -1, _id: -1 })`) and reads `bank`, `cash`, `prepaid` in integer piastres (preserving negative/overdraft balances — never dropping `<= 0`).
  - Uses provided `holdings` (or calls `portfolioService.getAllHoldings`) to sum `investedMarketValue` across non-Cash holdings (`h.assetType !== 'Cash'`).
  - Uses provided `netBrokerCash` (or calls `portfolioService.getNetBrokerCash`).
  - Queries `lendingService.getSummaryAggregate(userObjectId)` for `lendingReceivablesInPiastres` (`totalOutstanding || 0`). *(Verified against `backend/models/Loan.js`: FinStat's `Loan` schema strictly tracks peer-to-peer receivables lent by the user and has no `type: 'borrowed'` field; we include `borrowedLoanLiabilitiesInPiastres = Number(loansSummary.totalBorrowedLiabilities || 0)` so `totalLiabilities = creditCardLiabilities + borrowedLoanLiabilities` remains forward-compatible if borrowed personal loans are added later.)*
  - Queries `CardTransaction.aggregate` (`type: { $in: ['Purchase', 'Installment'] }`, `status: { $in: ['Due', 'Partial'] }`, `deletedAt: null`) for `creditCardLiabilitiesInPiastres`.
  - Returns exact integer-piastre-derived breakdown: `{ liquidBank, liquidCash, liquidPrepaid, brokerCash, totalLiquidAssets, investedMarketValue, lendingReceivables, creditCardLiabilities, borrowedLoanLiabilities, totalAssets, totalLiabilities, netWorth, netWorthInPiastres }`.
- `recordShadowComparison({ surface, legacyNetWorth, canonicalNetWorth })`:
  - Computes `deltaPiastres = Math.abs(toPiastres(canonicalNetWorth) - toPiastres(legacyNetWorth))`.
  - Atomically upserts `NetWorthShadowMetric` (`$inc` `comparisonCount` & `divergenceCount`, `$max` `maxDeltaPiastres`) and logs `logger.warn({ surface, deltaPiastres }, 'networth_shadow_divergence')` when `deltaPiastres > 1` (swallowing DB errors so shadow telemetry never fails user requests).

---

### 2. Portfolio Service (XIRR, Realized P&L, Stock Net Top-Ups & Canonical Net Worth) (`AUD2-FUNC-002`, `AUD2-FUNC-007`, `AUD2-FUNC-017`)

#### [MODIFY] [portfolioService.js](file:///d:/Projects/FinStat/backend/utils/portfolioService.js)
1. **`AUD2-FUNC-017` (`getStockNetTopUps`, line 723-724)**: Return `Math.max(0, net)` instead of falling back to gross `topUps` when `net <= 0`.
2. **`AUD2-FUNC-017` (`getRealizedPnL`, line 637)**: Include dividend-only stock positions (`if (costResult.totalSharesSold > 0 || costResult.totalDividendValue > 0)`).
3. **`AUD2-FUNC-007` (`getPortfolioCashFlows`, lines 571-578)**: Include certificate interest payouts & withdrawal redemptions (`Expenditure.find({ user: userObjectId, linkedCertificateId: { $ne: null }, bridgeDirection: 'inflow', deletedAt: null }).select('date transactionValue')`) as positive inflows (`+Math.abs(exp.transactionValue)` on `exp.date`).
4. **`AUD2-FUNC-007` & `AUD2-FUNC-002` (`getPortfolioSummary`, lines 848-890)**:
   - Compute `investedHoldings = holdings.filter((h) => h.assetType !== 'Cash')`, `investedCurrentValue`, and `investedCostBasis`.
   - Pass `investedTerminalValue = investedCurrentValue + netBrokerCash` (excluding salary Bank/Cash/Prepaid!) to `getPortfolioCashFlows()` and `calculateROI(investedTotalCost, investedCurrentValue, realizedPnL)`.
   - Compute `canonicalNetWorthData = await netWorthService.computeCanonicalNetWorth(effectiveUserId, { forceRefresh, holdings, netBrokerCash })`.
   - Always include `netBrokerCash` and `canonicalNetWorth: canonicalNetWorthData.netWorth` in the returned summary; when `isCanonicalNetWorthEnabled()` is `true`, set `netWorth = canonicalNetWorthData.netWorth` (otherwise keep legacy `totalCurrentValue + netBrokerCash` and call `recordShadowComparison({ surface: 'portfolio_summary', ... })`).

---

### 3. FX Service, Rebalancing Engine, Comprehensive Report & Family Rollup (`AUD2-FUNC-002`, `AUD2-FUNC-008`, `AUD2-FUNC-009`, `AUD2-FUNC-018`, `AUD2-BE-005`)

#### [MODIFY] [fxService.js](file:///d:/Projects/FinStat/backend/services/fxService.js)
- **`AUD2-FUNC-002` (lines 18-43)**:
  - Compute `canonical = await netWorthService.computeCanonicalNetWorth(userId, { forceRefresh: Boolean(options.forceRefresh) })`.
  - Compute non-double-counted `netWorthEgp`: when `isCanonicalNetWorthEnabled()` is `true`, use `canonical.netWorth`; when `false`, fix the double-counting of `liquidBalances` (excluding `Cash` holdings already inside `portfolioSummary.totalCurrentValue` or using `canonical.totalLiquidAssets + canonical.investedMarketValue`) and call `recordShadowComparison({ surface: 'purchasing_power', legacyNetWorth, canonicalNetWorth: canonical.netWorth })`.

#### [MODIFY] [rebalancingEngine.js](file:///d:/Projects/FinStat/backend/utils/rebalancingEngine.js)
- **`AUD2-FUNC-009` (lines 69-102)**:
  - Replace `stockTopUps - categoryTotals.stocks` with `const uninvestedCash = await portfolioService.getNetBrokerCash(userId); categoryTotals.cash += Math.max(0, Number(uninvestedCash) || 0);`.
  - Build `activeCategories = excludeRealEstate ? ASSET_TYPE_CATEGORIES : [...ASSET_TYPE_CATEGORIES, 'realEstate']` and map `allocations` over `activeCategories` so `realEstate` appears in `allocations` and percentages sum to `100%` when `excludeRealEstate === false`.

#### [MODIFY] [comprehensiveReportService.js](file:///d:/Projects/FinStat/backend/services/comprehensiveReportService.js)
- **`AUD2-FUNC-008` & `AUD2-FUNC-018`**:
  1. Living expenses query (`lines 116-128`): require `transactionType: 'W'`, exclude `linkedCardPaymentId: { $ne: null }` (settlements) and all investment/income bridges, while **including** credit card purchases (`$or: [{ autoGenerated: { $ne: true } }, { linkedCardTransactionId: { $ne: null } }]`).
  2. `spendByCategory` (`lines 160-191`): compute in-memory from the filtered `expenditures` array — when `Array.isArray(e.splits) && e.splits.length > 0`, attribute each `split.amount` to `split.category`; otherwise attribute `e.transactionValue` once to `e.categories?.[0] || 'Uncategorized'` (eliminating `$unwind` double-counting).
  3. `totalDividendIncome` (`line 274`): use `Number(t.totalValue) || Number(t.price) || 0`.
  4. `totalCouponIncome` (`line 313`): use `Number(mt.totalValue) || Number(mt.price) || 0`.
  5. `totalCardCharged` (`lines 230-237`): add for `Purchase`/`Installment`; subtract for `Refund`/`Payment`.
  6. `estimatedAccruedInterest` (`lines 359-369`): compute pro-rata accrual within `[Math.max(cert.startDate, periodStart), Math.min(periodEnd, cert.maturityDate || periodEnd, cert.status === 'withdrawn' && cert.withdrawalDate ? cert.withdrawalDate : periodEnd)]` using `calculateAccruedInterest` from `interestAccrual.js`.
  7. `budgetUtilization` (`lines 407-444`, `AUD2-FUNC-018`): call `await budgetCalculator.calculateBudgetProgress(userObjectId, b)` for each budget instead of the raw aggregate.
  8. `loans` (`lines 587-594`): convert `totalBorrowed`, `totalRepaid`, `totalOutstanding`, and each `topDebtors` entry's balance from piastres to EGP via `fromPiastres()`.
  9. **Executive KPI Net Worth (`AUD2-FUNC-002`)**: call `netWorthService.computeCanonicalNetWorth(userObjectId)` — when `isCanonicalNetWorthEnabled()` is `true`, populate `kpi.netWorth`, `kpi.liquidAssets`, `kpi.investedAssets`, and `kpi.totalLiabilities` from canonical Net Worth; when `false`, record `recordShadowComparison({ surface: 'comprehensive_report', legacyNetWorth: netWorth, canonicalNetWorth: canonical.netWorth })`.

#### [MODIFY] [users.js](file:///d:/Projects/FinStat/backend/routes/users.js)
- **`AUD2-BE-005` (lines 552-595)**:
  - Parallelize member lookups with `Promise.all(membersList.map(...))`.
  - Mandate that each member's `totalAssets`, `totalDebts`, and `netWorth` are sourced directly from `netWorthService.computeCanonicalNetWorth(u._id.toString())` (`totalDebts = canonical.totalLiabilities`, `totalAssets = canonical.totalAssets`, `netWorth = canonical.netWorth`), alongside `holdingsCount` from `portfolioService.getPortfolioSummary(u._id.toString())`, guaranteeing 100% parity between Family Rollup and individual Net Worth summaries across all card and loan liabilities.

---

### 4. Dashboard Liquid Balances Parity (`AUD2-FUNC-002`)

#### [MODIFY] [useDashboardData.js](file:///d:/Projects/FinStat/frontend/src/pages/dashboard/useDashboardData.js)
- **`AUD2-FUNC-002` (lines 191, 206-223, 272)**: Include `cashBalance = safeNumber(safeObject(bankAccountData).cash)` and `prepaidBalance = safeNumber(safeObject(bankAccountData).prepaid)` alongside `bankBalance` (`totalLiquidCash = bankBalance + cashBalance + prepaidBalance`) in `totalPaid`, `totalCurrent`, and `netWorth`, returning `cashBalance` and `prepaidBalance` cleanly without altering any existing `data-testid` or `calculations.spec.js` contract.

---

### 5. Mandatory Data Remediation & Reconciliation Script (`13-IMPLEMENTATION-ROADMAP.md`)

#### [NEW] [remediateA2_3Data.js](file:///d:/Projects/FinStat/backend/scripts/remediateA2_3Data.js)
- Idempotent CLI + exportable module (`runRemediation({ execute, recomputePaychecks, snapshotPath, userId })`, `rollbackRemediation(snapshotPath)`):
  - **Dry-run by default** (`--dry-run`); writes pre-mutation JSON backup snapshot before any `--execute` mutation; supports `--rollback <snapshotPath>` to restore original field values.
  - Covers all 5 remediation targets:
    1. **Stock Splits**: finds legacy `Trade({ type: 'Split', appliedDynamically: { $ne: true }, deletedAt: null })` matching a dynamic `CorporateAction` (`type: 'split'`, same user/broker/stock/day/ratio) and sets `appliedDynamically: true`.
    2. **Drifted `incomeBridge` Running Balances**: replays active `Expenditure` documents chronologically per user sorted deterministically by `{ date: 1, _id: 1 }` in integer piastres, detects rows where `runningBalancesInPiastres` diverges by `> 0`, and repairs on `--execute`.
    3. **Mis-Taxed Historical Paychecks**: scans active `Paycheck` records containing `isTaxable: false` components, computes expected tax vs stored tax, and outputs a **review-only report** (mutates only if explicitly opted in via `--recompute-paychecks`, never silently altering filed tax history).
    4. **Desynchronized Credit Card `paidAmount` / `status`**: checks `CardTransaction` rows where `paidAmountInPiastres !== toPiastres(paidAmount)` or `status` disagrees with `paidAmountInPiastres` vs `amountInPiastres`, repairing consistency on `--execute`.
    5. **Historical Net Worth / XIRR Audit Summary**: records pre-remediation vs canonical Net Worth delta summary (`maxDeltaPiastres`, user count) without storing raw balances in logs.

---

## Verification Plan

### Automated Tests
1. **Existing Backend Suites**:
   ```powershell
   cd d:\Projects\FinStat\backend
   npx jest --runInBand tests/unit/utils/portfolioService.test.js tests/unit/rebalancingEngine.test.js tests/unit/comprehensiveReportService.test.js tests/unit/budgetCalculator.test.js tests/unit/mwrrCashFlowDoubleCounting.test.js tests/integration/portfolioApi.test.js tests/integration/reportsApi.test.js tests/integration/rebalancingApi.test.js
   ```
2. **New Dedicated Regression Suites**:
   - `backend/tests/integration/a2_3dNetWorthAndReports.test.js`:
     - **`AUD2-FUNC-002`**: Seeds Bank, Cash, Prepaid, Broker Cash, Stocks, Mutual Funds, Gold, Certificates, Currency, Real Estate, Lending Receivables, and Credit Card Liabilities; asserts **identical** Net Worth across `/api/portfolio/summary`, `/api/reports/comprehensive`, and `/api/golds/purchasing-power` when `USE_CANONICAL_NET_WORTH=true`, and verifies `NetWorthShadowMetric` persists `comparisonCount`/`divergenceCount`/`maxDeltaPiastres` (with zero raw balances) when `USE_CANONICAL_NET_WORTH=false`.
     - **`AUD2-FUNC-007` & `AUD2-FUNC-017`**: Adds `100,000 EGP` salary Bank deposit and verifies Portfolio XIRR is unchanged; verifies certificate interest inflows appear in cash flows; verifies `getStockNetTopUps` returns `0` when withdrawals exceed top-ups and `getRealizedPnL` includes dividend-only positions.
     - **`AUD2-FUNC-008` & `AUD2-FUNC-018`**: Verifies `comprehensiveReportService` excludes `'T'`/`'na'` from `totalSpent`, includes credit card purchases, does not double-count multi-category/split expenses, uses `totalValue` for dividends/coupons, computes pro-rata accrued interest, returns `loans` in EGP (not piastres), and matches `budgetCalculator`.
     - **`AUD2-FUNC-009`**: Verifies `rebalancingEngine` uses `getNetBrokerCash` and includes `realEstate` in `allocations` summing to `100%` when `excludeRealEstate === false`.
     - **`AUD2-BE-005`**: Verifies Family Rollup returns real credit card `totalDebts > 0` and accurate `netWorth = totalAssets - totalDebts`.
   - `backend/tests/integration/dataRemediation.test.js`: Verifies `remediateA2_3Data.js` dry-run, execute, idempotent second run (`0` changes), and `--rollback` snapshot restoration across split tags, drifted balances, mis-taxed paycheck reporting, and card `paidAmount` sync.
3. **Frontend Regression Verification**:
   ```powershell
   cd d:\Projects\FinStat\frontend
   npx react-scripts test --watchAll=false src/pages/dashboard
   ```
   *(Plus Playwright `calculations.spec.js` check / frontend ESLint on `useDashboardData.js`.)*
4. **Static Analysis**:
   ```powershell
   cd d:\Projects\FinStat\backend
   npx eslint --max-warnings=0 config/envValidator.js models/NetWorthShadowMetric.js services/netWorthService.js utils/portfolioService.js services/fxService.js utils/rebalancingEngine.js services/comprehensiveReportService.js routes/users.js scripts/remediateA2_3Data.js tests/integration/a2_3dNetWorthAndReports.test.js tests/integration/dataRemediation.test.js
   ```
5. **Documentation & Governance**:
   - Save approved plan copy to `docs/plans/02-app-audit-v2/plans/A2-3d-networth-reports-remediation-plan.md`.
   - Update `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.
