# Governed Implementation Plan — Phase `A2-8b-1`: Multi-Facet Expenditure Search & CSV/XLSX Statement Import (`FEAT2-005`)

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-8b-1` — Multi-Facet Expenditure Search/Filters & CSV/XLSX Statement Import Wizard (`FEAT2-005`) |
| Issue / ticket | `FEAT2-005` (`docs/plans/02-app-audit-v2/11-PRODUCT-GAPS-AND-FEATURE-ROADMAP.md:17`, `13-IMPLEMENTATION-ROADMAP.md:199`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it adds two new backend endpoints (`POST /api/expenditures/import/preview` and `POST /api/expenditures/import/commit`), extends `GET /api/expenditures` query validation & MongoDB filtering, executes multi-document transactional writes (`executeInTransaction()` + `acquireUserLedgerLock()`), and adds a multi-facet filter bar + CSV/XLSX import wizard modal to `ExpenditureLogPage.js`. Checked T3 exclusions: zero auth/RBAC/crypto changes, zero DB schema migrations, zero breaking API changes, and zero new npm dependencies; two-way door revertible via single PR `git revert`. |
| Plan version | `v0.2` |
| Date | `2026-12-12` |
| Status | `Completed` (merged to `main`) |
| Author | Antigravity AI Agent |

**Change log**
| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| v0.1 | 2026-12-12 | Initial governed plan for Phase `A2-8b-1` (`FEAT2-005`) after Research Checkpoint confirmation | User confirmed Tier T2, split of `A2-8b` into `A2-8b-1` (`FEAT2-005`) & `A2-8b-2` (`FEAT2-006`), `<= 200` row commit cap, and dedupe heuristic | n/a |
| v0.2 | 2026-12-12 | Resolved external `/plan-review` round 1 findings (1 Blocker, 2 Major, 3 Minor): fixed same-day balance boundary (`date < earliestDate` vs `date >= earliestDate`), added pre-upload viewer `403` guard & cited `errorHandler.js:49-54` `MulterError` `413` mapping, specified `importCommitSchema`, amount/type normalization (`W`/`T` only), explicit `Expenditure` + `*InPiastres` fields for `insertMany`/`bulkWrite`, bounded ExcelJS scan (`200` valid / `2,000` max rows), clarified "Clear Filters" resetting `selectedType`, and expanded T2 & T3 | External review (`gemini-4-hydrogen`: `NOT READY`) | n/a (pre-approval) |

---

## 1. Summary

- **Problem / context:**
  1. `GET /api/expenditures` (`backend/services/ledgerService.js:117-148`, `backend/validationSchemas/expenditureSchemas.js:245-254`) only accepts `page`, `limit`, `isRecurring`, and a single overloaded `type` parameter, and `frontend/src/pages/expenditure/ExpenditureLogPage.js:75` only filters by `selectedType`. Users cannot search descriptions or filter by date range, category, payment method, or amount range.
  2. Users have no way to bulk-import bank or card statements (`.csv` / `.xlsx`) into FinStat, even though `csv-parser@^3.2.0`, `exceljs@^4.4.0`, and `multer@^2.5.0` are already installed in `backend/package.json:20-28` and `backend/utils/ruleEngine.js:71` (`evaluateRules`) already supports priority-ordered auto-categorization.
- **Goal:** Deliver full server-side multi-facet expenditure filtering (`search`, `startDate`, `endDate`, `category`, `paymentMethod`, `minAmount`, `maxAmount`) and a safe preview-deduplicate-commit CSV/XLSX statement import wizard wired to `ruleEngine.js` and ACID ledger propagation on branch `phase-a2-8b-1-expenditure-import`, with zero regressions to existing expenditure tests, `AGENTS.md` guardrails, or multi-tenant/viewer protections.
- **Non-goals:**
  - `FEAT2-006` (Historical `NetWorthSnapshot` & 30/90-Day Cash Flow Runway) — split into Phase `A2-8b-2` (`R5 Won't`).
  - `FEAT2-007..011` (Lending/RE bridges, Due-Date Notifications, Print Stylesheets, `Ctrl+K`, PWA Phase 1) — belong to Phase `A2-8c` (`R6 Won't`).
  - Importing > 200 rows in a single commit request (explicitly capped at `200` rows per commit to stay safely inside MongoDB transaction & Vercel serverless timeouts) (`R7 Won't`).
  - Persisting uploaded statement files to disk/cloud object storage — files are parsed strictly in memory via `multer.memoryStorage()` (`5 MB` limit) and discarded immediately after preview (`R8 Won't`).
