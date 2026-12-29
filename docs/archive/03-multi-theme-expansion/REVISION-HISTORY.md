# Multi-Theme Expansion Action Plan — Revision History & Review Disposition

This file preserves the full multi-round review audit trail for [`MULTI-THEME-ACTION-PLAN.md`](./MULTI-THEME-ACTION-PLAN.md) (`v1.0` through `v1.8`, closing `B1`–`B25` and `S1`–`S70`) so the main action plan stays concise and readable.

---

## Phase MT-4B (2026-12-04) — Green Glass Translucent Token Activations

| Token | MT-1 / MT-2A Opaque | MT-4B Translucent | Verified Contrast / Rationale |
| :--- | :---: | :---: | :--- |
| `--fs-surface-glass` | `#f0fdf4` | `rgba(240, 253, 244, 0.78)` | Min composited contrast `6.06:1` ≥ `4.8:1` over `#d1fae5` |
| `--fs-surface-glass-raised` | `#ecfdf5` | `rgba(236, 253, 245, 0.84)` | Min composited contrast `6.09:1` ≥ `4.8:1` over `#ccfbf1` |
| `--fs-glass-blur` | `none` | `blur(14px)` | Within `<= 16px` cap (`MT-R2`); paired with `-webkit-backdrop-filter` |

---

## Phase MT-4A (2026-12-04) — Blue Glass Translucent Token Activations

| Token | MT-1 / MT-2A Opaque | MT-4A Translucent | Verified Contrast / Rationale |
| :--- | :---: | :---: | :--- |
| `--fs-surface-glass` | `#0c1830` | `rgba(12, 24, 48, 0.78)` | Min composited contrast `6.17:1` ≥ `4.8:1` over `#0a3a4a` |
| `--fs-surface-glass-raised` | `#132342` | `rgba(19, 35, 66, 0.82)` | Min composited contrast `5.59:1` ≥ `4.8:1` over `#0a3a4a` |
| `--fs-glass-blur` | `none` | `blur(14px)` | Within `<= 16px` cap (`MT-R2`); paired with `-webkit-backdrop-filter` |
| `--fs-row-hover` | `rgba(25, 48, 88, 0.55)` | `rgba(22, 42, 78, 0.65)` | Raises composited `--fs-negative` over `#0a3a4a` from `4.71:1` to `5.02:1` ≥ `4.8:1` |

---

## Phase MT-3A (2026-12-04) — Taste #1 Mock Token Deviations (`v1.3` Pre-Implementation Gate)

| Theme | Token | Taste #1 Mock | MT-3A Calibrated | Verified Contrast / Rationale |
| :--- | :--- | :---: | :---: | :--- |
| `light`, `green-glass` | `--fs-accent-hover` | `#0d9488` | `#0b5f58` | `7.52:1` with `#ffffff` (mock `3.74:1` failed AA); `1.37:1` vs `#0f766e` base |
| `light`, `green-glass` | `--fs-accent-active` | `#115e59` | `#084742` | `10.55:1` with `#ffffff`; `1.40:1` vs `#0b5f58` hover |
| `light` | `--fs-positive` | `#15803d` | `#166534` | `6.34:1` on `#eef2f6` raised/hover, `6.81:1` on `#f8fafc` sunken (mock `4.46:1` failed on raised) |
| `light` | `--fs-warning` | `#a16207` | `#92400e` | `6.30:1` on `#eef2f6` raised/hover, `6.78:1` on `#f8fafc` sunken (mock `4.38:1` failed on raised) |
| `light` | `--fs-chart-grey-4` | `#b45309` | `#db2777` | `4.60:1` on white, `1.72:1` vs `grey-3`, `1.54:1` vs `warning`, `1.55:1` vs `positive` (mock `1.02:1` amber collision) |
| `light` | `--fs-surface-sunken` | `#ffffff` | `#f8fafc` | Restores subtle separation for `.row-deduction td`, `.fs-table th`, even zebra rows, and disabled inputs |
| `light` | `--fs-text-4` | `#8c959f` | `#636c76` | `5.33:1` on white, `5.10:1` on `#f8fafc`, `4.92:1` on `#f4f6f8`, `4.74:1` on `#eef2f6` (preserves 15 dark root baselines) |

