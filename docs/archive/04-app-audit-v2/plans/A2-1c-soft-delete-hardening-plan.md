# Phase `A2-1c` Implementation Plan — Soft-Delete Systemic Hardening (Feature-Flagged)

- **Branch**: `phase-a2-1c-soft-delete-hardening`
- **Audit Scope**: `AUD2-DB-005`
- **Goal**: Patch all remaining soft-delete leak sites directly in query filters, introduce feature-flagged (`ENABLE_SOFT_DELETE_HOOKS=true`) opt-out Mongoose query and aggregation hooks in `backend/utils/softDeletePlugin.js`, and safeguard historical `.populate()` references, upsert-revive flows, Recycle Bin restores, and backup exports so hooks can be safely enabled in preview/production and made unconditional after 7 days of clean operation.

---

## User Review Required

> [!IMPORTANT]
> **Feature-Flag Rollout (`ENABLE_SOFT_DELETE_HOOKS`)**:
> - The 5 remaining explicit leak sites (`payrollService.js`, `taxSimulationService.js`, `admin.js`, `cardPaymentBridge.js`, `seedTaxAndInsurance.js`; `export.js` was already patched in `A2-1b`) are patched **unconditionally** so soft-deleted records stop leaking immediately upon deploy even while `ENABLE_SOFT_DELETE_HOOKS` is unset/`false`.
> - The systemic Mongoose hooks in `softDeletePlugin.js` are gated behind `process.env.ENABLE_SOFT_DELETE_HOOKS === 'true'` (evaluated dynamically per query/aggregation). After 7 days of clean preview/production operation with zero query regressions, a follow-up cleanup removes the flag and makes the hooks unconditional.

> [!NOTE]
> **Verified Codebase Invariants**:
> - **Unique Indexes**: All 4 soft-deletable models with unique indexes (`Budget`, `Category`, `DebtPayoffPlan`, `Paycheck`) already declare `partialFilterExpression: { deletedAt: null }`. (`RebalancingTarget` and `ForexRateHistory` do not use `softDeletePlugin`.)
> - **Backup Exports**: `backend/utils/backupExporter.js` queries raw MongoDB collections via `mongoose.connection.db.collection(collName).find(filter)`, which bypasses Mongoose hooks and preserves Recycle Bin / soft-deleted documents automatically.
> - **Aggregations**: Repo-wide audit confirmed 25 `.aggregate(` calls and `0` `$lookup` stages; none use `$geoNear`/`$indexStats`, though the hook explicitly handles `$geoNear`/`$indexStats`/`$search` stage-0 ordering defensively.

---

## Proposed Changes

### Component 1: Patch All Remaining Explicit Leak Sites (`AUD2-DB-005`)

#### [MODIFY] `backend/services/payrollService.js`
- In `resolveInsuranceConfig` (lines 97–98): add `deletedAt: null` to both `SocialInsurance.findOne` queries:
  - `SocialInsurance.findOne({ year: targetYear, isActive: true, user: null, deletedAt: null })`
  - `SocialInsurance.findOne({ isActive: true, user: null, deletedAt: null }).sort({ year: -1 })`

#### [MODIFY] `backend/services/taxSimulationService.js`
- At lines 49 and 51: add `user: null, deletedAt: null` to both `SocialInsurance.findOne` queries so soft-deleted or user-scoped social insurance records never leak into global statutory tax simulation:
  - `SocialInsurance.findOne({ year: targetYear, isActive: true, user: null, deletedAt: null }).lean()`
  - `SocialInsurance.findOne({ isActive: true, user: null, deletedAt: null }).sort({ year: -1 }).lean()`

#### [MODIFY] `backend/routes/admin.js`
- Add `deletedAt: null` to all 4 `SocialInsurance` admin endpoints:
  - `GET /social-insurance` (line 362): `SocialInsurance.find({ user: null, deletedAt: null })`
  - `PUT /social-insurance/:id` (line 407): `SocialInsurance.findOne({ _id: id, user: null, deletedAt: null })`
  - `DELETE /social-insurance/:id` (line 433): `SocialInsurance.findOneAndDelete({ _id: id, user: null, deletedAt: null })`
  - `PATCH /social-insurance/:id/toggle` (line 454): `SocialInsurance.findOne({ _id: id, user: null, deletedAt: null })`

#### [MODIFY] `backend/utils/cardPaymentBridge.js`
- In `createExpenditureFromCardTransaction` (line 30) and `createExpenditureFromCardPayment` (line 103):
  - Scope idempotency checks to `Expenditure.findOne({ _id: ..., user: userId, deletedAt: null })` so soft-deleted expenditures do not falsely satisfy idempotency.

