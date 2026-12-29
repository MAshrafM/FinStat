# Governed Implementation Plan — Initiative 03 Phase `F1`: Fractional Real Estate Core (`SAFE by Madinet Masr` & `Nawy Shares`)

## Header

| Field | Value |
|----|----|
| Title | Initiative 03 Phase `F1` — Fractional Real Estate Core (`SAFE by Madinet Masr` & `Nawy Shares`) |
| Issue / ticket | `INIT-03` (`docs/plans/03-fractional-real-estate/README.md`, `docs/plans/03-fractional-real-estate/PRD.md`) |
| Tier / Size / Confidence | **T2 / L / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it introduces a new Mongoose model (`FractionalProperty` with subdocument arrays for `installments`, `rentalPayouts`, `exits`), a pure domain service (`fractionalRealEstateService.js`), a new `/api/fractional-real-estate` route group mounted in `backend/server.js`, additive `incomeBridge.js` helpers + `Expenditure.js` partial index (`linkedFractionalPropertyId`), a segmented tab inside `/real-estate` (`RealEstateLogPage.js`), and a new detail page (`/real-estate/fractional/:id` in `App.js` & `ProtectedRoute.js`). Checked T3 exclusions: zero auth/RBAC/crypto changes, zero destructive migrations of existing collections, zero breaking API changes (`Whole Properties` tab remains default at `/real-estate`), zero new npm dependencies; two-way door revertible via single PR `git revert`. |
| Plan version | `v0.2` |
| Date | `2026-12-12` |
| Status | `Approved` |
| Author | Antigravity AI Agent |

**Change log**
| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| v0.1 | 2026-12-12 | Initial governed plan for Phase `F1` after `/grill-me` alignment & PRD authoring | User aligned on all 7 design branches and requested Phase `F1` governed plan | n/a |
| v0.2 | 2026-12-12 | Applied Round 1 review (1 MAJOR + 4 MINOR): reject `share_sale` with `400` while any installment is `'pending'` (requiring `early_resale`), Zod `.superRefine()` for SAFE-no-installment & `fees + tax <= gross`, skip zero-piastre ledger bridges, derive EGP from canonical `*InPiastres`, hide immutable fields in Edit mode; recorded user approval | Automated review 🟢 APPROVED + user approved ("apply changes and start execution") | No |

---

## 1. Summary

- **Problem / context:** FinStat tracks whole real estate properties (`backend/models/RealEstate.js`) but has no support for Egyptian fractional real estate platforms (**SAFE by Madinet Masr** income-generating shares and **Nawy Shares** off-plan fully-funded or installment-based shares), which require share-level cost basis, partial exits, early resale with unpaid installment cancellation, rental payout logging, and installment schedules.
- **Goal:** Deliver the complete **Phase `F1`** vertical slice on branch `phase-f1-fractional-real-estate`: `FractionalProperty` model, pure integer-piastre accounting service, Zod-validated `/api/fractional-real-estate` routes with ACID opt-in `incomeBridge` integration, `/real-estate?tab=fractional` tab UI, and `/real-estate/fractional/:id` detail page, passing real-RS backend tests, frontend Jest/`jest-axe` tests, ESLint, all 6 `AGENTS.md` guardrails, and `vite build`.
- **Non-goals (deferred to Phase `F2`):**
  - Cross-module roll-ups into `netWorthService`, `portfolioService` (XIRR), `notificationService`, `cashFlowRunwayService`, `comprehensiveReportService`, and backup/export (`R6 Won't`).
  - Live brokerage API integration with SAFE or Nawy (`R7 Won't`).
