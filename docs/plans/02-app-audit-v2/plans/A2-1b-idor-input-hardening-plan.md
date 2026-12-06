# Phase `A2-1b` Implementation Plan — IDOR Normalization & Input Hardening

- **Branch**: `phase-a2-1b-idor-input-hardening`
- **Audit Scope**: `AUD2-SEC-004`, `AUD2-SEC-005`, `AUD2-SEC-007`, `AUD2-SEC-009`, `AUD2-DB-020`, `AUD2-BE-007`
- **Goal**: Eliminate cross-tenant `403` vs `404` IDOR existence oracles and non-atomic unscoped updates across all 9 affected modules, harden CSV/JSON export endpoints against tenant-scope bugs, soft-delete leaks, CSV Formula Injection (CWE-1236), and raw error leaks, fix RegExp injection and main-thread ReDoS in category/rule evaluation, unify client IP extraction on Express `req.ip`, and enforce `req.canModify` on portfolio cache invalidation.

---

## User Review Required

> [!IMPORTANT]
> **Intentional HTTP Status Normalization (`403` → `404`)**:
> Cross-tenant requests to update or delete another user's record across the 9 affected modules (`payrollService`, `ledgerService`, `budgets`, `categorizationRules`, `corporateActions`, `currency`, `mutualFundTrades`, `recurringSuggestions`, `admin`) will now return **`404 Not Found`** instead of `403 Forbidden`, eliminating ObjectId existence oracles. Viewer read-only blocks (`!req.canModify`) remain **`403 Forbidden`**. Two existing integration tests (`paychecksApi.test.js:481,491` and `roleHierarchy.test.js:389-396`) assert the old `403` oracle behavior and will be updated in the same PR.

> [!NOTE]
> **CSV Formula Neutralization Behavior**:
> `escapeCsvValue()` in `backend/routes/export.js` will prefix non-numeric, non-`Date` values whose string representation matches `/^\s*[=+\-@\t\r\n]/` with a leading single quote (`'`) to prevent Excel/Sheets formula execution (CWE-1236), while preserving actual numeric primitives (`typeof val === 'number'`, e.g., negative balances `-150.50`) unprefixed so spreadsheets retain numeric types.

---

## Proposed Changes

### Component 1: 9-Module Multi-Tenant IDOR Normalization & Atomic Tenant Updates (`AUD2-SEC-004`, `AUD2-DB-020`)

Normalize every single-record mutation query to include `{ _id: id, user: effectiveUserId, deletedAt: null }` atomically and throw `NotFoundError` (`404`) on miss — removing all secondary `if (doc.user.toString() !== ...) throw new ForbiddenError(...)` existence oracles and unscoped `findByIdAndUpdate(id, ...)` calls.

#### [MODIFY] `backend/services/payrollService.js`
- In `updatePaycheck` (lines 418–501):
  - Scope initial lookup to `Paycheck.findOne({ _id: id, user: userId, deletedAt: null })` and remove the `403` ownership check.
  - Replace `Paycheck.findByIdAndUpdate(id, ...)` with atomic `const updatedPaycheck = await Paycheck.findOneAndUpdate({ _id: id, user: userId, deletedAt: null }, { $set: updateData }, { new: true, runValidators: true, session: session || undefined })`, throwing `NotFoundError('Paycheck not found')` if `null` (`updateData` is built from Zod-validated flat fields).
  - Return the updated paycheck captured inside the transaction (or re-read with `.session(session)` *inside* `executeInTransaction`) and remove the trailing out-of-transaction `Paycheck.findById(id)` so there is zero `MongoExpiredSessionError` risk.
- In `deletePaycheck` (lines 514–520):
  - Scope lookup to `Paycheck.findOne({ _id: id, user: userId, deletedAt: null })` and remove the `403` ownership check.

