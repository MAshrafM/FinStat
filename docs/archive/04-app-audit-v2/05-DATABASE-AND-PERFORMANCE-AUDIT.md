# 05 — Domain C: Database Performance, Schemas & Integrity Audit

> **Domain**: C — Database Performance & Integrity (MongoDB / Mongoose)  
> **Scope**: `backend/config/db.js`, `backend/models/*.js` (31 models), `backend/utils/softDeletePlugin.js`, query patterns across `backend/routes/*`, `backend/services/*`, `backend/jobs/*`  
> **Summary**: **2 Critical**, **11 High**, **7 Medium**, **1 Low** (21 findings)

---

## 1. Critical Findings

### `AUD2-DB-001` — No Per-Request `connectDB()` Middleware on Vercel Serverless
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Medium
- **Module**: MongoDB Connection Lifecycle
- **Files & Lines**: `backend/config/db.js:23-53`, `backend/server.js:194-224`, `backend/index.js:1-5`
- **Problem & Evidence**: `server.js` invokes `startServer()` unawaited at module load; no Express middleware awaits `connectDB()`. On cold starts or after Atlas drops an idle socket (`readyState === 0`), routes execute without ensuring an active connection.
- **Impact**: Cold-start buffering delays, 503s, and dropped requests on idle-reclaimed serverless containers.
- **Recommended Solution**: Mount `app.use('/api', ensureDbConnection)` awaiting cached `connectDB()` and attach `disconnected`/`close` listeners to reset `cached.conn` / `cached.promise`.
- **Verification**: Unit test simulating `readyState === 0` verifying middleware reconnects before invoking route handler.

### `AUD2-DB-005` — `softDeletePlugin` Lacks Pre-Query Hooks & 5 Production Queries Leak Soft-Deleted Records
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Medium
- **Module**: Soft Delete Integrity
- **Files & Lines**:
  - `backend/utils/softDeletePlugin.js:8-40`
  - `backend/services/payrollService.js:98-99` (`SocialInsurance.findOne` missing `deletedAt: null`)
  - `backend/services/taxSimulationService.js:49, 51` (missing `deletedAt: null` and `user: null`)
  - `backend/routes/admin.js:369, 414, 461` (`SocialInsurance` queries missing `deletedAt: null`)
  - `backend/utils/cardPaymentBridge.js:30, 103` (`Expenditure.findOne` missing `deletedAt: null`)
  - `backend/utils/seedTaxAndInsurance.js:107` (missing `deletedAt: null`)
  - `backend/routes/export.js:54, 129` (missing `deletedAt: null`)
- **Problem & Evidence**: `softDeletePlugin` defines zero `pre('find')` / `pre('findOne')` / `pre('countDocuments')` hooks, relying purely on manual filtering. Six verified sites omit `deletedAt: null`.
- **Impact**: Soft-deleted social insurance rules actively calculate payroll deductions; soft-deleted expenditures break `cardPaymentBridge` idempotency; CSV exports include deleted rows.
- **Recommended Solution**: Patch all 6 query sites immediately and add opt-out `pre(/^find|countDocuments/)` hooks to `softDeletePlugin.js` (honoring `{ includeDeleted: true }` or explicit `deletedAt` filter).
- **Verification**: Integration tests soft-deleting `SocialInsurance` and linked `Expenditure` records and confirming they are excluded from payroll, admin, bridge, and export queries.

---

## 2. High Findings