---

## Revision `v1.8` (2026-12-02 — Round 8) Disposition

### Blocker (`B25`)
| ID | Blocker | Disposition | Where Addressed |
| :---: | :--- | :---: | :--- |
| **B25** | Verify Appendix A pointer body & Round 6–7 tables in `REVISION-HISTORY.md` match exact counts | **Closed** | `MULTI-THEME-ACTION-PLAN.md` Appendix A & `REVISION-HISTORY.md` — verified non-empty pointer and exact 1-to-1 rows across all 8 rounds (`B1`–`B25`, `S1`–`S70`) |

### Small Items (`S67`–`S70`)
| ID | Area | Disposition | Where Addressed |
| :---: | :--- | :---: | :--- |
| **S67** | §0 / Header | Added `locked` to §0 Status Vocabulary and kept header at `draft` until explicit lock | Header, §0 |
| **S68** | MT-2A / §7.2 | Added explicit fallback if `/expenditures` emits no Toast under current mocks (pick another seeded non-`/settings` route and record in MT-2A walkthrough) | §6.3 MT-2A, §7.2 |
| **S69** | §7.2 | Explicitly noted both `page.clock` (JS timers) and `animations: 'disabled'` (CSS enter transitions) are required alongside waiting for stable Toast `data-testid` | §7.2 |
| **S70** | §7.3 | Aligned §7.3 mobile checklist item with `M7` to require the short real-device screen recording attached to the MT-5A walkthrough | §7.3 |

---

## Revision `v1.7` (2026-12-02 — Round 7) Disposition

### Blocker (`B24`)
| ID | Blocker | Disposition | Where Addressed |
| :---: | :--- | :---: | :--- |
| **B24** | Appendix A & version header out of sync with Round 6 (`B21`–`B23`) and exact `S`-ID count | **Closed** | `MULTI-THEME-ACTION-PLAN.md` header & Appendix A, `REVISION-HISTORY.md` — aligned to 7 rounds (`B1`–`B24`, `S1`–`S66`) with 1-to-1 numbered rows |

### Residual & Minor Improvements (`S58`–`S66`)
| ID | Area | Disposition | Where Addressed |
| :---: | :--- | :---: | :--- |
| **S58** | `M9` / §6.3 / §7.2 | Stated `6×2 + 2 overlays at 1440px only = 14 PNGs` explicitly | `M9`, §6.3 MT-2A, §7.2 |
| **S59** | MT-2A / §7.2 | Specified verifying `/expenditures` Toast trigger under seeded mocks + pausing timers via Playwright `page.clock.install()`/`pauseAt()` | §6.3 MT-2A, §7.2 |
| **S60** | §7.2 | Replaced generic `[role="status"]` with a stable Toast `data-testid` | §6.3 MT-2A, §7.2 |
| **S61** | §15 | Added `node frontend/scripts/lint-ratchet.js` to §15 lint list to match §7.1 | §15 |
| **S62** | §7.1 | Softened unmeasured `< 15 s` header to `~15 s locally, excluding Jest` | §7.1 |
| **S63** | `M7` | Specified developer-judged real-device scroll criterion with short screen recording attached to MT-5A walkthrough | `M7` |
| **S64** | MT-1 | Mandated opaque 6-digit hex stops in `mock-tokens.css` from the start so MT-2A verbatim handoff passes `--check` | §6.3 MT-1 |
| **S65** | MT-2A | Stated `tokens.js --check` is scheme-agnostic (no dark-only assumptions if Frosted uses `light` scheme) | §6.3 MT-2A |
| **S66** | `MT-D6` | Explicitly confirmed legacy 334-PNG full-screenshot sweep is retired in favor of 14-PNG Canary + 65-route `axe-core`/overflow sweep | `MT-D6` |

---

## Revision `v1.6` (2026-12-02 — Round 6) Disposition