#### [MODIFY] `backend/utils/seedTaxAndInsurance.js`
- At line 107: scope `SocialInsurance.findOne({ year: si.year, country: si.country, user: null, deletedAt: null })` so soft-deleted default configs are not treated as active.

*(Note: `backend/routes/export.js` lines 54 and 129 were already fixed with `deletedAt: null` in Phase `A2-1b`.)*

---

### Component 2: Feature-Flagged Opt-Out Hooks in `softDeletePlugin.js` & Env Validation

#### [MODIFY] `backend/utils/softDeletePlugin.js`
- Add dynamic feature-flag check:
  ```js
  const isSoftDeleteHooksEnabled = () => process.env.ENABLE_SOFT_DELETE_HOOKS === 'true';
  ```
- Add recursive `hasDeletedAtCondition(filter)` helper checking top-level `'deletedAt' in filter && filter.deletedAt !== undefined` and nested `$and` / `$or` / `$nor` branches so explicit `deletedAt` queries (`.onlyDeleted()`, `{ deletedAt: { $ne: null } }`, `POST /:id/restore`) are never overridden while `{ deletedAt: undefined }` still receives `deletedAt: null`.
- Add ergonomic query helper:
  ```js
  schema.query.withDeleted = function () {
    return this.setOptions({ includeDeleted: true });
  };
  ```
- Register opt-out query middleware on `/^(find|countDocuments|distinct)/` (covering `find`, `findOne`, `findOneAndUpdate`, `findOneAndDelete`, `findOneAndReplace`, `countDocuments`, `distinct`):
  ```js
  schema.pre(/^(find|countDocuments|distinct)/, function () {
    if (!isSoftDeleteHooksEnabled()) return;
    const opts = typeof this.getOptions === 'function' ? this.getOptions() : {};
    if (opts && opts.includeDeleted === true) return;
    const filter = typeof this.getFilter === 'function' ? this.getFilter() : {};
    if (hasDeletedAtCondition(filter)) return;
    this.where({ deletedAt: null });
  });
  ```
- Register opt-out aggregation middleware on `'aggregate'` (coalescing into an existing stage-0 `$match` when present instead of adding a duplicate `$match` stage):
  ```js
  const MUST_BE_FIRST_STAGES = new Set(['$geoNear', '$indexStats', '$search', '$searchMeta']);

  schema.pre('aggregate', function () {
    if (!isSoftDeleteHooksEnabled()) return;
    if (this.options && this.options.includeDeleted === true) return;
    const pipeline = this.pipeline();
    if (!Array.isArray(pipeline)) return;

    if (pipeline.length === 0) {
      pipeline.unshift({ $match: { deletedAt: null } });
      return;
    }

    const firstStage = pipeline[0];
    const firstKey = firstStage && typeof firstStage === 'object' ? Object.keys(firstStage)[0] : null;

    if (firstKey === '$match') {
      if (hasDeletedAtCondition(firstStage.$match)) return;
      firstStage.$match.deletedAt = null;
      return;
    }

    if (firstKey && MUST_BE_FIRST_STAGES.has(firstKey)) {
      const secondStage = pipeline[1];
      if (secondStage && secondStage.$match) {
        if (hasDeletedAtCondition(secondStage.$match)) return;
        secondStage.$match.deletedAt = null;
        return;
      }
      pipeline.splice(1, 0, { $match: { deletedAt: null } });
      return;
    }

    pipeline.unshift({ $match: { deletedAt: null } });
  });
  ```

#### [MODIFY] `backend/config/envValidator.js`
- Add optional `ENABLE_SOFT_DELETE_HOOKS: z.enum(['true', 'false']).optional()` to `envSchema`.

---

### Component 3: Historical `.populate()` & Upsert-Revive Safeguards

Ensure existing historical lookups and upsert-revive flows continue working seamlessly when `ENABLE_SOFT_DELETE_HOOKS=true`:

#### [MODIFY] `backend/routes/debtPayoff.js`
- At line 151: update `.populate('cards.cardId', 'name bank limit')` to `.populate({ path: 'cards.cardId', select: 'name bank limit', options: { includeDeleted: true } })` so historical payoff plans still resolve soft-deleted credit cards.

#### [MODIFY] `backend/routes/lendingLoans.js` & `backend/services/lendingService.js`
- At `lendingLoans.js:119, 165`: update `.populate('person', 'name note')` to `.populate({ path: 'person', select: 'name note', options: { includeDeleted: true } })`.
- At `lendingService.js:185`: update `.populate('person', 'name')` to `.populate({ path: 'person', select: 'name', options: { includeDeleted: true } })`.

#### [MODIFY] `backend/services/payrollService.js`
- At line 399 (`getPaycheckById`): update `.populate('salaryProfile', 'name components')` to `.populate({ path: 'salaryProfile', select: 'name components', options: { includeDeleted: true } })`.

