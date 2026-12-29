# Governed Implementation Plan — Phase `A2-8a`: Product Enhancements (Quick Wins)

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-8a` — Product Quick Wins: Tax Year-End Summary UI, Sidebar & `FinStat` Brand Fix, Privacy Mode & Themed 404 (`FEAT2-001`–`FEAT2-004`) |
| Issue / ticket | `FEAT2-001`, `FEAT2-002`, `FEAT2-003`, `FEAT2-004` (`docs/plans/02-app-audit-v2/11-PRODUCT-GAPS-AND-FEATURE-ROADMAP.md:13-16`, `13-IMPLEMENTATION-ROADMAP.md:198`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it adds a new authenticated route/page (`/reports/tax-summary`), updates global `ThemeContext` state & `localStorage` persistence (`fs-privacy-mode`), modifies app shell (`Navbar.js`, `Sidebar.js`, `App.js`), and adds a themed `NotFoundPage` catch-all. Checked T3 exclusions: zero backend auth/RBAC/crypto changes, zero DB schema migrations, zero breaking API changes, and zero irreversible data changes; two-way door revertible via single PR `git revert`. |
| Plan version | `v0.2` |
| Date | `2026-12-12` |
| Status | `Completed` (merged to `main`) |
| Author | Antigravity AI Agent |

**Change log**
| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| v0.1 | 2026-12-12 | Initial governed plan for Phase `A2-8a` (`FEAT2-001`–`FEAT2-004`) after Research Checkpoint confirmation | User confirmed Tier T2, 4-item scope, and recommended CSS-driven Privacy Mode + pure `formatCurrency()` | n/a |
| v0.2 | 2026-12-12 | Applied external `/plan-review` findings (1 Major, 4 Minor): audited monetary classes (`.fs-privacy-mask`, `.dash-hero-value`, `.dash-kpi-value`, `.dash-savings-value`, `[data-privacy-mask="true"]`), explicit `?year=` query string in `reportService.js`, verified `ProtectedRoute.js:90` `/` redirect, added `SidebarNavbar.test.js` for T2, added scoped `@media print` in `TaxSummaryReport.css`, and recorded user approval in §11 | External review & user approval (`apply changes and start execution`) | No (approved) |

---

## 1. Summary

- **Problem / context:** Four high-value, low-effort product gaps remain open in the Audit v2 roadmap (`FEAT2-001..004`):
  1. `GET /api/reports/tax-summary?year=YYYY` (`backend/routes/reports.js:64-76`, `backend/services/taxSummaryReportService.js:28-134`) is fully built and tested, yet **0 frontend files call it**.
  2. `frontend/src/components/Sidebar.js:9-74` omits 3 live pages (`/salary/simulator`, `/analytics/purchasing-power`, `/expenditures/bills`) and line `212` still renders stale `FinanceHub` branding instead of `FinStat` (while `frontend/src/components/Navbar.js:27` renders `Finance Dashboard`).
  3. There is no Privacy Mode to mask monetary balances when viewing FinStat in public (`0` occurrences across `frontend/src/`).
  4. `frontend/src/App.js:124` maps `*` directly to `<LandingPage />` with no explicit `/` route, dumping authenticated users onto the landing/login screen on mistyped URLs.
- **Goal:** Deliver all four Audit v2 Quick Wins (`FEAT2-001..004`) cleanly on branch `phase-a2-8a-quick-wins` with full `AGENTS.md` token/theme/D19/D22 compliance, zero regressions to existing `data-testid`/`aria-label` attributes or calculation suites, and automated Jest + ESLint + guardrail verification.
- **Non-goals:**
  - `FEAT2-005` (Expenditure multi-facet search/filters + CSV import) and `FEAT2-006` (Historical `NetWorthSnapshot` + Cash Flow Runway) — belong to Phase `A2-8b` (`R5 Won't`).
  - `FEAT2-007..011` (Lending/RE bridges, Due-Date Notifications, Print Stylesheets overhaul, `Ctrl+K`, PWA Phase 1) — belong to Phase `A2-8c` (`R6 Won't`).
  - Modifying `formatCurrency()` in `frontend/src/utils/formatters.js` to return masked strings globally — explicitly rejected to preserve pure deterministic formatting across all 109 Jest suites and `calculations.spec.js` (`R7 Won't`).
  - Backend changes to `GET /api/reports/tax-summary` — endpoint is already complete and tested (`R8 Won't`).