### Blockers (`B21`–`B23`)
| ID | Blocker | Disposition | Where Addressed |
| :---: | :--- | :---: | :--- |
| **B21** | Remaining `12 PNGs` references in §6.1 & `MT-D6` contradicted `14 PNGs` (M9 / §7.2) | **Closed** | §6.1, `MT-D6` — all canary counts aligned to **14 PNGs/theme** (0 stale matches) |
| **B22** | Overlay canary states lacked deterministic triggers, and Toast on `/settings` collided with MT-2B rebaseline | **Closed** | §7.2 — moved Toast overlay state to `/expenditures` (keeping MT-2B exact 12/14 0-diff) and pinned deterministic triggers |
| **B23** | §9.1 still said `≥ 4.5:1` without glass `≥ 4.8:1`, and §4.4 / `MT-R1` said singular `worst-case backdrop` | **Closed** | §4.4, §7.1, §9.1, `MT-R1` — unified to `≥ 4.5:1` flat/opaque fallback, `≥ 4.8:1` glass over both min & max stops |

### Significant & Minor Improvements (`S48`–`S57`)
| ID | Area | Disposition | Where Addressed |
| :---: | :--- | :---: | :--- |
| **S48** | §4.2 / §9.1 | Pinned `--fs-canvas-backdrop` to opaque 6-digit hex stops only (fails `--check` on unparseable stops) | §4.2, §9.1 |
| **S49** | §4.2 | Explicitly listed all active text tokens (`--fs-text`, `-2`, `-3`, `--fs-placeholder`, semantic tones; `-4` disabled-only) | §4.2 |
| **S50** | MT-2A | Clarified `[data-fs-reduced-transparency="true"]` fallback is test-harness-only sharing exact CSS declarations | §6.3 MT-2A |
| **S51** | §9.1 | Added optional CI `--write` + `git diff --exit-code` gate | §9.1 |
| **S52** | MT-2B | Clarified `event.key === null` updates `<meta name="theme-color">` without writing back to `localStorage` | §6.3 MT-2B |
| **S53** | MT-2B | Cited strict cookie/storage policies & sandboxed iframes for `localStorage` `try/catch` | §6.3 MT-2B |
| **S54** | `M7` | Added concrete real-device scroll pass/fail criterion | `M7` |
| **S55** | §7.1 | Added `lint-ratchet.js` to §7.1 and scoped static gates excluding Jest | §7.1 |
| **S56** | §15 / MT-2B | Aligned §15 to `~45 s per theme` and dropped `~450 bytes` estimate | §6.3 MT-2B, §15 |
| **S57** | §14.3 | Noted MT-4B revert must also remove `green-glass` from `tokens.json` + re-run `tokens.js --write` | §14.3 |

---

## Revision `v1.5` (2026-12-02) — Review Round 5 (`plan-review.md`) Disposition

### Blockers (`B16`–`B20`)
| ID | Blocker | Disposition | Where Addressed |
| :---: | :--- | :---: | :--- |
| **B16** | B14 wording overclaimed "0-diff" for new themes that don't yet have baselines | **Closed** | §6.3 (MT-2B, MT-3A/4A/4B), §7.2 — clarified existing-theme `/settings` baselines stay strict 0-diff after MT-2B rebaseline, while each new theme's canary baselines are *created* in its own phase |
| **B17** | CDP `Emulation.setEmulatedMedia` support for `prefers-reduced-transparency` was unverified | **Closed** | §6.3 (MT-2A, MT-4A/4B/5A) — added MT-2A spike asserting positive control `matchMedia('(prefers-reduced-transparency: reduce)').matches === true`, with automated fallback via shared `[data-fs-reduced-transparency="true"]` test-hook + static CSS audit if Chromium lacks the flag |
| **B18** | Single hand-entered "worst-case backdrop hex" invalid for multi-stop gradients + blur averaging | **Closed** | §4.2, §6.3 (MT-2A), §7.1, §9.1 — `tokens.js --check` auto-extracts every hex stop from `--fs-canvas-backdrop`, composites glass `rgba` over **both min and max luminance stops**, and requires **≥ `4.8:1`** text margin on glass surfaces |
| **B19** | Overlays (`ConfirmModal`, `Toast`) edited in MT-3A were outside the 6-route canary | **Closed** | §1.2 (`M9`), §5, §6.3 (MT-2A), §7.2 — added 2 overlay states (open modal + visible toast) to `canary-themes.spec.js` (14 PNGs/theme, < 60 s/theme) |
| **B20** | MT-3A `theme.css` tuning contradicted `MT-I3` (no value-specific selectors in `theme.css`) & `dark` parity | **Closed** | §6.3 (MT-3A) — mandated all Light adjustments in `theme.css` use new CSS tokens (`--fs-row-hover`, `--fs-scrim`, etc.) with `dark` defining its exact existing literal values so `dark` computed styles never shift |

