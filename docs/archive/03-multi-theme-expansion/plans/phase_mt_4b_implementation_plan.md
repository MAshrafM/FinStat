# Phase MT-4B Implementation Plan (`v1.0`): Green Glass Metamorph Rollout (Taste Checkpoint #4)

> **Version**: `v1.0`  
> **Initiative**: Multi-Theme Expansion (`MULTI-THEME-ACTION-PLAN.md` `v1.8` LOCKED)  
> **Branch**: `phase-mt-4b-green-glass` (cut from `main` after `ab2b9f6`)  
> **Scope**: Frontend UI Only — Zero backend modifications  
> **Effort**: `S` (reuses `themes-glass.css` architecture built in MT-4A)

---

## Goal Description

Roll out the **Green Glass Metamorph** theme (`[data-fs-theme="green-glass"]`, Taste Checkpoint #1 Variant B Frosted, `color-scheme: light`) across FinStat, completing all 4 themes in the Multi-Theme Expansion matrix. Activate translucent frosted mint-emerald glassmorphism in `tokens.json` (`--fs-surface-glass: rgba(240, 253, 244, 0.78)`, `--fs-surface-glass-raised: rgba(236, 253, 245, 0.84)`, `--fs-glass-blur: blur(14px)` — every text/tone token verified `>= 5.70:1` across all 3 radial stops, well above the `>= 4.8:1` translucent gate), reuse `frontend/src/styles/themes-glass.css` verbatim (already scoped to `blue-glass` and `green-glass` with all 4 fallbacks), expand `canary-themes.spec.js` to all 4 themes (**81 tests total** = `1` setup + `56` visual + `18` `axe-core` + `6` engine/CDP tests), prove **42/42 existing `dark`, `light`, and `blue-glass` canary PNGs remain strict 0-diff**, and present **Taste Checkpoint #4** screenshots for user sign-off.

---

## User Review Required

> [!IMPORTANT]
> **Pre-Implementation Approval Gate — Green Glass Translucent Token Activations (`MT-4B` vs Taste #1 Opaque Mock)**:
> Approving this plan authorizes the following 3 `themes.green-glass.surfaces` token updates (**zero changes to `dark`, `light`, `blue-glass`, or `themes-glass.css`**):
>
> | Token | MT-1 / MT-2A Value | MT-4B Value | Verified Contrast / Rationale |
> | :--- | :---: | :---: | :--- |
> | `--fs-surface-glass` | `#f0fdf4` | **`rgba(240, 253, 244, 0.78)`** | Composited over `#d1fae5` (darkest stop): min text/tone contrast = **`6.06:1` ≥ `4.8:1`** ✅ |
> | `--fs-surface-glass-raised` | `#ecfdf5` | **`rgba(236, 253, 245, 0.84)`** | Composited over `#ccfbf1`: min text/tone contrast = **`6.09:1` ≥ `4.8:1`** ✅ |
> | `--fs-glass-blur` | `none` | **`blur(14px)`** | Within `<= 16px` cap (`MT-R2`); paired with `-webkit-backdrop-filter` (`S41`) |
>
> *Unchanged tokens verified*: `--fs-row-hover: rgba(209, 250, 229, 0.55)` (`min 5.70:1 >= 4.8:1` ✅), `--fs-glass-fallback-surface: #f0fdf4` (`min 6.18:1 >= 4.5:1` ✅), `--fs-accent-hover: #0b5f58` / `--fs-accent-active: #084742` (`7.52` / `10.55` ✅).
>
> **Taste Checkpoint #4**: Visual sign-off on the 14 `canary/green-glass/*.png` captures is required before merging `phase-mt-4b-green-glass` into `main`.

---

## Proposed Changes

### 1. Green Glass Translucent Token Activation (`frontend/src/styles/tokens.json`)

#### [MODIFY] `frontend/src/styles/tokens.json`
- Update only the 3 `themes.green-glass.surfaces` tokens listed in the approval table above (`--fs-surface-glass`, `--fs-surface-glass-raised`, `--fs-glass-blur`).
- Run `node frontend/scripts/tokens.js --write` and `node frontend/scripts/tokens.js --check` to regenerate `tokens.css`, `themeManifest.generated.js`, and `public/theme-bootstrap.js`, confirming `0` drift and `>= 4.8:1` translucent + `>= 4.5:1` fallback contrast across all 4 themes.
- `frontend/src/styles/themes-glass.css` requires **zero edits** — it already scopes the ambient radial backdrop, top-level glass blur surfaces, and all 4 fallbacks (`prefers-reduced-transparency`, `forced-colors`, `prefers-reduced-motion`, `@supports not`) to `html[data-fs-theme="green-glass"]`.

---

### 2. Canary Visual, `axe-core` & CDP Reduced-Transparency Verification (`canary-themes.spec.js`)

#### [MODIFY] `frontend/tests/visual/canary-themes.spec.js`
1. **Activate `green-glass` in canary matrix**:
   - Update `ACTIVE_THEMES` to `['dark', 'light', 'blue-glass', 'green-glass']`.
   - Expands visual tests to **56 PNGs** (`14` × 4 themes) with `pageerror`, non-empty `#root`, and unconditional `0px` overflow guards, and `axe-core` tests to **18 tests** (`6` × 3 non-dark themes).
2. **CDP `prefers-reduced-transparency: reduce` + Mobile Glass Layer-Cap Test for `green-glass` (`B17`, `MT-R2`)**:
   - Add a 6th test inside `Theme Engine & Anti-FOWT Verification` for `green-glass` on `/dashboard` at `390×844`:
     1. Default transparency: assert `.dash-panel` `backdropFilter` contains `'blur(14px)'` and viewport-intersecting `backdrop-filter !== 'none'` count `<= 8`.
     2. CDP `Emulation.setEmulatedMedia({ features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })`: assert `matches === true`, `.dash-panel` `backdropFilter === 'none'`, `backgroundColor === rgb(240, 253, 244)` (`#f0fdf4`), and `body` `backgroundImage === 'none'`.
3. **Pinned expected test count**: **`1` setup + `56` visual (`14` × 4 themes) + `18` `axe-core` (`6` × 3 themes) + `6` engine/CDP tests = `81` total (`80` canary tests + `1` setup)**.

---

### 3. External Visual Baseline Repo (`D:\Projects\FinStat-visual-baselines`)
- Generate the 14 new `canary/green-glass/<slug>-<width>.png` baselines via `npx playwright test --project=canary --grep "green-glass \|" --update-snapshots` (matches ONLY the 14 `green-glass` visual tests, never touching `dark`, `light`, `blue-glass`, or `a11y`).
- Visually inspect all 14 `green-glass` PNGs, embed representative captures in the walkthrough artifact for **Taste Checkpoint #4**, commit `canary/green-glass/*.png` in `D:\Projects\FinStat-visual-baselines`, and verify `node frontend/scripts/verify-baseline-manifest.js` passes **334/334**.

---

## Verification Plan

### Automated Gates (`MULTI-THEME-ACTION-PLAN.md` §7.1 & §7.2)
1. **Tokens & Fonts**: `node frontend/scripts/tokens.js --write`, `node frontend/scripts/tokens.js --check` (`>= 4.8:1` translucent + `>= 4.5:1` fallback across all 4 themes), and `node frontend/scripts/tokens.js --check --fonts`
2. **Tone, Ratchet & Test-ID Guards**: `node frontend/scripts/lint-tones.js`, `node frontend/scripts/lint-ratchet.js`, `node frontend/scripts/testid-guard.js`
3. **Stylelint & D22 Selector Check**: `npx stylelint "src/**/*.css"` and verify `[data-fs-theme="` appears *only* in `tokens.css` and `themes-glass.css`
4. **ESLint (`--max-warnings=0`)**: `npx eslint --max-warnings=0 tests/visual/canary-themes.spec.js`
5. **Touched Jest Suites (`--runInBand`)**: `ThemeContext.test.js`, `chartTheme.test.js`, `SettingsPage.test.js`, and `tests/calculations.spec.js` (`11/11`)
6. **Playwright Canary Suite**:
   - Create `green-glass` baselines only: `npx playwright test --project=canary --grep "green-glass \|" --update-snapshots` (`14` PNGs)
   - Clean full canary run (no `--update-snapshots`): `npx playwright test --project=canary` verifying **81/81 passed** (`1` setup + `42/42` `dark`/`light`/`blue-glass` `0` diff + `14/14` `green-glass` + `18/18` `axe-core` + `6/6` engine/CDP tests)
7. **Baseline Manifest & Backend Isolation**: `node frontend/scripts/verify-baseline-manifest.js` (`334/334`) and `git diff --name-only origin/main -- backend/` empty
8. **Governance & Docs**: Update `CHANGELOG.md`, `REVISION-HISTORY.md`, `MULTI-THEME-ACTION-PLAN.md` §6.1 & §10 (status `taste-review` until signed off), and author `phase_mt_4b_walkthrough.md` + walkthrough artifact with embedded `green-glass` captures.

### Manual Verification & Taste Checkpoint #4 Sign-Off Checklist (§7.3)
- [ ] **Static Canary Captures**: Inspect all 14 `canary/green-glass/*.png` captures (Dashboard, Expenditures desktop/`390px`, Paycheck Form, Credit Cards + `ConfirmModal`, Expenditures + `Toast`, Settings, Landing).
- [ ] **Frosted Mint Readability**: Confirm mint/emerald radial backdrop glows cleanly through frosted `#f0fdf4` (`0.78`) glass panels (`blur(14px)`), deep emerald text reads crisply, and `color-scheme: light` native controls match.
- [ ] **Reduced-Transparency Fallback**: Confirm CDP test proves opaque `#f0fdf4` fallback and `backdrop-filter: none` under `prefers-reduced-transparency: reduce`.
- [ ] **Taste Checkpoint #4 Signed Off** before merging `phase-mt-4b-green-glass` into `main`.
