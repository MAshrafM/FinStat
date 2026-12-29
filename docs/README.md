# FinStat Documentation Hub

> **Last Reorganized**: 2026-12-29  
> **Current Baseline**: Post-Audit v3 Roadmap, Emergency Cash Liquidity Ladder, Recurring Bills Credit Card Bridge, Mobile SMS Capture & Cash Dividend UX (`main@0aed553`)  
> **Verified Health**: `104+` Frontend Jest suites, `334` Backend tests, `264 / 264` Playwright route×theme `axe-core` & `390px` overflow checks (`65` routes + `/landing` × `4` themes), `81 / 81` 4-theme Canary tests, `334 / 334` root visual baselines verified, `0` Stylelint / `lint-tones.js` violations.

This directory is organized into three tiers: **Living Reference Docs**, **Upcoming & Active Plans**, and **Archived Overhauls**.

---

## Directory Map

```text
docs/
├── README.md                          # This navigation hub
├── ai-context/                        # Living AI onboarding, invariants, safe-change protocol
├── architecture/                      # Living system architecture (15 specs)
├── modules/                           # Living module deep-dives (23 business subsystems)
├── operations/                        # Living runbooks (Disaster Recovery)
│
├── plans/                             # Active & upcoming development initiatives
│   ├── README.md                      # Active roadmap & governance rules
│   └── 01-v4-masterplan/              # Active Initiative: Audit v4 Hardening & v4 Features (P0a–P5b)
│
└── archive/                           # Completed historical overhauls & initiatives
    ├── README.md                      # Executive summary of archived initiatives
    ├── 01-audit-remediation/          # Overhaul #1: Security, ACID, Payroll, Decoupling (Phases 0–8C)
    ├── 02-ui-dark-graphite/           # Overhaul #2: Dark Graphite Design System (Phases 1A–14A)
    ├── 03-multi-theme-expansion/      # Initiative 03: Light, Blue Glass & Green Glass Themes (MT-1–MT-6A)
    ├── 04-app-audit-v2/               # Initiative 04: Audit v2 Remediation & Product Features (A2-1–A2-8c-3)
    ├── 05-fractional-real-estate/     # Initiative 05: Fractional Real Estate (SAFE / Nawy Shares)
    ├── 06-audit-v3-roadmap/           # Initiative 06: Audit v3 Roadmap (W1a–W5b, Multi-Bank, Analytics, Rights, Trends)
    └── 07-mobile-sms-capture/         # Initiative 07: Mobile SMS & Notification Capture (SMS-001)
```

---

## 1. Living Reference Documentation

Consult these before modifying any production code:

| Folder | Purpose | Key Entry Point |
| :--- | :--- | :--- |
| **`ai-context/`** | AI coding agent onboarding, architectural invariants, blast-radius index, and safe-change workflow. | [`ai-context/PROJECT_CONTEXT.md`](./ai-context/PROJECT_CONTEXT.md) |
| **`architecture/`** | Ground-truth specs for system overview, frontend design system (§8), REST APIs, MongoDB schemas, security, testing, and [`MULTI_BANK_ACCOUNTS_DESIGN.md`](./architecture/MULTI_BANK_ACCOUNTS_DESIGN.md). | [`architecture/README.md`](./architecture/README.md) |
| **`modules/`** | Deep-dive specs and pre-modification safety checklists across all 23 FinStat business subsystems. | [`architecture/module-registry.md`](./architecture/module-registry.md) |
| **`operations/`** | Production SLAs, backup/restore procedures, Atlas PITR, and emergency incident runbooks. | [`operations/DISASTER_RECOVERY.md`](./operations/DISASTER_RECOVERY.md) |

---

## 2. Active Development Plans (`docs/plans/`)

| Initiative | Status | Scope Summary | Entry Point |
| :--- | :---: | :--- | :--- |
| **01. FinStat v4 Masterplan** | `Approved — V4.0` (`v1.4`) | 11 tight phases across 5 independently shippable releases (`V4.0`–`V4.4`, Household Edition on $0 Free M0): Audit v4 Security, 33-Coll Exporter & Single-Tx Restore, Atomicity & `R21` Reconciliation (`V4.0`), SMS Drift & Variable Budget Pacing (`V4.1`), Thin-First Egyptian BNPL (`V4.2`), CAPMAS CPI Real Wealth (`V4.3`), and Optional Evening `18:00 UTC` Digest (`V4.4`). | [`plans/01-v4-masterplan/2026-12-29-v4-master-action-plan.md`](./plans/01-v4-masterplan/2026-12-29-v4-master-action-plan.md) |

