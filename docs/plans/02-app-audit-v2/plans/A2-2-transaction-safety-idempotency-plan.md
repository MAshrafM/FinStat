# Phase A2-2 Implementation Plan — Transaction Safety, Per-User Ledger Locking & HTTP Idempotency

> **Audit v2 Phase**: `A2-2`  
> **Scope**: `AUD2-TX-001`, `AUD2-TX-002`, `AUD2-TX-003`, `AUD2-TX-004`, `AUD2-TX-005`, `AUD2-TX-006`, `AUD2-TX-007`, `AUD2-TX-009`, `AUD2-TX-010`, `AUD2-TX-011`, `AUD2-FE-004`  
> **Deferred Out of Scope**: `AUD2-TX-008` (credit card floating-point overpayment clamping → Phase `A2-3`), `AUD2-DB-*` connection pool/serverless resilience (`A2-4a`), `AUD2-FE-003/005/006/007` (`A2-5`)  
> **Target Branch**: `phase-a2-2-transaction-safety-idempotency` (branched from `main` after plan approval)

---

## 1. Executive Summary & Architectural Goals

Phase `A2-2` eliminates all confirmed data-corruption, partial-write, race-condition, and duplicate-submission defects across FinStat's financial mutation pipeline:

1. **Replica-Set Test Harness Unification**: Upgrade `backend/tests/helpers/testDbReplSet.js` to reuse CI's shared `MONGO_URI` replica set (`rs0`) when set (falling back to `MongoMemoryReplSet` locally) and migrate the 20 test suites still using standalone `backend/tests/helpers/testDb.js` so every DB test executes against a real replica set.
2. **Hardened `executeInTransaction()` + Per-User Ledger Lock (`AUD2-TX-005`, `AUD2-TX-004`)**:
   - Rewrite `executeInTransaction()` in `backend/utils/ledgerHelpers.js` on `session.withTransaction()` with `readConcern: { level: 'snapshot' }` and `writeConcern: { w: 'majority' }` so MongoDB driver natively retries `TransientTransactionError` and `UnknownTransactionCommitResult`.
   - Remove the silent non-transactional `workFn(null)` fallback completely (fail closed with structured `pino` error logging).
   - Add `ledgerVersion: { type: Number, default: 0, select: false }` on `User` and `acquireUserLedgerLock(userId, session)` keyed on **`req.effectiveUserId`** (supporting delegated sessions) at the start of every ledger-mutating transaction and ledger-mutating cron job (`certificatePayoutJob.js`; `recurringJob.js` and `dailyMaintenanceJob.js` delegate all ledger writes to `certificatePayoutJob.js` and `recurringDetector.js`).
3. **Atomic Multi-Document Asset, Card, Bill, Profile & Cron Writes (`AUD2-TX-001`, `002`, `006`, `007`, `009`, `010`, `011`)**:
   - All `incomeBridge.js` and `cardPaymentBridge.js` helpers already accept `session = null` and propagate it through `.save({ session })`, `calculatePreviousBalance`, `propagateBalanceChanges`, and `.softDelete(session)`. Wrap all un-transacted asset/card/profile/cron mutations in `executeInTransaction(workFn, { userId })`.
   - Enforce DB-level uniqueness & atomic claims for certificate payouts (`AUD2-TX-002`), recurring bill payments (`AUD2-TX-006`), trade/MF oversell TOCTOU checks (`AUD2-TX-007`), default salary profile switching (`AUD2-TX-009`), recurring suggestions (`AUD2-TX-010`), and forex rate history (`AUD2-TX-011`).
4. **HTTP `Idempotency-Key` Middleware (`AUD2-TX-003`)**:
   - New `IdempotencyRecord` model + `idempotencyMiddleware` mounted **after** `auth` and **after** `validate(...)` on all **23 financial `POST` route groups**.
   - Optional-but-enforced-when-present rollout policy so existing callers/tests remain compatible while frontend `useSubmitGuard()` always sends a per-attempt UUID header.
   - Update `backend/utils/originValidator.js` CORS `allowedHeaders` (`Idempotency-Key`) and `exposedHeaders` (`Idempotent-Replayed`, `Retry-After`) so cross-origin browser preflights succeed.