#### [MODIFY] `backend/services/ledgerService.js`
- Verified zero `findById` / `findByIdAndUpdate` calls exist in `ledgerService.js`.
- In `updateExpenditure` (lines 665–671):
  - Scope lookup to `Expenditure.findOne({ _id: id, user: userId, deletedAt: null })` and remove the `403` ownership check.
- In `deleteExpenditure` (lines 826–832):
  - Scope lookup to `Expenditure.findOne({ _id: id, user: userId, deletedAt: null })` and remove the `403` ownership check.

#### [MODIFY] `backend/routes/budgets.js`
- In `PUT /:id` (lines 137–148) and `DELETE /:id` (lines 193–204):
  - Scope `Budget.findOne` to `{ _id: id, user: req.effectiveUserId, deletedAt: null }` and remove the `403` ownership check.

#### [MODIFY] `backend/routes/categorizationRules.js`
- In `PUT /:id` (lines 118–129) and `DELETE /:id` (lines 150–161):
  - Scope `CategorizationRule.findOne` to `{ _id: id, user: req.effectiveUserId, deletedAt: null }` and remove the `403` ownership check.

#### [MODIFY] `backend/routes/corporateActions.js`
- In `DELETE /:id` (lines 91–97):
  - Scope `CorporateAction.findOne` to `{ _id: id, user: req.effectiveUserId, deletedAt: null }` and remove the `403` ownership check.

#### [MODIFY] `backend/routes/currency.js`
- In `PUT /:id` (lines 207–228):
  - Scope initial lookup to `Currency.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null })` and remove the `403` ownership check.
  - Fix `AUD2-DB-020`: replace unscoped `Currency.findByIdAndUpdate(id, updateData, ...)` with atomic `Currency.findOneAndUpdate({ _id: id, user: req.effectiveUserId, deletedAt: null }, { $set: updateData }, { new: true, runValidators: true })`, throwing `NotFoundError('Currency not found')` if `null`.
- In `DELETE /:id` (lines 261–267):
  - Scope lookup to `Currency.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null })` and remove the `403` ownership check.

#### [MODIFY] `backend/routes/mutualFundTrades.js`
- In `PUT /:id` (lines 214–234):
  - Scope initial lookup to `MutualFundTrade.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null })` and remove the `403` ownership check.
  - Fix `AUD2-DB-020`: replace unscoped `MutualFundTrade.findByIdAndUpdate(id, updateData, ...)` with atomic `MutualFundTrade.findOneAndUpdate({ _id: id, user: req.effectiveUserId, deletedAt: null }, { $set: updateData }, { new: true, runValidators: true })`, throwing `NotFoundError('Trade not found')` if `null`.
- In `DELETE /:id` (lines 252–258):
  - Scope lookup to `MutualFundTrade.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null })` and remove the `403` ownership check.

#### [MODIFY] `backend/routes/recurringSuggestions.js`
- In `POST /:id/accept` (lines 78–89) and `POST /:id/reject` (lines 133–144):
  - Scope `RecurringSuggestion.findOne` to `{ _id: id, user: req.effectiveUserId, deletedAt: null }` and remove the `403` ownership check.

#### [MODIFY] `backend/routes/admin.js`
- In `DELETE /users/:id` (lines 181–218):
  - For `manager`: atomically delete via `User.findOneAndDelete({ _id: id, role: 'viewer', managedBy: req.user.id })` and throw `NotFoundError('Viewer not found')` if `null` — removing the secondary `User.findById(id)` existence probe (`403` vs `404` oracle), while preserving `RefreshToken.deleteMany({ userId: id })` and `logAudit(...)` post-deletion.
  - For `admin`: keep self-deletion guard (`400 BadRequestError`) and atomically delete via `User.findOneAndDelete({ _id: id })`, throwing `NotFoundError('User not found')` if `null`.
  - *(Verified via `ForbiddenError` grep across all 6 route files that no sibling `GET /:id` or other routes contain cross-tenant `403` existence oracles.)*

