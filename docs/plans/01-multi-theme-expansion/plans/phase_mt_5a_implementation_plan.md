# Phase MT-5A Implementation Plan (`v1.0`): Final QA Matrix, Accessibility & Performance Sweep

> **Version**: `v1.0`  
> **Initiative**: Multi-Theme Expansion (`MULTI-THEME-ACTION-PLAN.md` `v1.8` LOCKED)  
> **Branch**: `phase-mt-5a-qa` (cut from `main` after `d2afd7d`)  
> **Scope**: Frontend UI Only — Zero backend modifications  
> **Effort**: `M`

---

## Goal Description

Execute the final cross-theme QA sweep across all **65 rendering routes × 4 themes** (`dark`, `light`, `blue-glass`, `green-glass`) for real-browser WCAG 2.1 AA `axe-core` accessibility and `390px` horizontal overflow (`0px`), verify all emulated media fallbacks (`prefers-reduced-transparency: reduce` via CDP, `forced-colors: active` via Playwright `emulateMedia`, `prefers-reduced-motion: reduce`), run the headless `390×844` glass scroll performance smoke proxy (`<= 8` simultaneous visible `backdrop-filter` layers and `0` `longtask` entries `> 100 ms` over a 5 s scroll under `4x` CDP CPU throttle), and confirm all 4 theme canaries (**81/81** tests, **56/56** PNGs at `0` diff) plus `calculations.spec.js` (**11/11**) pass cleanly.

---

## User Review Required

> [!IMPORTANT]
> **Manual Real-Device & WebKit/Safari Spot-Check (`S42`, `M7`)**:
> Playwright executes in Chromium only. Automated gates cover the 65-route × 4-theme `axe-core` + `390px` overflow sweep, CDP/Playwright media fallbacks, and the `4x` CPU throttle `longtask` scroll proxy. After execution, please perform a quick manual real-phone spot-check and WebKit/Safari pass on `blue-glass` and `green-glass` (optional short screen recording noted in `phase_mt_5a_walkthrough.md`) before merging.

---

## Proposed Changes

### 1. Playwright `qa-matrix` Project & 65-Route × 4-Theme Sweep (`playwright.config.js`, `qa-matrix.spec.js`)

#### [MODIFY] `frontend/playwright.config.js`
- Add a dedicated `qa-matrix` project (`dependencies: ['setup']`, `testMatch: /qa-matrix\.spec\.js/`) so `a11y` and `canary` remain fast and untouched.

#### [NEW] `frontend/tests/visual/qa-matrix.spec.js`
1. **Workstation-RAM-Safe Theme Sharding (§15)**:
   - Reads `const THEMES = (process.env.QA_THEMES || 'dark,light,blue-glass,green-glass').split(',').map((s) => s.trim()).filter(Boolean);` so locally each theme can be run independently (`$env:QA_THEMES='light'`, etc.) with `workers: 1`.
2. **65-Route × 4-Theme `axe-core` + `390px` Overflow Sweep**:
   - Reuses `ROUTES` (`65` routes from `fixtures/routes.js`), `setFixedClock`, all 16 route-mock modules (`setupPaycheckMocks`..`setupAdminMocks`), and `require.resolve('axe-core/axe.min.js')` (zero live DB dependency).
   - Seeds `localStorage.setItem('fs-theme', theme)` via `addInitScript` before navigation.
   - For each route: loads at `1440×900`, waits for spinners to detach + fonts ready, runs `axe-core` (`wcag2a`, `wcag2aa`, asserting `0` critical/serious violations), then resizes to `390×844` and asserts `document.documentElement.scrollWidth - document.documentElement.clientWidth === 0`.
   - Runs `/landing` in a dedicated unauthenticated context (`test.use({ storageState: { cookies: [], origins: [] } })`) across all 4 themes (`axe-core` + `390px` overflow).
