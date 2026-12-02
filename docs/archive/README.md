# FinStat Completed Overhauls Archive

This directory preserves the complete planning, audit, implementation, and sign-off records for the two major overhauls completed in late 2026. These documents are **historical records** (read-only reference); active work belongs in [`docs/plans/`](../plans/README.md).

---

## Overhaul #1: Technical & Functional Audit Remediation (`01-audit-remediation/`)

- **Period**: 2026-10-15 → 2026-11-07
- **Scope**: Phases 0 through 8C (`24` sub-phases, `73` execution steps)
- **Closure Status**: **Closed** — `78 / 80` items resolved (`97.5%`), `2` formally deferred
- **Key Artifacts**:
  - [`01-audit-remediation/audit/ACTION_PLAN.md`](./01-audit-remediation/audit/ACTION_PLAN.md) — Authoritative remediation plan
  - [`01-audit-remediation/closure/ACTION_PLAN_CLOSURE_REPORT.md`](./01-audit-remediation/closure/ACTION_PLAN_CLOSURE_REPORT.md) — Formal closure & verification report
  - [`01-audit-remediation/closure/NEXT_PHASE_HANDOVER.md`](./01-audit-remediation/closure/NEXT_PHASE_HANDOVER.md) — Engineering handover baseline (`504` passing tests across `44` suites)

### Major Outcomes
1. **Security & RBAC Hardening**: `15m` stateless JWTs, $O(1)$ SHA-256 cookie-only refresh token rotation with `30s` grace window, Helmet, strict CORS whitelist, `escapeRegex` + `safe-regex` ReDoS defense, tenant-scoped IDOR fixes, viewer-role mutation lock (`AuthContext`, `<ProtectedAction>`, `<ViewOnlyBanner>`).
2. **Data Integrity & ACID Atomicity**: MongoDB replica set multi-document transactions for credit card settlements, paycheck YTD recalculations, and active debt payoff plan switches; non-destructive dynamic stock split multipliers (`appliedDynamically: true`).
3. **Calculation & Statutory Compliance**: Egyptian Social Insurance Law 148/2019 minimum insurable floor (EGP 2,000), Tax Law 175/2023 progressive slicing & personal exemption order, Option C MWRR cash flow boundary, integer-piastre installment amortization, multi-currency historical FX snapshots.
4. **Architecture & Features**: Pure domain services (`backend/services/`), decomposed dashboard coordinator (`<= 120` lines) + `useDashboardData` + 7 widgets, Lending Tracker (Module 23), Recycle Bin, Bill Scheduler, EJSON/XLSX backup engine, and Delegated Account Switcher (Family Office rollup).

### Formally Deferred Items (Carry-Forward to Audit v2)
- **`MF-SEC-005`**: Cloud object storage migration for file/receipt attachments (deferred to Cloud Storage phase).
- **`FEAT-010`**: Mobile native app companion (deferred to Mobile Native roadmap).

---

## Overhaul #2: Dark Graphite UI/UX Overhaul (`02-ui-dark-graphite/`)

- **Period**: 2026-11-08 → 2026-12-02
- **Scope**: Phases 1A through 14A (`37` sub-phases across all `65` rendering routes)
- **Closure Status**: **Signed Off & Complete** (`Phase 14A`, merge SHA `7517843`)
- **Key Artifacts**:
  - [`02-ui-dark-graphite/UI-UX-PLAN.md`](./02-ui-dark-graphite/UI-UX-PLAN.md) — Master design system & governance plan (v9, including §12 Retrospective & §13 Deferred items)
  - [`02-ui-dark-graphite/reference/`](./02-ui-dark-graphite/reference/) — Canonical HTML Reference Frames (`01-dense-table.html`, `02-form.html`, `03-dashboard.html`)
  - [`02-ui-dark-graphite/plans/`](./02-ui-dark-graphite/plans/) — All `74` per-phase implementation plans and Gate 19 walkthroughs
  - `02-ui-dark-graphite/snapshots/` *(local, gitignored)* — Local verification screenshots (`phase-4c`, `phase-7b`, `phase-9a..9c`, `phase-10a..10b`)

### Major Outcomes
1. **Tokenized Design System**: Single source of truth in `frontend/src/styles/tokens.json` generating `:root[data-fs-theme="dark"]` in `tokens.css` via `frontend/scripts/tokens.js`, consolidated `theme.css`, self-hosted IBM Plex Sans & IBM Plex Mono.
2. **8 Extracted UI Primitives**: `PageHeader`, `Card`, `StatTile`, `Button`, `Badge`, `Delta`, `EmptyState`, `Loading`.
3. **Responsive & Accessible**: D19 compact-expand mobile cards at `<= 768px` (`0px` horizontal overflow at `390px`), `65 / 65` routes passing Playwright `axe-core` WCAG 2.1 AA, `prefers-reduced-motion` and `forced-colors` support.
4. **Automated Enforcement & Verification**: Stylelint anti-slop rules, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `104 / 104` Jest suites (`778` tests), and `334 / 334` visual regression baselines in `D:\Projects\FinStat-visual-baselines`.
5. **Multi-Theme Door Preserved (D22)**: Scoped `:root[data-fs-theme="dark"]` token block, attribute-existence `[data-fs-theme]` CSS selectors across all stylesheets, runtime `getChartPalette()` in `chartTheme.js`, and unconditional `data-fs-theme` attribute application in `App.js`.

### Deferred Items (Carry-Forward to Multi-Theme & Audit v2)
- **Multi-Theme Architecture (D22 T2/T3)** → Now scheduled in [`docs/plans/01-multi-theme-expansion/`](../plans/01-multi-theme-expansion/README.md).
- **Print Stylesheet, RTL/Arabic, Privacy Mode (mask balances), Themed 404 Page, `@layer` Migration, Storybook** → Candidates for evaluation in [`docs/plans/02-app-audit-v2/`](../plans/02-app-audit-v2/README.md).
