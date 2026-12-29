# 04 — Domain B: Backend Architecture, API Design & Reliability Audit

> **Domain**: B — Backend Architecture & Reliability  
> **Scope**: `backend/server.js`, `backend/index.js`, `backend/vercel.json`, `backend/routes/*.js`, `backend/services/*.js`, `backend/middleware/*.js`  
> **Summary**: **2 High**, **4 Medium**, **2 Low** (8 domain-specific findings; serverless DB & transaction items cross-referenced to Domains C/D)

---

## 1. High Findings

### `AUD2-BE-001` — Serverless Cold-Start DB Race, Repeated Seeding & `process.exit(1)` Crash Loop
- **Type**: Confirmed Defect | **Severity**: High | **Priority**: P0 | **Complexity**: Medium
- **Module**: Server Bootstrap / Vercel Runtime
- **Files & Lines**: `backend/server.js:94-104, 194-224`, `backend/index.js:1-5`, `backend/vercel.json:1-25`
- **Problem & Evidence**: `server.js:222-224` executes `startServer()` fire-and-forget at module load without any Express middleware awaiting `connectDB()`. On every Vercel cold start, incoming requests race against DB connection, while `startServer()` runs `verifyTransactionSupport()`, `seedDefaultTaxAndInsurance()`, and `seedSystemCategories()` (10+ DB round-trips) and calls `process.exit(1)` on transient failure.
- **Impact**: Cold-start 503s/502s, unnecessary cold-start latency, and worker crashes on transient Atlas blips.
- **Recommended Solution**: Add an Express pre-route middleware awaiting `connectDB()` for `/api/*`, guard `process.exit(1)` behind `!process.env.VERCEL && require.main === module`, and restrict startup seeding/topology verification to standalone boot or an idempotent admin/migration script.
- **Dependencies**: `AUD2-DB-001`, `AUD2-DB-004`
- **Verification**: Integration test simulating disconnected state + concurrent cold-start requests asserting clean 200/503 responses without `process.exit`.

### `AUD2-BE-002` — `GET /api/credit-cards/transactions/due/:cardId` Performs Database Writes (Even for Viewers)
- **Type**: Confirmed Defect | **Severity**: High | **Priority**: P1 | **Complexity**: Low
- **Module**: Credit Cards API
- **Files & Lines**: `backend/routes/creditCards.js:336-416`
- **Problem & Evidence**: Lines 406-416 run `await CardTransaction.updateMany(...)` to reset `cyclePaidInPiastres` inside a `GET` handler without checking `req.canModify`.
- **Impact**: Violates HTTP GET safety/idempotency, bypasses viewer read-only lock, and races with concurrent payment requests.
- **Recommended Solution**: Compute cycle resets in memory on `GET` without mutating DB; persist cycle resets only inside write paths (`POST /payments/*`, which already compute `needsCycleReset`).
- **Dependencies**: None
- **Verification**: Integration test confirming `GET /transactions/due/:cardId` performs zero DB writes and succeeds cleanly for viewer accounts.

---

## 2. Medium Findings

### `AUD2-BE-003` — Centralized `errorHandler.js` Misclassifies Malformed JSON, Multer & BSON Errors as 500 + Missing Process Handlers
- **Type**: Confirmed Defect | **Severity**: Medium | **Priority**: P1 | **Complexity**: Low
- **Module**: Error Middleware & Process Lifecycle
- **Files & Lines**: `backend/middleware/errorHandler.js:48-62`, `backend/routes/creditCards.js:650-651`, `backend/routes/reports.js:11-49`, `backend/server.js:188-191`
- **Problem & Evidence**:
  1. `errorHandler.js` turns `express.json()` `SyntaxError` (`entity.parse.failed`), `entity.too.large`, `MulterError`, and `BSONError` (from `new mongoose.Types.ObjectId(req.params.cardId)` at `creditCards.js:651`) into `500 Internal Server Error`.
  2. `routes/reports.js` and `routes/export.js` use manual `try/catch` returning `{ error }` instead of the standard `{ success: false, message, msg, errors, statusCode }` envelope.
  3. `server.js` registers `SIGTERM`/`SIGINT` but has no `unhandledRejection` / `uncaughtException` handlers.