- **Reversibility:** **Two-way door.** Additive query parameters, additive `/import/preview` & `/import/commit` routes, and additive UI components; revertible in a single `git revert`.
- **Baseline and current behavior (cited):**
  - `backend/validationSchemas/expenditureSchemas.js:245-254`: `querySchema` extends `paginationQuerySchema` with `type` and `isRecurring` only.
  - `backend/services/ledgerService.js:117-148`: `listExpenditures()` filters only by `user`, `deletedAt: null`, `isRecurring`, and `type`.
  - `backend/utils/requestHelpers.js:19`: canonical `escapeRegex(str)` utility prevents ReDoS/regex injection.
  - `backend/utils/ruleEngine.js:71`: `evaluateRules(expenditure, rules)` returns `{ category, matchedRule } | null` with isolated `vm` timeout protection for regex rules.
  - `frontend/src/services/expenditureService.js:7-10`: `getExpenditures(page = 1, limit = 25, type, options = {})` builds query string with `page`, `limit`, `type` only.
  - `frontend/src/pages/expenditure/ExpenditureLogPage.js:75,173-188`: manages only `selectedType` state.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R1** | Shall (`FEAT2-005` Search) | `GET /api/expenditures` (`expenditureSchemas.js`, `ledgerService.listExpenditures`) shall accept optional, backward-compatible query filters `search` (max 100 chars, escaped via `escapeRegex`, case-insensitive match on `description` or `categories`), `startDate`, `endDate`, `category`, `paymentMethod` (`Bank`\|`Cash`\|`Prepaid`\|`Credit Card`), `minAmount`, and `maxAmount`, and enforce `minAmount <= maxAmount` and `startDate <= endDate` (`400` on invalid bounds). | Given existing expenditures for User A (and separate records for User B), When User A queries `GET /api/expenditures?search=carrefour&category=Groceries&paymentMethod=Bank&startDate=2026-01-01&endDate=2026-01-31&minAmount=100&maxAmount=500`, Then only User A's non-deleted matching expenditures are returned with accurate `total`/`totalPages`, metacharacters like `(test)` are safely escaped, and invalid ranges return HTTP `400`. | Must |
| **R2** | Story (`FEAT2-005` Filter UI) | As a FinStat user reviewing my spending log, I want a collapsible/responsive multi-facet filter bar on `ExpenditureLogPage.js` (description search, date range, category, payment method, min/max amount, plus a "Clear Filters" button) so that I can locate specific transactions quickly without scrolling through pages. | Given a user on `/expenditures`, When they enter a search query, pick a category/payment method/date/amount filter, and apply (or debounced search), Then `currentPage` resets to `1`, `getExpenditures()` passes all active filters, matching rows render (preserving existing `selectedType` tabs and D19 mobile cards), and clicking "Clear Filters" resets all facets to default. | Must |
| **R3** | Shall (`FEAT2-005` Import API) | The backend shall expose `POST /api/expenditures/import/preview` (`multipart/form-data`, `.csv` or `.xlsx`, `<= 5 MB`, in-memory `multer`) and `POST /api/expenditures/import/commit` (Zod-validated JSON array, `1..200` rows, `idempotency` middleware, `canModify` viewer guard): preview parses rows, normalizes dates/amounts/types, runs user's active `CategorizationRule`s via `ruleEngine.evaluateRules()`, and flags likely duplicates matching existing user expenditures on `(UTC YYYY-MM-DD date, rounded EGP amount, normalized lowercase description)`; commit inserts selected rows inside a single ACID `executeInTransaction()` with `acquireUserLedgerLock()` and chronological running-balance propagation. | Given a manager uploads a valid `.csv` or `.xlsx` statement to `/import/preview`, When preview runs, Then rows return with auto-suggested categories (`matchedRuleName`), `isDuplicate` boolean, and row-level parse warnings; When the manager submits `<= 200` rows to `/import/commit` with `Idempotency-Key`, Then all rows are atomically committed with accurate `runningBalances` (or rolled back on failure), viewers receive `403`, and `> 200` rows or non-CSV/XLSX files return `400`/`413`. | Must |
| **R4** | Story (`FEAT2-005` Import UI) | As a FinStat manager, I want an "Import Statement (CSV/XLSX)" modal wizard launched from `ExpenditureLogPage.js` (hidden for viewers via `ProtectedAction`) so that I can upload a bank/card statement, review auto-categorized rows, uncheck flagged duplicates or adjust categories, and commit the selected rows in one click. | Given a manager on `/expenditures`, When they click "Import CSV/XLSX", upload a statement, inspect the preview table (showing duplicate badges & editable category selects), and click "Import Selected", Then `POST /api/expenditures/import/commit` runs with a single-submit guard (`useSubmitGuard`) + `Idempotency-Key`, a success toast shows imported count, and the expenditure table + latest balances refresh automatically. | Must |
| **R5** | — | Historical `NetWorthSnapshot` & 30/90-Day Cash Flow Runway (`FEAT2-006`) | *(Split into Phase `A2-8b-2`)* | Won't (this release) |
| **R6** | — | Extended Capabilities (`FEAT2-007..011`) | *(Deferred to Phase `A2-8c`)* | Won't (this release) |
| **R7** | — | Single-commit import batches exceeding 200 rows | *(Capped at `<= 200` rows per commit for ACID & serverless safety)* | Won't (this release) |
| **R8** | — | Persistent file storage for uploaded bank statements | *(Strictly in-memory parsing via `multer.memoryStorage()`)* | Won't (this release) |

