# Phase MT-6A Implementation Plan (`v1.0`): Sign-Off & Documentation Sync

> **Version**: `v1.0`  
> **Initiative**: Multi-Theme Expansion (`MULTI-THEME-ACTION-PLAN.md` `v1.8`)  
> **Branch**: `phase-mt-6a-signoff` (to be cut from `main` at `5cfff87` upon approval)  
> **Scope**: Documentation & Governance Only — Zero backend or runtime app code changes  
> **Effort**: `S`

---

## Goal Description

Complete the final sign-off and documentation synchronization for the **Multi-Theme Expansion** initiative (`dark`, `light`, `blue-glass`, `green-glass`): update the living frontend architecture spec (`docs/architecture/05-frontend-documentation.md` §8), reconcile the minor §4.1/§4.2 `#f6f8fa` prose note with the shipped `#f4f6f8` / `#ffffff` `light` tokens and fill out the **§12 Retrospective** in `MULTI-THEME-ACTION-PLAN.md`, update `docs/README.md` and `docs/plans/README.md` to reflect initiative completion, and record the final `MT-6A` entry in `CHANGELOG.md`.

---

## Proposed Changes

### 1. Living Frontend Architecture Spec

#### [MODIFY] `docs/architecture/05-frontend-documentation.md`
- Update **§8 Design System & Theme Architecture** to document the shipped 4-theme system:
  - **§8.1 Token Pipeline (`tokens.json` v2 → `tokens.js --write`)**: `dark`, `light`, `blue-glass`, `green-glass` scoped `:root[data-fs-theme="<id>"]` blocks in `tokens.css`, `themeManifest.generated.js`, and `public/theme-bootstrap.js` parity, plus authoritative WCAG 2.1 AA contrast & font budget checks.
  - **§8.2 Anti-FOWT Bootstrap & Runtime Engine**: Synchronous external `public/theme-bootstrap.js` (`script-src 'self'` CSP-safe, zero `'unsafe-inline'`), `ThemeContext.js` (`dataset.fsTheme → localStorage → 'dark'`, cross-tab `storage` sync, imperative `<meta name="theme-color">` update), and `SettingsPage.js` native radio 4-card picker (`data-testid="theme-picker"`).
  - **§8.3 Reactive Charts & Scoped Glassmorphism**: `useChartPalette()` / `useChartTheme()` (`useLayoutEffect` + `chart.update('none')`) across all 8 chart consumers (`14` live chart instances), and `themes-glass.css` strictly scoped to `blue-glass` and `green-glass` with `-webkit-backdrop-filter` + `backdrop-filter`, `<= 8` visible mobile layers, and `@media (prefers-reduced-transparency: reduce)` / `(forced-colors: active)` / `(prefers-reduced-motion: reduce)` / `@supports not` fallbacks.
  - **§8.4 UI Primitive Inventory**: Preserve the 8 existing UI primitives (`Card`, `Badge`, `Delta`, `EmptyState`, `Loading`, `PageHeader`, `StatTile`, `SubNav`) and note `qa-matrix.spec.js` + `canary-themes.spec.js` verification.

---

### 2. Action Plan Closure, Token Doc Reconciliation & Retrospective

#### [MODIFY] `docs/plans/01-multi-theme-expansion/MULTI-THEME-ACTION-PLAN.md`
- **§4.1 & §4.2**: Reconcile the earlier draft `#f6f8fa` light canvas / theme-color note with the implemented and contrast-verified `#f4f6f8` (`--fs-bg`) and `#ffffff` (`--fs-theme-color`) values locked in MT-2A/MT-3A.
- **§6.1 Phase Board & §10 Progress Log**: Mark **MT-6A** `done` with final sign-off date and branch `phase-mt-6a-signoff`.
- **§12 Retrospective**: Complete all four retrospective prompts based on observed execution across MT-1 through MT-5A (what went well, what took more effort than expected, glassmorphism performance & readability lessons, and canary visual strategy effectiveness).

---

### 3. Documentation Hub & Initiative Index

#### [MODIFY] `docs/README.md`
- Update the header baseline summary and **§2 Next Development Plans** row for `01. Multi-Theme Expansion` from `locked (v1.8)` to `Complete` (linking to `MULTI-THEME-ACTION-PLAN.md` and `plans/phase_mt_6a_walkthrough.md`).

#### [MODIFY] `docs/plans/README.md`
- Update `01. Multi-Theme UI Expansion` status in the Planned Initiatives table from `locked (v1.8)` to `Complete`.

---

### 4. Changelog & Phase MT-6A Walkthrough

#### [MODIFY] `CHANGELOG.md`
- Add `Multi-Theme Phase MT-6A: Sign-Off & Documentation Sync` under `## [Unreleased]` (newest entry first).

#### [NEW] `docs/plans/01-multi-theme-expansion/plans/phase_mt_6a_walkthrough.md`
- Final closure walkthrough summarizing documentation sync and final static/manifest parity checks.

---

## Verification Plan

### Automated Checks
1. **Token, Lint & Baseline Integrity**:
   - `node frontend/scripts/tokens.js --check`
   - `node frontend/scripts/tokens.js --check --fonts`
   - `node frontend/scripts/lint-tones.js`
   - `node frontend/scripts/lint-ratchet.js`
   - `node frontend/scripts/testid-guard.js`
   - `node frontend/scripts/verify-baseline-manifest.js` (`334/334`)
2. **Backend & Runtime Isolation**:
   - `git diff --name-only origin/main -- backend/` is empty (`0` backend files touched)
   - `git diff --name-only origin/main -- frontend/src/` is empty (`0` runtime app code changes in MT-6A)
