# Phase A2-4a Implementation Plan — DB Serverless Resilience & Non-Breaking Index Prep (Pre-`A2-3`)

> **Audit v2 Phase**: `A2-4a` *(Pre-`A2-3` Infrastructure & Index Prerequisite)*  
> **Scope**: `AUD2-DB-001`, `AUD2-DB-002`, `AUD2-DB-003`, `AUD2-DB-004`, `AUD2-DB-006`, `AUD2-DB-007` *(additive compound indexes only)*, `AUD2-DB-014`, `AUD2-DB-015`, `AUD2-DB-016`, `AUD2-DB-017`, `AUD2-BE-001`  
> **Deferred Out of Scope**: Dropping redundant/non-sparse legacy indexes (`A2-4b`), N+1 aggregation rewrites & `.lean()` (`A2-4b`), `AUD2-DB-008` piastre backfills & `A2-3` calculation remediation (`A2-3`), persistent MongoDB rate-limit store (`A2-1e`, which depends on `A2-4a`)  
> **Target Branch**: `phase-a2-4a-db-resilience-index-prep` (branched from `main` after plan approval)

---

## 1. Goal Description

Phase `A2-4a` hardens FinStat's MongoDB connection lifecycle for Vercel serverless and standalone deployments, eliminates cold-start DB races and `process.exit(1)` crash loops, adds live ping health diagnostics, and installs **non-breaking additive indexes** across core financial collections so heavy `A2-3` remediation queries and `A2-1e` persistent rate limiting execute reliably without timeouts or collection scans.

### Codebase-Verified Findings Addressed
- **`backend/config/db.js:10-53`**: `maxPoolSize` currently defaults to **`1`** in production/Vercel (`isProd ? 1 : 10`), lacks driver timeouts (`serverSelectionTimeoutMS`, `connectTimeoutMS`, `socketTimeoutMS`, `maxIdleTimeMS`), attaches zero `disconnected`/`close` listeners to clear `cached.promise`, and calls `process.exit(1)` on connection error.
- **`backend/server.js:108-118, 208-238`**: Invokes `startServer()` fire-and-forget at module load without pre-route `ensureDbConnection` middleware; `/api/health` only reads cached `readyState === 1` without a live `db.admin().ping()`.
- **Core Model Index Gaps**: `Certificate` has zero `user` index (`startDate`); 9 core models lack compound `{ user: 1, deletedAt: 1, <dateField>: -1 }` indexes; `LoginAudit` lacks a TTL index; `RebalancingTarget` (no `deletedAt` field) lacks a partial unique `{ user: 1 }` (`isActive: true`) index; `Budget` sets `autoIndex: false` without a unified idempotent `syncIndexes.js` script.

---

## 2. Proposed Changes

### Component 1 — Resilient DB Connection Pool, Timeouts & Cache Lifecycle (`AUD2-DB-001..004`)
- **`backend/config/db.js`**:
  - Update `parsePoolSize()`: `5` on Vercel serverless (`Boolean(process.env.VERCEL)`), `10` on standalone prod/dev, overridable via `MONGO_MAX_POOL_SIZE` (`1..100`).
  - Add explicit driver timeouts: `serverSelectionTimeoutMS: 5000`, `connectTimeoutMS: 5000`, `socketTimeoutMS: 20000`, `maxIdleTimeMS: 10000`.
  - Register one-time `disconnected`/`close` listeners on `mongoose.connection` to clear `cached.conn` / `cached.promise`.
  - Remove `process.exit(1)` from `connectDB()`; log structured error and rethrow. Export `connectDB.resetCache` for unit testing (clearing `conn`/`promise` without resetting `listenersAttached`).

