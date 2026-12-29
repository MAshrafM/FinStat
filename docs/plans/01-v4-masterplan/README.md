# FinStat v4 Masterplan — Audit v4 Hardening & Next-Generation Features

**Status:** `Approved (V4.0 Foundation)` (`v1.4` — Household Edition, pinned to `main@0aed553`)  
**Master Action Plan:** [2026-12-29-v4-master-action-plan.md](./2026-12-29-v4-master-action-plan.md)  
**Verified Audit v4 Findings Register:** [00-AUDIT-V4-FINDINGS.md](./00-AUDIT-V4-FINDINGS.md)

---

## Phase Dashboard (11 Tight Phases across 5 Independently Shippable Releases)

| Release | Phase | Priority | Slug | Scope | Impl. Est. | Sub-Plan | Status |
| :---: | :---: | :---: | :--- | :--- | :---: | :--- | :---: |
| **V4.0** | **P0a-security** | **Must** | `p0a-security` | Backend Security (`SEC-001`–`SEC-006`, `$cond`+retry rate limiter, repo-wide `password` audit, `R15` audit logs) | 2.0–3.0 d | `phases/` *(pending)* | `Not Started` |
| **V4.0** | **P0b-A** | **Must** | `p0b-a-backup-restore` | 33-Coll/43-Model Exporter, Locked Single-Tx Tenant Restore, Safety Gate, & Rehearsed `mongodump` DR | 2.5–4.0 d | `phases/` *(pending)* | `Not Started` |
| **V4.0** | **P0a-integrity** | **Must** | `p0a-integrity` | Financial Atomicity & Governed Index Migration (`INT-001`–`INT-006`, `DB-001`, issuer-scoped `bank`/`institution` + `last4`) | 3.0–4.0 d | `phases/` *(pending)* | `Not Started` |
| **V4.0** | **P0b-B** | **Must** | `p0b-b-fe-reconciliation` | Frontend Reliability, Hot Indexes, `R21` Reconciliation (incl. loan receivables) & One-Time Drift Discovery/Repair | 2.0–3.0 d | `phases/` *(pending)* | `Not Started` |
| **V4.1** | **P1** | **Must** | `p1-sms-drift-tap-rule` | 4-State SMS Drift, Issuer+`last4` Match & Space-Punctuation Arabic/English 1-Tap Rule | 1.5–2.0 d | `phases/` *(pending)* | `Not Started` |
| **V4.1** | **P2** | **Must** | `p2-budget-pacing` | Variable-Spend-Only Budget Pacing (`Africa/Cairo`, committed bills separated, alert dedup `R19`) | 2.0–3.0 d | `phases/` *(pending)* | `Not Started` |
| **V4.2** | **P4a** | **Must** | `p4a-bnpl-thin-slice` | **Hard Gate: BNPL Matrix** + Thin BNPL UI, Due-Date Bell Alerts, Onboarding/`Valu` Migration & Backup Round-Trip | 5.0–7.5 d | `phases/` *(pending)* | `Not Started` |
| **V4.2** | **P4b** | **Should** | `p4b-bnpl-advanced` | Advanced BNPL Lifecycle (partial/penalties/refunds/reschedule/settlement quotes/dashboard) | 3.0–5.0 d | `phases/` *(pending)* | `Not Started` |
| **V4.3** | **P5a** | **Should** | `p5a-egypt-cpi-engine` | **Hard Gate: CAPMAS CPI Spec** + `CpiIndex` (Published-Only, Base Conversion, Revisions) + Fisher Engine | 3.0–4.0 d | `phases/` *(pending)* | `Not Started` |
| **V4.3** | **P5b** | **Should** | `p5b-real-returns-ui` | Real Wealth Dashboard & FIRE Historical vs. User-Assumed Inflation | 2.0–4.0 d | `phases/` *(pending)* | `Not Started` |
| **V4.4** | **P3** | **Could** | `p3-evening-digest-adr` | **Hard Gate: `ADR-04`** + Optional User-Visible Evening Digest (`18:00 UTC` / `~20:00–22:00 Cairo`) | 2.0–3.0 d | `phases/` *(pending)* | `Not Started` |

**Effort Envelope:** `V4.0` Foundation = `9.5–14.0 d` (`11.75 d` mid) · Core `Must` (`V4.0`–`V4.1` + `P4a`) = `18.0–26.5 d` (`22.25 d` mid) · Full Optional Scope = `28.0–42.5 d` (`35.25 d` mid; `+20%` contingency `~33.5–51.0 d`). Each release is independently "Done".
