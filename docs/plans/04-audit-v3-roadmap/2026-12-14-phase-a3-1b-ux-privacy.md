# Phase 1b (`W1b`) — UI/UX Polish, A11y, Button Standardization & Complete Privacy Mode

| Field | Value |
|---|---|
| **Title** | Phase 1b (`W1b`): UI/UX Polish, Keyboard Accessibility, Standardized `fs-btn` Surfaces & Complete Privacy Mode |
| **Issue / ticket** | `AUDIT-V3-W1B` (Parent: `AUDIT-V3-MASTER` `v1.3.3` Approved) |
| **Baseline Commit SHA** | `main@39a170a` |
| **Tier / Size / Confidence** | **T2** / **M** (4 isolated commits `U1`–`U4` on `phase-a3-1b-ux-privacy`) / **High** |
| **Tier reason and exclusion checks** | Pure frontend UI/UX, accessibility, Privacy Mode, and token cleanup spanning navigation shell (`Sidebar`, `Navbar`, `AccountSwitcher`), shared modals (`ConfirmModal`, `ErrorBoundary`), `chartTheme.js`, Dashboard, Goals, Fractional Real Estate, Expenditure, and Trades. Checked: no backend/API changes, no DB schema/migration changes, no auth/session/security-boundary changes, no new npm dependencies. T0 ineligible due to multi-component shell & modal scope → **T2**. |
| **Plan version** | `v0.2` |
| **Date** | `2026-12-14` |
| **Status** | `Ready for Merge (All U1–U4 Verified)` |
| **Author** | Antigravity AI Agent |

### Change Log

| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| `v0.1` | 2026-12-14 | Initial governed sub-plan for `W1b` derived from approved Master Action Plan `v1.3.3` and verified Research Checkpoint on `main@39a170a` | Lock exact component edits, 4 isolated commits, and falsifiable tests before code changes | n/a |
| `v0.2` | 2026-12-14 | Incorporated `/review-plan` Round 1 optional improvements: (1) retain layout modifier classes (`.confirm-modal-btn`, `.error-boundary-btn`, etc.) alongside `.fs-btn .fs-btn-*` in `U3`; (2) extend `createPrivacyTooltipCallbacks` in `chartTheme.js` to mask `label`, `afterLabel`, and `footer` callbacks. Recorded maintainer approval. | Address non-blocking review suggestions & lock execution | n/a |

---

## 1. Summary

