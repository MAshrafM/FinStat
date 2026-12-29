# FinStat Multi-Theme Expansion — Master Action Plan

> **Document Version**: `v1.8` (**LOCKED** — All `B1`–`B25` & `S1`–`S70` Closed; see [REVISION-HISTORY.md](./REVISION-HISTORY.md))  
> **Created**: 2026-12-02 | **Locked**: 2026-12-02  
> **Status**: `locked` (Ready for Phase MT-1 — Interactive HTML Mockup & Taste Review)  
> **Predecessor**: [UI-UX-PLAN.md](../../archive/02-ui-dark-graphite/UI-UX-PLAN.md) (Phases 1A–14A, Closed `7517843`)  
> **Brand Anchor**: FinStat Teal (`#14b8a6` dark / contrast-calibrated teal light) preserved across **all 4 themes**  
> **Scope**: Frontend UI Only — Zero backend schema/API changes (`localStorage` theme persistence)

---

## 0. How to Use This Document

This plan is the single authoritative contract for expanding FinStat from a single theme (`dark` — Dark Graphite) to **four user-selectable themes** (`dark`, `light`, `blue-glass`, `green-glass`). It mirrors the governance rigor of `UI-UX-PLAN.md` while streamlining visual verification and retiring Dark-Graphite-only anti-slop restrictions.

### Revision Workflow
- This document undergoes revisions (`v1.0` → `v1.1` → … → `vN.0 [LOCKED]`) before implementation begins.
- Every review round, blocker (`B1`–`BN`), and smaller gap (`S1`–`SN`) is tracked to closure in **Appendix A — Revision History & Review Disposition**.
- **Hard Rule**: Zero production React/CSS files are edited until:
  1. This plan reaches `LOCKED` status, **and**
  2. **Phase MT-1 (Interactive HTML Mockup & Taste Review)** is visually reviewed, edited, and signed off by the user.

### Status Vocabulary
- `draft` — Document under active revision; no code changes allowed.
- `locked` — Action plan signed off and frozen for phased execution (amendments require a recorded entry in `REVISION-HISTORY.md`).
- `planned` — Sub-phase scoped and approved; not yet started.
- `in progress` — Active branch (`phase-mt-*`) open.
- `taste-review` — Interactive preview or phase build ready for user visual sign-off.
- `done` — All exit gates passed, walkthrough recorded, merged to `main`, `CHANGELOG.md` updated.
- `blocked` — Waiting on a recorded decision or dependency.

---

## 1. Purpose, Problem & Success Criteria

### 1.1 Problem Statement
Overhaul #2 successfully unified all 65 FinStat routes into a crisp, accessible **Dark Graphite** design system while preserving the multi-theme architectural door (**D22**). However, users currently have no way to switch between light daylight viewing and expressive glassmorphism themes, and Overhaul #2's single-theme anti-slop linter rules (`backdrop-filter`, gradients, `rgba`, shadows) block glassmorphic surfaces.

### 1.2 Measurable Outcomes

| ID | Outcome | Target | Verification Method |
| :---: | :--- | :--- | :--- |
| **M1** | All 4 themes ship cleanly | `dark`, `light`, `blue-glass`, `green-glass` selectable in `/settings` via native radio cards | Manual + Jest `ThemeContext` & `SettingsPage` tests |
| **M2** | Brand Teal continuity | Interactive accent across all 4 themes uses FinStat Teal (contrast-calibrated per theme) | `tokens.json` + `tokens.js --check` |
| **M3** | WCAG 2.1 AA contrast compliance | ≥ 4.5:1 normal text (≥ **4.8:1** on glass surfaces to absorb blur averaging), ≥ 3.0:1 UI controls/focus rings/interactive borders & chart greys across **all 4 themes** (composited over **both min and max gradient stops**) | **Authoritative**: `tokens.js --check` multi-stop composited math; **Supplemental**: Playwright `axe-core` |
| **M4** | Zero Dark Graphite regression | `dark` theme remains pixel-identical to Overhaul #2 Phase 14A | Canary visual diff (0 diff on `dark`) |
| **M5** | Zero Flash of Wrong Theme (FOWT) & CSP-safe bootstrap | `:root` verbatim dark baseline + same-origin external blocking `public/theme-bootstrap.js` (preceding CRA CSS `<link>`, generated/verified `window.__FS_THEME_MAP__` for IDs + `<meta name="theme-color">`) | `tokens.js --check` + Playwright reload & origin check |
| **M6** | Zero-stale-frame Chart.js reactivity | `setTheme()` & `storage` handler validate and write `dataset.fsTheme` imperatively *before* React `setState`; child `useChartTheme(chartRef, applyTheme)` runs `useLayoutEffect([theme])` + `chart.update('none')` synchronously before paint (no `key={theme}` remount) | Jest regression test + manual verification on `/dashboard` & `/portfolio` |
| **M7** | Mobile D19, overflow & glass perf | `0px` horizontal page overflow at `390px` across all 4 themes; **headless smoke proxy**: simultaneous visible `backdrop-filter` layers on `/dashboard` at `390px` ≤ `8` AND 0 `longtask` > 100 ms over 5 s scroll at `4x` CDP CPU throttle; **real-device pass/fail**: developer-judged smooth scroll with no visible dropped-frame stutter during a 5 s `/dashboard` scroll on a mid-tier Android/iOS device, with a short screen recording attached to the MT-5A walkthrough | Canary Playwright check + MT-5A headless smoke proxy + recorded real-device spot-check |
| **M8** | Accessibility fallbacks | Glass themes degrade gracefully under `prefers-reduced-transparency: reduce` (Chromium CDP `Emulation.setEmulatedMedia`), `forced-colors: active`, and `prefers-reduced-motion: reduce` | Playwright CDP/emulated media check + CSS audit |
| **M9** | Fast verification cycle | Per-phase visual check completes in **< 60 seconds per theme** (14 canary PNGs/theme = `6 routes × 2 widths [1440, 390]` + `2 overlay states at 1440px only`; ~2.5 min for all 4 themes in MT-5A) | Timed Playwright `canary` project run |

### 1.3 Qualitative Validation (Taste Checkpoints)
- **Taste Checkpoint #1 (Phase MT-1 — Upfront Mockup)**: User inspects the interactive 4-theme HTML showcase (including **Variant A: Deep Dark-Tinted Glass** vs **Variant B: Lighter Frosted Glass** for both Blue and Green Glass Metamorph) across Dashboard, Dense Table, and Form frames, requests edits, and approves the final visual direction before any app code is touched.
- **Taste Checkpoint #2 (Phase MT-3A)**: User approves live **Light** theme inside the running app.
- **Taste Checkpoint #3 (Phase MT-4A)**: User approves live **Blue Glass Metamorph** theme inside the running app.
- **Taste Checkpoint #4 (Phase MT-4B)**: User approves live **Green Glass Metamorph** theme inside the running app.

### 1.4 Non-Goals
- No backend database schema changes or API endpoints (`localStorage` persistence only).
- No Navbar or Landing Page theme switcher widgets (`/settings` only).
- No `prefers-color-scheme` / "System" auto-theme option (explicitly deferred in §13).
- No custom user color-picker, custom wallpaper uploader, or per-widget opacity sliders.
- No redesign of page layouts, information architecture, or financial calculations.
- No RTL/Arabic localization or print stylesheet overhaul (deferred to Audit v2).

---

## 2. Scope & Hard Invariants

Every phase must uphold these non-negotiable invariants:

| ID | Invariant | Enforcement |
| :---: | :--- | :--- |
| **MT-I1** | **Dark Graphite Immutability & Pre-JS Baseline**: `:root, :root[data-fs-theme="dark"]` emits the verbatim Dark Graphite baseline so pre-JS / no-JS renders never lack tokens, and `dark` rendered UI remains pixel-identical. | `tokens.js --check` + Canary visual diff on `dark` |
| **MT-I2** | **Brand Teal Continuity & Accent Text Contrast**: FinStat Teal remains the primary interactive accent across all 4 themes, and `--fs-accent-text` on `--fs-accent` must always satisfy ≥ 4.5:1 WCAG AA (dark `#0d0e10` on bright `#14b8a6`; `#ffffff` only on light-mode dark teal ≥ 4.5:1). | `tokens.json` + `tokens.js --check` |
| **MT-I3** | **D22 Selector Discipline**: All page and component CSS files continue using attribute-existence selectors (`html[data-fs-theme]`). Value-specific selectors (`[data-fs-theme="light"]`, `[data-fs-theme="blue-glass"]`, `[data-fs-theme="green-glass"]`) are allowed **only** in `tokens.css` and `themes-glass.css`. | Automated grep check in §7.1 |
| **MT-I4** | **Color & Specificity Hygiene in Page CSS**: Dark-only anti-slop bans (`backdrop-filter`, gradients, `rgba`, shadows) are retired per `MT-D2`, but page CSS files must still use CSS custom properties for colors (never raw hex literals or named colors) and never use `!important`. Glassmorphism styling lives in `themes-glass.css` by architecture convention. | `.stylelintrc.json` (`color-no-hex`, `color-named: never`, `declaration-no-important`) + `lint-tones.js` |
| **MT-I5** | **Test-ID & Accessibility Preservation**: Zero deletions of existing `data-testid` or `aria-label` attributes. | `node frontend/scripts/testid-guard.js` |
| **MT-I6** | **Calculation Parity**: Zero regressions across all 8 financial calculation domains. | `npx jest --runInBand tests/calculations.spec.js` |
| **MT-I7** | **Zero Backend Modifications**: No files under `backend/` are modified in this initiative. | `git diff --name-only origin/main -- backend/` = empty |
| **MT-I8** | **Glass Accessibility & Browser Fallbacks**: Every glass surface includes `-webkit-backdrop-filter` alongside `backdrop-filter`, plus high-contrast opaque fallbacks under `@media (prefers-reduced-transparency: reduce)`, `@media (forced-colors: active)`, and `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))`. | CSS audit + Playwright emulated/CDP media checks |
| **MT-I9** | **CSP-Safe Bootstrap**: Pre-paint theme initialization uses an external same-origin blocking script (`public/theme-bootstrap.js`), never an inline `<script>` requiring `'unsafe-inline'`. | Static HTML audit in `public/index.html` |