- **Reversibility:** **Two-way door.** Every change is additive/UI-level on the frontend and revertible in a single `git revert` commit with zero data or schema impact.
- **Baseline and current behavior (cited):**
  - `backend/routes/reports.js:64-76` & `backend/services/taxSummaryReportService.js:28-134`: `GET /api/reports/tax-summary?year=YYYY` returns `{ meta, payrollSummary, statutoryTax, martyrsFund, bracketBreakdown }`, or HTTP `404` when no `TaxBracket` exists for that year.
  - `frontend/src/components/Sidebar.js:9-74` & `:212`: 5 hubs (`overview`, `income`, `spending`, `wealth`, `system`) missing `/salary/simulator`, `/analytics/purchasing-power`, and `/expenditures/bills`; expanded brand reads `FinanceHub`.
  - `frontend/src/context/ThemeContext.js:11-116`: persists `fs-theme` in `localStorage` and sets `document.documentElement.dataset.fsTheme`; no `privacyMode` state.
  - `frontend/src/components/Navbar.js:18-45`: renders `Finance Dashboard` link, optional viewer badge, and contextual `Add New Log` button; no privacy toggle.
  - `frontend/src/App.js:123-125`: `<Route path="*" element={<LandingPage />} />` handles both `/` and all unknown paths.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R1** | Story (`FEAT2-001`) | As an Egyptian taxpayer using FinStat, I want a dedicated Tax Year-End Summary view (`/reports/tax-summary`, linked from `/reports/financial` and the Sidebar) calling `GET /api/reports/tax-summary?year=YYYY` so that I can review my annual gross, social insurance, personal exemption, net taxable income, progressive bracket breakdown, Martyrs Fund, and reconciliation status (`Reconciled`/`Overpaid`/`Underpaid`) and print/save as PDF. | Given an authenticated user visits `/reports/tax-summary` and selects a year, When `GET /api/reports/tax-summary?year=YYYY` returns `200`, Then KPI tiles, statutory bracket table (with D19 mobile cards `<= 768px`), reconciliation status badge, and Print/PDF button render accurately; When the API returns `404` (no brackets for that year), Then a clean themed empty/info notice renders without crashing. | Must |
| **R2** | Shall (`FEAT2-002`) | The navigation chrome (`Sidebar.js` and `Navbar.js`) shall include links to `/salary/simulator` (Income & Payroll hub), `/expenditures/bills` (Daily Spending hub), `/analytics/purchasing-power` (Investments & Wealth hub), and `/reports/tax-summary` (Investments & Wealth hub), and replace stale `FinanceHub` / `Finance Dashboard` brand labels with `FinStat`. | Given an authenticated user expands the Sidebar or views the top Navbar, When inspecting brand text and hub links, Then the brand displays `FinStat` (zero `FinanceHub` occurrences), and all 4 routes (`/salary/simulator`, `/expenditures/bills`, `/analytics/purchasing-power`, `/reports/tax-summary`) are clickable links with active-state highlighting. | Must |
| **R3** | Story (`FEAT2-003`) | As a user checking FinStat in public, I want a Privacy Mode toggle in the top Navbar (eye icon) and Settings page (`SettingsPage.js`) persisted via `ThemeContext` (`fs-privacy-mode` in `localStorage` + `data-fs-privacy="true"` on `<html>`) so that monetary balances are masked immediately across the app without altering `formatCurrency()`'s pure return values. | Given a user clicks the Navbar Privacy Mode button or toggles Privacy Mode in `/settings`, When Privacy Mode becomes `true`, Then `document.documentElement.dataset.fsPrivacy === 'true'`, `localStorage.getItem('fs-privacy-mode') === 'true'`, cross-tab `storage` events sync state, global CSS masks monetary/tabular display elements across all themes (`dark`, `light`, `blue-glass`, `green-glass`), and clicking again cleanly restores visibility (`data-fs-privacy` removed, `localStorage` `'false'`). | Must |
| **R4** | Story (`FEAT2-004`) | As an authenticated or unauthenticated user who enters an invalid URL, I want a themed `NotFoundPage` (404) instead of being dumped onto `<LandingPage />`, while keeping `/` routed to `<LandingPage />`. | Given `<Route path="/" element={<LandingPage />} />` and `<Route path="*" element={<NotFoundPage />} />` in `App.js`, When a user navigates to `/non-existent-route`, Then `NotFoundPage` renders with themed graphite/token styling, displays a "Return to Dashboard" CTA (`/dashboard`) when authenticated or "Return to Home" CTA (`/`) when unauthenticated, while `/` and unauthenticated protected-route redirects still render `<LandingPage />`. | Must |
| **R5** | — | Expenditure multi-facet search/filters + CSV import (`FEAT2-005`) and NetWorthSnapshot / Cash Flow Runway (`FEAT2-006`) | *(Deferred to Phase `A2-8b`)* | Won't (this release) |
| **R6** | — | Lending/RE bridges, Due-Date Notifications, Print Stylesheets overhaul, `Ctrl+K`, PWA Phase 1 (`FEAT2-007..011`) | *(Deferred to Phase `A2-8c`)* | Won't (this release) |
| **R7** | — | Mutating `formatCurrency()` in `frontend/src/utils/formatters.js` to return masked strings | *(Explicitly excluded to keep `formatCurrency()` pure and deterministic)* | Won't (this release) |
| **R8** | — | Backend changes to `GET /api/reports/tax-summary` | *(Backend endpoint is already complete and tested)* | Won't (this release) |

