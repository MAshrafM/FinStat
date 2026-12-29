# 03 — Domain A: Functional Correctness & Financial Accuracy Audit

> **Domain**: A — Functional Correctness & Financial Calculations  
> **Scope**: `backend/utils/*`, `backend/services/*`, `backend/routes/*`, `backend/jobs/*`, `frontend/src/utils/*`, `frontend/src/pages/dashboard/useDashboardData.js`, `frontend/src/context/DataContext.js`  
> **Summary**: **8 Critical**, **11 High**, **8 Medium**, **1 Low** (28 findings, all **Confirmed Defects**)

---

## 1. Critical Findings

### `AUD2-FUNC-001` — Double-Application of Stock Splits (`ratio^2` Shares, `price / ratio^2`)
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Medium
- **Module**: Trades / Corporate Actions / Cost Basis
- **Files & Lines**:
  - `backend/utils/corporateActionEngine.js:71-111, 124-180`
  - `backend/utils/costBasisEngine.js:186-197`
  - `backend/services/tradeExecutionService.js:95-122`
  - `backend/utils/portfolioService.js:89-108`
  - `backend/utils/tradeValidator.js:51-57`
- **Problem & Evidence**: `createSplitWizard` creates **both** a `CorporateAction` (`appliedDynamically: true`, line 145) **and** a `Trade` (`type: 'Split', splitRatio: Number(ratio)`, lines 167, 175). `getPortfolioSummary` and `getAllHoldings` first run `applyCorporateActions(rawTrades, corporateActions)` (multiplying pre-split shares by `ratio` and dividing price by `ratio`), then feed the already-adjusted trades to `calculateCostBasis()`, which hits `else if (type === 'Split')` (`costBasisEngine.js:186-197`) and multiplies `lot.shares`, `lot.remainingShares`, and `totalSharesBought` by `ratio` **a second time**. Meanwhile `tradeValidator.js:51-57` ignores `type === 'Split'`.
- **Impact**: A 2:1 split turns 100 shares into **400 shares** at 1/4 cost; oversell validation disagrees with displayed holdings by a factor of `ratio`.
- **Recommended Solution**: In `costBasisEngine.js`, skip `type === 'Split'` trades when dynamic `CorporateAction`s have already been applied (or mark wizard-generated split audit trades with `appliedDynamically: true` and skip them in `costBasisEngine`), and unify `tradeValidator.js` to apply dynamic corporate actions before checking sellable shares.
- **Dependencies**: None
- **Verification**: Unit + integration tests running `createSplitWizard` (2:1 and 3:1) followed by `getPortfolioSummary`, `getAllHoldings`, and `validateAvailableShares`, asserting exact `2x` shares and `0.5x` cost basis.

### `AUD2-FUNC-002` — Four Divergent Net Worth Formulas (Omissions & Double-Counting)
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: High
- **Module**: Net Worth / Dashboard / Reports / FX Purchasing Power / Portfolio
- **Files & Lines**:
  - `backend/services/comprehensiveReportService.js:330-338, 389, 497-501`
  - `backend/services/fxService.js:19-42`
  - `frontend/src/pages/dashboard/useDashboardData.js:191, 206-223, 272`
  - `backend/utils/portfolioService.js:433-502, 825, 838-851`
- **Problem & Evidence**:
  1. `comprehensiveReportService.js:497-501`: `liquidAssets = totalForexValuationEGP` **omits Bank, Cash, and Prepaid** + broker cash; `investedAssets` sums period buy volumes without subtracting sells or sold gold/real estate.
  2. `fxService.js:19-42`: `portfolioService.getPortfolioSummary()` already includes `liquidBank + liquidCash + liquidPrepaid` inside `totalCurrentValue`; `fxService.js:30-42` adds `latestExp` balances **a second time** (double-counting cash), reads `portfolioSummary?.netBrokerCash` which is never returned (always `0`), and omits liabilities/receivables.
  3. `useDashboardData.js:191, 272`: Includes `bank` only — **omits `cash` and `prepaid`**.
  4. `portfolioService.js:433-502`: Drops negative/overdraft balances (`if (liquidBank > 0)`) and omits credit card liabilities & lending receivables.
