# Phase MT-5A Walkthrough: Final QA Matrix, Accessibility & Performance Sweep

> **Branch**: `phase-mt-5a-qa` (cut from `main` at `d2afd7d`)  
> **Scope**: Frontend UI Only (`git diff --name-only origin/main -- backend/` is empty)  
> **Status**: Executed — Ready for Manual Device/WebKit Spot-Check & Merge Sign-Off

---

## 1. Summary of Changes

1. **Playwright `qa-matrix` Project & Spec (`frontend/playwright.config.js`, `frontend/tests/visual/qa-matrix.spec.js`)**:
   - Added a dedicated `qa-matrix` project (`dependencies: ['setup']`, `testMatch: /qa-matrix\.spec\.js/`).
   - Implemented `QA_THEMES`-shardable (`dark`, `light`, `blue-glass`, `green-glass`) checks across all **65 rendering routes** (`fixtures/routes.js`) plus unauthenticated **`/landing`** (`test.use({ storageState: { cookies: [], origins: [] } })`):
     - `axe-core` (`wcag2a`, `wcag2aa`, `0` critical/serious violations) at `1440×900`.
     - Horizontal overflow check (`scrollWidth - clientWidth === 0`) at `390×844`.
   - Implemented `QA Media Fallbacks & Glass Perf` for both `blue-glass` and `green-glass` on `/dashboard`:
     - `prefers-reduced-transparency: reduce` (CDP `Emulation.setEmulatedMedia`): verified `matchMedia` `true`, `backdropFilter: 'none'`, opaque fallback background (`rgb(12, 24, 48)` / `rgb(240, 253, 244)`), and `body` `backgroundImage: 'none'`.
     - `forced-colors: active` (`page.emulateMedia`): verified `backdropFilter: 'none'` and `body` `backgroundImage: 'none'`.
     - `prefers-reduced-motion: reduce` (`page.emulateMedia`): verified `body` `backgroundAttachment` uses `scroll` on all layers (no `fixed`).
     - `390×844` glass scroll performance smoke proxy: verified `<= 8` viewport-intersecting `backdrop-filter` layers and `0` `longtask` entries `> 100 ms` over a 5 s scroll under `4x` CDP CPU throttling.

2. **Mobile Overflow Fix Surfaced by the Matrix (`frontend/src/pages/reports/ComprehensiveReport.css`)**:
   - Initial sharded matrix runs passed **65/66** routes per theme (`0` `axe-core` violations across all `264` route×theme checks), surfacing a pre-existing ~287–292px horizontal overflow at `390px` on `/reports/financial` caused by CSS Grid's implicit `min-width: auto` on `.chart-card` inside `.charts-grid`.
   - Added `overflow-x: hidden;` on `.comprehensive-report-page` and `min-width: 0; overflow: hidden;` on `.chart-card` inside `@media (max-width: 860px)`, fixing `/reports/financial` across all 4 themes while preserving `0` pixel diff across all 5 `reports-financial` root visual baselines (`dark`).

---

## 2. Verification Results

| Gate | Command | Result |
|---|---|---|
| Token & Font Checks | `node frontend/scripts/tokens.js --check` & `--check --fonts` | **Passed** (`0` drift, WCAG AA passed, `72.64 KB <= 90 KB`) |
| Tone & Undefined Token Lint | `node frontend/scripts/lint-tones.js` | **Passed** (`61` page CSS / `64` total CSS, `0` violations) |
| Stylelint & Ratchet | `npx stylelint "src/**/*.css"` & `lint-ratchet.js` | **Passed** (`63` CSS files, `0` regressions) |
| TestID / ARIA Guard | `node frontend/scripts/testid-guard.js` | **Passed** (`0` modifications) |
| ESLint (`--max-warnings=0`) | `npx eslint --max-warnings=0 tests/visual/qa-matrix.spec.js playwright.config.js` | **Passed** (`0` warnings) |
| Media Fallbacks & Glass Perf | `npx playwright test --project=qa-matrix --grep "Media & Perf"` | **Passed** (`8/8` + setup = `9 passed`) |
| 65-Route + `/landing` × 4-Theme Matrix | Sharded `QA_THEMES='dark'`, `'light'`, `'blue-glass'`, `'green-glass'` + post-fix `reports-financial` across all 4 themes | **Passed** (`264/264` route×theme checks, `0` `axe-core` violations, `0px` overflow at `390px`) |
| `reports-financial` Dark Visual Baseline | `npx playwright test --project=visual --grep "reports-financial"` | **Passed** (`5/5` widths + setup = `6 passed`, `0` diff) |
| Full 4-Theme Canary Suite | `npx playwright test --project=canary` | **Passed** (`81/81` passed, `56/56` PNGs at `0` diff) |
| Core Financial Math | `npx jest --runInBand tests/calculations.spec.js` | **Passed** (`11/11` passed) |
| Root Baseline Manifest | `node frontend/scripts/verify-baseline-manifest.js` | **Passed** (`334/334` baselines verified) |
| Backend Isolation | `git diff --name-only origin/main -- backend/` | **Empty** (`0` backend files touched) |

---

## 3. Manual Spot-Check Note (`S42`, `M7`)

- Playwright executes in Chromium only. Before or alongside final Phase MT-6A sign-off, perform a quick manual spot-check of `blue-glass` and `green-glass` on a real mobile device (`5 s` `/dashboard` scroll) and in WebKit/Safari (`-webkit-backdrop-filter` rendering).