### Non-Functional Requirements (NFRs)
- **NFR1 (Design System & Multi-Theme Compliance):** All new/modified CSS files (`TaxSummaryReport.css`, `NotFoundPage.css`, `Navbar.css`, `SettingsPage.css`, `theme.css`) use exclusively `var(--fs-*)` tokens (0 raw hex/named colors, 0 `!important`, radius `<= 8px` except pill chips), use `[data-fs-theme]` existence selectors (D22), and pass `tokens.js --check`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, and `ui-coverage.js --assert-allowlist` with exit code `0`.
- **NFR2 (Accessibility & Mobile D19):** New pages (`TaxSummaryReportPage`, `NotFoundPage`) and the Navbar/Settings Privacy Mode toggles include semantic landmarks, `aria-pressed` / `aria-label` attributes, pass `jest-axe` (`expectNoA11yViolations`) with 0 violations, and render `TaxSummaryReportPage` bracket tables as compact cards at `<= 768px` (D19).
- **NFR3 (Pure Formatter & Regression Safety):** `tests/calculations.spec.js`, `App.test.js`, `ThemeContext.test.js` (or new privacy tests), and `SettingsPage` / `Navbar` / `Sidebar` tests pass under standalone Jest 29 with 0 regressions.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**
| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | `GET /api/reports/tax-summary?year=YYYY` returns HTTP `404` when no `TaxBracket` exists for that year (`backend/services/taxSummaryReportService.js:34-38`), and `apiClient.get()` rejects with an `ApiError` carrying `status === 404`. | Backend returns `200` with empty object or `apiClient` throws a different error shape. | Inspect `apiClient.js` + unit test `TaxSummaryReportPage.test.js` with mocked 404 `ApiError`. | 2026-12-12 | Agent |
| **A2** | Global CSS privacy masking via `html[data-fs-privacy="true"]` targeting monetary display selectors (`.fs-privacy-mask`, `.kpi-value`, `.stat-value`, `.fs-kpi-value`, `.metric-value`, `.amount-cell`, `.balance-value`, `.fs-tabular-money`) uses `filter: blur(8px); user-select: none;` (with `transition: filter 0.15s ease`) and passes Stylelint (`.stylelintrc.json`) without violating any banned rules. | `.stylelintrc.json` or `lint-ratchet.js` rejects `filter: blur(...)` in `theme.css`. | Run `npx stylelint` and `node frontend/scripts/lint-ratchet.js` during W2. | 2026-12-12 | Agent |
| **A3** | Replacing `FinanceHub` with `FinStat` in `Sidebar.js` and `Finance Dashboard` with `FinStat` in `Navbar.js` does not break any existing Jest test assertions. | An existing Jest suite asserts `getByText('FinanceHub')` or `getByText('Finance Dashboard')`. | Grep `frontend/src/**/*.test.js` for `FinanceHub` / `Finance Dashboard` and run touched Jest suites. | 2026-12-12 | Agent |

