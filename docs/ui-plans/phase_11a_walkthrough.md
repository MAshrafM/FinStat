# UI Phase 11A — Landing / Login + 2FA — Walkthrough (Gate 19 + Taste Checkpoint #9)

- **Date**: 2026-12-01
- **Branch**: `phase-ui-11a-landing` (tag `ui-phase-11a-start` from `main` @ `a72cda7`)
- **Visual Baselines Repo**: `D:\Projects\FinStat-visual-baselines` @ `9de6b61` (`334/334` manifest verified)
- **Route Converted**: `/` & `*` (`frontend/src/pages/LandingPage.js`, `frontend/src/pages/LandingPage.css`)
- **Taste Checkpoint**: **Checkpoint #9** (Landing / login vs Reference Frame 02 Variant B — Form)
- **Status**: `Awaiting Gate 19 + Taste Checkpoint #9 User Sign-Off`

---

## 1. What Changed

1. **Lean, Editorial Dark Graphite Design (`LandingPage.css`, `LandingPage.js`)**:
   - Removed the legacy purple-slate gradient canvas (`#1e293b → #581c87`), 3 blurred pulsing neon orbs (`filter: blur(60px)`), 3 floating pulsing dots (`animation: ping`), gradient-clip text, frosted glassmorphism `.login-box`, and all 15 ESLint / 82 Stylelint violations.
   - Built a two-column architectural split (`max-width: 1040px`) on flat `--fs-bg` (`#101114`) with a crisp `1px` vertical hairline divider (`--fs-border`), `Finance Stat` brand lockup + neutral `<Badge>Personal Finance Terminal</Badge>`, tight display typography (`Your Money, Simplified.`), 3 flat hairline capability rows, and an elevated graphite Frame 02 Variant B authentication card (`--fs-surface`, `--fs-radius-lg`, `--fs-shadow`).
   - On mobile (`≤ 768px` / `390px`, Decision 2 Option A), CSS Grid places the Sign-In / 2FA card immediately beneath the compact brand header so phone users can sign in without scrolling past capability cards.
2. **D22 Theme Gate & Accessibility**:
   - Added synchronous `useLayoutEffect` setting `document.documentElement.dataset.fsTheme = 'dark'` on mount and clearing it on unmount (§6.15:2000), covering `min-height: 100dvh` with zero light bottom band.
   - Added explicit visible `<label htmlFor>` elements for Username, Password, 6-Digit Authentication Code, and 8-Character Backup Code; `aria-pressed` on the password toggle; `role="alert"` inline error banner with `<Badge tone="negative">Error</Badge>` (Decision 3 Option A); programmatic `useEffect` focus for 2FA/backup inputs (removing `autoFocus`); and removed `src/pages/LandingPage.js` from `frontend/.eslintignore`.
   - Preserved `useAuth().login(data.token, data.user)` + `navigate('/dashboard', { replace: true })` so 2FA and standard login transition smoothly without blinking.

---

## 2. Verification Summary (Gates 1–18)

| Gate | Scope & Result |
|:---:|---|
| **Gate 1 (`ui-coverage.js --assert-allowlist`)** | **PASS** — `64` protected patterns verified; `LandingPage` manages `data-fs-theme="dark"` directly (`65 of 65` rendering routes themed). |
| **Gate 2 (Stylelint)** | **PASS** — `0` errors, `0` warnings on `LandingPage.css` (down from `82`). |
| **Gate 3 (ESLint `--max-warnings=0`)** | **PASS** — `0` errors, `0` warnings on `LandingPage.js` & `LandingPage.2fa.test.js`; `LandingPage.js` removed from `.eslintignore`. |
| **Gate 4 (`lint-tones.js`)** | **PASS** — `0` tone violations, `0` undefined tokens across `64` CSS files. |
| **Gate 5 (`lint-ratchet.js --base a72cda7` + Protected Files)** | **PASS** — `0` regressions across `63` CSS files; `0` protected files touched. |
| **Gate 6 (Grep Audit)** | **PASS** — `0` gradients, blurs, `background-clip`, `overflow-x`, `!important`, or `var(--fs-accent)` in `LandingPage.css`. |
| **Gates 7–8 (Jest Unit & `jest-axe`)** | **PASS** — `3/3` suites, `19/19` tests (`LandingPage.2fa.test.js` + `AuthContext.test.js` + `ProtectedRoute.test.js`). |
| **Gate 11 (`landing-reference-match.spec.js`)** | **PASS** — `4/4` Playwright checks (`1440px`, `390px`, `2FA 1440px`, `0px` overflow, full-height dark bg, programmatic focus, `0` axe violations). |
| **Gate 12 (Local `2048`MB Production Build)** | **PASS** — `Compiled successfully` (`LandingPage` CSS chunk reduced by `693 B`). |
| **Gate 18 (Protected Routes Spot-Check)** | **PASS** — `5/5` (`profile`, `security`, `admin`, `admin-backup` @ `1440px`, `0` pixel diffs). |
