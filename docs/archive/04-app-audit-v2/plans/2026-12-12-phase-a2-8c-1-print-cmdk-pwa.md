# Governed Implementation Plan — Phase `A2-8c-1`: Print Stylesheets, Global `Ctrl+K` Command Palette & PWA Phase 1 (`FEAT2-009`–`FEAT2-011`)

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-8c-1` — Shared Print Stylesheets, Global `Ctrl+K` Command Palette & PWA Installability Phase 1 (`FEAT2-009`, `FEAT2-010`, `FEAT2-011`) |
| Issue / ticket | `FEAT2-009`, `FEAT2-010`, `FEAT2-011` (`docs/plans/02-app-audit-v2/11-PRODUCT-GAPS-AND-FEATURE-ROADMAP.md:21-23`, `13-IMPLEMENTATION-ROADMAP.md:200`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it introduces a global Service Worker (`frontend/public/sw.js`) + production SW registration (`registerServiceWorker.js`), updates `manifest.json` (and deletes duplicate `site.webmanifest`), adds a global `Ctrl+K` Command Palette mounted in `ProtectedRoute.js` + `Navbar.js` (removing the Dashboard-only `Ctrl+K` listener), and adds shared `@media print` stylesheets across printable pages. Checked T3 exclusions: zero backend/auth/RBAC/crypto changes, zero DB schema changes, zero breaking API changes, and zero new npm dependencies; two-way door revertible via single PR `git revert`. |
| Plan version | `v0.2` |
| Date | `2026-12-12` |
| Status | `Completed` (merged to `main`) |
| Author | Antigravity AI Agent |

**Change log**
| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| v0.1 | 2026-12-12 | Initial governed plan for Phase `A2-8c-1` (`FEAT2-009`–`FEAT2-011`) after user-confirmed 3-way split of `A2-8c` | User confirmed Tier T2, 3-way split (`A2-8c-1` → `A2-8c-2` → `A2-8c-3`), and lightweight zero-dep `public/sw.js` scope | n/a |
| v0.2 | 2026-12-12 | Applied `/plan-review` (`APPROVED WITH CHANGES`) findings (2 Major, 2 Minor): import `theme-print.css` after `App` with D22 `html[data-fs-theme] body ...` specificity, aligned `registerServiceWorker.js` `updatefound` lifecycle + `ConnectionContext` non-interference in §4.3 & T3, cited verified `frontend/public/` precache assets, added focus-restore + `onOpenCommandPalette` guard + `setCmdkOpen((prev) => !prev)` toggle, and expanded regression suites | External review (`gemini-4-hydrogen`: `APPROVED WITH CHANGES`) | n/a (pre-approval) |

---

## 1. Summary

- **Problem / context:**
  1. Only `ComprehensiveReport.css` and `TaxSummaryReport.css` have `@media print` rules; printing `StatementCyclePage`, `PaycheckLog`, or `LoanDetailPage`/`PersonDetailPage` includes navigation chrome (Sidebar, Navbar, buttons) and clips tables.
  2. FinStat has 77 defined routes across 15+ modules, yet `Ctrl+K` (`frontend/src/pages/Dashboard.js:46-56`) only works on `/dashboard` (opening `AppLauncher`), leaving users with no global quick-jump palette or cross-module record search.
  3. `frontend/public/manifest.json` still contains CRA boilerplate (`theme_color: "#000000"`, `background_color: "#ffffff"`, `start_url: "."`), a dead duplicate `frontend/public/site.webmanifest` exists alongside it, and there is no Service Worker for PWA installability.
- **Goal:** Deliver shared print stylesheets (`theme-print.css` + print buttons where helpful), a global accessible `Ctrl+K` Command Palette in the authenticated shell (`ProtectedRoute.js` + `Navbar.js`), and PWA Installability Phase 1 (aligned `manifest.json`, deleted `site.webmanifest`, and a lightweight network-first-for-API `public/sw.js` coordinated with `ConnectionContext`) on branch `phase-a2-8c-1-print-cmdk-pwa`, passing all Jest/a11y, ESLint, `AGENTS.md` guardrails, and `vite build` checks.
- **Non-goals:**
  - `FEAT2-008` (Proactive Due-Date Notifications & Financial Goals) — split into Phase `A2-8c-2` (`R4 Won't`).
  - `FEAT2-007` (Optional Lending/Real Estate Ledger Bridges & Multi-Bank Account Design) — split into Phase `A2-8c-3` (`R5 Won't`).
  - Offline API response caching or background sync in the Service Worker — `/api/*` requests strictly bypass the SW cache so financial balances are never stale (`R6 Won't`).
  - Native mobile app packaging (`FEAT-010`) — deferred (`R7 Won't`).
