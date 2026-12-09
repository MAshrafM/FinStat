# Phase `A2-3c`: Credit Cards Service, Payments, Cycles & Cascade Integrity — Implementation Plan

> **Roadmap Parent**: Phase `A2-3` (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md`) — Sub-Phase 3 of 4 (`A2-3a` → `A2-3b` → **`A2-3c`** → `A2-3d`)  
> **Branch**: `phase-a2-3c-credit-cards-integrity`  
> **Scope (6 Verified High/Critical Findings)**: `AUD2-FUNC-005` (Critical), `AUD2-TX-008` (High), `AUD2-FUNC-014` (High), `AUD2-FUNC-015` (High), `AUD2-BE-002` (High), `AUD2-DB-009` (High)  
> **Prerequisite**: `A2-3b` merged to `main` (`b7b53ec`) and CI green.

---

## Goal Description

Phase `A2-3c` eliminates credit-card balance/payment desynchronization, removes unsafe DB mutations from `GET` endpoints, unifies statement-cycle summaries and reconciliation math, and enforces referential cascade integrity on soft-delete/restore for `CreditCard`, `CardTransaction`, `CardPayment`, and `Person`.

Key outcomes:
1. **Transactional `creditCardService.js` & Payment Allocations (`AUD2-FUNC-005`, `AUD2-TX-008`)**: Stores exact integer-piastre payment-to-transaction `allocations` on `CardPayment` so `POST /payments`, `POST /payments/full`, `POST /payments/partial`, `PUT /payments/:id`, `DELETE /payments/:id`, and `POST /payments/:id/restore` atomically update `CardTransaction.paidAmountInPiastres` / `paidAmount` / `status` / `cyclePaidInPiastres` AND the linked `Expenditure` inside `executeInTransaction`; rejects partial overpayments with `400 Bad Request`.
2. **Read-Only `GET /transactions/due/:cardId` (`AUD2-BE-002`)**: Removes `CardTransaction.updateMany()` writes from the `GET` handler; computes stale-cycle resets purely in memory on read and persists cycle resets only on write endpoints.
3. **Unified UTC Statement Summaries (`AUD2-FUNC-014`)**: Shares a single `computeCardSummary(card, userId, now)` helper across `GET /summary/:cardId` and `GET /overall-summary` using UTC-clamped `statementCycle.js`, subtracting `cyclePaidInPiastres` from installment dues, zeroing `minimumPaymentDue` on `0` balance, and removing installment double-counting in `minimumPaymentDue`.
4. **Accurate Statement Reconciliation (`AUD2-FUNC-015`)**: Updates `reconciliationEngine.js` to sign/filter by `CardTransaction.type` (subtracting any `Refund`/`Payment` rows) and include only current-cycle installment principal (rather than full installment principal in the purchase cycle).
5. **Cascade Soft-Delete & Restore Re-Link (`AUD2-DB-009`)**: Cascades soft-delete + `unlinkExpenditure` from `DELETE /credit-cards/cards/:id` to child `CardTransaction`s and `CardPayment`s; cascades soft-delete from `DELETE /lending/persons/:id` to settled/zero-balance child `Loan`s; and re-links expenditures + payment allocations on `POST /transactions/:id/restore` and `POST /payments/:id/restore`.

---

## User Review Required

> [!IMPORTANT]
> **Behavior Changes**:
> 1. **Partial Overpayment Rejected (`AUD2-FUNC-005`, `AUD2-TX-008`)**: `POST /api/credit-cards/payments/partial` will now return `400 Bad Request` if `amount` exceeds the transaction's remaining unpaid balance (`amountInPiastres - paidAmountInPiastres`), instead of silently clamping `paidAmount` while debiting the full un-clamped amount from Bank.
> 2. **General Payment Allocation (`AUD2-FUNC-005`)**: `POST /api/credit-cards/payments` now automatically allocates the payment FIFO across oldest `Due`/`Partial` transactions on that card (updating `paidAmountInPiastres`, `paidAmount`, `status`, and `cyclePaidInPiastres`) and records `allocations` on `CardPayment` so future edits/deletes reverse cleanly.
> 3. **Consistent Summary Cycles (`AUD2-FUNC-014`)**: `GET /api/credit-cards/overall-summary` and `GET /api/credit-cards/summary/:cardId` now both use the same UTC `getStatementPeriod(card)` cycle window and deduct `cyclePaidInPiastres` from `totalInstallmentDue`.

---

## Proposed Changes

### 1. Schema & Service Layer (`AUD2-FUNC-005`, `AUD2-TX-008`, `AUD2-FUNC-014`)

#### [MODIFY] [CardPayment.js](file:///d:/Projects/FinStat/backend/models/CardPayment.js)
- Add `allocations` subdocument array to `CardPaymentSchema`:
  ```js
  allocations: [
    {
      transaction: { type: Schema.Types.ObjectId, ref: 'CardTransaction', required: true },
      amountInPiastres: { type: Number, required: true },
      cyclePaidDeltaInPiastres: { type: Number, default: 0 },
    },
  ],
  ```

#### [NEW] [creditCardService.js](file:///d:/Projects/FinStat/backend/services/creditCardService.js)
Pure transactional service encapsulating all credit-card payment allocation, cycle calculation, and summary logic:
1. **`getCardCycleBoundary(card, now = new Date())`**: Delegates to `getStatementPeriod(card, now)` (UTC clamped from `statementCycle.js`), returning `{ cycleStart: period.startDate, cycleEnd: period.endDate, dueDate: period.dueDate, period }`.
2. **`needsCycleReset(transaction, cycleStart)`**: Pure predicate checking whether an installment's `cyclePaidInPiastres > 0` belongs to a prior cycle (`lastCycleReset < cycleStart` or fallback `updatedAt/date < cycleStart`).
3. **`applyAllocationToTransaction(tx, allocPiastres, cycleStart, session)`**:
   - Integer-piastre math: `newPaid = (tx.paidAmountInPiastres ?? toPiastres(tx.paidAmount)) + allocPiastres`, `txTotal = tx.amountInPiastres ?? toPiastres(tx.amount)`.
   - Sets `tx.paidAmountInPiastres = Math.min(txTotal, newPaid)`, `tx.paidAmount = fromPiastres(tx.paidAmountInPiastres)`, `tx.status = tx.paidAmountInPiastres >= txTotal ? 'Paid' : (tx.paidAmountInPiastres > 0 ? 'Partial' : 'Due')`.
   - For `'Installment'`: resets `cyclePaidInPiastres` to `0` if `needsCycleReset(tx, cycleStart)`, increments by `allocPiastres`, updates `lastCycleReset = cycleStart`, and returns `cyclePaidDeltaInPiastres = allocPiastres`.
   - Saves `tx.save({ session })`.
4. **`reversePaymentAllocations(payment, userId, session)`**:
   - Iterates `payment.allocations || []`, loads each `CardTransaction` (`deletedAt: null`), subtracts `alloc.amountInPiastres` from `paidAmountInPiastres` (floored at `0`), recomputes `paidAmount = fromPiastres(...)` and `status` (`'Paid' | 'Partial' | 'Due'`), decrements `installmentDetails.cyclePaidInPiastres` by `alloc.cyclePaidDeltaInPiastres` (floored at `0`), and saves with `{ session }`.
5. **`allocatePaymentFifo(card, paymentPiastres, userId, cycleStart, session)`**:
   - Queries active `Due`/`Partial` `CardTransaction`s for `{ card: card._id, user: userId, deletedAt: null }` sorted `{ date: 1, _id: 1 }`.
   - Allocates `remaining = paymentPiastres` across each transaction up to its remaining unpaid piastres (`txTotal - txPaid`), calling `applyAllocationToTransaction` and collecting `{ transaction, amountInPiastres, cyclePaidDeltaInPiastres }`.
6. **`updateCardPayment({ paymentId, userId, updateData, session })`**:
   - Loads `payment` and `card`; snapshots `prevAllocations = payment.allocations || []`; reverses previous `payment.allocations` via `reversePaymentAllocations`; updates `amount`, `amountInPiastres`, `date`, `paymentSource`.
   - **Targeted-allocation preservation**: if `prevAllocations.length === 1` (e.g., created via `/payments/full` or `/payments/partial` for a specific transaction), loads that target `CardTransaction` (`deletedAt: null`) and re-allocates the updated `amountInPiastres` directly to it (rejecting overpayment `newAmountInPiastres > remainingInPiastres` with `400 BadRequestError`); otherwise allocates via `allocatePaymentFifo`.
   - Saves `payment.allocations` and `payment`, and synchronizes the linked `Expenditure` via `syncCardPaymentExpenditure(payment, card, userId, session)` from `backend/utils/cardPaymentBridge.js`.
7. **`restorePaymentAllocations(payment, card, userId, cycleStart, session)`**:
   - Re-applies each entry in `payment.allocations` directly to its targeted active `CardTransaction` (up to remaining unpaid capacity), falling back to `allocatePaymentFifo` only if `payment.allocations` is empty or for any unallocated remainder (e.g., if a previously targeted transaction was deleted).
8. **`computeCardSummary(card, userId, now = new Date())`**:
   - Uses `getCardCycleBoundary(card, now)` (UTC clamped).
   - Queries active `Purchase` and `Installment` `CardTransaction`s for the card (using integer piastres with float fallback).
   - Computes:
     - `purchaseBalance`, `installmentBalance`, `outstandingBalance = purchaseBalance + installmentBalance`, `availableLimit = card.limit - outstandingBalance`.
     - `totalPurchaseDue`: remaining unpaid on `Purchase` transactions within `[cycleStart, cycleEnd]`.
     - `totalInstallmentDue`: sum over active `Installment` transactions of `Math.min(Math.max(0, monthlyPrincipalInPiastres - effectiveCyclePaidInPiastres), remainingTotalInPiastres)` converted via `fromPiastres` (where `effectiveCyclePaidInPiastres = needsCycleReset(tx, cycleStart) ? 0 : (tx.installmentDetails?.cyclePaidInPiastres || 0)`).
     - `interestOnUnpaid`: monthly APR on unpaid purchases strictly prior to `cycleStart`.
     - `amountDueThisMonth = Number((totalPurchaseDue + totalInstallmentDue + interestOnUnpaid).toFixed(2))`.
     - `minimumPaymentDue`: `0` when `outstandingBalance <= 0`; otherwise `Math.min(outstandingBalance, (purchaseBalance > 0 ? Math.max(purchaseBalance * minPercent, card.minimumPaymentFixed || 0) : 0) + totalInstallmentDue)` (zero fixed fee on 0 balance, zero installment double-count!).

---

### 2. Credit Card Routes Refactor (`AUD2-FUNC-005`, `AUD2-TX-008`, `AUD2-FUNC-014`, `AUD2-BE-002`, `AUD2-DB-009`)

#### [MODIFY] [creditCards.js](file:///d:/Projects/FinStat/backend/routes/creditCards.js)
1. **`DELETE /cards/:id` (`AUD2-DB-009`)**: Wrap in `executeInTransaction`: load all active `CardTransaction`s and `CardPayment`s for the card, call `unlinkExpenditure(doc, req.effectiveUserId, session)` and `doc.softDelete(session)` for each, then `card.softDelete(session)`.
2. **`POST /transactions/:id/restore` (`AUD2-DB-009`)**: Wrap in `executeInTransaction`: verify parent `CreditCard` is active (`deletedAt: null`), clear stale `transaction.linkedExpenditureId = null`, call `transaction.restore(session)`, and recreate linked expenditure via `createExpenditureFromCardTransaction(transaction, card, req.effectiveUserId, session)` when `transaction.createExpenditure !== false`.
3. **`GET /transactions/due/:cardId` (`AUD2-BE-002`)**: Remove the `CardTransaction.updateMany(...)` block completely; use `getCardCycleBoundary(card).cycleStart` + `needsCycleReset` purely in memory for read-only computation.
4. **`POST /payments` (`AUD2-FUNC-005`)**: Inside `executeInTransaction`, call `allocatePaymentFifo(card, paymentInPiastres, req.effectiveUserId, cycleStart, session)`, store `doc.allocations`, save `doc`, and call `createExpenditureFromCardPayment`.
5. **`PUT /payments/:id` (`AUD2-FUNC-005`)**: Wrap in `executeInTransaction` and delegate to `creditCardService.updateCardPayment(...)` so `CardTransaction.paidAmount`, `status`, `cyclePaidInPiastres`, and linked `Expenditure` all stay atomically synchronized.
6. **`DELETE /payments/:id` (`AUD2-FUNC-005`)**: Inside `executeInTransaction`, call `reversePaymentAllocations(payment, req.effectiveUserId, session)` AND `unlinkExpenditure(payment, req.effectiveUserId, session)` before `payment.softDelete(session)`.
7. **`POST /payments/:id/restore` (`AUD2-DB-009`, `AUD2-FUNC-005`)**: Wrap in `executeInTransaction`: verify parent `CreditCard` is active, clear stale `payment.linkedExpenditureId = null`, restore `payment`, re-apply its saved allocations via `creditCardService.restorePaymentAllocations(payment, card, req.effectiveUserId, cycleStart, session)` (preserving targeted transactions and falling back to FIFO only if empty/unlinked), save `payment`, and recreate linked bank-debit expenditure via `createExpenditureFromCardPayment` when `payment.createExpenditure !== false`.
8. **`POST /payments/full` & `POST /payments/partial` (`AUD2-FUNC-005`, `AUD2-TX-008`)**:
   - Switch to integer-piastre arithmetic (`amountInPiastres`, `paidAmountInPiastres`).
   - In `POST /payments/partial`: compute `remainingInPiastres = txTotalInPiastres - txPaidInPiastres`; if `paymentInPiastres > remainingInPiastres`, throw `new BadRequestError('Payment amount exceeds remaining unpaid transaction balance')` (`400`) BEFORE creating `CardPayment` or debiting Bank!
   - Record `allocations: [{ transaction: tx._id, amountInPiastres: paymentInPiastres, cyclePaidDeltaInPiastres }]` on `paymentDoc` so subsequent `PUT`/`DELETE` on that payment reverses cleanly.
9. **`GET /summary/:cardId` & `GET /overall-summary` (`AUD2-FUNC-014`)**: Delegate both routes to `creditCardService.computeCardSummary(card, userId, now)` so both surfaces always return identical cycle windows, installment dues (minus `cyclePaidInPiastres`), and `minimumPaymentDue`.

---

### 3. Statement Reconciliation & Lending Person Cascade (`AUD2-FUNC-015`, `AUD2-DB-009`)

#### [MODIFY] [cardPaymentBridge.js](file:///d:/Projects/FinStat/backend/utils/cardPaymentBridge.js)
- Add and export `syncCardPaymentExpenditure(payment, card, userId, session)` delegating to `updateLinkedBridgeExpenditure` so `creditCardService.js` manages all card-payment expenditure creation, unlinking, and updates through `cardPaymentBridge.js`.

#### [MODIFY] [reconciliationEngine.js](file:///d:/Projects/FinStat/backend/utils/reconciliationEngine.js)
- **`AUD2-FUNC-015`**:
  - Determine installment inclusion **purely chronologically** (independent of mutable `tx.status` or `tx.paidAmountInPiastres`) using `calculateInstallmentSchedule(tx)` and `addMonthsClamped(tx.date, k)` for each installment month index $k \in [0, \text{months} - 1]$:
    - For `openingBalance`: include every installment month $k$ whose scheduled date `< cycleStart`.
    - For `totalCycleTransactions`: include every installment month $k$ whose scheduled date falls within `[cycleStart, cycleEnd]`.
  - Sign non-installment transactions by `tx.type`: `'Refund'` / `'Payment'` subtract `-toPiastres(tx.amount)`, `'Purchase'` adds `+toPiastres(tx.amount)`.
  - Query all non-deleted `CardTransaction`s with `date <= cycleEnd` once and classify purely by chronological dates and `type` in integer piastres, converting results via `fromPiastres()`.

#### [MODIFY] [lendingPersons.js](file:///d:/Projects/FinStat/backend/routes/lendingPersons.js)
- **`AUD2-DB-009` (`DELETE /:id`, lines 238-285)**: Wrap person deletion in `executeInTransaction`: after confirming no active loan has a positive balance, load all active (zero-balance/settled) `Loan` documents for `{ user: req.effectiveUserId, person: id, deletedAt: null }` and call `await loan.softDelete(session)` on each (preserving `softDeletePlugin` semantics) before `await person.softDelete(session)`.

---

## Verification Plan

### Automated Tests
1. **Existing Unit & Integration Suites (must all pass with zero regressions)**:
   ```powershell
   cd d:\Projects\FinStat\backend
   npx jest --runInBand tests/integration/cardSettlementAtomicity.test.js tests/integration/deferredIDORDefense.test.js tests/integration/debtPayoffOptimization.test.js tests/integration/lendingLoansApi.test.js tests/integration/softDeleteRecoveryApi.test.js tests/unit/statementCycle.test.js tests/unit/installmentAmortization.test.js
   ```
2. **New Dedicated Regression Suite (`backend/tests/integration/a2_3cCreditCardsIntegrity.test.js`)**:
   - **`AUD2-FUNC-005` & `AUD2-TX-008`**:
     - `POST /payments` allocates FIFO to `CardTransaction`s and reduces `outstandingBalance`.
     - `PUT /payments/:id` adjusts `CardTransaction.paidAmount` / `status` AND linked Bank `Expenditure` running balances.
     - `DELETE /payments/:id` reverses `CardTransaction.paidAmount`, `status`, `cyclePaidInPiastres`, AND linked Bank `Expenditure`.
     - `POST /payments/partial` rejects overpayment (`amount > remaining`) with `400` and leaves Bank balance + `CardTransaction` untouched.
   - **`AUD2-BE-002`**: `GET /transactions/due/:cardId` (even with stale-cycle installments and as a viewer) performs **0** DB writes (`lastCycleReset` unchanged in DB) while returning accurate in-memory `amountDue`.
   - **`AUD2-FUNC-014`**: `/summary/:cardId` and `/overall-summary` return identical `amountDueThisMonth` / `totalDueThisMonth`, deduct `cyclePaidInPiastres` after partial/full installment payment, return `minimumPaymentDue === 0` when balance is `0`, and do not double-count installments.
   - **`AUD2-FUNC-015`**: `reconcileCycle()` charges only current-cycle monthly principal for an installment (not full principal) and subtracts `Refund` transactions.
   - **`AUD2-DB-009`**: `DELETE /credit-cards/cards/:id` cascades soft-delete + expenditure unlink to child transactions/payments; `POST /transactions/:id/restore` and `POST /payments/:id/restore` re-link expenditures & allocations; `DELETE /lending/persons/:id` cascades soft-delete to settled/zero-balance loans while still blocking positive-balance loans.
3. **Static Analysis**:
   ```powershell
   cd d:\Projects\FinStat\backend
   npx eslint --max-warnings=0 models/CardPayment.js services/creditCardService.js routes/creditCards.js utils/reconciliationEngine.js routes/lendingPersons.js tests/integration/a2_3cCreditCardsIntegrity.test.js
   ```
4. **Documentation & Governance**:
   - Save approved plan copy to `docs/plans/02-app-audit-v2/plans/A2-3c-credit-cards-integrity-plan.md`.
   - Update `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.