*(Note: The inherited `DashboardSummary.js ≤ 120 lines` cap from Overhaul #1/2 remains enforced by `AGENTS.md` §5.2 and is intentionally omitted here as unrelated to multi-theme work.)*

---

## 3. Release & Rollout Strategy

### 3.1 Progressive Theme Activation
- **Default Theme**: `dark` (Dark Graphite) remains the default for first-time visitors and tests when `localStorage.getItem('fs-theme')` is unset or invalid.
- **Incremental Unlock**:
  1. Phase MT-1 builds and signs off static HTML mocks (zero production impact).
  2. Phase MT-2A updates linters, path-filtered CI (`ci.yml`), `tokens.json` v2, and `tokens.js` (zero visual change).
  3. Phase MT-2B ships `theme-bootstrap.js`, `ThemeContext`, native-radio `/settings` Theme Selector, and synchronous Chart.js reactivity.
  4. Phases MT-3A, MT-4A, MT-4B land each theme cleanly with its own Taste Checkpoint.
- **Rollback**: Follow the strict reverse-dependency rollback sequence in §14.3. Invalid `localStorage` values automatically fall back to `dark`.

---

## 4. Design & Accessibility Contract

### 4.1 Multi-Theme Token Architecture (`tokens.json` v2 → `tokens.css`)
`frontend/src/styles/tokens.json` evolves from a flat single-theme object to a structured multi-theme schema:
- **`shared`**: Theme-invariant tokens (typography scale, font families, radii `4/6/8/999px`, motion durations/easings, z-index scale, breakpoints, border width).
- **`themes.dark`**: Emitted as `:root, :root[data-fs-theme="dark"] { ... }` (closes **B1**: guarantees pre-JS / no-JS state is never tokenless, while preserving D22 scoped blocks). Verbatim copy of existing Dark Graphite tokens (`--fs-color-scheme: dark`, `--fs-glass-blur: none`, `--fs-canvas-backdrop: none`).
- **`themes.light`**: Emitted as `:root[data-fs-theme="light"] { ... }`. Flat daylight tokens (`--fs-color-scheme: light`, crisp neutral canvas `#f4f6f8` / `#ffffff` cards, high-contrast ink `#111827`, calibrated FinStat Teal accent `#0f766e` with verified ≥ 4.5:1 button contrast, light-calibrated semantic tones, focus ring, and Chart.js greys).
- **`themes.blue-glass`**: Emitted as `:root[data-fs-theme="blue-glass"] { ... }`. Blue Glass Metamorph tokens (exact palette & intensity — Deep Dark-Tinted vs Lighter Frosted — locked in **Phase MT-1 Taste Review**), incorporating FinStat Teal accent, translucent glass surface tokens, specular highlight borders, ambient sapphire/teal metamorphic canvas gradient, and glass elevation shadow.
- **`themes.green-glass`**: Emitted as `:root[data-fs-theme="green-glass"] { ... }`. Green Glass Metamorph tokens (exact palette & intensity locked in **Phase MT-1 Taste Review**), incorporating FinStat Teal accent, translucent emerald/jade glass surfaces, specular borders, ambient emerald/teal metamorphic canvas gradient, and glass elevation shadow.

> [!IMPORTANT]
> **Contrast Authority Contract**: Automated `axe-core` cannot reliably evaluate contrast over CSS gradients or translucent stacked backgrounds (it reports `incomplete` rather than `violation`). Therefore, **`node frontend/scripts/tokens.js --check` composited contrast math is the authoritative WCAG 2.1 AA contrast gate** for all 4 themes; Playwright `axe-core` in MT-5A is a **supplemental** gate covering ARIA, DOM structure, and opaque surfaces.

### 4.2 New Multi-Theme & Accessibility Token Contract
Every theme defines these tokens inside `tokens.json` → `tokens.css`:

| Token | `dark` | `light` | `blue-glass` / `green-glass` | Automated Check Target (`tokens.js --check`) |
| :--- | :--- | :--- | :--- | :--- |
| `--fs-color-scheme` | `dark` | `light` | `dark` *(or `light` if frosted variant chosen in MT-1)* | Must be `dark` or `light` |
| `--fs-theme-color` | `#0c0d0f` | `#ffffff` | **Opaque 6-digit hex** matching theme chrome (`<meta name="theme-color">`) | Valid opaque 6-digit hex (no `rgba`) |
| `--fs-focus-ring-color` *(authoritative)* / `--fs-focus-ring` *(compound shorthand `3px solid var(--fs-focus-ring-color)`)* | `#f2f3f5` | `#0f766e` *(or `#111827`)* | Theme-calibrated high-contrast ring | **≥ 3.0:1** on `--fs-focus-ring-color` against **both** `--fs-surface` (composited) **and** `--fs-bg` |
| `--fs-canvas-backdrop` | `none` | `none` | Metamorphic ambient radial/linear mesh backdrop (**opaque 6-digit hex stops only**; fails `--check` on unparseable stops; convex blends stay within min/max luminance stops) | `tokens.js` auto-extracts **every hex stop** (min & max luminance) for compositing |
| `--fs-surface-glass` | `var(--fs-surface)` | `var(--fs-surface)` | Translucent `rgba(...)` glass fill | All active text pairs (`--fs-text`, `-2`, `-3`, `--fs-placeholder`, semantic tones; `-4` disabled-only) **≥ 4.8:1** composited over **both min and max gradient stops** |
| `--fs-surface-glass-raised` | `var(--fs-surface-raised)` | `var(--fs-surface-raised)` | Higher-luminance translucent `rgba(...)` fill | All active text pairs **≥ 4.8:1** composited over **both min and max gradient stops** |
| `--fs-glass-blur` | `none` | `none` | `blur(12px) saturate(140%)` *(tuned in MT-1)* | Capped ≤ `16px` for mobile GPU budget (`MT-R2`) |
| `--fs-glass-border-highlight` | `var(--fs-border-control)` | `var(--fs-border-control)` | Specular translucent `rgba(...)` UI edge | **≥ 3.0:1** composited against `--fs-bg` / `--fs-surface-glass` for interactive edges |
| `--fs-glass-fallback-surface` | `var(--fs-surface)` | `var(--fs-surface)` | Opaque fallback for `prefers-reduced-transparency` | All text pairs ≥ **4.5:1** |

### 4.3 Native Controls (`index.css`)
Update `frontend/src/index.css:24-28`:
```css
html[data-fs-theme] {
  color-scheme: var(--fs-color-scheme, dark);
  background-color: var(--fs-bg);
  color: var(--fs-text);
}
```
This guarantees native `<select>`, `<option>`, `<input type="date">`, and scrollbars match Light and Glass themes automatically across all 65 routes.

### 4.4 Chart.js Multi-Theme Reactivity & Palette Quantization (`chartTheme.js`)
- **Zero-Stale-Frame Repaint & Imperative DOM Write Ordering (Closes B6 & B7)**:
  - **Explicitly Rejected**: `key={theme}` remounting (destroys canvas DOM nodes, resets tooltips/hover state, causes visual flicker), `useEffect`/`useMemo`-only repaint (paints one stale frame), and writing `document.documentElement.dataset.fsTheme` inside a parent `ThemeProvider` `useEffect`/`useLayoutEffect` (React runs child layout effects *before* parent effects, which would cause child `getComputedStyle` calls to read the previous theme's CSS values!).
  - **Mandated Ordering**:
    1. `setTheme(next)` (and the cross-tab `storage` event handler) validates `next` against `window.__FS_THEME_MAP__` first, then writes `document.documentElement.dataset.fsTheme = next` and updates `<meta name="theme-color">` **imperatively before calling `setState(next)`**. Cross-tab resolution rule: DOM attribute write is idempotent, last write wins, `setState` may coalesce, and `dataset.fsTheme` is always authoritative.
    2. A shared `useChartTheme(chartRef, applyTheme)` helper runs `useLayoutEffect([theme])` **synchronously before browser paint**, early-returns safely if `!chartRef.current` (e.g., lazy canvas mount or unmounted mid-switch, closes **S32**), reads the already-updated `getChartPalette()`, invokes `applyTheme(chart, palette)` to mutate the live Chart.js instance's `options` & dataset colors in place, and calls `chart.update('none')`.
    3. A dedicated Jest regression test in `chartTheme.test.js` / `ThemeContext.test.js` asserts that a child `useLayoutEffect([theme])` sees the *new* `dataset.fsTheme` and computed token values on the very first pass.
- **Quantified Chart Grey Palette Check (Single Authoritative Metric — S15, B23)**:
  - `tokens.js --check` asserts for every theme:
    1. Every series `--fs-chart-grey-1..4` achieves **≥ 3.0:1** contrast against `--fs-surface` (composited over **both min and max gradient stops** for glass themes).
    2. Adjacent series pairs (`grey-1` vs `grey-2`, `grey-2` vs `grey-3`, `grey-3` vs `grey-4`) achieve pairwise WCAG contrast ratio **≥ `1.35:1`** (verified on existing `dark` baseline: `1.68:1`, `2.67:1`, `3.52:1`).
- **Brand Teal Rule**: Keep FinStat Teal as an interactive UI accent; chart series continue using theme-calibrated neutral greys + semantic tones (`positive`/`negative`/`warning`).

### 4.5 Governance Amendments & Decisions Register

| ID | Decision | Status | Rationale |
| :---: | :--- | :---: | :--- |
| **MT-D1** | **Brand Teal Across All Themes** | Approved | FinStat Teal is the application's brand identity and remains the interactive accent across `dark`, `light`, `blue-glass`, and `green-glass` (contrast-calibrated per theme). |
| **MT-D2** | **Retire Dark-Only Anti-Slop Bans & Allow Glassmorphism** | Approved | Overhaul #2's bans on `backdrop-filter`, `gradient(`, `rgba/hsla`, and custom `box-shadow` were specific to Dark Graphite. `.stylelintrc.json` and `AGENTS.md` are amended to allow glassmorphism cleanly while retaining `color-no-hex`, `declaration-no-important`, `lint-tones.js`, and `tokens.js --check`. |
| **MT-D3** | **`localStorage` Theme Persistence (`fs-theme`) + External Bootstrap** | Approved | Pure frontend persistence with zero backend/schema changes; external blocking `public/theme-bootstrap.js` eliminates FOWT and stays 100% CSP `script-src 'self'` compliant (closes **B2**). |
| **MT-D4** | **Settings-Only Native-Radio Theme Switcher (`/settings`)** | Approved | Keeps Navbar and Landing Page clean; `/settings` hosts an accessible `<fieldset>` + `<legend>` + native `<input type="radio">` 4-card theme picker (closes **B5**). |
| **MT-D5** | **Upfront Mockup Taste Review (Phase MT-1)** | Approved | Interactive HTML mocks comparing both **Deep Dark-Tinted Glass** and **Lighter Frosted Glass** variants (plus Dark & Light) are reviewed and edited before touching app code. |
| **MT-D6** | **Smart 3-Tier Verification (Retire 334-PNG Sweep)** | Approved | Intentionally retire the legacy 334-PNG full-screenshot sweep in favor of: (1) 2-second `tokens.js --check` authoritative multi-stop contrast math, (2) 14-PNG/theme Canary Playwright check (`6×2 + 2 overlays at 1440px`, ~45 s/theme), and (3) 65-route × 4-theme headless `axe-core` & `390px` overflow sweep in MT-5A. |
| **MT-D7** | **Path-Filtered `backend-tests` Job in `.github/workflows/ci.yml`** | Approved | Keep `backend-tests` permanently in `deploy-production.needs`, but add a `dorny/paths-filter` (or `git diff`) check so `backend-tests` exits in ~2 seconds as a green no-op when `backend/**` has zero changes, and automatically runs full MongoDB tests if any backend file is touched (closes **B3**). |
| **MT-D8** | **Glass & Metamorph Theme Winners** | Approved | **Taste Checkpoint #1 Signed Off (2026-12-02)**: `light` uses colored chart series; `blue-glass` = **Variant A (Deep)** with opaque surfaces over sapphire/teal radial backdrop (`color-scheme: dark`); `green-glass` = **Variant B (Frosted)** with opaque mint-tinted surfaces over mint/emerald radial backdrop (`color-scheme: light`). |
| **MT-D9** | **`:root` Verbatim Dark Baseline (`tokens.css`)** | Approved | Emit `:root, :root[data-fs-theme="dark"]` in `tokens.css` so pre-JS / no-JS renders always have full Dark Graphite tokens while preserving scoped `[data-fs-theme="<id>"]` blocks for all themes (closes **B1**). |

---

## 5. Theme & Route Coverage Matrix

Because all 65 rendering routes already consume CSS variables via `html[data-fs-theme]` (verified in Phase 12A), every route inherits new themes automatically through the token layer. Special surfaces that require explicit verification across all 4 themes:

| Surface Category | Representative Canary Route(s) | What Must Be Verified Across All 4 Themes |
| :--- | :--- | :--- |
| **Dashboard & Charts** | `/dashboard` | KPI tiles, Chart.js doughnut/bar contrast & synchronous `useLayoutEffect` repaint, glass surface blur over ambient backdrop, mobile `390px` visible `backdrop-filter` count ≤ `8` & 0 `longtask` > 100 ms (`4x` CPU throttle smoke) |
| **Dense Tables & Mobile Cards** | `/expenditures` | Zebra/hover row contrast, sticky headers, neutral category chips, D19 mobile cards at `390px` |
| **Complex Forms & Native Controls** | `/salary/paychecks/new` | Input/select borders (≥ 3:1), `--fs-focus-ring` (≥ 3:1), native `<select>`/`<input type="date">` `color-scheme`, inline validation errors |
| **Progress Meters, Badges & Modals** | `/credit-cards` | `<progress>` utilization bars (30/70 thresholds), modal scrim & glass dialog legibility, `<Badge>` & `<Delta>` contrast |
| **Theme Switcher & Native Radios** | `/settings` | 4-card `<fieldset>`/`<input type="radio">` picker, keyboard arrow navigation, active teal indicator, `<meta name="theme-color">` update |
| **Unauthenticated Auth Gate** | `/landing` | Saved `localStorage` theme applies pre-paint on unauthenticated context, 2FA card contrast, error badge legibility |
| **Global Overlays** | All routes | `Navbar`, `Sidebar`, `AccountSwitcher` banner, `Toast`, `UndoToast`, `ConfirmModal`, `ViewOnlyBanner`, `ErrorBoundary` |

---

## 6. Multi-Phase Execution Plan

### 6.1 Phase Board

| Sub-Phase | Name | Size | Branch Name | Key Deliverables | Taste Checkpoint | Status |
| :---: | :--- | :---: | :--- | :--- | :---: | :---: |
| **MT-1** | **Interactive HTML Mockup & Taste Review** | **M** | `phase-mt-1-mockups` | Static 4-theme showcase (`docs/plans/01-multi-theme-expansion/reference/`) with Dashboard, Dense Table, Form frames + **Variant A (Deep Glass)** vs **Variant B (Lighter Frosted Glass)** toggle + `390px` & reduced-transparency preview | **#1 (Signed Off)** | `done` |
| **MT-2A** | **Governance, Linter, Token CLI, Canary Harness & Path-Filtered CI** | **M** | `phase-mt-2a-governance` | Multi-theme `tokens.json` v2 (`:root` dark baseline + verbatim MT-1 mock diff check) + `tokens.js` (4-theme generator, multi-stop composited contrast, focus-ring & chart ≥ 1.35:1 checks), CDP spike, amend `.stylelintrc.json` & `AGENTS.md`, step-level path-filtered `backend-tests` in `ci.yml`, `index.css` `--fs-color-scheme`, add Playwright `canary` project (`dark` 14 PNGs incl. 2 overlays) | — | `done` |
| **MT-2B** | **Theme Engine, Anti-FOWT & Settings Switcher** | **M** | `phase-mt-2b-engine` | External `public/theme-bootstrap.js` (`window.__FS_THEME_MAP__` `{ id: themeColor }` preceding CRA CSS `<link>` + `<meta name="theme-color">` default `#0c0d0f`), `ThemeContext.js` (lazy `localStorage` write, imperative DOM write before `setState`), `/settings` native-radio 4-card picker (`data-testid="theme-picker"` / `theme-option-${id}`), `useChartTheme(chartRef, applyTheme)`, unit + `jest-axe` tests | — | `done` |
| **MT-3A** | **Light Theme Rollout** | **S** | `phase-mt-3a-light` | Finalize `:root[data-fs-theme="light"]` tokens (token-only `theme.css` adjustments), expand Playwright `canary` project to create `light` baselines (14 PNGs) + `axe-core` | **#2 (Signed Off)** | `done` |
| **MT-4A** | **Blue Glass Metamorph Rollout** | **M** | `phase-mt-4a-blue-glass` | Author `:root[data-fs-theme="blue-glass"]` tokens + `themes-glass.css` (ambient sapphire/teal backdrop, translucent cards, specular borders, `prefers-reduced-transparency` / `forced-colors` fallbacks), Canary Playwright + `axe-core` + CDP reduced-transparency check | **#3 (Signed Off)** | `done` |
| **MT-4B** | **Green Glass Metamorph Rollout** | **S** | `phase-mt-4b-green-glass` | Author `:root[data-fs-theme="green-glass"]` tokens + emerald/jade metamorphic backdrop in `themes-glass.css`, verify shared glass rules + fallbacks, Canary Playwright + `axe-core` + CDP reduced-transparency check | **#4 (Signed Off)** | `done` |
| **MT-5A** | **Final QA Matrix, Accessibility & Perf Sweep** | **M** | `phase-mt-5a-qa` | Headless `axe-core` + `390px` overflow sweep across 65 routes × 4 themes (seeded Playwright fixtures + unauthenticated `/landing` context), CDP/emulated media-fallback checks, `/dashboard` `390px` headless smoke proxy (≤ 8 `backdrop-filter` layers, 0 `longtask` > 100 ms at `4x` CPU throttle) + `ComprehensiveReport.css` `390px` overflow fix, `81/81` canary confirmation (manual real-phone/WebKit spot-check noted in walkthrough) | — | `done` |
| **MT-6A** | **Sign-Off & Documentation Sync** | **S** | `phase-mt-6a-signoff` | Update `docs/architecture/05-frontend-documentation.md` (§8 Multi-Theme), `docs/README.md`, `docs/plans/README.md`, `CHANGELOG.md`, §12 Retrospective, and archive readiness | **Final Sign-Off** | `done` |

*(Effort Sizing: **S** = 1 focused session, **M** = 2–3 sessions, **L** = 4+ sessions.)*

### 6.2 Dependency Graph

```mermaid
flowchart LR
    MT1["MT-1: HTML Mockups & Taste Check #1 (M)"] --> MT2A["MT-2A: Governance, tokens.js v2 & CI Filter (M)"]
    MT2A --> MT2B["MT-2B: Bootstrap, ThemeContext, Radios & Charts (M)"]
    MT2B --> MT3A["MT-3A: Light Theme (S, Taste #2)"]
    MT3A --> MT4A["MT-4A: Blue Glass Metamorph (M, Taste #3)"]
    MT4A --> MT4B["MT-4B: Green Glass Metamorph (S, Taste #4)"]
    MT4B --> MT5A["MT-5A: Final QA, A11y & Glass Perf (M)"]
    MT5A --> MT6A["MT-6A: Sign-Off & Docs Sync (S)"]
```

### 6.3 Phase Details

#### Phase MT-1 — Interactive HTML Mockup & Taste Review *(Upfront — Zero App Code)*
- **Files**:
  - `docs/plans/01-multi-theme-expansion/reference/theme-showcase.html` (standalone, zero-build interactive preview openable directly in any browser)
  - `docs/plans/01-multi-theme-expansion/reference/mock-tokens.css`
- **Features of the Mockup**:
  - Live switcher across **6 preview modes**:
    1. `Dark Graphite` *(current baseline)*
    2. `Light`
    3. `Blue Glass — Variant A (Deep Dark-Tinted)`
    4. `Blue Glass — Variant B (Lighter Frosted)`
    5. `Green Glass — Variant A (Deep Dark-Tinted)`
    6. `Green Glass — Variant B (Lighter Frosted)`
  - Renders all **3 canonical FinStat surfaces**:
    - **Dashboard**: Top navbar + sidebar chrome, 4 KPI tiles, ranked allocation bar, budget progress bar, primary Teal CTA.
    - **Dense Table**: Expenditures ledger rows, neutral category chips, `<Delta>` badges, filter toolbar, and a `390px` mobile card preview toggle.
    - **Form**: Paycheck/transaction stacked field card with inputs, native `<select>`, `<input type="date">`, inline validation error, and Teal primary + neutral secondary actions.
  - Built-in **"Reduced Transparency" toggle** to preview opaque fallbacks for glass themes.
  - **Opaque 6-Digit Hex Stops Rule**: `mock-tokens.css` must define `--fs-canvas-backdrop` using **opaque 6-digit hex stops only** from the start so the MT-2A verbatim handoff into `tokens.json` passes `tokens.js --check` without post-approval palette edits.
- **Exit Gate**: User reviews the mockups, requests any color/opacity/blur/teal adjustments, selects **Variant A vs Variant B** for the glass themes (`MT-D8`) — explicitly deciding whether a chosen Frosted variant uses `light` or `dark` `color-scheme` (`S38`) — and signs off **Taste Checkpoint #1**.

#### Phase MT-2A — Governance, Linter, Token CLI, Canary Harness & Path-Filtered CI
- **Mock → `tokens.json` Verbatim Handoff Check**: Copy the locked MT-1 `mock-tokens.css` palette values verbatim into `frontend/src/styles/tokens.json` (v2 schema) and include a one-time side-by-side diff table in the MT-2A walkthrough proving zero drift between approved mockups and `tokens.json`.
- **CDP `prefers-reduced-transparency` Verification Spike (Closes B17)**: Run a quick Playwright test against the pinned Chromium binary executing CDP `Emulation.setEmulatedMedia({ features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })` and asserting the positive control `window.matchMedia('(prefers-reduced-transparency: reduce)').matches === true`. Record the result in the MT-2A walkthrough: if supported, MT-4A/4B/5A use CDP directly; if unsupported on the pinned Chromium build, MT-4A/4B/5A use a test-harness-only `[data-fs-reduced-transparency="true"]` selector that shares the exact same CSS declarations as the `@media (prefers-reduced-transparency: reduce)` block in `themes-glass.css` (preventing drift), plus static CSS audit & manual DevTools check.
- Extend `frontend/scripts/tokens.js`:
  - `--write`:
    1. Emit `:root, :root[data-fs-theme="dark"] { ... }` (verbatim baseline, closes **B1**) plus static `--fs-swatch-<id>-bg` / `--fs-swatch-<id>-surface` tokens in `:root`, followed by `:root[data-fs-theme="light"]`, `:root[data-fs-theme="blue-glass"]`, and `:root[data-fs-theme="green-glass"]` into `frontend/src/styles/tokens.css`.
    2. Emit `frontend/src/styles/themeManifest.generated.js` exporting `THEME_MAP` (`{ [id]: themeColor }`) and `THEME_IDS` directly from `tokens.json` (closes **B15, S28**).
    3. Update the sentinel block (`/* fs-theme-map:start */` … `/* fs-theme-map:end */`) inside `frontend/public/theme-bootstrap.js` when that file exists (skipped cleanly in MT-2A before MT-2B creates it, closes **S28, S29**).
  - `--check`:
    - Scheme-agnostic (zero dark-only assumptions): evaluates whichever `color-scheme` (`dark` or `light`) MT-1 locks for each theme.
    - Verify `tokens.css` and `themeManifest.generated.js` match `tokens.json` verbatim.
    - Auto-extract **every hex stop** from `--fs-canvas-backdrop`, composite glass `rgba` surfaces over **both min and max luminance stops**, and assert normal text **≥ `4.5:1`** on flat themes and **≥ `4.8:1`** on glass themes (blur safety margin, closes **B18**).
    - Assert `--fs-focus-ring-color` ≥ `3.0:1` against **both** `--fs-surface` (composited) and `--fs-bg`.
    - Assert `--fs-glass-border-highlight` / `--fs-border-control` ≥ `3.0:1` composited on interactive edges.
    - Assert `--fs-chart-grey-1..4` ≥ `3.0:1` against `--fs-surface` **and** adjacent pairwise contrast ratio **≥ `1.35:1`** (single authoritative metric, closes **S15**).
    - Assert **symmetric verbatim per-theme-ID hex parity** (exact same key set in both directions, no missing or extra keys, exact opaque 6-digit `--fs-theme-color` hex per ID) AND fail loudly if `/* fs-theme-map:start */` / `end` sentinels in `public/theme-bootstrap.js` are missing or duplicated (skipped cleanly in MT-2A before creation, closes **B12, S29, S33, S35**).
- **Canary Harness Bootstrap (Closes B10, B19, B22)**: Add Playwright `canary` project in `frontend/playwright.config.js` and create `frontend/tests/visual/canary-themes.spec.js` running `6 routes × 2 widths (1440px, 390px)` **plus `2 overlay states at 1440px only`** (open `<ConfirmModal>` on `/credit-cards` + visible `<Toast>` on `/expenditures` = **14 PNGs/theme**) on `dark` first. Confirm in MT-2A that the `/expenditures` Toast trigger exists under the seeded mocks (fallback: if no Toast fires on `/expenditures` under current mocks, select another seeded non-`/settings` route where a Toast is reachable and record it in the MT-2A walkthrough so the 14-PNG contract stays invariant), uses a stable Toast `data-testid` (not generic `[role="status"]`), and pauses auto-dismiss timers via Playwright `page.clock.install()` / `page.clock.pauseAt()`.
- Amend `frontend/.stylelintrc.json` per **MT-D2**: remove Dark-only bans on `backdrop-filter`, `-webkit-backdrop-filter`, `gradient(`, `rgb/rgba/hsl/hsla`, and custom `box-shadow`, while keeping `color-no-hex`, `declaration-no-important`, and `color-named: never` active across page CSS.
- Update `frontend/scripts/lint-tones.js` to recognize `themes-glass.css` and parse v2 `tokens.json`.
- Update `frontend/src/index.css` to use `color-scheme: var(--fs-color-scheme, dark);`.
- Update `.github/workflows/ci.yml` per **MT-D7** (closes **B3, S44**): keep `backend-tests` permanently in `deploy-production.needs` and always run the job itself (status = `success`), gating its internal MongoDB/Jest **steps** with `if: steps.filter.outputs.backend == 'true'` via `dorny/paths-filter@v3` on `backend/**` (never job-level `if:`, which would skip `deploy-production`!).
- Update `AGENTS.md` to record Decision `MT-D2` (glassmorphism allowance) and `MT-D9` (`:root` dark baseline).
- **Exit Gate**: `node frontend/scripts/tokens.js --check` passes for all themes; `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js` pass with 0 violations; CDP reduced-transparency spike recorded; `canary-themes.spec.js` (`dark`, 14 PNGs) passes at 0 diff.

#### Phase MT-2B — Theme Engine, Anti-FOWT & Settings Switcher
- **CSP-Safe External Bootstrap & Theme-Color Meta (Closes B2, B12, S12, S17, S22, S25, S31, S36)**:
  - Update `<meta name="theme-color" content="#0c0d0f" />` in `frontend/public/index.html` (currently `#000000` at line 7) so the dark chrome color is present before JS executes.
  - Create `frontend/public/theme-bootstrap.js` placed in `frontend/public/index.html` `<head>` **immediately after `<meta name="theme-color">`** (first `<script>`, preceding the CRA-injected `<link rel="stylesheet">` for `main.*.css` so `dataset.fsTheme` exists before CSS matches paint, closes **S25**). `PUBLIC_URL` must remain empty/same-origin — enforced by a Playwright assertion in `canary-themes.spec.js` (`expect(new URL(scriptSrc).origin).toBe(new URL(page.url()).origin)`), failing the MT-2B gate loudly on misconfiguration (closes **S22, S31**).
  - `theme-bootstrap.js` hosts the `tokens.js --write`-managed `window.__FS_THEME_MAP__` sentinel block, reads `localStorage.getItem('fs-theme')` inside `try/catch` (in-memory fallback to `'dark'` if storage is blocked by strict browser cookie/storage policies or sandboxed iframes, closes **S36**), validates against `window.__FS_THEME_MAP__`, sets `document.documentElement.dataset.fsTheme`, and updates `<meta name="theme-color">` synchronously before first paint.
- **ThemeContext with Deterministic Fallback, Imperative DOM Write Ordering & Lazy Persistence (Closes B7, B15, S20, S21, S24, S36, S37)**: Create `frontend/src/context/ThemeContext.js`:
  - Resolves `themeMap = window.__FS_THEME_MAP__ || THEME_MAP` (importing `THEME_MAP` from `frontend/src/styles/themeManifest.generated.js` — zero-duplication deterministic fallback if `theme-bootstrap.js` fails to load, closes **B15**).
  - Exposes `ThemeProvider` & `useTheme()` (`theme`, `setTheme`, `availableThemes` derived from `Object.keys(themeMap)`).
  - **Lazy, safe persistence (`S24, S36`)**: `ThemeProvider` does **not** write `localStorage` on initial mount; `setTheme(next)` wraps `localStorage.setItem('fs-theme', next)` in `try/catch` (falling back gracefully to in-memory state if blocked).
  - **Imperative DOM write ordering (`B7, S20, S21, S37`)**: `setTheme(next)` and the cross-tab `storage` event handler (including `event.key === null` when `localStorage.clear()` is called → reverts to `'dark'`, updates `<meta name="theme-color">`, and does **not** write back to `localStorage` to avoid cross-tab ping-pong) validate `next` against `themeMap` first (early-return if invalid), then write `document.documentElement.dataset.fsTheme = next` and `<meta name="theme-color">` **imperatively BEFORE calling `setState(next)`**. Cross-tab race rule: attribute write is idempotent, last write wins, `setState` may coalesce, and `dataset.fsTheme` is always authoritative.
- Wire `ThemeProvider` in `frontend/src/App.js` (replacing the hardcoded `dataset.fsTheme = 'dark'` `useLayoutEffect`).
- **Accessible Native-Radio Theme Switcher with Static Swatch Tokens (Closes B5, B13, B14, B16, S13)**: Add **Appearance / Theme** section to `frontend/src/pages/profile/SettingsPage.js` (`SettingsPage.css`):
  - Uses native `<fieldset data-testid="theme-picker" className="theme-picker-group">` + `<legend>` + 4 `<label data-testid={`theme-option-${id}`}>` cards wrapping `<input type="radio" name="fsTheme" value={id} aria-describedby={descId} />` (matching `SettingsPage.js:88-100`).
  - **Static Swatch Contract (`B14, B16`)**: Each card's mini preview swatch consumes static `:root` swatch tokens (`var(--fs-swatch-<id>-bg)`, `var(--fs-swatch-<id>-surface)`) generated from MT-1's locked palettes in MT-2A — 100% Stylelint `color-no-hex` compliant and immune to later theme additions, so **existing-theme** `/settings` baselines stay strict **0-diff** after MT-2B's rebaseline (while each newly added theme creates its own baselines in its phase).
  - Native keyboard support: single Tab stop on checked radio, Arrow keys cycle & select immediately, screen readers announce group, label, description, checked state, and position (`1 of 4`..`4 of 4`).
- **Zero-Stale-Frame Chart.js Reactivity (Closes B6, B7, S23, S32, S39)**:
  - Add `useChartTheme(chartRef, applyTheme)` in `frontend/src/styles/chartTheme.js` using `useLayoutEffect([theme])` with an early-return guard when `!chartRef.current`, reading `getChartPalette()`, invoking `applyTheme(chart, palette)`, and calling `chart.update('none')` in place (no `key={theme}` remount).
  - Wire into all chart-bearing pages (verified via automated grep gate in §7.1 gate #5).
- **Exit Gate (Closes B13, B15)**: New `ThemeContext.test.js` (including regression tests asserting: (1) child `useLayoutEffect([theme])` sees updated `dataset.fsTheme` and `getComputedStyle` on the first pass, (2) `window.__FS_THEME_MAP__ = undefined` mounts cleanly from `themeManifest.generated.js`, and (3) blocked `localStorage` + `storage` `key === null` clear), updated `SettingsPage.test.js`, `chartTheme.test.js`, `App.test.js` green, `calculations.spec.js` 11/11 green, Playwright bootstrap same-origin assertion green, **12/14 `dark` canary PNGs 0 diff** (all routes & overlays except `/settings`), and **`/settings` intentionally rebaselined in MT-2B** (2 PNGs with before/after diff attached in walkthrough).

#### Phase MT-3A — Light Theme Rollout (Taste Checkpoint #2)
- Finalize `light` tokens in `tokens.json` → regenerate `tokens.css`.
- **Token-Only `theme.css` Adjustments (Closes B20)**: Any Light-theme polish in `theme.css` (e.g., scrims, table hover rows, overlay borders) **must** be expressed via new CSS custom properties (`--fs-row-hover`, `--fs-scrim`, etc.) rather than value-specific selectors, keeping `theme.css` strictly D22 attribute-existence (`html[data-fs-theme]`). Every new token added in MT-3A **must** define its exact existing literal value for `dark` in `tokens.json` so `dark` computed styles remain 100% identical.
- Extend `canary-themes.spec.js` to **create** `light` baselines (14 PNGs: 6 routes × 2 widths + 2 overlay states) + `axe-core`.
- **Exit Gate**: `tokens.js --check` pass, 0 `axe-core` critical/serious violations, `0px` overflow at `390px`, `dark` canary (all 14 PNGs incl. `/settings` & overlays) 0 diff, **Taste Checkpoint #2 signed off**.

#### Phase MT-4A — Blue Glass Metamorph Rollout (Taste Checkpoint #3)
- Finalize `blue-glass` tokens (locked variant from MT-1) in `tokens.json` → regenerate `tokens.css`.
- Author `frontend/src/styles/themes-glass.css` (imported in `frontend/src/index.js` right after `theme.css`):
  - Scoped strictly to `html[data-fs-theme="blue-glass"]` and `html[data-fs-theme="green-glass"]`.
  - Applies metamorphic ambient canvas backdrop (`body` / `.fs-page`), translucent glass surfaces (top-level `.fs-card`, `.fs-kpi-card`, `.modal-content`, `.confirm-modal-content`, `.navbar`, `.sidebar` — never nested table cells per `MT-R2`) with **both `-webkit-backdrop-filter` and `backdrop-filter`** (Safari support, closes **S41**), specular 1px highlights, and layered depth shadows.
  - Includes opaque fallbacks under `@media (prefers-reduced-transparency: reduce)`, `@media (forced-colors: active)`, `@media (prefers-reduced-motion: reduce)`, and `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))` (`S41`).
- Extend `canary-themes.spec.js` to **create** `blue-glass` baselines (14 PNGs) + `axe-core` + reduced-transparency verification (CDP or fallback selector per MT-2A spike, closes **B17**).
- **Exit Gate**: `tokens.js --check` pass (≥ 4.8:1 over min & max gradient stops), 0 `axe-core` violations, `0px` overflow at `390px`, reduced-transparency check pass, `dark` & `light` canaries (14 PNGs each) 0 diff, **Taste Checkpoint #3 signed off**.

#### Phase MT-4B — Green Glass Metamorph Rollout (Taste Checkpoint #4)
- Finalize `green-glass` tokens (locked variant from MT-1) in `tokens.json` → regenerate `tokens.css`.
- Add emerald/jade metamorphic backdrop variables in `tokens.css` / `themes-glass.css` (reusing the exact glass surface architecture built in MT-4A).
- Extend `canary-themes.spec.js` to **create** `green-glass` baselines (14 PNGs) + `axe-core` + reduced-transparency verification (per MT-2A spike).
- **Exit Gate**: `tokens.js --check` pass (≥ 4.8:1 over min & max gradient stops), 0 `axe-core` violations, `0px` overflow at `390px`, reduced-transparency check pass, `dark`/`light`/`blue-glass` canaries (14 PNGs each) 0 diff, **Taste Checkpoint #4 signed off**.

#### Phase MT-5A — Final QA Matrix, Accessibility & Performance Sweep
- **65-Route × 4-Theme `axe-core` & Overflow Auth/Seed Strategy**:
  - Reuses the existing deterministic Playwright fixture harness (`frontend/tests/visual/a11y.spec.js`, `auth.setup.js` `storageState` at `fixtures/.auth.json`, `setFixedClock`, and all 16 per-cluster route mocks `setupPaycheckMocks`..`setupAdminMocks` — zero live database dependency).
  - Injects each theme cleanly per test via `page.addInitScript((t) => localStorage.setItem('fs-theme', t), themeId)` before navigation.
  - Runs `/landing` in a dedicated **unauthenticated browser context** (`test.use({ storageState: { cookies: [], origins: [] } })`) for all 4 themes.
  - Explicitly treats `tokens.js --check` as the **authoritative** contrast gate for glass/gradient surfaces and `axe-core` as **supplemental**.
- **Emulated Media Fallbacks (Closes B9, B17, S40)**:
  - `prefers-reduced-transparency: reduce`: verified via CDP `Emulation.setEmulatedMedia` (or MT-2A spike fallback) on `/dashboard` for both glass themes.
  - `forced-colors: active`: verified via native Playwright `page.emulateMedia({ forcedColors: 'active' })` asserting `backdrop-filter: none` and opaque background on `/dashboard` for both glass themes (`S40`).
  - `prefers-reduced-motion: reduce`: verified via `page.emulateMedia({ reducedMotion: 'reduce' })`.
- **Glass Scroll Performance & Cross-Browser Verification (Closes B8, B11, S30, S42 / `MT-R2`)**:
  - **Headless Regression Smoke Proxy (Playwright)**: On `/dashboard` at `390×844` with `blue-glass` and `green-glass` active, assert (1) `Array.from(document.querySelectorAll('*'))` with `getComputedStyle(el).backdropFilter !== 'none'` intersecting the viewport is **≤ `8`**, and (2) **0 `longtask` entries > 100 ms** during a scripted 5 s scroll under CDP `Emulation.setCPUThrottlingRate({ rate: 4 })`.
  - **Real-Device & WebKit Spot-Check (`S42`)**: Because Playwright Canary runs in Chromium only, perform one documented manual spot-check on a real mobile phone AND one manual WebKit/Safari check on `blue-glass` & `green-glass` at MT-5A, recorded in the walkthrough.
- Confirm all 4 theme canaries (56 PNGs total, ~2.5 min) pass at 0 diff and `calculations.spec.js` = 11/11 green.

#### Phase MT-6A — Sign-Off & Documentation Sync
- Update `docs/architecture/05-frontend-documentation.md` Section 8 with the 4-theme token architecture, `theme-bootstrap.js`, `ThemeContext`, and `themes-glass.css`.
- Complete §12 Retrospective in this plan.
- Update root `CHANGELOG.md`, `docs/README.md`, and `docs/plans/README.md`.

---

## 7. Definition of Done & Verification Gates

### 7.1 Per-PR Automated Gates (Static Gates ~15 s Locally, Excluding Jest)
1. **Authoritative Token, Contrast, Focus-Ring & Chart Gate**: `node frontend/scripts/tokens.js --check` (0 drift, flat themes & opaque `--fs-glass-fallback-surface` ≥ 4.5:1 text / glass themes ≥ **4.8:1** text over **both min and max opaque hex gradient stops**, ≥ 3.0:1 controls/`--fs-focus-ring-color`/interactive glass borders/chart greys, adjacent chart contrast ≥ `1.35:1`, **symmetric verbatim per-theme-ID opaque hex parity** across `tokens.json`, `themeManifest.generated.js`, and `public/theme-bootstrap.js` with intact non-duplicated sentinels).
2. **Tone & Undefined Token Lint**: `node frontend/scripts/lint-tones.js` (0 violations).
3. **Stylelint & Ratchet**: `npx stylelint "src/**/*.css"` + `node frontend/scripts/lint-ratchet.js` (0 errors; no raw hex or `!important` in page CSS).
4. **D22 Selector Check**: Verify `[data-fs-theme="` appears *only* in `tokens.css` and (once created in MT-4A) `themes-glass.css` — optional when absent.
5. **Chart Reactivity Coverage Grep (Closes S39)**: Verify every non-test file under `frontend/src/` importing `react-chartjs-2` or `chart.js` (except `chartTheme.js`) invokes `useChartTheme` (active from MT-2B onward).
6. **Test-ID Guard**: `node frontend/scripts/testid-guard.js` (0 deleted test IDs / aria labels).
7. **ESLint**: `npx eslint <changed .js files> --max-warnings=0`.
8. **Touched Jest Suites**: `npx jest --runInBand <touched-suites>` + `npx jest --runInBand tests/calculations.spec.js`.
9. **Zero Backend Diff**: `git diff --name-only origin/main -- backend/` is empty.

### 7.2 Smart Canary Visual Gate (Per Theme Phase — ~45 s Per Theme)
Instead of re-running all 334 screenshots on every phase:
- Run the Playwright `canary` project (`npx playwright test --project=canary`) targeting **`6 representative routes × 2 widths (1440px, 390px)` + `2 deterministic overlay states at 1440px only` = 14 screenshots per active theme** (~45 s per theme; ~2.5 min for all 4 themes in MT-5A; known limitation: Chromium-only, supplemented by one manual WebKit/Safari pass in MT-5A):
  1. `/dashboard`
  2. `/expenditures` *(+ visible `<Toast>` overlay state at `1440px` — triggered via seeded expenditure action verified in MT-2A [or fallback seeded non-`/settings` route recorded in MT-2A walkthrough]; requires **both** Playwright `page.clock.install()`/`pauseAt()` to pause JS auto-dismiss timers **and** `animations: 'disabled'` to suppress CSS enter transitions, waiting for a stable Toast `data-testid`; decoupled from `/settings` so MT-2B stays exact 12/14 0-diff, closes **B22**)*
  3. `/salary/paychecks/new`
  4. `/credit-cards` *(+ open `<ConfirmModal>` overlay state at `1440px` — triggered by clicking the seeded card delete trigger button, waiting for `[role="dialog"]` visible, captured with `page.clock` paused + `animations: 'disabled'`, closes **B22**)*
  5. `/settings`
  6. `/landing` *(unauthenticated context)*
- Baselines for the 3 new themes (`light`, `blue-glass`, `green-glass`) are **created** in their respective rollout phases under `D:\Projects\FinStat-visual-baselines\canary\` (untracked in the app repo per A5-Local / D21).
- **Canary Baseline Evolution Rule (Closes B13, B16, S27)**: Existing-theme canary baselines remain strict **0-diff** unless a phase materially adds or modifies UI on that route (specifically `/settings` in **MT-2B** when adding the 4-card theme picker), in which case that route is intentionally rebaselined in the same PR with a before/after diff attached to the walkthrough. New themes create their own baselines in their rollout phase rather than diffing against another theme.

### 7.3 Per-Phase Manual & Taste Checklist
- [ ] Theme switches instantaneously from `/settings` via mouse AND keyboard arrow keys with zero FOWT on hard reload (`Ctrl+Shift+R`).
- [ ] `<meta name="theme-color">` updates to match the active theme's chrome color.
- [ ] Brand Teal interactive controls (buttons, active tabs, radio selections, focus rings) are clearly legible and cohesive.
- [ ] Native `<select>` dropdowns and `<input type="date">` pickers match the theme's `color-scheme`.
- [ ] Live Chart.js canvases repaint synchronously with zero stale frame and zero canvas remount flicker.
- [ ] Mobile `390px` viewports show `0px` horizontal overflow, readable D19 compact-expand cards, and smooth glass scroll (MT-5A: headless smoke proxy ≤ 8 `backdrop-filter` layers & 0 `longtask` > 100 ms at `4x` CPU throttle + developer-judged real-phone spot-check with short screen recording attached to the walkthrough).
- [ ] User Taste Checkpoint signed off (for MT-1, MT-3A, MT-4A, MT-4B).

---

## 8. Work Inventory

### New Files
- `docs/plans/01-multi-theme-expansion/reference/theme-showcase.html` *(MT-1)*
- `docs/plans/01-multi-theme-expansion/reference/mock-tokens.css` *(MT-1)*
- `frontend/src/styles/themeManifest.generated.js` *(MT-2A — emitted by `tokens.js --write`)*
- `frontend/tests/visual/canary-themes.spec.js` *(MT-2A — `dark` first; extended in MT-3A/4A/4B)*
- `frontend/public/theme-bootstrap.js` *(MT-2B)*
- `frontend/src/context/ThemeContext.js` & `frontend/src/context/__tests__/ThemeContext.test.js` *(MT-2B)*
- `frontend/src/styles/themes-glass.css` *(MT-4A / MT-4B)*

### Modified Files
- `frontend/src/styles/tokens.json` & generated `frontend/src/styles/tokens.css` *(MT-2A, MT-3A, MT-4A, MT-4B)*
- `frontend/scripts/tokens.js` & `frontend/scripts/lint-tones.js` *(MT-2A)*
- `frontend/.stylelintrc.json` *(MT-2A)*
- `frontend/playwright.config.js` *(MT-2A — add `canary` project)*
- `.github/workflows/ci.yml` *(MT-2A — path-filtered `backend-tests` job)*
- `AGENTS.md` *(MT-2A — record MT-D2 & MT-D9)*
- `frontend/src/index.css` & `frontend/src/index.js` *(MT-2A, MT-4A)*
- `frontend/public/index.html` & `frontend/src/App.js` *(MT-2B — `<meta name="theme-color" content="#0c0d0f">` + `theme-bootstrap.js` + `ThemeProvider`)*
- `frontend/src/styles/chartTheme.js` & chart-bearing pages *(MT-2B — `useChartTheme` `useLayoutEffect` repaint)*
- `frontend/src/pages/profile/SettingsPage.js` & `SettingsPage.css` *(MT-2B)*

---

## 9. Tooling, Linting & CI Integration

### 9.1 `tokens.js` Multi-Theme Extension (Closes B12, B15, S28, S29, S33)
- `--write`:
  1. Generates `:root, :root[data-fs-theme="dark"]` (plus static `--fs-swatch-<id>-*` tokens), `:root[data-fs-theme="light"]`, `:root[data-fs-theme="blue-glass"]`, and `:root[data-fs-theme="green-glass"]` into `frontend/src/styles/tokens.css`.
  2. Generates `frontend/src/styles/themeManifest.generated.js` (`THEME_MAP`, `THEME_IDS`) for `ThemeContext.js`.
  3. Updates the `/* fs-theme-map:start */` … `/* fs-theme-map:end */` sentinel block in `frontend/public/theme-bootstrap.js` when the file exists (skipped cleanly in MT-2A before MT-2B creates it).
- `--check`: Authoritative WCAG 2.1 AA gate verifying verbatim CSS & `themeManifest.generated.js` match, **≥ 4.5:1** normal text on flat themes & opaque `--fs-glass-fallback-surface`, **≥ 4.8:1** normal text on translucent glass surfaces composited over **both min and max opaque 6-digit hex gradient stops** (failing loudly on unparseable stops), ≥ 3.0:1 `--fs-focus-ring-color` (vs surface & bg), ≥ 3.0:1 interactive `--fs-glass-border-highlight`, ≥ 3.0:1 chart greys (over both min & max stops on glass) with ≥ `1.35:1` adjacent series contrast, intact non-duplicated sentinels in `public/theme-bootstrap.js`, and **symmetric verbatim per-theme-ID opaque hex parity** (no missing or extra keys in either direction) between `tokens.json`, `themeManifest.generated.js`, and — when present (skipped cleanly in MT-2A) — `public/theme-bootstrap.js` (closes **B18, B23**). CI may additionally verify `--write` produces zero uncommitted diff (`git diff --exit-code`).

### 9.2 Path-Filtered CI Pipeline (`.github/workflows/ci.yml` — Closes B3, S14, S44)
- `backend-tests` remains permanently in `deploy-production.needs` and **always runs as a job** (never job-level `if:`, which would mark the job `skipped` and cause GitHub Actions to silently skip `deploy-production`!).
- Repo layout verified: no root `package.json` or `package-lock.json` exists (`backend/` and `frontend/` have completely isolated dependency trees).
- Inside `backend-tests`, `dorny/paths-filter@v3` checks `backend/**` and gates the internal MongoDB/Jest **steps** with `if: steps.filter.outputs.backend == 'true'`:
  - **0 backend files changed** → `backend-tests` completes in ~2 seconds with status `success`, allowing `deploy-production` to proceed cleanly.
  - **≥ 1 backend file changed** → full MongoDB replica-set integration suite runs automatically.
- Zero risk of accidentally deploying broken backend code or forgetting to re-enable the gate later.

---

## 10. Progress & Handoff Log

| Sub-Phase | Status | Size | Branch | Merge SHA | Notes |
| :---: | :---: | :---: | :--- | :---: | :--- |
| **MT-1** | `done` | M | `phase-mt-1-mockups` | `c599c13` | Taste Check #1 signed off: `light` colored charts; `blue-glass` Deep opaque (`dark`); `green-glass` Frosted opaque (`light`) |
| **MT-2A** | `done` | M | `phase-mt-2a-governance` | `a9ed78f` | `tokens.json` v2, `tokens.js` multi-theme WCAG AA check, Stylelint/CI path-filter, CDP spike (`true`), canary harness |
| **MT-2B** | `done` | M | `phase-mt-2b-engine` | `1be4381` | External `theme-bootstrap.js`, `ThemeContext`, native-radio `/settings` switcher, `useChartPalette` + `useChartTheme` across 8 files (14 charts), `12/14` `dark` canary 0 diff + `/settings` rebaseline (`18/18` canary), `15/15` Jest (`136` tests) |
| **MT-3A** | `done` | M | `phase-mt-3a-light` | `25f9627` | Extended `tokens.js` WCAG AA gates, calibrated Light + `green-glass` hover tokens, token-only `theme.css` fixes, `canary/light/` 14 PNGs (`cf186a0`), `39/39` Playwright canary (`14/14` `dark` 0 diff, `6/6` `light` `axe-core`), `4/4` Jest suites, Taste #2 signed off |
| **MT-4A** | `done` | M | `phase-mt-4a-blue-glass` | `ab2b9f6` | Translucent `blue-glass` tokens (`blur(14px)`), `themes-glass.css` + fallbacks, `canary/blue-glass/` 14 PNGs (`e429ac5`), `60/60` canary (`dark`+`light` 0 diff, `12/12` `axe-core`, CDP reduced-transparency + `<= 8` layer cap), `4/4` Jest suites, Taste #3 signed off |
| **MT-4B** | `done` | S | `phase-mt-4b-green-glass` | *Merging* | Frosted `green-glass` tokens (`blur(14px)`), shared `themes-glass.css`, `canary/green-glass/` 14 PNGs (`3e7d82b`), `81/81` canary (`42/42` `0` diff, `18/18` `axe-core`, CDP + `<= 8` cap), `4/4` Jest suites, Taste #4 signed off |
| **MT-5A** | `done` | M | 2026-12-04 | `phase-mt-5a-qa` | 264/264 route×theme `axe-core` + `390px` overflow pass (`ComprehensiveReport.css` fixed), 8/8 media & `4x` CPU perf smoke pass, 81/81 canary pass, 11/11 `calculations.spec.js` pass, 334/334 manifest pass |
| **MT-6A** | `done` | S | 2026-12-04 | `phase-mt-6a-signoff` | Sign-off, architecture docs (`05-frontend-documentation.md` §8), `docs/README.md`, `docs/plans/README.md`, §12 Retrospective & `CHANGELOG.md` sync |

### Sub-Phase Note Template
```text
Sub-phase:   MT-<id>
Status:      <done | taste-review | in progress | blocked>
Done:        ...
Next:        ...
Blocked by:  None
Tokens:      tokens.js --check (0 drift, all themes WCAG AA + focus + chart ΔL pass)
Canary:      canary-themes.spec.js (<N>/<N> pass, dark 0 diff)
Tests:       <touched Jest suites + calculations.spec.js 11/11>
Branch:      phase-mt-...
Merge SHA:   <sha>
```

---

## 11. Risk Register

| ID | Risk | Likelihood | Impact | Mitigation | Owner |
| :---: | :--- | :---: | :---: | :--- | :---: |
| **MT-R1** | **Glassmorphism text contrast fails** over bright/varying ambient backdrop areas | High | High | `tokens.js --check` is the authoritative gate compositing glass alpha over **both min and max opaque hex gradient stops** (requiring ≥ 4.8:1 text margin); validate Deep vs Frosted in MT-1 mockup | MT-1, MT-2A |
| **MT-R2** | **Mobile scroll jank** from `backdrop-filter: blur()` at `390px` | Medium | Medium | Apply `backdrop-filter` only to top-level cards/modals/chrome (never nested table cells); cap blur ≤ `16px`; **MT-5A verification**: headless regression proxy asserts simultaneous visible `backdrop-filter` layers on `/dashboard` at `390px` ≤ `8` AND 0 `longtask` > 100 ms over 5 s scroll at `4x` CDP CPU throttle, paired with a documented manual spot-check on a real mobile phone (closes **B8, B11**) | MT-4A, MT-5A |
| **MT-R3** | **Flash of Wrong Theme (FOWT)** on initial page load | Medium | Medium | `:root` verbatim dark baseline in `tokens.css` + synchronous external `public/theme-bootstrap.js` in `<head>` | MT-2A, MT-2B |
| **MT-R4** | **Stale Chart.js frame** after switching theme without reload | High | Medium | `setTheme()` & `storage` handler write `dataset.fsTheme` imperatively *before* `setState`; child `useLayoutEffect([theme])` calls `chart.update('none')` synchronously before paint (closes **B6, B7**) | MT-2B |
| **MT-R5** | **Native `<select>` / `<input type="date">` mismatch** in Light theme | High | Medium | Replace hardcoded `color-scheme: dark` in `index.css` with `var(--fs-color-scheme, dark)` | MT-2A, MT-3A |
| **MT-R6** | **Dark Graphite regression** from shared `theme.css` tweaks | Medium | High | Keep `:root, :root[data-fs-theme="dark"]` tokens verbatim; run `dark` canary diff on every phase PR | All |
| **MT-R7** | **Teal accent fails contrast on Light surfaces** (`#14b8a6` on white is only 2.53:1) | Certain | High | Use contrast-calibrated darker brand teal (e.g. `#0f766e`, 5.4:1 with white text / on light canvas) for `light` theme while preserving FinStat's teal hue | MT-1, MT-3A |
| **MT-R8** | **CSP blocks anti-FOWT bootstrap script** if strict CSP is enabled later (Audit v2) | Low | Medium | Use external same-origin `<script src="%PUBLIC_URL%/theme-bootstrap.js">` (100% `script-src 'self'` compliant, zero `'unsafe-inline'`); if JS is disabled/blocked, `:root` dark baseline still renders cleanly (closes **B2**) | MT-2A, MT-2B |
| **MT-R9** | **`theme-bootstrap.js` fails to load** (HTTP 500, offline/network drop) | Low | Low | Graceful degradation: `:root` dark baseline in `tokens.css` styles the page cleanly until `ThemeContext` mounts; `ThemeContext` falls back to `THEME_MAP` imported from `themeManifest.generated.js` (when `window.__FS_THEME_MAP__` is `undefined`), validates `localStorage`, and applies the user's saved theme + `<meta name="theme-color">` without throwing — backed by dedicated Jest test (closes **B15, S16**) | MT-2B |

---

## 12. Retrospective *(Filled at Phase MT-6A)*

- **What went well:**
  - **D22 door-preservation paid off cleanly**: Extending `tokens.json` v2 and `tokens.js` to emit scoped `:root[data-fs-theme="<id>"]` blocks, `themeManifest.generated.js`, and `public/theme-bootstrap.js` sentinels required zero page-CSS selector rewrites and kept all `334/334` root `dark` baselines at `0` diff (outside the intentional `/settings` Theme Switcher addition).
  - **Authoritative `tokens.js --check` composited math**: Resolving `var(...)` aliases and compositing translucent glass stops against both min and max radial gradient backgrounds caught real WCAG AA edge cases early (`blue-glass` `--fs-row-hover` `4.71 < 4.8` over `#0a3a4a`, plus `light` `--fs-accent-hover` / `--fs-text-4` / `--fs-chart-grey-4` calibrations) before any browser QA run.
  - **Zero backend footprint**: Keeping persistence in `localStorage` + pre-paint `theme-bootstrap.js` enabled path-filtered `backend-tests` no-ops in CI and zero regression risk on financial APIs or ACID transactions.
- **What took more effort than expected:**
  - **ESLint & CRA Jest tooling strictness in tests**: `no-restricted-syntax` hex/functional-color bans, `testing-library/no-node-access`, and `jest/no-conditional-expect` required careful patterns in `canary-themes.spec.js`, `qa-matrix.spec.js`, and `ThemeContext.test.js`, plus running JSX tests via `react-scripts test --runInBand` instead of bare `npx jest`.
  - **Full-matrix overflow discovery (`reports-financial`)**: Even with clean canary runs, the 65-route × 4-theme `qa-matrix` sweep uncovered a pre-existing `390px` horizontal overflow (`~289px`) on `/reports/financial` caused by CSS Grid's implicit `min-width: auto` on `.chart-card` inside `ComprehensiveReport.css` (and showed that mobile padding tweaks must be avoided when preserving root `390px` visual baselines).
- **Glassmorphism performance & readability lessons:**
  - Scoping `backdrop-filter: blur(14px)` strictly to top-level surfaces/chrome/modals in `themes-glass.css` kept viewport-intersecting blur layers `<= 8` on mobile (`390×844`) with `0` `longtask` entries `> 100 ms` under `4x` CDP CPU throttling, while CDP/Playwright media queries (`prefers-reduced-transparency`, `forced-colors`, `prefers-reduced-motion`) degraded cleanly to opaque fallback surfaces and `scroll` backgrounds.
  - Note on `backgroundAttachment`: multi-layer radial + linear gradients report comma-separated computed values (`"scroll, scroll"`), so assertions should validate every layer rather than strict single-token equality.
- **Did the 6-route Canary visual strategy catch regressions quickly?**
  - **Yes**: The `14`-PNG/theme (`6` routes × `2` widths + `2` deterministic overlays) Canary suite ran in ~1.7 min/theme (~6.8 min for all `81` tests across `4` themes) on a single worker without exhausting workstation RAM, immediately catching snapshot path-flattening issues and verifying `/settings`, `/dashboard`, `/expenditures`, `/salary/paychecks/new`, `/credit-cards`, and `/landing` across every rollout phase, while `qa-matrix.spec.js` (sharded by `QA_THEMES`) closed out full `65`-route + `/landing` coverage in MT-5A.

---

## 13. Deferred / Out of Scope

| Item | Reason | Revisit When |
| :--- | :--- | :--- |
| **`prefers-color-scheme` / "System" auto-theme option** | Explicit non-goal for v1 multi-theme; keeps `localStorage` state deterministic across 4 named themes | Post-MT-6A UX polish if requested |
| Backend `User.themePreference` sync | `localStorage` chosen for pure UI-only scope (`MT-D3`) | Audit v2 or multi-device sync phase |
| Navbar / Landing quick-switcher | User requested `/settings`-only switcher (`MT-D4`) | Future UX polish if requested |
| Custom theme builder / accent picker | Brand Teal is fixed across all themes (`MT-D1`) | Not planned |
| Print stylesheet (`@media print`) | Separate product/reporting scope | Audit v2 |
| RTL / Arabic localization | Separate localization initiative | Post-Audit v2 |

---

## 14. Branches, Merge, Rollback & Hotfix Policy

### 14.1 Branching
- One branch per sub-phase named `phase-mt-*` (matches CI `phase-*` trigger).

### 14.2 Merge
- Deliberate `git merge --no-ff phase-mt-...` to `main` after exit gate + Taste Checkpoint sign-off.
- Update `CHANGELOG.md` under `## [Unreleased]` in every completed sub-phase.

### 14.3 Rollback (Reverse-Dependency Ordering — Closes B4)
Because sub-phases depend on upstream infrastructure per the **§6.2 Dependency Graph**, rollbacks **must** be executed in strict **reverse dependency order** using `git revert -m 1 <merge-sha>`:

```text
MT-6A → MT-5A → MT-4B → MT-4A → MT-3A → MT-2B → MT-2A → MT-1
```

- **Safe leaf reverts**: Reverting `MT-4B` (Green Glass) without touching `MT-4A` must also remove `green-glass` from `tokens.json` and re-run `node frontend/scripts/tokens.js --write` so `themeManifest.generated.js` and `theme-bootstrap.js` do not offer a theme with missing tokens; reverting `MT-3A` independently is supported similarly, noting expected merge conflicts in shared `tokens.json` and `canary-themes.spec.js` (`S45`).
- **Prohibited out-of-order reverts**: Never revert `MT-2A` or `MT-2B` while `MT-3A`, `MT-4A`, or `MT-4B` remain merged on `main` — doing so breaks multi-theme `tokens.css` generation, `ThemeContext`, and `.stylelintrc.json` rules. Always revert dependent downstream themes first.

---

## 15. Local Verification Environment (Governance)

Respects workstation memory limits established in `UI-UX-PLAN.md` §15:
- **Compile check**: `npm start` (zero errors, zero new warnings).
- **Unit tests**: `npx jest --runInBand <touched-suites>` (never bare `npm test` locally).
- **Lint & tokens**: `node frontend/scripts/tokens.js --check`, `node frontend/scripts/lint-tones.js`, `node frontend/scripts/lint-ratchet.js`, `npx stylelint "src/**/*.css"`, `npx eslint <changed .js> --max-warnings=0`.
- **Visual check**: `npx playwright test --project=canary` (~45 s per theme; no local 334-file runs).
- **Production build**: CI authoritative (`frontend-build` job in `.github/workflows/ci.yml`).

---

## Appendix A — Revision History & Review Disposition

All eight pre-implementation review rounds (**`v1.0` → `v1.8`**, closing blockers **`B1`–`B25`** and improvements **`S1`–`S70`**) are archived in the companion log: [`REVISION-HISTORY.md`](./REVISION-HISTORY.md).