- **Recommended Solution**: Handle `entity.parse.failed` (400), `entity.too.large` (413), `MulterError` (400), and `BSONError` (400) in `errorHandler.js`; convert `reports.js` and `export.js` to `asyncHandler`; register process rejection/exception handlers in `server.js`.
- **Verification**: Integration tests sending invalid JSON, oversized payload, invalid ObjectId to `/summary/:cardId`, and asserting 400/413 with standard error envelope.

### `AUD2-BE-004` — Architecture Debt: 18 of 28 Routers Remain Fat Routers
- **Type**: Improvement Opportunity | **Severity**: Medium | **Priority**: P2 | **Complexity**: High
- **Module**: Backend Layering
- **Files & Lines**: `creditCards.js` (975L), `users.js` (586L), `auth.js` (514L), `admin.js` (476L), `salaryProfiles.js` (441L), `certificates.js` (415L), `export.js` (317L), `mutualFundTrades.js` (310L), `currency.js` (301L), `golds.js` (299L), etc.
- **Problem & Evidence**: Only 5 routers delegate cleanly to `backend/services/`. `creditCards.js` alone embeds 23 endpoints, 4 models, billing cycle math, and 8 aggregation pipelines. Helpers like `getClientIp()` are copy-pasted across 4 route files.
- **Recommended Solution**: Incrementally extract `creditCardService.js`, `authService.js`, `userDelegationService.js`, and `assetLedgerService.js` as part of transaction/functional remediation phases.
- **Verification**: Route files reduced to thin validation + service delegation; unit tests cover extracted services directly.

### `AUD2-BE-005` — `GET /api/users/family-rollup` Hardcodes `totalDebts = 0` & Runs Sequential N+1
- **Type**: Confirmed Defect | **Severity**: Medium | **Priority**: P1 | **Complexity**: Low
- **Module**: Family Rollup (`users`)
- **Files & Lines**: `backend/routes/users.js:536-572`
- **Problem & Evidence**: Iterates sequentially over family accounts calling `await portfolioService.getPortfolioSummary(id)` and hardcodes `totalDebts: 0` at lines 539 and 551.
- **Recommended Solution**: Parallelize with `Promise.all` (bounded concurrency) and compute actual credit card/loan liabilities via canonical `netWorthService`.
- **Verification**: Integration test with family member carrying credit card debt verifying accurate `totalDebts` and net worth.

### `AUD2-BE-006` — Missing Zod `validate` Middleware on 7 Endpoints & Unbounded `months` Param
- **Type**: Confirmed Defect | **Severity**: Medium | **Priority**: P1 | **Complexity**: Low
- **Module**: API Validation
- **Files & Lines**: `creditCards.js:650, 874` (`:cardId`, unclamped `months`), `categories.js:110` (`DELETE /:id`), `lendingLoans.js:312` (`:txId`), `mutualFundTrades.js:72` (`POST /batch-prices`), `socialInsurance.js:44, 58` (`:year`), `backup.js:46` (`userId`/`format`), `reports.js:11, 34`, `export.js:50, 125, 202`.
- **Recommended Solution**: Attach Zod `validate` schemas to all 7 endpoints and clamp `months` (`1..60`).
- **Verification**: Integration tests passing malformed params/query values and asserting `400` validation envelopes.

---

## 3. Low Findings

### `AUD2-BE-007` — `POST /api/portfolio/clear-cache` Missing `req.canModify` Check
- **Type**: Confirmed Defect | **Severity**: Low | **Priority**: P3 | **Complexity**: Low
- **Files & Lines**: `backend/routes/portfolio.js:79`
- **Problem & Evidence**: Viewers can invoke `POST /clear-cache` without `req.canModify` enforcement.
- **Recommended Solution**: Add `if (!req.canModify) throw new ForbiddenError(...)`.

### `AUD2-BE-008` — Minor Backend Hygiene (Orphaned Delegations on User Delete, Unused Imports, Deprecated `clearCookie` Option)
- **Type**: Confirmed Defect | **Severity**: Low | **Priority**: P3 | **Complexity**: Low
- **Files & Lines**: `backend/routes/admin.js:198-199` (deleting user leaves orphaned `AccountDelegation` docs), `backend/routes/users.js:19` (unused `updateDelegationSchema`), `backend/routes/auth.js:280, 360` (`clearCookie` passes `maxAge`, deprecated in Express 5), `backend/package.json:20` (unused `csv-parser`).
- **Recommended Solution**: Cascade-delete `AccountDelegation` on user delete, remove unused import and `maxAge` from `clearCookie`.
