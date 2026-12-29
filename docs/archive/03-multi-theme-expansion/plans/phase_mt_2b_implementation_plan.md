# Phase MT-2B Implementation Plan (`v1.9`): Theme Engine, Anti-FOWT & Settings Switcher

> **Version**: `v1.9` (Implementation-Ready — Closes `VB-11`, `MB-18`, `z-26`, `z-27` plus Rounds 1–8)  
> **Initiative**: Multi-Theme Expansion (`MULTI-THEME-ACTION-PLAN.md` `v1.8` LOCKED)  
> **Branch**: `phase-mt-2b-engine` (cut from `main` after `a9ed78f`)  
> **Scope**: Frontend UI Only — Zero backend modifications  
> **Effort**: `M` (upper `M` with full 8-file / 14-chart reactivity wiring)

---

## Goal Description

Implement the runtime multi-theme engine, zero-FOWT pre-paint bootstrap, accessible `/settings` native-radio theme switcher, and zero-stale-frame Chart.js reactivity across all 8 chart-bearing components (14 live chart instances), while keeping `dark` as the default theme. Before editing any app code, materialize and commit the 14 pre-change `dark` canary baselines under `baseline/canary/dark/` in `D:\Projects\FinStat-visual-baselines` (`VB-11`), then prove **12/14 `dark` canary PNGs at 0 diff** after MT-2B changes, intentionally rebaseline `/settings` (2 canary PNGs + 5 root visual PNGs + `manifest.json` regeneration, `MB-17`), and refresh local reference-spec captures (`z-10`).

---

## User Review Required

> [!IMPORTANT]
> **Canary & Visual Baseline Scope (`B13`, `VB-10`, `VB-11`, `MB-17`, `z-27`)**:
> 1. **Pre-change canary baseline promotion (`VB-11`)**: Phase MT-2A (`9b65cce`) committed the canary harness but never committed the 14 `dark` canary PNGs to `D:\Projects\FinStat-visual-baselines` (still at `db7e143` with 334 root PNGs and 14 untracked stale root `canary-dark-*.png` captures). **Before modifying any component**, MT-2B verifies the 14 pre-change captures against the pre-MT-2B tree (`a9ed78f`), promotes/commits all 14 under `baseline/canary/dark/<slug>-<width>.png`, and deletes the 14 untracked root `canary-dark-*.png` files.
> 2. **Post-change 12/14 0-diff + `/settings` rebaseline (`§6.3`, `§7.2`, `MB-17`, `z-27`)**: Adding the Appearance & Theme picker to `SettingsPage.js` intentionally changes `/settings` pixels. Post-change, MT-2B rebaselines **only** the 2 `/settings` canary PNGs (`canary/dark/settings-{1440,390}.png`) and runs clean `--project=canary` to verify genuine **12/14 `dark` canary PNGs at 0 diff**, updates the 5 root visual `settings-{1440,1024,768,480,390}.png` baselines, regenerates & verifies `manifest.json` (334/334 root PNGs), and attaches both explicit before/after diff pairs to `plans/phase_mt_2b_walkthrough.md`:
>    - **Canary diff**: pre-change `canary/dark/settings-{1440,390}.png` → post-change `canary/dark/settings-{1440,390}.png`
>    - **Root visual diff**: `db7e143:settings-{1440,390}.png` → post-change `settings-{1440,390}.png`
>    Because the picker uses static `:root` swatch tokens (`--fs-swatch-<id>-bg` / `--fs-swatch-<id>-surface`), all 6 canary routes remain strict **0-diff** in MT-3A, MT-4A, and MT-4B.

---

## Proposed Changes