5. **Frontend Double-Submit Protection (`AUD2-FE-004`)**:
   - Shared `useSubmitGuard()` hook (`useRef` synchronous lock + `useState` `isSubmitting` + per-attempt UUID `Idempotency-Key` reused across retries of the same logical submission and regenerated on success or payload change) wired into all **9 unguarded financial forms/modals**, preserving all existing `data-testid` and `aria-label` attributes (Invariant I5).

---

## 2. Workstream Breakdown

### Workstream 1 — Replica-Set Test Harness Unification

**Files**:
- `backend/tests/helpers/testDbReplSet.js`
- `backend/tests/helpers/testDb.js` (thin wrapper delegating to `testDbReplSet.js` as a safety net)
- 20 test files currently importing `helpers/testDb`:
  - `backend/tests/integration/`: `accountDelegationApi.test.js`, `budgetMigration.test.js`, `certificatesApi.test.js`, `corporateActionImmutability.test.js`, `creditCardStatementDue.test.js`, `familyRollupApi.test.js`, `goldAggregationNullSafety.test.js`, `lendingLoansApi.test.js`, `lendingPersonsApi.test.js`, `lendingSummaryApi.test.js`, `mutualFundApi.test.js`, `reportsApi.test.js`, `stockOversellDefense.test.js`, `taxReportApi.test.js`, `tradesApi.test.js`
  - `backend/tests/unit/`: `comprehensiveReportService.test.js`, `lendingService.test.js`, `mwrrCashFlowDoubleCounting.test.js`, `softDeletePlugin.test.js`, `taxSummaryReportService.test.js`

**Design**:
- Update `testDbReplSet.js` `connect()`:
  - If `process.env.MONGO_URI` is set (as in `.github/workflows/ci.yml`: `mongodb://127.0.0.1:27017/finstat_ci_test?replicaSet=rs0&directConnection=true`), connect directly to `process.env.MONGO_URI` without spawning `MongoMemoryReplSet`, avoiding RAM/port exhaustion across 39+ suites in CI. To guarantee worker isolation even if Jest is invoked without `--runInBand`, rewrite the URI database path using `process.env.JEST_WORKER_ID` (e.g., `finstat_ci_test_w${process.env.JEST_WORKER_ID || '1'}`) while preserving query params, and keep `--runInBand` in `.github/workflows/ci.yml`.
  - Ensure `clearDatabase()` deletes documents cleanly across all collections without dropping replica-set metadata.
  - When `process.env.MONGO_URI` is unset (local dev), start a 1-node `MongoMemoryReplSet` (`replSet: { count: 1 }`) using the existing Windows binary auto-detection, and disconnect/stop cleanly in `closeDatabase()`.
- Migrate the 20 test files from `../helpers/testDb` to `../helpers/testDbReplSet` (and re-export `testDbReplSet` from `testDb.js`).

---

### Workstream 2 — Hardened `executeInTransaction()` & Per-User `ledgerVersion` Lock (`AUD2-TX-005`, `AUD2-TX-004`)

**Files**:
- `backend/models/User.js`
- `backend/utils/ledgerHelpers.js`
- `backend/services/ledgerService.js`
- `backend/services/payrollService.js`

**Design**:
1. **`User` Schema (`backend/models/User.js`)**:
   - Add `ledgerVersion: { type: Number, default: 0, select: false }`.
2. **`acquireUserLedgerLock(userId, session)` (`backend/utils/ledgerHelpers.js`)**:
   - Executes `User.findOneAndUpdate({ _id: userId }, { $inc: { ledgerVersion: 1 } }, { session, new: true, projection: { _id: 1, ledgerVersion: 1 } })`.
   - Under MongoDB snapshot isolation, two concurrent transactions incrementing `ledgerVersion` on the same `User` document immediately trigger a `WriteConflict` (`TransientTransactionError`), causing `session.withTransaction()` to abort and retry the second transaction serially — eliminating running-balance phantom reads (`AUD2-TX-004`).