- **Reversibility:** **Two-way door.** Additive `fractionalproperties` collection, additive nullable `linkedFractionalPropertyId`/`linkedFractionalEventId` fields on `Expenditure.js`, additive `/api/fractional-real-estate` routes, and additive tab/detail UI; revertible in a single `git revert`.
- **Baseline and current behavior (cited):**
  - `backend/server.js:110-115`: mounts `/api/lending`, `/api/dashboard`, `/api/notifications`, `/api/goals`; `/api/fractional-real-estate` does not exist yet.
  - `backend/models/Expenditure.js:223-245`: hosts `linkedLoanId`, `linkedRealEstateId`, and partial indexes; lacks `linkedFractionalPropertyId` and `linkedFractionalEventId`.
  - `backend/utils/incomeBridge.js:1680-1700`: `isBridgeRecord()` protects all bridged expenditures across `ledgerService.js` (`updateExpenditure`, `deleteExpenditure`, `bulkDeleteExpenditures`).
  - `frontend/src/pages/real-estate/RealEstateLogPage.js:60-80`: renders whole-property Real Estate list/grid without a tab bar.
  - `frontend/src/App.js:204-206`: registers `/real-estate`, `/real-estate/new`, `/real-estate/edit/:id`.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R1** | Shall (`INIT-03` Model, CRUD & Valuation) | Add `backend/models/FractionalProperty.js` (soft-delete plugin, integer piastres, `provider: 'SAFE_Madinet_Masr' \| 'Nawy_Shares'`, `fundingType: 'fully_funded' \| 'installment'`, `propertyName`, `developer`, `location`, `totalShares`, `unitPurchasePriceInPiastres`, `currentUnitPriceInPiastres`, `purchaseDate`, `downPaymentInPiastres`, `totalContractPriceInPiastres`, `installments[]`, `rentalPayouts[]`, `exits[]`, `status: 'active' \| 'partially_exited' \| 'exited'`, `linkedInitialExpenditureId`, `notes`) and `GET / POST / PUT / DELETE /api/fractional-real-estate` with Zod validation, `idempotency` on `POST` writes, multi-tenant `404` IDOR protection, and viewer `403` guards. | Given a manager creates a SAFE position (10 shares @ 50,000 EGP) and a Nawy installment position (contract 200,000 EGP, down payment 50,000 EGP, 4 quarterly installments of 37,500 EGP), Then exact integer piastres and generated installment schedules are persisted, SAFE Net Worth equity equals `remainingShares * currentUnitPrice`, Nawy installment Net Worth equity equals `paidToDate` (`50,000 EGP`) with informational market appreciation computed separately, cross-tenant access returns `404`, and viewers receive `403`. | Must |
| **R2** | Shall (`INIT-03` SAFE Rental Payouts) | `POST /api/fractional-real-estate/:id/rentals` and `DELETE /api/fractional-real-estate/:id/rentals/:rentalId` shall allow recording/deleting periodic rental distributions on `SAFE_Madinet_Masr` positions (`400` if called on `Nawy_Shares`) with `date`, `grossAmountInPiastres`, optional `feesInPiastres`, optional `taxInPiastres`, derived `netPayoutInPiastres = gross - fees - tax` (`>= 0`), and optional `syncToLedger` (`T` inflow `Expenditure`). Deleting a bridged rental atomically reverses its `Expenditure` via `reverseIncomeExpenditure()` with `acquireLedgerLock: true`. | Given a SAFE position logs a 10,000 EGP gross rental with 500 EGP fees and 500 EGP tax (`syncToLedger: true`, `Bank`), Then `netPayoutInPiastres` is `900000` (9,000 EGP), a `T` inflow `Expenditure` is created, cumulative yield updates, calling `/rentals` on a Nawy position returns `400`, and deleting the rental reverses the `Expenditure`. | Must |
| **R3** | Shall (`INIT-03` Nawy Installment Schedule) | Creating a Nawy `installment` position shall auto-generate an editable `installments[]` schedule (`dueDate`, `amountInPiastres`, `status: 'pending' \| 'paid' \| 'cancelled'`, `paidDate`, `linkedExpenditureId`) from `installmentCount`, `installmentAmountInPiastres`, `firstInstallmentDate`, and `cadence: 'monthly' \| 'quarterly' \| 'semi_annual' \| 'annual'` (or accept custom schedule rows). `POST /api/fractional-real-estate/:id/installments/:installmentId/pay` shall mark an installment `'paid'` (rejecting already-paid/cancelled with `409`), optionally bridge a `W` outflow `Expenditure`, and update `paidToDateInPiastres`. `PUT /api/fractional-real-estate/:id/installments/:installmentId` shall allow editing pending installment `dueDate`/`amountInPiastres`. | Given a Nawy installment position with 4 pending installments, When the manager pays installment #1 (`syncToLedger: true`, `Bank`), Then installment #1 transitions to `'paid'`, `paidToDateInPiastres` increases by the installment amount, a `W` outflow `Expenditure` is created, and paying it a second time returns `409`. | Must |
| **R4** | Shall (`INIT-03` Partial & Early-Resale Exits + Bridge Guards) | `POST /api/fractional-real-estate/:id/exits` shall record either: (a) `exitType: 'share_sale'` (`1 <= sharesSold <= remainingShares`, proportional cost basis `round(totalCostBasis * sharesSold / totalShares)`, `realizedPnL = (salePrice - fees) - proportionalCostBasis`, status `'partially_exited'` or `'exited'`), OR (b) `exitType: 'early_resale'` (Nawy `installment` only; requires `sharesSold === remainingShares`, `realizedPnL = (salePrice - fees) - paidToDateInPiastres`, cancels all `'pending'` installments, sets `status = 'exited'`), with optional `syncToLedger` (`T` inflow `Expenditure`). `DELETE /api/fractional-real-estate/:id` shall atomically reverse all linked expenditures (initial, paid installments, rentals, exits) with `acquireLedgerLock: true`. `isBridgeRecord()` in `incomeBridge.js` shall include `linkedFractionalPropertyId` (`400` on direct ledger edit/delete). | Given a SAFE position (10 shares @ 50k) sells 4 shares for 240k (10k fee), Then realized P&L is `+30,000 EGP` (`230k - 200k`), `remainingShares = 6`, `status = 'partially_exited'`. Given a Nawy installment position (50k paid, 3 pending installments) exercises `early_resale` for 65k (5k fee), Then realized P&L is `+10,000 EGP` (`60k - 50k`), all 3 pending installments become `'cancelled'`, and direct edit/delete of any linked `Expenditure` returns `400`. | Must |
| **R5** | Story (`INIT-03` Frontend Hub Tab & Detail Page) | As a FinStat user on `/real-estate`, I want a segmented tab (`Whole Properties` \| `Fractional Real Estate`, URL-synced `?tab=fractional`) showing fractional summary KPIs (Net Worth Equity, Paid Capital, Cumulative Rent, Realized P&L), provider filter (`All` \| `SAFE by Madinet Masr` \| `Nawy Shares`), responsive D19 cards with `.fs-privacy-mask`, a Create/Edit modal, and a `/real-estate/fractional/:id` detail page to log SAFE rentals, manage/pay Nawy installments, update valuation, and execute partial/early-resale exits (with viewer read-only hiding via `ProtectedAction` and `useSubmitGuard` double-submit protection). | Given a user visits `/real-estate?tab=fractional`, When positions load, Then KPIs and provider-badged cards render with `.fs-privacy-mask`, existing `/real-estate` Whole Properties tests stay 100% green, managers can create positions and navigate to `/real-estate/fractional/:id` to pay installments / log rentals / record exits, viewers see read-only views, and both views pass `jest-axe` with 0 violations. | Must |
| **R6** | — | Cross-module roll-ups (`netWorthService`, `portfolioService` XIRR, `notificationService`, `cashFlowRunwayService`, `comprehensiveReportService`, backup/export) | *(Scoped to Phase `F2`)* | Won't (this release) |
| **R7** | — | Live brokerage API sync with SAFE or Nawy | *(Manual user-entered tracker per PRD §1)* | Won't (this release) |

