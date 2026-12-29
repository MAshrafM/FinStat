# 06 — Domain D: Transaction Safety & Duplicate Operations Audit

> **Domain**: D — Transaction Safety, Concurrency & Duplicate Financial Operations  
> **Scope**: All multi-document financial write paths, MongoDB session/transaction helpers, cron jobs, and HTTP mutation endpoints  
> **Summary**: **5 Critical**, **4 High**, **2 Medium** (11 findings, all **Confirmed Defects**)

---

## 1. Failure-Mode Matrix (Current Behavior Verified Against Code)

| Failure Scenario | Current FinStat Behavior | Root Cause Findings |
| :--- | :--- | :--- |
| **User double-clicks Submit on Expenditure / Trade / Card Charge / Payment** | Creates **2 duplicate financial records** & double-debits/credits balances | `AUD2-TX-003`, `AUD2-FE-004` |
| **Request times out after DB commits (client retries or refreshes)** | Client has no `Idempotency-Key`; retry creates **duplicate record** | `AUD2-TX-003` |
| **DB drops mid-operation on Gold / Certificate / Currency / MF / Trade / Card Tx** | Primary document commits, linked `Expenditure` fails -> **permanent drift** | `AUD2-TX-001` |
| **Two concurrent same-date expenditures for same user** | Both read same prior balance (phantom read), both commit -> **corrupted running balances** | `AUD2-TX-004` |
| **MongoDB Atlas write conflict or primary step-down during transaction** | Immediately fails with HTTP 500 (no retry on `TransientTransactionError` / `UnknownTransactionCommitResult`) | `AUD2-TX-005` |
| **Vercel at-least-once cron fires twice or overlaps with manual "Payout Due"** | Both read same `lastPayoutDate` -> **duplicate certificate interest deposits** | `AUD2-TX-002` |
| **Double-click "Pay Recurring Bill"** | Both read same `RecurringBill` outside tx -> **bill paid twice** | `AUD2-TX-006` |

---

## 2. Critical Findings

### `AUD2-TX-001` — Five Core Asset Modules + Partial Credit Card Routes Execute Multi-Doc Bridges Without Transactions
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: High
- **Files & Lines**:
  - `backend/routes/certificates.js:134-139, 304-315, 354-365, 382-388, 404-409`
  - `backend/routes/currency.js:109-115, 227-248, 268-272, 288-294`
  - `backend/routes/golds.js:175-183, 224-244, 262-269, 285-293`
  - `backend/routes/mutualFundTrades.js:116-129, 233-240, 260-277, 293-305`
  - `backend/services/tradeExecutionService.js:259-273, 370-382, 406-410, 433-447`
  - `backend/routes/creditCards.js:167-169, 263-284, 298-299, 493-494`
- **Problem & Evidence**: Only `creditCards` payment routes, `debtPayoff`, `lendingLoans`, and `payrollService` create use transactions. Every other multi-document financial mutation writes the asset/card document and then invokes `incomeBridge`/`cardPaymentBridge` outside any session.
- **Impact**: Partial writes leave orphaned assets/transactions and permanently desynchronized bank/cash running balances.
- **Recommended Solution**: Wrap every asset + bridge mutation in hardened `executeInTransaction()`, threading `session` through all `.save({ session })`, `findOneAndUpdate(..., { session })`, `.softDelete(session)`, and bridge helpers.
- **Verification**: Replica-set failure-injection tests throwing mid-bridge and asserting 0 documents persisted in either collection.

### `AUD2-TX-002` — Certificate Interest Payout Cron & Manual Endpoints Vulnerable to Duplicate Bank Deposits
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Medium
- **Files & Lines**: `backend/jobs/certificatePayoutJob.js:80-128, 156-221`, `backend/utils/incomeBridge.js:978-1057`, `backend/routes/certificates.js:146-199, 247-279`, `backend/jobs/recurringJob.js:55-69`
- **Problem & Evidence**: `disburseCertificatePayout` calls `createExpenditureFromCertificateInterest()` (zero idempotency check, no unique index) **outside a transaction**, then separately runs `cert.save()`. Concurrent Vercel cron retries, standalone post-boot catch-up (`recurringJob.js:62-69`), or manual `/payout-due` clicks read the same `lastPayoutDate` and deposit interest multiple times.
- **Recommended Solution**: Wrap disbursement in `withTransaction`, atomically claim the cycle via `Certificate.findOneAndUpdate({ _id, status: 'active', deletedAt: null, lastPayoutDate: expectedDate }, ...)` inside the session, and enforce a partial unique `idempotencyKey` (`cert_payout:<certId>:<YYYY-MM-DD>`) on `Expenditure`.
- **Verification**: Concurrency integration test firing `Promise.all([runPayoutJob(), runPayoutJob()])` and asserting exactly 1 deposit and 1 `lastPayoutDate` advance.