### 0. Pre-Change Canary Baseline Promotion (`D:\Projects\FinStat-visual-baselines`, `VB-11`)
- **Before modifying any app code** (on the pre-MT-2B tree at `a9ed78f`):
  1. Run `npx playwright test --project=canary --update-snapshots` to generate the 14 pre-change `baseline/canary/dark/<slug>-<width>.png` captures on the untouched tree, and byte-compare them against the 14 untracked root `canary-dark-*.png` files (confirming parity or keeping the freshly generated pre-change set).
  2. Delete the 14 untracked stale root `canary-dark-*.png` files from `D:\Projects\FinStat-visual-baselines\` so they cannot pollute `manifest.json`.
  3. Commit the 14 pre-change `canary/dark/*.png` baselines to `D:\Projects\FinStat-visual-baselines` (recording the commit SHA in `phase_mt_2b_walkthrough.md`). This establishes real pre-change baselines so the post-change **12/14 0-diff** gate is genuine non-regression evidence per §7.2.

---

### 1. Pre-Paint CSP-Safe Bootstrap & Meta (`frontend/public/`)

#### [NEW] `frontend/public/theme-bootstrap.js`
- **Sentinel Authoring & ESLint Header (`M-6`)**:
  - Top line includes `/* eslint-disable no-restricted-syntax */` (matching `themeManifest.generated.js:1`) so the hex values inside the sentinel never trip ESLint.
  - Authored **with** the `/* fs-theme-map:start */ ... /* fs-theme-map:end */` sentinel block already present (since `tokens.js --write` replaces an existing sentinel block and `--check` hard-fails if missing or duplicated).
  - Running `node frontend/scripts/tokens.js --write` populates `window.__FS_THEME_MAP__` verbatim from `tokens.json`.
- **Guard placement (`MB-4`, `MB-7`)**: Immediately **after** (and outside) the `/* fs-theme-map:end */` sentinel block, declare `const map = window.__FS_THEME_MAP__ || {};` (never above the sentinel, so `map` captures the populated global and `verifyBootstrapSync()`'s regex still matches cleanly). Reads `localStorage.getItem('fs-theme')` inside `try/catch` (`S36`), validates via `Object.prototype.hasOwnProperty.call(map, stored)`, defaults to `'dark'`, sets `document.documentElement.dataset.fsTheme = theme`, and null-guardedly updates `<meta name="theme-color">` `content` synchronously before first paint.
- **Ops note (`m-6`, `x-9`)**: `public/theme-bootstrap.js` is render-blocking (accepted trade-off: one extra `<head>` round-trip, noted in walkthrough) and unhashed in CRA builds; keep `tokens.js --check` in CI so a stale sentinel can never ship. `public/manifest.json` (`#000000`) and `public/site.webmanifest` (`#ffffff`) are deferred.

#### [MODIFY] `frontend/public/index.html`
- Update `<meta name="theme-color" content="#000000" />` (line 7) to `content="#0c0d0f"` (`S17`).
- Add `<script src="%PUBLIC_URL%/theme-bootstrap.js"></script>` inside `<head>` **immediately after `<meta name="theme-color">`** so it is the first `<script>` and precedes the CRA-injected `<link rel="stylesheet">` (`S25`).

---

### 2. Theme Context & Root Provider (`frontend/src/context/` & `App.js`)

#### [NEW] `frontend/src/context/ThemeContext.js`
- Imports **only** `THEME_MAP` from `../styles/themeManifest.generated` (zero circular dependency with `chartTheme.js`, `n-10`).
- Memoizes `themeMap = useMemo(() => (typeof window !== 'undefined' && window.__FS_THEME_MAP__) || THEME_MAP, [])` (`B15` deterministic fallback + `n-8` stable reference).
- Helper `applyThemeToDom(next, map)` guards `if (typeof document === 'undefined') return;` symmetrically (`y-4`), writes `document.documentElement.dataset.fsTheme = next`, and null-guardedly updates `<meta name="theme-color">` (`M-7` — never throws in JSDOM):
  ```js
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.fsTheme = next;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && map[next]) {
    meta.setAttribute('content', map[next]);
  }
  ```
- **Pre-Render Resolution & Degraded-Path Sync (`A-1`, `M-7`, `S24`, `vm-4`, `x-4`, `x-5`, `y-3`)**:
  - `themeMap` is declared **before** the `useState` initializer (`x-5`).
  - Precedence is `dataset.fsTheme` → `localStorage` → `'dark'` (`y-3`; tests clear `dataset.fsTheme` in `afterEach` so stale JSDOM attributes never mask `localStorage`).
  - Inside `useState(() => { ... })`, reads `document.documentElement.dataset.fsTheme` (if valid in `themeMap`), else reads `localStorage.getItem('fs-theme')` inside `try/catch` and validates against `themeMap` (`x-4`), else defaults to `'dark'`, then calls `applyThemeToDom(resolved, themeMap)` synchronously (idempotent under React StrictMode double-invocation, never writing to `localStorage`).
- **Imperative DOM Write Ordering & Listener Lifecycle (`B7`, `S20`, `S21`, `m-5`, `m-7`, `n-8`, `vm-2`, `vm-3`, `y-8`)**:
  - `availableThemes = useMemo(() => Object.keys(themeMap), [themeMap])` (`vm-3`).
  - `setTheme = useCallback((next) => { ... }, [themeMap])`: validates `Object.prototype.hasOwnProperty.call(themeMap, next)` upfront (early-returns with zero DOM/storage writes if invalid, `m-10`), imperatively calls `applyThemeToDom(next, themeMap)`, writes `localStorage.setItem('fs-theme', next)` inside `try/catch` (**catch falls through** — never returns early — `y-8`), and then calls `setThemeState(next)`.
  - Cross-tab listener registered in `useEffect(..., [themeMap])` with `return () => window.removeEventListener('storage', handleStorage);` cleanup (`vm-2`), handling:
    - `event.key === 'fs-theme'` with valid `event.newValue` → `applyThemeToDom(event.newValue, themeMap)` + `setThemeState(event.newValue)`.
    - `event.key === 'fs-theme'` with `event.newValue === null` (`localStorage.removeItem`, `m-5`) OR `event.key === null` (`localStorage.clear()`, `S37`) → reverts to `'dark'` via `applyThemeToDom('dark', themeMap)` + `setThemeState('dark')` **without writing back to `localStorage`** (`S52`).
  - Provider context value `{ theme, setTheme, availableThemes }` is wrapped in `useMemo(..., [theme, setTheme, availableThemes])` (`m-7`, `n-8`).
  - Default context value (for isolated unit tests rendered without `<ThemeProvider>`): `{ theme: 'dark', setTheme: () => {}, availableThemes: Object.keys(THEME_MAP) }`.