### Significant & Minor Improvements (`S35`–`S47`)
| ID | Area | Disposition | Where Addressed |
| :---: | :--- | :---: | :--- |
| **S35** | `tokens.js` | `--check` fails loudly if `/* fs-theme-map:start */` / `end` sentinels in `theme-bootstrap.js` are missing or duplicated | §6.3 (MT-2A), §9.1 |
| **S36** | MT-2B | Wrapped `localStorage.getItem`/`setItem` in `try/catch` (in-memory fallback if blocked in Safari Private Mode) | §6.3 (MT-2B), §11 (`MT-R9`) |
| **S37** | MT-2B | Cross-tab `storage` handler handles `event.key === null` (`localStorage.clear()`) by reverting to `'dark'` | §4.4, §6.3 (MT-2B) |
| **S38** | MT-1 | Explicitly decide during MT-1 Taste Check whether Lighter Frosted Glass uses `light` or `dark` `color-scheme` | §6.3 (MT-1) |
| **S39** | §7.1 | Added automated grep gate: every non-test file importing `react-chartjs-2` or `chart.js` (except `chartTheme.js`) must invoke `useChartTheme` | §4.4, §7.1 gate #5 |
| **S40** | MT-5A | Added native Playwright `emulateMedia({ forcedColors: 'active' })` computed-style assertion on `/dashboard` for glass themes | §6.3 (MT-5A) |
| **S41** | MT-4A | Mandated `-webkit-backdrop-filter` alongside `backdrop-filter` AND `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))` opaque fallback | §2 (`MT-I8`), §6.3 (MT-4A) |
| **S42** | §7.2 / MT-5A | Documented Chromium-only Canary limitation and added one manual WebKit/Safari pass in MT-5A | §6.3 (MT-5A), §7.2 |
| **S43** | `M9` | Clarified `< 60 s` budget is **per theme** (~2.5 min for all 4 themes in MT-5A) | §1.2 (`M9`), §7.2 |
| **S44** | §9.2 (`B3`) | Specified **step-level** path filtering inside `backend-tests` (never job-level `if:`, which would skip `deploy-production` via `needs`) | §6.3 (MT-2A), §9.2 |
| **S45** | §14.3 | Noted reverting `MT-3A` may require resolving expected merge conflicts in shared `tokens.json` and `canary-themes.spec.js` | §14.3 |
| **S46** | §4.2 | Pinned `--fs-theme-color` to an **opaque 6-digit hex** for all 4 themes (including glass themes) | §4.2 |
| **S47** | Docs | Extracted Appendix A revision history into this companion `REVISION-HISTORY.md` to keep the main plan concise | `MULTI-THEME-ACTION-PLAN.md` |

---

## Revision `v1.4` (2026-12-02) — Review Round 4 Disposition
- **`B14`**: Adopted static `:root` swatch tokens (`--fs-swatch-<id>-bg`/`-surface`, Stylelint `color-no-hex` compliant) for `/settings` theme cards.
- **`B15`**: Emitted `frontend/src/styles/themeManifest.generated.js` from `tokens.js --write` as deterministic `ThemeContext` fallback when `window.__FS_THEME_MAP__` is `undefined`, with Jest test.
- **`S28`–`S34`**: Clarified `--write` outputs & MT-2A skip behavior, pinned `querySelectorAll('*')` viewport-intersecting `backdrop-filter` count contract, pinned Playwright failure on `PUBLIC_URL` origin mismatch, added `if (!chartRef.current) return;`, mandated symmetric verbatim per-theme-ID hex parity, updated historical `__FS_THEME_MAP__` naming.