### `AUD2-TX-003` — Zero HTTP `Idempotency-Key` Support Across All Financial Mutation Endpoints
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: High
- **Files & Lines**: Entire `backend/routes/*.js` and `backend/middleware/*.js` (0 occurrences of `Idempotency-Key`).
- **Problem & Evidence**: Only `Paycheck`, `Budget`, and `Category` have unique indexes. All 15 financial `POST` endpoints (`expenditures`, `bills/:id/pay`, `trades`, `golds`, `certificates`, `certificates/:id/payout`, `currency`, `mutual-funds`, `credit-cards/transactions`, `credit-cards/payments*`, `lending/loans*`, `real-estates`) create duplicates on retry, double-click, or timeout-after-commit.
- **Recommended Solution**: Implement an `IdempotencyRecord` model (`{ user, key, method, path, requestHash, state: 'in_progress'|'completed', statusCode, responseBody, createdAt }` with unique index `{ user: 1, key: 1 }` and 24h TTL) + `idempotencyMiddleware` on all financial `POST` routes. Distinguish:
  - Same key + same payload + `completed` -> replay cached response (`200`/`201`, `Idempotent-Replayed: true`).
  - Same key + same payload + `in_progress` -> `409 Conflict` (`Retry-After: 1`).
  - Same key + different payload hash -> `422 Unprocessable Entity`.
- **Verification**: Integration tests sending identical `Idempotency-Key` sequentially and concurrently (`Promise.all`) asserting exactly 1 DB record and identical replayed response.

### `AUD2-TX-004` — Running-Balance Write Skew (Phantom Read Race Condition) Corrupts Ledger
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Medium
- **Files & Lines**: `backend/utils/ledgerHelpers.js:138-258`, `backend/services/ledgerService.js:222-279`
- **Problem & Evidence**: Under MongoDB snapshot isolation, two concurrent same-date `createExpenditure` transactions for the same user both read the same `prevDoc`, compute the same `runningBalances`, and run `updateMany({ date > targetDate })` matching 0 docs. Neither sees the other's insert; both commit with zero write conflict, permanently corrupting running balances.
- **Recommended Solution**: Serialize per-user ledger transactions by executing `User.findOneAndUpdate({ _id: userId }, { $inc: { ledgerVersion: 1 } }, { session })` at the start of every ledger transaction. MongoDB immediately detects a `WriteConflict` (`TransientTransactionError`) on concurrent user writes and retries them serially via `withTransaction()`.
- **Verification**: Replica-set concurrency test executing `Promise.all([createExpenditure(100), createExpenditure(200)])` on the same date and asserting final running balance reflects `-300` (not `-100` or `-200`).

### `AUD2-TX-005` — `executeInTransaction()` Manual Lifecycle Lacks Transient/Commit Retry & Silently Falls Back Non-Transactionally
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Medium
- **Files & Lines**: `backend/utils/ledgerHelpers.js:266-296`
- **Problem & Evidence**: Calls `startTransaction()` / `commitTransaction()` manually without retrying `TransientTransactionError` or `UnknownTransactionCommitResult`, and lines 287-289 silently fall back to `workFn(null)` (non-transactional) if `error.code === 20`.
- **Recommended Solution**: Replace with `session.withTransaction(async () => { result = await workFn(session); }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } })`, remove the silent non-transactional fallback in production, and log structured warnings on transaction aborts/retries.
- **Verification**: Unit test simulating `TransientTransactionError` on attempt 1 and `UnknownTransactionCommitResult` verifying automatic retry and single commit.

---

## 3. High & Medium Findings

| ID | Sev | Module | File & Lines | Confirmed Defect & Recommended Solution |
| :--- | :---: | :--- | :--- | :--- |
| **`AUD2-TX-006`** | High | Recurring Bills | `backend/services/ledgerService.js:522-593` | Reads `RecurringBill` **before** `executeInTransaction`. Double-click pays the same bill twice. Move read inside transaction with conditional `findOneAndUpdate` on expected `nextDueDate`. |
| **`AUD2-TX-007`** | High | Trades & MF | `tradeExecutionService.js:240-259, 342-374`, `mutualFundTrades.js:260-277` | TOCTOU race on `validateAvailableShares()` and MF `netUnits` outside transaction -> concurrent sells can create negative holdings. Move validation + write inside user-locked transaction. |
| **`AUD2-TX-008`** | High | Credit Card Payments | `backend/routes/creditCards.js:509-645` | Uses floating-point `transaction.paidAmount += paymentAmount` and silently clamps overpayments while recording full overpaid `CardPayment`/`Expenditure`. Compute in piastres and reject overpayments (`400`). |
| **`AUD2-TX-009`** | High | Salary Profiles | `backend/routes/salaryProfiles.js` | Toggling `isDefault: true` updates multiple profiles outside a transaction with no partial unique index. Wrap in transaction + partial unique index `{ user: 1 }` where `{ isActive: true, isDefault: true, deletedAt: null }`. |
| **`AUD2-TX-010`** | Med | Recurring Suggestions | `recurringDetector.js:144-177`, `RecurringSuggestion.js:63-64` | Non-atomic `findOne` + `create` with no unique index -> concurrent cron runs create duplicate suggestions. Add partial unique index `{ user: 1, description: 1 }` (`deletedAt: null`) + atomic upsert. |
| **`AUD2-TX-011`** | Med | Forex History | `forexRevaluationJob.js:42-50`, `ForexRateHistory.js:29-30` | `upsert: true` without unique index on `{ baseCurrency: 1, date: -1 }` can insert duplicates under concurrency. Make `{ baseCurrency: 1, date: -1 }` unique. |