### Non-Functional Requirements (NFRs)
- **NFR1 (ACID Atomicity, Piastre Precision & Multi-Tenancy):** All monetary calculations use integer piastres (`Math.round` only on proportional share division); all bridged writes/deletes run inside `executeInTransaction(..., { userId: req.effectiveUserId, acquireLedgerLock: true })`; all queries scoped strictly to `{ user: req.effectiveUserId, deletedAt: null }`; viewers blocked with `403`; zero runtime `console.*` (`pino` only).
- **NFR2 (Design System & Guardrails):** `Fractional.css` uses exclusively canonical `tokens.json` `var(--fs-*)` tokens (0 raw hex/named colors, 0 `!important`, 0 tone/accent tokens in page CSS — use `.positive`/`.negative` & `.fs-btn-primary`), D22 `[data-fs-theme]` selectors, D19 responsive layout at `<= 768px`, and passes ESLint (`--max-warnings=0`), Stylelint, and all 6 `AGENTS.md` guardrails.
- **NFR3 (Accessibility & Regression Safety):** New frontend views pass `jest-axe` with 0 violations; existing `RealEstateForm.test.js`, `App.test.js`, and `calculations.spec.js` remain 100% green.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**
| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | `FractionalProperty` is automatically discovered by `backend/scripts/syncIndexes.js:15-30` (`loadAllModels()`). | Model export omits standard Mongoose `modelName`/`createIndexes`. | Assert `loadAllModels()` includes `'FractionalProperty'` in RS integration test T1. | 2026-12-12 | Agent |
| **A2** | Adding a `?tab=whole\|fractional` segmented tab bar to `RealEstateLogPage.js` (defaulting to `'whole'`) will not break any existing `RealEstateLogPage` / `RealEstateForm` tests or `testid-guard.js`. | Existing tests query headings/buttons that collide with tab labels. | Run `RealEstateForm.test.js`, `testid-guard.js`, and `ui-coverage.js --assert-allowlist` in W3. | 2026-12-12 | Agent |
| **A3** | `incomeBridge.js` `reverseIncomeExpenditure(expenditureId, userId, session)` cleanly reverses every bridged expenditure on property delete inside a single `executeInTransaction` session. | Sequential reversals inside one session fail balance propagation. | Verify multi-event delete reversal (initial + installment + rental + exit) returns `Expenditure.countDocuments === 0` in RS test T2. | 2026-12-12 | Agent |

