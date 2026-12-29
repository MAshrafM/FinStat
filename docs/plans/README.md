# FinStat Active Development Plans

This directory houses **active and upcoming** engineering initiatives. Completed historical initiatives (`01-audit-remediation` through `07-mobile-sms-capture`) live read-only under [`docs/archive/`](../archive/).

---

## Active Initiatives

| # | Initiative | Directory | Primary Goal | Status |
| :---: | :--- | :--- | :--- | :---: |
| **01** | **FinStat v4 Masterplan** | [`01-v4-masterplan/`](./01-v4-masterplan/README.md) | 11 tight phases across 5 independently shippable releases (`V4.0`–`V4.4`, Household Edition on $0 Free M0): Audit v4 Security, 33-Coll Exporter & Single-Tx Restore, Atomicity & `R21` Reconciliation (`V4.0`), SMS Drift & Variable Budget Pacing (`V4.1`), Thin-First Egyptian BNPL (`V4.2`), CAPMAS CPI Real Wealth (`V4.3`), and Optional Evening `18:00 UTC` Digest (`V4.4`). | `Approved — V4.0` (`v1.4`) |

---

## Initiative Folder Convention

Every active initiative under `docs/plans/` follows a consistent structure:
- `README.md` — Initiative dashboard, phase status table, and standing governance rules
- `00-AUDIT-*-FINDINGS.md` — Codebase-verified audit findings register pinned to a baseline commit SHA
- `YYYY-MM-DD-*-master-action-plan.md` — Governed `plan-gov` v4.3 Master Action Plan (reviewed via `/review-plan` and approved before Phase 0 starts)
- `phases/` — Tight, independently governed per-phase sub-plans (`YYYY-MM-DD-phase-<slug>.md`) and walkthroughs

---

## Standing Governance Rules for Every Phase

1. **Plan & Review Before Code:** Every sub-phase uses `plan-gov` v4.3, passes `/review-plan`, and records explicit maintainer approval in §11 before modifying tracked source code.
2. **Branching:** One branch per sub-phase named `phase-v4-<slug>` so GitHub Actions CI runs automatically.
3. **CHANGELOG Discipline:** Update root [`CHANGELOG.md`](../../CHANGELOG.md) in the same PR as every completed sub-phase (newest entries at the top under `## [Unreleased]`).
4. **Invariant Preservation:** Do not violate backend/frontend invariants in [`docs/ai-context/PROJECT_INVARIANTS.md`](../ai-context/PROJECT_INVARIANTS.md) or [`AGENTS.md`](../../AGENTS.md) without an explicit recorded plan amendment.
5. **Local Verification Constraints:** Run targeted `npx jest --runInBand <path>`, `npx eslint --max-warnings=0`, `npx stylelint`, `node frontend/scripts/lint-tones.js`, and `node frontend/scripts/testid-guard.js` locally; rely on CI for full production builds and full-suite coverage runs.
