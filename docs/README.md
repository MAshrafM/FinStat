# FinStat Documentation Hub

> **Last Reorganized**: 2026-12-04  
> **Current Baseline**: Post-Audit Remediation (Phases 0–8C), Post-UI Dark Graphite Overhaul (Phases 1A–14A), & Post-Multi-Theme Expansion (Phases MT-1–MT-6A)  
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
│   ├── README.md                      # Next-phase roadmap & execution rules
│   ├── 01-multi-theme-expansion/      # Initiative 1: Light, Blue Glass & Green Glass Metamorph themes
│   └── 02-app-audit-v2/               # Initiative 2: Second comprehensive application audit
│
└── archive/                           # Completed historical overhauls
    ├── README.md                      # Executive summary of Overhauls #1 & #2
    ├── 01-audit-remediation/          # Overhaul #1: Security, ACID, Payroll, Decoupling (Phases 0–8C)
    └── 02-ui-dark-graphite/           # Overhaul #2: Dark Graphite Design System (Phases 1A–14A)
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

## 2. Next Development Plans (`docs/plans/`)

| Initiative | Status | Scope Summary | Entry Point |
| :--- | :---: | :--- | :--- |
| **01. Multi-Theme Expansion** | `Complete` (`v1.8`) | Shipped **Dark**, **Light**, **Blue Glass Metamorph**, and **Green Glass Metamorph** themes on top of the D22 `data-fs-theme` architecture, CSP-safe anti-FOWT bootstrap, `/settings` picker, reactive charts, and scoped glassmorphism (`MT-1`–`MT-6A`). | [`plans/01-multi-theme-expansion/MULTI-THEME-ACTION-PLAN.md`](./plans/01-multi-theme-expansion/MULTI-THEME-ACTION-PLAN.md) |
| **02. Application Audit v2** | `Complete` | Completed all 8 Audit v2 phases (`A2-1`–`A2-8c-3`), resolving security, ACID, DB performance, frontend resilience, Vite migration, observability, and all 12 product features (`FEAT2-001`–`FEAT2-012`). | [`plans/02-app-audit-v2/README.md`](./plans/02-app-audit-v2/README.md) |

See [`plans/README.md`](./plans/README.md) for how new initiatives are structured, tracked, and verified.

---

## 3. Completed Overhauls (`docs/archive/`)

| Overhaul | Period | Outcome | Entry Point |
| :--- | :---: | :--- | :--- |
| **01. Audit & Remediation (Phases 0–8C)** | Oct–Nov 2026 | Resolved `78 / 80` audit findings (`2` formally deferred), introduced ACID transactions, pure domain services, Egyptian statutory payroll compliance, RBAC hardening, and `504` baseline automated tests. | [`archive/01-audit-remediation/closure/ACTION_PLAN_CLOSURE_REPORT.md`](./archive/01-audit-remediation/closure/ACTION_PLAN_CLOSURE_REPORT.md) |
| **02. Dark Graphite UI Overhaul (Phases 1A–14A)** | Nov–Dec 2026 | Migrated all `65` routes to the flat dark graphite design system (`tokens.json` → `tokens.css`), extracted `8` UI primitives, established D19 mobile cards and D22 multi-theme hooks, `65 / 65` `axe-core` clean, `334 / 334` visual baselines verified. | [`archive/02-ui-dark-graphite/UI-UX-PLAN.md`](./archive/02-ui-dark-graphite/UI-UX-PLAN.md) |

Read [`archive/README.md`](./archive/README.md) for the consolidated summary and carry-forward items from both overhauls.

---

## 4. Related Root Documents

- [`AGENTS.md`](../AGENTS.md) — Guardrails, design tokens, banned patterns, D22 constraints, and next-phase instructions for AI coding agents.
- [`CHANGELOG.md`](../CHANGELOG.md) — Chronological record of all changes across Overhaul #1, Overhaul #2, and upcoming initiatives.