**Constraints**
- Zero new npm dependencies (`lucide-react` icons already installed).
- Pure domain service (`backend/services/fractionalRealEstateService.js`) + thin Express routes (`backend/routes/fractionalRealEstate.js`) + Zod validation (`backend/validationSchemas/fractionalRealEstateSchemas.js`).
- `docs/plans/03-fractional-real-estate/PRD.md` already authored and aligned with user `/grill-me` decisions.

**Dependencies**
- Existing `softDeletePlugin`, `executeInTransaction`, `incomeBridge.js` (`reverseIncomeExpenditure`, `isBridgeRecord`, `calculatePreviousBalance`, `propagateBalanceChanges`, `formatPaymentMethod`), `idempotency` middleware, `ProtectedAction`, `useSubmitGuard`.

**Open Questions**
- None (all 7 design branches resolved via `/grill-me`).

---

## 4. Technical Design

### 4.1 Backend Model, Pure Service & Bridge Helpers (`R1`–`R4`)
- **`backend/models/FractionalProperty.js` (NEW):**
  - Subschemas (each with explicit `_id`):
    - `InstallmentSchema`: `dueDate`, `amount`, `amountInPiastres`, `status` (`'pending' | 'paid' | 'cancelled'`), `paidDate`, `note`, `linkedExpenditureId`.
    - `RentalPayoutSchema`: `date`, `grossAmount`, `grossAmountInPiastres`, `fees`, `feesInPiastres`, `tax`, `taxInPiastres`, `netPayout`, `netPayoutInPiastres`, `note`, `linkedExpenditureId`.
    - `ExitEventSchema`: `exitType` (`'share_sale' | 'early_resale'`), `date`, `sharesSold`, `salePrice`, `salePriceInPiastres`, `fees`, `feesInPiastres`, `netProceeds`, `netProceedsInPiastres`, `costBasis`, `costBasisInPiastres`, `realizedPnL`, `realizedPnLInPiastres`, `note`, `linkedExpenditureId`.
  - Root fields: `user` (ObjectId, required), `provider` (`'SAFE_Madinet_Masr' | 'Nawy_Shares'`, required), `fundingType` (`'fully_funded' | 'installment'`, required), `propertyName` (String, required, max 120), `developer` (String, max 100), `location` (String, max 150), `totalShares` (Number, required, min 0.0001), `unitPurchasePrice`, `unitPurchasePriceInPiastres`, `currentUnitPrice`, `currentUnitPriceInPiastres`, `purchaseDate`, `downPayment`, `downPaymentInPiastres`, `totalContractPrice`, `totalContractPriceInPiastres`, `installments`, `rentalPayouts`, `exits`, `status` (`'active' | 'partially_exited' | 'exited'`), `linkedInitialExpenditureId`, `notes` (max 1000).
  - `softDeletePlugin` + compound index `{ user: 1, deletedAt: 1, provider: 1, status: 1 }`.
- **`backend/models/Expenditure.js` (MODIFY):**
  - Add `linkedFractionalPropertyId: { type: Schema.Types.ObjectId, ref: 'FractionalProperty', default: null }` and `linkedFractionalEventId: { type: Schema.Types.ObjectId, default: null }`, plus partial index on `{ linkedFractionalPropertyId: 1 }` (`partialFilterExpression: { linkedFractionalPropertyId: { $type: 'objectId' } }`).
- **`backend/utils/incomeBridge.js` (MODIFY):**
  - Add `createExpenditureFromFractionalEvent({ property, eventId, amountInPiastres, date, direction, category, description, paymentMethod, userId, session })` (unified helper for initial purchase/down payment, installment payment, SAFE rental payout, and share exit/early resale — `W` for `'outflow'`, `T` for `'inflow'`, exact integer piastres, `autoGenerated: true`, `linkedFractionalPropertyId`, `linkedFractionalEventId`).
  - Add `doc.linkedFractionalPropertyId` to `isBridgeRecord(doc)`.