### Non-Functional Requirements (NFRs)
- **NFR1 (Security & Multi-Tenant Isolation):** `search` uses `escapeRegex()` (max 100 chars, zero ReDoS); `import/preview` and `import/commit` strictly scope queries/inserts to `req.effectiveUserId`, enforce `req.canModify` (`403` for viewers), reject non-CSV/XLSX uploads (`400`) and files `> 5 MB` (`413`), and trim/cap imported descriptions at 500 chars.
- **NFR2 (ACID Atomicity & Balance Integrity):** `import/commit` runs inside `executeInTransaction()` with `acquireUserLedgerLock(userId, session)` and updates chronological running balances across both imported rows and any subsequent existing ledger rows, verified on real `MongoMemoryReplSet` (`testDbReplSet.js`).
- **NFR3 (Design System & Accessibility):** All new UI (`StatementImportModal.js` & CSS, filter bar in `ExpenditureLogPage.js` & `Expenditure.css`) uses `var(--fs-*)` tokens (0 raw hex/named colors, 0 `!important`), preserves all existing `data-testid`/`aria-label` attributes (`testid-guard.js`), passes `lint-tones.js`, `lint-ratchet.js`, `tokens.js --check`, and `jest-axe` (`expectNoA11yViolations`).

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**
| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | Bank/card statements vary in column headers (`Date`/`Transaction Date`, `Description`/`Details`/`Merchant`/`Narration`, `Amount`/`Debit`/`Credit`/`Value`, optional `Type`/`Payment Method`/`Category`); a flexible case-insensitive header mapper covering these common aliases handles standard Egyptian & international CSV/XLSX statements cleanly. | Uploaded file lacks recognizable date or amount columns. | Return clear `400` error naming required columns (`Date`, `Amount`, `Description`) and unit-test flexible + missing-column CSV & XLSX buffers. | 2026-12-12 | Agent |
| **A2** | `apiClient.post()` already supports `FormData` bodies (added in Phase `A2-6a` for `backupService.js`) without manually setting `Content-Type: multipart/form-data`, so uploading CSV/XLSX from `expenditureService.js` works cleanly via `apiClient.post()`. | `apiClient.post()` forces `application/json` on `FormData`. | Inspect `apiClient.js` `FormData` branch + verify in `StatementImportModal.test.js`. | 2026-12-12 | Agent |
| **A3** | Existing `ledgerService` balance-propagation helper can be reused (or called chronologically inside one `executeInTransaction()`) for batch-imported expenditures without introducing N×M transaction timeouts for `<= 200` rows. | Propagating 200 rows individually inside one transaction exceeds MongoDB lock/time limits. | Implement chronological single-pass balance computation in `statementImportService.js` (compute running balances across merged sorted timeline, `insertMany` + single `bulkWrite` for subsequent shifted rows) and benchmark/verify in real RS integration test. | 2026-12-12 | Agent |

