# Phase `A2-4b` Implementation Plan — Index Pruning, Piastre Backfill, N+1 Batching, Zod Hardening & Dashboard Summary API

- **Phase**: `A2-4b` (Audit v2 — Database Performance, Piastre Integrity & API Consolidation)
- **Branch**: `phase-a2-4b-db-perf-piastres`
- **Targeted Findings**: `AUD2-DB-007` (pruning), `AUD2-DB-008`, `AUD2-DB-010`, `AUD2-DB-011`, `AUD2-DB-012`, `AUD2-DB-013`, `AUD2-DB-018`, `AUD2-DB-019`, `AUD2-DB-021`, `AUD2-BE-006`, plus new `GET /api/dashboard/summary` endpoint (consumed by frontend `useDashboardData.js` in `A2-5`).
- **Prerequisite Status**: `A2-4a` (serverless DB resilience & additive indexes) and `A2-3a`–`A2-3d` (canonical `netWorthService` + financial accuracy remediation) are merged to `main` and pushed.

---

## Goal Description

Phase `A2-4b` eliminates the remaining MongoDB write-amplification, query-latency, N+1 aggregation, unbounded-list, and integer-piastre integrity defects identified in `05-DATABASE-AND-PERFORMANCE-AUDIT.md` and `04-BACKEND-AND-API-AUDIT.md`, while shipping the consolidated backend `GET /api/dashboard/summary` endpoint so `A2-5` can collapse the frontend Dashboard's 10+ parallel fetches into 1 call.

---

## User Review Required

> [!IMPORTANT]
> **Prerequisite Gate Note (`USE_CANONICAL_NET_WORTH`)**: Per `13-IMPLEMENTATION-ROADMAP.md`, `A2-4b`'s `GET /api/dashboard/summary` uses `netWorthService.computeCanonicalNetWorth()` directly for canonical Net Worth parity. Existing endpoints continue honoring `USE_CANONICAL_NET_WORTH` until you flip it to `true` in production after your 7-day shadow-read window.

> [!IMPORTANT]
> **Backward-Compatible List Caps (`AUD2-DB-018`)**: To avoid breaking any existing frontend pages or tests that expect plain JSON arrays from `GET /api/golds/all`, `GET /api/mutual-funds/all`, `GET /api/certificates`, `GET /api/currency`, `GET /api/real-estates`, `GET /api/credit-cards/transactions`, and `GET /api/credit-cards/payments`, these endpoints will apply a safe hard ceiling (`limit = Math.min(requestedLimit || 500, 1000)`) while keeping their exact response shape (plain array) unless pagination metadata is already part of the contract. `GET /api/lending/persons` already returns `{ success, data, pagination }` and will move its `$lookup` + sort + `$skip`/`$limit` into MongoDB.

---

## Proposed Changes

### Component 1 — Index Pruning, EXPLAIN Benchmark & Rollback (`AUD2-DB-007`, `AUD2-DB-013`, `AUD2-DB-021`)

- `backend/models/Expenditure.js`: Remove low-cardinality boolean/enum indexes (`paidWithCreditCard`, `settledFromBank`, `bridgeDirection`), convert all 9 non-sparse `linked*Id` indexes to `partialFilterExpression: { <field>: { $type: 'objectId' } }`, and remove shadowed `{ user: 1, date: -1, _id: -1 }`, `{ user: 1, date: 1, _id: 1 }`, and `{ user: 1, deletedAt: 1 }` indexes (covered by `{ user: 1, deletedAt: 1, date: -1, _id: -1 }`).
- `backend/models/Loan.js` & `backend/models/Person.js`: Remove redundant single-field `index: true` on `user`/`status` and duplicate explicit `deletedAt` field (already managed by `softDeletePlugin`).
- `backend/scripts/pruneAndBenchmarkIndexes.js` *(new)*: `--explain` (top 10 query shapes including `ledgerHelpers` range scan), `--prune` (ensures replacement compound indexes exist first, drops shadowed compound/single-field indexes, drops existing non-partial `linked*Id` indexes before calling `createIndexes()` for partial replacements to avoid `IndexOptionsConflict` code 85), and `--rollback` (drops partial `linked*Id` indexes first, then recreates legacy non-partial and shadowed indexes).

