# Phase `A2-3a`: Core Financial Calculation & Utility Engines — Implementation Plan

> **Roadmap Parent**: Phase `A2-3` (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md`) — Sub-Phase 1 of 4 (`A2-3a` → `A2-3b` → `A2-3c` → `A2-3d`)  
> **Branch**: `phase-a2-3a-core-calculations`  
> **Scope (13 Verified Findings)**: `AUD2-FUNC-001`, `AUD2-FUNC-003`, `AUD2-FUNC-010`, `AUD2-FUNC-011`, `AUD2-FUNC-013`, `AUD2-FUNC-016`, `AUD2-FUNC-020`, `AUD2-FUNC-021`, `AUD2-FUNC-022`, `AUD2-FUNC-023`, `AUD2-FUNC-024`, `AUD2-FUNC-025`, `AUD2-FUNC-026`  
> **Prerequisite**: `A2-4a` merged to `main` and CI green.

---

## Goal Description

Phase `A2-3a` fixes **13 confirmed financial-calculation and pure-domain defects** across FinStat's core calculation engines and utility modules before the higher-level bridge (`A2-3b`), credit-card service (`A2-3c`), and canonical Net Worth / reporting (`A2-3d`) sub-phases build on top of them.

Key outcomes:
1. **Stock Splits & Cost Basis (`AUD2-FUNC-001`, `AUD2-FUNC-010`)**: Eliminates `ratio²` double-application of splits between `corporateActionEngine.js` and `costBasisEngine.js`, aligns `tradeValidator.js` with both dynamic `CorporateAction` and standalone `Split` trades, and fixes `'average'` method `remainingCostBasis` across bonus shares and exit/re-entry cycles.
2. **Payroll, Tax & Insurance (`AUD2-FUNC-003`, `AUD2-FUNC-011`, `AUD2-FUNC-021`, `AUD2-FUNC-026`)**: Exempts `isTaxable: false` salary components from income tax while keeping Martyrs Fund on full gross, preserves special-disbursement `false` defaults in `payrollService`, prevents `null`/`""` insurance share rates from coercing to `0%`, switches `deletePaycheck` year extraction to UTC, and scopes `calculatePriorYtdGross` chronologically so earlier-month previews never include future paychecks.
3. **Currency, Dates & Ledger Primitives (`AUD2-FUNC-013`, `AUD2-FUNC-016`, `AUD2-FUNC-020`, `AUD2-FUNC-022`, `AUD2-FUNC-023`)**: Fixes IEEE-754 rounding (`1.005 -> 101` piastres) and `Infinity` handling in `currencyUtils.js`, caps certificate accrual at `maturityDate`, fixes installment `monthsPaid` off-by-one and UTC clamping, converts `statementCycle.js` to UTC clamped arithmetic, and rejects self-transfers / prevents float drift in `ledgerHelpers.js`.
4. **Debt Payoff & Lending Validation (`AUD2-FUNC-024`, `AUD2-FUNC-025`)**: Incorporates `card.minimumPaymentFixed` and active installment principals into debt payoff simulations, flags `unpayable: true` when balance remains after 360 months, and runs full chronological running-balance checks on new lending transactions so backdated repayments before borrows are rejected.

---

## User Review Required

> [!IMPORTANT]
> **Behavior Changes in Financial Calculations**:
> 1. **`AUD2-FUNC-001` (Double Split)**: Users who previously ran `createSplitWizard` will immediately see corrected `ratio` (instead of `ratio²`) share counts and `1/ratio` (instead of `1/ratio²`) cost basis on Portfolio & Holdings without mutating historical `Trade` records (since splits are applied dynamically at read time). Any legacy remediation reporting for historical DB anomalies remains scheduled for `A2-3d`.
> 2. **`AUD2-FUNC-003` (Non-Taxable Allowances)**: New paycheck previews and creations with `isTaxable: false` components will compute lower income tax (and higher net pay) while keeping the 0.05% Martyrs Fund on full `grossSalary`. Existing saved paychecks are **not** mutated in `A2-3a` (the opt-in historical review/recompute script is in `A2-3d`).
> 3. **`AUD2-FUNC-022` (Self-Transfer Rejection)**: `calculateSignedDeltas` will throw a `BadRequestError` (or return `[]` if non-throwing callers expect empty — see Open Question below; plan recommends returning `[]` in pure helper + rejecting in `ledgerService` / Zod validation so existing pure-helper callers don't crash unexpectedly).

---

## Proposed Changes

### 1. Stock Splits & Cost Basis (`AUD2-FUNC-001`, `AUD2-FUNC-010`)

#### [MODIFY] [Trade.js](file:///d:/Projects/FinStat/backend/models/Trade.js)
- Add optional `appliedDynamically: { type: Boolean, default: false }` field to `TradeSchema` so wizard-generated `type: 'Split'` audit trades are explicitly self-describing.

#### [MODIFY] [corporateActionEngine.js](file:///d:/Projects/FinStat/backend/utils/corporateActionEngine.js)
- In `createSplitWizard` (lines 162-177): set `appliedDynamically: true` on the audit `Trade` (`type: 'Split'`).
- In `applyCorporateActions` (lines 71-113): when applying a dynamic `CorporateAction` (`type === 'split'`), mark any matching `Split` trade in `sortedTrades` (same `stockCode`, `broker`, and either `trade.appliedDynamically === true` OR same UTC calendar day & matching `splitRatio`) with `_skipSplitInCostBasis = true`. This guarantees **both** historical pre-`A2-3a` wizard splits and new splits are never double-applied.

```js
// Inside applyCorporateActions loop over sortedTrades:
if (
  trade.type === 'Split' &&
  type === 'split' &&
  tradeStock === actionStock &&
  tradeBroker === actionBroker
) {
  const sameDay = tradeDate.toISOString().slice(0, 10) === actionEffectiveDate.toISOString().slice(0, 10);
  const sameRatio = Math.abs(Number(trade.splitRatio || 0) - ratio) < 1e-6;
  if (trade.appliedDynamically === true || (sameDay && sameRatio)) {
    trade._skipSplitInCostBasis = true;
  }
}
```

#### [MODIFY] [costBasisEngine.js](file:///d:/Projects/FinStat/backend/utils/costBasisEngine.js)
- **`AUD2-FUNC-001` (lines 186-197)**: Skip `type === 'Split'` trades when `trade.appliedDynamically || trade._skipSplitInCostBasis`. Standalone legacy `Split` trades with no dynamic `CorporateAction` continue to apply once.
- **`AUD2-FUNC-010` (lines 223-232)**: Replace the `if (normalizedMethod === 'average')` shortcut (`currentShares * averageBuyPrice`) with the unified lot sum across all methods:
  ```js
  const remainingCostBasis = activeLots.reduce(
    (sum, lot) => sum + (lot.remainingShares || 0) * (lot.price || 0),
    0
  );
  ```
  Because `calculateRealizedGain` (`lines 53-75`) already proportionally reduces `lot.remainingShares` across all active lots (including zero-cost dividend lots) and removes depleted lots on full exit, summing `activeLots` is exact for `'average'`, `'fifo'`, and `'lifo'`.

#### [MODIFY] [tradeValidator.js](file:///d:/Projects/FinStat/backend/utils/tradeValidator.js)
- **`AUD2-FUNC-001` (lines 51-62)**: Handle standalone `t.type === 'Split'` (when `!t.appliedDynamically && !t._skipSplitInCostBasis` and `Number(t.splitRatio) > 0`) by multiplying `totalBought` and `totalSold` by `Number(t.splitRatio)`, keeping oversell validation 100% consistent with `costBasisEngine.js`.

---

### 2. Payroll, Tax & Social Insurance (`AUD2-FUNC-003`, `AUD2-FUNC-011`, `AUD2-FUNC-021`, `AUD2-FUNC-026`)

#### [MODIFY] [salaryCalculator.js](file:///d:/Projects/FinStat/backend/utils/salaryCalculator.js)
- **`AUD2-FUNC-003` (lines 212-224)**: Pass `taxableIncome` (not `grossSalary`) as arg 1 to `calculateTax()`, while keeping `options.grossSalary` for the 0.05% Martyrs Fund:
  ```js
  const taxResult = calculateTax(
    taxableIncome,
    taxConfig.brackets || [],
    taxConfig.personalExemption || 0,
    {
      grossSalary,
      taxableIncome,
      priorYtdGross,
      includeTax,
      includeMartyrsFund,
      taxModel,
      annualInsuranceContribution,
    }
  );
  ```

#### [MODIFY] [taxCalculator.js](file:///d:/Projects/FinStat/backend/utils/taxCalculator.js)
- **`AUD2-FUNC-003` (lines 120-185, 228-248)**:
  - Separate `currentGross` (for Martyrs Fund under Law 4/2021) from `currentTaxable` (for progressive & cumulative income tax):
    ```js
    const currentTaxable = Math.max(0, Number(options.taxableIncome ?? monthlyTaxableOrGross) || 0);
    const currentGross = Math.max(0, Number(options.grossSalary ?? monthlyTaxableOrGross) || 0);
    ```
  - Compute `monthlyMartyrsFund` on `currentGross`, while computing progressive `annualTaxable = currentTaxable * 12` (so `netTaxableBase = Math.max(0, annualTaxable - annualSI - exemption)`) and cumulative `monthlyTax = currentTaxable * rateFraction`.
  - When `currentTaxable === 0` (even if `currentGross > 0`), return `monthlyTax: 0, annualTax: 0` while still returning the computed `monthlyMartyrsFund` and `annualMartyrsFund`.
  - Backward compatibility: if a caller only passes `calculateTax(amount, brackets, exemption)` without `options.grossSalary` or `options.taxableIncome`, both `currentTaxable` and `currentGross` equal `amount`.

#### [MODIFY] [payrollService.js](file:///d:/Projects/FinStat/backend/services/payrollService.js)
- **`AUD2-FUNC-011` (lines 232-240)**: Forward `includeInsurance` and `includeMartyrsFund` only when explicitly boolean (`typeof options.includeInsurance === 'boolean' ? options.includeInsurance : undefined`), letting `salaryCalculator.js:25-43` apply its `false` defaults for special disbursements (`Bonus`, `Surplus`, `Bond Distribution`, etc.).
- **`AUD2-FUNC-026` (lines 127-161, 227-230, 529-532)**:
  - In `deletePaycheck` (line 531): replace `new Date(paycheck.payDate).getFullYear()` with `new Date(paycheck.payDate).getUTCFullYear()`.
  - In `calculatePriorYtdGross(userId, targetYear, excludePaycheckId = null, cutoffDate = null)`: accept an optional `cutoffDate` (derived from `period` / `options.payDate` in `calculatePaycheckPreview` and `createPaycheck`) so paychecks dated strictly after `cutoffDate` (or later `YYYY-MM` period in the same year) are excluded from `priorYtdGross`.

#### [MODIFY] [insuranceCalculator.js](file:///d:/Projects/FinStat/backend/utils/insuranceCalculator.js)
- **`AUD2-FUNC-021` (lines 19-20, 40-45)**: Replace the broken `!isNaN(insuranceConfig.employeeShare)` check with an explicit finite-number parser helper:
  ```js
  const parseRate = (val, fallback) => {
    if (val === undefined || val === null || val === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };
  const rawEmpShare = parseRate(insuranceConfig.employeeShare, 11);
  const rawEmprShare = parseRate(insuranceConfig.employerShare, 18.75);
  ```
  (Allowing explicit `0` while safely falling back on `null`, `undefined`, `""`, `NaN`, or `Infinity`.)

---

### 3. Currency, Date Clamping, Accrual & Ledger Primitives (`AUD2-FUNC-013`, `AUD2-FUNC-016`, `AUD2-FUNC-020`, `AUD2-FUNC-022`, `AUD2-FUNC-023`)

#### [MODIFY] [currencyUtils.js](file:///d:/Projects/FinStat/backend/utils/currencyUtils.js)
- **`AUD2-FUNC-020` (lines 8-29)**:
  - Reject non-finite values (`!Number.isFinite(num)`) in both `toPiastres` and `fromPiastres` (returning `0`).
  - Use sign-preserving magnitude-scaled epsilon rounding in `toPiastres`:
    ```js
    const absScaled = Math.abs(num) * 100;
    const rounded = Math.sign(num) * Math.round(absScaled + Number.EPSILON * Math.max(100, absScaled));
    return rounded === 0 ? 0 : rounded;
    ```
    Ensures `toPiastres(1.005) === 101`, `toPiastres(-1.005) === -101`, `toPiastres(100000.005) === 10000001`, `toPiastres(Infinity) === 0`, and `toPiastres(-0) === 0`.

#### [MODIFY] [interestAccrual.js](file:///d:/Projects/FinStat/backend/utils/interestAccrual.js)
- **`AUD2-FUNC-016` (lines 25-31)**: Cap `calculationDate` at the earliest of `asOfDate`, `withdrawalDate` (when `status === 'withdrawn'`), and `maturityDate` (when present and valid):
  ```js
  let effectiveDate = currentDate;
  if (certificate.status === 'withdrawn' && certificate.withdrawalDate) {
    const wd = new Date(certificate.withdrawalDate);
    if (!isNaN(wd.getTime()) && wd < effectiveDate) effectiveDate = wd;
  }
  if (certificate.maturityDate) {
    const md = new Date(certificate.maturityDate);
    if (!isNaN(md.getTime()) && md < effectiveDate) effectiveDate = md;
  }
  ```

#### [MODIFY] [installmentAmortization.js](file:///d:/Projects/FinStat/backend/utils/installmentAmortization.js)
- **`AUD2-FUNC-013` (lines 45-60)**:
  - Compute `monthsPaid` by walking `schedule` cumulatively so Month 1's remainder piastres never cause an off-by-one undercount:
    ```js
    let monthsPaid = 0;
    let cumulative = 0;
    for (const item of schedule) {
      cumulative += item.amountInPiastres;
      if (paidInPiastres >= cumulative) {
        monthsPaid++;
      } else {
        break;
      }
    }
    ```
  - Replace unclamped local `new Date(startDate.getFullYear(), startDate.getMonth() + totalMonths, startDate.getDate())` (line 59) with `addMonthsClamped(startDate, totalMonths)` imported from `./interestAccrual`.

#### [MODIFY] [statementCycle.js](file:///d:/Projects/FinStat/backend/utils/statementCycle.js)
- **`AUD2-FUNC-023` (lines 6-119)**:
  - Convert `getClampedDate` and `getClampedStartDate` to pure UTC (`Date.UTC(year, month + 1, 0)`, `new Date(Date.UTC(year, month, clampedDay, 23, 59, 59, 999))`, etc.).
  - Use `getUTCFullYear()`, `getUTCMonth()`, `getUTCDate()`, and `Date.UTC(...)` midnight calculations in `getStatementPeriod`.
  - In `getStatementCycles` (lines 101-104): replace `probeDate.setMonth(probeDate.getMonth() - i)` with `addMonthsClamped(asOf, -i)` (from `./interestAccrual`) so March 31 probes land on February 28/29 instead of overflowing into March 3 and skipping February.

#### [MODIFY] [ledgerHelpers.js](file:///d:/Projects/FinStat/backend/utils/ledgerHelpers.js)
- **`AUD2-FUNC-022` (lines 74-112, 227-241)**:
  - In `calculateSignedDeltas` (`transactionType === 'na'`): if `fromAccount && toAccount && normalizeAccount(fromAccount) === normalizeAccount(toAccount)`, return `[]` (zero delta — never fall through to the default `+absValue` credit!). Also reject self-transfers in `backend/validationSchemas/expenditureSchemas.js` (`createSchema` & `updateSchema` `.superRefine()`) at the HTTP boundary and in `ledgerService.js` with `400 BadRequestError`.
  - In `propagateBalanceChange` (lines 227-241): derive the EGP float `$inc` directly from `fromPiastres(changePiastres)` (e.g. `const normalizedDelta = fromPiastres(changePiastres);`) and ensure `runningBalancesInPiastres` / `${acc}InPiastres` remain the integer source of truth, eliminating IEEE-754 drift between float and piastre fields.

---

### 4. Debt Payoff & Lending Validation (`AUD2-FUNC-024`, `AUD2-FUNC-025`)

#### [MODIFY] [debtPayoffCalculator.js](file:///d:/Projects/FinStat/backend/utils/debtPayoffCalculator.js)
- **`AUD2-FUNC-024` (lines 92-100, 164-172)**:
  - Compute `const remainingBalanceInPiastres = cards.reduce((sum, c) => sum + c.balance, 0);` and `const unpayable = remainingBalanceInPiastres > 0;` in both `simulateDebtPayoff` and `calculateMinimumOnly`, returning `unpayable` and `remainingBalanceInPiastres` alongside `projectedPayoffDate: unpayable ? null : addMonthsClamped(new Date(), month)`.

#### [MODIFY] [debtPayoff.js](file:///d:/Projects/FinStat/backend/routes/debtPayoff.js)
- **`AUD2-FUNC-024` (lines 61-98)**:
  - Include active installment monthly principals in the `CardTransaction.aggregate` (`installmentMonthlyPrincipal`) and compute `minPayment` respecting `card.minimumPaymentFixed` (`Math.min(balance, Math.max(balance * minPercent, card.minimumPaymentFixed || 50) + installmentMonthlyPrincipal)`).

#### [MODIFY] [lendingService.js](file:///d:/Projects/FinStat/backend/services/lendingService.js)
- **`AUD2-FUNC-025` (lines 58-73)**:
  - Replace the final-balance-only check in `validateNewTransaction` with a full chronological `computeRunningBalance([...existingTransactions, newTx])` simulation (mirroring `validateTransactionDeletion`), throwing `BadRequestError` if **any** intermediate or final `runningBalanceInPiastres < 0` (catching backdated repayments before borrows as well as over-repayments).
  - Add deterministic same-day tie-breaking in `computeRunningBalance` sorting by UTC calendar date (`YYYY-MM-DD`) ascending, then disbursements (`borrow`) before settlements (`repay`), then `createdAt` ascending — preventing false-positive `400` rejections on same-day borrow + repayment entries.

---

## Verification Plan

### Automated Tests
1. **Existing Unit & Integration Suites (must all pass with zero regressions)**:
   ```powershell
   cd d:\Projects\FinStat\backend
   npx jest --runInBand tests/unit/costBasisEngine.test.js tests/unit/corporateActionEngine.test.js tests/unit/salaryCalculator.test.js tests/unit/taxCalculator.test.js tests/unit/insuranceCalculator.test.js tests/unit/currencyUtils.test.js tests/unit/interestAccrual.test.js tests/unit/installmentAmortization.test.js tests/unit/statementCycle.test.js tests/unit/debtPayoffCalculator.test.js tests/unit/ledgerHelpers.test.js tests/unit/lendingService.test.js tests/unit/services/payrollService.test.js tests/unit/services/ledgerService.test.js tests/unit/validation/expenditureSchemas.test.js tests/unit/utils/portfolioService.test.js
   ```
2. **New Dedicated Regression Tests**:
   - `backend/tests/unit/splitParity.test.js` (`AUD2-FUNC-001`, `AUD2-FUNC-010`): `createSplitWizard` (2:1 and 3:1) + `applyCorporateActions` + `calculateCostBasis` (`average`, `fifo`, `lifo`, bonus shares, full exit/re-entry) + `validateAvailableShares`.
   - New test cases in `salaryCalculator.test.js`, `taxCalculator.test.js`, `payrollService.test.js`, `insuranceCalculator.test.js`, `currencyUtils.test.js`, `interestAccrual.test.js`, `installmentAmortization.test.js`, `statementCycle.test.js`, `ledgerHelpers.test.js`, `debtPayoffCalculator.test.js`, and `lendingService.test.js` covering every single one of the 13 findings.
3. **Static Analysis**:
   ```powershell
   cd d:\Projects\FinStat\backend
   npx eslint --max-warnings=0 <all changed and new backend .js files>
   ```
4. **Documentation & Governance**:
   - Update `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.
   - Save copy of approved plan to `docs/plans/02-app-audit-v2/plans/A2-3a-core-calculations-and-engines-plan.md`.