- **Impact**: Users see up to four different Net Worth totals across Dashboard, Portfolio, Purchasing Power, and Comprehensive Report.
- **Recommended Solution**: Create a single canonical `backend/services/netWorthService.js` (`Bank + Cash + Prepaid + BrokerCash + Invested Market Values + Lending Receivables - Credit Card Liabilities`) and consume it across all 4 surfaces.
- **Dependencies**: `AUD2-FUNC-005`, `AUD2-FUNC-006`
- **Verification**: Cross-surface integration test seeding all asset/liability classes and asserting identical Net Worth across `/api/portfolio/summary`, `/api/reports/comprehensive`, `/api/golds/purchasing-power`, and Dashboard.

### `AUD2-FUNC-003` — Non-Taxable Salary Components (`isTaxable: false`) Are Still Taxed
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Low
- **Module**: Payroll / Tax Engine
- **Files & Lines**: `backend/utils/salaryCalculator.js:176-178, 212-224`, `backend/utils/taxCalculator.js:126, 160-165`
- **Problem & Evidence**: `salaryCalculator.js:176-178` computes `taxableIncome` excluding `isTaxable: false` allowances, then passes `grossSalary` (instead of `taxableIncome`) as arg 1 to `calculateTax()`, and `taxCalculator.js:126` prioritizes `options.grossSalary` for both Martyrs Fund and progressive income tax.
- **Impact**: Every user with non-taxable allowances (e.g., transport/meal allowances) gets overstated income tax and understated net pay.
- **Recommended Solution**: Pass `taxableIncome` as arg 1 to `calculateTax()` for progressive tax calculation while keeping `options.grossSalary` strictly for the 0.05% Martyrs Fund.
- **Dependencies**: None
- **Verification**: Unit test in `salaryCalculator.test.js` & `taxCalculator.test.js` with mixed taxable/non-taxable allowances verifying exact tax exemption and Martyrs Fund on full gross.

### `AUD2-FUNC-004` — All 6 `incomeBridge` `sync*Expenditure` Functions Ignore Amount, Date, Type, and Account Changes
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: High
- **Module**: Ledger Bridges (Paychecks, Trades, Gold, Certificates, Currency, Mutual Funds)
- **Files & Lines**:
  - `backend/utils/incomeBridge.js:385-399, 607-619, 732-743, 856-867, 1074-1085, 1282-1307`
  - `backend/services/ledgerService.js:660-811` (missing `isBridgeRecord` edit guard)
  - `backend/routes/golds.js:230-244` (editing already-sold gold skips sale expenditure update)
- **Problem & Evidence**: Every `sync*Expenditure` only runs `Expenditure.updateOne(..., { $set: { description, categories } })`. Editing the amount, date, direction, or account of any paycheck, broker top-up/withdrawal, gold purchase/sale, certificate purchase, FX purchase, or mutual fund buy/coupon never updates `transactionValue`, `transactionValueInPiastres`, or running balances. Meanwhile `ledgerService.updateExpenditure` lacks `isBridgeRecord` protection (unlike delete/restore).
- **Impact**: Permanent Bank/Cash/Prepaid running balance drift on any edited financial record.
- **Recommended Solution**: Route bridge amount/date/account changes through transactional `ledgerService.updateExpenditure(..., session)` and block direct user edits on bridge expenditures.
- **Dependencies**: `AUD2-TX-001`, `AUD2-TX-004`, `AUD2-TX-005`
- **Verification**: Integration tests editing amount and date on each of the 6 modules and asserting exact running-balance propagation across subsequent ledger rows.

### `AUD2-FUNC-005` — Credit Card Payments & Balances Desync on Create, Update, Delete & Partial Overpayment
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: High
- **Module**: Credit Cards
- **Files & Lines**: `backend/routes/creditCards.js:425-452, 464-483, 485-496, 619-636, 671-684, 759-795, 928-940`
- **Problem & Evidence**:
  1. `POST /payments` creates `CardPayment` + bank debit without updating `CardTransaction.paidAmount` or `status` — outstanding balance and utilization never decrease.
  2. `PUT /payments/:id` updates `CardPayment.amount` without updating linked `Expenditure` or `CardTransaction.paidAmount`.
  3. `DELETE /payments/:id` soft-deletes payment without reversing `CardTransaction.paidAmount`, `status`, or `cyclePaidInPiastres`.
  4. `POST /payments/partial` clamps `transaction.paidAmount = transaction.amount` on overpayment (`line 622`) while debiting the full un-clamped `paymentAmount` from Bank.
