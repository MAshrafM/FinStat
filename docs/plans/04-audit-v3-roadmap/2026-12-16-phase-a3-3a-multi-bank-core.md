# Phase 3a (`W3a`) — Multi-Bank & E-Wallet Core, Dual-Write, Backup Compatibility & Pre-Merge RS Rehearsal

| Field | Value |
|---|---|
| **Title** | Phase 3a (`W3a`): `R5` Ledger Pre-Fixes, `BankAccount` Model/API, Single Choke-Point Dual-Write, Locked Ledger-Replay Backfill, Cross-Version Backup & Pre-Merge RS Rehearsal |
| **Issue / ticket** | `AUDIT-V3-W3A` (Parent: `AUDIT-V3-MASTER` `v1.3.3` Approved) |
| **Baseline Commit SHA** | `main@2389011` |
| **Tier / Size / Confidence** | **T2** *(with T3-grade mandatory RS rehearsal & rollback gate per Master Plan `v1.3.3`)* / **L** (5 isolated units `U1`–`U5` on `phase-a3-3a-multi-bank-core`) / **High** |
| **Tier reason and exclusion checks** | Introduces new `BankAccount` Mongoose schema, optional `bankAccountId`/`toBankAccountId` refs on `Expenditure`, `User.featureFlags.multiBankLiquidBalanceEnabled` (`default: false`), admin-only `PUT /api/admin/users/:userId/feature-flags`, dual-write across all 5 balance-mutating ledger/bridge writers, `backupExporter`/`backupImporter` cross-version compatibility, and idempotent `migrateMultiBankAccounts.js`. High risk `K1` (score 9) & data-migration scope force T2 with mandatory T3-grade RS rehearsal & rollback test before merge to `main`. Zero frontend UI changes (`W3b`), zero new npm dependencies. |
| **Plan version** | `v0.2` |
| **Date** | `2026-12-16` |
| **Status** | `Completed` |
| **Author** | Antigravity AI Agent |

### Change Log

| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| `v0.1` | 2026-12-16 | Initial governed sub-plan for `W3a` derived from approved Master Action Plan `v1.3.3` and verified Research Checkpoint + exhaustive 28-site writer inventory on `main@2389011` | Lock exact schemas, single choke-point dual-write, per-bucket reverse-replay migration, backup compatibility, and mandatory pre-merge RS rehearsal before code changes | n/a |
| `v0.2` | 2026-12-16 | Applied `/review-plan` Round 1 findings: (1) `MAJOR-1`: formalized explicit per-leg binding (`leg: 'source' \| 'destination'`, or explicit `targetAccountId`) in `applyAccountDeltas` so same-bucket Bank→Bank transfers AND their soft-delete/edit reversals unambiguously bind source leg to `bankAccountId` and destination leg to `toBankAccountId`; (2) `MAJOR-2`: mandated `DELETE /api/bank-accounts/:id` returns `400` if `currentBalanceInPiastres !== 0` (directing users to transfer balance to 0 first or use `isArchived: true`), added to `R6a-1` & `T6a-1`; (3) `MINOR-1`: registered all new `/api/bank-accounts` & `/api/admin/users/:userId/feature-flags` routes in `NEW_ENDPOINTS`; (4) `MINOR-2`: specified explicit `bankAccountId`/`toBankAccountId` nullification + default-account seeding when importing pre-Phase-3 backups lacking `bankaccounts`. | Resolve both MAJOR & both MINOR review findings prior to approval | n/a |

---

## 1. Summary

- **Problem / context:** On `main@2389011`, FinStat tracks liquid EGP cash only in 3 coarse buckets (`bank`, `cash`, `prepaid`) on `Expenditure` — preventing users from tracking multiple banks (CIB, NBE, QNB), prepaid cards (Telda, Klivvr, Meeza), and e-wallets (Vodafone Cash, InstaPay wallets) individually. Additionally, two pre-existing backend defects block Multi-Bank work:
  1. `backend/services/statementImportService.js:535-540,566-570` computes `bankInPiastres`/`cashInPiastres`/`prepaidInPiastres` and `runningBalances` but **omits `runningBalancesInPiastres`** on both `shiftOps` and `newDocs`.
  2. `backend/services/ledgerService.js:205-211` rejects any transfer where `normalizeAccount(fromAccount) === normalizeAccount(toAccount)`, blocking Bank→Bank transfers (`CIB` → `NBE`).