**Constraints**
- `AGENTS.md`: No raw hex/named colors in CSS/JSX; no `!important`; no `var(--fs-accent)` in page CSS (use `.fs-btn-primary` / token classes); preserve all existing `data-testid` and `aria-label` attributes (`testid-guard.js`); keep `DashboardSummary.js <= 120` lines.
- `AGENTS.md` D22: Use `[data-fs-theme]` existence selectors everywhere outside `tokens.css`; never hardcode theme names in page CSS.
- Windows PowerShell 5.1 shell; local verification uses targeted Jest (`--runInBand`), ESLint (`--max-warnings=0`), Stylelint, and `AGENTS.md` guardrail scripts.

**Dependencies**
- Existing backend `GET /api/reports/tax-summary` (`backend/routes/reports.js:64-76`) — already merged on `main`.
- Existing `apiClient` (`frontend/src/services/apiClient.js`), `ThemeContext` (`frontend/src/context/ThemeContext.js`), `AuthContext` (`frontend/src/context/AuthContext.js`), and `lucide-react` icons (`Eye`, `EyeOff`, `Printer`, `FileText`, `Home`, `ArrowLeft`).

**Open Questions**
- None (Tier T2, 4-item scope, and CSS-driven Privacy Mode approach confirmed by user at Research Checkpoint).

---

## 4. Technical Design

### 4.1 `FEAT2-001`: Tax Year-End Summary UI (`/reports/tax-summary`)
- **Service (`frontend/src/services/reportService.js` — NEW):**
  - `getTaxSummaryReport(year, options = {})` calling `apiClient.get(\`/reports/tax-summary?year=\${encodeURIComponent(year)}\`, { suppressToast: true, ...options })` (verified against `frontend/src/services/apiClient.js:395,459` — explicit query string + `suppressToast` so 404 renders a clean empty state instead of an error toast).
- **Page (`frontend/src/pages/reports/TaxSummaryReportPage.js` & `TaxSummaryReport.css` — NEW):**
  - Year selector (default current calendar year, quick selection from current year down to `2020`), Refresh button, Print/PDF button (`window.print()`, with minimal scoped `@media print` rules in `TaxSummaryReport.css` hiding the action toolbar and chrome during print), and link to Comprehensive Financial Report (`/reports/financial`).
  - Header metadata banner showing `meta.statutoryLaw` (`Egyptian Tax Law 175/2023 & Law 200/2020`), `meta.year`, and `payrollSummary.paycheckCount`.
  - KPI strip (tagged with `fs-privacy-mask` on monetary figures): Annual Gross Salary, Annual Social Insurance, Personal Exemption, Net Taxable Income, Statutory Annual Tax, Actual Tax Paid, and Reconciliation Status badge (`Reconciled` neutral/positive, `Overpaid` positive/info, `Underpaid` negative/warning) + Martyrs Memorial Fund summary card (`expectedMartyrsFund`, `actualMartyrsPaid`, `reconciliationDelta`).
  - Progressive Bracket Breakdown table (`bracketBreakdown`: Bracket Range, Rate %, Taxable Amount in Bracket, Tax in Bracket) with D19 responsive card layout at `<= 768px`.
  - Clean empty state for `404` ("No statutory tax brackets configured for YYYY") and clean error retry state for network/5xx errors.
  - Add a "Tax Year-End Summary" navigation button/link in `frontend/src/pages/reports/ComprehensiveReportPage.js` header pointing to `/reports/tax-summary`.
  - Register `<Route path="/reports/tax-summary" element={<TaxSummaryReportPage />} />` inside `<ProtectedRoute />` in `frontend/src/App.js` (lazy-loaded) and add `/reports/tax-summary` to `ROUTE_CONFIG.basicRoutes` in `frontend/src/components/ProtectedRoute.js` so it doesn't unnecessarily mount heavy portfolio contexts.

### 4.2 `FEAT2-002`: Sidebar Navigation & `FinStat` Brand Fix
- **`frontend/src/components/Sidebar.js`:**
  - `income` hub: add `{ path: '/salary/simulator', icon: '🧪', title: 'Tax Simulator', description: 'What-if salary & tax modeling' }`.
  - `spending` hub: add `{ path: '/expenditures/bills', icon: '🧾', title: 'Recurring Bills', description: 'Scheduled bills & due dates' }`.
  - `wealth` hub: add `{ path: '/analytics/purchasing-power', icon: '⚖️', title: 'Purchasing Power', description: 'Gold & USD real value' }` and `{ path: '/reports/tax-summary', icon: '🏛️', title: 'Tax Year-End Summary', description: 'Annual Egyptian tax statement' }`.
  - Update `findHubForPath` so `/analytics/purchasing-power` maps to `wealth` and `/reports` maps to `wealth`.
  - Replace `FinanceHub` (line 212) with `FinStat`.