---

### Component 2: Data Export Hardening (`AUD2-SEC-005`)

#### [NEW] `backend/validationSchemas/exportSchemas.js`
- Define Zod query validation schemas covering every existing query parameter on all 3 export routes:
  - Helper `isoDateString`: `z.string().trim().regex(/^\d{4}-\d{2}-\d{2}(T.*)?$/, 'Invalid ISO date format')` refined with strict calendar round-trip validation (`const d = new Date(v); !Number.isNaN(d.getTime())` and for `YYYY-MM-DD` verifying `d.toISOString().startsWith(v.slice(0, 10))` so `"2025-02-31"` and `"test 1"` are rejected).
  - `exportExpendituresQuerySchema`: `format: z.enum(['json', 'csv']).optional().default('json')`, optional `startDate`, `endDate` (`isoDateString`, refining `if (data.startDate && data.endDate) return Date.parse(data.startDate) <= Date.parse(data.endDate); return true;` so single-ended ranges are allowed), optional trimmed `category` (max 100 chars).
  - `exportTradesQuerySchema`: `format: z.enum(['json', 'csv']).optional().default('json')`, optional `startDate`, `endDate` (`isoDateString`, guarded numeric `Date.parse` range refinement), optional trimmed `ticker` / `stockCode` (max 32 chars).
  - `exportFinancialLedgerQuerySchema`: `format: z.enum(['csv']).optional().default('csv')`, optional coerced integer `year`, `startYear`, `endYear` in `[1970, 2100]` (refining `if (data.startYear !== undefined && data.endYear !== undefined) return data.startYear <= data.endYear; return true;`).

#### [MODIFY] `backend/routes/export.js`
- **Tenant & Soft-Delete Scope**:
  - Replace `req.user.id` with `req.effectiveUserId || req.user.id` in `/expenditures` and `/trades` (consistent with `/financial-ledger`, fixing viewer/delegated exports).
  - Add `deletedAt: null` to `query` in both `/expenditures` and `/trades`.
