# FinStat Migration & Backfill Reconciliation Runbook (`A2-4a`)

> **Phase**: `A2-4a` (DB Serverless Resilience & Non-Breaking Index Prep)  
> **Scope**: Inventory and execution order of all migration, backfill, and index-sync artifacts in `backend/migrations/` and `backend/scripts/`.

---

## 1. Execution Order & Idempotency Matrix

| Order | Artifact | Purpose | Idempotent? | Safe on Live DB? | Command |
| :---: | :--- | :--- | :---: | :---: | :--- |
| 1 | `backend/migrations/20261015_210000_aud_perf_002_realign_expenditure_index.js` | Realigns `expenditures` tie-breaker index (`user_1_date_-1__id_-1`) | Yes | Yes (background) | `node backend/migrations/20261015_210000_aud_perf_002_realign_expenditure_index.js up` |
| 2 | `backend/migrations/20261015_211500_aud_perf_001_hash_refresh_tokens.js` | Hashes legacy plaintext refresh tokens with SHA-256 | Yes | Yes | `node backend/migrations/20261015_211500_aud_perf_001_hash_refresh_tokens.js up` |
| 3 | `backend/migrations/20261023_100000_aud_corr_008_unique_paycheck_index.js` | Creates unique partial paycheck period/disbursement index | Yes | Yes | `node backend/migrations/20261023_100000_aud_corr_008_unique_paycheck_index.js up` |
| 4 | `backend/migrations/20261025_120000_add_appliedDynamically_flag.js` | Backfills `appliedDynamically: true` on `CorporateAction` | Yes | Yes | `node backend/migrations/20261025_120000_add_appliedDynamically_flag.js up` |
| 5 | `backend/migrations/20261031_090000_simp_008_paycheck_virtuals.js` | Reconciles legacy paycheck virtual/derived fields | Yes | Yes | `node backend/migrations/20261031_090000_simp_008_paycheck_virtuals.js up` |
| 6 | `backend/scripts/backfillCurrencyPiastres.js` | Backfills `*InPiastres` integer fields on `Currency` docs | Yes | Yes | `node backend/scripts/backfillCurrencyPiastres.js` |
| 7 | `backend/scripts/backfillExpenditureBalances.js` | Recomputes chronological `runningBalances` / `*InPiastres` | Yes | Yes (per-user) | `node backend/scripts/backfillExpenditureBalances.js` |
| 8 | `backend/scripts/backfillBridgeDirection.js` | Populates `bridgeDirection` (`inflow`/`outflow`) on linked `Expenditure` docs | Yes | Yes | `node backend/scripts/backfillBridgeDirection.js` |
| 9 | `backend/scripts/dedupeAndNormalizeBudgets.js` | Deduplicates active `Budget` docs prior to enforcing unique partial index (`AUD2-DB-015`) | Yes | Yes | `node backend/scripts/dedupeAndNormalizeBudgets.js` |
| 10 | `backend/scripts/syncIndexes.js` | Deduplicates active `RebalancingTarget` docs and runs non-destructive `Model.createIndexes()` across all models in `backend/models/` (including `Budget`, `Certificate`, `LoginAudit` 90d TTL, `ForexRateHistory`, `RebalancingTarget`, and all `A2-4a` additive compound indexes) | Yes | Yes (additive only) | `node backend/scripts/syncIndexes.js --dry-run` then `node backend/scripts/syncIndexes.js` |

---

## 2. Pre-`A2-3` Deployment Checklist

1. Run `node backend/scripts/dedupeAndNormalizeBudgets.js` if active `Budget` duplicates exist.
2. Run `node backend/scripts/syncIndexes.js --dry-run` to inspect all models, active `RebalancingTarget` duplicates, and active `Budget` duplicates without mutating data.
3. Run `node backend/scripts/syncIndexes.js` to deactivate any duplicate active `RebalancingTarget` records and create all additive indexes via `Model.createIndexes()` (zero legacy indexes are dropped in `A2-4a`; index drops are deferred to `A2-4b`).
4. Verify `/api/health` returns HTTP `200 { status: "UP", db: "connected" }` via live 2s `db.admin().ping()`.
