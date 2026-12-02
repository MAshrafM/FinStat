# AGENTS.md — Guardrails for Antigravity AI Agents

This document defines the strict architectural and design-system rules governing all AI coding agents working on the FinStat codebase.

---

## 1. Design Direction & Core Tokens

- **Palette**: Dark graphite canvas (`--fs-page-bg: #101114`, recessed chrome shell `--fs-chrome-bg: #0c0d0f`, surface `--fs-card-bg: #1a1c20`, border `--fs-border: #34383f`).
- **Interactive Accent**: Teal (`#14b8a6`, `--fs-accent`).
  - **Interactivity only**: Accent is exclusively for interactive controls (buttons, toggles, active indicators). It is **not** a brand wash or background fill.
  - **Text on Accent**: Always `--fs-ink` (`#0d0e10`). **White text on accent is strictly banned** (fails WCAG 2.1 at 1.94:1; `--fs-ink` passes at 7.76:1).
- **Typography**: IBM Plex Sans for UI prose; IBM Plex Mono for numerical tabular values.
- **Mobile Responsive Pattern (D19)**: At viewports $\le 768\text{px}$, tables collapse into compact-expand vertical cards. **Page-level horizontal table scroll is rejected.**
- **Single Source of Truth**: `frontend/src/styles/tokens.json`.

---

## 2. Canonical Reference Frames

Every agent modifying visual components or creating new interfaces must review and adhere to the three reference frames established in Phase 1B (archived under `docs/archive/02-ui-dark-graphite/reference/`):

1. **Dense Table**: [`docs/archive/02-ui-dark-graphite/reference/01-dense-table.html`](docs/archive/02-ui-dark-graphite/reference/01-dense-table.html) (Variant B: group-by controls, neutral chips, compact-expand mobile cards).
2. **Form**: [`docs/archive/02-ui-dark-graphite/reference/02-form.html`](docs/archive/02-ui-dark-graphite/reference/02-form.html) (Variant B: stacked field cards, inline error placement, safe neutral discard).
3. **Dashboard**: [`docs/archive/02-ui-dark-graphite/reference/03-dashboard.html`](docs/archive/02-ui-dark-graphite/reference/03-dashboard.html) (Variant B: recessed `#0c0d0f` chrome, graphite KPI tiles, single accent CTA).

---

## 3. Strictly Banned Patterns (Enforced by Tooling)

The following anti-patterns are mechanically blocked by linters (`.stylelintrc.json`, `lint-tones.js`, `.eslintrc.json`, and `lint-ratchet.js`):

1. **Raw Hex & Named Colors in CSS**:
   - Raw hex (`color-no-hex`), named colors (`color-named: never`), and `!important` (`declaration-no-important`) are banned in page/component CSS. Use `var(--fs-*)` tokens.
   - *(Multi-Theme Amendment `MT-D2`)*: Dark-Graphite-only bans on `backdrop-filter`, gradients, `rgba/hsla`, and custom `box-shadow` have been retired in `.stylelintrc.json` to support Multi-Theme Expansion (`blue-glass`, `green-glass`), while `themes-glass.css` scopes glass/backdrop rules strictly to `[data-fs-theme="blue-glass"]` and `[data-fs-theme="green-glass"]`.
2. **Unlisted Radii (8px Ceiling)**:
   - Allowed: `0`, `var(--fs-radius-sm)` (4px), `var(--fs-radius-md)` (6px), `var(--fs-radius-lg)` (8px), `var(--fs-radius-pill)`.
   - Radius > 8px is forbidden (except pill, which is reserved for chips and avatars, never buttons).
   - Radius longhands (`border-top-left-radius`, etc.) are completely disallowed.
3. **White Text on Accent**:
   - White text on bright `--fs-accent` (`#14b8a6`) is banned. Use `.fs-btn-primary` or `var(--fs-accent-text)` (dark `--fs-ink` on bright teal; white only on light-mode dark teal `>= 4.5:1` verified by `tokens.js --check`).
4. **Direct Usage of `var(--fs-accent)` in Page CSS**:
   - `var(--fs-accent)` cannot be referenced directly in page CSS files. Use primitive utility classes (`.fs-btn-primary`, etc.) from `theme.css`.
5. **Colour-Bearing Inline Styles in JSX**:
   - `style={{ color: ... }}`, `style={{ background: ... }}` are banned in `.js`/`.jsx` files.
6. **Raw Hex Literals in JS**:
   - `#14b8a6` and raw hex colors are banned across `.js`/`.jsx` files outside theme files.
7. **Deleting `data-testid` or `aria-label`**:
   - Existing test IDs and accessibility labels must be preserved (Invariant I5).

---

## 4. Local Verification & Baseline Architecture (A5-Local, D21)

- **Baseline Storage**: Visual regression baselines live in a separate local git repo (`D:\Projects\FinStat-visual-baselines`) linked via Windows directory junction:
  ```cmd
  cmd /c mklink /J frontend\tests\visual\baseline D:\Projects\FinStat-visual-baselines
  ```
- **App Repo Untracked**: `frontend/tests/visual/baseline/` is `.gitignore`'d in the app repo. Zero baseline PNGs are tracked in `main`.
- **Manifest Integrity**: `verify-baseline-manifest.js` enforces that all 334 images have $\ge 1000$ bytes, non-1x1 dimensions, and match SHA-256 hashes in `manifest.json`.

---

## Multi-theme door-preservation (D22)

Multi-theme (T2 user-selectable accents, T3 light/dark/high-contrast) is deferred to a post-Phase-14 initiative. The plan preserves the door through four constraints. **Do not close the door without a recorded plan amendment.**