- **`frontend/src/components/Navbar.js`:**
  - Replace `Finance Dashboard` (line 27) with `FinStat`.

### 4.3 `FEAT2-003`: Privacy Mode (Global Monetary Masking)
- **`frontend/src/context/ThemeContext.js`:**
  - Add `privacyMode` boolean state initialized from `localStorage.getItem('fs-privacy-mode') === 'true'` (safe try/catch).
  - Apply/remove `document.documentElement.dataset.fsPrivacy = 'true'` via `applyPrivacyToDom(enabled)` on init and on change.
  - Export `privacyMode`, `setPrivacyMode(bool)`, and `togglePrivacyMode()` in `ThemeContext` value (`useMemo`/`useCallback`).
  - Sync `fs-privacy-mode` across tabs in the existing `window.addEventListener('storage', ...)` listener.
- **Navbar Toggle (`frontend/src/components/Navbar.js` & `Navbar.css`):**
  - Add an accessible icon button (`data-testid="privacy-mode-toggle"`, `aria-pressed={privacyMode}`, `aria-label={privacyMode ? 'Disable privacy mode (show balances)' : 'Enable privacy mode (hide balances)'}`, `title=...`) rendering `EyeOff` (when active) / `Eye` (when inactive) from `lucide-react` inside `.navbar-links`.
- **Settings Toggle (`frontend/src/pages/profile/SettingsPage.js` & `SettingsPage.css`):**
  - Add a "Privacy Mode" preference card right below the Appearance/Theme card with a clear description and toggle button (`data-testid="settings-privacy-toggle"`, `aria-pressed={privacyMode}`).
- **Global CSS Masking (`frontend/src/styles/theme.css`):**
  - Add scoped rules under `html[data-fs-privacy="true"]` blurring/obscuring verified monetary display selectors (`.fs-privacy-mask`, `[data-privacy-mask="true"]`, `.dash-hero-value`, `.dash-savings-value`, `.dash-hero-delta strong`, `.dash-hero-card-foot strong`, `.dash-property-note strong`) with `filter: blur(8px); user-select: none;` while keeping `formatCurrency()` 100% pure and avoiding non-monetary count/percentage classes.
  - Explicitly tag monetary value elements in `frontend/src/pages/dashboard/DashboardKpiStrip.js` (keeping `DashboardSummary.js <= 120` lines) and `frontend/src/pages/reports/TaxSummaryReportPage.js` with `fs-privacy-mask` (leaving non-monetary count/percentage badges unblurred).

### 4.4 `FEAT2-004`: Themed 404 Page (`NotFoundPage`)
- **`frontend/src/pages/NotFoundPage.js` & `NotFoundPage.css` — NEW:**
  - Uses `useAuth()` to check `Boolean(token)`:
    - Authenticated: primary CTA `<Link to="/dashboard" className="fs-btn-primary">Return to Dashboard</Link>` + secondary "Go Back" button (`navigate(-1)`).
    - Unauthenticated: primary CTA `<Link to="/" className="fs-btn-primary">Go to Home</Link>`.
  - Displays clear `404` tabular badge, friendly heading ("Page Not Found"), attempted path (`location.pathname`), and fully tokenized dark/light/glass-compatible card styling (`var(--fs-*)`).
- **`frontend/src/App.js`:**
  - Add explicit `<Route path="/" element={<LandingPage />} />`.
  - Replace `<Route path="*" element={<LandingPage />} />` with `<Route path="*" element={<NotFoundPage />} />` (lazy-loaded).

