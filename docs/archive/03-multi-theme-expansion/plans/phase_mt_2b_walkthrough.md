# Phase MT-2B Walkthrough: Theme Engine, Anti-FOWT & Settings Switcher

> **Branch**: `phase-mt-2b-engine` (cut from `main` at `a9ed78f`)  
> **Scope**: Frontend UI Only — Zero backend modifications (`git diff --name-only origin/main -- backend/` empty)  
> **Plan**: [`phase_mt_2b_implementation_plan.md`](./phase_mt_2b_implementation_plan.md) (`v1.9`)  
> **Date**: 2026-12-02

---

## 1. Summary of Implemented Changes

1. **CSP-Safe Pre-Paint Bootstrap (`frontend/public/theme-bootstrap.js`, `frontend/public/index.html`)**
   - Updated `<meta name="theme-color" content="#0c0d0f" />` in `index.html` and inserted `<script src="%PUBLIC_URL%/theme-bootstrap.js"></script>` immediately after it (before CRA stylesheet `<link>`s).
   - `theme-bootstrap.js` carries `/* eslint-disable no-restricted-syntax */`, the `tokens.js --write`-managed `/* fs-theme-map:start */ ... /* fs-theme-map:end */` sentinel (`window.__FS_THEME_MAP__`), and post-sentinel `try/catch` `localStorage.getItem('fs-theme')` lookup setting `document.documentElement.dataset.fsTheme` and `<meta name="theme-color">` synchronously before first paint.
   - **Accepted Ops Trade-Off**: `public/theme-bootstrap.js` is render-blocking (one small `<head>` round-trip, unhashed in CRA builds); `tokens.js --check` enforces sentinel parity in CI.

2. **Theme Context & Root Provider (`frontend/src/context/ThemeContext.js`, `frontend/src/App.js`, `ThemeContext.test.js`)**
   - Implemented `ThemeProvider` and `useTheme()` importing `THEME_MAP` from `themeManifest.generated.js` (zero circular imports), falling back deterministically when `window.__FS_THEME_MAP__` is absent.
   - Enforces `dataset.fsTheme → localStorage → 'dark'` precedence without writing `localStorage` on mount, imperatively writes DOM + `<meta>` *before* `setState`, degrades cleanly when `localStorage` throws, and syncs cross-tab `storage` events (including `removeItem` and `clear()` reverting to `'dark'`).
   - Replaced the hardcoded `dataset.fsTheme = 'dark'` `useLayoutEffect` in `App.js` with `<ThemeProvider>`.

3. **Settings Page Native-Radio Theme Switcher (`SettingsPage.js`, `SettingsPage.css`, `SettingsPage.test.js`, `ProfileSettingsA11y.test.js`)**
   - Added an **Appearance & Theme** `.settings-card` above the Cost-Basis form with a `<fieldset data-testid="theme-picker">`, `<legend className="fs-visually-hidden">`, native `name="fsTheme"` radios, `aria-describedby` links, and zero inline styles.
   - Reused `.method-option.active` teal selection from `theme.css` (zero `var(--fs-accent)` in `SettingsPage.css`) and zero-gradient static `:root` swatches (`background: var(--fs-swatch-<id>-bg); border-color: var(--fs-swatch-<id>-surface);`), collapsing to 1 column at `<= 768px` (`0px` overflow at `390px`).

4. **Synchronous Chart.js Reactivity (`chartTheme.js`, `chartTheme.test.js`, All 8 Consumers / 14 Chart Instances)**
   - Added lint-clean `useChartPalette()` and `useChartTheme(chartRefs, applyTheme)` (`useLayoutEffect` + `chart.update('none')`, position-preserving `idx`).
   - Wired `ref={...}` across all 8 consumers (14 live charts): `AnalysisCard.js`, `AllocationChart.js`, `PurchasingPowerChart.js`, `CertificateDetailPage.js`, `CurrencyDetailPage.js`, `AssetAllocationDonut.js` (keeping `borderColor` literal parity), `ExpenditureAnalysisPage.js` (5 charts), and `ComprehensiveReportPage.js` (3 charts, `idx` keyed to ref-array order `[cashFlowRef, catRef, assetRef]`).