3. **Rewrite `executeInTransaction(workFn, options = {})` (`backend/utils/ledgerHelpers.js`)**:
   - Signature: `executeInTransaction(workFn, { userId = null, acquireLedgerLock = Boolean(userId) } = {})`.
   - Uses `session.withTransaction(async () => { ... }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' })`.
   - Explicitly captures and returns the callback's return value (`let result; await session.withTransaction(async () => { ...; result = await workFn(session); }, ...); return result;`) because `session.withTransaction()` can resolve to `undefined` depending on the MongoDB driver version.
   - If `acquireLedgerLock && userId`, calls `await acquireUserLedgerLock(userId, session)` as the very first operation inside the transaction callback so every retry attempt re-acquires the lock cleanly.
   - Removes the silent `error.code === 20` non-transactional `workFn(null)` fallback completely. If a standalone topology error occurs, logs a structured `logger.error` and rethrows.
   - Logs structured `logger.warn` when retries occur inside `withTransaction` so Atlas write conflicts and commit retries are observable in production.
   - Ensures `await session.endSession()` always runs in `finally`.
4. **Update Existing Callers (`ledgerService.js`, `payrollService.js`, `creditCards.js`, `debtPayoff.js`, `lendingService.js`)**:
   - Pass `{ userId }` (using `req.effectiveUserId` / `userId`) into every `executeInTransaction(async (session) => { ... }, { userId })` call that touches `Expenditure` or running balances.
   - Align inline `session.withTransaction()` calls in `debtPayoff.js` and `creditCards.js` payment routes to use `executeInTransaction(..., { userId: req.effectiveUserId })`.

---

### Workstream 3 — Multi-Doc Asset, Card, Bill, Profile & Cron Transaction Wrapping (`AUD2-TX-001`, `002`, `006`, `007`, `009`, `010`, `011`)

#### 3.1 Five Asset Modules + Credit Card Routes (`AUD2-TX-001`, `AUD2-TX-007`)
All `incomeBridge.js` and `cardPaymentBridge.js` functions already accept `session`. Wrap each multi-document route/service mutation in `executeInTransaction(async (session) => { ... }, { userId })`, threading `session` into every read, `.save({ session })`, `findOneAndUpdate(..., { session })`, `.softDelete(session)`, `.restore(session)`, and bridge call, and keeping `invalidatePortfolioCache(userId)` **after** the transaction commits:

- **`backend/routes/certificates.js`**: `POST /`, `POST /:id/withdraw`, `PUT /:id`, `DELETE /:id`, `POST /:id/restore`.
- **`backend/routes/currency.js`**: `POST /`, `PUT /:id`, `DELETE /:id`, `POST /:id/restore`.
- **`backend/routes/golds.js`**: `POST /`, `PUT /:id`, `DELETE /:id`, `POST /:id/restore`.
- **`backend/routes/mutualFundTrades.js`** (`AUD2-TX-001` + `AUD2-TX-007`): `POST /`, `PUT /:id`, `DELETE /:id` (move `netUnits` validation inside user-locked transaction), `POST /:id/restore`.
- **`backend/services/tradeExecutionService.js`** (`AUD2-TX-001` + `AUD2-TX-007`): thread `session` into `validateAvailableShares(...)`; wrap `createTrade`, `updateTrade`, `deleteTrade`, `restoreTrade` in `executeInTransaction(..., { userId })`.
- **`backend/routes/creditCards.js`**: wrap `POST /transactions`, `PUT /transactions/:id`, `DELETE /transactions/:id`, `DELETE /payments/:id`, and align `POST /payments`, `POST /payments/full`, `POST /payments/partial` onto `executeInTransaction(..., { userId })`.
- **`corporateActions.js`, `debtPayoff.js`, `realEstates.js` & Transactional `completeIdempotency` Wiring**: Every single-transaction financial `POST` route across all 23 route groups invokes `if (res.locals.completeIdempotency) { await res.locals.completeIdempotency(session, statusCode, responseBody); }` **inside** `executeInTransaction(async (session) => { ... })`; `corporateActions.js` and `realEstates.js` wrap save + `completeIdempotency` in `executeInTransaction` when `res.locals.completeIdempotency` is present; `debtPayoff.js` `POST /plans` aligns onto `executeInTransaction`; `POST /api/certificates/payout-due` uses the `await`ed `res.json` fallback after all per-certificate transactions complete.
- **Pre-Index Dedupe Verification (`AUD2-TX-009`, `010`, `011`)**: Verify clean index creation in tests and note any pre-deploy duplicate check for `SalaryProfile`, `RecurringSuggestion`, and `ForexRateHistory`.