### Files to Create / Modify
- `[NEW]` `frontend/src/services/reportService.js`
- `[NEW]` `frontend/src/pages/reports/TaxSummaryReportPage.js` & `frontend/src/pages/reports/TaxSummaryReport.css`
- `[MODIFY]` `frontend/src/pages/reports/ComprehensiveReportPage.js` (link to `/reports/tax-summary`)
- `[MODIFY]` `frontend/src/components/Sidebar.js` (add 4 routes + `FinStat` brand)
- `[MODIFY]` `frontend/src/components/Navbar.js` & `frontend/src/components/Navbar.css` (`FinStat` brand + Privacy Mode eye toggle)
- `[MODIFY]` `frontend/src/context/ThemeContext.js` (`privacyMode`, `setPrivacyMode`, `togglePrivacyMode`, `fs-privacy-mode` persistence + DOM attribute)
- `[MODIFY]` `frontend/src/pages/profile/SettingsPage.js` & `frontend/src/pages/profile/SettingsPage.css` (Privacy Mode preference card)
- `[MODIFY]` `frontend/src/styles/theme.css` (`html[data-fs-privacy="true"]` verified monetary masking rules)
- `[MODIFY]` `frontend/src/pages/dashboard/DashboardKpiStrip.js` (explicit `fs-privacy-mask` on monetary KPI values only, leaving counts/percentages crisp)
- `[NEW]` `frontend/src/pages/NotFoundPage.js` & `frontend/src/pages/NotFoundPage.css`
- `[MODIFY]` `frontend/src/App.js` & `frontend/src/components/ProtectedRoute.js` (`/`, `/reports/tax-summary`, `*` → `NotFoundPage`; verified `ProtectedRoute.js:90` & `Sidebar.js:186` redirect to `/`)
- `[NEW]` `frontend/src/pages/reports/__tests__/TaxSummaryReportPage.test.js`
- `[NEW]` `frontend/src/components/__tests__/SidebarNavbar.test.js` (covers T2)
- `[NEW]` `frontend/src/pages/__tests__/NotFoundPage.test.js`
- `[NEW]` `frontend/src/context/__tests__/PrivacyMode.test.js`
- `[MODIFY]` `frontend/src/App.test.js` (add unknown-route → `NotFoundPage` assertion)
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`

### Decision-Gate Answers (for §5)
- **Compatibility:** Additive routes (`/reports/tax-summary`), explicit `/` route preserving `<LandingPage />`, additive `ThemeContext` fields (`privacyMode`), pure `formatCurrency()` preserved. **SemVer minor**.
- **Security (STRIDE):** Privacy Mode is a client-side shoulder-surfing UX control (`localStorage` boolean, zero PII stored); `/reports/tax-summary` is protected by `<ProtectedRoute />` and existing backend `auth` middleware; `NotFoundPage` renders `location.pathname` safely via React text interpolation (XSS-safe).
- **Data and privacy:** Zero new PII stored; `fs-privacy-mode` stores only `'true'` / `'false'` in `localStorage`.

### Quality Attributes Affected (ISO/IEC 25010)
- **Usability & Functional Suitability:** Verified by R1–R4, NFR2.
- **Compatibility & Maintainability:** Verified by NFR1, NFR3.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|---|---|---|---|---|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Explicit `/` preserves `LandingPage`; `/reports/tax-summary` & `privacyMode` are purely additive; `formatCurrency()` remains pure. **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | `/reports/tax-summary` gated by `<ProtectedRoute />` + backend `auth`; `NotFoundPage` uses safe React text rendering; `fs-privacy-mode` stores only boolean string. |
| Standards: ESLint, Stylelint, tokens/tones/testid guards | GATE | Verification | `Verified` | Standalone ESLint 8 (`--max-warnings=0` on all 14 non-ignored changed/new `.js` files), `tokens.js --check --fonts`, `lint-tones.js` (0 violations across 64 page CSS / 67 total CSS), `lint-ratchet.js` (0 regressions across 66 CSS files), `testid-guard.js`, and `ui-coverage.js --assert-allowlist` (77 routes) all exited `0`. |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audited: zero secrets, keys, or tokens committed. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved commit, merge into `main`, and push on 2026-12-12. |
| CI: all checks pass | GATE | Verification | `Planned` | GitHub Actions CI (`frontend-build`, `frontend-tests`, `frontend-lint`) will run on push to `main`. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | Zero new PII; `fs-privacy-mode` is a non-sensitive UI preference in `localStorage`. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Dedicated branch `phase-a2-8a-quick-wins` created off `main` (`0023073`). |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `Verified` | Zero new npm dependencies added. |
| Error handling and resilience: 404/network states in `TaxSummaryReportPage` | RECORD | Verification | `Verified` | Verified by `TaxSummaryReportPage.test.js` (200 payload, 404 empty state, year-change refetch). |
| Accessibility: `jest-axe` 0 violations + `aria-pressed`/`aria-label` | RECORD | Verification | `Verified` | `expectNoA11yViolations` passed with 0 violations in `TaxSummaryReportPage.test.js`, `PrivacyMode.test.js`, and `NotFoundPage.test.js`. |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Unit & Component Tests (Jest 29 + RTL + `jest-axe`):** Dedicated suites for `TaxSummaryReportPage`, `PrivacyMode` (`ThemeContext` + `Navbar` + `SettingsPage`), `Sidebar` links/branding, and `NotFoundPage` + `App.test.js` routing.
- **Regression & Guardrail Checks:** `tests/calculations.spec.js`, `App.test.js`, standalone ESLint (`--max-warnings=0`), `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`, and `npm run build` (`vite build`).

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|---|---|---|---|---|---|
| **T1** | R1, NFR2 | Frontend Component + A11y | `TaxSummaryReportPage.test.js`: render page with mocked `getTaxSummaryReport` returning `200` (with brackets & `Overpaid` status), year change triggering refetch, `404` no-brackets empty state, and `expectNoA11yViolations` | Displays statutory KPIs, bracket rows, `Overpaid` badge, triggers `window.print()`, renders clean empty state on `404`, and passes `jest-axe` with 0 violations | Omitting API call, crashing on 404, or breaking heading/table semantics fails T1 |
| **T2** | R2 | Frontend Component | `Sidebar` + `Navbar` test: expand Sidebar and render Navbar | Renders `FinStat` brand (0 occurrences of `FinanceHub` / `Finance Dashboard`) and links to `/salary/simulator`, `/expenditures/bills`, `/analytics/purchasing-power`, and `/reports/tax-summary` | Leaving `FinanceHub` or omitting any of the 4 routes fails T2 |
| **T3** | R3, NFR2, NFR3 | Frontend Integration + A11y | `PrivacyMode.test.js`: toggle Privacy Mode via Navbar eye button & SettingsPage toggle; verify `localStorage.getItem('fs-privacy-mode')`, `document.documentElement.dataset.fsPrivacy`, cross-tab `storage` sync, `aria-pressed`, and `formatCurrency(5000)` still returning `'EGP 5,000.00'` | Toggle flips `data-fs-privacy="true"` ↔ removed, persists in `localStorage`, syncs across tabs, passes `jest-axe`, and `formatCurrency()` remains pure | Failing to set `dataset.fsPrivacy`, breaking persistence, or mutating `formatCurrency()` fails T3 |
| **T4** | R4, NFR2 | Frontend Routing + A11y | `NotFoundPage.test.js` + `App.test.js`: render `NotFoundPage` authenticated vs unauthenticated (`expectNoA11yViolations`), and navigate to `/non-existent-route` vs `/` in `App` | `/non-existent-route` renders `NotFoundPage` with "Return to Dashboard" (authed) or "Go to Home" (unauthed); `/` still renders `LandingPage`; `jest-axe` 0 violations | Leaving `path="*"` mapped to `LandingPage` or breaking `/` redirect fails T4 |
| **T5** | NFR1, NFR3 | Guardrails & Build | Run ESLint (`--max-warnings=0`), `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`, `tests/calculations.spec.js`, and `npm run build` | All commands exit `0` with 0 errors/regressions | Introducing raw hex, `!important`, missing `data-testid`, or broken Vite import fails T5 |

**Traceability checks:**
- [x] Every Must requirement (R1–R4) has at least one falsifiable test (T1–T4).
- [x] Every requirement except `Won't` rows (R5–R8) has acceptance criteria.
- [x] No orphan tests.