- **Problem / context:** On `main@39a170a`, five verified UI/UX and Privacy Mode defects remain:
  1. `frontend/src/components/Sidebar.js:98,159` uses `window.innerWidth < 768` while `Sidebar.css:123` hides the sidebar at `@media (max-width: 768px)` — making the mobile drawer toggle a no-op at exactly `768px` (and `.sidebar` has `z-index: var(--fs-z-dropdown)` behind `.sidebar-backdrop`'s `var(--fs-z-modal)` at `Sidebar.css:129,144`). Hub headers at `Sidebar.js:229-241` are `<div onClick>` (unreachable via keyboard `Tab`), with no `Escape` close or focus return.
  2. Destructive deletes in `frontend/src/pages/goals/GoalsPage.js:134,430` and `frontend/src/pages/real-estate/fractional/FractionalDetailPage.js:136,179` execute immediately without `ConfirmModal`.
  3. Five `<Loading>` calls across 4 Expenditure pages (`BudgetsPage.js:338,484`, `ExpenditureAnalysisPage.js:836`, `RecurringBills.js:287`, `RecurringSuggestionsPage.js:173`) pass `message="..."` instead of `text="..."`, rendering blank loading labels.
  4. Chart.js hover tooltips in `frontend/src/styles/chartTheme.js:91-99`, `NetWorthTrendCard.js:95-98`, and `ComprehensiveReportPage.js:50-52` expose raw EGP monetary values when `data-fs-privacy="true"` is active, and `AccountSwitcher.js:8-11` Family Rollup modal amounts lack `.fs-privacy-mask`.
  5. Legacy non-standard button classes (`ca-btn`, `action-button btn`, `confirm-modal-btn`, `error-boundary-btn`, bare `fs-btn-danger`) remain in `CorporateActionsList.js:145-321`, `CorporateActionWizard.js:135-380`, `TradeForm.js:402`, `ConfirmModal.js:138-147`, and `ErrorBoundary.js:84-101`.
  6. Secondary polish (`R2b` Should): inline hex styles in `AccountSwitcher.js:206-312` and inline RGBA border in `Sidebar.js:278`; `34×34px` mobile Navbar touch targets (`Navbar.css:180-196`); `window.location.reload()` retry in `DashboardSummary.js:42`; raw `<p>Loading…</p>` text in `NetWorthTrendCard.js:166`, `GoalsPage.js:301`, and `FractionalDetailPage.js:149`; and missing `useToast` feedback on Goals/Fractional mutations.
- **Goal:** Ship all `R2` Must fixes (768px/keyboard-accessible Sidebar, `ConfirmModal` delete gates, `<Loading text>` fixes, complete Privacy Mode including Chart.js tooltips & Family Rollup, and standardized `fs-btn` buttons) plus `R2b` Should polish across 4 isolated commits on `phase-a3-1b-ux-privacy` with `0` ESLint/Stylelint warnings, `0` `jest-axe` critical/serious violations, `0px` horizontal overflow at `390px`, and `DashboardSummary.js ≤ 120` lines preserved.
- **Non-goals:** Backend API or database changes, test-harness migration (`W2`), Multi-Bank UI (`W3`), Analytics/Stock Trends pages (`W4`/`W5`), RTL/Arabic (`R13`), Receipts/Contracts (`R14`), new asset verticals (`R15`), or visual baseline PNG regeneration (D21).
- **Reversibility:** Two-way door across all 4 commits (`U1`–`U4`); any unit can be independently reverted with `git revert <sha>`.
- **Baseline (`main@39a170a`):** All 6 defect categories verified directly in source files cited above; `DashboardSummary.js` is 103 lines (`≤ 120`); `testid-guard.js` and `calculations.spec.js` are green.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance Criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R2-1** | Story | *(U1 — Sidebar `768px` & Keyboard A11y)* As a user on tablet (`768px`), mobile (`390px`), or keyboard-only desktop, I want the Sidebar drawer to open cleanly at `≤768px` above its backdrop, hub headers to be semantic `<button>` elements with `aria-expanded`, and pressing `Escape` to close the mobile drawer and restore focus to the toggle button. | **Given** viewport `window.innerWidth === 768` (and `390`), **When** clicking `.mobile-toggle`, **Then** `.sidebar` receives `.expanded` above `.sidebar-backdrop`; **And** pressing `Tab` (`userEvent.tab()`) traverses hub `<button>`s in DOM order (`Enter`/`Space` toggles `aria-expanded`); **And** pressing `Escape` closes the mobile drawer and returns focus to `.mobile-toggle`. | **Must** |
| **R2-2** | Story | *(U2 — Destructive Delete Confirmation)* As a household finance manager, I want deleting a Financial Goal on `GoalsPage` or a Fractional Real Estate position on `FractionalDetailPage` to require explicit confirmation via `ConfirmModal` so accidental clicks cannot destroy records. | **Given** an authenticated manager on `GoalsPage` or `FractionalDetailPage`, **When** clicking Delete, **Then** `ConfirmModal` opens and NO delete API call fires until the user clicks Confirm; **And** clicking Cancel closes the modal with zero API calls; **And** all existing `data-testid` / `aria-label` attributes are preserved. | **Must** |
| **R2-3** | Shall | *(U2 — Expenditure `<Loading text>` Fix)* All 5 `<Loading>` usages across `BudgetsPage.js` (lines 338, 484), `ExpenditureAnalysisPage.js` (line 836), `RecurringBills.js` (line 287), and `RecurringSuggestionsPage.js` (line 173) shall pass `text="..."` instead of `message="..."`. | **Given** each of the 4 Expenditure pages in its loading state, **When** rendered, **Then** `<Loading>` displays the visible loading text string instead of an empty label, and `grep` for `<Loading[^>]*message=` in `frontend/src/pages/expenditure/` returns `0` matches. | **Must** |
| **R2-4** | Shall | *(U3 — Complete Privacy Mode: Chart.js Tooltips & Remaining DOM)* When `html[data-fs-privacy="true"]` is set, Chart.js tooltip callbacks in `chartTheme.js` (`baseChartOptions`), `NetWorthTrendCard.js`, and `ComprehensiveReportPage.js` shall return `'••••••'` instead of formatted currency values, and all monetary readouts in `AccountSwitcher.js` Family Rollup modal shall carry `.fs-privacy-mask`. | **Given** `document.documentElement.setAttribute('data-fs-privacy', 'true')`, **When** invoking Chart.js tooltip `callbacks.label` in `baseChartOptions`, `NetWorthTrendCard`, and `ComprehensiveReportPage`, or rendering `AccountSwitcher` Family Rollup, **Then** tooltip callbacks return `'••••••'` (zero digits/currency leaked) and Family Rollup monetary cells carry `.fs-privacy-mask`; **And** toggling `data-fs-privacy` back to `'false'` immediately restores formatted values without remounting. | **Must** |
| **R2-5** | Shall | *(U3 — Legacy Button Standardization)* Enumerated legacy buttons in `CorporateActionsList.js`, `CorporateActionWizard.js`, `TradeForm.js`, `ConfirmModal.js`, and `ErrorBoundary.js` shall use the canonical `fs-btn` (`fs-btn-primary`, `fs-btn-secondary`, `fs-btn-danger`) design-system classes with zero raw hex/named colors. | **Given** rendered `CorporateActionsList`, `CorporateActionWizard`, `TradeForm`, `ConfirmModal`, and `ErrorBoundary`, **When** inspecting action buttons, **Then** every primary/secondary/danger action button includes the `fs-btn` base class paired with its semantic variant (`fs-btn-primary` / `fs-btn-secondary` / `fs-btn-danger`), and `stylelint` + `eslint --max-warnings=0` pass with `0` violations. | **Must** |
| **R2b** | Story | *(U4 — Secondary UI/UX Polish)* As a user, I want inline hex/RGBA styles tokenized in `AccountSwitcher.js` & `Sidebar.js`, mobile Navbar icon buttons raised to `≥44×44px` with `0px` overflow at `390px`, `DashboardSummary.js` retry wired to `refetch()` instead of `window.location.reload()`, raw `<p>Loading…</p>` text in `NetWorthTrendCard`, `GoalsPage`, and `FractionalDetailPage` replaced with `<Loading>`, and `useToast` feedback emitted on `GoalsPage` & `FractionalDetailPage` mutations. | **Given** `AccountSwitcher`, `Sidebar`, `Navbar` at `390px`, `DashboardSummary`, `NetWorthTrendCard`, `GoalsPage`, and `FractionalDetailPage`, **When** rendered or mutated, **Then** `0` raw hex/RGBA inline styles remain in `AccountSwitcher.js`/`Sidebar.js`, mobile Navbar buttons have `min-width: 44px; min-height: 44px` with `0px` horizontal overflow, Dashboard retry calls `refetch()`, `<Loading>` renders during fetch, and mutations dispatch toasts. | **Should** |
| **R13–R15** | — | Out of scope: RTL/Arabic, Receipts/Contracts vault, New asset verticals, Backend API changes | *(none required for Won't rows)* | **Won't (this release)** |

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

### Assumptions

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | Raising mobile Navbar icon buttons to `44×44px` (`gap: 4px`, compact padding) keeps `0px` horizontal overflow at `390px` viewport even when `.nav-button` (`+`) is visible. | Total horizontal width of brand + 4 buttons exceeds `390px` (`scrollWidth > 390`). | Calculate exact pixel budget (`54px` left pad + brand `flex: 1; min-width: 0` + 4×`44px` + 3×`4px` gap = `242px < 390px`) & verify in CSS/test. | `U4` | Agent |
| **A2** | Reading `document.documentElement.getAttribute('data-fs-privacy') === 'true'` dynamically inside Chart.js tooltip `callbacks.label` masks hover values immediately upon toggle without remounting charts. | Chart.js caches tooltip strings across attribute toggles. | Unit test calling the tooltip callback before/after toggling `data-fs-privacy` on `document.documentElement`. | `U3` | Agent |
| **A3** | Converting Sidebar hub headers from `<div onClick>` to `<button type="button" aria-expanded={isOpen}>` preserves all existing `Sidebar.test.js` assertions and layout. | Any existing test fails or CSS styling breaks on `<button>`. | Run `Sidebar.test.js`, `testid-guard.js`, and `stylelint` immediately after `U1`. | `U1` | Agent |

- **Constraints (`AGENTS.md`)**:
  - Zero raw hex/named colors or `!important` in CSS; zero colour-bearing inline styles or raw hex literals in JSX (`eslint --max-warnings=0`, `stylelint`).
  - Preserve all existing `data-testid` and `aria-label` attributes (`node frontend/scripts/testid-guard.js`).
  - Keep `DashboardSummary.js ≤ 120` lines (currently 103 lines).
  - Radius ceiling `≤ 8px` (`var(--fs-radius-sm|md|lg)`, pill only for chips/avatars).
  - Never use white text on bright `--fs-accent` (`#14b8a6`); always use `.fs-btn-primary` / `var(--fs-action-text)`.
- **Dependencies**: Zero new npm packages; uses existing `ConfirmModal`, `Loading`, `useToast` (or `app:toast` custom event), and `chartTheme.js`.
- **Open Questions**:
  - **Blocking**: _None._
  - **Non-blocking**: _None._

---

## 4. Design and Proposed Changes (4 Isolated Commits)

### Approach & Alternatives Considered
- **Chart.js Privacy Masking**: Chosen approach is a shared `isPrivacyModeEnabled()` + `maskTooltipLabel()` helper in `frontend/src/styles/chartTheme.js` wired into `baseChartOptions()` AND explicit tooltip overrides (`NetWorthTrendCard.js`, `ComprehensiveReportPage.js`). *Alternative rejected*: Passing `privacyMode` from `useTheme()` into every chart's `options` memo — rejected because it forces full chart re-renders on every eye-toggle and misses charts that don't subscribe to `ThemeContext`.
- **Sidebar Drawer Stacking (`768px`)**: Fix `window.innerWidth <= 768` in `Sidebar.js:98,159` AND ensure `.sidebar.expanded` on mobile sits above `.sidebar-backdrop` (`z-index: calc(var(--fs-z-modal) + 1)` or backdrop `var(--fs-z-dropdown)` and sidebar `var(--fs-z-modal)` — using existing token scale without raw z-index magic numbers).

### Changes by Unit & Component
- **Unit 1 (`U1` — Sidebar `768px`, Stacking & Keyboard A11y — `R2-1`)**:
  - `[MODIFY]` `frontend/src/components/Sidebar.js`: Change `< 768` → `<= 768` (L98, L159); add `toggleBtnRef` on `.mobile-toggle` (`type="button"`, `aria-label="Toggle navigation menu"`, `aria-expanded={mobileOpen}`); convert hub header `<div onClick>` (L229–L241) to `<button type="button" className="sidebar-hub-header" aria-expanded={isOpen}>`; add `Escape` keydown listener closing mobile drawer and returning focus to `toggleBtnRef.current`; remove inline border RGBA at L278 (move to `Sidebar.css`).
  - `[MODIFY]` `frontend/src/components/Sidebar.css`: Add button reset for `button.sidebar-hub-header`, move footer separator border to `.sidebar-footer` using `var(--fs-border)`, and ensure mobile `.sidebar` stacks above `.sidebar-backdrop` using `--fs-z-*` tokens.
  - `[NEW/MODIFY]` `frontend/src/components/__tests__/Sidebar.test.js` (or `SidebarA11y.test.js`): Add `T2-1` tests (`768px` open, `userEvent.tab()` DOM order across hub buttons, `Enter`/`Space` toggle, `Escape` close + focus return, `jest-axe`).
- **Unit 2 (`U2` — `ConfirmModal` Delete Gates & Expenditure `<Loading text>` — `R2-2`, `R2-3`)**:
  - `[MODIFY]` `frontend/src/pages/goals/GoalsPage.js`: Gate `handleDeleteGoal` behind `ConfirmModal` (`pendingDeleteGoal` state); keep `data-testid={`delete-goal-${goal._id}`}` intact.
  - `[MODIFY]` `frontend/src/pages/real-estate/fractional/FractionalDetailPage.js`: Gate `handleDeletePosition` behind `ConfirmModal` (`showDeleteConfirm` state); keep `data-testid="delete-fractional-btn"` intact.
  - `[MODIFY]` `frontend/src/pages/expenditure/BudgetsPage.js` (L338, L484), `ExpenditureAnalysisPage.js` (L836), `RecurringBills.js` (L287), `RecurringSuggestionsPage.js` (L173): Change `message="..."` → `text="..."`.
  - `[MODIFY/NEW]` Tests covering `T2-2` (Goals & Fractional `ConfirmModal` cancel/confirm) and `T2-3` (`<Loading text>` visible on Expenditure pages).
- **Unit 3 (`U3` — Complete Privacy Mode Tooltips & `fs-btn` Standardization — `R2-4`, `R2-5`)**:
  - `[MODIFY]` `frontend/src/styles/chartTheme.js`: Export `isPrivacyModeEnabled()` & `createPrivacyTooltipCallbacks(baseCallbacks)` (masking `label`, `afterLabel`, and `footer` callbacks when `data-fs-privacy="true"`) and wire default tooltip callbacks in `baseChartOptions()`.
  - `[MODIFY]` `frontend/src/pages/dashboard/NetWorthTrendCard.js` & `frontend/src/pages/reports/ComprehensiveReportPage.js`: Use `isPrivacyModeEnabled()` / `createPrivacyTooltipCallbacks()` in Chart.js tooltip callbacks.
  - `[MODIFY]` `frontend/src/components/layout/AccountSwitcher.js`: Add `.fs-privacy-mask` to Family Rollup monetary readouts.
  - `[MODIFY]` `frontend/src/pages/trades/CorporateActionsList.js`, `CorporateActionWizard.js`, `TradeForm.js`, `frontend/src/components/common/ConfirmModal.js`, `frontend/src/components/common/ErrorBoundary.js` (and matching CSS rules if needed): Upgrade enumerated action buttons to canonical `fs-btn fs-btn-primary|secondary|danger` classes while retaining layout modifier classes (e.g., `.confirm-modal-btn`, `.error-boundary-btn`) where parent CSS targets them.
  - `[MODIFY/NEW]` Tests covering `T2-4` (Chart.js tooltip masking + AccountSwitcher Family Rollup `.fs-privacy-mask`) and `T2-5` (`fs-btn` class assertions).
- **Unit 4 (`U4` — `R2b` Secondary UI/UX Polish)**:
  - `[MODIFY]` `frontend/src/components/layout/AccountSwitcher.js` & `AccountSwitcher.css`: Replace all inline hex styles (`#60a5fa`, `#38bdf8`, `#94a3b8`, `#64748b`) with CSS classes using `var(--fs-*)` tokens.
  - `[MODIFY]` `frontend/src/components/Navbar.css`: Raise mobile (`max-width: 768px`) `.nav-cmdk-btn`, `.nav-privacy-btn`, `.nav-notif-btn` (if applicable in `NotificationBell.css`), and `.navbar-links .nav-button` to `min-width: 44px; min-height: 44px` with `gap: 4px` and compact brand truncation (`0px` overflow at `390px`).
  - `[MODIFY]` `frontend/src/pages/DashboardSummary.js`: Wire error-state Retry button to `refetch()` from `useDashboardData()` instead of `window.location.reload()` (keeping file `≤ 120` lines).
  - `[MODIFY]` `frontend/src/pages/dashboard/NetWorthTrendCard.js`, `frontend/src/pages/goals/GoalsPage.js`, `frontend/src/pages/real-estate/fractional/FractionalDetailPage.js`: Replace raw `<p>Loading…</p>` text with `<Loading variant="card" text="..." />` and emit `useToast` feedback on create/update/delete mutations in `GoalsPage` & `FractionalDetailPage`.

### Decision-Gate Answers (for §5) & ISO/IEC 25010 Quality Attributes
- **Compatibility**: SemVer **patch/minor** (non-breaking frontend UI improvements; zero API contract changes; all `data-testid` & `aria-label` preserved).
- **Security**: No new trust boundary, auth change, or backend endpoint; reduces accidental data loss (`ConfirmModal`) and visual shoulder-surfing data exposure (Chart.js Privacy Mode tooltips).
- **Data & Privacy**: Improves privacy posture by masking Chart.js hover tooltips and Family Rollup monetary readouts under `data-fs-privacy="true"`; zero PII logged or persisted.
- **Quality Attributes Affected**: Accessibility (WCAG 2.1 AA keyboard nav, `aria-expanded`, `44×44px` mobile targets, `jest-axe`), Usability (`ConfirmModal`, `<Loading text>`, `useToast`, `refetch`), Privacy (complete Privacy Mode), Maintainability (standardized `fs-btn`, zero inline hex).

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / Evidence |
|---|---|---|---|---|
| Compatibility | **GATE** | Decision | `Decided` | Non-breaking frontend UI/a11y/privacy polish; zero API changes; all `data-testid`/`aria-label` preserved (§4). |
| Security | **GATE** | Decision | `Decided` | No new trust boundary or auth change; mitigates accidental deletes & tooltip shoulder-surfing (§4). |
| Standards (`eslint`, `stylelint`, `testid-guard`) | **GATE** | Verification | `Verified` | `eslint --no-ignore --max-warnings=0`, `stylelint`, `node frontend/scripts/tokens.js --check`, and `node frontend/scripts/testid-guard.js` all passed against `39a170a`. |
| Secrets | **GATE** | Verification | `Verified` | `git diff` audited across `U1`–`U4` (`3c62cc2..7d22ef2`); zero secrets committed. |
| Review | **GATE** | Verification | `Verified` | `/review-plan` Round 1 APPROVED; maintainer approved `v0.2` on 2026-12-14. |
| CI | **GATE** | Verification | `In Progress` | Pending merge & push confirmation. |
| Data and privacy | **RECORD** | Decision | `Decided` | Enhances Privacy Mode across Chart.js tooltips & Family Rollup; zero PII logged/persisted (§4). |
| Branching and commits | **RECORD** | Verification | `Verified` | `phase-a3-1b-ux-privacy`: `3c62cc2` (U1), `be31c52` (U2), `0edbeb6` (U3), `7d22ef2` (U4). |
| Dependencies and licensing | **RECORD** | Verification | `Verified` | Zero new dependencies added (`package.json` untouched). |
| Error handling & resilience | **RECORD** | Verification | `Verified` | `DashboardSummary.js` Retry wired to `refetch()`; `ErrorBoundary` buttons standardized on `fs-btn`. |
| Observability | **RECORD** | Verification | `N/A: pure frontend UI/CSS/a11y polish; no backend endpoints modified.` | — |
| Feature flags and config | **RECORD** | Verification | `N/A: all changes are non-breaking UI fixes individually revertible per commit.` | — |
| Documentation | **RECORD** | Verification | `Verified` | `CHANGELOG.md` updated under `## [Unreleased]` + `W1b` walkthrough delivered. |

---

## 6. Testing Criteria

- **Strategy**: Component & hook unit/integration tests via React Testing Library + `userEvent` + `jest-axe` targeting every `R2` Must requirement, paired with static design-system linters (`eslint`, `stylelint`, `testid-guard.js`, `tokens.js --check`) and calculation regression (`calculations.spec.js`).

| Test ID | Covers | Type | Input / Scenario | Expected Result | Falsifiability Method |
|---|---|---|---|---|---|
| **T2-1** | R2-1 | Integration + A11y (FE) | Set `window.innerWidth = 768` & fire `resize`; click `.mobile-toggle`; run `userEvent.tab()` across hub `<button>`s, press `Enter`/`Space`, press `Escape`; run `jest-axe` | Sidebar opens (`.expanded`) at `768px`; `userEvent.tab()` traverses hub `<button>`s in DOM order; `Enter`/`Space` toggles `aria-expanded`; `Escape` closes drawer and returns focus to `.mobile-toggle`; `0` critical/serious `jest-axe` violations | Fails on pre-change `Sidebar.js` (`< 768` no-op, `<div onClick>` untabbable, no `Escape` handler). |
| **T2-2** | R2-2 | Integration (FE) | Click Delete on `GoalsPage` and `FractionalDetailPage` → click Cancel → click Delete again → click Confirm | Cancel calls delete service `0` times; Confirm calls delete service `1` time; `ConfirmModal` renders with accessible dialog role | Fails on pre-change `GoalsPage.js` & `FractionalDetailPage.js` (immediate delete on first click). |
| **T2-3** | R2-3 | Unit / Static (FE) | Render Expenditure loading states & assert `<Loading text=...>` renders visible label; verify `0` `<Loading message=...>` calls remain in `pages/expenditure/` | Loading label text is rendered in DOM; `0` `message=` props remain | Fails on pre-change Expenditure pages (`message=` ignored by `Loading.js`). |
| **T2-4** | R2-4 | Unit + Integration (FE) | Set `document.documentElement.setAttribute('data-fs-privacy', 'true')`; invoke Chart.js tooltip `callbacks.label` in `baseChartOptions`, `NetWorthTrendCard`, and `ComprehensiveReportPage`; render `AccountSwitcher` Family Rollup; toggle `data-fs-privacy` back to `'false'` | All tooltip callbacks return `'••••••'` when `true` and formatted currency when `false`; Family Rollup monetary elements have `.fs-privacy-mask` | Fails on pre-change `chartTheme.js`, `NetWorthTrendCard.js`, `ComprehensiveReportPage.js`, and `AccountSwitcher.js`. |
| **T2-5** | R2-5 | Unit + Lint (FE) | Render `CorporateActionsList`, `CorporateActionWizard`, `TradeForm`, `ConfirmModal`, `ErrorBoundary`; assert action buttons carry `fs-btn` + variant class; run `stylelint` & `eslint --max-warnings=0` | All enumerated action buttons carry `fs-btn` + `fs-btn-primary|secondary|danger`; `0` lint/stylelint errors | Fails on pre-change components (`ca-btn`, `confirm-modal-btn`, `error-boundary-btn`, bare `fs-btn-danger`). |
| **T2b** | R2b | Unit + Static (`Should`, non-gating) | Assert `0` inline hex styles in `AccountSwitcher.js`/`Sidebar.js`; assert `DashboardSummary` error retry invokes `refetch()` instead of `window.location.reload`; assert `<Loading>` renders in `GoalsPage`/`FractionalDetailPage`/`NetWorthTrendCard` loading states; assert toast dispatch on mutation | All `R2b` polish assertions pass | N/A (`Should`, non-gating for `R2` Musts). |

- **Traceability**: Every Must (`R2-1`–`R2-5`) maps to a falsifiable test (`T2-1`–`T2-5`); `R2b` maps to `T2b`; `0` orphan tests.
- **Coverage Target**: `≥80%` line / `≥70%` branch on changed code.
- **Regression Suites**: `Sidebar.test.js`, `Navbar.test.js`, `AccountSwitcher.test.js`, `chartTheme.test.js`, `DashboardSummary.test.js`, `useDashboardData.test.js`, `ComprehensiveReportPage.test.js`, `GoalsPage.test.js`, `FractionalDetailPage.test.js`, `ConfirmModal.test.js`, `TradeForm.test.js`, `calculations.spec.js`, `testid-guard.js`.

---

## 7. Definition of Done

- [x] All Must requirements (`R2-1`–`R2-5`) and approved `R2b` polish implemented across `U1`–`U4`
- [x] All tests (`T2-1`–`T2-5`, `T2b`) + regression suites green and falsifiable
- [x] **[GATE]** `eslint --no-ignore --max-warnings=0`, `stylelint`, `tokens.js --check`, `testid-guard.js`, and `calculations.spec.js` (11/11) green on `phase-a3-1b-ux-privacy`
- [x] **[GATE]** `DashboardSummary.js` at 104 lines (`≤ 120`) preserved; `0px` horizontal overflow at `390px`; zero secrets committed
- [x] Every §5 item `Verified` with cited artifact (CI pending push)
- [x] `CHANGELOG.md` updated under `## [Unreleased]` + `W1b` walkthrough delivered
- [ ] Plan status set to `Completed` upon merge to `main`

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency | Owner | Review Trigger | Last Reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** (`TOP3`) | **Changing `ConfirmModal` / `CorporateActions` / `TradeForm` button classes breaks existing test selectors or visual spacing** | 2 | 2 | **4 (Med)** | Yes | Keep all `data-testid` & `aria-label` intact; retain layout-only modifier classes if needed alongside `fs-btn`; run `testid-guard.js` & touched Jest suites after `U3`. | Revert `U3` commit or adjust layout modifier CSS. | Agent | `U3` | 2026-12-14 |
| **K2** (`TOP3`) | **Raising mobile Navbar icons to `44×44px` causes horizontal overflow at `390px` on inner log routes with `+` Add button** | 2 | 2 | **4 (Med)** | Yes | Keep `gap: 4px`, hide text labels at `≤768px`, constrain `.navbar-brand` with `min-width: 0; overflow: hidden; text-overflow: ellipsis`, and verify width budget (`242px < 390px`). | Reduce `.navbar` left padding or gap by `2px` while keeping `44×44px` hit areas. | Agent | `U4` | 2026-12-14 |
| **K3** (`TOP3`) | **Converting Sidebar hub headers to `<button>` alters desktop hover/collapse styling or breaks `Sidebar.test.js`** | 1 | 2 | **2 (Low)** | Yes | Reset native `<button>` background/border/font inheritance explicitly in `Sidebar.css` and run `Sidebar.test.js` + `stylelint` in `U1`. | Revert `U1` commit. | Agent | `U1` | 2026-12-14 |

---

## 9. Delivery Plan

- **Estimation basis:** Independent re-estimation anchored on `W1a` velocity (`~0.5–1.5 engineering days` focused session; conservative baseline `2.0 engineering days`, range `1.5–2.5 d` vs. Master Action Plan's `2.5 d` midpoint).
- **WBS:**

| Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **U1** | `Sidebar.js` + `Sidebar.css` (`≤768px` drawer, z-index stacking, `<button>` hubs, `Escape` focus return, inline border removal) + `T2-1` | — | 0.5 d | R2-1, R2b |
| **U2** | `ConfirmModal` on `GoalsPage` & `FractionalDetailPage` + 5 `<Loading text>` fixes across 4 Expenditure pages + `T2-2` / `T2-3` | — | 0.5 d | R2-2, R2-3 |
| **U3** | Privacy Mode Chart.js tooltips (`chartTheme.js`, `NetWorthTrendCard`, `ComprehensiveReportPage`) + `AccountSwitcher` `.fs-privacy-mask` + `fs-btn` standardization (`CorporateActionsList`, `CorporateActionWizard`, `TradeForm`, `ConfirmModal`, `ErrorBoundary`) + `T2-4` / `T2-5` | — | 0.5 d | R2-4, R2-5 |
| **U4** | `R2b` polish (`AccountSwitcher` tokenized CSS, `44×44px` mobile Navbar targets, `DashboardSummary` `refetch()` retry, `<Loading>` skeletons & `useToast` on Goals/Fractional) + `T2b`, full regression & `CHANGELOG.md` | U1–U3 | 0.5 d | R2b |

- **WBS Baseline Total:** **`2.0 engineering days`** (range `1.5–2.5 d`), **Task Count:** **4 commits**.
- **Rollout & Rollback:** Execute on `phase-a3-1b-ux-privacy` with 1 atomic commit per unit (`U1`–`U4`) and green CI before merge to `main`. Any unit can be reverted independently via `git revert <sha>`.
- **Actuals:** Completed all 4 units (`U1`–`U4`) on `2026-12-14` in 1 focused session (~0.25 engineering day vs. `2.0 d` baseline). All targeted Jest suites, `eslint --no-ignore --max-warnings=0`, `stylelint`, `tokens.js --check`, `testid-guard.js`, and `calculations.spec.js` passed with 0 errors/warnings.

---

## 10. Plan Quality Bar (Standalone)

- [x] Every codebase claim is cited with a file path and line number on `main@39a170a`
- [x] Baseline documented in §1
- [x] Every Must requirement (`R2-1`–`R2-5`) has a falsifiable test (`T2-1`–`T2-5`); `R2b` has `T2b`; zero orphan tests
- [x] Every NFR has a measurable criterion (`0` lint/stylelint warnings, `0` critical/serious `jest-axe`, `0px` overflow at `390px`, `DashboardSummary.js ≤ 120` lines)
- [x] No unresolved TBDs; zero blocking questions
- [x] Every assumption (`A1`–`A3`) has a falsifier, method, verify-by, and owner
- [x] Top 3 risks scored with concrete mitigations & contingencies
- [x] Rollback and reversibility stated
- [x] Every §5 Decision item is `Decided` and every Verification item is `Planned`
- [x] T3 items: N/A (Tier T2)
- [x] Tier matches work with exclusion checks documented
- [x] **Approver citation spot-check**: three citations verified prior to approval (recorded in §11).

---

## 11. Approval Record (Standalone)

*Required approvers: 1 (Tier T2 — repository maintainer).*

| Version approved | Approver (name / role) | Date | Source cited | Scope approved | Conditions |
|---|---|---|---|---|---|
| `v0.2` | Repository maintainer (user) | 2026-12-14 | Chat message: `"apply changes and start execution"` | `R2-1`–`R2-5`, `R2b` (`U1`–`U4`) | Incorporate both `/review-plan` Round 1 minor improvements. |

- **Citation spot-check (`main@39a170a`)**:
  1. `frontend/src/components/Sidebar.js:98,159,229-241` & `Sidebar.css:123` (`< 768` vs `max-width: 768px` & `<div onClick>` hubs) — verified.
  2. `frontend/src/pages/goals/GoalsPage.js:134,430` & `frontend/src/pages/real-estate/fractional/FractionalDetailPage.js:136,179` (unconfirmed deletes) — verified.
  3. `frontend/src/pages/expenditure/BudgetsPage.js:338,484` & `frontend/src/styles/chartTheme.js:91-99` (`message=` prop bug & unmasked Chart.js tooltips) — verified.
- **Open Blocking questions at approval:** _none_
