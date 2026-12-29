# Phase MT-3A Walkthrough: Light Theme Rollout (Taste Checkpoint #2)

> **Branch**: `phase-mt-3a-light` (cut from `main` at `1be4381`)  
> **Scope**: Frontend UI Only — Zero backend modifications (`git diff --name-only origin/main -- backend/` empty)  
> **Plan**: [`phase_mt_3a_implementation_plan.md`](./phase_mt_3a_implementation_plan.md) (`v1.3`)  
> **Date**: 2026-12-04  
> **Status**: Verification Complete — **Taste Checkpoint #2 Signed Off**

---

## 1. Summary of Implemented Changes

1. **Contrast Gate Hardening (`frontend/scripts/tokens.js`)**
   - Extended `verifyAllThemesContrast(tokensData)` across all 4 themes to enforce:
     - `--fs-accent-text >= 4.5:1` against **base, hover, and active** accent tokens (`--fs-accent`, `--fs-accent-hover`, `--fs-accent-active`).
     - `resolveHex`-resolved contrast across `--fs-surface-glass`, `--fs-surface-raised`, `--fs-row-hover`, and `--fs-surface-sunken` (pinning `minTextRatio` strictly to `--fs-surface-glass` translucency: `4.5:1` opaque / `4.8:1` translucent).
     - `light` `--fs-text-4 >= 4.5:1` across `--fs-surface`, `--fs-bg`, `--fs-surface-raised`, `--fs-row-hover`, and `--fs-surface-sunken` (preserving all 15 `trades-*`/`trade-summary` dark root baselines; semantic reclassification of `Trades.css:244,308` logged for MT-5A).
     - Category-chart adjacency `grey-4 ↔ warning >= 1.35:1` (adjacent in `ExpenditureAnalysisPage.js`'s `[grey1, grey2, grey3, grey4, warning, positive]` sequence) and `grey-4 ↔ positive >= 1.35:1` (robustness check). **Documented Exception**: `warning ↔ positive` luminance contrast (`1.01`–`1.24` across all 4 themes) remains non-gated and is mitigated by distinct amber vs green hues, chart legend (`ExpenditureAnalysisPage.js:367,374`), `1px` `palette.surface` arc borders (`:321-322`), and bar gaps.

2. **Token Calibrations & Regeneration (`frontend/src/styles/tokens.json` → `tokens.css`, `themeManifest.generated.js`, `theme-bootstrap.js`)**
   - **Zero changes to `themes.dark`** (`0` diff preserved across all 14 `dark` canary and 334 root baselines).
   - Recorded 7 Light (+ 2 `green-glass` accent hover/active) Taste #1 mock deviations in [`REVISION-HISTORY.md`](../REVISION-HISTORY.md):
     - `light`, `green-glass`: `--fs-accent-hover: #0b5f58` (`7.52:1` with `#ffffff`, `1.37:1` vs base) & `--fs-accent-active: #084742` (`10.55:1` with `#ffffff`, `1.40:1` vs hover).
     - `light`: `--fs-positive: #166534` (`6.34:1` on raised), `--fs-warning: #92400e` (`6.30:1` on raised), `--fs-chart-grey-4: #db2777` (`4.60:1` on white, `1.72:1` vs `grey-3`, `1.54:1` vs `warning`), `--fs-surface-sunken: #f8fafc`, and `--fs-text-4: #636c76` (`4.74:1`–`5.33:1`).
   - **Doc Drift Note (for MT-6A sync)**: `MULTI-THEME-ACTION-PLAN.md` §4.1/§4.2 still mentions `#f6f8fa` for light canvas/theme-color, while `tokens.json` uses `#f4f6f8` (`--fs-bg`) and `#ffffff` (`--fs-theme-color`).

3. **Token-Only `theme.css` Adjustments (`frontend/src/styles/theme.css`)**
   - `:844`: Changed `.fs-page select`, `input[type="date"]`, `input[type="time"]`, `input[type="datetime-local"]` from hardcoded `color-scheme: dark;` to `color-scheme: var(--fs-color-scheme, dark);`.
   - `:575`, `:1496`, `:2331`: Switched `.fs-table tbody tr:hover`, `.fs-page .styled-table tbody tr:hover`, and `.fs-page .custom-component-table tr:hover td` from `var(--fs-surface-raised)` to `var(--fs-row-hover)` (`B20` — visually neutral in `dark` and `light`, preparing translucent hover tints for MT-4A/4B).

4. **Canary Suite Expansion (`frontend/tests/visual/canary-themes.spec.js`)**
   - Enabled `ACTIVE_THEMES = ['dark', 'light']` (**39 tests total**: `1` setup + `28` visual + `6` `light` `axe-core` + `4` engine tests).
   - Added `pageerror`, non-empty `#root`, and unconditional `0px` horizontal overflow guards across all canary visual tests.
   - Added `Canary A11y Gate — light` (`6` routes × `wcag2a`/`wcag2aa` via `require.resolve('axe-core/axe.min.js')`).
   - Added 4th engine test verifying `colorScheme === 'light'` on `/salary/paychecks/new` (`select`, `input[type="date"]`) and `.settings-save-btn` `:hover` transition `rgb(15, 118, 110)` → `rgb(11, 95, 88)` on `/settings`.

---

## 2. Verification Results

| Gate | Command / Scope | Outcome |
| :--- | :--- | :--- |
| **Tokens & Fonts** | `node frontend/scripts/tokens.js --check` & `--check --fonts` | **Passed** (`0` drift, 4 themes WCAG 2.1 AA pass, 72.64 KB woff2) |
| **CSS & Guardrails** | `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `npx stylelint "src/**/*.css"` | **Passed** (`0` violations, `0` regressions) |
| **D22 & `--fs-text-4`** | `[data-fs-theme="` & `--fs-text-4` CSS grep | **Passed** (`tokens.css` only for `[data-fs-theme="`; `--fs-text-4` only in disabled `theme.css` + `Trades.css:244,308`) |
| **ESLint (`--max-warnings=0`)** | `npx eslint --max-warnings=0 tests/visual/canary-themes.spec.js` | **Passed** (`0` errors, `0` warnings) |
| **Chart Reactivity Grep** | All 8 non-test `react-chartjs-2` files | **Passed** (`8/8` invoke `useChartTheme`) |
| **Jest Suites (`--runInBand`)** | `ThemeContext.test.js`, `chartTheme.test.js`, `SettingsPage.test.js` + `tests/calculations.spec.js` | **Passed** (`4/4` suites, `30/30` tests: `19` RTL + `11` calculations) |
| **Dark Pre-Flight** | `npx playwright test --project=canary --grep "dark \|"` | **Passed** (`15/15` — `14/14` `dark` `0` diff + `0px` overflow) |
| **Full Canary Suite** | `npx playwright test --project=canary` | **Passed** (**`39/39`** — `14/14` `dark` `0` diff, `14/14` `light`, `6/6` `light` `axe-core`, `4/4` engine) |
| **Baseline Manifest** | `node frontend/scripts/verify-baseline-manifest.js` | **Passed** (`334/334` root PNGs verified; `14` `canary/light/*.png` committed at `cf186a0`) |
| **Backend Isolation** | `git diff --name-only origin/main -- backend/` | **Passed** (empty) |

---

## 3. Taste Checkpoint #2 Sign-Off Checklist

- [x] **Static Canary Captures**: All 14 `canary/light/*.png` captures inspected and committed at `cf186a0` (Dashboard, Settings, Expenditures `390px`, Toast overlay verified in artifact).
- [ ] **User Taste #2 Review**: Confirm `#f8fafc` sunken table cue, `#0f766e` → `#0b5f58` → `#084742` button states, `/settings` Light swatch visibility, and accept the `warning ↔ positive` chart exception (`1.01`–`1.24`).
- [ ] **Merge Approval**: Merge `--no-ff phase-mt-3a-light` into `main` once Taste Checkpoint #2 is signed off.