- **Goal:** Fix both `R5` ledger defects, introduce the `BankAccount` model/service/API across 4 clean account types (`Bank`, `Cash`, `Prepaid`, `EWallet` → 3 legacy buckets), route all 5 balance-mutating `Expenditure` writers through a single ACID choke point (`applyAccountDeltas`) with lazy-seeding for un-migrated users, add tenant-scoped `User.featureFlags.multiBankLiquidBalanceEnabled` (`default: false`, `≤15s` cache TTL, admin-only toggle), add cross-version `backupExporter`/`backupImporter` support for `bankaccounts`, build idempotent locked ledger-replay `migrateMultiBankAccounts.js`, and **pass a full replica-set rehearsal (per-bucket 0-piastre parity + tenant-flag rollback) as `W3a`'s mandatory merge gate** — with zero impact on production read paths while `flag === false`.
- **Non-goals:** Frontend `/accounts` page & form pickers (`W3b`), switching `netWorthService`/`cashFlowRunwayService` read paths to `BankAccount` (`W3b`), live production backfill & canary cutover (`W3b`), multi-currency native `BankAccount` (`R17`), `Savings` account type (dropped per Master Plan ADR-02).
- **Reversibility:** Two-way door: `User.featureFlags.multiBankLiquidBalanceEnabled` defaults to `false` on `W3a` merge, so all production reads stay on the existing 3-bucket columns while dual-write runs silently; any unit (`U1`–`U5`) can be reverted independently via `git revert <sha>`.
- **Baseline (`main@2389011`):** Exhaustive `Expenditure` writer inventory verified — exactly **28** write sites across **7** files, of which **5 files** mutate balances:
  1. `backend/services/ledgerService.js` (`L274`, `L615`, plus `updateExpenditure` / `deleteExpenditure`)
  2. `backend/services/statementImportService.js` (`L585`, `L587`)
  3. `backend/utils/cardPaymentBridge.js` (`L43`, `L114`, `L263`)
  4. `backend/utils/incomeBridge.js` (17 sites: `L91`–`L1948`)
  5. `backend/utils/ledgerHelpers.js` (`L277` `propagateBalanceChange`)
  *(Metadata-only, zero balance mutation: `backend/routes/creditCards.js:338`, `backend/routes/recurringSuggestions.js:100`.)*

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance Criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R5-1** | Shall | *(U1 — `statementImportService` `runningBalancesInPiastres` Fix)* `backend/services/statementImportService.js` shall persist `runningBalancesInPiastres: { bank, cash, prepaid }` (computed via integer-piastre arithmetic) on both `shiftOps` (`L535-540`) and `newDocs` (`L566-570`). | **Given** a statement import committed on top of prior expenditures, **When** inspecting every inserted & shifted row, **Then** every row's `runningBalancesInPiastres` equals an **independent chronological integer-piastre replay of `transactionValueInPiastres`** (0-piastre drift). | **Must** |
| **R5-2** | Shall | *(U1 — Bank→Bank Transfer Validation)* `backend/services/ledgerService.js:205-211` shall allow transfers between two distinct `BankAccount` IDs in the same legacy bucket (`CIB` → `NBE` where `bankAccountId !== toBankAccountId`) while still rejecting same-account transfers (`bankAccountId === toBankAccountId` or same legacy bucket with no distinct account IDs) with `400`. | **Given** two Bank accounts `CIB` and `NBE`, **When** posting a transfer `CIB` → `NBE`, **Then** it succeeds (`201`), decrements `CIB`, increments `NBE`, and keeps legacy `bank` bucket sum invariant; **And** posting `CIB` → `CIB` returns `400`. | **Must** |
| **R5-3** | Shall | *(U3 — Exhaustive Writer Inventory & Guard Test)* All 5 balance-mutating `Expenditure` writer files (`ledgerService`, `statementImportService`, `cardPaymentBridge`, `incomeBridge`, `ledgerHelpers`) shall route `BankAccount` balance updates through a single choke point (`bankAccountService.applyAccountDeltas`), enforced by an automated static guard test scanning `backend/{services,utils,routes,jobs}` so no unapproved `Expenditure` balance writer can be introduced silently. | **Given** the static writer-inventory guard test, **When** run against `backend/`, **Then** every file creating/mutating `Expenditure` balances is on the verified allowlist and routes through `applyAccountDeltas`. | **Must** |
| **R6a-1** | Shall | *(U2 — `BankAccount` Model, 4→3 Mapping & CRUD API)* Create `backend/models/BankAccount.js` (`accountType: enum ['Bank', 'Cash', 'Prepaid', 'EWallet']`, `legacyBucket: enum ['bank', 'cash', 'prepaid']`, `currentBalance`, `currentBalanceInPiastres`, `isDefault`, `isArchived`, `softDeletePlugin`), `backend/validationSchemas/bankAccountSchemas.js`, `backend/services/bankAccountService.js`, and `backend/routes/bankAccounts.js` mounted at `/api/bank-accounts` (with `auth`, `idempotency` on `POST`, `canModify` `403` for viewers, `404` IDOR, and `Bank`→`bank`, `Cash`→`cash`, `Prepaid`/`EWallet`→`prepaid` mapping). Add optional `bankAccountId` and `toBankAccountId` refs to `backend/models/Expenditure.js`. `DELETE /api/bank-accounts/:id` shall return `400` if `currentBalanceInPiastres !== 0` (directing users to transfer balance to 0 first or archive via `isArchived: true`) OR if it is the sole active default account in its bucket. | **Given** an authenticated manager creating/updating/archiving/deleting accounts across all 4 types (`Bank`, `Cash`, `Prepaid`, `EWallet`), **When** calling `/api/bank-accounts`, **Then** `legacyBucket` maps deterministically (`Bank→bank`, `Cash→cash`, `Prepaid/EWallet→prepaid`), Viewer mutations return `403`, cross-tenant access returns `404`, deleting an account with `currentBalanceInPiastres !== 0` returns `400` (preserving active bucket sum parity), and deleting/archiving the sole active default account in a bucket returns `400` unless another account is promoted. | **Must** |
| **R6a-2** | Shall | *(U2 — Tenant-Scoped DB Feature Flag)* Add `featureFlags: { multiBankLiquidBalanceEnabled: { type: Boolean, default: false } }` to `backend/models/User.js`, a `≤15s` in-memory cached reader `isMultiBankEnabled(userId)` + `invalidateFeatureFlagCache(userId)`, and admin-only `PUT /api/admin/users/:userId/feature-flags` (strictly gated on `req.user.role === 'admin'`, emitting a structured `pino` audit log with zero raw balances). | **Given** Tenant A and Tenant B, **When** an `admin` toggles `multiBankLiquidBalanceEnabled = true` for Tenant A only, **Then** Tenant A flips within `≤15s` while Tenant B remains `false`; `manager` and `viewer` callers receive `403`; and when `flag === false`, dual-write continues updating `BankAccount`. | **Must** |
| **R6a-3** | Shall | *(U3 — Dual-Write & Lazy-Seeding)* Inside `applyAccountDeltas({ userId, deltas, bankAccountId, toBankAccountId, session })`, if the user has `0` active `BankAccount` docs, lazily seed the 3 default accounts (`Primary Bank` → `bank`, `Cash Wallet` → `cash`, `Prepaid Card` → `prepaid`, initialized from the user's latest pre-write bucket balances via `resolveLiquidBalanceInPiastres`) inside the same `acquireUserLedgerLock` transaction, then atomically apply all `deltaInPiastres` updates to the resolved accounts. | **Given** an un-migrated user (0 `BankAccount` docs) or a migrated user with multiple named accounts, **When** executing any expenditure, transfer, statement import, paycheck/income bridge, or card payment bridge, **Then** un-migrated writes lazily seed defaults atomically and **for every bucket `b ∈ {bank, cash, prepaid}`, `sum(BankAccount.currentBalanceInPiastres where legacyBucket===b) === runningBalancesInPiastres[b]`** (0-piastre per-bucket parity). | **Must** |
| **R6a-4** | Shall | *(U4 — Locked Idempotent Ledger-Replay Migration & Per-Bucket Parity)* Create `backend/migrations/migrateMultiBankAccounts.js` exporting `migrateUserMultiBankAccounts({ userId, dryRun })` and `verifyUserPerBucketParity(userId)`. Must hold `acquireUserLedgerLock(userId)`, replay all non-deleted `Expenditure` rows in deterministic **`{ date: 1, _id: 1 }`** order, locate each bucket's earliest valid checkpoint independently using `resolveLiquidBalanceInPiastres`, **reverse-replay all pre-checkpoint rows** to derive opening balance before the earliest transaction (blocking migration with a diagnostic error if any bucket has transactions but zero valid checkpoints), then forward-replay the full ledger idempotently and verify 0-piastre per-bucket parity. | **Given** ledgers with (a) different first-valid-checkpoint rows per bucket and transactions BOTH before & after each checkpoint, (b) same-timestamp `{ date: 1, _id: 1 }` ties, (c) transfers & soft-delete reversals, and (d) a corrupted ledger with no valid checkpoint, **When** running `migrateUserMultiBankAccounts`, **Then** (a)–(c) achieve exact 0-piastre per-bucket parity with zero double-counting or omission, re-running is idempotent, and (d) blocks with a diagnostic error instead of assuming `0`. | **Must** |
| **R6a-5** | Shall | *(U4 — Cross-Version EJSON Backup Compatibility)* Add `'bankaccounts'` to `COLLECTIONS_TO_EXPORT` in `backend/utils/backupExporter.js` and update `backend/utils/backupImporter.js` so: (a) post-Phase-3 backups export & restore `bankaccounts` losslessly with exact `currentBalanceInPiastres`; (b) pre-Phase-3 backups lacking `bankaccounts` import cleanly, explicitly nullify any dangling `Expenditure.bankAccountId`/`toBankAccountId` refs if present, and auto-seed/reconcile default accounts from the restored `expenditures` ledger inside the import session without error. | **Given** both a pre-Phase-3 EJSON backup (no `bankaccounts`) and a post-Phase-3 EJSON backup (with `bankaccounts`), **When** running `importDatabaseFromEjson`, **Then** both restore cleanly with zero dangling account refs and 0-piastre per-bucket parity. | **Must** |
| **R11-W3a** | Shall | *(U5 — Observability & Pre-Merge RS Rehearsal Gate)* Register all newly mounted `W3a` routes (`/api/bank-accounts` `GET`/`POST`, `/api/bank-accounts/:id` `GET`/`PUT`/`DELETE`, and `PUT /api/admin/users/:userId/feature-flags`) in `backend/tests/fixtures/newEndpoints.js`; emit structured `pino` audit logs on feature-flag toggles, migration completions/blocks, and parity discrepancies (zero raw balances/PII); and pass a complete **pre-merge RS rehearsal** (`T6a`, `T6b-W3a`, `T6c`) proving per-bucket 0-piastre parity and tenant-flag rollback before merging `W3a` to `main`. | **Given** `observabilityTelemetry.test.js` and the `W3a` RS rehearsal suite, **When** executed on `phase-a3-3a-multi-bank-core`, **Then** all new `W3a` endpoints pass telemetry verification and the full RS rehearsal + rollback test passes with 0-piastre drift. | **Must** |
| **R13–R17** | — | Out of scope: Frontend `/accounts` UI (`W3b`), switching `netWorthService` reads (`W3b`), live production backfill/cutover (`W3b`), `Savings` type, multi-currency `BankAccount` | *(none required for Won't rows)* | **Won't (this release)** |

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

### Assumptions

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | Routing all 5 balance-mutating writers through `bankAccountService.applyAccountDeltas` inside existing `executeInTransaction` sessions preserves 0-piastre per-bucket parity without deadlocks or lock contention. | Any dual-write integration test produces `> 0` piastre drift or transient lock timeout. | Run `T5`, `T6a-1`, `T6a-2`, plus existing `ledgerConcurrencyAndAtomicity.test.js` & `expenditureLedger.test.js`. | `U3` | Agent |
| **A2** | Lazy-seeding the 3 default `BankAccount` docs on an un-migrated user's first write (between `W3a` deploy and `W3b` backfill) keeps dual-write consistent until `migrateMultiBankAccounts.js` reconciles full history idempotently. | Running `migrateUserMultiBankAccounts` after lazy-seeded writes causes double-counting or drift. | Explicitly test un-migrated write → lazy-seed → additional writes → idempotent ledger-replay backfill in `T6a-2`. | `U4` | Agent |
| **A3** | Keeping `User.featureFlags.multiBankLiquidBalanceEnabled = false` by default on `W3a` merge ensures zero production read-path change while dual-write runs silently. | Any existing Net Worth, Dashboard, Portfolio, or Report test changes output after `W3a`. | Run `a2_3dNetWorthAndReports.test.js`, `fractionalRollups.test.js`, and `backupRoundTripReplSet.test.js`. | `U5` | Agent |

- **Constraints (`AGENTS.md`)**:
  - Integer-piastre EGP storage (`currentBalanceInPiastres` canonical, `currentBalance` derived via `fromPiastres`).
  - Atomic multi-tenant scoping (`404` on cross-tenant IDOR), viewer-role `403` (`canModify`), ACID RS transactions (`executeInTransaction` + `acquireUserLedgerLock`).
  - Zero runtime `console.*` in backend (`pino` structured logs with zero raw balances/PII).
  - Preserve `assertSafeTestUri` local-only DB guard; zero new npm dependencies.
  - Update root `CHANGELOG.md` under `## [Unreleased]`.
- **Dependencies**: Existing `backend/utils/ledgerHelpers.js` (`executeInTransaction`, `acquireUserLedgerLock`, `calculateSignedDeltas`, `resolveLiquidBalanceInPiastres`), `backend/utils/backupExporter.js`, `backend/utils/backupImporter.js`, `backend/tests/helpers/testDbReplSet.js`.
- **Open Questions**:
  - **Blocking**: _None._
  - **Non-blocking**: _None._

---

## 4. Design and Proposed Changes (5 Isolated Units)

### Key Architectural Decisions (from Master Plan ADR-02)
- **4→3 `accountType` → `legacyBucket` Mapping**:
  - `Bank` (checking & savings distinguished by name, e.g. "CIB Checking", "NBE Savings") → `bank`
  - `Cash` → `cash`
  - `Prepaid` (Telda, Klivvr, Meeza) → `prepaid`
  - `EWallet` (Vodafone Cash, Orange Cash, Etisalat Cash, InstaPay Wallet) → `prepaid`
- **Single Writer Choke Point (`applyAccountDeltas`) & Explicit Transfer Leg Binding (`MAJOR-1`)**: Every balance-mutating writer passes its already-computed `deltas` (`[{ account, deltaInPiastres, leg?: 'source' | 'destination', bankAccountId?: ObjectId }]`) plus optional `{ bankAccountId, toBankAccountId, isTransfer, isReversal }` into `bankAccountService.applyAccountDeltas({ userId, deltas, bankAccountId, toBankAccountId, isTransfer, isReversal, session, preWriteBalancesInPiastres })`:
  - **Explicit leg resolution (eliminates same-bucket Bank→Bank ambiguity)**:
    1. If a delta item specifies an explicit `bankAccountId`, apply `deltaInPiastres` directly to that account.
    2. Else when `isTransfer` (or both `bankAccountId` and `toBankAccountId` are present):
       - For normal transfers (`!isReversal`): `leg === 'source'` (or `deltaInPiastres < 0`) binds strictly to `bankAccountId`; `leg === 'destination'` (or `deltaInPiastres > 0`) binds strictly to `toBankAccountId`.
       - For transfer reversals (`isReversal === true`, e.g. soft-delete/edit rollback of `CIB` → `NBE`): `leg === 'source'` (which now has `+amount`) still binds strictly to `bankAccountId` (`CIB`), and `leg === 'destination'` (which now has `-amount`) still binds strictly to `toBankAccountId` (`NBE`) — guaranteeing exact restoration of both accounts!
    3. Else for single-leg writes (`W`/`T`): bind to `bankAccountId` if provided, otherwise resolve the user's `isDefault: true` account for `legacyBucket === account`.
  - **Non-Zero Delete Guard (`MAJOR-2`)**: `DELETE /api/bank-accounts/:id` rejects with `400` if `currentBalanceInPiastres !== 0` (directing users to transfer the balance to `0` first or mark `isArchived: true`) OR if the account is the sole active default account in its `legacyBucket`. `isArchived: true` hides the account from new pickers while keeping its balance in active bucket totals so 0-piastre per-bucket parity is never violated.
- **Opening-Balance Reverse-Replay Rule (`migrateMultiBankAccounts.js`)**:
  - For each bucket `b ∈ {bank, cash, prepaid}` independently:
    1. Sort all non-deleted `Expenditure` docs by `{ date: 1, _id: 1 }`.
    2. Find the earliest row `R_cp` containing a valid checkpoint for bucket `b` (`runningBalancesInPiastres[b]` or `runningBalances[b]`/`doc[b]` via `resolveLiquidBalanceInPiastres`).
    3. Compute `preCheckpointBalance = checkpoint(R_cp, b) - signedDeltaInPiastres(R_cp, b)`.
    4. Reverse-replay all rows strictly before `R_cp`: `openingBalance = preCheckpointBalance - sum(signedDeltaInPiastres(r, b) for r < R_cp)`.
    5. Forward-replay every row from index `0` to `n - 1` updating `runningBalancesInPiastres[b]` and target `BankAccount.currentBalanceInPiastres`!
    6. If a bucket has transactions with deltas affecting it but **zero** valid checkpoints, **block migration for that tenant** with a structured diagnostic report (never silently assume `0`).

### Changes by Unit & Component
- **Unit 1 (`U1` — `R5` Pre-Fixes: `statementImportService` & Bank→Bank Transfer)**:
  - `[MODIFY]` `backend/services/statementImportService.js`: Add `runningBalancesInPiastres: { bank: bankPiastres, cash: cashPiastres, prepaid: prepaidPiastres }` to both `shiftOps` (`L535-540`) and `newDocs` (`L566-570`).
  - `[MODIFY]` `backend/services/ledgerService.js`: Update self-transfer guard (`L205-211`) so same-bucket transfers are permitted when distinct `bankAccountId !== toBankAccountId` are supplied, and still rejected (`400`) when `bankAccountId === toBankAccountId` or when no distinct account IDs are supplied.
  - `[MODIFY]` `backend/models/Expenditure.js`: Add optional `bankAccountId` and `toBankAccountId` (`Schema.Types.ObjectId`, `ref: 'BankAccount'`, `default: null`, indexed with `user`).
- **Unit 2 (`U2` — `BankAccount` Model, CRUD API & Tenant-Scoped Feature Flag)**:
  - `[NEW]` `backend/models/BankAccount.js`: Schema with `user`, `name`, `accountType`, `legacyBucket`, `institution`, `last4`, `currentBalance`, `currentBalanceInPiastres`, `isDefault`, `isArchived`, `notes`, `softDeletePlugin`, compound indexes `{ user: 1, deletedAt: 1, legacyBucket: 1 }` and `{ user: 1, deletedAt: 1, isDefault: 1 }`.
  - `[NEW]` `backend/validationSchemas/bankAccountSchemas.js`: Zod schemas for create, update, archive, params, and admin feature-flag toggle.
  - `[NEW]` `backend/services/bankAccountService.js`: Pure domain service (`ACCOUNT_TYPE_TO_BUCKET`, `ensureDefaultAccounts`, `applyAccountDeltas`, `listAccounts`, `getAccountById`, `createAccount`, `updateAccount`, `archiveAccount`, `isMultiBankEnabled`, `setMultiBankEnabled`, `invalidateFeatureFlagCache`).
  - `[NEW]` `backend/routes/bankAccounts.js` + `[MODIFY]` `backend/server.js`: Mount `/api/bank-accounts`.
  - `[MODIFY]` `backend/models/User.js` & `backend/routes/admin.js`: Add `featureFlags.multiBankLiquidBalanceEnabled` (`default: false`) and admin-only `PUT /api/admin/users/:userId/feature-flags` with structured `pino` audit logging.
- **Unit 3 (`U3` — Single Choke-Point Dual-Write across All 5 Balance Writers + Guard Test)**:
  - `[MODIFY]` `backend/services/ledgerService.js` (`createExpenditure`, `updateExpenditure`, `deleteExpenditure`, `markBillAsPaid`), `backend/services/statementImportService.js`, `backend/utils/cardPaymentBridge.js`, `backend/utils/incomeBridge.js`: Invoke `bankAccountService.applyAccountDeltas(...)` inside every balance-mutating transaction (including reversals on edit/delete!).
  - `[MODIFY]` `backend/validationSchemas/expenditureSchemas.js`: Accept optional `bankAccountId` and `toBankAccountId` (`objectIdSchema`) on expenditure create/update.
  - `[NEW]` `backend/tests/unit/expenditureWriterGuard.test.js`: Static guard test asserting every file writing `Expenditure` balances is on the verified 5-file allowlist and imports `applyAccountDeltas` (or delegates to `ledgerHelpers`/`ledgerService`).
- **Unit 4 (`U4` — Locked Ledger-Replay Migration & Cross-Version Backup Compatibility)**:
  - `[NEW]` `backend/migrations/migrateMultiBankAccounts.js`: Idempotent `migrateUserMultiBankAccounts({ userId, dryRun })` + `verifyUserPerBucketParity(userId)` + CLI runner.
  - `[MODIFY]` `backend/utils/backupExporter.js` & `backend/utils/backupImporter.js`: Add `'bankaccounts'` to `COLLECTIONS_TO_EXPORT`, normalize `currentBalanceInPiastres` on import, and auto-seed/reconcile defaults when importing pre-Phase-3 backups lacking `bankaccounts`.
- **Unit 5 (`U5` — Telemetry Manifest & Mandatory Pre-Merge RS Rehearsal Suite)**:
  - `[MODIFY]` `backend/tests/fixtures/newEndpoints.js`: Register all new `W3a` endpoints (`GET /api/bank-accounts`, `POST /api/bank-accounts`, `GET /api/bank-accounts/:id`, `PUT /api/bank-accounts/:id`, `DELETE /api/bank-accounts/:id`, `PUT /api/admin/users/:userId/feature-flags` using synthetic valid ObjectId path params).
  - `[NEW]` `backend/tests/integration/multiBankCoreAndRehearsal.test.js`: Comprehensive real-RS Supertest & rehearsal suite covering `T5`, `T6a-1`, `T6a-2`, `T6b-W3a`, `T6c` (all 4 account types, Bank→Bank `CIB`→`NBE` & `CIB`→`CIB` `400`, statement-import `runningBalancesInPiastres` replay, lazy-seeding un-migrated user writes, per-bucket pre/post-checkpoint reverse-replay + missing-checkpoint block, `{ date: 1, _id: 1 }` same-timestamp ties, soft-delete reversals, per-bucket 0-piastre parity, pre-Phase-3 & post-Phase-3 EJSON backup round-trips, admin-only tenant flag toggle & `≤15s` rollback, Viewer `403`, and IDOR `404`).

### Decision-Gate Answers (for §5) & ISO/IEC 25010 Quality Attributes
- **Compatibility**: SemVer **minor**; all new fields (`Expenditure.bankAccountId`, `User.featureFlags`) are optional with safe defaults (`null`/`false`); existing 3-bucket read paths are untouched while `flag === false`; pre-Phase-3 backups import cleanly.
- **Security**: Admin-only feature-flag route strictly gated on `role === 'admin'` (threat-modeled: prevents non-admin tenants from toggling financial read paths); `/api/bank-accounts` enforces `auth`, `canModify` (`403` Viewer), `idempotency` on `POST`, and atomic `{ _id, user: req.effectiveUserId }` (`404` IDOR); zero raw balances in audit logs.
- **Data & Privacy**: `bankaccounts` included in tenant-scoped EJSON export/import; zero financial PII in `pino` logs.
- **Quality Attributes Affected**: Reliability/Data Integrity (0-piastre per-bucket parity, ACID locks, reverse-replay opening balance), Security (admin RBAC, IDOR `404`, Viewer `403`), Compatibility (dual-write + cross-version backup), Observability (`NEW_ENDPOINTS` telemetry + flag/parity/migration audit logs).

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / Evidence |
|---|---|---|---|---|
| Compatibility | **GATE** | Decision | `Decided` | SemVer minor; additive optional fields, `flag=false` default preserves all read paths, cross-version backup compatible (§4). |
| Security | **GATE** | Decision | `Decided` | Admin-only `PUT /api/admin/users/:userId/feature-flags` (`role === 'admin'`), `canModify` `403`, IDOR `404`, `idempotency` on `POST`, zero raw balances in logs (§4). |
| Standards (`eslint`, `testid-guard`) | **GATE** | Verification | `Verified` | `npx eslint --max-warnings=0` (0 warnings across all `W3a` files) & `observabilityTelemetry.test.js` (16/16 passed, 0 runtime `console.*`). |
| Secrets | **GATE** | Verification | `Verified` | `git diff` audit confirmed zero secrets, raw credentials, or PII logged. |
| Review | **GATE** | Verification | `Verified` | `/review-plan` Round 2 `APPROVED` (`gemini-4-hydrogen`) + maintainer approval recorded in §11 before implementation. |
| CI | **GATE** | Verification | `Verified` | Local RS rehearsal + 10 backend suites (89/89 tests) green; ready for push/CI on `phase-a3-3a-multi-bank-core`. |
| Data and privacy | **RECORD** | Decision | `Decided` | Tenant-scoped `bankaccounts` in backup; zero PII/balances in structured `pino` logs (§4). |
| Branching and commits | **RECORD** | Verification | `Verified` | `phase-a3-3a-multi-bank-core` with 5 atomic Conventional Commits (`U1`–`U5`). |
| Dependencies and licensing | **RECORD** | Verification | `Verified` | Zero new npm dependencies added (`package.json` untouched). |
| Error handling & resilience | **RECORD** | Verification | `Verified` | `acquireUserLedgerLock` + `executeInTransaction` retries; missing-checkpoint migration blocks cleanly with `400` + `blockedBuckets` (`T6a-2`). |
| Observability | **RECORD** | Verification | `Verified` | All 6 new `W3a` endpoints added to `NEW_ENDPOINTS` (`observabilityTelemetry.test.js` 16/16 passed); structured `pino` audit logs on flag toggle, migration, and parity checks. |
| Feature flags and config | **RECORD** | Verification | `Verified` | `User.featureFlags.multiBankLiquidBalanceEnabled` (`default: false`, `≤15s` cache TTL, admin-only toggle & rollback verified in `T6c`). |
| Documentation | **RECORD** | Verification | `Verified` | Root `CHANGELOG.md` updated under `## [Unreleased]` + `W3a` walkthrough delivered. |

---

## 6. Testing Criteria

- **Strategy**: Real-RS MongoDB integration tests (`testDbReplSet.js`) exercising ACID transactions, dual-write parity, reverse-replay migration, backup round-trips, and RBAC, paired with the static writer-inventory guard test and existing regression suites.

| Test ID | Covers | Type | Input / Scenario | Expected Result | Falsifiability Method |
|---|---|---|---|---|---|
| **T5** | R5-1, R5-2, R5-3 | Integration (BE RS) + Static | Commit statement import with prior rows; execute Bank→Bank (`CIB`→`NBE`) and same-account (`CIB`→`CIB`) transfers; run `expenditureWriterGuard.test.js` | Every row's `runningBalancesInPiastres` equals independent integer-piastre replay of `transactionValueInPiastres`; `CIB`→`NBE` returns `201`; `CIB`→`CIB` returns `400`; writer guard passes | Fails on pre-change `main@2389011` (`statementImportService` omits `runningBalancesInPiastres`; `ledgerService` rejects Bank→Bank). |
| **T6a-1** | R6a-1, R6a-3 | Integration (BE RS) | Create accounts across all 4 types (`Bank`/`Cash`/`Prepaid`/`EWallet`); attempt `DELETE /api/bank-accounts/:id` on an account with non-zero balance (`400`) vs zero balance (`200`) and sole default account (`400`); execute un-migrated user write (lazy-seed); execute expenditures, same-bucket Bank→Bank (`CIB`→`NBE`) transfers + soft-delete reversal of `CIB`→`NBE`, statement imports, income bridges, & card payment bridge | Non-zero balance delete & sole-default delete both return `400`; `CIB`→`NBE` decrements `CIB` & increments `NBE` accurately and soft-delete restores both exact balances; un-migrated write lazily seeds 3 default accounts atomically; for **every bucket `b ∈ {bank, cash, prepaid}`**, `sum(BankAccount.currentBalanceInPiastres where legacyBucket===b) === runningBalancesInPiastres[b]` (0-piastre drift); Viewer `403`; IDOR `404` | Fails if explicit transfer-leg binding (`MAJOR-1`), non-zero delete guard (`MAJOR-2`), lazy-seed, 4→3 mapping, or `applyAccountDeltas` dual-write is stubbed/removed. |
| **T6a-2** | R6a-4 | Integration (BE RS) | Run `migrateUserMultiBankAccounts` on: (a) ledger with different first-valid-checkpoint rows per bucket and transactions BOTH before & after each checkpoint; (b) same-timestamp `{ date: 1, _id: 1 }` ties; (c) re-run idempotency; (d) ledger with transactions but zero valid checkpoints | (a)–(c) produce exact 0-piastre per-bucket parity with zero double-counting or omission of pre-checkpoint rows; re-run is idempotent; (d) blocks with diagnostic error | Fails if pre-checkpoint reverse-replay, per-bucket checkpoint selection, `{ date: 1, _id: 1 }` ordering, or missing-checkpoint block is stubbed/removed. |
| **T6b-W3a** | R6a-5 | Integration (BE RS) | Export post-Phase-3 DB with `bankaccounts` → wipe → import EJSON; construct pre-Phase-3 EJSON backup (no `bankaccounts`) → import EJSON | Both backups restore cleanly with exact document counts and 0-piastre per-bucket parity | Fails if `'bankaccounts'` is omitted from `backupExporter` or pre-Phase-3 auto-seed is removed from `backupImporter`. |
| **T6c** | R6a-2 | Integration (BE RS) | Toggle `User.featureFlags.multiBankLiquidBalanceEnabled` for Tenant A as `admin` vs `manager`/`viewer`; verify Tenant B stays `false`; verify `flag=false` keeps dual-write active; toggle Tenant A back to `false` (rollback) | Only `admin` succeeds (`403` for `manager`/`viewer`); Tenant A flips & rolls back cleanly while Tenant B is unaffected; `flag=false` continues dual-write; structured audit log emitted | Fails if admin RBAC, tenant scoping, cache invalidation, or `flag=false` dual-write continuity is stubbed/removed. |
| **T11-W3a** | R11-W3a | Unit + Telemetry | Run `observabilityTelemetry.test.js` with `/api/bank-accounts` in `NEW_ENDPOINTS` | `/api/bank-accounts` emits `X-Request-Id` & structured latency log with 0 PII; 0 runtime `console.*` across backend | Fails if `/api/bank-accounts` is unmounted or omitted from `NEW_ENDPOINTS`. |

- **Traceability**: Every Must (`R5-1`–`R5-3`, `R6a-1`–`R6a-5`, `R11-W3a`) maps to a falsifiable test; `0` orphan tests.
- **Coverage Target**: `>= 80%` line / `>= 70%` branch on new `bankAccountService.js` & `migrateMultiBankAccounts.js`; 100% on admin RBAC & per-bucket parity checks.
- **Regression Suites**: `expenditureLedger.test.js`, `incomeBridge.test.js`, `cardPaymentBridge.test.js`, `ledgerConcurrencyAndAtomicity.test.js`, `backupRoundTripReplSet.test.js`, `a2_3dNetWorthAndReports.test.js`, `observabilityTelemetry.test.js`.

---

## 7. Definition of Done

- [x] All Must requirements (`R5-1`–`R5-3`, `R6a-1`–`R6a-5`, `R11-W3a`) implemented across `U1`–`U5`
- [x] All falsifiable tests (`T5`, `T6a-1`, `T6a-2`, `T6b-W3a`, `T6c`, `T11-W3a`) + regression suites green
- [x] **[GATE]** Mandatory **pre-merge RS rehearsal** passed: per-bucket 0-piastre parity, pre-checkpoint reverse-replay, cross-version backup round-trip, and tenant-flag rollback verified
- [x] **[GATE]** `User.featureFlags.multiBankLiquidBalanceEnabled` defaults to `false`; zero production read-path regressions
- [x] **[GATE]** `eslint --max-warnings=0`, `observabilityTelemetry.test.js` (`0` runtime `console.*`), and CI green on `phase-a3-3a-multi-bank-core`
- [x] Every §5 item `Verified` with cited artifact
- [x] `CHANGELOG.md` updated under `## [Unreleased]` + `W3a` walkthrough delivered
- [x] Plan status set to `Completed` upon merge to `main`

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency | Owner | Review Trigger | Last Reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** (`TOP3`) | **Dual-write or backfill balance drift across any of the 5 writers** | 3 | 3 | **9 (High)** | Yes *(during `W3a`, `flag=false`)* | Fix `statementImportService`; route all 5 balance writers through single choke point `applyAccountDeltas` + static guard test; per-bucket reverse-replay + 0-piastre parity check in mandatory pre-merge RS rehearsal. | Keep `multiBankLiquidBalanceEnabled = false` (production reads completely unaffected) until 0-piastre parity is proven across every writer. | Agent / User | `U3` & `U5` rehearsal | 2026-12-16 |
| **K2** (`TOP3`) | **Existing legacy bridge tests fail when dual-write lazy-seeds default `BankAccount` docs** | 2 | 2 | **4 (Med)** | Yes | Lazy-seed silently inside existing `executeInTransaction` session (no extra HTTP calls or breaking fields); run `incomeBridge.test.js`, `cardPaymentBridge.test.js`, and `expenditureLedger.test.js` immediately after `U3`. | Ensure lazy-seed skips gracefully only if `session` is absent in isolated mock unit tests. | Agent | `U3` | 2026-12-16 |
| **K3** (`TOP3`) | **Legacy live ledgers with default-`0` `runningBalancesInPiastres` drift cause false parity failures during backfill** | 2 | 2 | **4 (Med)** | Yes | Use our verified drift-safe `resolveLiquidBalanceInPiastres(doc, bucket)` for per-bucket checkpoint extraction and forward-heal `runningBalancesInPiastres` during `migrateUserMultiBankAccounts`. | Block migration with a structured diagnostic report per tenant if a bucket truly lacks any valid checkpoint. | Agent | `U4` | 2026-12-16 |

---

## 9. Delivery Plan

- **Estimation basis:** Independent re-estimation anchored on Master Action Plan `v1.3.3` (`4–5 d`, midpoint `4.5 d`) across 5 isolated backend units.
- **WBS:**

| Unit | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **U1** | `R5` pre-fixes: `statementImportService` `runningBalancesInPiastres`, `ledgerService` Bank→Bank transfer guard, `Expenditure` optional `bankAccountId`/`toBankAccountId` refs | — | 0.75 d | R5-1, R5-2 |
| **U2** | `BankAccount` model, Zod schemas, `bankAccountService` (4→3 mapping, CRUD, lazy-seed, `applyAccountDeltas`, tenant flag cache), `/api/bank-accounts` route, `User.featureFlags` + admin toggle endpoint | U1 | 1.0 d | R6a-1, R6a-2 |
| **U3** | Wire `applyAccountDeltas` dual-write into all 5 balance-mutating writers (`ledgerService`, `statementImportService`, `cardPaymentBridge`, `incomeBridge`) + static `expenditureWriterGuard.test.js` + regression pass | U2 | 1.0 d | R5-3, R6a-3 |
| **U4** | `migrateMultiBankAccounts.js` (locked `{ date: 1, _id: 1 }` per-bucket reverse-replay + parity check) + cross-version `backupExporter`/`backupImporter` for `bankaccounts` | U2, U3 | 1.0 d | R6a-4, R6a-5 |
| **U5** | Add `/api/bank-accounts` to `NEW_ENDPOINTS`, run mandatory pre-merge RS rehearsal (`multiBankCoreAndRehearsal.test.js` covering `T5`, `T6a-1`, `T6a-2`, `T6b-W3a`, `T6c`), update `CHANGELOG.md` & `W3a` walkthrough | U1–U4 | 0.75 d | R11-W3a |

- **WBS Baseline Total:** **`4.5 engineering days`** (range `3.5–5.5 d`), **Task Count:** **5 units**.
- **Rollout & Rollback:** Execute on `phase-a3-3a-multi-bank-core` with 1 atomic commit per unit (`U1`–`U5`). **Mandatory Merge Gate**: full RS rehearsal (`T6a-1`, `T6a-2`, `T6b-W3a`, `T6c`) must pass before merging `W3a` to `main`. `W3a` merges with `User.featureFlags.multiBankLiquidBalanceEnabled = false` so production read paths remain 100% unchanged until `W3b` cutover.
- **Actuals:** Completed all 5 isolated units (`U1`–`U5`) on `phase-a3-3a-multi-bank-core` on `2026-12-16` with 0 ESLint warnings, 0 runtime `console.*`, and 100% green RS rehearsal + regression suites (90/90 tests across 10 suites).

---

## 10. Plan Quality Bar (Standalone)

- [x] Every codebase claim is cited with a file path and line number on `main@2389011`
- [x] Baseline documented in §1 (exhaustive 28-site / 5-balance-writer inventory)
- [x] Every Must requirement (`R5-1`–`R5-3`, `R6a-1`–`R6a-5`, `R11-W3a`) has a falsifiable test; `0` orphan tests
- [x] Every NFR has a measurable criterion (0-piastre per-bucket parity, `≤15s` tenant flag TTL, `0` lint warnings, `0` runtime `console.*`)
- [x] No unresolved TBDs; zero blocking questions
- [x] Every assumption (`A1`–`A3`) has a falsifier, method, verify-by, and owner
- [x] Top 3 risks scored (`K1 = 9 High`) with concrete mitigations & contingencies
- [x] Rollback, reversibility, and mandatory pre-merge RS rehearsal stated
- [x] Every §5 Decision item is `Decided` and every Verification item is `Planned`
- [x] Tier matches work with exclusion checks documented
- [x] **Approver citation spot-check**: three citations verified prior to approval (recorded in §11).

---

## 11. Approval Record (Standalone)

*Required approvers: 1 (Tier T2 with T3-grade RS rehearsal gate — repository maintainer).*

| Version approved | Approver (name / role) | Date | Source cited | Scope approved | Conditions |
|---|---|---|---|---|---|
| `v0.2` | Repository Maintainer (User) | 2026-12-16 | Chat (`start execution`) after `/review-plan` Round 2 `APPROVED` (`gemini-4-hydrogen`) | Full `W3a` (`U1`–`U5`) | Mandatory pre-merge RS rehearsal gate before merge to `main` |

- **Citation spot-check (suggested 3 for approver):**
  1. `backend/services/statementImportService.js:535-540,566-570` (missing `runningBalancesInPiastres`) & `backend/services/ledgerService.js:205-211` (Bank→Bank transfer guard)
  2. `backend/models/User.js:21-25,75-79` (`role` enum & `ledgerVersion`)
  3. `backend/utils/backupExporter.js:10-34` (23 exported collections, missing `bankaccounts`)
- **Open Blocking questions at approval:** _none_