**Constraints**
- Zero new npm dependencies (`csv-parser`, `exceljs`, `multer` already installed in `backend/package.json`).
- Backend: thin Express routes + pure domain service (`backend/services/statementImportService.js`) + Zod validation (`backend/validationSchemas/expenditureSchemas.js`) + structured `pino` logging (zero runtime `console.*`).
- Frontend: `AGENTS.md` guardrails (`tokens.js`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js`), D19 mobile responsiveness (`<= 768px`), and `useSubmitGuard` double-submit protection on commit.

**Dependencies**
- `backend/utils/requestHelpers.js` (`escapeRegex`), `backend/utils/ruleEngine.js` (`evaluateRules`), `backend/utils/ledgerHelpers.js` (`executeInTransaction`, `acquireUserLedgerLock`, `toPiastres`), `backend/models/CategorizationRule.js`, `backend/models/Expenditure.js`.
- `frontend/src/hooks/useSubmitGuard.js`, `frontend/src/services/apiClient.js`, `frontend/src/constants/categories.js`.

**Open Questions**
- None (Tier T2, split into `A2-8b-1` & `A2-8b-2`, 200-row cap, and dedupe heuristic confirmed by user at Research Checkpoint).

---

## 4. Technical Design

### 4.1 Multi-Facet Expenditure Search & Filters (`R1`, `R2`)
- **`backend/validationSchemas/expenditureSchemas.js`:**
  - Extend `querySchema` with:
    - `search`: optional string, trimmed, max `100` chars (sanitized via `sanitizeQueryParam`).
    - `startDate`: optional ISO/date string (`dateStringSchema.optional()`).
    - `endDate`: optional ISO/date string (`dateStringSchema.optional()`).
    - `category`: optional string, trimmed, max `100` chars.
    - `paymentMethod`: optional `z.enum(['Bank', 'Cash', 'Prepaid', 'Credit Card'])`.
    - `minAmount`: optional coerced non-negative number.
    - `maxAmount`: optional coerced non-negative number.
  - Add `.superRefine()` checking `startDate <= endDate` and `minAmount <= maxAmount`.
- **`backend/services/ledgerService.js` (`listExpenditures`):**
  - Keep existing `type` and `isRecurring` behavior 100% backward-compatible.
  - Apply `search`: `const safe = escapeRegex(query.search.slice(0, 100)); mongoQuery.$or = [{ description: { $regex: safe, $options: 'i' } }, { categories: { $regex: safe, $options: 'i' } }];`.
  - Apply `startDate` / `endDate`: inclusive UTC day bounds (`00:00:00.000Z` to `23:59:59.999Z`) on `mongoQuery.date`.
  - Apply `category`: `mongoQuery.categories = query.category`.
  - Apply `paymentMethod`: `mongoQuery.paymentMethod = query.paymentMethod`.
  - Apply `minAmount` / `maxAmount`: `mongoQuery.transactionValue = { $gte, $lte }`.
- **`frontend/src/services/expenditureService.js`:**
  - Extend `getExpenditures(page = 1, limit = 25, typeOrFilters, options = {})` backward-compatibly: if `typeOrFilters` is a string, pass `type=...`; if it is an object `{ type, search, startDate, endDate, category, paymentMethod, minAmount, maxAmount }`, serialize all non-empty params via `URLSearchParams`.
  - Add `previewStatementImport(formData, options)` (`POST /api/expenditures/import/preview`) and `commitStatementImport(rows, options)` (`POST /api/expenditures/import/commit`).
- **`frontend/src/pages/expenditure/ExpenditureLogPage.js` & `Expenditure.css`:**
  - Add a responsive multi-facet filter bar (`data-testid="expenditure-filter-bar"`): text search input (debounced 300ms), category select, payment method select, start/end date inputs, min/max amount inputs, and "Clear Filters" button (shown/enabled when any filter or `selectedType !== 'all'` is active; clicking resets all new facets AND `selectedType` to `'all'` and `currentPage` to `1`). Resets `currentPage` to `1` on any filter change.
  - Add an "Import CSV / XLSX" button wrapped in `<ProtectedAction hide={true}>` launching `StatementImportModal`.

### 4.2 CSV/XLSX Statement Import Wizard (`R3`, `R4`)
- **`backend/validationSchemas/expenditureSchemas.js` (`importCommitSchema`):**
  - Strictly validates `{ rows: z.array(importRowSchema).min(1).max(200) }` where each `importRowSchema` is `.strict()` with: `date` (`dateStringSchema`), `description` (`z.string().trim().min(1).max(500)`), `transactionValue` (`z.number().positive()`), `transactionType` (`z.enum(['W', 'T']).default('W')`), `paymentMethod` (`z.enum(['Bank', 'Cash', 'Prepaid', 'Credit Card']).default('Bank')`), and `category` (`z.string().trim().min(1).max(100).default('Other')`).
- **`backend/services/statementImportService.js` (NEW):**
  - `parseStatementBuffer(buffer, originalname, mimetype)`:
    - Validates extension (`.csv` or `.xlsx`) and non-empty buffer.
    - For `.csv`: streams buffer through `csv-parser`.
    - For `.xlsx`: loads buffer via `ExcelJS.Workbook().xlsx.load(buffer)` and iterates rows of the first worksheet, **halting early once `200` valid rows or `2,000` scanned rows are reached** so sparse sheets with trailing formatted rows cannot exhaust CPU/memory.
    - Maps flexible headers case-insensitively (`date`/`transaction date`/`posting date`; `description`/`details`/`merchant`/`narration`/`memo`; `amount`/`value`/`transaction value`/`debit`/`credit`; optional `payment method`/`account`; optional `category`; optional `type`).
    - **Amount & Type Normalization (`W` / `T` only):**
      - Split `Debit` / `Credit` columns: positive `Debit > 0` → `{ transactionType: 'W', transactionValue: Math.abs(debit) }`; positive `Credit > 0` → `{ transactionType: 'T', transactionValue: Math.abs(credit) }`.
      - Single `Amount` column: if an explicit `Type` column matches credit/deposit/top-up (`'T'`, `'credit'`, `'cr'`, `'deposit'`, `'topup'`), use `'T'` with `Math.abs(amount)`; if `amount < 0`, use `'W'` with `Math.abs(amount)`; if `amount > 0` with no type column, default to `'W'` (bank/card expense convention) with `Math.abs(amount)`. Zero or non-finite amounts are skipped/flagged invalid.
    - Caps parsed preview at `200` rows (returns `truncated: true` if file had `> 200` rows). Rejects with `400` if required columns (`date` and `amount`/`debit`/`credit`) are missing or 0 valid rows exist.
  - `previewStatementImport({ userId, buffer, originalname, mimetype })`:
    - Parses rows, loads user's active `CategorizationRule`s (`CategorizationRule.find({ user: userId, isActive: true }).lean()`), and runs `evaluateRules(row, rules)` on each row (defaulting to `'Other'` if no rule & no CSV category).
    - Loads user's existing non-deleted expenditures within the parsed `[minDate - 1d, maxDate + 1d]` window (`.select('date transactionValue description').lean()`) and flags `isDuplicate: true` when `(UTC YYYY-MM-DD date === existingDate && Math.abs(amount - existingAmount) < 0.01 && normalizedDesc === existingNormalizedDesc)`.
    - Returns `{ rows, summary: { totalParsed, validCount, duplicateCount, autoCategorizedCount, truncated } }`.
  - `commitStatementImport({ userId, rows, canModify, onBeforeCommit })`:
    - Enforces `canModify` (`403` for viewers) and `1 <= rows.length <= 200`.
    - Runs inside `executeInTransaction()` with `acquireUserLedgerLock(userId, session)`:
      1. Normalizes incoming dates to `Date` and sorts incoming rows chronologically by `date` ascending; records `earliestDate = sortedRows[0].date`.
      2. **Zero-Overlap Starting Balance Query:** Queries the single latest existing non-deleted expenditure **strictly before** `earliestDate` (`{ user: userId, deletedAt: null, date: { $lt: earliestDate } }`, sorted `{ date: -1, _id: -1 }`) to get starting `{ bank, cash, prepaid }` balances (or `{ 0, 0, 0 }` if none).
      3. **Disjoint Merge Boundary:** Fetches all existing non-deleted expenditures **at or after** `earliestDate` (`{ user: userId, deletedAt: null, date: { $gte: earliestDate } }`, sorted `{ date: 1, _id: 1 }`). Because Step 2 is strictly `< earliestDate` and Step 3 is `>= earliestDate`, existing same-day records are never double-counted.
      4. Merges existing and new rows in deterministic chronological order (`date` asc, existing before new on equal timestamp, `_id` asc), and computes exact running balances (`W` subtracts from `Bank`/`Cash`/`Prepaid`, `T` adds, `Credit Card` leaves cash/bank balances unchanged) in a single O(N) pass.
      5. **Explicit `Expenditure` & `*InPiastres` Parity (no reliance on `pre('save')` hooks under `insertMany`/`bulkWrite`):** Populates every required field from `backend/models/Expenditure.js:7-88` explicitly on inserted docs (`user`, `date`, `bank`, `bankInPiastres`, `cash`, `cashInPiastres`, `prepaid`, `prepaidInPiastres`, `runningBalances: { bank, cash, prepaid }`, `transactionValue`, `transactionValueInPiastres`, `currency: 'EGP'`, `foreignAmount: null`, `exchangeRateSnapshot: 1`, `transactionType`, `paymentMethod`, `categories: [category]`, `description`, `deletedAt: null`) and explicitly updates `bank`, `bankInPiastres`, `cash`, `cashInPiastres`, `prepaid`, `prepaidInPiastres`, and `runningBalances` on shifted existing docs via `Expenditure.bulkWrite(shiftOps, { session })` after `Expenditure.insertMany(newDocs, { session })`.
      6. Invokes `onBeforeCommit(session, payload)` for `Idempotency-Key` atomicity.
    - Returns `{ importedCount, earliestDate, latestBalances }`.
- **`backend/routes/expenditures.js`:**
  - Configure `multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } })`. Oversized uploads throw `MulterError('LIMIT_FILE_SIZE')`, which `backend/middleware/errorHandler.js:49-54` already maps to HTTP `413` (and malformed multipart errors to `400`).
  - Add a lightweight pre-upload `requireCanModify` middleware (`if (!req.canModify) return res.status(403).json({ success: false, msg: 'View-only access: modifications are not permitted' })`) **before** `upload.single('file')` on `POST /import/preview` so viewers are rejected with `403` before any 5 MB payload is buffered into memory.
  - Register `POST /import/preview` (`auth`, `requireCanModify`, `upload.single('file')`, `asyncHandler`) and `POST /import/commit` (`auth`, `validate({ body: importCommitSchema })`, `idempotency`, `asyncHandler`) BEFORE `/:id` routes.
- **`frontend/src/pages/expenditure/StatementImportModal.js` & `StatementImportModal.css` (NEW):**
  - 3-step clean modal (`Upload` → `Preview & Review` → `Done`):
    - Upload step: file input accepting `.csv,.xlsx` (5 MB hint, 200-row cap hint) + "Analyze Statement" button.
    - Preview step: summary pills (Total, Auto-Categorized, Potential Duplicates), select-all / deselect-duplicates toggle, table (D19 stacked cards on `<= 768px`) where user can toggle each row's checkbox (duplicates unchecked by default!), edit category dropdown (`EXPENDITURE_CATEGORIES`), and edit payment method (`Bank`/`Cash`/`Prepaid`/`Credit Card`).
    - Commit action uses `useSubmitGuard()` passing `{ headers: { 'Idempotency-Key': idempotencyKey } }`.

### Files to Create / Modify
- `[NEW]` `backend/services/statementImportService.js`
- `[MODIFY]` `backend/validationSchemas/expenditureSchemas.js` (extend `querySchema` + add `importCommitSchema`)
- `[MODIFY]` `backend/services/ledgerService.js` (multi-facet filters in `listExpenditures`)
- `[MODIFY]` `backend/routes/expenditures.js` (`POST /import/preview`, `POST /import/commit` with `multer` memory storage)
- `[MODIFY]` `frontend/src/services/expenditureService.js` (multi-facet `getExpenditures`, `previewStatementImport`, `commitStatementImport`)
- `[NEW]` `frontend/src/pages/expenditure/StatementImportModal.js` & `StatementImportModal.css`
- `[MODIFY]` `frontend/src/pages/expenditure/ExpenditureLogPage.js` & `Expenditure.css` (multi-facet filter bar + Import button/modal)
- `[NEW]` `backend/tests/integration/expenditureSearchAndImport.test.js` (real `MongoMemoryReplSet` tests for multi-facet search, CSV/XLSX preview + ruleEngine + dedupe, ACID commit + balance propagation + viewer 403 + tenant isolation)
- `[NEW]` `frontend/src/pages/expenditure/__tests__/ExpenditureSearchAndImport.test.js` (filter bar + StatementImportModal + `expectNoA11yViolations`)
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`

