# Governed Implementation Plan — Phase `A2-8c-2`: Proactive Due-Date Notifications & Financial Goals (`FEAT2-008`)

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-8c-2` — Proactive Due-Date Notification Center & Financial Goals Tracker (`FEAT2-008`) |
| Issue / ticket | `FEAT2-008` (`docs/plans/02-app-audit-v2/11-PRODUCT-GAPS-AND-FEATURE-ROADMAP.md:20`, `13-IMPLEMENTATION-ROADMAP.md:200`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it adds a new Mongoose model (`Goal` with soft-delete + piastre fields), two new Express route groups (`/api/notifications` and `/api/goals` mounted in `backend/server.js`), a Navbar notification bell popover (`NotificationBell.js`), and a new authenticated page (`/goals`, wired in `App.js`, `ProtectedRoute.js`, `Sidebar.js`, `CommandPalette.js`). Checked T3 exclusions: zero auth/RBAC/crypto changes, zero destructive migrations of existing collections, zero breaking API changes, and zero new npm dependencies; two-way door revertible via single PR `git revert`. |
| Plan version | `v0.3` |
| Date | `2026-12-12` |
| Status | `Approved` |
| Author | Antigravity AI Agent |

**Change log**
| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| v0.1 | 2026-12-12 | Initial governed plan for Phase `A2-8c-2` (`FEAT2-008`) after user-confirmed 3-way split of `A2-8c` | User confirmed Tier T2 and split (`A2-8c-1` merged `3690918` → `A2-8c-2` `FEAT2-008` → `A2-8c-3` `FEAT2-007`) | n/a |
| v0.2 | 2026-12-12 | Addressed automated review Round 1: cited exact registered deep-link routes (`frontend/src/App.js:178,197,207,215`), verified dynamic `syncIndexes.js:15-30` model discovery for `Goal`, and specified single-round-trip MongoDB 4.2+ pipeline `findOneAndUpdate` for atomic `contributeToGoal` status/amount sync | Automated plan review Round 1 (1 MAJOR + 2 MINOR) | No (pre-approval) |
| v0.3 | 2026-12-12 | Incorporated Round 2 minor improvements: excluded `status: 'archived'` from `contributeToGoal` (only auto-transition `'active'` → `'completed'`), synced `targetAmountInPiastres` & `status` in `updateGoal`, verified `Loan` is strictly P2P receivable (`balanceInPiastres = borrow - repay > 0`, `Loan.js:46-62`); recorded user approval | User approved ("apply minor changes and start execution") | No |

---

## 1. Summary

- **Problem / context:**
  1. FinStat has no consolidated alert center for upcoming/overdue financial obligations across modules: recurring bills (`RecurringBill`), credit card statement due dates (`CreditCard` + `computeAllCardSummaries`), maturing bank certificates (`Certificate`), and aged active P2P receivables (`Loan`, `backend/models/Loan.js:25-30` — which tracks `status: 'Active'` and `transactions[]` without a `dueDate` field).
  2. Users have no Financial Goals tracker (`Goal` model) to define savings/emergency-fund targets, log progress contributions, and monitor completion percentage and target dates.
- **Goal:** Deliver a read-only `GET /api/notifications/upcoming?days=7` aggregator + Navbar `NotificationBell` popover and a full-stack `Goal` CRUD module (`/api/goals` + `/goals` page with Privacy Mode & D19 mobile responsiveness) on branch `phase-a2-8c-2-notifications-goals`, passing all real-RS backend tests, frontend Jest/a11y tests, ESLint, `AGENTS.md` guardrails, and `vite build`.
- **Non-goals:**
  - Push/email/SMS delivery channels or external notification providers — strictly in-app notification center (`R5 Won't`).
  - Optional Lending/Real Estate ledger bridges & Multi-Bank Account design (`FEAT2-007`) — split into Phase `A2-8c-3` (`R6 Won't`).
  - Automatically debiting cash/bank ledger balances when updating a Goal's `currentAmount` — goals are lightweight savings trackers decoupled from `Expenditure` (`R7 Won't`).
- **Reversibility:** **Two-way door.** Additive `goals` collection, additive `/api/notifications` and `/api/goals` routes, additive `/goals` page and Navbar bell; revertible in a single `git revert`.
- **Baseline and current behavior (cited):**
  - `backend/server.js:98-112`: mounts domain routers under `/api/*`; neither `/api/notifications` nor `/api/goals` exists yet.
  - `backend/models/Loan.js:25-65`: `Loan` has `status: 'Active' | 'Repaid' | 'WrittenOff'`, `transactions[]`, and virtual `balanceInPiastres` (no `dueDate` field).
  - `frontend/src/components/Navbar.js:20-69`: renders Quick Jump (`Ctrl K`), Privacy Mode eye toggle, and contextual `Add New Log`; no notification bell.
  - `frontend/src/App.js:178,197,207,215`: registers `/expenditures/bills`, `/certificates/:id` (`CertificateDetailPage`), `/credit-cards`, and `/lending/loans/:id` (`LoanDetailPage`) inside `<ProtectedRoute />`.
  - `backend/scripts/syncIndexes.js:15-30`: `loadAllModels()` dynamically scans `backend/models/*.js` and calls `Model.createIndexes()` on every exported Mongoose model (no manual registration needed).

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R1** | Shall (`FEAT2-008` Notifications API) | `GET /api/notifications/upcoming?days=7` (`backend/routes/notifications.js`, `backend/services/notificationService.js`) shall validate `days` (`1..30`, default `7`) via Zod, strictly scope queries to `req.effectiveUserId` (`deletedAt: null`), and aggregate sorted alerts across: (a) `RecurringBill`s overdue (`< today`) or due within `[today, today + days]`, (b) `CreditCard`s with `amountDueThisMonth > 0` whose next `dueDay` falls within `[today, today + days]`, (c) active `Certificate`s maturing within `[today, today + 30d]` (or already past maturity while still active), and (d) active `Loan`s with `balanceInPiastres > 0` and no transaction activity for `>= 60` days (`Aged Receivable`). | Given seeded overdue/upcoming bills, unpaid credit card due, maturing certificate, and aged active P2P loan for User A (plus records for User B), When User A calls `GET /api/notifications/upcoming?days=7`, Then HTTP `200` returns `{ success: true, data: { totalCount, overdueCount, items[] } }` ordered by severity (`overdue` first) then date ascending, excluding User B's records, and invalid `days` returns `400`. | Must |
| **R2** | Story (`FEAT2-008` Notification Bell) | As a FinStat user on any authenticated page, I want an accessible Notification Bell in `Navbar.js` showing an unread/alert count badge and opening a popover listing my upcoming/overdue items with direct deep-links (e.g., `/expenditures/bills`, `/credit-cards`, `/certificates/:id`, `/lending/loans/:id`) so that I never miss a payment or maturity date. | Given an authenticated user in `<ProtectedRoute />`, When `NotificationBell` mounts, Then it fetches `/api/notifications/upcoming?days=7` (`suppressToast: true`), displays the count badge when `totalCount > 0`, opens an accessible popover (`aria-expanded`, `Escape`/outside-click close) showing itemized alerts with `.fs-privacy-mask` on amounts and working links, and passes `jest-axe` with 0 violations. | Must |
| **R3** | Shall (`FEAT2-008` Goals API) | The backend shall add `backend/models/Goal.js` (soft-delete plugin, integer piastres `targetAmountInPiastres` & `currentAmountInPiastres`, `name`, `category`, `targetDate`, `status: 'active'|'completed'|'archived'`, `notes`) and `backend/routes/goals.js` (`GET /api/goals`, `POST /api/goals`, `PUT /api/goals/:id`, `POST /api/goals/:id/contribute`, `DELETE /api/goals/:id`) with Zod validation (`goalSchemas.js`), multi-tenant `404` IDOR protection, `canModify` viewer `403` guards, and `idempotency` middleware on `POST` mutations. | Given a manager creates a goal (`targetAmount: 100000`, `currentAmount: 25000`), contributes `75000` via `POST /api/goals/:id/contribute`, edits, and soft-deletes it, Then exact piastre fields & derived `progressPct` (`100%`) auto-transition status to `'completed'`, cross-tenant access returns `404`, and viewers receive `403` on all write endpoints. | Must |
| **R4** | Story (`FEAT2-008` Goals UI) | As a FinStat user, I want a `/goals` Financial Goals page (linked in `Sidebar.js` and `CommandPalette.js`) showing summary KPIs, goal progress cards with progress bars, create/edit/contribute/delete actions (hidden for viewers via `ProtectedAction`, guarded by `useSubmitGuard`), and Privacy Mode masking so that I can track emergency funds and savings milestones. | Given an authenticated user visits `/goals`, When goals load, Then KPI summary cards and per-goal progress cards render with tokenized progress bars and `.fs-privacy-mask` on monetary figures; managers can create a goal, add a contribution (updating progress live), and delete a goal; viewers see read-only cards; and the page passes `jest-axe` with 0 violations. | Must |
| **R5** | — | External push/email/SMS notification delivery | *(In-app notification center only)* | Won't (this release) |
| **R6** | — | Optional Lending/Real Estate ledger bridges & Multi-Bank Account Design (`FEAT2-007`) | *(Split into Phase `A2-8c-3`)* | Won't (this release) |
| **R7** | — | Automatic `Expenditure` ledger debits on Goal contributions | *(Goals are decoupled savings progress trackers)* | Won't (this release) |

### Non-Functional Requirements (NFRs)
- **NFR1 (Security, Piastre Precision & Multi-Tenancy):** All goal amounts stored in integer piastres (`toPiastres`/`fromPiastres`); all `Goal` and notification queries scoped strictly to `req.effectiveUserId` (`deletedAt: null`); cross-tenant IDOR returns `404`; viewer mutations return `403`; zero runtime `console.*` (structured `pino` logging only).
- **NFR2 (Design System & Guardrails):** `NotificationBell.css` and `GoalsPage.css` use exclusively `var(--fs-*)` tokens (0 raw hex/named colors, 0 `!important`, 0 tone-token leaks in page CSS — use `.positive`/`.negative` utility classes), D22 `[data-fs-theme]` selectors, D19 responsive layout at `<= 768px`, and pass `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, and `ui-coverage.js --assert-allowlist`.
- **NFR3 (Accessibility & Test Safety):** `NotificationBell` and `GoalsPage` pass `jest-axe` (`expectNoA11yViolations`) with 0 violations; `NotificationBell` gracefully handles unmocked/rejected fetches so `SidebarNavbar.test.js` and `App.test.js` remain 100% green without `act(...)` crashes.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**
| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | `backend/models/Goal.js` using `softDeletePlugin` is automatically discovered by `backend/scripts/syncIndexes.js:15-30` (`loadAllModels()` dynamically scans `backend/models/*.js`). | `Goal.js` does not export a standard Mongoose model with `createIndexes` & `modelName`. | Verify `GoalSchema.index({ user: 1, deletedAt: 1, status: 1 })` in `Goal.js` and `loadAllModels()` includes `Goal` in RS integration tests. | 2026-12-12 | Agent |
| **A2** | Rendering `<NotificationBell />` inside `Navbar.js` (fetching `getUpcomingNotifications` with `{ suppressToast: true }`) will not break `SidebarNavbar.test.js`, `PrivacyMode.test.js`, or `App.test.js` when guarded with `typeof notificationService.getUpcomingNotifications === 'function'` and unmount cleanup (`isMounted` + `AbortController`). | Existing Navbar/App tests fail on unhandled fetch rejection. | Run `SidebarNavbar.test.js`, `PrivacyMode.test.js`, and `App.test.js` in W3. | 2026-12-12 | Agent |
| **A3** | `Goal` contribution (`POST /api/goals/:id/contribute`) can use a single-round-trip MongoDB 4.2+ aggregation pipeline `findOneAndUpdate` scoped by `{ _id: id, user: userId, deletedAt: null }` to atomically increment `currentAmountInPiastres`, derive `currentAmount`, and transition `status` to `'completed'` when `currentAmountInPiastres >= targetAmountInPiastres`. | Pipeline update syntax fails on `MongoMemoryReplSet` or leaves `currentAmount`/`status` out of sync. | Verify single-round-trip atomic pipeline `findOneAndUpdate` in RS integration test T2 (including reaching 100% target). | 2026-12-12 | Agent |

**Constraints**
- Zero new npm dependencies (`lucide-react` `Bell`, `Target`, `Plus`, `Trash2`, `CheckCircle2`, `Calendar`, `AlertTriangle` already installed).
- Backend: thin Express routes + pure domain services (`notificationService.js`, `goalService.js`) + Zod validation (`goalSchemas.js`) + `pino` logging.
- Frontend: `AGENTS.md` guardrails, D22 `[data-fs-theme]`, Privacy Mode `.fs-privacy-mask`, `useSubmitGuard` on goal create/contribute mutations.

**Dependencies**
- Existing models (`RecurringBill`, `CreditCard`, `Certificate`, `Loan`, `Person`), `creditCardService.computeAllCardSummaries`, `softDeletePlugin`, `idempotency` middleware, `apiClient`, `ProtectedAction`, `useSubmitGuard`.

**Open Questions**
- None (Tier T2 and 3-way split confirmed by user).

---

## 4. Technical Design

### 4.1 Proactive Due-Date Notifications (`R1`, `R2`)
- **`backend/services/notificationService.js` (NEW):**
  - `getUpcomingNotifications(userId, days = 7, now = new Date())`:
    - Queries in parallel (`Promise.all`):
      1. `RecurringBill.find({ user: userObjectId, isActive: true, deletedAt: null, nextDueDate: { $lte: windowEnd } }).lean()` → alerts with `severity: nextDueDate < todayStart ? 'overdue' : 'upcoming'`, `link: '/expenditures/bills'` (`App.js:178`).
      2. `CreditCard.find({ user: userObjectId, deletedAt: null }).lean()` + `computeAllCardSummaries` → for cards with `amountDueThisMonth > 0` whose next `dueDay` falls within `[todayStart, windowEnd]`, emit alert with `link: '/credit-cards'` (`App.js:207`).
      3. `Certificate.find({ user: userObjectId, deletedAt: null, status: 'active', maturityDate: { $lte: certWindowEnd } }).lean()` (`certWindowEnd = todayStart + 30d`) → emit `'overdue'` if `maturityDate < todayStart` else `'upcoming'`, `link: '/certificates/' + cert._id` (verified registered at `App.js:197`).
      4. `Loan.find({ user: userObjectId, status: 'Active', deletedAt: null }).populate('person', 'name').lean()` → compute `balanceInPiastres` (`borrow - repay`); if `balanceInPiastres > 0` and latest transaction date (or `createdAt`) is `>= 60` days old, emit `'info'`/`'overdue'` aged-receivable alert with `link: '/lending/loans/' + loan._id` (verified registered at `App.js:215`).
    - Sorts alerts (`overdue` first, then `upcoming`, then `dueDate` asc), returns `{ days, totalCount, overdueCount, items }`.
- **`backend/routes/notifications.js` (NEW) & `backend/server.js`:**
  - `GET /api/notifications/upcoming` (`auth`, `validate({ query: upcomingNotificationsQuerySchema })`, `asyncHandler`), mounted at `/api/notifications` in `backend/server.js`.
- **`frontend/src/services/notificationService.js` (NEW):**
  - `getUpcomingNotifications(days = 7, options = {})` calling `apiClient.get('/notifications/upcoming?days=...', { suppressToast: true, ...options })`.
- **`frontend/src/components/common/NotificationBell.js` & `NotificationBell.css` (NEW) + `Navbar.js`:**
  - Bell button (`data-testid="notification-bell-btn"`, `aria-expanded={open}`, `aria-label="Notifications..."`) with numeric count badge when `totalCount > 0`.
  - Popover lists upcoming/overdue alerts with severity badge, date, `.fs-privacy-mask` amount, and `<Link>` deep-link (closing popover on click, `Escape`, or outside click).
  - Mounted in `Navbar.js` right next to Quick Jump & Privacy Mode toggle.

### 4.2 Financial Goals CRUD & Tracker (`R3`, `R4`)
- **`backend/models/Goal.js` (NEW):**
  - Fields: `user` (ObjectId, ref `'User'`, required), `name` (String, required, trim, max 100), `category` (String, default `'Emergency Fund'`, max 60), `targetAmount` (Number, required, min 1), `targetAmountInPiastres` (Number, required), `currentAmount` (Number, default 0, min 0), `currentAmountInPiastres` (Number, default 0), `targetDate` (Date, optional), `status` (`'active' | 'completed' | 'archived'`, default `'active'`), `notes` (String, max 500, default `''`).
  - Uses `softDeletePlugin`; compound index `{ user: 1, deletedAt: 1, status: 1 }`.
- **`backend/validationSchemas/goalSchemas.js` (NEW):**
  - `createGoalSchema`, `updateGoalSchema`, `contributeGoalSchema` (`{ amount: z.number().positive() }`), `goalParamsSchema`, `upcomingNotificationsQuerySchema`.
- **`backend/services/goalService.js` (NEW):**
  - `listGoals(userId)`: returns non-deleted goals with computed `progressPct` (`min(100, round(currentP / targetP * 100))`), `remainingAmount`, plus aggregate summary (`totalTarget`, `totalSaved`, `activeCount`, `completedCount`).
  - `createGoal({ userId, data, canModify })`: enforces `canModify` (`403`), stores integer piastres, auto-marks `'completed'` if `currentAmount >= targetAmount`.
  - `updateGoal({ userId, id, data, canModify })`: enforces `canModify` (`403`), multi-tenant `{ _id: id, user: userId, deletedAt: null }` (`404` on miss); recalculates `targetAmountInPiastres` / `currentAmountInPiastres` when amounts change and re-evaluates `status` (`'active'` → `'completed'` if `currentAmountInPiastres >= targetAmountInPiastres`).
  - `contributeToGoal({ userId, id, amount, canModify })`: enforces `canModify` (`403`), rejects archived goals (`409` if `status === 'archived'`), runs a single-round-trip MongoDB 4.2+ aggregation-pipeline `findOneAndUpdate` scoped to `{ _id: id, user: userId, deletedAt: null, status: { $ne: 'archived' } }` that atomically adds `deltaP` to `currentAmountInPiastres`, derives `currentAmount = currentAmountInPiastres / 100`, and transitions `status` from `'active'` to `'completed'` when `currentAmountInPiastres >= targetAmountInPiastres`.
  - `deleteGoal({ userId, id, canModify })`: enforces `canModify` (`403`), soft-deletes (`deletedAt: new Date()`) scoped to user (`404` on miss).
- **`backend/routes/goals.js` (NEW) & `backend/server.js`:**
  - `GET /`, `POST /` (`idempotency`), `PUT /:id`, `POST /:id/contribute` (`idempotency`), `DELETE /:id`; mounted at `/api/goals`.
- **`frontend/src/services/goalService.js` (NEW):**
  - `getGoals`, `createGoal`, `updateGoal`, `contributeToGoal`, `deleteGoal`.
- **`frontend/src/pages/goals/GoalsPage.js` & `GoalsPage.css` (NEW):**
  - Summary KPI strip (Total Saved, Total Target, Active Goals, Completed — monetary values with `.fs-privacy-mask`).
  - Responsive grid of Goal cards showing name, category chip, status badge, tokenized progress bar (`style={{ '--fs-progress': `${pct}%` }}` — compliant with `AGENTS.md` inline-style rule!), saved/target amounts (`.fs-privacy-mask`), target date, inline "+ Contribute" action, and Delete action (write actions wrapped in `<ProtectedAction hide={true}>` and guarded by `useSubmitGuard`).
  - Create Goal modal/panel (`data-testid="create-goal-form"`).
- **Routing & Navigation:**
  - Lazy-load `GoalsPage` at `/goals` in `frontend/src/App.js` + add `/goals` to `ROUTE_CONFIG.basicRoutes` in `frontend/src/components/ProtectedRoute.js`.
  - Add `/goals` ("Financial Goals") to `overview` hub in `frontend/src/components/Sidebar.js` and `ROUTE_CATALOG` in `frontend/src/components/common/CommandPalette.js`.

### Files to Create / Modify
- `[NEW]` `backend/models/Goal.js`
- `[NEW]` `backend/validationSchemas/goalSchemas.js`
- `[NEW]` `backend/services/notificationService.js`
- `[NEW]` `backend/services/goalService.js`
- `[NEW]` `backend/routes/notifications.js`
- `[NEW]` `backend/routes/goals.js`
- `[MODIFY]` `backend/server.js` (mount `/api/notifications` & `/api/goals`)
- `[NEW]` `frontend/src/services/notificationService.js`
- `[NEW]` `frontend/src/services/goalService.js`
- `[NEW]` `frontend/src/components/common/NotificationBell.js` & `NotificationBell.css`
- `[MODIFY]` `frontend/src/components/Navbar.js` (mount `<NotificationBell />`)
- `[NEW]` `frontend/src/pages/goals/GoalsPage.js` & `GoalsPage.css`
- `[MODIFY]` `frontend/src/App.js`, `frontend/src/components/ProtectedRoute.js`, `frontend/src/components/Sidebar.js`, `frontend/src/components/common/CommandPalette.js`
- `[NEW]` `backend/tests/integration/notificationsAndGoals.test.js` (real RS tests for R1, R3)
- `[NEW]` `frontend/src/pages/goals/__tests__/NotificationsAndGoals.test.js` (unit + `jest-axe` tests for R2, R4)
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`

### Decision-Gate Answers (for §5)
- **Compatibility:** Strictly additive model (`Goal`), additive endpoints (`/api/notifications/upcoming`, `/api/goals/*`), additive `/goals` route and Navbar bell. **SemVer minor**.
- **Security (STRIDE):** All routes protected by `auth` + `req.effectiveUserId` scoping (`404` on cross-tenant IDOR); `canModify` blocks viewers (`403`) on all Goal writes; Zod validates all query/body/param inputs; `idempotency` on `POST` mutations.
- **Data and privacy:** `Goal` records scoped by `user` ObjectId; all monetary displays in `NotificationBell` and `GoalsPage` carry `.fs-privacy-mask`; zero raw balances logged in `pino`.

### Quality Attributes Affected (ISO/IEC 25010)
- **Functional Suitability & Usability:** Verified by R1–R4.
- **Security & Data Integrity:** Verified by NFR1.
- **Maintainability & Accessibility:** Verified by NFR2, NFR3.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|---|---|---|---|---|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Strictly additive `Goal` model, endpoints, `/goals` route, and Navbar bell; zero breaking changes. **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | `auth` + `req.effectiveUserId` (`404` IDOR), `canModify` (`403` viewer), Zod schemas, `idempotency` on `POST` writes. |
| Standards: ESLint (backend 9 + frontend 8), Stylelint, `AGENTS.md` guards | GATE | Verification | `Verified` | Backend ESLint 9 (`--max-warnings=0`, 8 files, 0 warnings), Frontend ESLint 8 (`--max-warnings=0`, 9 files, 0 warnings), Stylelint (`NotificationBell.css`, `GoalsPage.css`), `tokens.js --check --fonts`, `lint-tones.js` (69 page / 72 total CSS, 0 violations), `lint-ratchet.js` (71 CSS, 0 regressions), `testid-guard.js`, `ui-coverage.js --assert-allowlist` (78 routes) — all exited `0`. |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audit confirmed 0 secrets; test JWT uses synthetic `test-jwt-secret-a2-8c-2`. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved merge ("commit Phase A2-8c-2, merge into main, and push", 2026-12-12). |
| CI: all checks pass | GATE | Verification | `Planned` | Local `vite build` (`13.88s`, 2,051 modules), backend RS Jest, frontend Jest, and linters green; GitHub Actions CI runs on push. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | `Goal` scoped by `user` ObjectId; `.fs-privacy-mask` on all monetary UI elements; zero raw balances in `pino` logs. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Working on dedicated branch `phase-a2-8c-2-notifications-goals`. |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `Verified` | Zero new npm dependencies added (`package.json` untouched). |
| Observability: structured `pino` logging (0 runtime `console.*`) | RECORD | Verification | `Verified` | `notificationService.js` & `goalService.js` log exclusively via `backend/utils/logger.js` (`pino`), 0 runtime `console.*`. |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` (`[Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Backend Real-RS Integration Tests (`backend/tests/integration/notificationsAndGoals.test.js`):** Real `MongoMemoryReplSet` verifying `GET /api/notifications/upcoming` (overdue/upcoming bills, unpaid credit card due, maturing certificate, aged P2P loan, tenant isolation, `400` on invalid `days`) and full `Goal` lifecycle (`POST`, `GET`, `POST /:id/contribute` auto-completing at 100%, `PUT`, `DELETE` soft-delete, cross-tenant `404`, viewer `403`, integer piastre accuracy).
- **Frontend Component & A11y Tests (`frontend/src/pages/goals/__tests__/NotificationsAndGoals.test.js`):** `NotificationBell` count badge, popover open/close, deep-links, `.fs-privacy-mask`, `jest-axe`; `GoalsPage` render, create goal, contribute with `Idempotency-Key`, delete, viewer read-only hiding, `.fs-privacy-mask`, and `jest-axe`.
- **Regression & Guardrails:** `App.test.js`, `SidebarNavbar.test.js`, `PrivacyMode.test.js`, `calculations.spec.js`, ESLint (`--max-warnings=0`), all 6 `AGENTS.md` guardrails, and `vite build`.

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|---|---|---|---|---|---|
| **T1** | R1, NFR1 | Backend Integration (RS) | Seed overdue bill, upcoming card due, maturing certificate, and 65-day-old active P2P loan for User A + records for User B; call `GET /api/notifications/upcoming?days=7` & `?days=99` | Returns all 4 User A alerts sorted with overdue first, excludes User B, and returns `400` on `days=99` | Omitting any alert source, tenant filter, or `days` validation fails T1 |
| **T2** | R3, NFR1 | Backend Integration (RS) | Exercise `POST /api/goals`, `GET /api/goals`, `POST /api/goals/:id/contribute` (reaching target), `PUT`, `DELETE`, cross-tenant `PUT`/`DELETE`, and viewer `POST` | Exact integer piastres stored, `status` auto-transitions to `'completed'` at 100%, cross-tenant returns `404`, viewer returns `403`, soft-deleted goal excluded from `GET` | Breaking piastre math, auto-complete, IDOR `404`, or viewer `403` fails T2 |
| **T3** | R2, R4, NFR2, NFR3 | Frontend Component + A11y | Render `NotificationBell` and `GoalsPage`: open bell popover, verify links & `.fs-privacy-mask`; create goal, contribute with `Idempotency-Key`, verify viewer hides write actions, and run `expectNoA11yViolations` | Both components render cleanly, pass `jest-axe` with 0 violations, and guard double-submits | Breaking popover accessibility, progress rendering, or viewer gating fails T3 |
| **T4** | NFR2 | Regression, Guardrails & Build | Run `App.test.js`, `SidebarNavbar.test.js`, `PrivacyMode.test.js`, `calculations.spec.js`, backend/frontend ESLint (`--max-warnings=0`), all 6 `AGENTS.md` guardrails, and `vite build` | All checks exit `0` | Introducing raw hex, tone-token leak in page CSS, or broken Navbar tests fails T4 |

**Traceability checks:**
- [x] Every Must requirement (R1–R4) has at least one falsifiable test (T1–T3).
- [x] Every requirement except `Won't` rows (R5–R7) has acceptance criteria.
- [x] No orphan tests.

**Coverage targets:**
- >= 80% line coverage on new `notificationService.js` and `goalService.js`.

**Regression suites required to pass:**
- `backend/tests/integration/notificationsAndGoals.test.js`, `frontend/src/pages/goals/__tests__/NotificationsAndGoals.test.js`, `frontend/src/App.test.js`, `frontend/src/components/__tests__/SidebarNavbar.test.js`, `frontend/src/context/__tests__/PrivacyMode.test.js`, `frontend/tests/calculations.spec.js`.

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R4) implemented and verified
- [x] All planned tests (T1–T4 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Backend ESLint 9 & Frontend ESLint 8 (`--max-warnings=0`) + all 6 `AGENTS.md` guardrails green
- [x] **[GATE]** `cd frontend && npm run build` (`vite build`) succeeds
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [x] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` *(except post-commit Review & CI gates)*
- [x] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** `TOP3` | `NotificationBell` mounted in `Navbar.js` triggers unhandled fetch warnings or breaks existing `SidebarNavbar.test.js` / `PrivacyMode.test.js` | 2 | 2 | **4 (Med)** | Y | Guard `typeof notificationService.getUpcomingNotifications === 'function'`, pass `{ suppressToast: true, signal }`, and cancel state updates on unmount | Mock `notificationService` if any existing test spies on global `fetch` | Agent | Frontend Jest T4 | 2026-12-12 |
| **K2** `TOP3` | `GoalsPage.css` progress bar inline style triggers `no-restricted-syntax` ESLint rule | 1 | 2 | **2 (Low)** | Y | Use CSS custom property `style={{ '--fs-progress': `${pct}%` }}` (explicitly sanctioned by `frontend/.eslintrc.json:42`) with `width: var(--fs-progress)` in `GoalsPage.css` | Verified immediately by ESLint `--max-warnings=0` | Agent | Frontend ESLint T4 | 2026-12-12 |
| **K3** `TOP3` | Concurrent `POST /api/goals/:id/contribute` calls lose updates or desync `status` if read-modify-write isn't atomic | 1 | 3 | **3 (Low)** | Y | Use a single-round-trip MongoDB 4.2+ pipeline `findOneAndUpdate` scoped to `{ _id: id, user: userId, deletedAt: null }` updating `currentAmountInPiastres`, `currentAmount`, and `status` atomically | Protected by `idempotency` middleware on HTTP layer too | Agent | Backend RS test T2 | 2026-12-12 |

---

## 9. Delivery Plan

- **Estimation basis:** Full-stack feature adding 1 Mongoose model, 2 services, 2 route groups, 1 Navbar widget, and 1 new page.
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **W1** | Create branch `phase-a2-8c-2-notifications-goals`; create `Goal.js`, `goalSchemas.js`, `notificationService.js`, `goalService.js`, `routes/notifications.js`, `routes/goals.js`; mount in `backend/server.js` | — | 1.5–2.0 h | R1, R3 |
| **W2** | Create `notificationService.js` & `goalService.js` (frontend), `NotificationBell.js`/`.css` (wired in `Navbar.js`), `GoalsPage.js`/`.css` (wired in `App.js`, `ProtectedRoute.js`, `Sidebar.js`, `CommandPalette.js`) | W1 | 1.5–2.0 h | R2, R4 |
| **W3** | Write backend RS suite (`notificationsAndGoals.test.js`) and frontend Jest/a11y suite (`NotificationsAndGoals.test.js`), run all regression/ESLint/guardrail/build gates, and update `CHANGELOG.md` & `14-PHASE-EXECUTION-LOG.md` | W2 | 1.0–1.5 h | T1–T4, DoD |

- **WBS Baseline:** Total **4.75 h** (sum of range midpoints: `1.75 + 1.75 + 1.25`), task count **3**.
- **Milestones:** M1 (Backend notifications + Goal CRUD + RS tests green, Confidence: High) → M2 (Frontend NotificationBell + GoalsPage + Jest/a11y + guardrails + `vite build` green, Confidence: High).
- **Rollout:** Merge `phase-a2-8c-2-notifications-goals` into `main` after local verification & user review.
- **Rollback plan:** Single-PR `git revert`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all 3 tasks (W1–W3) in ~12 min wall-clock agent execution vs **4.75 h** WBS baseline (0 scope additions; caught and resolved Mongoose 8 `updatePipeline: true` for atomic pipeline `findOneAndUpdate`, `CreditCard` `limit` fixture field, and canonical `tokens.json` names `--fs-row-hover`/`--fs-surface-raised`/`--fs-text-3`).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R4) has at least one falsifiable test (T1–T3); no orphan tests
- [x] Every NFR (NFR1–NFR3) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=4`, `K2=2`, `K3=3`)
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
| `v0.3` | User (Repo Owner) | `Approved` | R1–R4 (`FEAT2-008`) | User chat message: "apply minor changes and start execution" (2026-12-12) | 2026-12-12 | Automated review Round 2 🟢 APPROVED (0 Blockers, 0 Major); 2 MINOR items incorporated |
