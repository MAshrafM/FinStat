# UI Phase 12A — Cleanup & Consolidation Walkthrough (Gate 19)

**Branch:** `phase-ui-12a-cleanup` (from `main @ 9f6bb7c`, tag `ui-phase-12a-start`)  
**Scope:** [`docs/UI-UX_Plan/UI-UX-PLAN.md`](file:///d:/Projects/FinStat/docs/UI-UX_Plan/UI-UX-PLAN.md) §6.16 & `AGENTS.md` D22 Constraint 4

---

## 1. Summary of Changes

### 1.1 Unconditional Theme Application (D22 Constraint 4)
- [`frontend/src/App.js`](file:///d:/Projects/FinStat/frontend/src/App.js): Added `useLayoutEffect` to set `document.documentElement.dataset.fsTheme = 'dark'` unconditionally across every route; removed the duplicate `import './components/Table.css'`.
- [`frontend/src/components/ProtectedRoute.js`](file:///d:/Projects/FinStat/frontend/src/components/ProtectedRoute.js): Deleted `THEMED_PATTERNS`, `isThemedRoute`, and per-route `useLayoutEffect` allowlist logic; `<main>` receives `.fs-page` unconditionally (`className="main-content fs-page ..."`).
- [`frontend/src/pages/LandingPage.js`](file:///d:/Projects/FinStat/frontend/src/pages/LandingPage.js): Removed per-page `data-fs-theme` toggle `useLayoutEffect` (inherited from `App.js`).

### 1.2 Theme Consolidation (`theme-components.css` → `theme.css`)
- Merged [`frontend/src/styles/theme-components.css`](file:///d:/Projects/FinStat/frontend/src/styles/theme-components.css) into [`frontend/src/styles/theme.css`](file:///d:/Projects/FinStat/frontend/src/styles/theme.css) and deleted `theme-components.css`.
- Removed `import './styles/theme-components.css'` from [`frontend/src/index.js`](file:///d:/Projects/FinStat/frontend/src/index.js).
- Removed the `stylelint-disable declaration-property-value-allowed-list, color-no-hex` block, fallback hex literals (`#ddd`, `#2c3e50`, `#6c757d`, `#e9ecef`), and `999px` pill literals from [`frontend/src/styles/theme.css`](file:///d:/Projects/FinStat/frontend/src/styles/theme.css), and centralized shared component tone/accent rules (`--fs-positive`, `--fs-negative`, `--fs-warning`, `--fs-accent`) inside `theme.css` so component CSS stays tone-free (`lint-tones.js` clean).
- Tokenized `body` colors in [`frontend/src/index.css`](file:///d:/Projects/FinStat/frontend/src/index.css).

### 1.3 Legacy & Shared CSS Tokenization
- Rewrote/tokenized all 11 legacy shared CSS files (`AnalysisCard.css`, `Form.css`, `Modal.css`, `PaginationControls.css`, `SummaryRow.css`, `Table.css`, `ConfirmModal.css`, `ProtectedAction.css`, `UndoToast.css`, `ViewOnlyBanner.css`, `ComponentTable.css`) plus shell/common CSS (`App.css`, `Navbar.css`, `Sidebar.css`, `ErrorBoundary.css`, `Toast.css`, `AppLauncher.css`, `AccountSwitcher.css`) using neutral `--fs-*` tokens.
- Cleaned remaining page CSS violations:
  - [`frontend/src/pages/trades/Trades.css`](file:///d:/Projects/FinStat/frontend/src/pages/trades/Trades.css): Removed pre-Phase-7A light-mode block and tokenized `.total-display`.
  - [`frontend/src/pages/expenditure/Expenditure.css`](file:///d:/Projects/FinStat/frontend/src/pages/expenditure/Expenditure.css): Tokenized pre-Phase-4 legacy rules (replaced raw hex, gradients, shadows, oversized radii, and `!important` declarations with `--fs-*` tokens).
  - [`frontend/src/pages/expenditure/ExpenditureSubNav.css`](file:///d:/Projects/FinStat/frontend/src/pages/expenditure/ExpenditureSubNav.css), [`BudgetsPage.css`](file:///d:/Projects/FinStat/frontend/src/pages/expenditure/BudgetsPage.css), [`RecurringBills.css`](file:///d:/Projects/FinStat/frontend/src/pages/expenditure/RecurringBills.css), [`RecurringSuggestionsPage.css`](file:///d:/Projects/FinStat/frontend/src/pages/expenditure/RecurringSuggestionsPage.css), [`RulesPage.css`](file:///d:/Projects/FinStat/frontend/src/pages/expenditure/RulesPage.css): Removed remaining `!important`, raw hex/rgba fallbacks, and oversized radii.
  - [`frontend/src/pages/reports/ComprehensiveReport.css`](file:///d:/Projects/FinStat/frontend/src/pages/reports/ComprehensiveReport.css): Preserved `@media print` verbatim per §13 Non-Goals with an explicit scoped `/* stylelint-disable declaration-no-important, color-no-hex -- Print stylesheet (@media print) preserved per §13 Non-Goals for physical white-paper output */`.

---

## 2. Verification Results

| Check | Command | Result |
|---|---|---|
| Full-repo Stylelint | `npx stylelint "src/**/*.css"` | **0 errors, 0 warnings** |
| Tone scoping & token check | `node frontend/scripts/lint-tones.js` | **0 violations** across 61 page CSS files; **0 undefined tokens** across 63 CSS files |
| Ratchet check | `node frontend/scripts/lint-ratchet.js --base 9f6bb7c` | **0 regressions** across 62 CSS files |
| Route allowlist check | `node frontend/scripts/ui-coverage.js --assert-allowlist` | **Passed** (75 routes in `App.js`, 0 allowlist patterns remaining) |
| ESLint (`--max-warnings=0`) | `npx eslint --max-warnings=0 src/App.js src/components/ProtectedRoute.js src/pages/LandingPage.js src/pages/__tests__/LandingPage.2fa.test.js` | **0 errors, 0 warnings** |
| Jest unit tests | `npx react-scripts test --watchAll=false --testPathPattern="ProtectedRoute\|LandingPage\|App\.test\|DashboardSummary\|AuthContext"` + re-run on `LandingPage.2fa\|ProtectedRoute.test` | **6 suites, 35 tests passed**; re-run **2 suites, 8 tests passed** |
| Production build (Gate 12) | `node --max-old-space-size=2048 node_modules/react-scripts/scripts/build.js` | **Compiled successfully** (0 errors, 0 warnings) |
| Playwright visual/a11y suite | 8 representative reference-match specs (`admin`, `dashboard`, `expenditure`, `landing`, `profile-settings`, `rebalancing-reports`, `security`, `trades`) against `localhost:3000` | **44 / 44 passed** (after updating obsolete Phase 3 unthemed `/trades` font-isolation test in `dashboard-reference-match.spec.js` to assert unconditional `data-fs-theme="dark"` + font load) |

---

## 3. Ready for Gate 19 Sign-Off

Upon **Gate 19 sign-off**, I will:
1. Update `docs/UI-UX_Plan/UI-UX-PLAN.md` and `CHANGELOG.md` for Phase 12A completion.
2. Commit and merge `phase-ui-12a-cleanup` into `main` with `--no-ff` and push to `origin/main`.