### Decision-Gate Answers (for §5)
- **Compatibility:** Existing `GET /api/expenditures?page=&limit=&type=` signature preserved 100%; new query params and `/import/*` endpoints are purely additive. **SemVer minor**.
- **Security (STRIDE):** `escapeRegex()` + 100-char cap prevents ReDoS; `multer.memoryStorage()` + 5 MB cap + `.csv`/`.xlsx` allowlist prevents disk exhaustion & arbitrary upload; `req.effectiveUserId` enforces multi-tenant isolation; `req.canModify` blocks viewer mutations (`403`); `idempotency` prevents duplicate batch commits.
- **Data and privacy:** Uploaded statement buffers live strictly in transient RAM during preview and are never persisted; imported rows follow existing `Expenditure` schema & piastre parity.

### Quality Attributes Affected (ISO/IEC 25010)
- **Functional Suitability & Usability:** Verified by R1–R4.
- **Security & Reliability (ACID):** Verified by NFR1, NFR2.
- **Maintainability & Accessibility:** Verified by NFR3.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|---|---|---|---|---|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Existing `GET /api/expenditures` params preserved; new facets & `/import/*` routes are strictly additive. **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | `escapeRegex()` (100-char cap), Zod validation, `multer.memoryStorage()` (5 MB, `.csv`/`.xlsx` only), `req.effectiveUserId` scoping, `canModify` viewer block (`403`), `idempotency` middleware. |
| Standards: ESLint (backend 9 + frontend 8), Stylelint, `AGENTS.md` guards | GATE | Verification | `Verified` | Backend ESLint 9 & Frontend ESLint 8 (`--max-warnings=0`) passed with 0 errors/warnings; `tokens.js --check --fonts`, `lint-tones.js` (0 violations across 65 page CSS / 68 total CSS), `lint-ratchet.js` (0 regressions across 67 CSS files), `testid-guard.js`, and `ui-coverage.js --assert-allowlist` (77 routes) all exited `0`. |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audited: zero secrets, keys, or credentials committed. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved commit, merge into `main`, and push on 2026-12-12. |
| CI: all checks pass | GATE | Verification | `Planned` | GitHub Actions CI (`backend-tests`, `frontend-tests`, `frontend-build`, `frontend-lint`) will run on push to `main`. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | Uploaded statement buffers are transient in-memory only; zero new PII persisted outside standard `Expenditure` records. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Dedicated branch `phase-a2-8b-1-expenditure-import` created off `main` (`8dc861a`). |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `Verified` | Zero new npm dependencies added (reuses existing `csv-parser`, `exceljs`, `multer`). |
| Error handling and resilience: malformed CSV/XLSX, 400/413, ACID rollback | RECORD | Verification | `Verified` | Verified by `backend/tests/integration/expenditureSearchAndImport.test.js` (T2 `400`/`413`/`403` & T3 ACID same-day commit on real `MongoMemoryReplSet`; `statementImportService.js` 89.7% line coverage). |
| Observability: structured `pino` logging (0 runtime `console.*`) | RECORD | Verification | `Verified` | `statementImportService.js` uses `backend/utils/logger.js` with zero raw descriptions/amounts PII and zero runtime `console.*`. |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Backend Real-RS Integration Tests (`backend/tests/integration/expenditureSearchAndImport.test.js`):** Real `MongoMemoryReplSet` (`testDbReplSet.js`) verifying multi-facet search/regex escaping/bounds validation, CSV & XLSX parsing + `ruleEngine.js` auto-categorization + duplicate flagging, ACID transactional commit + chronological balance propagation across existing later rows, viewer `403`, tenant isolation, and `> 200` row / bad-file rejection.
- **Frontend Component & A11y Tests (`frontend/src/pages/expenditure/__tests__/ExpenditureSearchAndImport.test.js`):** Multi-facet filter bar query serialization + clear filters, `StatementImportModal` upload → preview (duplicate unchecked by default, category edit) → commit with `Idempotency-Key`, and `expectNoA11yViolations` (0 violations).
- **Regression & Guardrail Suites:** Existing backend expenditure/ledger tests, frontend `calculations.spec.js`, ESLint (`--max-warnings=0`), all 6 `AGENTS.md` guardrails, and `vite build`.

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|---|---|---|---|---|---|
| **T1** | R1, NFR1 | Backend Integration (RS) | Query `GET /api/expenditures` with `search` (including regex metacharacters `(test)`), `startDate`/`endDate`, `category`, `paymentMethod`, `minAmount`/`maxAmount`, invalid bounds (`minAmount > maxAmount`), and cross-tenant user check | Returns only matching records for authenticated user; metacharacters escaped cleanly; invalid bounds return `400`; cross-tenant records never leaked | Omitting `escapeRegex`, tenant filter, or any facet fails T1 |
| **T2** | R3, NFR1 | Backend Integration (RS) | Upload `.csv` and `.xlsx` buffers to `POST /api/expenditures/import/preview` with an active `CategorizationRule` and an existing matching expenditure; also test unsupported `.txt` (`400`), oversized `> 5 MB` file (`413`), and viewer role (`403` pre-upload) | Preview returns parsed rows with auto-assigned rule category, `isDuplicate: true` on matching `(UTC date, amount, normalized description)`, `400` on `.txt`, `413` on `> 5 MB`, and `403` for viewers | Breaking CSV/XLSX parser, `evaluateRules` wiring, `requireCanModify`, `MulterError` `413`, or dedupe heuristic fails T2 |
| **T3** | R3, NFR2 | Backend Integration (RS) | Commit backdated + **same-day (`YYYY-MM-DD`)** rows via `POST /api/expenditures/import/commit` when both an earlier, a same-day, and a later expenditure already exist; verify running balances & `*InPiastres` on all rows (zero double-counting on same-day boundary); verify viewer receives `403` and `> 200` rows returns `400` | All rows inserted atomically with accurate chronological `runningBalances` & `*InPiastres`, same-day existing row counted exactly once, subsequent rows shifted accurately, viewer blocked (`403`), `> 200` rows rejected (`400`) | Overlapping `< earliestDate` / `>= earliestDate` queries, skipping `*InPiastres` dual-write, `canModify`, or 200-row cap fails T3 |
| **T4** | R2, R4, NFR3 | Frontend Component + A11y | Render `ExpenditureLogPage` + `StatementImportModal`: apply multi-facet filters & clear; upload file, verify duplicate row unchecked by default, change category, click Import Selected, and run `expectNoA11yViolations` | `getExpenditures` called with serialized filters; commit called with selected rows + `Idempotency-Key`; 0 `jest-axe` violations | Dropping filter params, auto-selecting duplicates, or breaking modal a11y fails T4 |
| **T5** | NFR3 | Lint, Guardrails & Build | Run backend ESLint 9, frontend ESLint 8 (`--max-warnings=0`), `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`, `calculations.spec.js`, and `vite build` | All checks exit `0` | Introducing raw hex, `!important`, runtime `console.*`, or broken imports fails T5 |