- **Impact**: Phantom unpaid credit card debt after payment, bank/card ledger mismatch, and silent over-debiting.
- **Recommended Solution**: Extract `creditCardService.js` storing payment-to-transaction allocations so create/update/delete atomically adjust `paidAmount`, `status`, `cyclePaidInPiastres`, and linked `Expenditure` inside `withTransaction`, and reject partial overpayments with `400`.
- **Dependencies**: `AUD2-TX-001`, `AUD2-BE-004`
- **Verification**: Replica-set integration tests for payment create, edit, delete, and overpayment rejection verifying exact card balance and bank balance parity.

### `AUD2-FUNC-006` — Mutual Funds: `Sell` Unbridged, No Oversell Validation & Broken Cost Basis / Realized P&L
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Medium
- **Module**: Mutual Funds / Portfolio
- **Files & Lines**: `backend/routes/mutualFundTrades.js:104-132, 136-192`, `backend/utils/portfolioService.js:153-171, 612-675`
- **Problem & Evidence**: `POST /api/mutual-funds` has no cash-ledger bridge for `Sell` and no available-units check; `portfolioService.js:153-171` computes `netInvested = totalBuyValue - totalCouponValue` without reducing cost basis for sold units; `mutualFundTrades.js:180-182` computes `totalBuyValue - totalSellValue` (goes negative on profit); `getRealizedPnL` (`portfolioService.js:612-675`) omits Mutual Fund realized gains completely.
- **Impact**: Bank balance misses MF redemption proceeds, holdings show fake unrealized losses after partial sells, and total realized P&L omits MF gains.
- **Recommended Solution**: Add `createExpenditureFromMfSell`, enforce available-units check inside a transaction, compute MF cost basis & realized P&L via `costBasisEngine`, and include MF in `getRealizedPnL`.
- **Dependencies**: `AUD2-TX-001`
- **Verification**: Integration tests for MF Buy -> partial Sell -> Coupon -> full Sell verifying bank balance, cost basis, unrealized P&L, and realized P&L.

### `AUD2-FUNC-007` — Portfolio XIRR Corrupts Investment Returns by Including Salary Bank/Cash/Prepaid
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Medium
- **Module**: Portfolio Analytics (XIRR)
- **Files & Lines**: `backend/utils/portfolioService.js:433-502, 511-607, 825-832`
- **Problem & Evidence**: `getPortfolioSummary` passes `totalCurrentValue + netBrokerCash` as XIRR terminal value, where `totalCurrentValue` includes `liquidBank + liquidCash + liquidPrepaid` (salary cash), while `getPortfolioCashFlows` only records investment cash flows (no salary/bank deposits) and omits certificate interest payouts/redemptions.
- **Impact**: Salary deposits in Bank inflate portfolio XIRR/ROI into nonsensical numbers.
- **Recommended Solution**: Exclude `assetType === 'Cash'` ledger balances from XIRR/ROI terminal value and include certificate interest/redemption inflows in `getPortfolioCashFlows`.
- **Dependencies**: None
- **Verification**: Unit test in `portfolioService.test.js` adding 100,000 EGP salary bank balance and verifying XIRR remains unchanged.

### `AUD2-FUNC-008` — `comprehensiveReportService` Multiple Aggregation & Unit Defects
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: High
- **Module**: Financial Reports
- **Files & Lines**: `backend/services/comprehensiveReportService.js:116-185, 224-237, 240-315, 359-369, 504, 587-594`
- **Problem & Evidence**:
  1. Sums Top-Ups (`'T'`) and Transfers (`'na'`) into `totalSpent`/`totalExpenses` (missing `transactionType: 'W'`).
  2. Excludes all credit card purchases (`autoGenerated: { $ne: true }`).
  3. Duplicates multi-category expense totals via `$unwind` on `categories`.
  4. Uses unit `price` instead of `totalValue` for `totalDividendIncome` (line 274) and `totalCouponIncome` (line 313).
  5. Sums `Refund`/`Payment` rows positively into `totalCardCharged`.
  6. Adds flat 1-year `principal * rate` for `estimatedAccruedInterest` regardless of period.
  7. Returns `loans` summary in **raw piastres** while all other report numbers are in EGP (`lines 587-594`).
