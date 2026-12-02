# Plan 01: Multi-Theme UI Expansion

> **Status**: `locked` (`v1.8` — `B1`–`B25`, `S1`–`S70` Closed) → Ready for Phase MT-1  
> **Master Action Plan**: [`MULTI-THEME-ACTION-PLAN.md`](./MULTI-THEME-ACTION-PLAN.md) | **Revision Log**: [`REVISION-HISTORY.md`](./REVISION-HISTORY.md)  
> **Depends On**: Overhaul #2 D22 Multi-Theme Door-Preservation (`docs/archive/02-ui-dark-graphite/UI-UX-PLAN.md`)  
> **Target Themes**: Dark Graphite (existing), **Light**, **Blue Glass Metamorph**, **Green Glass Metamorph** (all incorporating FinStat's brand Teal)

---

## 1. Objective

Expand FinStat's single-theme dark graphite design system into a **4-theme user-selectable experience** while preserving WCAG 2.1 AA readability, `0px` mobile overflow (D19), zero calculation/test regressions, and clean token maintainability.

### Target Theme Matrix

| Theme Key (`data-fs-theme`) | Display Name | Visual Direction | Surface Model |
| :--- | :--- | :--- | :--- |
| `dark` *(existing)* | **Dark Graphite** | Flat matte graphite (`#101114` canvas, `#1a1c20` surface, `#14b8a6` teal accent) | Opaque flat surfaces (zero blur, zero gradients) |
| `light` | **Light** | Clean, high-legibility daylight financial workspace (warm/cool neutral canvas, crisp hairline borders, accessible teal/ink contrast) | Opaque flat surfaces |
| `blue-glass` | **Blue Glass Metamorph** | Translucent sapphire/cobalt glassmorphism with layered depth, subtle luminance borders, and metamorphic ambient backdrop | Translucent glass surfaces (`backdrop-filter`) + graceful opaque fallback |
| `green-glass` | **Green Glass Metamorph** | Translucent emerald/jade glassmorphism with organic depth, crisp specular borders, and metamorphic ambient backdrop | Translucent glass surfaces (`backdrop-filter`) + graceful opaque fallback |

---

## 2. What Is Already Ready (D22 Foundation)

Overhaul #2 intentionally preserved the door for multi-theme expansion via four constraints:
1. **`tokens.css` uses scoped theme blocks**: `frontend/scripts/tokens.js` emits `:root[data-fs-theme="dark"] { ... }`, so new themes are additive token blocks in `tokens.json` → `tokens.css`.
2. **Attribute-existence selectors everywhere else**: All component/page stylesheets use `[data-fs-theme]` rather than `[data-fs-theme="dark"]`, so switching `document.documentElement.dataset.fsTheme` automatically styles all 65 routes.
3. **Runtime chart palettes**: `frontend/src/utils/chartTheme.js` reads `--fs-chart-grey-1..4` and semantic tokens via `getComputedStyle` at render time.
4. **Unconditional theme attribute**: `App.js` sets `data-fs-theme` on `<html>` across every route.

---

## 3. Critical Architectural & Governance Amendments Needed Before Implementation

> [!IMPORTANT]
> Overhaul #2's linters (`.stylelintrc.json`, `.eslintrc.json`, `AGENTS.md` §3) strictly ban `backdrop-filter: blur(...)`, `linear-gradient(...)` / `radial-gradient(...)`, and custom box-shadows repo-wide. **Blue Glass Metamorph** and **Green Glass Metamorph** intentionally use translucent glass surfaces and ambient backdrops.

Before writing theme CSS, the detailed `PLAN.md` must formally record these governance amendments:

1. **Theme-Scoped Glass Layer (No Leakage into Flat Themes)**:
   - Keep `dark` and `light` themes 100% flat and opaque.
   - Encapsulate all glassmorphism rules (`backdrop-filter`, ambient mesh/gradient canvas, specular borders, elevation shadows) strictly inside dedicated theme token blocks (`tokens.css` / `themes/glass-metamorph.css`) gated on `:root[data-fs-theme="blue-glass"]` and `:root[data-fs-theme="green-glass"]`.
   - Update `.stylelintrc.json` to allow glass primitives **only** in the designated theme definition file(s), while keeping page CSS 100% protected against ad-hoc gradients/blurs/hex literals.
2. **WCAG 2.1 AA Contrast & Transparency Fallbacks**:
   - Extend `frontend/scripts/tokens.js` to validate contrast ratios for **all 4 themes** (compositing translucent glass surface alpha over worst-case backdrop colors!).
   - Provide `@media (prefers-reduced-transparency: reduce)` and `@media (forced-colors: active)` opaque fallbacks for both glass themes.
   - Respect `@media (prefers-reduced-motion: reduce)` for any metamorphic backdrop transitions.
3. **Theme Persistence & Switcher UX**:
   - Store user theme preference in `localStorage` (and optionally sync to user profile settings via backend `User` preferences if desired).
   - Apply saved theme synchronously before first paint (preventing flash of wrong theme / FOWT).
   - Expose theme selector in Settings (and/or navbar quick-switcher) with keyboard & screen-reader accessibility.
4. **Chart.js & Native Controls**:
   - Verify `color-scheme: light` for `light` and `color-scheme: dark` for `dark` / `blue-glass` / `green-glass` so native `<select>`, `<input type="date">`, and scrollbars match.
   - Re-trigger Chart.js updates when `data-fs-theme` changes at runtime.
5. **Visual Regression Strategy**:
   - Define how Playwright visual baselines in `D:\Projects\FinStat-visual-baselines` expand (e.g., full 65-route coverage on `dark` + representative canonical route matrix across `light`, `blue-glass`, and `green-glass`).

---

## 4. Proposed Workstreams (To Be Detailed in `PLAN.md`)

1. **Phase MT-1 — Design Direction & Token Architecture**: Extend `tokens.json` schema for multi-theme, define `light`, `blue-glass`, and `green-glass` palettes, extend `tokens.js --check` contrast verification, and create HTML reference frame previews.
2. **Phase MT-2 — Governance & Linter Amendment**: Update `AGENTS.md` and `.stylelintrc.json` with scoped glass theme rules; add `ThemeContext` + FOWT-free bootstrap + Settings/Navbar switcher.
3. **Phase MT-3 — Light Theme Implementation & Verification**: Ship `light` theme tokens, native control `color-scheme: light`, chart palette, and `axe-core` / visual pass.
4. **Phase MT-4 — Blue Glass & Green Glass Metamorph Implementation**: Ship glass surface tokens, ambient backdrop layer, specular borders, reduced-transparency/reduced-motion fallbacks, and contrast/performance audit (FPS & paint cost).
5. **Phase MT-5 — Full QA Matrix & Sign-Off**: 65-route `axe-core` audit across all 4 themes, mobile `390px` check, visual baselines update, and `CHANGELOG.md` / architecture docs sync.