**Traceability checks:**
- [x] Every Must requirement (R1–R4) has at least one falsifiable test (T1–T4).
- [x] Every requirement except `Won't` rows (R5–R8) has acceptance criteria.
- [x] No orphan tests.

**Coverage targets:**
- >= 80% line coverage on new `backend/services/statementImportService.js`.

**Regression suites required to pass:**
- `backend/tests/integration/expenditureSearchAndImport.test.js`, existing `ledgerService` / `expenditure` backend suites, `frontend/tests/calculations.spec.js`, `frontend/src/pages/expenditure/__tests__/ExpenditureSearchAndImport.test.js`.

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R4) implemented and verified
- [x] All planned tests (T1–T5 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Backend ESLint 9 & Frontend ESLint 8 (`--max-warnings=0`) + all `AGENTS.md` guardrails green
- [x] **[GATE]** `cd frontend && npm run build` (`vite build`) succeeds
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [x] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` (Review & CI pending merge/push)
- [x] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** `TOP3` | Importing backdated or same-day rows shifts running balances of subsequent existing expenditures inaccurately or bypasses `pre('save')` `*InPiastres` hooks under `insertMany`/`bulkWrite` | 2 | 3 | **6 (High -> Mitigated)** | Y | Restrict `importCommitSchema` strictly to `W`/`T` (`W` subtracts from `Bank`/`Cash`/`Prepaid`, `T` adds, `Credit Card` leaves cash/bank unchanged), enforce strictly disjoint `< earliestDate` vs `>= earliestDate` queries, populate all `*InPiastres` & required `Expenditure` fields explicitly, and verify same-day + backdated multi-row imports on real `MongoMemoryReplSet` in T3 | Abort entire ACID transaction on any balance or write error | Agent | Backend RS test T3 | 2026-12-12 |
| **K2** `TOP3` | `ExpenditureLogPage.js` (currently 751L) grows overly large when adding filter bar + import modal | 2 | 2 | **4 (Med)** | Y | Isolate the entire CSV/XLSX import wizard in dedicated `StatementImportModal.js` + `StatementImportModal.css` so `ExpenditureLogPage.js` stays concise and clean | Extract filter bar into `ExpenditureFilterBar.js` if `ExpenditureLogPage.js` exceeds 850 lines | Agent | W2 implementation | 2026-12-12 |
| **K3** `TOP3` | CSV/XLSX date cells in ExcelJS come back as `Date` objects, serial numbers, or `DD/MM/YYYY` strings | 2 | 2 | **4 (Med)** | Y | Handle `Date` instances, ISO strings (`YYYY-MM-DD`), and `DD/MM/YYYY` / `MM/DD/YYYY` strings explicitly in `parseStatementDate()` with clear row-level errors on unparseable dates | Flag unparseable rows in preview (`isValid: false`, unchecked) so users can see and skip them without crashing the upload | Agent | Backend test T2 | 2026-12-12 |

---

## 9. Delivery Plan

- **Estimation basis:** Full-stack feature touching backend schemas/services/routes and frontend filter bar + import modal.
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **W1** | Create branch `phase-a2-8b-1-expenditure-import`; extend `expenditureSchemas.js` (`querySchema` + `importCommitSchema`), `ledgerService.listExpenditures()` (multi-facet search/filters), create `backend/services/statementImportService.js` (CSV/XLSX parse, `ruleEngine.js` auto-cat, dedupe, ACID chronological commit), and wire `/import/preview` & `/import/commit` in `backend/routes/expenditures.js` | — | 2.0–2.5 h | R1, R3 |
| **W2** | Update `frontend/src/services/expenditureService.js`, create `StatementImportModal.js` & `.css`, and integrate multi-facet filter bar + Import button into `ExpenditureLogPage.js` & `Expenditure.css` | W1 | 1.5–2.0 h | R2, R4 |
| **W3** | Write backend RS integration suite (`expenditureSearchAndImport.test.js`) and frontend Jest/a11y suite (`ExpenditureSearchAndImport.test.js`), run all Jest/ESLint/guardrail/build checks, and update `CHANGELOG.md` & `14-PHASE-EXECUTION-LOG.md` | W2 | 1.0–1.5 h | T1–T5, DoD |

- **WBS Baseline:** Total **5.25 h** (sum of range midpoints: `2.25 + 1.75 + 1.25`), task count **3**.
- **Milestones:** M1 (Backend multi-facet search + CSV/XLSX preview/commit + RS tests green, Confidence: High) → M2 (Frontend filter bar + Import wizard + Jest/a11y + guardrails + `vite build` green, Confidence: High).
- **Rollout:** Merge `phase-a2-8b-1-expenditure-import` into `main` after local verification & user review.
- **Rollback plan:** Single-PR `git revert`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all 3 WBS tasks (**3 / 3 tasks**, ~`0.45 h` wall-clock vs `5.25 h` WBS baseline; 0 scope additions; real RS test T3 caught `calculateSignedDeltas()` array return shape and `lint-tones.js` caught `--fs-overlay` → `--fs-scrim`, both fixed and verified green).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R4) has at least one falsifiable test (T1–T4); no orphan tests
- [x] Every NFR (NFR1–NFR3) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=6` mitigated, `K2=4`, `K3=4`)
- [x] Rollback and reversibility stated (§1, §9)
- [x] Every Decision item in §5 is `Decided` with its answer stated, and every Verification item is `Planned` or `N/A: reason`
- [x] T3 ADRs/rehearsal: `N/A (T2)`
- [x] Tier matches the work (T2), tier reason names exclusion checks performed, no required sections omitted
- [x] **Approver citation spot-check: three citations verified by the approver before approval (recorded in §11).**

---

## 11. Approval Record

Required approvers: **one** (Tier T2).

| Plan version | Approver (name + role) | Decision | Scope approved | Source (link / quote) | Date | Spot-check & conditions |
|---|---|---|---|---|---|---|
| `v0.2` | User (Repo Owner) | `Approved` | R1–R4 (`FEAT2-005`) | Chat approval: `"start execution"` after `/plan-review` (`APPROVED`, 0 blockers/majors/minors) | `2026-12-12` | External review (`gemini-4-hydrogen`) + verified citations (`errorHandler.js:49-54`, `Expenditure.js:7-88`, `ledgerService.js:117-148`, `ruleEngine.js:71`). |