#### 3.2 Certificate Interest Payout Idempotency & Atomic Claim (`AUD2-TX-002`)
**Files**: `backend/models/Expenditure.js`, `backend/utils/incomeBridge.js`, `backend/jobs/certificatePayoutJob.js`, `backend/routes/certificates.js`

- Add optional `payoutKey: { type: String, default: null }` field to `ExpenditureSchema` with partial unique index `{ user: 1, payoutKey: 1 }` (`partialFilterExpression: { payoutKey: { $type: 'string' }, deletedAt: null }`).
- Deterministic key format: `cert_payout:${cert._id}:${payoutDate.toISOString().slice(0, 10)}`.
- Wrap `disburseCertificatePayout` in `executeInTransaction(..., { userId: cert.user })` (acquiring `User.ledgerVersion` lock for cron & manual payouts), atomically claim the cycle via `Certificate.findOneAndUpdate({ _id, user, status: 'active', deletedAt: null, lastPayoutDate: expectedLastPayout }, ...)`, then create the `Expenditure` with `payoutKey` inside the same `session`.

#### 3.3 Recurring Bill Payment Race Fix (`AUD2-TX-006`)
**File**: `backend/services/ledgerService.js` (`payRecurringBill`)

- Move `RecurringBill.findOne(...).session(session)` inside `executeInTransaction(..., { userId })` and advance `nextDueDate` via conditional `RecurringBill.findOneAndUpdate({ _id, user, deletedAt: null, nextDueDate: expectedNextDue }, ..., { session, new: true })`, throwing `ConflictError` (`409`) if already advanced.

#### 3.4 Salary Profile Default Uniqueness (`AUD2-TX-009`)
**Files**: `backend/models/SalaryProfile.js`, `backend/routes/salaryProfiles.js`

- Add partial unique index `{ user: 1 }` with `partialFilterExpression: { active: true, isDefault: true, deletedAt: null }` (`SalaryProfileSchema` uses `active`, not `isActive`).
- Wrap `isDefault: true` creation and updates in `executeInTransaction(..., { userId: req.effectiveUserId })`, mapping `E11000` to `409 ConflictError`.

#### 3.5 Recurring Suggestions & Forex Rate History Uniqueness (`AUD2-TX-010`, `AUD2-TX-011`)
**Files**: `backend/models/RecurringSuggestion.js`, `backend/utils/recurringDetector.js`, `backend/models/ForexRateHistory.js`, `backend/jobs/forexRevaluationJob.js`

- `RecurringSuggestion`: add partial unique index `{ user: 1, description: 1 }` (`partialFilterExpression: { deletedAt: null }`) and replace `findOne` + `create` with atomic upsert (preserving `isRejected`/`isAccepted` and handling `E11000` race).
- `ForexRateHistory`: make `{ baseCurrency: 1, date: -1 }` unique and handle `E11000` retry-once on concurrent upsert in `forexRevaluationJob.js`.

---

### Workstream 4 — HTTP `Idempotency-Key` Middleware (`AUD2-TX-003`) & CORS Headers

**New Files**:
- `backend/models/IdempotencyRecord.js`
- `backend/middleware/idempotency.js`

