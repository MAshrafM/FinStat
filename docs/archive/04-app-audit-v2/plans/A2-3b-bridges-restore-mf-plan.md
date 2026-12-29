# Phase `A2-3b`: CRUD Bridges, Restore Flows & Mutual Funds — Implementation Plan

> **Roadmap Parent**: Phase `A2-3` (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md`) — Sub-Phase 2 of 4 (`A2-3a` → **`A2-3b`** → `A2-3c` → `A2-3d`)  
> **Branch**: `phase-a2-3b-bridges-restore-mf`  
> **Scope (4 Verified High/Critical Findings)**: `AUD2-FUNC-004` (Critical), `AUD2-FUNC-006` (Critical), `AUD2-FUNC-012` (High), `AUD2-FUNC-019` (High)  
> **Prerequisite**: `A2-3a` merged to `main` (`73db64c`) and CI green.

---

## Goal Description

Phase `A2-3b` eliminates permanent running-balance drift across all cash-ledger bridges, completes Mutual Fund `Sell` cash bridging + cost-basis / realized P&L accuracy, repairs broken soft-delete restore flows across paychecks, expenditures, and certificates, and enforces split-total integrity on expenditure updates.

Key outcomes:
1. **Transactional Bridge Sync & Direct-Edit Guard (`AUD2-FUNC-004`)**: Upgrades all 6 `incomeBridge.js` `sync*Expenditure` functions (plus a new `syncGoldSaleExpenditure` for already-sold gold edits) via a shared transactional helper `updateLinkedBridgeExpenditure()` that reverts old deltas, recalculates running balances, updates amount/date/type/account, and propagates new deltas to subsequent ledger rows; blocks direct user edits to bridge expenditures in `ledgerService.updateExpenditure`.
2. **Mutual Funds `Sell` Bridge, Cost Basis & Realized P&L (`AUD2-FUNC-006`)**: Adds `createExpenditureFromMfSell` (on `POST`, `PUT` type-change, and `POST /:id/restore` with oversell validation), replaces broken `totalBuyValue - totalSellValue` and `totalBuyValue - totalCouponValue` formulas in `mutualFundTrades.js` (`/summary`) and `portfolioService.js` (`getAllHoldings`) with `costBasisEngine.calculateCostBasis()`, and adds Mutual Fund realized gains to `portfolioService.getRealizedPnL()`.
3. **Restore Flows & Certificate Interest Cleanup (`AUD2-FUNC-012`)**: Wraps `restorePaycheck` in a transaction recreating the bank deposit and recalculating the yearly tax chain; recalculates the restored row's own `runningBalances` in `restoreExpenditure`; reverses all periodic `linkedCertificateId` interest payout expenditures on `DELETE /api/certificates/:id`; and recreates withdrawal payouts on `POST /api/certificates/:id/restore` when restoring a withdrawn certificate.
4. **Expenditure Split Re-Validation (`AUD2-FUNC-019`)**: Re-validates existing `splits` in `ledgerService.updateExpenditure` whenever `transactionValue` changes without supplying updated `data.splits`.

---

## User Review Required

> [!IMPORTANT]
> **Behavior Changes**:
> 1. **Direct Edits to Bridge Expenditures Blocked (`AUD2-FUNC-004`)**: `PUT /api/expenditures/:id` on any auto-generated bridge expenditure (`isBridgeRecord(doc) === true`) will now return `400 Bad Request` directing the user to edit the source record (paycheck, trade, gold, certificate, currency, or mutual fund), matching `DELETE` and `POST /:id/restore`.
> 2. **Mutual Fund `Sell` Cash Inflow (`AUD2-FUNC-006`)**: Creating or restoring a Mutual Fund `Sell` trade now automatically creates an inflow (`transactionType: 'T'`) expenditure in `destinationAccount` (default `'Bank'`), matching `Coupon` inflows and `Buy` outflows.
> 3. **Mutual Fund Cost Basis (`AUD2-FUNC-006`)**: `GET /api/mutual-funds/summary` and `GET /api/portfolio/holdings` will now report `remainingCostBasis` from `costBasisEngine` instead of `totalBuyValue - totalSellValue` (which could go negative on profitable sells) or `totalBuyValue - totalCouponValue`.

---

## Proposed Changes

### 1. Shared Transactional Bridge Sync & MF `Sell` Bridge (`AUD2-FUNC-004`, `AUD2-FUNC-006`)

#### [MODIFY] [incomeBridge.js](file:///d:/Projects/FinStat/backend/utils/incomeBridge.js)
1. **Add internal helper `updateLinkedBridgeExpenditure({ expenditureId, userId, fields, session })`**:
   - Loads `existing = await Expenditure.findOne({ _id: expenditureId, user: userId, deletedAt: null }).session(session)` (returns `null` if missing).
   - Compares ledger-affecting fields (`date`, `transactionValue`, `transactionType`, `paymentMethod`) against `existing`.
   - **Fast path** (metadata-only change: `description` / `categories`): runs `Expenditure.updateOne(..., { $set: { description, categories } })`.
   - **Financial-change path** (any of `date`, `transactionValue`, `transactionType`, `paymentMethod` changed):
     1. Reverts `oldDeltas` on subsequent rows via `propagateBalanceChanges(userId, revertedOldDeltas, existing.date, existing._id, session)`.
     2. Updates `existing.date`, `existing.transactionValue`, `existing.transactionValueInPiastres = toPiastres(newVal)`, `existing.transactionType`, `existing.paymentMethod`, `existing.bridgeDirection`, `existing.description`, `existing.categories`.
     3. Computes `prevBalances = await calculatePreviousBalance(userId, existing.date, existing._id, session)`.
     4. Applies `newDeltas = calculateSignedDeltas(existing)` in integer piastres (`fromPiastres` for EGP floats) onto `prevBalances` and assigns `runningBalances`, `runningBalancesInPiastres`, `bank/cash/prepaid`, and `*InPiastres`.
     5. Saves `existing.save({ session })`.
     6. Propagates `newDeltas` to subsequent rows via `propagateBalanceChanges(userId, newDeltas, existing.date, existing._id, session)`.
2. **Upgrade all 6 existing `sync*` functions + add `syncGoldSaleExpenditure`**:
   - `syncPaycheckExpenditure`: propagates `netPay` (amount), `payDate` (date), `destinationAccount` (paymentMethod), `description`.
   - `syncBrokerTradeExpenditure`: propagates `totalValue`, `date`, `transactionType` (`'S'`/`'W'` vs `'T'` if switched between `TopUp` and `Withdraw`), `sourceAccount`/`destinationAccount`, `description`.
   - `syncCurrencyExpenditure`: propagates `totalCostEGP` (`amount * exchangeRate`), `date`, `sourceAccount`, `description`.
   - `syncGoldPurchaseExpenditure`: propagates `paid`, `date`, `sourceAccount`, `description`.
   - **NEW `syncGoldSaleExpenditure`**: propagates `sellingPrice * weight`, `sellingDate || date`, `destinationAccount`, `description` when editing an already-sold gold holding.
   - `syncCertificatePurchaseExpenditure`: propagates `amount`, `startDate`, `sourceAccount`, `description`.
   - `syncMfTradeExpenditure`: propagates `totalValue`, `date`, `transactionType` (`'S'` for `Buy`, `'T'` for `Sell`/`Coupon`), `bridgeDirection` (`'outflow'` vs `'inflow'`), `sourceAccount`/`destinationAccount`, `description`; creates `createExpenditureFromMfSell` if `mfTrade.type === 'Sell'` and no linked expenditure exists yet.
3. **NEW `createExpenditureFromMfSell({ mfTrade, destinationAccount = 'Bank', user, session = null })`**:
   - Mirrors `createExpenditureFromMfCoupon`: creates an `'inflow'` (`transactionType: 'T'`) `Expenditure` with `linkedMfTradeId: mfTrade._id`, `categories: ['Investment']`, `description: 'Mutual Fund Sell: ...'`, `autoGenerated: true`, `bridgeDirection: 'inflow'`, saves `mfTrade.linkedExpenditureId = newExpenditure._id`, and propagates balances inside `session`.
4. **NEW `restoreLinkedBridgeExpenditure(expenditure, userId, session)`**:
   - Internal transactional helper for restoring a soft-deleted bridge expenditure inside an existing `session` (bypassing `ledgerService.restoreExpenditure`'s user-facing `isBridgeRecord` guard and avoiding nested transactions): recomputes `prevBalances = await calculatePreviousBalance(userId, expenditure.date, expenditure._id, session)`, applies `calculateSignedDeltas(expenditure)` in integer piastres onto `runningBalances`/`runningBalancesInPiastres`/`bank`/`cash`/`prepaid`, calls `await expenditure.restore(session)`, and propagates deltas via `propagateBalanceChanges(userId, deltas, expenditure.date, expenditure._id, session)`. Preserves `payoutKey` so `certificatePayoutJob` never double-disburses restored historical payouts.

---

### 2. Ledger Service Guards & Restore Fix (`AUD2-FUNC-004`, `AUD2-FUNC-012`, `AUD2-FUNC-019`)

#### [MODIFY] [ledgerService.js](file:///d:/Projects/FinStat/backend/services/ledgerService.js)
1. **`AUD2-FUNC-004` (`updateExpenditure`, lines 719-724)**: Block direct user edits on bridge records:
   ```js
   if (isBridgeRecord(existingExpenditure)) {
     throw new BadRequestError(
       'Cannot edit auto-generated bridge transactions directly. Please update the source record (paycheck, trade, gold, certificate, currency, or mutual fund).'
     );
   }
   ```
2. **`AUD2-FUNC-019` (`updateExpenditure`, lines 800-814)**: When `data.splits === undefined` AND `Array.isArray(existingExpenditure.splits) && existingExpenditure.splits.length > 0`, re-validate `validateSplits(targetValue, existingExpenditure.splits)` and throw `BadRequestError` if the new `targetValue` no longer matches the sum of existing splits.
3. **`AUD2-FUNC-012` (`restoreExpenditure`, lines 941-954)**: Inside `executeInTransaction`, BEFORE calling `expenditure.restore(session)` and `propagateBalanceChanges`:
   - Recompute `prevBalances = await calculatePreviousBalance(expenditure.user, expenditure.date, expenditure._id, session)`.
   - Apply `deltas` onto `prevBalances` (using integer piastres + `fromPiastres`) and update `expenditure.runningBalances`, `runningBalancesInPiastres`, `bank/cash/prepaid`, `*InPiastres`.
   - Call `await expenditure.restore(session)` (which persists the updated running balances and clears `deletedAt`), then `await propagateBalanceChanges(expenditure.user, deltas, expenditure.date, expenditure._id, session)`.

---

### 3. Gold, Certificate, Payroll & Mutual Fund Routes/Services (`AUD2-FUNC-004`, `AUD2-FUNC-006`, `AUD2-FUNC-012`)

#### [MODIFY] [golds.js](file:///d:/Projects/FinStat/backend/routes/golds.js)
- **`AUD2-FUNC-004` (lines 239-245)**: Add `else if (updated.status === 'sold' && updated.linkedExpenditureId)` branch calling `syncGoldSaleExpenditure({ gold: updated, updateData: validatedBody, user: req.effectiveUserId, session })` so editing `sellingPrice`, `weight`, `sellingDate`, or `destinationAccount` on an already-sold gold holding updates its linked sale expenditure and propagates bank/cash balances.

#### [MODIFY] [certificates.js](file:///d:/Projects/FinStat/backend/routes/certificates.js)
- **`AUD2-FUNC-012` (`DELETE /:id`, lines 437-449)**: Find all active expenditures matching `{ user: req.effectiveUserId, linkedCertificateId: certificate._id, deletedAt: null }` (which covers all periodic interest payouts in addition to purchase/withdrawal) and reverse every unique expenditure via `reverseIncomeExpenditure(expId, req.effectiveUserId, session)` before `certificate.softDelete(session)`.
- **`AUD2-FUNC-012` (`POST /:id/restore`, lines 463-476)**:
  - Track previous `prevPurchaseId = doc.linkedPurchaseExpenditureId` and `prevWithdrawalId = doc.linkedExpenditureId`.
  - Restore `doc` (`await doc.restore(session)`).
  - Clear stale `doc.linkedPurchaseExpenditureId = null` and recreate purchase outflow via `createExpenditureFromCertificatePurchase`.
  - **Restore all soft-deleted periodic interest payout expenditures**: query `Expenditure.find({ user: req.effectiveUserId, linkedCertificateId: doc._id, deletedAt: { $ne: null }, _id: { $nin: [prevPurchaseId, prevWithdrawalId].filter(Boolean) } }).sort({ date: 1, _id: 1 }).session(session)` and restore each in chronological order via `restoreLinkedBridgeExpenditure(exp, req.effectiveUserId, session)` (preserving original `date`, `transactionValueInPiastres`, and `payoutKey` so zero historical interest ledger rows are lost).
  - If `doc.status === 'withdrawn'`: look up the previously reversed withdrawal expenditure (`prevWithdrawalId`, if present) to recover exact `transactionValueInPiastres` and `paymentMethod` (defaulting to `doc.amountInPiastres` / `'Bank'`), clear `doc.linkedExpenditureId = null`, and recreate the withdrawal payout via `createExpenditureFromCertificatePayout(...)`.

#### [MODIFY] [payrollService.js](file:///d:/Projects/FinStat/backend/services/payrollService.js)
- **`AUD2-FUNC-012` (`restorePaycheck`, lines 585-602)**:
  - Compute `const targetYear = extractYear(paycheck.period || paycheck.month, paycheck.payDate ? new Date(paycheck.payDate).getUTCFullYear() : new Date().getUTCFullYear());` (UTC-safe fallback matching `deletePaycheck`).
  - Wrap in `executeInTransaction(async (session) => { ... }, { userId })`.
  - Clear stale `paycheck.linkedExpenditureId = null`, call `await paycheck.restore(session)`.
  - Recreate bank/target deposit via `createExpenditureFromPaycheck(paycheck, targetAccount, userId, session)` (recovering destination account from `paycheck.destinationAccount` or previously soft-deleted linked expenditure if present).
  - Recalculate yearly YTD chain via `await recalculateYearlyPaychecksChain(userId, targetYear, session)`.

#### [MODIFY] [mutualFundTrades.js](file:///d:/Projects/FinStat/backend/routes/mutualFundTrades.js)
- **`AUD2-FUNC-006`**:
  - `POST /`: when `doc.type === 'Sell'`, call `createExpenditureFromMfSell({ mfTrade: doc, destinationAccount: validatedBody.destinationAccount, user: req.effectiveUserId, session })`.
  - `PUT /:id`: whenever any of `units`, `code`, or `type` changes (regardless of whether the trade is `Buy`, `Sell`, or `Coupon`), simulate the post-update holdings across every affected fund code (`new Set([existing.code, targetCode])`) using `validateMfUpdateUnits(userId, existing, { code: targetCode, type: targetType, units: targetUnits }, session)` and reject with `400 BadRequestError` if any affected fund code would drop below `0` net units (covers shrinking a `Buy`, increasing a `Sell`, converting `Buy`/`Coupon` → `Sell`, converting `Buy` → `Coupon`, or changing `code`).
  - `POST /:id/restore`: if `doc.type === 'Sell'`, validate `validateAvailableMfUnits(req.effectiveUserId, doc.code, doc.units, doc._id, session)` before restoring, and recreate the `Sell` inflow via `createExpenditureFromMfSell`.
  - `GET /summary`: compute per-fund `currentUnits`, `averagePrice`, `remainingCostBasis` (`totalValue` / `costBasis`), and `realizedPnL` using `costBasisEngine.calculateCostBasis()` on chronologically sorted trades (mapping `units -> shares`, `Coupon -> Dividend` with `shares: 0`) using the user's `costBasisMethod`.

#### [MODIFY] [portfolioService.js](file:///d:/Projects/FinStat/backend/utils/portfolioService.js)
- **`AUD2-FUNC-006` (`getAllHoldings`, lines 150-210)**: Replace the `MutualFundTrade.aggregate` (`netInvested = totalBuyValue - totalCouponValue`) with `MutualFundTrade.find({ user: userObjectId, deletedAt: null }).sort({ date: 1, createdAt: 1 })` grouped by `code`, evaluated through `calculateCostBasis(mappedTrades, costBasisMethod)` so partial sells accurately reduce `remainingCostBasis` and `avgBuyPrice` (matching stocks).
- **`AUD2-FUNC-006` (`getRealizedPnL`, lines 612-675)**: Evaluate Mutual Fund trades grouped by `code` through `calculateCostBasis(mappedTrades, costBasisMethod)` and add `mfRealizedPnL` (`tradingPL` from sells + `totalDividendValue` from coupons) to the returned total realized P&L.

---

## Verification Plan

### Automated Tests
1. **Existing Unit & Integration Suites (must all pass with zero regressions)**:
   ```powershell
   cd d:\Projects\FinStat\backend
   npx jest --runInBand tests/unit/services/ledgerService.test.js tests/unit/services/payrollService.test.js tests/unit/utils/portfolioService.test.js tests/integration/mutualFundApi.test.js tests/integration/paychecksApi.test.js tests/integration/dataIntegrityAndSoftDelete.test.js tests/integration/softDeleteRecoveryApi.test.js tests/integration/assetLiquidationIDOR.test.js
   ```
2. **New Dedicated Regression Suite (`backend/tests/integration/a2_3bBridgesRestoreMf.test.js`)**:
   - **`AUD2-FUNC-004`**: Edit amount, date, and account on Paycheck, Broker TopUp/Withdraw, Gold Purchase, **Sold Gold Sale**, Certificate Purchase, Currency Purchase, and Mutual Fund Buy/Sell/Coupon → assert exact running-balance propagation across subsequent ledger rows; assert `PUT /api/expenditures/:id` on a bridge record returns `400`.
   - **`AUD2-FUNC-006`**: MF Buy (100 units @ 10 = 1000) → partial Sell (40 units @ 15 = 600) → Coupon (50) → assert Bank balance credited `+600` on Sell, `remainingCostBasis === 600` (not `400` or `950`), unrealized P&L accurate, `getRealizedPnL()` includes `200 + 50 = 250`, and MF Sell restore validates units + recreates cash inflow.
   - **`AUD2-FUNC-012`**:
     - `restorePaycheck` recreates bank deposit and recalculates yearly `priorYtdGross` / `cumulativeYtdGross`.
     - `restoreExpenditure` recalculates the restored row's own `runningBalances` AND propagates to subsequent rows.
     - `DELETE /api/certificates/:id` reverses purchase, withdrawal, AND all periodic interest payout expenditures; `POST /api/certificates/:id/restore` restores periodic interest payout expenditures (preserving `payoutKey` and recalculating running balances) and recreates both purchase and withdrawal payouts for a withdrawn certificate.
   - **`AUD2-FUNC-019`**: `PUT /api/expenditures/:id` changing `transactionValue` without updated `splits` returns `400 Bad Request` when existing splits no longer sum to the new value.
3. **Static Analysis**:
   ```powershell
   cd d:\Projects\FinStat\backend
   npx eslint --max-warnings=0 utils/incomeBridge.js services/ledgerService.js services/payrollService.js routes/golds.js routes/certificates.js routes/mutualFundTrades.js utils/portfolioService.js tests/integration/a2_3bBridgesRestoreMf.test.js
   ```
4. **Documentation & Governance**:
   - Save approved plan copy to `docs/plans/02-app-audit-v2/plans/A2-3b-bridges-restore-mf-plan.md`.
   - Update `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.