---

## Revision `v1.3` (2026-12-02) — Review Round 3 Disposition
- **`B11`**: Reframed mobile glass perf honestly into headless smoke proxy (visible `backdrop-filter` ≤ `8` + 0 `longtask` > 100 ms at `4x` CDP CPU throttle) + documented real-phone spot-check.
- **`B12`**: Upgraded `theme-bootstrap.js` to `window.__FS_THEME_MAP__` (`{ [id]: themeColor }`) verified verbatim against `tokens.json`.
- **`B13`**: Rebaselined `/settings` in MT-2B (5/6 other canary routes `dark` 0 diff) and added Canary Baseline Evolution Rule in §7.2.
- **`S20`–`S27`**: Added cross-tab last-write-wins rule, upfront allowlist validation (instead of misleading `try/finally`), `PUBLIC_URL` same-origin rule, `useChartTheme(chartRef, applyTheme)` signature, lazy `localStorage` write, `theme-bootstrap.js` `<head>` placement before CRA CSS `<link>`, narrowed `MT-I4`, and §7.2 baseline evolution rule.

---

## Revision `v1.2` (2026-12-02) — Review Round 2 Disposition
- **`B7`**: Mandated imperative `dataset.fsTheme` write *before* `setState` in `setTheme()` and `storage` handler + Jest regression test.
- **`B8`**: Replaced logically impossible `long-task p95 < 50 ms`.
- **`B9`**: Pinned Chromium CDP `Emulation.setEmulatedMedia` for `prefers-reduced-transparency`.
- **`B10`**: Moved Playwright `canary` project creation into MT-2A (`dark` first).
- **`S12`–`S19`**: Single-source theme map, `data-testid="theme-picker"`/`theme-option-${id}`, verified zero root lockfile for `backend/**` filter, single authoritative chart contrast ≥ `1.35:1`, `MT-R9` bootstrap failure degradation, `<meta name="theme-color" content="#0c0d0f">`, `--fs-focus-ring-color` authoritative, optional `themes-glass.css` in D22 grep.

---

## Revision `v1.1` (2026-12-02) — Review Round 1 Disposition
- **`B1`**: Emitted `:root, :root[data-fs-theme="dark"]` verbatim dark baseline.
- **`B2`**: Replaced inline script with CSP-safe external blocking `public/theme-bootstrap.js`.
- **`B3`**: Kept `backend-tests` in `deploy-production.needs` via path-filtering.
- **`B4`**: Mandated reverse-dependency rollback ordering in §14.3.
- **`B5`**: Specified native `<fieldset>` + `<legend>` + `<input type="radio">` theme picker.
- **`B6`**: Mandated synchronous `useLayoutEffect([theme])` + `chart.update('none')`, rejecting `key={theme}` remount.
- **`S1`–`S11`**: Focus-ring ≥ `3.0:1`, glass border ≥ `3.0:1`, chart contrast checks, MT-5A auth/seed & `/landing` context, `tokens.js` authoritative vs `axe-core` supplemental, `prefers-color-scheme` deferred, `<meta name="theme-color">`, MT-1 → `tokens.json` verbatim diff, effort sizing (`S`/`M`/`L`), dropped unrelated `DashboardSummary` invariant, mobile glass perf budget.

---

## Revision `v1.0` (2026-12-02) — Initial Draft
- Incorporated user's 8 initial preferences: Brand Teal across all 4 themes (`MT-D1`), upfront Phase MT-1 HTML mockups comparing Deep Dark-Tinted vs Lighter Frosted Glass (`MT-D5`, `MT-D8`), Dark-only anti-slop retirement (`MT-D2`), UI-only CI fast path (`MT-D7`), `localStorage`-only persistence (`MT-D3`), `/settings`-only switcher (`MT-D4`), and smart Canary verification (`MT-D6`).