1. **`tokens.css` scoped blocks.** `tokens.js --write` emits `:root[data-fs-theme="dark"] { ... }`, not flat `:root { ... }`. Adding a new theme is a generator addition (new block), not a selector rewrite. If you find flat `:root` in `tokens.css`, the generator has regressed — fix `tokens.js`, regenerate, never hand-edit `tokens.css`.

2. **Attribute-existence CSS selectors.** Any CSS rule that gates on theme uses `[data-fs-theme]` (existence) — e.g. `html[data-fs-theme] body { ... }`. The value-specific form `[data-fs-theme="dark"]` is used **only** inside `tokens.css` to scope a theme's token block. Everywhere else (theme.css, theme-components.css, index.css, page CSS), use the existence form. Reason: `[data-fs-theme="dark"]` stops matching when the attribute value changes; the page falls back to unstyled defaults.

3. **Theme-aware chart palette.** `chartTheme.js` exports `getChartPalette()` reading `--fs-chart-grey-1..4` and `--fs-positive|negative|warning` via `getComputedStyle(document.documentElement)` at chart render time. No hardcoded palette in the returned function. Test-mode fallback (`process.env.NODE_ENV === 'test'` or `window.__VISUAL_TEST__`) returns dark-theme constants so jsdom tests pass. The ESLint override in `.eslintrc.json` still bans `#14b8a6` inside `chartTheme.js` — accent must never be a chart series.

4. **Phase 12 preserves the attribute.** Cleanup deletes the allowlist conditional (the logic that decided *whether* to apply the theme attribute). The attribute itself (`<html data-fs-theme="dark">`) stays applied on every route. Deleting the attribute entirely would require re-adding the application path when T2/T3 launches.

**Cost of violation:** generator rewrite, ~50-file specificity audit, `chartTheme.js` refactor plus 5 chart re-verifications, attribute-path re-addition — estimated 2–3 phases of rework when a future multi-theme initiative launches. Violations are caught at walkthrough and reject the PR.

---

## 5. Documentation Map & Next Development Phases Governance

### 5.1 Documentation Layout (`docs/`)

Start at [`docs/README.md`](docs/README.md) before planning any work:
- **Living Reference**: `docs/ai-context/` (invariants, safe-change workflow, module index), `docs/architecture/` (15 system specs), `docs/modules/` (23 subsystem specs), `docs/operations/` (`DISASTER_RECOVERY.md`).
- **Completed Overhaul Archives (read-only history)**:
  - `docs/archive/01-audit-remediation/` — Overhaul #1 (Audit & Remediation Phases 0–8C, closure report & handover).
  - `docs/archive/02-ui-dark-graphite/` — Overhaul #2 (Dark Graphite UI Phases 1A–14A, `UI-UX-PLAN.md`, reference frames, per-phase plans/walkthroughs).
- **Upcoming & Active Plans**:
  - `docs/plans/01-multi-theme-expansion/` — Light, Blue Glass Metamorph, and Green Glass Metamorph themes.
  - `docs/plans/02-app-audit-v2/` — Second comprehensive full-stack application audit & improvement roadmap.

### 5.2 General Instructions for Next Development Phases

1. **Preserve All Verified Invariants**:
   - Backend: pure domain services (`backend/services/`), thin Express controllers with Zod validation, integer-piastre storage for EGP amounts, atomic multi-tenant scoping (`404` on cross-tenant IDOR), ACID replica-set transactions for multi-document financial mutations, and viewer-role mutation blocks (`req.canModify`).
   - Frontend: `DashboardSummary.js` coordinator $\le 120$ lines, `data-testid` and `aria-label` preservation (Invariant I5), D19 compact-expand mobile cards at $\le 768\text{px}$ (`0px` horizontal page overflow at `390px`), and zero calculation regressions (`calculations.spec.js`).
2. **Multi-Theme & Glassmorphism Governance (`01-multi-theme-expansion`)**:
   - New themes (`light`, `blue-glass`, `green-glass`) must be defined in `frontend/src/styles/tokens.json` and generated into scoped `:root[data-fs-theme="<name>"]` blocks via `frontend/scripts/tokens.js`.
   - Section 3's ban on `backdrop-filter`, gradients, and arbitrary shadows remains enforced across all page CSS and flat themes (`dark`, `light`). Introducing glassmorphism for `blue-glass` and `green-glass` requires a recorded plan amendment + scoped `.stylelintrc.json` exception limited strictly to dedicated theme definition stylesheets, paired with `@media (prefers-reduced-transparency: reduce)` / `@media (forced-colors: active)` opaque fallbacks and automated WCAG 2.1 AA contrast verification in `tokens.js`.
3. **Audit v2 Discipline (`02-app-audit-v2`)**:
   - Every finding must cite exact source files/lines and be verified against the current codebase (no assumptions from Audit v1). Store all audit artifacts under `docs/plans/02-app-audit-v2/`.
4. **Branching, Verification & Changelog Hygiene**:
   - Work on `phase-*` branches so GitHub Actions CI triggers automatically.
   - Locally, prefer `npx jest --runInBand <touched-suites>`, `npx eslint`, `npx stylelint`, `node frontend/scripts/tokens.js --check`, `npm start`, and Playwright PR-subset runs (respecting workstation memory limits; rely on CI for full production builds).
   - Update root [`CHANGELOG.md`](CHANGELOG.md) under `## [Unreleased]` (newest entries first) as part of every completed sub-phase.