| ID | Module | File & Lines | Confirmed Defect & Impact | Recommended Solution |
| :--- | :--- | :--- | :--- | :--- |
| **`AUD2-DB-002`** | Driver Timeouts | `backend/config/db.js:29-31` | Missing `serverSelectionTimeoutMS`, `connectTimeoutMS`, `socketTimeoutMS`, `maxIdleTimeMS`. Default 30s selection timeout exceeds Vercel's 10s Hobby limit -> opaque 504s. | Configure `serverSelectionTimeoutMS: 5000`, `connectTimeoutMS: 5000`, `socketTimeoutMS: 20000`, `maxIdleTimeMS: 10000`. |
| **`AUD2-DB-003`** | Connection Pool | `backend/config/db.js:10-13` | `maxPoolSize` defaults to **`1`** in production/Vercel (`isProd ? 1 : 10`), serializing all `Promise.all` queries and concurrent requests on a single socket. | Default to `5` on Vercel serverless and `10` on standalone prod (overridable via `MONGO_MAX_POOL_SIZE`). |
| **`AUD2-DB-004`** | Error Handling | `backend/config/db.js:46-48` | `process.exit(1)` inside `connectDB()` kills Vercel worker (502) instead of returning 503; zero `disconnected`/`error` listeners to clear `cached.promise`. | Throw error from `connectDB()` (keep `process.exit(1)` only in standalone boot) and reset cache on `disconnected`/`close`. |
| **`AUD2-DB-006`** | Indexes | `backend/models/Certificate.js:6-104` | **Zero index on `user`** — every user query scans the entire `certificates` collection. | Add `{ user: 1, deletedAt: 1, startDate: -1 }` and `{ status: 1, deletedAt: 1, autoReinvest: 1 }`. |
| **`AUD2-DB-007`** | Indexes / Write Perf | `backend/models/Expenditure.js:134-258`, `Trade.js`, `Gold.js`, `Currency.js`, `MutualFundTrade.js`, `RealEstate.js`, `CardTransaction.js`, `CardPayment.js`, `Paycheck.js` | `Expenditure` has **22+ indexes** (redundant `{ user, date: 1, _id: 1 }` vs `-1`, shadowed single-field indexes, and **9 non-sparse `linked*Id` indexes** indexing `null` on >95% of docs). All 8 other models split `{ user, deletedAt }` and `{ user, date }` instead of `{ user, deletedAt, date }`. | Consolidate `Expenditure` indexes to `{ user: 1, deletedAt: 1, date: -1, _id: -1 }` + `partialFilterExpression: { linked*Id: { $type: 'objectId' } }`; add `{ user: 1, deletedAt: 1, date: -1 }` across core models. |
| **`AUD2-DB-008`** | Piastre Integrity | `Budget.js:40-43`, `Expenditure.js:144-161` (`splits`), `RecurringSuggestion.js:24-27`, `Paycheck.js:12-15,117-130,160-171`, `SalaryProfile.js:17-21`, `CardTransaction.js:35`, `SocialInsurance.js:26-34`, `TaxBracket.js:24-27` | Float-only monetary fields violate FinStat's integer-piastre invariant on budgets, expense splits, paycheck line items/tax/SI details, salary components, and installment interest. | Add `*InPiastres` integer fields with dual-write hooks and backfill migration script. |
| **`AUD2-DB-009`** | Referential Integrity | `backend/routes/creditCards.js:81-90, 303-312, 464-483, 498-507`, `lendingPersons.js:225-268` | Deleting `CreditCard` leaves child `CardTransaction`/`CardPayment`/`DebtPayoffPlan` active & orphaned; restoring card tx/payment fails to re-link `Expenditure`; deleting `Person` outside tx orphans repaid/written-off loans. | Wrap cascade soft-deletes and restores in transactions; block or cascade child records consistently. |
| **`AUD2-DB-010`** | N+1 Aggregations | `backend/routes/creditCards.js:801-854, 927-945` | `GET /overall-summary` and `GET /utilization` run **2 sequential `CardTransaction.aggregate()`** queries per card inside `for (const card of cards)`. | Collapse into a single `$match: { card: { $in: cardIds } }` + `$group: { _id: '$card' }` aggregation. |
| **`AUD2-DB-011`** | N+1 Aggregations | `backend/services/comprehensiveReportService.js:407-444` | Loops `for (const b of budgets)` awaiting `Expenditure.aggregate(...)` per budget row. | Fetch expenditures once for the report date span (or single grouped aggregation) and compute per-budget totals in memory. |
| **`AUD2-DB-012`** | Write Loops | `forexRevaluation.js:156-164`, `cardPaymentBridge.js:213-239`, `payrollService.js:194-205`, `recurringDetector.js:144-177` | Sequential `await doc.save()` inside loops (nested per-user in cron jobs and inside transactions). | Replace sequential `.save()` loops with `Model.bulkWrite(ops, { session })` and pre-fetch existing suggestions in one query. |
| **`AUD2-DB-013`** | Ledger Propagation Scale | `backend/utils/ledgerHelpers.js:194-240` | Backdated expenditure insert/edit/delete runs `Expenditure.updateMany` over all subsequent entries inside one transaction (risking 16MB oplog/60s timeout at scale). | Ensure indexed range scan via `{ user, deletedAt, date: -1, _id: -1 }` immediately; evaluate monthly checkpoint snapshots for long-term scaling. |

---

## 3. Medium & Low Findings

| ID | Sev | Module | File & Lines | Finding & Recommended Solution |
| :--- | :---: | :--- | :--- | :--- |
| **`AUD2-DB-014`** | Med | Health Check | `backend/server.js:94-104` | `/api/health` checks cached `readyState === 1` without live `db.admin().ping()`. Add 2s ping. |
| **`AUD2-DB-015`** | Med | AutoIndex | `backend/models/Budget.js:62-68` | `autoIndex: false` prevents unique partial index creation on fresh DBs without manual migration. Add idempotent `syncIndexes` script. |
| **`AUD2-DB-016`** | Med | Unbounded History | `LoginAudit.js:4-46`, `ForexRateHistory.js:4-31` | Zero TTL index on `LoginAudit` (grows forever); `ForexRateHistory` has redundant `date` indexes and lacks unique `{ baseCurrency: 1, date: -1 }`. |
| **`AUD2-DB-017`** | Med | Unique Constraint | `backend/models/RebalancingTarget.js:5-43` | Missing partial unique index on `{ user: 1 }` where `{ isActive: true }` (allows multiple active targets concurrently). |
| **`AUD2-DB-018`** | Med | Unbounded Lists | `golds.js:59`, `mutualFundTrades.js:56`, `creditCards.js:181,460`, `certificates.js:95`, `currency.js:69`, `realEstates.js:40`, `lendingPersons.js:65-71` | Unbounded `.find()` with no pagination/limit (`lendingPersons` loads all persons & loans into JS memory before slicing). Add DB pagination / hard caps and `$lookup` aggregation. |
| **`AUD2-DB-019`** | Med | Hydration Overhead | `portfolioService.js` (12+ queries), `tradeExecutionService.js:96-97`, asset routes | Read-only queries omit `.lean()` and `.select()`, hydrating full Mongoose documents unnecessarily. Add `.lean()` and field projections. |
| **`AUD2-DB-020`** | Med | Non-Atomic Tenant Update | `currency.js:207-227,261-267`, `mutualFundTrades.js:214-233,252-258` | Separate `findById` + `findByIdAndUpdate(id, ...)` without `{ user: req.effectiveUserId }`. Use atomic `findOneAndUpdate({ _id, user, deletedAt: null })`. |
| **`AUD2-DB-021`** | Low | Redundant Indexes | `Loan.js:8-37,46-48`, `Person.js:7-29,38` | Duplicate `deletedAt` / `user` single-field indexes shadowed by compound indexes and `softDeletePlugin`. |