**Modified Files**:
- `backend/utils/originValidator.js` (add `'Idempotency-Key'` to `allowedHeaders`; add `'Idempotent-Replayed'`, `'Retry-After'` to `exposedHeaders`)
- Route files for all **23 enumerated financial `POST` route groups** (mounted **after** `auth` and **after** `validate(...)`):
  1. `POST /api/expenditures` (`+ /bulk-category`, `/bulk-delete`, `/bills`)
  2. `POST /api/expenditures/bills/:id/pay`
  3. `POST /api/paychecks`
  4. `POST /api/salary-profiles` (`+ /update-from-history`, `/add-component`)
  5. `POST /api/trades`
  6. `POST /api/golds`
  7. `POST /api/certificates`
  8. `POST /api/certificates/payout-due`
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

**Semantics**:
- Optional-but-enforced-when-present (`Idempotency-Key` absent → `next()`).
- Unique index `{ user: 1, key: 1 }` (`user = req.effectiveUserId`), TTL `expireAfterSeconds: 86400` (24h), stale-lock lease `120s`, canonical SHA-256 `requestHash` of `{ method, path: req.baseUrl + req.path, body: getValidated(req, 'body') ?? req.body ?? {} }` after Zod validation.
- Atomic completion via `res.locals.completeIdempotency(session, statusCode, body)` inside `session.withTransaction()` (with `JSON.parse(JSON.stringify(body))` normalization); `async` `res.json` fallback **`await`s** `IdempotencyRecord` update before invoking the original `res.json` for multi-tx routes; automatic `in_progress` deletion on `>= 400`, aborted transaction, or request error/close so clients are never trapped in `409`.
- Replay: same key + same hash + `completed` → cached response + `Idempotent-Replayed: true`; same key + fresh `in_progress` → `409 Conflict` + `Retry-After: 1`; same key + different hash → `422 Unprocessable Entity`.

---

### Workstream 5 — Frontend `useSubmitGuard()` & 9 Unguarded Forms/Modals (`AUD2-FE-004`)

**New File**: `frontend/src/hooks/useSubmitGuard.js` (`useRef` synchronous lock + `isSubmitting` state + per-attempt UUID `Idempotency-Key` reused on transient `0`/`408`/`409` retries and reset on success, non-retryable `4xx` errors, or `resetKey()`).

**9 Guarded Surfaces** (preserving all `data-testid` and `aria-label` attributes per Invariant I5):
1. `frontend/src/pages/trades/TradeForm.js` (`AddTradePage.js`, `EditTradePage.js`)
2. `frontend/src/pages/expenditure/ExpenditureForm.js` (`AddExpenditurePage.js`)
3. `frontend/src/pages/certificates/CertificateForm.js` (`AddCertificatePage.js`)
4. `frontend/src/pages/credit-cards/AddTransactionModal.js`
5. `frontend/src/pages/credit-cards/EditTransactionModal.js`
6. `frontend/src/pages/credit-cards/AddCardModal.js`
7. `frontend/src/pages/credit-cards/EditCardModal.js`
8. `frontend/src/pages/credit-cards/PartialPaymentModal.js`
9. `frontend/src/pages/certificates/CertificateDetailPage.js` (`handleConfirmDelete`)

---

## 3. Verification & Test Plan

- **Backend Unit**: `backend/tests/unit/ledgerHelpers.test.js` (extended for `executeInTransaction` + `acquireUserLedgerLock`, plus verifying existing service unit tests pass)
- **Backend Integration (Replica Set)**:
  - `backend/tests/integration/ledgerConcurrencyAndAtomicity.test.js` (`AUD2-TX-001`, `002`, `004`, `006`, `007`, `009`, `010`, `011` — including 5-concurrent same-date write p95 `< 500ms`, mid-bridge rollback 0-orphan assertions, concurrent certificate payout & recurring bill payment tests)
  - `backend/tests/integration/idempotencyMiddleware.test.js` (`AUD2-TX-003` — replay, concurrent `409`, hash mismatch `422`, error cleanup, 120s stale-lock reclaim, CORS preflight)
- **Frontend Unit/RTL**:
  - `frontend/src/hooks/__tests__/useSubmitGuard.test.js`
  - `frontend/src/pages/__tests__/doubleSubmitGuard.test.js` (all 9 forms/modals)
- **Gates**: `npx eslint --max-warnings=0`, `npx jest --runInBand`, `CHANGELOG.md` under `## [Unreleased]`, and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.