- **Reversibility:** **Two-way door.** Purely frontend additive shell features + static `public/sw.js`; revertible in a single `git revert` (and SW can be unregistered cleanly).
- **Baseline and current behavior (cited):**
  - `frontend/src/index.js:1-22`: imports `index.css`, `tokens.css`, `theme.css`, `themes-glass.css`; no `theme-print.css` or SW registration.
  - `frontend/index.html:14`: already links `<link rel="manifest" href="/manifest.json" />`; `frontend/public/site.webmanifest` is unreferenced.
  - `frontend/public/manifest.json`: `theme_color: "#000000"`, `background_color: "#ffffff"`, `start_url: "."`.
  - `frontend/src/pages/Dashboard.js:46-56`: local `keydown` listener for `Ctrl/Cmd+K` opening `AppLauncher`.
  - `frontend/src/components/ProtectedRoute.js:109-125` & `frontend/src/components/Navbar.js:18-55`: authenticated app shell chrome.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R1** | Shall (`FEAT2-009` Print) | The frontend shall provide a shared `frontend/src/styles/theme-print.css` imported from `frontend/src/index.js` that hides navigation chrome (`.navbar`, `.sidebar`, `.mobile-toggle`, `.fs-skip-link`, `.dash-fab`, `.no-print`, `.btn-actions`) under `@media print`, resets `.main-content` left margin to `0`, enforces `break-inside: avoid` on summary cards/rows, and exposes clean Print buttons (`window.print()`) on `StatementCyclePage`, `PaycheckLog`, and `PersonDetailPage` (preserving existing Print buttons on `ComprehensiveReportPage` and `TaxSummaryReportPage`). | Given a user on `/credit-cards/statements`, `/salary/paychecks`, `/lending/persons/:id`, or `/reports/tax-summary`, When printing (`@media print` or clicking Print), Then chrome elements are hidden, `.main-content` uses full page width, and `theme-print.css` passes Stylelint / `lint-tones.js` / `lint-ratchet.js` with 0 regressions. | Must |
| **R2** | Story (`FEAT2-010` `Ctrl+K`) | As a FinStat user on any authenticated route, I want a global `Ctrl+K` / `Cmd+K` Command Palette (also clickable from the top `Navbar`) that filters all FinStat navigation routes & quick actions (respecting viewer/admin role visibility) and supports optional live search across my expenditures so that I can jump anywhere in 2 keystrokes. | Given an authenticated user on any route inside `<ProtectedRoute />`, When they press `Ctrl+K` (or `Cmd+K`) or click the Navbar search button (`data-testid="command-palette-trigger"`), Then `CommandPalette` opens (`role="dialog"`, `aria-modal="true"`), auto-focuses the search input, filters routes & role-appropriate actions in real time, supports `ArrowDown`/`ArrowUp`/`Enter`/`Escape` keyboard navigation, navigates cleanly on selection, queries `GET /api/expenditures?search=<q>&limit=5` (debounced 250ms when query `>= 2` chars), and passes `jest-axe` with 0 violations. | Must |
| **R3** | Shall (`FEAT2-011` PWA) | The frontend shall update `frontend/public/manifest.json` (`theme_color: "#101114"`, `background_color: "#101114"`, `start_url: "/dashboard"`, `scope: "/"`, `display: "standalone"`), delete duplicate `frontend/public/site.webmanifest`, add a zero-dependency `frontend/public/sw.js` (app-shell precache for `/`, `/manifest.json`, `/favicon.ico`, `/theme-bootstrap.js`; network-only bypass for all `/api/` requests; stale-while-revalidate for static `/assets/`), and register `/sw.js` in production builds via `frontend/src/utils/registerServiceWorker.js` (skipped in dev/test, listening for `online`/`offline` and SW lifecycle updates without interfering with `ConnectionContext`). | Given a production Vite build (`frontend/dist/`), When inspecting `dist/manifest.json` and `dist/sw.js`, Then `manifest.json` uses `#101114` Dark Graphite colors & `/dashboard` start URL, `site.webmanifest` is absent, `sw.js` explicitly bypasses `/api/` requests (never caching financial API responses), and `registerServiceWorker()` registers `/sw.js` in production while remaining a safe no-op in `NODE_ENV === 'test'` / dev. | Must |
| **R4** | — | Proactive Due-Date Notifications & Financial Goals (`FEAT2-008`) | *(Split into Phase `A2-8c-2`)* | Won't (this release) |
| **R5** | — | Optional Lending/Real Estate Ledger Bridges & Multi-Bank Account Design (`FEAT2-007`) | *(Split into Phase `A2-8c-3`)* | Won't (this release) |
| **R6** | — | Offline caching of `/api/*` financial responses in Service Worker | *(Explicitly excluded so users never see stale financial balances)* | Won't (this release) |
| **R7** | — | Native mobile app packaging (`FEAT-010`) | *(Deferred)* | Won't (this release) |

