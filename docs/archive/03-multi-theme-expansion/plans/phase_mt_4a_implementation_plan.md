# Phase MT-4A Implementation Plan (`v1.0`): Blue Glass Metamorph Rollout (Taste Checkpoint #3)

> **Version**: `v1.0`  
> **Initiative**: Multi-Theme Expansion (`MULTI-THEME-ACTION-PLAN.md` `v1.8` LOCKED)  
> **Branch**: `phase-mt-4a-blue-glass` (cut from `main` after `25f9627`)  
> **Scope**: Frontend UI Only — Zero backend modifications  
> **Effort**: `M`

---

## Goal Description

Roll out the **Blue Glass Metamorph** theme (`[data-fs-theme="blue-glass"]`, Taste Checkpoint #1 Variant A Deep, `color-scheme: dark`) across FinStat. Activate true translucent sapphire/teal glassmorphism in `tokens.json` (`--fs-surface-glass: rgba(12, 24, 48, 0.78)`, `--fs-surface-glass-raised: rgba(19, 35, 66, 0.82)`, `--fs-glass-blur: blur(14px)`, `--fs-row-hover: rgba(22, 42, 78, 0.65)` meeting `>= 4.8:1` across all backdrop stops), author `frontend/src/styles/themes-glass.css` (imported right after `theme.css` in `index.js`, strictly scoped to `[data-fs-theme="blue-glass"]` and `[data-fs-theme="green-glass"]` with `-webkit-backdrop-filter` + `backdrop-filter` and all 4 required accessibility/progressive fallbacks), expand `canary-themes.spec.js` to `['dark', 'light', 'blue-glass']` (**60 tests total** = `1` setup + `42` visual + `12` `axe-core` + `5` engine/CDP reduced-transparency tests), verify **14/14 `dark` and 14/14 `light` canary PNGs remain strict 0-diff**, and present **Taste Checkpoint #3** screenshots for user sign-off.

---

## User Review Required

> [!IMPORTANT]
> **Pre-Implementation Approval Gate — Blue Glass Translucent Token Activations (`MT-4A` vs Taste #1 Opaque Mock)**:
> Taste Checkpoint #1 locked `blue-glass` as Variant A Deep (`#0c1830` / `#132342` over `#0d2545` / `#060d1f` / `#0a3a4a` radial backdrop). To satisfy §6.3 MT-4A's translucent glassmorphism and CDP `prefers-reduced-transparency: reduce` contracts, approving this plan authorizes the following 4 `themes.blue-glass` token updates (**zero changes to `dark`, `light`, or `green-glass`**):
>
> | Token | MT-1 / MT-2A Value | MT-4A Value | Verified Contrast / Rationale |
> | :--- | :---: | :---: | :--- |
> | `--fs-surface-glass` | `#0c1830` | **`rgba(12, 24, 48, 0.78)`** | Composited over `#0a3a4a` (brightest stop): min text/tone contrast = **`6.17:1` ≥ `4.8:1`** ✅ |
> | `--fs-surface-glass-raised` | `#132342` | **`rgba(19, 35, 66, 0.82)`** | Composited over `#0a3a4a`: min text/tone contrast = **`5.59:1` ≥ `4.8:1`** ✅ |
> | `--fs-glass-blur` | `none` | **`blur(14px)`** | Within `<= 16px` cap (`MT-R2`); paired with `-webkit-backdrop-filter` (`S41`) |
> | `--fs-row-hover` | `rgba(25, 48, 88, 0.55)` | **`rgba(22, 42, 78, 0.65)`** | Raises composited `--fs-negative` over `#0a3a4a` from `4.71:1` to **`5.02:1` ≥ `4.8:1`** ✅ |
>
> **Taste Checkpoint #3**: Visual sign-off on the 14 `canary/blue-glass/*.png` captures is required before merging `phase-mt-4a-blue-glass` into `main`.

---

## Proposed Changes

### 1. Blue Glass Tokens & Fallback Contrast Gate (`tokens.json`, `tokens.js`)

#### [MODIFY] `frontend/src/styles/tokens.json`
- Update only `themes.blue-glass.surfaces` with the 4 values in the approval table above (`--fs-glass-fallback-surface` remains opaque `#0c1830`, `min` text/tone contrast `6.56:1`).
- Run `node frontend/scripts/tokens.js --write` to regenerate `tokens.css`, `themeManifest.generated.js`, and `public/theme-bootstrap.js`.

#### [MODIFY] `frontend/scripts/tokens.js`
- When `isTranslucent === true`, additionally verify `--fs-glass-fallback-surface` (resolved via `resolveHex`) achieves `>= 4.5:1` for all 6 text/tone tokens (per §7.1 gate #1: *"opaque `--fs-glass-fallback-surface` ≥ 4.5:1 text / glass themes ≥ 4.8:1 text over both min and max opaque hex gradient stops"*).

---

### 2. Glassmorphism Stylesheet & Import (`themes-glass.css`, `index.js`)

#### [NEW] `frontend/src/styles/themes-glass.css`
Strictly scoped to `html[data-fs-theme="blue-glass"]` and `html[data-fs-theme="green-glass"]` (zero rules matching `dark` or `light`; exempt from tone ban in `lint-tones.js:44`, Stylelint-clean with zero hexes, zero named colors, zero `!important`):
1. **Metamorphic ambient canvas backdrop** on `body`, `.fs-page`, and `.dashboard-shell` (note: `Dashboard.css:18` sets `background: var(--fs-bg)` on `.dashboard-shell`, so including `.dashboard-shell` ensures the radial backdrop renders on `/dashboard` as well):
   ```css
   html[data-fs-theme="blue-glass"] body,
   html[data-fs-theme="blue-glass"] .fs-page,
   html[data-fs-theme="blue-glass"] .dashboard-shell,
   html[data-fs-theme="green-glass"] body,
   html[data-fs-theme="green-glass"] .fs-page,
   html[data-fs-theme="green-glass"] .dashboard-shell {
     background-color: var(--fs-bg);
     background-image: var(--fs-canvas-backdrop);
     background-attachment: fixed;
     background-repeat: no-repeat;
     background-size: cover;
   }
   ```
2. **Top-level translucent glass surfaces** (never nested table cells or small repeating tiles per `MT-R2`, keeping simultaneous visible `backdrop-filter` layers on `/dashboard` at `390×844` **<= 8**):
   - Targets: `.fs-card`, `.fs-kpi-card`, `.dash-hero-card`, `.dash-panel`, `.navbar`, `.sidebar`, `.modal-content`, `.confirm-modal-content`, `.toast-item`, `.settings-shell`.
   - Declarations:
     ```css
     background: var(--fs-surface-glass);
     -webkit-backdrop-filter: var(--fs-glass-blur);
     backdrop-filter: var(--fs-glass-blur);
     border-color: var(--fs-glass-border-highlight);
     box-shadow: var(--fs-shadow);
     ```
3. **Required Accessibility & Progressive Enhancement Fallbacks (`S41`, `B9`, `B17`, `S40`)**:
   - `@media (prefers-reduced-transparency: reduce)`: `-webkit-backdrop-filter: none; backdrop-filter: none; background: var(--fs-glass-fallback-surface);` on all glass surfaces + `background-image: none;` on canvas backdrop.
   - `@media (forced-colors: active)`: `-webkit-backdrop-filter: none; backdrop-filter: none; background: Canvas; background-image: none;`.
   - `@media (prefers-reduced-motion: reduce)`: `background-attachment: scroll;` on canvas backdrop.
   - `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))`: `background: var(--fs-glass-fallback-surface);` on all glass surfaces (`S41`).

#### [MODIFY] `frontend/src/index.js`
- Add `import './styles/themes-glass.css';` immediately after `import './styles/theme.css';` (line 6).

---

### 3. Canary Visual, `axe-core` & CDP Reduced-Transparency Verification (`canary-themes.spec.js`)

#### [MODIFY] `frontend/tests/visual/canary-themes.spec.js`
1. **Activate `blue-glass` in canary matrix**:
   - Update `ACTIVE_THEMES` from `['dark', 'light']` to `['dark', 'light', 'blue-glass']`.
   - Automatically expands:
     - Visual tests: **42 PNGs** (`14` `dark` + `14` `light` + `14` `blue-glass`) with `pageerror`, non-empty `#root`, and unconditional `0px` overflow guards.
     - `axe-core` tests: **12 tests** (`6` `light` + `6` `blue-glass` across 5 auth routes + unauthenticated `/landing`).
2. **CDP `prefers-reduced-transparency: reduce` + Mobile Glass Layer-Cap Test (`B17`, `MT-R2`)**:
   - Add a 5th test inside `Theme Engine & Anti-FOWT Verification` for `blue-glass` on `/dashboard`:
     1. At `390×844` with `blue-glass` active (default transparency), verify `.dash-panel` has `backdropFilter` containing `'blur(14px)'` AND count viewport-intersecting elements with `backdropFilter !== 'none'` is **`<= 8`** (`MT-R2`).
     2. Open a CDP session via `await page.context().newCDPSession(page)`, invoke `Emulation.setEmulatedMedia({ features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })`, and assert:
        - Positive control: `window.matchMedia('(prefers-reduced-transparency: reduce)').matches === true`.
        - `.dash-panel` computed `backdropFilter === 'none'` and `backgroundColor` equals opaque `#0c1830` (`rgb(12, 24, 48)` — constructed without raw color literals for ESLint).
        - `body` computed `backgroundImage === 'none'`.
3. **Pinned expected test count**: **`1` setup + `42` visual (`14` `dark` + `14` `light` + `14` `blue-glass`) + `12` `axe-core` (`6` `light` + `6` `blue-glass`) + `5` engine/CDP tests = `60` total (`59` canary tests + `1` setup)**.

---

### 4. External Visual Baseline Repo (`D:\Projects\FinStat-visual-baselines`)
- Generate the 14 new `canary/blue-glass/<slug>-<width>.png` baselines via `npx playwright test --project=canary --grep "blue-glass \|" --update-snapshots` (matches ONLY the 14 `blue-glass` visual tests, never touching `dark`, `light`, or `a11y`).
- Visually inspect all 14 `blue-glass` PNGs, embed representative captures in the walkthrough artifact for **Taste Checkpoint #3**, commit `canary/blue-glass/*.png` in `D:\Projects\FinStat-visual-baselines`, and verify `node frontend/scripts/verify-baseline-manifest.js` still passes **334/334**.

---

## Verification Plan

### Automated Gates (`MULTI-THEME-ACTION-PLAN.md` §7.1, §7.2 & `AGENTS.md` §5.2)
1. **Tokens & Fonts**: `node frontend/scripts/tokens.js --write`, `node frontend/scripts/tokens.js --check` (`>= 4.8:1` on `blue-glass` translucent glass + `>= 4.5:1` on `--fs-glass-fallback-surface`), and `node frontend/scripts/tokens.js --check --fonts`
2. **Tone, Ratchet & Test-ID Guards**: `node frontend/scripts/lint-tones.js`, `node frontend/scripts/lint-ratchet.js`, `node frontend/scripts/testid-guard.js`
3. **Stylelint & D22 Selector Check**: `npx stylelint "src/**/*.css"` and verify `[data-fs-theme="` across `frontend/src/**/*.css` appears *only* in `tokens.css` and `themes-glass.css`
4. **ESLint (`--max-warnings=0`)**: `npx eslint --max-warnings=0 src/index.js tests/visual/canary-themes.spec.js`
5. **Chart Reactivity Coverage Grep (§7.1 #5)**: confirm all 8 non-test files importing `react-chartjs-2` or `chart.js` invoke `useChartTheme`
6. **Touched Jest Suites (`--runInBand`)**:
   - `src/context/__tests__/ThemeContext.test.js`
   - `src/styles/__tests__/chartTheme.test.js`
   - `src/pages/profile/__tests__/SettingsPage.test.js`
   - `tests/calculations.spec.js` (`11/11`)
7. **Playwright Canary Suite**:
   - Create `blue-glass` baselines only: `npx playwright test --project=canary --grep "blue-glass \|" --update-snapshots` (`14` PNGs)
   - Clean full canary run (no `--update-snapshots`): `npx playwright test --project=canary` verifying **60/60 passed** (`1` setup + `14` `dark` 0-diff + `14` `light` 0-diff + `14` `blue-glass` + `12` `axe-core` + `5` engine/CDP tests)
8. **Baseline Manifest & Backend Isolation**: `node frontend/scripts/verify-baseline-manifest.js` (`334/334`) and `git diff --name-only origin/main -- backend/` empty
9. **Governance & Docs**: Update `CHANGELOG.md` under `## [Unreleased]`, record MT-4A glass token activations in `REVISION-HISTORY.md`, update `MULTI-THEME-ACTION-PLAN.md` §6.1 & §10 (status `taste-review` until signed off), and author `docs/plans/01-multi-theme-expansion/plans/phase_mt_4a_walkthrough.md` + walkthrough artifact with embedded `blue-glass` captures.

### Manual Verification & Taste Checkpoint #3 Sign-Off Checklist (§7.3)
- [ ] **Static Canary Captures**: Inspect all 14 `canary/blue-glass/*.png` captures (Dashboard, Expenditures desktop/`390px`, Paycheck Form, Credit Cards + `ConfirmModal`, Expenditures + `Toast`, Settings, Landing).
- [ ] **Glass Readability & Depth**: Confirm sapphire/teal radial backdrop glows cleanly through top-level translucent cards (`blur(14px)`), specular 1px borders read crisply, and nested tables remain legible without blur jitter.
- [ ] **Reduced-Transparency Fallback**: Confirm CDP test proves opaque `#0c1830` fallback and `backdrop-filter: none` under `prefers-reduced-transparency: reduce`.
- [ ] **Taste Checkpoint #3 Signed Off** before merging `phase-mt-4a-blue-glass` into `main`.