- **`backend/services/fractionalRealEstateService.js` (NEW):**
  - Pure computation helpers:
    - `generateInstallmentSchedule({ count, amountInPiastres, firstDueDate, cadence })` (UTC month clamping for monthly/quarterly/semi-annual/annual).
    - `computeFractionalMetrics(doc)`: derives `remainingShares`, `sharesSold`, `paidToDateInPiastres`, `remainingCommitmentInPiastres`, `netWorthEquityInPiastres` (market value for fully funded; `paidToDateInPiastres` for Nawy installment plans), `estimatedMarketValueInPiastres`, `informationalAppreciationInPiastres`, `cumulativeNetRentInPiastres`, `realizedPnLInPiastres`, `unrealizedGainInPiastres`, `totalReturnInPiastres`, `totalReturnPct`, and `nextPendingInstallment`.
  - Transactional CRUD & workflow operations (all checking `canModify` → `403`, scoped to `{ _id, user, deletedAt: null }` → `404`):
    - `listFractionalProperties(userId, filters)` (returns `{ items, summary }`)
    - `getFractionalPropertyById(userId, id)`
    - `createFractionalProperty({ userId, data, canModify })`
    - `updateFractionalProperty({ userId, id, data, canModify })` (metadata & `currentUnitPrice` valuation updates)
    - `addRentalPayout({ userId, id, data, canModify })` (SAFE only; `400` on Nawy)
    - `deleteRentalPayout({ userId, id, rentalId, canModify })` (unconditional `acquireLedgerLock: true`)
    - `payInstallment({ userId, id, installmentId, data, canModify })` (`409` if already paid/cancelled)
    - `updateInstallment({ userId, id, installmentId, data, canModify })` (pending installments only)
    - `recordExit({ userId, id, data, canModify })` (supports `share_sale` — rejecting with `400` if any installment has `status === 'pending'` so `early_resale` is required until fully paid — and Nawy `early_resale` cancelling pending installments; skips zero-piastre ledger bridges; derives all EGP fields from canonical `*InPiastres`).
    - `deleteFractionalProperty({ userId, id, canModify })` (unconditional `acquireLedgerLock: true`, reverses all linked expenditures before `softDelete(session)`).
- **`backend/validationSchemas/fractionalRealEstateSchemas.js` (NEW)** & **`backend/routes/fractionalRealEstate.js` (NEW)** & **`backend/server.js` (MODIFY):**
  - Mount at `/api/fractional-real-estate` with `auth`, `validate(...)`, `idempotency` on `POST` mutations, and `asyncHandler`.

### 4.2 Frontend Hub Tab & Detail Page (`R5`)
- **`frontend/src/services/fractionalRealEstateService.js` (NEW):** API client wrapper for all `/fractional-real-estate` endpoints.
- **`frontend/src/pages/real-estate/fractional/FractionalTabView.js` & `Fractional.css` (NEW):**
  - Summary KPI strip (Net Worth Equity, Paid Capital, Cumulative Rent, Realized P&L — all with `.fs-privacy-mask`).
  - Provider filter pills (`All`, `SAFE by Madinet Masr`, `Nawy Shares`) + `+ Add Fractional Position` CTA (`ProtectedAction`).
  - Responsive D19 cards showing provider badge, funding badge, remaining shares, equity/valuation, next installment due (Nawy) or cumulative rent (SAFE), and link to `/real-estate/fractional/:id`.
  - Provider-aware disclaimer footer noting user-entered tracking.
- **`frontend/src/pages/real-estate/fractional/FractionalFormModal.js` (NEW):**
  - Provider selector (`SAFE_Madinet_Masr` vs. `Nawy_Shares`), conditional Funding Type (`fully_funded` vs. `installment` for Nawy), installment schedule generator inputs, opt-in "Record in Cash Ledger" + Payment Method toggle, guarded by `useSubmitGuard` + `Idempotency-Key`.
- **`frontend/src/pages/real-estate/fractional/FractionalDetailPage.js` (NEW):**
  - Route `/real-estate/fractional/:id` (registered in `App.js` and `ProtectedRoute.js` `basicRoutes`).
  - Valuation updater, SAFE Rental Payout log (add/delete with opt-in ledger sync), Nawy Installment Schedule table/D19 cards (`Mark Paid` with opt-in ledger sync, edit pending), and Record Exit / Early Resale modal (live P&L preview, `useSubmitGuard`).
- **`frontend/src/pages/real-estate/RealEstateLogPage.js` (MODIFY):**
  - Add minimal URL-synced segmented tab bar (`Whole Properties` | `Fractional Real Estate`, reading/writing `?tab=fractional`) rendering `<FractionalTabView />` when active and leaving the default `Whole Properties` view untouched.