### Component 2 — Integer-Piastre Dual-Write, Backfill & Legacy Import Normalization (`AUD2-DB-008`)

- `backend/utils/piastreDualWrite.js` *(new)*: Shared update-middleware helper powering `pre('save')` + `pre(['findOneAndUpdate', 'updateOne', 'updateMany'])` dual-write hooks across 8 models (`Budget`, `Expenditure` `splits[]`, `RecurringSuggestion`, `Paycheck`, `SalaryProfile`, `CardTransaction`, `SocialInsurance`, `TaxBracket`), plus explicit `*InPiastres` writes inside all `bulkWrite` sites.
- `backend/models/PiastreShadowMetric.js` *(new)*: Zero-PII divergence telemetry (`{ modelName, fieldName, checkedCount, divergenceCount, maxDeltaPiastres, lastCheckedAt }`).
- `backend/scripts/backfillA2_4bPiastres.js` *(new)*: `--dry-run` / `--execute` / `--rollback` / `--check-divergence` with pre-mutation snapshot and `bulkWrite`.
- `backend/utils/backupImporter.js`: Add `normalizeBackupDocPiastres()` so legacy EJSON/JSON backup imports compute missing `*InPiastres` fields automatically before insertion.

### Component 3 — N+1 Collapse, BulkWrite Loops, Bounded Lists & `.lean()` (`AUD2-DB-010..012`, `018`, `019`)

- `backend/services/creditCardService.js` & `backend/routes/creditCards.js`: Add `computeAllCardSummaries()` (2 batched queries spanning union `[minCycleStart, maxCycleEnd]` for all cards) for `/overall-summary` and collapse `/utilization` into 1 `$group: { _id: '$card' }` aggregation.
- `backend/utils/budgetCalculator.js`, `backend/services/comprehensiveReportService.js`, `backend/routes/budgets.js`: Add `calculateBudgetsProgressBatch(userId, budgets)` (empty-array short-circuit + 1 `Expenditure.find` across the combined date span) and replace the N+1 budget loop.
- `backend/utils/forexRevaluation.js`, `backend/utils/cardPaymentBridge.js`, `backend/services/payrollService.js`, `backend/utils/recurringDetector.js`: Replace sequential `.save()` loops with `bulkWrite(ops, { session })` (explicitly setting all `*InPiastres` companions) and single-query pre-fetch.
- `backend/routes/lendingPersons.js`: Refactor `GET /` to a single `$lookup` + `$facet` MongoDB aggregation pipeline (casting `req.effectiveUserId` to `ObjectId` and filtering `deletedAt: null`).
- `backend/routes/golds.js`, `mutualFundTrades.js`, `certificates.js`, `currency.js`, `realEstates.js`, `creditCards.js`, `backend/utils/portfolioService.js`, `backend/services/tradeExecutionService.js`: Apply bounded list caps (`Math.max(1, Math.min(parsed || 500, 1000))`) and `.lean()`/`.select()` projections strictly on pure read-only queries.

### Component 4 — Missing Zod `validate` Middleware & `months` Clamping (`AUD2-BE-006`)

- Attach strict Zod schemas to all 7 endpoints: `creditCards.js` (`/summary/:cardId`, `/statement-cycles/:cardId` clamping `months` `1..60`), `categories.js` (`DELETE /:id`), `lendingLoans.js` (`DELETE /loans/:id/transactions/:txId`), `mutualFundTrades.js` (`POST /batch-prices`), `socialInsurance.js` (`DELETE /:year`, `POST /:year/restore`), `backup.js` (`GET /export`), and `reports.js` (`GET /comprehensive`, `GET /tax-summary` + `asyncHandler`).

### Component 5 — Consolidated Backend `GET /api/dashboard/summary` Endpoint

- `backend/services/dashboardSummaryService.js` *(new)*, `backend/routes/dashboard.js` *(new)*, and `backend/server.js`: Parallelized `Promise.all` endpoint combining canonical Net Worth, portfolio summary, batched credit card summary, active monthly budget progress, lending summary, and savings/forex summary.

---

## Verification Plan

- New integration suites: `a2_4bIndexesAndPiastres.test.js` and `a2_4bBatchingValidationDashboard.test.js`.
- Existing regression suites (`--runInBand`) + Backend ESLint 9 (`--max-warnings=0`).
- `CHANGELOG.md` + `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updates.
