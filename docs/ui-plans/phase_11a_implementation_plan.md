# UI Phase 11A — Landing / Login + 2FA (Taste Checkpoint #9) — Implementation Plan

- **Date**: 2026-12-01
- **Phase**: `11A` (Phase 11 — Landing / login + 2FA; completes **65 of 65** rendering routes themed before Phase 12 Cleanup)
- **Branch**: `phase-ui-11a-landing` *(tag `ui-phase-11a-start`; local branch policy per §14/§10; only `main` is pushed after Gate 19 + Checkpoint #9 user sign-off)*
- **Merge Base**: `main` @ `a72cda7`
- **Starting Baseline Commit**: `9de6b61` in `D:\Projects\FinStat-visual-baselines` (`334/334` manifest verified; carried from Phase 10C)
- **Route In Scope**: `/` & `*` (`frontend/src/pages/LandingPage.js`, `frontend/src/pages/LandingPage.css`)
- **Taste Checkpoint**: **Checkpoint #9** (Landing / login at `1440px` & `390px` compared against **Reference Frame 02 Variant B — Form**, per §6.1.1:1110).
- **Approved Decisions (2026-12-01)**:
  1. **Unknown-URL Experience (§6.15:2004)**: Option A — keep catch-all `<Route path="*" element={<LandingPage />} />` in `App.js` untouched (I1).
  2. **Mobile Layout Ordering (`≤ 768px`)**: Option A — compact brand lockup at top, Sign-In / 2FA card immediately beneath, 3 capability rows below.
  3. **Error Banner Presentation**: Option A — neutral graphite `role="alert"` box prefixed with `<Badge tone="negative">Error</Badge>` (`0` tone tokens in page CSS).
  4. **0 Design Waivers & §15.5 Deviation**: Confirmed (`0` gradients, blurs, pulsing dots, or changes to `theme.css`/`theme-components.css`; local `2048`MB Gate 12 build & local Playwright verification authorized under §15.5).
- **Status**: `In Execution`

---

## Goal & Visual Direction

Transform `LandingPage` into a lean, clean, editorial dark graphite landing and authentication surface (`--fs-bg: #101114`, `--fs-surface: #1a1c20`, `--fs-border: #34383f`, single interactive teal CTA `.fs-btn .fs-btn-primary` with `--fs-ink` text) strictly following `AGENTS.md` and Frame 02 Variant B. Eliminate all 82 Stylelint errors in `LandingPage.css` and all 15 ESLint errors in `LandingPage.js`, remove `src/pages/LandingPage.js` from `frontend/.eslintignore`, apply D22 `data-fs-theme="dark"` synchronously via `useLayoutEffect` with clean unmount teardown, and preserve the post-2FA `useAuth().login` flow.

---

## Target & Protected Files

- **Modify**: `frontend/src/pages/LandingPage.js`, `frontend/src/pages/LandingPage.css`, `frontend/.eslintignore`, `frontend/src/pages/__tests__/LandingPage.2fa.test.js`, `frontend/playwright.config.js`.
- **Add**: `frontend/tests/visual/landing-reference-match.spec.js`.
- **Protected (Untouched)**: `App.js`, `ProtectedRoute.js`, `AuthContext.js`, `authService.js`, `theme.css`, `theme-components.css`, `tokens.json`, `tokens.css`, `routes.js`, `package.json`, and all backend files.

---

## Verification Plan (Gates 0–19 + Checkpoint #9)

- **Gates 1–6**: `ui-coverage.js --assert-allowlist`, Stylelint (`0/0`), ESLint `--max-warnings=0` (`0/0`), `lint-tones.js` (`0`), `lint-ratchet.js --base a72cda7` (`0`), protected-files diff (`0`), grep audit (`0`).
- **Gates 7–8**: Jest (`LandingPage.2fa.test.js` with `jest-axe`, `AuthContext.test.js`, `ProtectedRoute.test.js`, `App.test.js`, `DashboardSummary.test.js`).
- **Gate 11**: Playwright `landing-reference-match.spec.js` (unauthenticated `1440px` & `390px`, 2FA state, `0px` overflow, no light bottom band, keyboard tab order, `axe-core` `0` violations, Checkpoint #9 PNGs).
- **Gate 12**: Local standalone `2048`MB production build (`NODE_OPTIONS=""`, `GENERATE_SOURCEMAP="false"`).
- **Gate 19 + Checkpoint #9**: Walkthrough artifact with rendered screenshots at `1440px` & `390px` + 2FA state → await user sign-off before `--no-ff` merge to `main`, `CHANGELOG.md` sync, and push.