- **Impact**: Comprehensive financial report savings rate, spending breakdown, dividend/coupon income, card spend, accrued interest, and loan totals are all materially inaccurate.
- **Recommended Solution**: Filter `transactionType: 'W'` + include card purchases via shared spend helper, honor `splits` without double-counting, use `totalValue` for dividends/coupons, filter `CardTransaction.type` to charges, compute pro-rata accrued interest via `interestAccrual.js`, and convert `loans` fields via `toCurrency()`.
- **Dependencies**: `AUD2-FUNC-002`
- **Verification**: Integration test comparing every section of `/api/reports/comprehensive` against known seeded fixtures.

---

## 2. High Findings

| ID | Module | File & Lines | Confirmed Defect Summary | Recommended Solution |
| :--- | :--- | :--- | :--- | :--- |
| **`AUD2-FUNC-009`** | Rebalancing | `backend/utils/rebalancingEngine.js:69-101` | Computes `uninvestedCash = stockTopUps - categoryTotals.stocks` (hallucinating cash from market value drops) and omits `realEstate` from `allocations` even when `excludeRealEstate === false` (percentages fail to sum to 100%). | Call `portfolioService.getNetBrokerCash(userId)` and include `realEstate` in allocation mapping when enabled. |
| **`AUD2-FUNC-010`** | Cost Basis | `backend/utils/costBasisEngine.js:214-232` | Under `'average'` method, `remainingCostBasis = currentShares * averageBuyPrice` (all-time buy average), breaking on bonus shares (`price: 0`) and full-exit/re-entry cycles. | Compute `remainingCostBasis` from `activeLots` (`sum(lot.remainingShares * lot.price)`) across all methods. |
| **`AUD2-FUNC-011`** | Payroll | `backend/services/payrollService.js:233-241` | `options.includeInsurance !== false` coerces `undefined` to `true`, overriding `salaryCalculator.js:25-43` `false` defaults for special disbursements (bonuses, surplus, bond distribution). | Forward `options.includeInsurance` / `options.includeMartyrsFund` only when explicitly boolean. |
| **`AUD2-FUNC-012`** | Restore Flows | `payrollService.js:543-560`, `ledgerService.js:870-901`, `certificates.js:382-412` | `restorePaycheck` does not recreate bank deposit or recalc yearly tax chain; `restoreExpenditure` leaves restored row's own `runningBalances` stale; `DELETE /certificates/:id` orphans interest payout expenditures; `restoreCertificate` skips withdrawal payout. | Re-run bridge creation & balance/tax recalculation inside transactions on restore; track & reverse periodic interest payouts on certificate delete. |
| **`AUD2-FUNC-013`** | Installments | `backend/utils/installmentAmortization.js:22-49, 59` | `monthsPaid = Math.floor(paidInPiastres / schedule[0].amountInPiastres)` is off-by-one when Month 1 carries remainder piastres (e.g., 100.01/3 shows 2/3 paid when fully paid); `line 59` uses unclamped local `Date`. | Walk `schedule` cumulatively to compute exact `monthsPaid` and clamp UTC dates. |
| **`AUD2-FUNC-014`** | Credit Cards | `backend/routes/creditCards.js:316-319, 661-728, 799-855` | `/summary/:cardId` uses open cycle while `/overall-summary` uses previous closed cycle; both ignore `cyclePaidInPiastres`; `minimumPaymentDue` charges `minimumPaymentFixed` on 0 balance and double-counts installments; unclamped local `.setMonth()`. | Unify cycle calculation in `statementCycle.js` (UTC clamped), subtract `cyclePaidInPiastres`, zero min payment when balance is 0, and remove installment double-count. |
| **`AUD2-FUNC-015`** | Reconciliation | `backend/utils/reconciliationEngine.js:22-60` | Sums all `CardTransaction` rows positively regardless of `type` (adding `Refund`/`Payment` as charges) and charges full installment principal in purchase cycle. | Filter/sign by `CardTransaction.type` and include only current-cycle installment principal. |
| **`AUD2-FUNC-016`** | Certificates | `backend/utils/interestAccrual.js:25-31` | `calculateAccruedInterest` never caps `calculationDate` at `maturityDate`, accruing interest indefinitely past maturity. | Cap `effectiveDate = Math.min(calculationDate, withdrawalDate, maturityDate)`. |
| **`AUD2-FUNC-017`** | Portfolio | `backend/utils/portfolioService.js:637-639, 693-696` | `getStockNetTopUps` falls back to gross `topUps` when net <= 0; `getRealizedPnL` omits dividends on positions with zero shares sold. | Return `Math.max(0, net)` and include dividends regardless of `totalSharesSold`. |
| **`AUD2-FUNC-018`** | Budgets | `budgetCalculator.js:53-80` vs `comprehensiveReportService.js:410-429` | `comprehensiveReportService` counts `'S'` savings and `'na'` transfers as budget spend and ignores `splits` and bridge exclusions. | Reuse `budgetCalculator.js` inside `comprehensiveReportService.js`. |
| **`AUD2-FUNC-019`** | Expenditures | `backend/services/ledgerService.js:742-755` | `updateExpenditure` does not re-validate existing `splits` when `transactionValue` changes without passing `data.splits`. | Reject `transactionValue` edits when existing splits no longer sum to the new total (or require updated `splits`). |