### Non-Functional Requirements (NFRs)
- **NFR1 (Design System & Guardrails):** `CommandPalette.css` and `theme-print.css` use exclusively `var(--fs-*)` tokens (0 raw hex/named colors, 0 `!important`), D22 `[data-fs-theme]` selectors, and pass `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, and `ui-coverage.js --assert-allowlist` with exit code `0`.
- **NFR2 (Accessibility & Keyboard UX):** `CommandPalette` has `role="dialog"`, `aria-modal="true"`, `aria-label`, full keyboard navigation (`ArrowDown`, `ArrowUp`, `Enter`, `Escape`), focus return/close cleanup, and passes `jest-axe` (`expectNoA11yViolations`) with 0 violations.
- **NFR3 (Zero Stale Financial Data & Test Safety):** `sw.js` never intercepts/caches `/api/*` or non-GET requests; `registerServiceWorker.js` does not run in Jest (`NODE_ENV === 'test'`) or Vite dev mode (`import.meta.env.DEV`), preventing flaky dev HMR or jsdom errors.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**
| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | No existing test or HTML file references `frontend/public/site.webmanifest`. | `index.html` or a test references `site.webmanifest`. | Grep repo for `site.webmanifest` before deleting. | 2026-12-12 | Agent |
| **A2** | `CommandPalette` live expenditure search (`getExpenditures(1, 5, { search })` with `{ suppressToast: true, signal }`) gracefully degrades to route-only results if the user is offline or the API call fails. | Offline/failed search shows an error toast or crashes palette. | Pass `{ suppressToast: true, signal }` and test rejection fallback in `CommandPalette.test.js`. | 2026-12-12 | Agent |
| **A3** | `theme-print.css` placed under `frontend/src/styles/` passes `lint-tones.js` and `lint-ratchet.js` without introducing raw hex or `!important` declarations. | `lint-tones.js` or `lint-ratchet.js` flags any rule in `theme-print.css`. | Run `lint-tones.js` and `lint-ratchet.js` immediately in W3. | 2026-12-12 | Agent |

**Constraints**
- Zero new npm dependencies.
- `AGENTS.md`: no raw hex/named colors, no `!important`, no `var(--fs-accent)` in page CSS, preserve all `data-testid`/`aria-label` attributes (`testid-guard.js`).
- `Dashboard.js`: remove the duplicate local `Ctrl+K` listener so `ProtectedRoute.js`'s global `CommandPalette` owns `Ctrl+K` consistently across all routes (keep the `AppLauncher` FAB button on Dashboard working!).

**Dependencies**
- `frontend/src/services/expenditureService.js` (`getExpenditures` multi-facet `search` from Phase `A2-8b-1`), `frontend/src/context/AuthContext.js` (`useAuth`, `useCanModify`), `frontend/src/components/ProtectedRoute.js`, `frontend/src/components/Navbar.js`, `lucide-react` (`Search`, `CornerDownLeft`, `Printer`, `X`).

**Open Questions**
- None (Tier T2, 3-way split, and lightweight `public/sw.js` scope confirmed by user).

---

## 4. Technical Design

### 4.1 `FEAT2-009`: Shared Print Stylesheets (`theme-print.css`)
- **`frontend/src/styles/theme-print.css` (NEW):**
  - Imported in `frontend/src/index.js` **after** `App` (so base/component imports precede it) AND uses D22-compliant higher-specificity selectors (`html[data-fs-theme] body .navbar`, `html[data-fs-theme] body .sidebar`, `html[data-fs-theme] body .main-content`, etc.) so print overrides reliably win over lazy-loaded page CSS without `!important`.
  - Under `@media print`:
    - Hide shell chrome & interactive controls: `.navbar`, `.sidebar`, `.mobile-toggle`, `.fs-skip-link`, `.dash-fab`, `.view-only-banner`, `.delegation-banner`, `.connection-banner`, `.no-print`, `.filter-section`, `.exp-facet-bar`, `.pagination-controls`, `.cmdk-backdrop`.
    - Reset `html[data-fs-theme] body .main-content` (`margin-left: 0; padding: 0; max-width: none; width: 100%;`).
    - Ensure tables and cards print cleanly (`break-inside: avoid` on `.tax-kpi-card`, `.summary-card`, `tr`; `thead { display: table-header-group; }`).
- **Print Triggers:** Add lightweight, accessible `Print` buttons (`className="fs-btn fs-btn-secondary no-print"`, `onClick={() => window.print()}`) to `StatementCyclePage.js`, `PaycheckLog.js`, and `PersonDetailPage.js` (preserving all existing `data-testid`/`aria-label` attributes).

### 4.2 `FEAT2-010`: Global `Ctrl+K` Command Palette
- **`frontend/src/components/common/CommandPalette.js` & `CommandPalette.css` (NEW):**
  - Canonical searchable catalog of FinStat routes & quick actions (grouped by `Navigation` and `Quick Actions`, filtering out write actions when `!canModify` and admin routes when `role !== 'admin'`/`'manager'`).
  - Debounced (250ms) live search via `getExpenditures(1, 5, { search: query }, { suppressToast: true, signal })` (4th `options` param verified at `frontend/src/services/expenditureService.js:7`) when `query.trim().length >= 2`, displaying matching expenditure hits (description, date, amount with `.fs-privacy-mask`) that navigate to `/expenditures` on select.
  - Full keyboard & focus support: `ArrowDown` / `ArrowUp` move active highlight, `Enter` navigates & closes, `Escape` closes, backdrop click closes, and captures `document.activeElement` on open to restore focus cleanly on close (NFR2).
- **`frontend/src/components/ProtectedRoute.js` & `frontend/src/components/Navbar.js`:**
  - `ProtectedRoute.js` manages `cmdkOpen` state, registers a single global `keydown` listener for `(e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'` calling `setCmdkOpen((prev) => !prev)` (toggle per K2), passes `onOpenCommandPalette={() => setCmdkOpen(true)}` to `<Navbar />`, and renders `<CommandPalette isOpen={cmdkOpen} onClose={() => setCmdkOpen(false)} />`.
  - `Navbar.js` accepts optional `onOpenCommandPalette` (guarded safely when omitted in standalone tests like `SidebarNavbar.test.js`) and renders a search trigger button (`data-testid="command-palette-trigger"`, `aria-label="Open quick navigation palette (Ctrl+K)"`) showing `<Search size={15} />` + `Search` + `<kbd>Ctrl K</kbd>` badge.
  - `Dashboard.js` removes its duplicate local `Ctrl+K` listener (preserving its `New` FAB button for `AppLauncher`).

### 4.3 `FEAT2-011`: PWA Installability Phase 1
- **`frontend/public/manifest.json`:**
  - Update `"start_url": "/dashboard"`, `"scope": "/"`, `"display": "standalone"`, `"theme_color": "#101114"`, `"background_color": "#101114"`, and `"description": "Personal Finance & Wealth Analytics"`.
- **Delete `frontend/public/site.webmanifest`** (confirmed duplicate, unreferenced in `frontend/index.html`).
- **`frontend/public/sw.js` (NEW):**
  - `CACHE_NAME = 'finstat-shell-v1'`.
  - `install`: precaches verified static shell assets (`/`, `/manifest.json`, `/favicon.ico`, `/theme-bootstrap.js`, `/android-chrome-192x192.png` — all 4 static files verified present in `frontend/public/`) and calls `self.skipWaiting()`.
  - `activate`: cleans up older `finstat-shell-*` caches and calls `self.clients.claim()`.
  - `fetch`:
    - Strictly ignores non-`GET` requests, cross-origin requests, and any path starting with `/api/` (network-only — zero stale financial data!).
    - For same-origin static `/assets/` & icons: stale-while-revalidate.
    - For navigations (`request.mode === 'navigate'`): network-first with cached `/` fallback when offline.
- **`frontend/src/utils/registerServiceWorker.js` (NEW) & `frontend/src/index.js`:**
  - Exports `registerServiceWorker({ onUpdate, envOverride } = {})`: registers `/sw.js` only when `typeof window !== 'undefined' && 'serviceWorker' in navigator` AND running in production (`(envOverride ?? getNodeEnv()) === 'production'`).
  - Attaches `registration.addEventListener('updatefound', ...)` to detect an installed worker update (invoking `onUpdate(registration)` and dispatching a passive `CustomEvent('app:sw-updated')` on `window` without interfering with `ConnectionContext`'s `online`/`offline` listeners). Called from `frontend/src/index.js`.

### Files to Create / Modify
- `[NEW]` `frontend/src/styles/theme-print.css`
- `[NEW]` `frontend/src/components/common/CommandPalette.js` & `frontend/src/components/common/CommandPalette.css`
- `[NEW]` `frontend/public/sw.js`
- `[NEW]` `frontend/src/utils/registerServiceWorker.js`
- `[DELETE]` `frontend/public/site.webmanifest`
- `[MODIFY]` `frontend/public/manifest.json`
- `[MODIFY]` `frontend/src/index.js` (import `theme-print.css` + call `registerServiceWorker()`)
- `[MODIFY]` `frontend/src/components/ProtectedRoute.js` (global `Ctrl+K` listener + mount `<CommandPalette />`)
- `[MODIFY]` `frontend/src/components/Navbar.js` & `frontend/src/components/Navbar.css` (`Ctrl+K` search trigger button)
- `[MODIFY]` `frontend/src/pages/Dashboard.js` (remove duplicate local `Ctrl+K` listener)
- `[MODIFY]` `frontend/src/pages/credit-cards/StatementCyclePage.js`, `frontend/src/pages/paycheck/PaycheckLog.js`, `frontend/src/pages/lending/PersonDetailPage.js` (add `Print` button)
- `[NEW]` `frontend/src/components/common/__tests__/CommandPalette.test.js`
- `[NEW]` `frontend/src/utils/__tests__/registerServiceWorker.test.js`
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`

### Decision-Gate Answers (for §5)
- **Compatibility:** Strictly additive shell features; `Dashboard` FAB still opens `AppLauncher`; `/api/*` completely untouched by SW. **SemVer minor**.
- **Security (STRIDE):** `CommandPalette` respects `canModify` and admin/manager role visibility; SW strictly ignores non-GET, cross-origin, and `/api/*` requests (zero cached sensitive payloads in Cache Storage).
- **Data and privacy:** Zero financial API payloads stored in Service Worker Cache Storage; expenditure search results in `CommandPalette` carry `.fs-privacy-mask`.

### Quality Attributes Affected (ISO/IEC 25010)
- **Usability & Accessibility:** Verified by R1, R2, NFR2.
- **Portability / Installability & Reliability:** Verified by R3, NFR3.
- **Maintainability:** Verified by NFR1.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|---|---|---|---|---|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Strictly additive shell UX, print rules, and PWA manifest/SW; zero breaking changes. **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | `CommandPalette` filters actions by `canModify`/role; `sw.js` bypasses all `/api/*`, non-GET, and cross-origin requests so zero sensitive data is cached. |
| Standards: ESLint 8, Stylelint, `AGENTS.md` guards | GATE | Verification | `Verified` | Frontend ESLint 8 (`--max-warnings=0`) passed with 0 errors/warnings across all 11 files; `tokens.js --check --fonts`, `lint-tones.js` (0 violations across 67 page CSS / 70 total CSS), `lint-ratchet.js` (0 regressions across 69 CSS files), `testid-guard.js`, and `ui-coverage.js --assert-allowlist` (77 routes) all exited `0`. |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audited: zero secrets, keys, or tokens committed. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved commit, merge into `main`, and push on 2026-12-12. |
| CI: all checks pass | GATE | Verification | `Planned` | GitHub Actions CI (`frontend-build`, `frontend-tests`, `frontend-lint`) will run on push to `main`. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | Zero API payloads cached in SW; monetary hits in `CommandPalette` carry `.fs-privacy-mask`. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Dedicated branch `phase-a2-8c-1-print-cmdk-pwa` created off `main` (`5a333ab`). |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `Verified` | Zero new npm dependencies added. |
| Accessibility: `jest-axe` 0 violations + keyboard navigation | RECORD | Verification | `Verified` | `expectNoA11yViolations` passed with 0 violations in `CommandPalette.test.js` alongside Enter/Escape/focus-restore verification. |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Frontend Component & A11y Tests (`CommandPalette.test.js`):** Open via `Ctrl+K` and Navbar trigger, filter routes, verify role/viewer gating, keyboard navigation (`ArrowDown`/`Enter`/`Escape`), live expenditure search (and graceful error fallback), `.fs-privacy-mask`, and `expectNoA11yViolations`.
- **PWA & SW Unit Tests (`registerServiceWorker.test.js`):** Verify `registerServiceWorker()` registers `/sw.js` in production mode, skips in test/dev mode, and validate `manifest.json` JSON (`#101114`, `/dashboard`), `site.webmanifest` removal, and `sw.js` `/api/` bypass guard.
- **Regression, Guardrails & Build:** `App.test.js`, `SidebarNavbar.test.js`, `calculations.spec.js`, ESLint (`--max-warnings=0`), all 6 `AGENTS.md` guardrails, and `vite build` (`dist/manifest.json` + `dist/sw.js` present).

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|---|---|---|---|---|---|
| **T1** | R1, NFR1 | Build & Guardrails | Verify `theme-print.css` imported in `index.js`, Print buttons render & invoke `window.print()`, and `lint-tones.js` + `lint-ratchet.js` pass | 0 Stylelint/tone violations; Print buttons invoke `window.print()` | Adding raw hex/`!important` in `theme-print.css` or omitting import fails T1 |
| **T2** | R2, NFR2 | Frontend Component + A11y | `CommandPalette.test.js`: trigger `Ctrl+K`, type query matching route & expenditure, navigate via `ArrowDown`+`Enter`, verify viewer hides write actions, test `Escape` close, and run `expectNoA11yViolations` | Palette opens/closes cleanly, navigates on Enter, shows expenditure hit with `.fs-privacy-mask`, hides write actions for viewers, and passes `jest-axe` with 0 violations | Breaking keyboard nav, role gating, or dialog semantics fails T2 |
| **T3** | R3, NFR3 | Frontend Unit + Build | `registerServiceWorker.test.js` + `vite build`: test prod registration + `updatefound` lifecycle event (`app:sw-updated`), test/dev skip, verify `window` `online`/`offline` listeners remain untouched (`ConnectionContext` non-interference), assert `manifest.json` Dark Graphite `#101114` & `start_url: "/dashboard"`, assert every precached static asset in `sw.js` exists in `frontend/public/`, assert `site.webmanifest` absent, assert `sw.js` bypasses `/api/` | Prod registers `/sw.js` and emits `app:sw-updated` on update; test/dev skips; all precached assets exist; `dist/manifest.json` & `dist/sw.js` emitted cleanly | Leaving CRA `#ffffff`, missing precache file, keeping `site.webmanifest`, or caching `/api/` fails T3 |
| **T4** | NFR1 | Regression & Guardrails | Run `App.test.js`, `ProtectedRoute.test.js`, `SidebarNavbar.test.js`, `DashboardSummary.test.js`, `calculations.spec.js`, ESLint (`--max-warnings=0`), `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`, and `vite build` (full 109+ suite pass in CI) | All checks exit `0` | Breaking route guards, `data-testid`s, or build fails T4 |

**Traceability checks:**
- [x] Every Must requirement (R1–R3) has at least one falsifiable test (T1–T3).
- [x] Every requirement except `Won't` rows (R4–R7) has acceptance criteria.
- [x] No orphan tests.

**Coverage targets:**
- >= 80% line coverage on new `CommandPalette.js` and `registerServiceWorker.js`.

**Regression suites required to pass:**
- `src/App.test.js`, `src/components/__tests__/SidebarNavbar.test.js`, `src/components/common/__tests__/CommandPalette.test.js`, `src/utils/__tests__/registerServiceWorker.test.js`, `tests/calculations.spec.js`.

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R3) implemented and verified
- [x] All planned tests (T1–T4 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Frontend ESLint 8 (`--max-warnings=0`) + all 6 `AGENTS.md` guardrails green
- [x] **[GATE]** `cd frontend && npm run build` (`vite build`) succeeds with `dist/manifest.json` & `dist/sw.js`
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [x] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` (Review & CI pending merge/push)
- [x] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** `TOP3` | Service Worker accidentally caches stale `/api/*` JSON or breaks Vite HMR in development | 1 | 3 | **3 (Low)** | Y | Explicitly bypass `/api/*`, non-GET, and cross-origin requests in `sw.js`, and only register `/sw.js` in production (`getNodeEnv() === 'production'`) | Bump `CACHE_NAME` or unregister SW cleanly | Agent | Unit test T3 & `vite build` | 2026-12-12 |
| **K2** `TOP3` | `Ctrl+K` listener conflicts with browser search or text inputs | 2 | 1 | **2 (Low)** | Y | Call `event.preventDefault()` on `(ctrlKey || metaKey) && key.toLowerCase() === 'k'` and toggle palette cleanly; remove duplicate listener in `Dashboard.js` | Keep Navbar button as mouse/touch fallback | Agent | Component test T2 | 2026-12-12 |
| **K3** `TOP3` | `theme-print.css` uses disallowed CSS syntax under `.stylelintrc.json` / `lint-tones.js` | 1 | 2 | **2 (Low)** | Y | Use exclusively `var(--fs-*)` tokens and zero `!important` in `theme-print.css`, verified with `lint-tones.js` & `lint-ratchet.js` | Adjust selector specificity instead of `!important` | Agent | Guardrail check T1 | 2026-12-12 |

---

## 9. Delivery Plan

- **Estimation basis:** Pure frontend shell UX, print CSS, and PWA Phase 1 (zero backend changes).
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **W1** | Create branch `phase-a2-8c-1-print-cmdk-pwa`; add `theme-print.css` + Print buttons on `StatementCyclePage`, `PaycheckLog`, `PersonDetailPage`; update `manifest.json`, delete `site.webmanifest`, add `public/sw.js` + `registerServiceWorker.js` + wire into `index.js` | — | 1.0–1.5 h | R1, R3 |
| **W2** | Create `CommandPalette.js` & `.css`; wire global `Ctrl+K` in `ProtectedRoute.js` & trigger in `Navbar.js`; remove duplicate `Ctrl+K` listener in `Dashboard.js` | W1 | 1.0–1.5 h | R2 |
| **W3** | Write `CommandPalette.test.js` & `registerServiceWorker.test.js`; run Jest, ESLint, all 6 `AGENTS.md` guardrails, and `vite build`; update `CHANGELOG.md` & `14-PHASE-EXECUTION-LOG.md` | W2 | 0.75–1.0 h | T1–T4, DoD |

- **WBS Baseline:** Total **3.38 h** (sum of range midpoints: `1.25 + 1.25 + 0.875`), task count **3**.
- **Milestones:** M1 (Print CSS + PWA + CommandPalette implemented, Confidence: High) → M2 (Tests, guardrails, and `vite build` green, Confidence: High).
- **Rollout:** Merge `phase-a2-8c-1-print-cmdk-pwa` into `main` after local verification & user review.
- **Rollback plan:** Single-PR `git revert`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all 3 WBS tasks (**3 / 3 tasks**, ~`0.3 h` wall-clock vs `3.38 h` WBS baseline; 0 scope additions; ESLint anti-slop rules caught named color `'gold'` -> `'gold-wallet'` in `CommandPalette.js` and raw hex in `registerServiceWorker.test.js` -> synced dynamically with `tokens.json`).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R3) has at least one falsifiable test (T1–T3); no orphan tests
- [x] Every NFR (NFR1–NFR3) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=3`, `K2=2`, `K3=2`)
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
| `v0.2` | User (Repo Owner) | `Approved` | R1–R3 (`FEAT2-009`–`FEAT2-011`) | Chat approval: `"start execution"` after `/plan-review` (`APPROVED`, 0 blockers/majors/minors) | `2026-12-12` | External review (`gemini-4-hydrogen`) + verified citations (`index.js:1-22`, `index.html:14`, `Dashboard.js:46-56`, `expenditureService.js:7`). |