#### [MODIFY] `frontend/src/App.js`
- Remove unused `useLayoutEffect` import from line 2 (`m-1`).
- Wrap `<Router>` in `<ThemeProvider>` and remove the hardcoded `dataset.fsTheme = 'dark'` effect.

#### [NEW] `frontend/src/context/__tests__/ThemeContext.test.js`
- `afterEach` resets `delete document.documentElement.dataset.fsTheme`, removes any test `<meta name="theme-color">`, clears `localStorage`, `delete window.__FS_THEME_MAP__` (`z-4`), and restores all Jest spies (`y-2`).
1. Default `'dark'` resolution + lazy `localStorage` (not written on mount).
2. `setTheme('light')` updates `dataset.fsTheme`, `<meta name="theme-color">` (tested both with and without `<meta>` present — null-guard `M-7`), and `localStorage`.
3. `setTheme('invalid-id')` early-returns with zero DOM and zero `localStorage` writes (`m-10`).
4. **B7 + `VB-1` regression test**: Stubs `jest.spyOn(window, 'getComputedStyle')` keyed off `document.documentElement.dataset.fsTheme` (matching repo precedent in `chartTheme.test.js:78-98`, since JSDOM 16.7.0 does not resolve CSS custom properties from `<style>` blocks). Asserts child `useLayoutEffect([theme])` sees **both** `dataset.fsTheme === 'light'` AND the light `--fs-bg` value from `getComputedStyle` on the very first pass when `setTheme('light')` is called.
5. **B15 / `A-1` / `VB-1` degraded-mount test**: With `window.__FS_THEME_MAP__ = undefined`, `localStorage.setItem('fs-theme', 'blue-glass')`, and the same `getComputedStyle` spy, `ThemeProvider` mounts with all themes from `themeManifest.generated.js`, imperatively applies `dataset.fsTheme = 'blue-glass'` + `<meta name="theme-color">` **before child `useLayoutEffect` runs** (asserting child sees `'blue-glass'` + blue-glass token on first mount!), and does not write `localStorage`.
6. Blocked `localStorage` (`throw` on `getItem`/`setItem`) degrades cleanly to in-memory state.
7. Cross-tab `storage` event with `key === null` (`clear()`) AND `key === 'fs-theme', newValue === null` (`removeItem()`, `m-5`) both revert to `'dark'` and update `<meta name="theme-color">` without writing to `localStorage`.

---

### 3. Settings Page Native-Radio Theme Switcher (`frontend/src/pages/profile/`)

#### [MODIFY] `frontend/src/pages/profile/SettingsPage.js` & `SettingsPage.css`
- **Active Teal Selection Reuse (`B-2`)**: Reuse `.method-option` + `.method-option.active` + `<CheckCircle className="check-icon" />` (already styled with `var(--fs-accent)` in exempt `frontend/src/styles/theme.css:3207-3217`) — zero `var(--fs-accent)` in `SettingsPage.css` and zero edits to `theme.css`.
- **Imports (`z-21`)**: Add `Palette` to the `lucide-react` import in `SettingsPage.js:3` (alongside `Sliders, Save, CheckCircle, HelpCircle, ArrowLeft, Trash2`) and import `useTheme` from `../../context/ThemeContext`.
- **Accessible Markup & Layout Structure (`B5`, `M-1`, `MB-14`, `MB-15`, `S13`, `m-2`, `m-3`, `n-3`, `n-4`, `z-1`, `z-3`, `z-15`, `z-16`, `z-21`)**:
  - Wrap the **Appearance & Theme** picker in a `<div className="settings-card">` (`z-3`) above the Cost-Basis form, with a visible `.settings-section` header matching `SettingsPage.js:79-86`: `.section-title` (`<Palette size={20} className="section-icon" aria-hidden="true" />` + `<h2>Appearance &amp; Theme</h2>`) and `<p className="section-description">` (`MB-15` — ensures a single `/settings` rebaseline with no follow-up heading shift).
  - Inside the section, render `<fieldset data-testid="theme-picker" className="theme-picker-group">` with `<legend className="fs-visually-hidden">Application Theme</legend>` (`theme.css:814`, closing `M-1`) and `<div className="theme-picker-grid">` (`MB-14`).
  - Iterate `availableThemes` from `useTheme()` (`m-2`), looking up display metadata from a local `THEME_META` constant (`dark: 'Dark Graphite'`, `light: 'Light'`, `blue-glass: 'Blue Glass'`, `green-glass: 'Green Glass'`) where `meta.label` equals the visible card title (WCAG 2.5.3 Label in Name, `z-1`), with a safe fallback (`{ label: id, description: 'Application color theme.' }`, `n-4`, `y-5`).
  - Mirror the exact `.method-option` flex/content structure (`MB-14`) with **zero inline styles** (`z-15` — `profile-settings-reference-match` asserts `[style]` count === `0`):
    ```jsx
    <label data-testid={`theme-option-${id}`} aria-label={meta.label} className={`method-option theme-option ${theme === id ? 'active' : ''}`}>
      <input type="radio" name="fsTheme" value={id} checked={theme === id} onChange={() => setTheme(id)} aria-describedby={`theme-desc-${id}`} />
      <span className={`theme-swatch theme-swatch--${id}`} aria-hidden="true" />
      <div className="option-content">
        <div className="option-header">
          <strong>{meta.label}</strong>
          {theme === id && <CheckCircle size={18} className="check-icon" aria-hidden="true" />}
        </div>
        <span id={`theme-desc-${id}`} className="theme-desc">{meta.description}</span>
      </div>
    </label>
    ```