### Files to Create / Modify
- `[NEW]` `docs/plans/03-fractional-real-estate/PRD.md` *(created)*
- `[NEW]` `backend/models/FractionalProperty.js`
- `[MODIFY]` `backend/models/Expenditure.js`, `backend/utils/incomeBridge.js`, `backend/server.js`
- `[NEW]` `backend/validationSchemas/fractionalRealEstateSchemas.js`
- `[NEW]` `backend/services/fractionalRealEstateService.js`
- `[NEW]` `backend/routes/fractionalRealEstate.js`
- `[NEW]` `frontend/src/services/fractionalRealEstateService.js`
- `[NEW]` `frontend/src/pages/real-estate/fractional/FractionalTabView.js`, `FractionalFormModal.js`, `FractionalDetailPage.js`, `Fractional.css`
- `[MODIFY]` `frontend/src/pages/real-estate/RealEstateLogPage.js`, `frontend/src/App.js`, `frontend/src/components/ProtectedRoute.js`
- `[NEW]` `backend/tests/integration/fractionalRealEstate.test.js` (real RS tests for R1–R4)
- `[NEW]` `frontend/src/pages/real-estate/fractional/__tests__/FractionalRealEstate.test.js` (unit + `jest-axe` tests for R5)
- `[MODIFY]` `CHANGELOG.md`

### Decision-Gate Answers (for §5)
- **Compatibility:** Strictly additive model, additive `/api/fractional-real-estate` routes, additive `/real-estate?tab=fractional` tab (defaulting to `whole`) and `/real-estate/fractional/:id` route; zero breaking changes. **SemVer minor**.
- **Security (STRIDE):** All routes enforce `auth` + `req.effectiveUserId` scoping (`404` IDOR) + `canModify` viewer `403` + Zod validation + `idempotency` on `POST` writes + `isBridgeRecord()` `400` direct-edit/delete guard.
- **Data and privacy:** Scoped by `user` ObjectId; `.fs-privacy-mask` on all monetary UI displays; zero raw balances in `pino` logs.