- **CSV Formula Injection Neutralization (CWE-1236)**:
  - Attach `router.escapeCsvValue = escapeCsvValue` (preserving `module.exports = router` for Express) with formula sanitization covering leading whitespace and `\n`, and ensure numeric export columns are passed as raw numbers (not `.toFixed(2)` strings):
    ```js
    const FORMULA_TRIGGER_REGEX = /^\s*[=+\-@\t\r\n]/;
    function escapeCsvValue(val) {
      if (val === null || val === undefined) return '';
      if (val instanceof Date) return val.toISOString();
      let str = String(val);
      if (typeof val !== 'number' && FORMULA_TRIGGER_REGEX.test(str)) {
        str = `'${str}`;
      }
      if (str.includes(',') || str.includes('\n') || str.includes('\r') || str.includes('"')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    }
    ```
- **Validation & Centralized Error Handling**:
  - Mount `validate({ query: ... })` and read validated query parameters via `getValidated(req, 'query')` (matching `requestHelpers.js` so Zod defaults, trims, and numeric coercions apply).
  - Wrap all 3 handlers in `asyncHandler`, while retaining an explicit `try/catch` around the streaming phase: if an error occurs before `res.headersSent`, re-throw so `errorHandler` formats it cleanly (eliminating raw `err.message` 500 leaks); if an error occurs mid-stream (`res.headersSent === true`), log via `logger.error({ requestId: req.requestId, method: req.method, path: req.originalUrl, err }, 'Export stream failed')` and call `res.end()`.
  - Preserve `{ success: false, error: msg, message: msg }` on `400` row-limit responses so existing `exportRateLimiting.test.js` assertions remain green.

---

### Component 3: RegExp / ReDoS Protection, Shared Client IP & Portfolio Cache RBAC (`AUD2-SEC-007`, `AUD2-SEC-009`, `AUD2-BE-007`)

#### [MODIFY] `backend/utils/requestHelpers.js`
- Add and export shared `getClientIp(req)`:
  ```js
  const getClientIp = (req) => req?.ip || req?.socket?.remoteAddress || 'unknown';
  ```
  *(Honors Express `app.set('trust proxy', 1)` instead of trusting client-spoofable leftmost `x-forwarded-for` headers.)*

#### [MODIFY] `backend/routes/auth.js`, `backend/routes/users.js`, `backend/routes/admin.js`, `backend/routes/backup.js`
- Delete all 4 copy-pasted local `getClientIp` functions and import `{ getClientIp }` from `../utils/requestHelpers` (verified via repo-wide grep that no other `backend/` source files parse `x-forwarded-for`).

#### [MODIFY] `backend/routes/categories.js`
- Import `{ getValidated, escapeRegex }` from `../utils/requestHelpers`.
- At line 82 (`POST /api/categories`), replace `new RegExp(\`^${trimmedName}$\`, 'i')` with `new RegExp(\`^${escapeRegex(trimmedName)}$\`, 'i')` so category names containing regex metacharacters (`C++`, `Food (Home)`, `Bills [Monthly]`) never throw a `500 SyntaxError` or match unintended categories (verified `categories.js` only defines `GET /`, `POST /`, and `DELETE /:id` — no `PUT /:id`).

#### [MODIFY] `backend/utils/ruleEngine.js`
- Move `const vm = require('vm');` and `testRegexWithTimeout` above `matchesRule` (preserving its existing `'i'` default flag via `testRegexWithTimeout(pattern, sampleText, timeoutMs = 100, flags = 'i')` and pre-compiling a shared `vm.Script('result = new RegExp(pattern, flags).test(str);')` to reduce per-call overhead).
- In `matchesRule()` (`case 'regex'`, lines 24–31):
  - Reject patterns exceeding `500` chars cleanly (`if (val.length > 500) return false;`).
  - Delegate execution to `testRegexWithTimeout(val, str, 50, 'i')` instead of running `new RegExp(val, 'i').test(str)` on the main event loop, closing the ReDoS vector in `evaluateRules()` while preserving case-insensitive matching.

#### [MODIFY] `backend/routes/portfolio.js`
- In `POST /api/portfolio/clear-cache` (line 79, already wrapped in `asyncHandler`):
  - Add `if (!req.canModify) { throw new ForbiddenError('Viewers have read-only access'); }` (importing `ForbiddenError` from `../utils/errors`).

---

### Component 4: Tests & Documentation

#### [MODIFY] Existing Test Suites
- `backend/tests/integration/paychecksApi.test.js` (lines 481–492): Update cross-tenant paycheck update/delete assertions from `403` / `User not authorized` to `404` / `Paycheck not found`.
- `backend/tests/integration/roleHierarchy.test.js` (lines 389–396): Update Manager cross-tenant delete assertion from `403` / `You can only delete your own viewers` to `404` / `Viewer not found`.
- `backend/tests/unit/services/payrollService.test.js` (lines 341–343, 365–367): Update cross-tenant `updatePaycheck` / `deletePaycheck` assertions from `ForbiddenError` to `NotFoundError`.
- `backend/tests/unit/services/ledgerService.test.js` (lines 498–500, 526–528): Update cross-tenant `updateExpenditure` / `deleteExpenditure` assertions from `ForbiddenError` to `NotFoundError`.

#### [NEW] `backend/tests/unit/inputAndExportHardening.test.js`
- Unit tests covering:
  - `escapeCsvValue`: neutralizes `=`, `+`, `-`, `@`, `\t`, `\r` string payloads with `'`, preserves negative numeric primitives (`-123.45`), escapes embedded quotes/commas/newlines.
  - `exportSchemas`: validates valid ranges/formats, rejects invalid dates, inverted date/year ranges, and unsupported formats.
  - `getClientIp`: returns `req.ip` and ignores spoofed `x-forwarded-for` headers.
  - `matchesRule` & `evaluateRules`: matches valid regexes and safely times out / returns `false` on catastrophic backtracking ReDoS patterns (`(a+)+$`) within the 100ms `vm` guard.

#### [NEW] `backend/tests/integration/idorAndExportHardening.test.js`
- Integration tests covering:
  - Cross-tenant `404` normalization across `paychecks`, `expenditures`, `budgets`, `categorization-rules`, `corporate-actions`, `currency`, `mutual-funds`, `recurring-suggestions`, and `admin` manager viewer deletion.
  - `GET /api/export/expenditures` & `GET /api/export/trades`: viewer uses `req.effectiveUserId` (sees parent's data), excludes soft-deleted records (`deletedAt != null`), sanitizes CSV formula cells, rejects invalid query params with `400`.
  - `POST /api/categories`: accepts regex metacharacters (`C++ (Work)`) without `500` and still enforces case-insensitive uniqueness.
  - `POST /api/portfolio/clear-cache`: returns `403` for viewers and `200` for managers/admins.

#### [MODIFY] `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`
- Add Phase `A2-1b` release note under `## [Unreleased]` and append `A2-1b` execution & verification entry to `14-PHASE-EXECUTION-LOG.md`.

---

## Verification Plan

### Automated Tests
1. **Backend ESLint 9 (all touched & new files, `--max-warnings=0`)**:
   ```powershell
   Set-Location d:\Projects\FinStat\backend
   npx eslint --max-warnings=0 utils/requestHelpers.js utils/ruleEngine.js validationSchemas/exportSchemas.js services/payrollService.js services/ledgerService.js routes/budgets.js routes/categorizationRules.js routes/corporateActions.js routes/currency.js routes/mutualFundTrades.js routes/recurringSuggestions.js routes/admin.js routes/auth.js routes/users.js routes/backup.js routes/export.js routes/categories.js routes/portfolio.js tests/unit/inputAndExportHardening.test.js tests/unit/services/payrollService.test.js tests/unit/services/ledgerService.test.js tests/integration/idorAndExportHardening.test.js tests/integration/paychecksApi.test.js tests/integration/roleHierarchy.test.js
   ```
2. **Backend Jest Targeted Suites (`--runInBand`, covering all 9 IDOR modules, exports, rules, categories, portfolio & services)**:
   ```powershell
   Set-Location d:\Projects\FinStat\backend
   $env:NODE_ENV="test"
   npx jest --runInBand tests/unit/inputAndExportHardening.test.js tests/unit/ruleEngine.test.js tests/unit/ruleEngineSecurity.test.js tests/unit/services/payrollService.test.js tests/unit/services/ledgerService.test.js tests/integration/idorAndExportHardening.test.js tests/integration/paychecksApi.test.js tests/integration/roleHierarchy.test.js tests/integration/adminApi.test.js tests/integration/budgetsApi.test.js tests/integration/corporateActionsApi.test.js tests/integration/mutualFundApi.test.js tests/integration/recurringSuggestionsApi.test.js tests/integration/expenditureApi.test.js tests/integration/expenditureLedger.test.js tests/integration/deferredIDORDefense.test.js tests/integration/exportRateLimiting.test.js tests/integration/exportStreamingBehavior.test.js tests/integration/categoriesApi.test.js tests/integration/categorizationRulesApi.test.js tests/integration/currencyApi.test.js tests/integration/portfolioApi.test.js
   ```

### Manual Verification
- Trigger a CSV export from `/api/export/expenditures?format=csv` containing a description like `=1+1` and confirm the downloaded CSV prefixes it with `'=1+1` while keeping numeric columns numeric.
- Verify no frontend changes are required for `A2-1b` (pure backend hardening; existing UI error handling already displays `404`/`403` messages cleanly).