- **Static Swatch & Responsive CSS (`NB-1`, `MB-11`, `m-4`, `m-9`, `n-1`, `n-2`, `y-5`, `z-2`, `z-15`, `z-16`, `z-24`)**:
  - **Zero inline styles in JSX (`NB-1`, `z-15`)**: `.theme-desc { display: block; color: var(--fs-text-2); font-size: 13px; line-height: 1.5; }` lives in `SettingsPage.css`.
  - `.theme-swatch` sets `width: 28px; height: 28px; flex-shrink: 0; border-radius: var(--fs-radius-sm); border: var(--fs-border-width) solid var(--fs-border); background: var(--fs-surface);` (`m-4`, `n-1`, `z-16`), followed by compound per-theme classes `.theme-swatch.theme-swatch--dark`, `--light`, `--blue-glass`, `--green-glass` (`z-2`, `z-24`) with **zero gradients**:
    ```css
    html[data-fs-theme] .fs-page .settings-page .theme-swatch.theme-swatch--<id> {
      background: var(--fs-swatch-<id>-bg);
      border-color: var(--fs-swatch-<id>-surface);
    }
    ```
  - **Fieldset overflow reset (`MB-11`)**: `.theme-picker-group` sets `min-inline-size: 0; border: 0; margin: 0; padding: 0;` and grid children set `min-width: 0;`.
  - Responsive layout (`n-2`): `.theme-picker-grid` renders 2 columns on desktop and collapses to 1 column at `@media (max-width: 768px)` (`0px` overflow at `390px`).
  - All new rules in `SettingsPage.css` use the existing `html[data-fs-theme] .fs-page .settings-page ...` attribute-existence prefix (`m-9`, `MT-I3`).
- **Tests (`M-4`, `M-5`, `n-4`, `x-7`, `y-2`, `z-19`)**:
  - Wrap `SettingsPage` in `<ThemeProvider>` inside `SettingsPage.test.js` (`M-5`), assert `within(screen.getByTestId('theme-picker')).getAllByRole('radio')` has length `availableThemes.length` (`n-4`, `z-19` — excludes the 3 cost-basis radios), `name="fsTheme"`, `aria-describedby` → `#theme-desc-${id}`, and clicking switches checked state & `dataset.fsTheme`. Reset `dataset.fsTheme`, `<meta name="theme-color">`, `localStorage`, `delete window.__FS_THEME_MAP__`, and restore all Jest spies in `afterEach` (`x-7`, `y-2`).
  - Wrap `SettingsPage` in `<ThemeProvider>` inside `frontend/src/pages/profile/__tests__/ProfileSettingsA11y.test.js` as well (`x-7`) and assert `jest-axe` passes with the live theme picker (`M-4`).

---

### 4. Synchronous Chart.js Reactivity (`chartTheme.js` & All 8 Consumers)

#### [MODIFY] `frontend/src/styles/chartTheme.js`
- Imports `useLayoutEffect`, `useMemo`, `useRef` from `'react'` and `useTheme` from `'../context/ThemeContext'` (no import cycle, `n-10`).
- Exports **`useChartPalette()`** (`MB-18` — lint-clean memoized palette seam that eliminates all `react-hooks/exhaustive-deps` and `no-unused-vars` warnings across consumers):
  ```js
  export function useChartPalette() {
    const { theme } = useTheme();
    return useMemo(() => (theme ? getChartPalette() : getChartPalette()), [theme]);
  }
  ```