#### [MODIFY] `backend/routes/socialInsurance.js`
- At line 37 (`POST /api/social-insurance`): pass `includeDeleted: true` in `SocialInsurance.findOneAndUpdate({ year, user: req.effectiveUserId }, { $set: { ..., deletedAt: null } }, { new: true, upsert: true, setDefaultsOnInsert: true, includeDeleted: true })` so re-submitting a soft-deleted year revives it cleanly instead of inserting a duplicate document.

---

### Component 4: Tests & Documentation

#### [NEW] `backend/tests/unit/softDeletePlugin.test.js`
- Unit tests (with in-memory MongoDB or Mongoose queries) verifying:
  - Hooks are a no-op when `ENABLE_SOFT_DELETE_HOOKS` is unset or `'false'`.
  - With `ENABLE_SOFT_DELETE_HOOKS='true'`:
    - `find`, `findOne`, `countDocuments`, `distinct`, and `findOneAndUpdate` exclude soft-deleted docs automatically.
    - Explicit `{ deletedAt: { $ne: null } }`, `.onlyDeleted()`, `.withDeleted()`, and `.setOptions({ includeDeleted: true })` bypass the filter.
    - `aggregate()` prepends `{ $match: { deletedAt: null } }`, respects `.option({ includeDeleted: true })`, skips if stage 0 `$match` already specifies `deletedAt`, and inserts at index `1` when stage 0 is `$geoNear` or `$indexStats`.

#### [NEW] `backend/tests/integration/softDeleteHardening.test.js`
- Integration tests verifying:
  - All 5 newly patched leak sites (`payrollService`, `taxSimulationService`, `admin.js`, `cardPaymentBridge`, `seedTaxAndInsurance`) exclude soft-deleted docs with `ENABLE_SOFT_DELETE_HOOKS='false'` AND `'true'`.
  - With `ENABLE_SOFT_DELETE_HOOKS='true'`:
    - Historical `.populate()` on `Loan.person`, `DebtPayoffPlan.cards.cardId`, and `Paycheck.salaryProfile` still resolves soft-deleted referenced documents.
    - `POST /api/social-insurance` revives a soft-deleted year cleanly without creating duplicates.
    - `backupExporter.buildEjsonBackup()` preserves soft-deleted records.
    - Recycle Bin listing (`deletedAt: { $ne: null }`) and `POST /:id/restore` succeed.

#### [MODIFY] `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`
- Document Phase `A2-1c` changes and verification results under `## [Unreleased]` and in the execution log.

---

## Verification Plan

### Automated Tests
1. **Backend ESLint 9 (`--max-warnings=0`)**:
   ```powershell
   Set-Location d:\Projects\FinStat\backend
   npx eslint --max-warnings=0 utils/softDeletePlugin.js utils/cardPaymentBridge.js utils/seedTaxAndInsurance.js config/envValidator.js services/payrollService.js services/taxSimulationService.js services/lendingService.js routes/admin.js routes/debtPayoff.js routes/lendingLoans.js routes/socialInsurance.js tests/unit/softDeletePlugin.test.js tests/integration/softDeleteHardening.test.js
   ```
2. **Backend Jest with `ENABLE_SOFT_DELETE_HOOKS=true` (`--runInBand`)**:
   ```powershell
   Set-Location d:\Projects\FinStat\backend
   $env:NODE_ENV="test"
   $env:ENABLE_SOFT_DELETE_HOOKS="true"
   npx jest --runInBand tests/unit/softDeletePlugin.test.js tests/integration/softDeleteHardening.test.js tests/integration/softDeleteRecoveryApi.test.js tests/integration/dataIntegrityAndSoftDelete.test.js tests/integration/backupExportImport.test.js tests/unit/services/payrollService.test.js tests/integration/taxSimulationApi.test.js tests/integration/adminApi.test.js tests/integration/cardPaymentBridge.test.js tests/integration/lendingLoansApi.test.js tests/integration/debtPayoffOptimization.test.js tests/integration/paychecksApi.test.js tests/integration/portfolioApi.test.js tests/integration/reportsApi.test.js
   ```
3. **Regression Check with Flag Off (`ENABLE_SOFT_DELETE_HOOKS=false`)**:
   ```powershell
   $env:ENABLE_SOFT_DELETE_HOOKS="false"
   npx jest --runInBand tests/unit/softDeletePlugin.test.js tests/integration/softDeleteHardening.test.js
   ```

### Manual Verification
- Confirm preview/staging deployment boots cleanly with `ENABLE_SOFT_DELETE_HOOKS=true`, Recycle Bin lists soft-deleted items and restores them, and backups retain soft-deleted records.
- After 7 days of clean production operation with `ENABLE_SOFT_DELETE_HOOKS=true`, remove the flag in a follow-up cleanup PR.