---

## 3. Medium & Low Findings

| ID | Sev | Module | File & Lines | Defect Summary & Fix |
| :--- | :---: | :--- | :--- | :--- |
| **`AUD2-FUNC-020`** | Med | Currency Utils | `backend/utils/currencyUtils.js:8-29` | `Math.round(num * 100)` misrounds `1.005` -> `100` (IEEE-754) and allows `Infinity`. Use sign-preserving epsilon rounding + `Number.isFinite()`. |
| **`AUD2-FUNC-021`** | Med | Insurance | `backend/utils/insuranceCalculator.js:40-45` | `null`/`""` share rates coerce to `0%` instead of `11%`/`18.75%` due to `!isNaN(null) === true`. Check `val !== null && val !== '' && Number.isFinite(Number(val))`. |
| **`AUD2-FUNC-022`** | Med | Ledger Helpers | `backend/utils/ledgerHelpers.js:72-109, 225-232` | Self-transfer (`fromAccount === toAccount`, `type: 'na'`) falls through and credits `+absValue` out of thin air; `$inc` on float EGP fields drifts from integer piastres. Reject self-transfers and derive float fields from piastres. |
| **`AUD2-FUNC-023`** | Med | Statement Cycle | `backend/utils/statementCycle.js:6-16, 30-32, 101-116` | Local timezone `new Date(y, m, d)` shifts between UTC Vercel and `Africa/Cairo`; `.setMonth(m - i)` overflows on March 31 and skips February. Use UTC clamped month arithmetic. |
| **`AUD2-FUNC-024`** | Med | Debt Payoff | `backend/routes/debtPayoff.js:85-86`, `debtPayoffCalculator.js:134-173` | Ignores `card.minimumPaymentFixed`/installments; `calculateMinimumOnly` silently caps at 360 months when `minPayment < monthlyInterest` with no `unpayable` flag. |
| **`AUD2-FUNC-025`** | Med | Lending | `backend/services/lendingService.js:59-74` | `validateNewTransaction` allows backdated `repay` before `borrow` (negative intermediate running balance). Run full chronological running-balance check. |
| **`AUD2-FUNC-026`** | Med | Payroll | `backend/services/payrollService.js:128-162, 524` | `deletePaycheck` uses local `getFullYear()` vs UTC elsewhere; `calculatePriorYtdGross` includes future paychecks in the same year when previewing earlier months. |
| **`AUD2-FUNC-027`** | Med | FX / Frontend Parity | `fxService.js:31, 114`, `formatters.js:9-18`, `useDashboardData.js:47-49`, `DataContext.js:149, 226` | `fxService` misses `normalizeCurrencyCode`; frontend `formatCurrency` hardcodes `USD` (`$`) for EGP values; Dashboard CAGR hardcodes `INIT_YEAR = 2022`; `DataContext` computes `walletBalance` from 1,000-row truncated trade list and `avgPrice * currentShares` cost basis. |
| **`AUD2-FUNC-028`** | Low | Frontend Utils | `frontend/src/utils/helper.js:10, 20-23` | `normDiv` returns string `'0.00'` on zero denominator vs number otherwise; `safePercet` is a typo'd duplicate. |