- Exports `useChartTheme(chartRefs, applyTheme)` (`B6`, `B7`, `M-2`, `M-3`, `S23`, `S32`, `VB-5`, `m-8`, `x-6`):
  ```js
  export function useChartTheme(chartRefs, applyTheme) {
    const { theme } = useTheme();
    const applyRef = useRef(applyTheme);

    useLayoutEffect(() => {
      applyRef.current = applyTheme;
    });

    useLayoutEffect(() => {
      const list = Array.isArray(chartRefs) ? chartRefs : [chartRefs];
      const hasLive = list.some((r) => Boolean(r?.current));
      if (!hasLive) return;

      const palette = getChartPalette();
      list.forEach((r, idx) => {
        const chart = r?.current;
        if (!chart) return;
        if (typeof applyRef.current === 'function') {
          applyRef.current(chart, palette, idx);
        }
        if (typeof chart.update === 'function') {
          chart.update('none');
        }
      });
    }, [theme, chartRefs]);
  }
  ```
  - **Position-preserving `idx` (`VB-5`)**: iterates `list.forEach((r, idx) => ...)` without `filter(Boolean)` so null intermediate refs never shift `idx` in multi-chart pages.
  - **Ref-held callback (`M-3`, `x-6`)**: `applyRef.current` updated in an un-gated `useLayoutEffect` (React 19 concurrent-safe) so `applyTheme` stays out of the theme-switch effect deps (zero ESLint warnings, zero redundant updates).
  - **First-mount note (`m-8`)**: `react-chartjs-2` creates the Chart instance in `useEffect`, so `useLayoutEffect` early-returns on first mount; on theme switch with a live ref, it mutates the Chart synchronously before paint.

#### Per-File Chart Wiring Table — All 8 Consumers / 14 Instances (`B-1`, `M-2`, `A-2`, `MB-1`, `MB-2`, `MB-5`, `MB-9`, `MB-18`, `VB-6`, `VB-9`, `S39`, `x-8`, `y-6`, `y-7`, `z-14`, `z-22`, `z-23`)

Every row below imports `useRef` (if missing) + `useChartTheme` from `chartTheme.js`, declares the ref(s), attaches `ref={...}` directly onto each `<Bar>` / `<Line>` / `<Doughnut>` / `<Pie>` JSX element (`VB-9`), and calls `useChartTheme(refOrRefs, applyTheme)` **inside the top-level hook block alongside the existing chart memos and strictly above the first early return** (`z-22` — specifically `PurchasingPowerChart` `:115-206` above `:279`, `CertificateDetailPage` `:323-408` above `:485`, `CurrencyDetailPage` `:85-242` above `:285`). **No chart consumer declares `const { theme } = useTheme()`** (`MB-18`): memoized rows (2–6, 8) use `const palette = useChartPalette();` and list `palette` in memo deps only where `palette` is genuinely referenced (`--max-warnings=0` clean); unmemoized rows (1, 7) already re-render when `useChartTheme`'s internal `useTheme()` updates:

| # | File | Charts | React Imports + Ref Declaration & JSX Attachment (`VB-9`, `z-14`) | Lint-Clean Palette Seam (`MB-18`) | `applyTheme(chart, palette, idx)` Updates |
| :-: | :--- | :---: | :--- | :--- | :--- |
| 1 | `components/AnalysisCard.js` | 1 (`<Bar>`) | Add `useRef`; `const chartRef = useRef(null)`; `<Bar ref={chartRef} ... />` | *(unmemoized — calls `getChartPalette()` on render; no `useChartPalette`)* | Dataset `backgroundColor`/`borderColor` + tooltip/scale colors |
| 2 | `components/portfolio/AllocationChart.js` | 1 (`<Bar>`) | Add `useRef`; `const chartRef = useRef(null)`; `<Bar ref={chartRef} ... />` | Hoist `const palette = useChartPalette();`, remove inner `getChartPalette()` (`:77`), add `palette` to `:76` memo deps (`:166`) | Dataset fills/borders + `barDefaults()` tooltip/scale/grid colors |
| 3 | `pages/analytics/PurchasingPowerChart.js` | 1 (`<Line>`) | Add `useRef`; `const chartRef = useRef(null)`; `<Line ref={chartRef} ... />` (`useChartTheme` in `:115-206` above `:279`) | Replace `:115` `useMemo(() => getChartPalette(), [])` with `const palette = useChartPalette();` (`chartData` `:204` via `seriesColor`, `chartOptions` `:243`, and `lastPointLabelPlugin` `:271` already depend on `palette`) | Dataset stroke/fill + `baseChartOptions()` scale/grid/tooltip colors |
| 4 | `pages/certificates/CertificateDetailPage.js` | 1 (`<Line>`) | Reuse `useRef`; `const chartRef = useRef(null)`; `<Line ref={chartRef} ... />` (`useChartTheme` in `:323-408` above `:485`) | Replace `:323` `const palette = getChartPalette();` with `const palette = useChartPalette();` (`chartData` `:356`, `chartOptions` `:405`, and plugin `:408` already depend on `palette`) | Actual/projected dataset colors + `baseChartOptions()` scale/grid/tooltip colors |
| 5 | `pages/currency/CurrencyDetailPage.js` | 1 (`<Line>`) | Add `useRef`; `const chartRef = useRef(null)`; `<Line ref={chartRef} ... />` (`useChartTheme` in `:85-242` above `:285`) | Replace `:85` `useMemo(() => getChartPalette(), [])` with `const palette = useChartPalette();` (`chartData` `:188`, `chartOptions` `:240`, and plugin `:242` already depend on `palette`) | Rate dataset colors + `baseChartOptions()` scale/grid/tooltip colors |
| 6 | `pages/dashboard/AssetAllocationDonut.js` | 1 (`<Doughnut>`) | Add `useRef`; `const chartRef = useRef(null)`; `<Doughnut ref={chartRef} ... />` | Replace `getChartPalette()` with `const palette = useChartPalette();` (`chartData` `:75` already lists `palette`); in `chartOptions` (`:77-89`), pass `backgroundColor: palette.surface, bodyColor: palette.text2` in tooltip override and change deps `[]` → `[palette]` | Arc `backgroundColor` + `doughnutDefaults()` tooltip colors; **keep `borderColor` literal parity** (`MB-5`, `MB-9`, `z-9`) |
| 7 | `pages/expenditure/ExpenditureAnalysisPage.js` | **5** (`4×<Pie>`, `1×<Bar>`) | Add `useRef`, `useMemo`; `volAllRef` (idx 0: Volume by Type all years), `volYearRef` (idx 1: Volume by Type selected year), `catAllRef` (idx 2: Category Breakdown all years), `catYearRef` (idx 3: Category Breakdown selected year), `monthlyBarRef` (idx 4: Monthly Breakdown bar); `useMemo(() => [volAllRef, volYearRef, catAllRef, catYearRef, monthlyBarRef], [])`; attach `ref={...}` to all 5 tags (`z-14`) | *(unmemoized — calls `getChartPalette()` on render; no `useChartPalette`)* | Position-indexed (`idx 0..4`) dataset colors + bar/pie tooltip/scale/arc border colors |
| 8 | `pages/reports/ComprehensiveReportPage.js` | **3** (`1×<Line>`, `2×<Doughnut>`) | Add `useRef`; `cashFlowRef` (idx 0), `catRef` (idx 1), `assetRef` (idx 2); `useMemo(() => [cashFlowRef, catRef, assetRef], [])`; attach `ref={...}` to all 3 tags | Hoist `const palette = useChartPalette();`, remove the 3 inner `getChartPalette()` calls (`:110`, `:145`, `:163`), update `cashFlowChartData` (`:140`), `categoryChartData` (`:159`), and `assetAllocationData` (`:192`) deps `[report]` → `[report, palette]`; `chartCommonOptions` (`:36-54`) stays static (`MB-2`, `y-7`) | Position-indexed (`idx 0..2`) dataset colors only (`MB-2`); **`idx` follows the ref-array order `[cashFlowRef (0), catRef (1), assetRef (2)]` — NOT JSX/DOM order (`cashFlow, assetAllocation, category`)** (`z-23`) |

- **Live-Ref Verification (`VB-9`)**: In addition to `chartTheme.test.js`, (a) gate 5 asserts all 14 `<Bar>`/`<Line>`/`<Doughnut>`/`<Pie>` JSX tags across the 8 files carry a `ref={` prop, and (b) add one component-level test in `AssetAllocationDonut.test.js` with a `React.forwardRef` mock `<Doughnut>` exposing a mock `update` spy, switching theme via `ThemeProvider` and asserting `mockChart.update('none')` fires!

#### [MODIFY] `frontend/src/styles/__tests__/chartTheme.test.js` (`VB-3`, `VB-4`, `VB-5`, `MB-10`, `y-2`)
- Add RTL (`render`, `act`) + `<ThemeProvider>` harness and `jest.spyOn(window, 'getComputedStyle')` keyed on `document.documentElement.dataset.fsTheme` (restored + DOM reset + `delete window.__FS_THEME_MAP__` in `afterEach`, `y-2`).
- Test `useChartTheme` & `useChartPalette`:
  1. Early-returns cleanly when `chartRef.current` is `null`.
  2. Assigns `chartRef.current = mockChart` before `act(() => setTheme('light'))` (`MB-10`), then asserts `applyTheme(mockChart, palette, 0)` receives **distinct newly computed light palette colors** and `mockChart.update('none')` is called (and `useChartPalette()` returns the new light palette reference).
  3. Multi-ref array `[nullRef, liveRef]` (test-only inline array, `z-8`; with `liveRef.current = mockChart` assigned before switch) invokes `applyTheme(mockChart, palette, 1)` preserving exact position index `idx === 1` (`VB-5`).

---

### 5. Canary & Reference Spec Updates (`canary-themes.spec.js`, `profile-settings-reference-match.spec.js`)