### Component 2 — Per-Request DB Middleware, Live Ping `/api/health` & Non-Fatal Startup (`AUD2-DB-001`, `AUD2-DB-014`, `AUD2-BE-001`)
- **[NEW] `backend/middleware/ensureDbConnection.js`**: Mounted on `/api` before all routes (exempting `/^\/health\/?$/`); awaits cached `connectDB()` when `readyState !== 1` and returns HTTP `503 { success: false, message: 'Database temporarily unavailable', msg: 'Database temporarily unavailable', statusCode: 503 }` on failure.
- **`backend/server.js`**:
  - Mount `app.use('/api', ensureDbConnection)` before route mounts.
  - Upgrade `GET /api/health` to attempt `connectDB()` when `process.env.VERCEL` is set and not shutting down (preventing cold-start `503` on healthy Atlas while preserving standalone/test disconnect `503`), and execute a 2000ms-bounded `mongoose.connection.db.admin().ping()` when connected, returning `503 { status: 'DOWN', db: 'disconnected', reason, uptime, timestamp, version }` on disconnect, ping failure, or timeout.
  - Restrict automatic `startServer()` at module load to standalone mode (`require.main === module && process.env.NODE_ENV !== 'test' && !process.env.VERCEL`, matching `package.json`'s `"start": "node server.js"` vs `vercel.json`'s `./index.js`), and guard `process.exit(1)` accordingly.
- **`backend/config/verifyTransactionSupport.js`**: Preserve existing contract; add optional `options = { allowTransientFailure: false }` so standalone topology errors remain fatal while transient startup blips log a warning and return `{ skipped: true }` when enabled.

### Component 3 — Non-Breaking Additive Indexes & Atomic Rebalancing Upsert (`AUD2-DB-006`, `AUD2-DB-007`, `AUD2-DB-015`, `AUD2-DB-016`, `AUD2-DB-017`)
- **`Certificate.js`**: `{ user: 1, deletedAt: 1, startDate: -1 }`, `{ status: 1, deletedAt: 1, autoReinvest: 1 }`.
- **9 Core Financial Models (strictly additive)**:
  - `Expenditure.js`: `{ user: 1, deletedAt: 1, date: -1, _id: -1 }`
  - `Trade.js`, `Gold.js`, `Currency.js`, `MutualFundTrade.js`: `{ user: 1, deletedAt: 1, date: -1 }`
  - `RealEstate.js`: `{ user: 1, deletedAt: 1, purchaseDate: -1 }`
  - `CardTransaction.js`, `CardPayment.js`: `{ user: 1, deletedAt: 1, date: -1 }` and `{ user: 1, card: 1, deletedAt: 1, date: -1 }`
  - `Paycheck.js`: `{ user: 1, deletedAt: 1, payDate: -1 }`
- **`LoginAudit.js`**: 90-day TTL `{ timestamp: 1 }` (`expireAfterSeconds: 7776000`).
- **`RebalancingTarget.js` & `backend/routes/portfolio.js`**: Partial unique index `{ user: 1 }` (`partialFilterExpression: { isActive: true }`) + atomic `findOneAndUpdate(..., { $set: updatePayload, $setOnInsert: { user } }, { upsert: true })` (omitting `user` from `updatePayload`; verified no `pre('save')` hooks) with `E11000` retry-once.

### Component 4 — Idempotent `syncIndexes.js` & Migration Reconciliation (`AUD2-DB-015`)
- **[NEW] `backend/scripts/syncIndexes.js`**: Dynamically loads all models in `backend/models/`, runs `dedupeActiveRebalancingTargets({ dryRun })` before creating `RebalancingTarget` indexes, reports any duplicate active `Budget` keys, and exclusively uses non-destructive `Model.createIndexes()` (never `Model.syncIndexes()`) across all models (including `Budget` with `autoIndex: false` and `ForexRateHistory`).
- **[NEW] `docs/plans/02-app-audit-v2/MIGRATION-RECONCILIATION.md`**: Inventory, idempotency matrix, and runbook for all existing scripts in `backend/scripts/` and `backend/migrations/`.

---

## 3. Verification Plan
- **[NEW] `backend/tests/unit/dbResilience.test.js`**: Pool sizing, driver timeouts, concurrent cold-start promise dedupe, disconnect cache reset, `ensureDbConnection` 503 & `/health` exemption, `verifyTransactionSupport` transient tolerance.
- **[MODIFY] `backend/tests/integration/healthAndShutdown.test.js`**: Add 2s live ping failure/timeout `503` assertions alongside existing suite.
- **[NEW] `backend/tests/integration/indexPrepAndSync.test.js`**: Replica-set verification of `syncAllIndexes()`, all additive compound/TTL/partial-unique indexes (including `Budget` and `RebalancingTarget`), and concurrent `PUT /api/portfolio/rebalancing/target` uniqueness.
- **Gates**: `npx eslint --max-warnings=0`, `npx jest --runInBand` on touched/new suites, `CHANGELOG.md` under `## [Unreleased]`, and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.