5. **Canary & Reference Playwright Specs (`canary-themes.spec.js`, `profile-settings-reference-match.spec.js`)**
   - Switched canary `toHaveScreenshot` calls to array segments `['canary', theme, ...]` so baselines live under `baseline/canary/dark/` (outside root `manifest.json`).
   - Removed both dead `dataset.fsTheme = t` init-script writes (`:49`, `:138`) while keeping `localStorage.setItem('fs-theme', t)` (`:45`, `:134`).
   - Added 3 engine tests: bootstrap same-origin/`<head>` ordering, two-stage non-racy first-paint FOWT (`MutationObserver` on `document` + `rAF` + post-CSS `--fs-bg`), and `/settings` Arrow-key (`dark → light`) + `390px` overflow check.
   - Scoped cost-basis active selectors and hover in `profile-settings-reference-match.spec.js` to `.settings-page form`.

---

## 2. Verification Results

| Gate | Command / Scope | Outcome |
| :--- | :--- | :--- |
| **Tokens & Fonts** | `node frontend/scripts/tokens.js --check` & `--check --fonts` | **Passed** (`0` drift, 4 themes WCAG 2.1 AA pass, 72.64 KB woff2) |
| **CSS & Guardrails** | `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `npx stylelint "src/**/*.css"` | **Passed** (`0` violations, `0` regressions) |
| **D22 Selector Check** | `[data-fs-theme="` across `frontend/src/**/*.css` | **Passed** (`tokens.css` lines 3, 142, 219, 296 only) |
| **ESLint (`--max-warnings=0`)** | All 19 touched JS/spec/test files + `public/theme-bootstrap.js` | **Passed** (`0` errors, `0` warnings) |
| **14-Tag Chart Ref Check** | All 8 `react-chartjs-2` non-test files | **Passed** (`8/8` `useChartTheme`, `14/14` `ref={...}`) |
| **Jest Suites (`--runInBand`)** | 14 CRA suites (`125` tests) + `tests/calculations.spec.js` (`11` tests) | **Passed** (`15/15` suites, `136/136` tests) |
| **Canary Playwright** | `npx playwright test --project=canary` | **Passed** (`18/18` — `12/14` `0` diff vs `8eb1c9e`, `2/14` `/settings` rebaselined, `3` engine tests) |
| **Reference Playwright** | `npx playwright test --project=reference profile-settings-reference-match.spec.js` | **Passed** (`9/9`) |
| **A11y Playwright** | `npx playwright test --project=a11y --grep "settings"` | **Passed** (`3/3`, `axe-core` clean) |
| **Root Visual + Manifest** | `visual --grep "settings @" --update-snapshots` + `verify-baseline-manifest.js` | **Passed** (`6/6`, `334/334` root PNGs SHA-256 verified) |
| **Backend Isolation** | `git diff --name-only origin/main -- backend/` | **Passed** (empty) |

---

## 3. Visual Baseline Repo Audit (`D:\Projects\FinStat-visual-baselines`)

- **Pre-change promotion (`8eb1c9e`)**: Phase MT-2A (`9b65cce`) committed the canary spec without committing the 14 `dark` PNGs (leaving 14 untracked flat `canary-dark-*.png` files at root). Before any MT-2B app edits, all 14 pre-change `canary/dark/*.png` baselines were generated on `a9ed78f` and committed at `8eb1c9e`, and the 14 stale root `canary-dark-*.png` files were deleted.
- **Post-change `/settings` rebaseline (`40457b8`)**:
  - Updated 2 canary `/settings` PNGs (`canary/dark/settings-{1440,390}.png`) — before/after archived in session scratch (`canary-settings-{1440,390}-{before,after}.png`).
  - Updated 5 root visual `/settings` PNGs (`settings-{1440,1024,768,480,390}.png`, diffed against `db7e143`, archived in session scratch as `visual-settings-{1440,390}-{before,after}.png`) and regenerated `manifest.json` (`334/334` root PNGs verified).