#### [MODIFY] `frontend/tests/visual/profile-settings-reference-match.spec.js` (`MB-6`, `z-6`)
- Scope **all** cost-basis active accent selectors AND hover locator (`test 4`, lines 162–233, including `:196` hover) to the cost-basis `<form>` (`.settings-page form .method-option.active`, `.settings-page form .method-option.active .check-icon`) so the new theme picker above the form never shadows cost-basis assertions.

#### [MODIFY] `frontend/tests/visual/canary-themes.spec.js`
- Remove **both** dead `document.documentElement.dataset.fsTheme = t;` lines (`canary-themes.spec.js:49` inside `preparePage` AND `:138` inside the Toast overlay test, `z-13`, `z-26` — `documentElement` is `null` at init-script time). **Keep** both `localStorage.setItem('fs-theme', t)` lines (`:45` and `:134`) intact — they are the MT-3A+ theme-wiring mechanism (`z-25`).
- Place the 3 engine/interaction tests below **outside** the `for (const theme of ACTIVE_THEMES)` loop (`z-11`) so they run once regardless of how many themes are enabled in MT-3A+:
  1. **Bootstrap origin & `<head>` ordering (`S22`, `S31`, `S25`, `z-17`)**: Assert `theme-bootstrap.js` is the **first `<script>` in `<head>`**, `new URL(script.src).origin === new URL(page.url()).origin`, and if `document.querySelectorAll('head link[rel="stylesheet"]').length > 0` (production build), assert it precedes the first `<link rel="stylesheet">`.
  2. **Two-Stage Non-Racy First-Paint FOWT Test (`A-3`, `VB-2`, `VB-7`, `VB-8`, `MB-3`, `MB-8`, `MB-13`, `x-3`, `z-7`, `z-12`, `M5`)**:
     - Reuses Playwright's authenticated `page` fixture, applies `setFixedClock(page)`, and does **not** run `preparePage`.
     - Installs an `addInitScript` that:
       - (a) seeds `localStorage.setItem('fs-theme', 'light')` inside `try/catch`;
       - (b) observes **`document` with `{ attributes: true, subtree: true, attributeFilter: ['data-fs-theme'] }`** (`VB-8` — `document.documentElement` is `null` when `addInitScript` runs!), assigning `window.__fowtFirstMutation = { value: rec.target.dataset.fsTheme, at: performance.now(), meta: document.querySelector('meta[name="theme-color"]')?.content ?? '', hasBootstrapMap: Boolean(window.__FS_THEME_MAP__) }` on the **first mutation only** (`if (window.__fowtFirstMutation) return;`, `VB-7`, `MB-13`, `z-7`, `z-12`);
       - (c) schedules `requestAnimationFrame` recording `window.__fowtFrameAt = performance.now()`.
     - Navigates to `/dashboard` (`waitUntil: 'domcontentloaded'`), waits via `page.waitForFunction(() => window.__fowtFirstMutation != null && window.__fowtFrameAt != null)`, and asserts:
       - **Stage 1 (bootstrap-owned ordering & provenance)**: `value === 'light'`, `at <= frameAt`, `meta === '#ffffff'`, and `hasBootstrapMap === true`.
       - **Stage 2 (post-style-load)**: `page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--fs-bg').trim() === '#f4f6f8')`.
  3. **Native Arrow-Key & `390px` Overflow Test (`M-4`, `n-2`, `vm-5`, `z-20`)**: Calls `setupRouteMocks(page, 'settings')` (`z-20` — prevents error toast overlaying picker), navigates to `/settings`, focuses the checked `dark` radio in `[data-testid="theme-picker"]`, presses `ArrowRight`/`ArrowDown`, and asserts explicit `dark → light` transition (`dataset.fsTheme === 'light'`, `[data-testid="theme-option-light"] input` checked); at `390px`, asserts `document.documentElement.scrollWidth <= document.documentElement.clientWidth`.

---

## Verification Plan (`M-5`, `M-8`, `n-5`, `n-6`, `n-7`)