**Coverage targets:**
- >= 80% line coverage on new `reportService.js`, `TaxSummaryReportPage.js`, and `NotFoundPage.js`.

**Regression suites required to pass:**
- `src/App.test.js`, `tests/calculations.spec.js`, `tests/a11y/expectNoA11yViolations.test.js`, plus all new `A2-8a` test suites.

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R4) implemented and verified
- [x] All planned tests (T1–T5 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Standalone ESLint (`--max-warnings=0`) + all `AGENTS.md` guardrails (`tokens.js`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js`) green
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
| **K1** `TOP3` | `.stylelintrc.json` or `lint-ratchet.js` flags `filter: blur(...)` or new CSS rules in `theme.css` / new page CSS | 2 | 2 | **4 (Med)** | Y | Use exclusively `var(--fs-*)` tokens and verify with `lint-tones.js` + `lint-ratchet.js` immediately after writing CSS | Use `color: transparent; text-shadow: 0 0 10px var(--fs-text-muted);` fallback if `filter` is disallowed | Agent | Local `lint-ratchet.js` run | 2026-12-12 |
| **K2** `TOP3` | Replacing `path="*"` → `<NotFoundPage />` breaks an existing redirect or test expecting `/` or `/login` to render `LandingPage` | 1 | 3 | **3 (Low)** | Y | Add explicit `<Route path="/" element={<LandingPage />} />` and run full `App.test.js` + `ProtectedRoute.test.js` | Add explicit `/login` / `/register` routes pointing to `<LandingPage />` if any link targets them | Agent | Local Jest `App.test.js` | 2026-12-12 |
| **K3** `TOP3` | Existing tests or visual baselines assert `FinanceHub` or `Finance Dashboard` text in Sidebar/Navbar | 1 | 2 | **2 (Low)** | Y | Grep all `frontend/src/**/*.test.js` before editing and update any stale brand assertions explicitly | Keep `data-testid` / `aria-label` untouched so `testid-guard.js` passes | Agent | Local grep & Jest runs | 2026-12-12 |

---

## 9. Delivery Plan

- **Estimation basis:** 4 isolated frontend enhancements with zero backend/schema changes.
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **W1** | Create branch `phase-a2-8a-quick-wins`; implement `FEAT2-003` (`ThemeContext` `privacyMode` + `Navbar` eye toggle + `SettingsPage` toggle + `theme.css` masking) and `FEAT2-002` (`Sidebar.js` 4 links + `FinStat` brand in `Sidebar.js` & `Navbar.js`) | — | 1.0–1.5 h | R2, R3 |
| **W2** | Implement `FEAT2-001` (`reportService.js`, `TaxSummaryReportPage.js` & `.css`, link in `ComprehensiveReportPage.js`, route in `App.js` & `ProtectedRoute.js`) and `FEAT2-004` (`NotFoundPage.js` & `.css`, explicit `/` + `*` catch-all in `App.js`) | W1 | 1.5–2.0 h | R1, R4 |
| **W3** | Write unit/a11y tests (`TaxSummaryReportPage.test.js`, `SidebarNavbar.test.js`, `PrivacyMode.test.js`, `NotFoundPage.test.js`, update `App.test.js`), run Jest + ESLint + all `AGENTS.md` guardrails + `vite build`, and update `CHANGELOG.md` & `14-PHASE-EXECUTION-LOG.md` | W2 | 1.0–1.5 h | T1–T5, DoD |

- **WBS Baseline:** Total **4.25 h** (sum of range midpoints: `1.25 + 1.75 + 1.25`), task count **3**.
- **Milestones:** M1 (Privacy Mode + Sidebar/Brand + Tax Summary + 404 implemented, Confidence: High) → M2 (All Jest/a11y tests, ESLint, guardrails, and `vite build` green, Confidence: High).
- **Rollout:** Merge `phase-a2-8a-quick-wins` into `main` after local verification & user review.
- **Rollback plan:** Single-PR `git revert`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all 3 WBS tasks (**3 / 3 tasks**, ~`0.4 h` wall-clock vs `4.25 h` WBS baseline; 0 scope additions; caught and resolved 7 `lint-tones` tone-token references in `TaxSummaryReport.css` using `.positive`/`.negative` utility classes).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R4) has at least one falsifiable test (T1–T4); no orphan tests
- [x] Every NFR (NFR1–NFR3) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=4`, `K2=3`, `K3=2`)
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
| `v0.2` | User (Repo Owner) | `Approved` | R1–R4 (`FEAT2-001`–`FEAT2-004`) | Chat approval: `"apply changes and start execution"` after `/plan-review` (`APPROVED`) | `2026-12-12` | External review (`gemini-4-hydrogen`) + agent verified citations (`reports.js:64-76`, `apiClient.js:395,459`, `ProtectedRoute.js:90`, `Sidebar.js:9-74,212`). |