3. **Emulated Media Fallbacks & Glass Scroll Perf Smoke Proxy (`B8`, `B9`, `B11`, `B17`, `S40`, `MT-R2`)**:
   - Dedicated `QA Media Fallbacks & Glass Perf` `test.describe` covering both `blue-glass` and `green-glass` on `/dashboard`:
     - **`prefers-reduced-transparency: reduce` (CDP)**: asserts `matchMedia` positive control `true`, `backdropFilter === 'none'`, opaque fallback background (`#0c1830` / `#f0fdf4`), and `body` `backgroundImage === 'none'`.
     - **`forced-colors: active` (`page.emulateMedia({ forcedColors: 'active' })`)**: asserts `backdropFilter === 'none'` and `body` `backgroundImage === 'none'`.
     - **`prefers-reduced-motion: reduce` (`page.emulateMedia({ reducedMotion: 'reduce' })`)**: asserts `body` `backgroundAttachment === 'scroll'`.
     - **Glass Scroll Performance Smoke Proxy (`390×844`)**: asserts viewport-intersecting `backdrop-filter !== 'none'` count `<= 8`, installs a `PerformanceObserver` for `longtask`, enables CDP `Emulation.setCPUThrottlingRate({ rate: 4 })`, runs a scripted 5 s scroll down and back up, resets throttle to `1`, and asserts `0` `longtask` entries `> 100 ms`.

#### [CONDITIONAL FIXES] Targeted CSS/A11y Remediation (Only If Surfaced by 65-Route Sweep)
- If the 260-route×theme sweep uncovers any genuine `axe-core` violation or `390px` overflow on a non-canary route, apply minimal token-only / layout fixes (preserving `dark` `0` diff and `334/334` root baselines) and document each fix in `phase_mt_5a_walkthrough.md`.

---

## Verification Plan

### Automated Gates (`MULTI-THEME-ACTION-PLAN.md` §6.3 MT-5A, §7.1 & §7.2)
1. **Static & Token Gates**: `node frontend/scripts/tokens.js --check`, `node frontend/scripts/tokens.js --check --fonts`, `node frontend/scripts/lint-tones.js`, `node frontend/scripts/lint-ratchet.js`, `node frontend/scripts/testid-guard.js`, `npx stylelint "src/**/*.css"`, `npx eslint --max-warnings=0 tests/visual/qa-matrix.spec.js playwright.config.js`
2. **Emulated Media & Glass Perf Smoke Proxy**: `npx playwright test --project=qa-matrix --grep "Media & Perf"` (`8/8` tests: 4 checks × 2 glass themes)
3. **65-Route × 4-Theme Sweep (per-theme sharded locally for RAM safety)**:
   - `$env:QA_THEMES='dark'; npx playwright test --project=qa-matrix --grep "QA Matrix"` (`66` routes incl. unauth `/landing`)
   - `$env:QA_THEMES='light'; npx playwright test --project=qa-matrix --grep "QA Matrix"` (`66` routes)
   - `$env:QA_THEMES='blue-glass'; npx playwright test --project=qa-matrix --grep "QA Matrix"` (`66` routes)
   - `$env:QA_THEMES='green-glass'; npx playwright test --project=qa-matrix --grep "QA Matrix"` (`66` routes)
4. **Full 4-Theme Canary Confirmation**: `npx playwright test --project=canary` (**81/81 passed**: all 56 PNGs across all 4 themes at `0` diff)
5. **Core Math & Manifest Parity**: `npx jest --runInBand tests/calculations.spec.js` (**11/11**), `node frontend/scripts/verify-baseline-manifest.js` (**334/334**), and `git diff --name-only origin/main -- backend/` empty
6. **Governance & Docs**: Update `CHANGELOG.md`, `MULTI-THEME-ACTION-PLAN.md` §6.1 & §10, and author `docs/plans/01-multi-theme-expansion/plans/phase_mt_5a_walkthrough.md` + walkthrough artifact.

### Manual Verification (`S42`, `M7`)
- Spot-check `blue-glass` and `green-glass` on a real mobile phone and in WebKit/Safari, recording notes in `phase_mt_5a_walkthrough.md`.