### Automated Gates
1. `node frontend/scripts/tokens.js --write`, `node frontend/scripts/tokens.js --check`, and `node frontend/scripts/tokens.js --check --fonts` (`n-6`)
2. `node frontend/scripts/lint-tones.js`, `node frontend/scripts/lint-ratchet.js`, `node frontend/scripts/testid-guard.js`
3. `npx stylelint "src/**/*.css"` & **D22 value-specific selector check (`NB-2`, `x-2`)**: `[data-fs-theme="` across `frontend/src/**/*.css` appears *only* in `tokens.css` (and `themes-glass.css` once created in MT-4A — optional when absent)
4. **ESLint (`--max-warnings=0`, `z-18`, `MB-18`)** on all non-ignored touched `src/**/*.js` files + `public/theme-bootstrap.js` (note: `src/App.test.js` is in `.eslintignore` and is not edited)
5. **Chart reactivity & live-ref gate (`S39`, `VB-9`)**: confirm all 8 non-test files importing `react-chartjs-2` or `chart.js` invoke `useChartTheme` AND all 14 `<Bar>`/`<Line>`/`<Doughnut>`/`<Pie>` JSX tags carry a `ref={` prop; `AssetAllocationDonut.test.js` proves `mockChart.update('none')` fires on live theme switch.
6. **Touched Jest suites (`--runInBand`, including `M-5` suites)**:
   - `src/context/__tests__/ThemeContext.test.js` *(new)*
   - `src/styles/__tests__/chartTheme.test.js`
   - `src/App.test.js`
   - `src/pages/profile/__tests__/SettingsPage.test.js` *(wrapped in `ThemeProvider`)*
   - `src/pages/profile/__tests__/ProfileSettingsA11y.test.js`
   - `src/pages/dashboard/__tests__/DashboardSummary.test.js`
   - `src/pages/dashboard/__tests__/AssetAllocationDonut.test.js`
   - `src/pages/portfolio/__tests__/PortfolioDashboard.test.js`
   - `src/pages/analysis/__tests__/PayrollAnalyticsPage.test.js`
   - `src/pages/analytics/__tests__/PurchasingPowerChart.test.js`
   - `src/pages/certificates/__tests__/CertificateDetailPage.test.js`
   - `src/pages/currency/__tests__/CurrencyDetailPage.test.js`
   - `src/pages/expenditure/__tests__/ExpenditureAnalysisPage.test.js`
   - `src/pages/reports/__tests__/ComprehensiveReportPage.test.js`
   - `tests/calculations.spec.js`
7. **Compile check (§15)**: `npm start` compiles with zero errors and zero new warnings.
8. **Playwright & External Baseline Repo Verification (`VB-10`, `VB-11`, `MB-6`, `MB-12`, `MB-16`, `MB-17`, `y-9`, `z-5`, `z-27` — separate project invocations)**:
   - **Pre-change step (§0, `VB-11`)**: Already committed the 14 pre-change `canary/dark/*.png` baselines on the untouched `a9ed78f` tree and deleted the 14 stale untracked root `canary-dark-*.png` files before implementing MT-2B.
   - **Post-change `/settings` canary rebaseline (`MB-16`, `VB-11`)**: Run `npx playwright test --project=canary --grep "settings @" --update-snapshots` to update **only** the 2 `/settings` canary PNGs (`canary/dark/settings-{1440,390}.png`), saving the pre-change vs post-change pair for `phase_mt_2b_walkthrough.md` (`z-27`).
   - **Clean canary non-regression gate (`VB-11`, `§6.3`, `§7.2`)**: Run `npx playwright test --project=canary` (without `--update-snapshots`) verifying genuine **12/14 `dark` canary PNGs at 0 diff** against the pre-change baselines, `/settings` (2/14) green after rebaseline, plus bootstrap same-origin, first-paint FOWT (`hasBootstrapMap === true`), `/settings` Arrow-key (`dark → light`), and `390px` overflow assertions green.
   - `npx playwright test --project=reference profile-settings-reference-match.spec.js`: passing with cost-basis selectors & hover scoped to `form`.
   - `npx playwright test --project=a11y --grep "settings"`: real-browser `axe-core` clean on `/settings` (`MB-12`).
   - **Root `/settings` visual rebaseline & manifest regeneration (`MB-12`, `MB-17`, `z-27`)**: Run `npx playwright test --project=visual --grep "settings @" --update-snapshots` to update the 5 root `settings-{1440,1024,768,480,390}.png` baselines (attaching `db7e143:settings-{1440,390}.png` → new before/after diffs to `phase_mt_2b_walkthrough.md`), then run `node frontend/scripts/verify-baseline-manifest.js --generate` and `node frontend/scripts/verify-baseline-manifest.js` (confirming 334/334 root PNGs pass SHA-256 verification; `canary/dark/` is non-recursively excluded). Commit `settings-*.png`, `manifest.json`, and updated `canary/dark/settings-*.png` in `D:\Projects\FinStat-visual-baselines`.
9. **Zero backend diff (`n-5`)**: `git diff --name-only origin/main -- backend/` empty.
10. **Governance & Docs (`n-7`)**: Update `CHANGELOG.md` under `## [Unreleased]`, update `MULTI-THEME-ACTION-PLAN.md` §6.1 & §10 (**progress-log/status only — no contract amendment**), and author `docs/plans/01-multi-theme-expansion/plans/phase_mt_2b_walkthrough.md`.

### Manual Verification (§7.3)
- Switch themes via mouse AND keyboard Arrow keys on `/settings` and confirm instant live switch + zero FOWT on hard reload (`Ctrl+Shift+R`).
- Confirm `<meta name="theme-color">` follows active theme in DevTools Elements panel.
- Confirm native `<select>` and `<input type="date">` reflect `color-scheme` on `/salary/paychecks/new`.
- Confirm live Chart.js canvases repaint immediately on `/dashboard` without flicker.