See [`plans/README.md`](./plans/README.md) for how new initiatives are structured, tracked, and verified.

---

## 3. Completed Overhauls & Initiatives (`docs/archive/`)

| Overhaul / Initiative | Period | Outcome | Entry Point |
| :--- | :---: | :--- | :--- |
| **01. Audit & Remediation (Phases 0–8C)** | Oct–Nov 2026 | Resolved `78 / 80` audit findings (`2` formally deferred), introduced ACID transactions, pure domain services, Egyptian statutory payroll compliance, RBAC hardening, and `504` baseline automated tests. | [`archive/01-audit-remediation/closure/ACTION_PLAN_CLOSURE_REPORT.md`](./archive/01-audit-remediation/closure/ACTION_PLAN_CLOSURE_REPORT.md) |
| **02. Dark Graphite UI Overhaul (Phases 1A–14A)** | Nov–Dec 2026 | Migrated all `65` routes to the flat dark graphite design system (`tokens.json` → `tokens.css`), extracted `8` UI primitives, established D19 mobile cards and D22 multi-theme hooks, `65 / 65` `axe-core` clean, `334 / 334` visual baselines verified. | [`archive/02-ui-dark-graphite/UI-UX-PLAN.md`](./archive/02-ui-dark-graphite/UI-UX-PLAN.md) |
| **03. Multi-Theme Expansion (MT-1–MT-6A)** | Dec 2026 | Shipped **Dark**, **Light**, **Blue Glass**, and **Green Glass** themes with anti-FOWT bootstrap, `/settings` picker, and reactive charts. | [`archive/03-multi-theme-expansion/MULTI-THEME-ACTION-PLAN.md`](./archive/03-multi-theme-expansion/MULTI-THEME-ACTION-PLAN.md) |
| **04. Application Audit v2 (A2-1–A2-8c-3)** | Dec 2026 | Completed all 8 Audit v2 phases, Vite migration, observability, and all 12 product features (`FEAT2-001`–`FEAT2-012`). | [`archive/04-app-audit-v2/README.md`](./archive/04-app-audit-v2/README.md) |
| **05. Fractional Real Estate (F1–F2)** | Dec 2026 | Shipped SAFE & Nawy Shares tracking, buy/sell tranches, installments, and cross-module Net Worth/Dashboard rollups. | [`archive/05-fractional-real-estate/README.md`](./archive/05-fractional-real-estate/README.md) |
| **06. Audit v3 Roadmap (W1a–W5b)** | Dec 2026 | Delivered latency optimization, test modernization, Multi-Bank & E-Wallet cutover, Advanced Analytics (TWR/FIRE/Anomalies), EGX Subscription Rights, and Stock Trends. | [`archive/06-audit-v3-roadmap/2026-12-13-audit-v3-master-action-plan.md`](./archive/06-audit-v3-roadmap/2026-12-13-audit-v3-master-action-plan.md) |
| **07. Mobile SMS Capture (SMS-001)** | Dec 2026 | Shipped scoped SHA-256 MacroDroid webhook, bilingual Egyptian SMS/notification parser, unified `last4` uniqueness, Pending SMS Inbox, and Quick-Log Modal. | [`archive/07-mobile-sms-capture/2026-12-26-mobile-sms-capture.md`](./archive/07-mobile-sms-capture/2026-12-26-mobile-sms-capture.md) |

Read [`archive/README.md`](./archive/README.md) for the consolidated summary and carry-forward items from both overhauls.

---

## 4. Related Root Documents

- [`AGENTS.md`](../AGENTS.md) — Guardrails, design tokens, banned patterns, D22 constraints, and next-phase instructions for AI coding agents.
- [`CHANGELOG.md`](../CHANGELOG.md) — Chronological record of all changes across Overhaul #1, Overhaul #2, and upcoming initiatives.
