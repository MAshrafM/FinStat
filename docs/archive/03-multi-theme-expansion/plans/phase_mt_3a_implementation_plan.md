# Phase MT-3A Implementation Plan (`v1.3`): Light Theme Rollout (Taste Checkpoint #2)

> **Version**: `v1.3` (Implementation-Ready — Closes `B-1` and `m-1`–`m-10` from Round 3 Review, plus Rounds 1–2: `L-1`/`L-2`/`L-5` (`M-4`), `M-2`, `M-3`; partially closes `L-3` [light AA gated, `Trades.css` semantic reclassification deferred to MT-5A] & `L-4` [`grey-4 ↔ warning/positive` gated, `warning ↔ positive` documented exception]; `L-6` documented)  
> **Initiative**: Multi-Theme Expansion (`MULTI-THEME-ACTION-PLAN.md` `v1.8` LOCKED)  
> **Branch**: `phase-mt-3a-light` (cut from `main` after `1be4381`)  
> **Scope**: Frontend UI Only — Zero backend modifications  
> **Effort**: `M`

---

## Goal Description

Harden, verify, and formally sign off the **Light** theme (`[data-fs-theme="light"]`) across FinStat (note `L-6`: all 4 themes are already selectable in the `/settings` picker shipped in MT-2B; MT-3A performs formal WCAG AA contrast hardening, token-only `theme.css` fixes, real-browser `axe-core` & overflow verification, `canary/light/` baseline creation, and retroactive **Taste Checkpoint #2** sign-off). Extend `frontend/scripts/tokens.js` to enforce hover/active accent contrast (`L-1`), `resolveHex`-resolved raised/row-hover/sunken surface contrast (`L-2`, `M-3`, `M-4`), `light` `--fs-text-4` AA contrast (`m-1`), and `chart-grey-4 ↔ warning/positive` adjacency (`L-4`, `M-1`, `m-10`); calibrate Light (+ `green-glass` accent hover/active) tokens in `tokens.json` with **zero changes to `dark`** and **zero invalidation of the 334 root dark baselines** (`M-2`); fix `theme.css:844` (`color-scheme: var(--fs-color-scheme, dark)`) and table row hover tokens (`B20`); and expand `canary-themes.spec.js` to `['dark', 'light']` (**39 tests total** = `1` setup + `28` visual + `6` `light` `axe-core` + `4` engine tests, `L-8`) while proving **14/14 `dark` canary PNGs remain strict 0-diff**.

---

## User Review Required

> [!IMPORTANT]
> **Pre-Implementation Approval Gate — Taste #1 Mock Deviations (`m-10`)**:
> Approving this plan explicitly authorizes the following WCAG 2.1 AA / legibility calibrations from `docs/plans/01-multi-theme-expansion/reference/mock-tokens.css` (all recorded in `REVISION-HISTORY.md` and `phase_mt_3a_walkthrough.md`; **zero `dark` tokens change**):
>
> | Theme | Token | Taste #1 Mock | MT-3A `v1.3` | Verified Contrast / Rationale |
> | :--- | :--- | :---: | :---: | :--- |
> | `light`, `green-glass` | `--fs-accent-hover` | `#0d9488` | **`#0b5f58`** | `7.52:1` with `#ffffff` (was `3.74:1` ❌); `1.37:1` vs `#0f766e` base for perceptible hover (`L-1`) |
> | `light`, `green-glass` | `--fs-accent-active` | `#115e59` | **`#084742`** | `10.55:1` with `#ffffff`; `1.40:1` vs `#0b5f58` hover (`m-9` check in Taste #2) |
> | `light` | `--fs-positive` | `#15803d` | **`#166534`** | `6.34:1` on `#eef2f6` raised/hover, `6.81:1` on `#f8fafc` sunken, `7.13:1` on white (was `4.46:1` ❌ on raised, `L-2`) |
> | `light` | `--fs-warning` | `#a16207` | **`#92400e`** | `6.30:1` on `#eef2f6` raised/hover, `6.78:1` on `#f8fafc` sunken, `7.09:1` on white (was `4.38:1` ❌ on raised, `L-2`) |
> | `light` | `--fs-chart-grey-4` | `#b45309` | **`#db2777`** | Rose hue: `4.60:1` on white, `1.72:1` vs `grey-3`, `1.54:1` vs `warning`, `1.55:1` vs `positive` (was `1.02:1` ❌ amber collision; note proximity to `#b91c1c` negative for MT-4A, `L-4`, `m-8`) |
> | `light` | `--fs-surface-sunken` | `#ffffff` | **`#f8fafc`** | Restores subtle slate-50 separation for `.row-deduction td`, `.fs-table th`, even zebra rows, and disabled inputs (`#f1f5f9` fallback if too subtle at Taste #2, `L-5`, `M-4`, `m-4`) |
> | `light` | `--fs-text-4` | `#8c959f` | **`#636c76`** | `5.33:1` on white, `5.10:1` on `#f8fafc`, `4.92:1` on `#f4f6f8`, `4.74:1` on `#eef2f6` — keeps `Trades.css` hints AA-compliant in `light` without invalidating 15 dark root baselines (`M-2`, `m-1`) |

---

## Proposed Changes

### 1. Contrast Gate Hardening & Token Calibration (`tokens.js`, `tokens.json`)

#### [MODIFY] `frontend/scripts/tokens.js` (`L-1`, `L-2`, `L-4`, `M-1`, `M-3`, `M-4`, `m-1`, `m-10`)
Extend `verifyAllThemesContrast(tokensData)` with mechanical WCAG 2.1 AA checks across all 4 themes:
1. **Accent base, hover & active contrast (`L-1`)**: Assert `--fs-accent-text` `>= 4.5:1` against **all three** of `--fs-accent`, `--fs-accent-hover`, and `--fs-accent-active`.
2. **Raised, row-hover & sunken surface contrast (`L-2`, `M-3`, `M-4`, `m-1`)**:
   - Resolve each surface token via **`resolveHex(surfaceKey, t)` BEFORE `resolveOpaqueOnStops(...)`** (`M-3` — fixes `var(--fs-surface-raised)` in `dark` which would otherwise yield `[]` and `Math.min(...[]) === Infinity`), and push an error if `resolvedSurfaces.length === 0`.
   - Pin `minTextRatio` strictly from `--fs-surface-glass` translucency (`isTranslucent ? 4.8 : 4.5`, NOT from `--fs-row-hover` alpha — `M-3`, so opaque `blue-glass` uses `4.5:1` where `--fs-negative` on composited row-hover is `4.71:1` ✅).
   - Assert all 6 text/tone tokens (`--fs-text`, `--fs-text-2`, `--fs-text-3`, `--fs-positive`, `--fs-negative`, `--fs-warning`) meet `>= minTextRatio` on `--fs-surface-glass`, `--fs-surface-raised`, `--fs-row-hover`, AND `--fs-surface-sunken`.
   - For `themeName === 'light'`, additionally assert **`--fs-text-4 >= 4.5:1`** against `--fs-surface`, `--fs-bg`, `--fs-surface-raised`, `--fs-row-hover`, and `--fs-surface-sunken` (`m-1` — mechanically enforces `M-2` without tripping disabled-only `--fs-text-4` in `dark` or `blue-glass`).
3. **Category-chart `grey-4 ↔ warning` & `grey-4 ↔ positive` adjacency (`L-4`, `M-1`, `m-10`)**:
   - Assert `calculateContrast(greys[3], resolveHex('--fs-warning', t)) >= 1.35` (actual adjacent pair in `ExpenditureAnalysisPage.js`'s `[grey1, grey2, grey3, grey4, warning, positive]`) AND `calculateContrast(greys[3], resolveHex('--fs-positive', t)) >= 1.35` (extra robustness check; verified: `dark` `1.66`/`2.05`, `light` `1.54`/`1.55`, `blue-glass` `1.3541`/`1.41`, `green-glass` `2.20`/`2.12`).
   - Add an explicit code comment (`m-10`) clarifying that `grey-4 ↔ warning` is the adjacent pair, `grey-4 ↔ positive` is extra robustness, and the adjacent pair `warning ↔ positive` (`1.01`–`1.24` across all 4 themes) is a documented non-gated exception mitigated by distinct amber vs green hues, chart legend (`ExpenditureAnalysisPage.js:367,374`), `1px` `palette.surface` arc borders (`:321-322`), and bar gaps.

#### [MODIFY] `frontend/src/styles/tokens.json` & regenerated files (`L-1`, `L-2`, `L-4`, `L-7`, `M-2`, `M-4`)
- **Zero changes to `themes.dark`** (strict `0` diff guaranteed; `334/334` root dark baselines remain 100% valid).
- Apply the 7 calibrated values in `themes.light` and 2 in `themes.green-glass` from the approval table above.
- **Token-edit protocol (`L-7`)**: Run `node frontend/scripts/tokens.js --write` to regenerate `tokens.css`, `themeManifest.generated.js`, and `public/theme-bootstrap.js` (zero manual edits to generated files; zero added rows to archived `UI-UX-PLAN.md` §4.9), run `node frontend/scripts/tokens.js --check`, verify `14/14` `dark` canary `0` diff, and record all Taste #1 deviations in `docs/plans/01-multi-theme-expansion/REVISION-HISTORY.md` and `phase_mt_3a_walkthrough.md`.

---

### 2. Token-Only CSS Adjustments (`theme.css`, `B20`, `M-2`)

#### [MODIFY] `frontend/src/styles/theme.css` (`B20`, `L-10`)
1. **Native form control `color-scheme` (`theme.css:840-849`)**:
   - Change `color-scheme: dark;` → `color-scheme: var(--fs-color-scheme, dark);` on `.fs-page select`, `input[type="date"]`, `input[type="time"]`, `input[type="datetime-local"]`.
2. **Tokenized table row hover (`theme.css:575`, `:1496`, `:2331`)**:
   - Replace `background: var(--fs-surface-raised);` with `background: var(--fs-row-hover);` on `.fs-table tbody tr:hover`, `.fs-page .styled-table tbody tr:hover`, and `.fs-page .custom-component-table tr:hover td`.
   - Visually identical in both `dark` (`#22252a`) and `light` (`#eef2f6`), delivering `B20` token hygiene and preparing translucent hover tints for MT-4A/4B (`L-10`).

> [!NOTE]
> **`Trades.css` `--fs-text-4` Disposition (`M-2`, `m-1`, `m-5`)**: `Trades.css:244` (`.form-field-hint`) and `:308` (`.kpi-card-sub`) are intentionally **not** edited in MT-3A so none of the 15 `trades-*` / `trade-summary` dark root baselines are invalidated. Darkening `light` `--fs-text-4` to `#636c76` (mechanically gated by `tokens.js`) resolves `light` WCAG AA contrast immediately, while the semantic reclassification of `Trades.css:244,308` from `--fs-text-4` ("Disabled only") to `--fs-text-3` (for both `light` and `dark`) is logged for MT-5A / Audit v2. The remaining 4 `--fs-text-4` usages in `theme.css:658,1733,1788,2062` are verified `:disabled`-only (`m-5`).

---

### 3. Canary Visual, `axe-core`, Overflow & Native Control Verification (`canary-themes.spec.js`)

#### [MODIFY] `frontend/tests/visual/canary-themes.spec.js` (`B-1`, `L-8`, `L-9`, `m-2`, `m-6`, `m-7`)
1. **Activate `light` theme**: Update `ACTIVE_THEMES` from `['dark']` to `['dark', 'light']` → **28 visual screenshots** (`14` `dark` + `14` `light`).
2. **Baseline-recording safety guards (`L-8`)**:
   - In every visual capture test, collect `pageerror` events (`const pageErrors = []; page.on('pageerror', (err) => pageErrors.push(err.message));`) and assert `expect(pageErrors).toEqual([])` plus a non-empty rendered `#root` (`expect((await page.locator('#root').innerText()).trim().length).toBeGreaterThan(0)`) **before** `toHaveScreenshot(...)` so `--update-snapshots` can never record a blank or crashed page.
3. **Unconditional `0px` horizontal overflow check (`L-9`)**:
   - Assert `expect(overflow).toBe(0)` (`document.documentElement.scrollWidth - document.documentElement.clientWidth`) unconditionally across all `AUTH_CANARY_ROUTES × WIDTHS` and `/landing × WIDTHS`.
4. **Real-browser `axe-core` gate (`Canary A11y Gate — ${theme}`, `L-8`, `m-2`, `m-6`, `m-7`)**:
   - Reuse `const AXE_SOURCE_PATH = require.resolve('axe-core/axe.min.js');` (matching `a11y.spec.js:29` — pre-existing transitive dependency, zero new npm packages, `m-6`, `m-7`).
   - For each theme in `ACTIVE_THEMES.filter((t) => t !== 'dark')` (`['light']` in MT-3A):
     - **5 authenticated canary routes** (`/dashboard`, `/expenditures`, `/salary/paychecks/new`, `/credit-cards`, `/settings`): call `preparePage(page, theme, 1440)` (sets viewport, `setFixedClock`, seeds `localStorage`), `setupRouteMocks(page, route.slug)`, `page.goto(...)`, and `waitForStableRender(page, true)` before `axe.run(...)` (`m-2`), asserting `0` critical/serious `wcag2a`/`wcag2aa` violations.
     - **1 unauthenticated `/landing` route**: in a dedicated `test.describe` with `test.use({ storageState: { cookies: [], origins: [] } })`, calling `preparePage(page, theme, 1440)` and `waitForStableRender(page, true)` before `axe.run(...)` (`m-2`).
   - Title format: `a11y [${theme}] | ${route.slug}` (distinct from visual titles `${theme} | ...`, so `--grep "light \\|"` selects **only** the 14 `light` visual tests cleanly).
5. **Native `color-scheme` & `.settings-save-btn` `:hover` test in `light` (`B-1`, `m-6`)**:
   - Inside `Theme Engine & Anti-FOWT Verification` (outside the `ACTIVE_THEMES` loop):
     1. Seed `localStorage.setItem('fs-theme', 'light')` via `preparePage(page, 'light', 1440)`, call `setupRouteMocks(page, 'salary-paychecks-new')`, navigate to `/salary/paychecks/new`, call `waitForStableRender(page, true)`, and assert `getComputedStyle(select).colorScheme === 'light'` and `getComputedStyle(dateInput).colorScheme === 'light'`.
     2. Call `setupRouteMocks(page, 'settings')`, navigate to `/settings`, call `waitForStableRender(page, true)` (disables `.fs-btn` transitions), locate `.settings-save-btn` (`fs-btn fs-btn-primary`, `SettingsPage.js:244`), assert `await expect(saveBtn).toHaveCSS('background-color', 'rgb(15, 118, 110)')`, call `await saveBtn.hover()`, and assert `await expect(saveBtn).toHaveCSS('background-color', 'rgb(11, 95, 88)')` (`B-1`, `m-6`).
6. **Pinned expected test count (`L-8`)**: **`1` setup + `28` visual (`14` `dark` + `14` `light`) + `6` `light` `axe-core` + `4` engine tests = `39` total (`38` canary tests + `1` setup)**.

---

### 4. External Visual Baseline Repo (`D:\Projects\FinStat-visual-baselines`)
- **Pre-flight (`L-9`)**: Before generating `light` baselines, run `npx playwright test --project=canary --grep "dark \|"` with the new overflow & `pageerror` assertions to confirm `14/14` `dark` canary tests pass at `0` diff and `0px` overflow.
- **Create `light` baselines**: Run `npx playwright test --project=canary --grep "light \|" --update-snapshots` (matches only the 14 `light` visual tests, never touching `dark` or `a11y`).
- Visually inspect all 14 `canary/light/*.png` captures, embed representative captures in the walkthrough artifact for **Taste Checkpoint #2**, commit `canary/light/*.png` in `D:\Projects\FinStat-visual-baselines`, and verify `node frontend/scripts/verify-baseline-manifest.js` still passes **334/334**.

---

## Verification Plan

### Automated Gates (`MULTI-THEME-ACTION-PLAN.md` §7.1, §7.2 & `AGENTS.md` §5.2)
1. **Tokens & Fonts**: `node frontend/scripts/tokens.js --write`, `node frontend/scripts/tokens.js --check` (including new `L-1`/`L-2`/`L-4`/`M-3`/`M-4`/`m-1` checks), and `node frontend/scripts/tokens.js --check --fonts`
2. **Tone, Ratchet, Test-ID & `--fs-text-4` Guards**: `node frontend/scripts/lint-tones.js`, `node frontend/scripts/lint-ratchet.js`, `node frontend/scripts/testid-guard.js`, plus grep confirming `--fs-text-4` appears only in `tokens.css`, `theme.css:658,1733,1788,2062` (disabled), and `Trades.css:244,308` (`m-5`)
3. **Stylelint & D22 Selector Check**: `npx stylelint "src/**/*.css"` and verify `[data-fs-theme="` across `frontend/src/**/*.css` appears *only* in `tokens.css`
4. **ESLint (`--max-warnings=0`)**: `npx eslint --max-warnings=0 tests/visual/canary-themes.spec.js` (plus any other touched `.js` files)
5. **Chart Reactivity Coverage Grep (§7.1 #5)**: confirm all 8 non-test files importing `react-chartjs-2` or `chart.js` invoke `useChartTheme`
6. **Touched Jest Suites (`--runInBand`)**:
   - `src/context/__tests__/ThemeContext.test.js`
   - `src/styles/__tests__/chartTheme.test.js`
   - `src/pages/profile/__tests__/SettingsPage.test.js`
   - `tests/calculations.spec.js` (`11/11`)
7. **Compile Check (`L-9`, `AGENTS.md` §5.2)**: `npm start` compiles with zero errors and zero new warnings
8. **Playwright Canary Suite**:
   - Pre-flight: `npx playwright test --project=canary --grep "dark \|"` (`14/14` `dark` `0` diff + `0px` overflow)
   - Create `light` baselines: `npx playwright test --project=canary --grep "light \|" --update-snapshots` (`14` PNGs)
   - Clean full canary run (no `--update-snapshots`): `npx playwright test --project=canary` verifying **39/39 passed** (`1` setup + `14` `dark` 0-diff + `14` `light` + `6` `light` `axe-core` + `4` engine tests)
9. **Baseline Manifest & Backend Isolation**: `node frontend/scripts/verify-baseline-manifest.js` (`334/334`) and `git diff --name-only origin/main -- backend/` empty
10. **Governance & Docs (`L-7`, `L-10`)**: Update `CHANGELOG.md` under `## [Unreleased]`, record Taste #1 token deviations in `docs/plans/01-multi-theme-expansion/REVISION-HISTORY.md`, update `MULTI-THEME-ACTION-PLAN.md` §6.1 & §10 (progress-log/status only; note §4.1/§4.2 `#f6f8fa` vs `#f4f6f8`/`#ffffff` doc drift for MT-6A sync), and author `docs/plans/01-multi-theme-expansion/plans/phase_mt_3a_walkthrough.md` + walkthrough artifact with embedded `light` captures.

### Manual Verification & Taste Checkpoint #2 Sign-Off Checklist (§7.3, `L-5`, `L-11`, `m-3`, `m-4`, `m-5`, `m-9`)
- [ ] **Static Canary Captures**: Inspect all 14 `canary/light/*.png` captures (Dashboard, Expenditures desktop/`390px`, Paycheck Form, Credit Cards + `ConfirmModal`, Expenditures + `Toast`, Settings, Landing).
- [ ] **Sunken Tint (`m-4`)**: Confirm `#f8fafc` provides clear separation for `.fs-table th`, even zebra rows, and `.row-deduction td` against `#ffffff` (switch to `#f1f5f9` if too subtle).
- [ ] **Button States (`m-9`)**: Confirm `#0f766e` (base) → `#0b5f58` (hover) → `#084742` (active) feels cohesive and not overly dark on `/settings` via `npm start`.
- [ ] **Settings Swatch (`L-11`)**: Confirm the Light swatch (`#f4f6f8` fill, `#ffffff` border) is clearly distinguishable on the `#ffffff` card.
- [ ] **Non-Canary & Tablet Spot-Checks**: Inspect `/expenditures/analysis` (6-series chart palette), `/trades` & `/trade-summary` (`#636c76` `--fs-text-4` vs `#525b66` `--fs-text-3` hierarchy, `m-5`), and `768px` tablet width.
- [ ] **Documented Exception Acceptance (`m-3`)**: Consciously sign off on the `warning ↔ positive` luminance exception (`1.01`–`1.24`, mitigated by amber vs green hue separation, legend, `1px` `palette.surface` arc borders, and bar gaps).
- [ ] **Taste Checkpoint #2 Signed Off** before merging `phase-mt-3a-light` into `main`.