### Quality Attributes Affected (ISO/IEC 25010)
- **Functional Suitability & Accounting Accuracy:** Verified by R1–R4, NFR1.
- **Security & Compatibility:** Verified by NFR1, NFR3.
- **Usability, Design System & Accessibility:** Verified by R5, NFR2, NFR3.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|---|---|---|---|---|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Strictly additive model, routes, and `?tab=fractional` sub-tab; default `/real-estate` unchanged. **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | `auth`, `req.effectiveUserId` (`404` IDOR), viewer `403`, Zod schemas, `idempotency`, `isBridgeRecord()` (`400`). |
| Standards: ESLint (backend 9 + frontend 8), Stylelint, `AGENTS.md` guards | GATE | Verification | `Verified` | Backend ESLint 9 (`--max-warnings=0`, 8 files), Frontend ESLint 8 (`--max-warnings=0`, 8 files), Stylelint (`Fractional.css`), `tokens.js --check --fonts`, `lint-tones.js` (70 page / 73 total CSS, 0 violations), `lint-ratchet.js` (72 CSS, 0 regressions), `testid-guard.js`, `ui-coverage.js --assert-allowlist` (79 routes) — all exited `0`. |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audit confirmed 0 secrets; test JWT uses synthetic `test-jwt-secret-f1`. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved merge ("commit Phase F1, merge into main, and push", 2026-12-12). |
| CI: all checks pass | GATE | Verification | `Planned` | Local `vite build` (`28.11s`, 2,056 modules), backend RS Jest (2/2), frontend Jest (4/4 suites, 35/35), and linters green; CI runs on push. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | User-scoped `FractionalProperty`; `.fs-privacy-mask` on monetary values; zero raw balances logged in `pino`. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Working on dedicated branch `phase-f1-fractional-real-estate`. |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `Verified` | Zero new npm dependencies added (`package.json` untouched). |
| Observability: structured `pino` logging (0 runtime `console.*`) | RECORD | Verification | `Verified` | `fractionalRealEstateService.js` logs via `backend/utils/logger.js` (`pino`) only. |
| Documentation: PRD & changelog | RECORD | Verification | `Verified` | Authored `docs/plans/03-fractional-real-estate/PRD.md` and updated `CHANGELOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Backend Real-RS Integration Tests (`backend/tests/integration/fractionalRealEstate.test.js`):** Real `MongoMemoryReplSet` verifying SAFE creation, valuation, rental payouts (gross/fees/tax -> net + `T` bridge + `400` on Nawy), partial share exits & proportional cost basis, Nawy installment schedule generation + `Mark Paid` (`W` bridge + `409` duplicate pay) + Early Resale (P&L on paid capital + cancelling remaining pending installments), `isBridgeRecord()` direct edit/delete `400`, full cascade reversal on property delete, cross-tenant `404`, viewer `403`, and `syncIndexes.loadAllModels()` discovery (T1, T2).
- **Frontend Component & A11y Tests (`frontend/src/pages/real-estate/fractional/__tests__/FractionalRealEstate.test.js`):** `FractionalTabView` KPI/card rendering, provider filtering, `.fs-privacy-mask`, viewer hiding, `FractionalFormModal` submission with `Idempotency-Key`, `FractionalDetailPage` rental/installment/exit flows, and `jest-axe` 0 violations (T3).
- **Regression, Guardrails & Build (T4):** `RealEstateForm.test.js`, `App.test.js`, `calculations.spec.js`, backend/frontend ESLint (`--max-warnings=0`), Stylelint, all 6 `AGENTS.md` guardrails, and `vite build`.

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|---|---|---|---|---|---|
| **T1** | R1, R2, R4, NFR1 | Backend Integration (RS) | Create SAFE position (10 shares @ 50k, `syncToLedger: true`), log rental (10k gross, 500 fee, 500 tax, `syncToLedger: true`), sell 4 shares for 240k (10k fee, `syncToLedger: true`), test direct edit/delete on bridged `Expenditure`, verify cross-tenant `404` & viewer `403`, and `loadAllModels()` | Exact piastres, net rent `9,000 EGP`, realized P&L `+30,000 EGP`, `remainingShares = 6`, `status = 'partially_exited'`, direct edit/delete returns `400`, IDOR `404`, viewer `403`, `FractionalProperty` in `loadAllModels()` | Breaking SAFE accounting, bridge guard, or RBAC/IDOR fails T1 |
| **T2** | R1, R3, R4, NFR1 | Backend Integration (RS) | Create Nawy installment position (200k contract, 50k down payment, 4 quarterly installments @ 37.5k, `syncToLedger: true`), verify Net Worth equity = `50,000 EGP`, attempt `/rentals` (`400`), pay installment #1 (`syncToLedger: true`) and retry (`409`), execute `early_resale` (65k, 5k fee, `syncToLedger: true`), then soft-delete property | Net Worth equity = `50k` -> `87.5k`, `/rentals` returns `400`, double-pay returns `409`, early resale P&L = `60k - 87.5k = -27.5k` (or positive with higher resale), remaining 3 pending installments become `'cancelled'`, property delete reverses all linked expenditures to `0` active docs | Breaking Nawy installment math, early-resale cancellation, or cascade reversal fails T2 |
| **T3** | R5, NFR2, NFR3 | Frontend Component + A11y | Render `FractionalTabView`, `FractionalFormModal`, and `FractionalDetailPage`: verify KPIs, `.fs-privacy-mask`, provider filters, `Idempotency-Key` on create/pay/rental/exit, viewer read-only hiding, and run `axe()` | All interactions succeed, viewer hides writes, 0 `jest-axe` violations | Breaking provider conditional UI, double-submit guard, or a11y fails T3 |
| **T4** | NFR2, NFR3 | Regression, Guardrails & Build | Run `RealEstateForm.test.js`, `App.test.js`, `calculations.spec.js`, backend/frontend ESLint (`--max-warnings=0`), Stylelint, all 6 `AGENTS.md` guardrails, and `vite build` | All checks exit `0` | Any regression in Whole Properties UI, CSS tokens, or build fails T4 |

**Traceability checks:**
- [x] Every Must requirement (R1–R5) has at least one falsifiable test (T1–T3).
- [x] Every requirement except `Won't` rows (R6–R7) has acceptance criteria.
- [x] No orphan tests.

**Coverage targets:**
- >= 80% line coverage on `backend/services/fractionalRealEstateService.js`.

