# FinStat Next Development Plans

This directory houses active and upcoming engineering initiatives following the completion of Overhaul #1 (Audit Remediation, Phases 0–8C) and Overhaul #2 (Dark Graphite UI Overhaul, Phases 1A–14A).

---

## Planned Initiatives

| # | Initiative | Directory | Primary Goal | Status |
| :---: | :--- | :--- | :--- | :---: |
| **01** | **Multi-Theme UI Expansion** | [`01-multi-theme-expansion/`](./01-multi-theme-expansion/README.md) | Shipped **Dark**, **Light**, **Blue Glass Metamorph**, and **Green Glass Metamorph** themes with `localStorage` persistence, anti-FOWT bootstrap, and 4-theme QA verification (`MT-1`–`MT-6A`). | `Complete` |
| **02** | **Application Audit v2** | [`02-app-audit-v2/`](./02-app-audit-v2/README.md) | Re-audit the post-overhaul codebase (security, performance, UX, architecture, product gaps) and produce an actionable Remediation & Improvement Plan v2. | Scoping |

---

## Sequencing Recommendation

1. **Can run sequentially or with Audit v2 discovery first**:
   - Running **Audit v2 Discovery** first gives a fresh baseline of frontend/backend debt and UX friction before building new themes.
   - Alternatively, **Multi-Theme Expansion** can start immediately because the D22 multi-theme architecture (`tokens.json`, `[data-fs-theme]` existence selectors, runtime `getChartPalette()`) is already in place from Overhaul #2.
2. **Every initiative follows a consistent folder convention**:
   - `README.md` — Scoped brief, goals, constraints, and status dashboard
   - `PLAN.md` — Approved phased implementation plan (once designed)
   - `plans/` — Per-sub-phase implementation plans and walkthroughs
   - `snapshots/` *(gitignored)* — Local visual artifacts

---

## Standing Governance Rules for Next Phases

1. **Branching**: One branch per sub-phase named `phase-*` so GitHub Actions CI runs automatically.
2. **CHANGELOG Discipline**: Update root [`CHANGELOG.md`](../../CHANGELOG.md) in the same PR as every completed sub-phase (newest entries at the top under `## [Unreleased]`).
3. **Invariant Preservation**: Do not violate backend/frontend invariants in [`docs/ai-context/PROJECT_INVARIANTS.md`](../ai-context/PROJECT_INVARIANTS.md) or [`AGENTS.md`](../../AGENTS.md) without an explicit recorded plan amendment.
4. **Local Verification Constraints**: Follow the local verification policy (`npx jest --runInBand <path>`, `npx eslint`, `npx stylelint`, `npm start`, PR-subset Playwright) and rely on CI for full production builds when local RAM is constrained.