**Regression suites required to pass:**
- `backend/tests/integration/fractionalRealEstate.test.js`, `frontend/src/pages/real-estate/fractional/__tests__/FractionalRealEstate.test.js`, `frontend/src/pages/real-estate/__tests__/RealEstateForm.test.js`, `frontend/src/App.test.js`, `frontend/tests/calculations.spec.js`.

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R5) implemented and verified
- [x] All planned tests (T1–T4 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Backend ESLint 9 & Frontend ESLint 8 (`--max-warnings=0`), Stylelint + all 6 `AGENTS.md` guardrails green
- [x] **[GATE]** `cd frontend && npm run build` (`vite build`) succeeds
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [x] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` *(except post-commit Review & CI gates)*
- [x] `CHANGELOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** `TOP3` | Rounding drift on partial share exits (`sharesSold / totalShares`) when `totalShares` is fractional or indivisible | 2 | 2 | **4 (Med)** | Y | Compute `proportionalCostBasisInPiastres = Math.round(totalCostBasisInPiastres * (sharesSold / totalShares))` and on final exit (`sharesSold === remainingShares`) use exact remaining unrecovered cost basis so total cost basis sums to 100% with 0-piastre drift | Verified in RS test T1 | Agent | Backend RS test T1 | 2026-12-12 |
| **K2** `TOP3` | Deleting a `FractionalProperty` with multiple bridged expenditures (initial + paid installments + rentals + exits) fails chronological balance reversal | 1 | 3 | **3 (Low)** | Y | Acquire `acquireLedgerLock: true` unconditionally and reverse each non-null `linkedExpenditureId` sequentially via `reverseIncomeExpenditure(..., session)` inside the same ACID transaction | Verified in RS test T2 asserting `0` active expenditures | Agent | Backend RS test T2 | 2026-12-12 |
| **K3** `TOP3` | Adding `?tab=fractional` tab bar to `RealEstateLogPage.js` breaks `RealEstateForm.test.js` or `testid-guard.js` | 1 | 2 | **2 (Low)** | Y | Keep `'whole'` as default tab, preserve every existing `data-testid`/`aria-label`, and isolate fractional components under `pages/real-estate/fractional/` | Verified by `testid-guard.js` & `RealEstateForm.test.js` in T4 | Agent | Guardrail/regression T4 | 2026-12-12 |

---

## 9. Delivery Plan

- **Estimation basis:** New full-stack vertical slice (1 Mongoose model, 1 domain service, 1 Zod schema file, 1 Express router, bridge helper, 3 React views + CSS, real-RS & Jest/a11y tests).
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **W1** | Create branch `phase-f1-fractional-real-estate`; create `FractionalProperty.js`, `fractionalRealEstateSchemas.js`, `fractionalRealEstateService.js`, `routes/fractionalRealEstate.js`; update `Expenditure.js`, `incomeBridge.js`, `server.js` | — | 2.5–3.0 h | R1–R4 |
| **W2** | Create `frontend/src/services/fractionalRealEstateService.js`, `FractionalTabView.js`, `FractionalFormModal.js`, `FractionalDetailPage.js`, `Fractional.css`; wire tab in `RealEstateLogPage.js` and route `/real-estate/fractional/:id` in `App.js` & `ProtectedRoute.js` | W1 | 2.5–3.0 h | R5 |
| **W3** | Write `fractionalRealEstate.test.js` (RS) and `FractionalRealEstate.test.js` (Jest + `jest-axe`); run all regression, ESLint, Stylelint, guardrail, and `vite build` gates; update `CHANGELOG.md` | W2 | 1.5–2.0 h | T1–T4, DoD |

- **WBS Baseline:** Total **7.25 h** (sum of range midpoints: `2.75 + 2.75 + 1.75`), task count **3**.
- **Milestones:** M1 (Backend model, accounting service, bridges & RS tests green, Confidence: High) → M2 (Frontend tab, detail page, `jest-axe`, guardrails & `vite build` green, Confidence: High).
- **Rollout:** Merge `phase-f1-fractional-real-estate` into `main` after local verification & user review; follow with Phase `F2`.
- **Rollback plan:** Single-PR `git revert`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all 3 tasks (W1–W3) in ~12 min wall-clock agent execution vs **7.25 h** WBS baseline (0 scope additions; all backend RS, frontend Jest/a11y, ESLint, Stylelint, 6 guardrails, and `vite build` gates passed on the very first run).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R5) has at least one falsifiable test (T1–T3); no orphan tests
- [x] Every NFR (NFR1–NFR3) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (all 7 resolved via `/grill-me`)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=4`, `K2=3`, `K3=2`)
- [x] Rollback and reversibility stated (§1, §9)
- [x] Every Decision item in §5 is `Decided` with its answer stated, and every Verification item is `Planned` or `N/A: reason`
- [x] T3 ADRs/rehearsal: `N/A (T2)`
- [x] Tier matches the work (T2), tier reason names exclusion checks performed, no required sections omitted
- [ ] **Approver citation spot-check: three citations verified by the approver before approval (recorded in §11).**

---

## 11. Approval Record

Required approvers: **one** (Tier T2).

| Plan version | Approver (name + role) | Decision | Scope approved | Source (link / quote) | Date | Spot-check & conditions |
|---|---|---|---|---|---|---|
| `v0.2` | User (Repo Owner) | `Approved` | R1–R5 (`INIT-03` Phase `F1`) | User chat message: "apply changes and start execution" (2026-12-12) | 2026-12-12 | Automated review Round 1 🟢 APPROVED; 1 MAJOR + 4 MINOR incorporated |
