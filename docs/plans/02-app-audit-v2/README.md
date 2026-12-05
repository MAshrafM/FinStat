# Plan 02: FinStat Comprehensive Application Audit v2 & Improvement Roadmap

> **Status**: Audit Complete (Phase 0) — **Awaiting User Approval of Implementation Roadmap**  
> **Audit Date**: 2026-12-05  
> **Preceding Baseline**: Audit v1 Closure (`v1.0–v1.6`), Dark Graphite UI Overhaul (`Phases 1A–14A`), Multi-Theme Expansion (`v1.8`, `MT-1–MT-6A`)  
> **Rule**: Zero application code was modified during Discovery & Audit. No implementation begins until the phased roadmap (`13-IMPLEMENTATION-ROADMAP.md`) is approved.

---

## Audit Deliverables Index

All audit artifacts are stored under `docs/plans/02-app-audit-v2/` per `AGENTS.md` §5.2 and structured for full finding-to-verification traceability:

| # | Document | Scope |
| :---: | :--- | :--- |
| **00** | [`00-AUDIT-OVERVIEW.md`](./00-AUDIT-OVERVIEW.md) | Executive summary, methodology, severity scorecard, top critical risks, governance |
| **01** | [`01-APPLICATION-DISCOVERY.md`](./01-APPLICATION-DISCOVERY.md) | Full-stack repository inventory, routes/models/services census, Vercel serverless constraints, CVE baseline, docs-vs-code drift |
| **02** | [`02-ARCHITECTURE-AND-DEPENDENCIES.md`](./02-ARCHITECTURE-AND-DEPENDENCIES.md) | System architecture, thin vs. fat routers, cross-module financial bridge graph, frontend context hydration, dependency risk |
| **03** | [`03-FUNCTIONAL-AUDIT.md`](./03-FUNCTIONAL-AUDIT.md) | **Domain A**: Financial accuracy, calculation engines, CRUD propagation, Net Worth parity, FX & timezone bugs (`AUD2-FUNC-*`) |
| **04** | [`04-BACKEND-AND-API-AUDIT.md`](./04-BACKEND-AND-API-AUDIT.md) | **Domain B**: Backend architecture, API contracts, error propagation, serverless reliability (`AUD2-BE-*`) |
| **05** | [`05-DATABASE-AND-PERFORMANCE-AUDIT.md`](./05-DATABASE-AND-PERFORMANCE-AUDIT.md) | **Domain C**: MongoDB connection pooling, indexes, soft-delete leaks, piastre gaps, N+1 & unbounded queries (`AUD2-DB-*`) |
| **06** | [`06-TRANSACTION-AND-DATA-INTEGRITY-AUDIT.md`](./06-TRANSACTION-AND-DATA-INTEGRITY-AUDIT.md) | **Domain D**: ACID gaps, duplicate records/cron payouts, write skew, HTTP idempotency & transaction design (`AUD2-TX-*`) |
| **07** | [`07-FRONTEND-AND-UX-AUDIT.md`](./07-FRONTEND-AND-UX-AUDIT.md) | **Domain E**: Frontend performance, cross-account stale data, 21-request dashboard fan-out, double-submit guards (`AUD2-FE-*`) |
| **08** | [`08-ERROR-HANDLING-AND-CONNECTIVITY-AUDIT.md`](./08-ERROR-HANDLING-AND-CONNECTIVITY-AUDIT.md) | **Domain F**: `apiClient` 401 deadlock, toast storms, zero offline/connection UX & **Unified Error/Connectivity Architecture** (`AUD2-ERR-*`) |
| **09** | [`09-SECURITY-AUDIT.md`](./09-SECURITY-AUDIT.md) | **Domain G**: Delegated `view_only` privilege escalation, refresh grace window, IDOR 403/404 oracles, CVEs, rate limiting (`AUD2-SEC-*`) |
| **10** | [`10-TESTING-AND-OBSERVABILITY-AUDIT.md`](./10-TESTING-AND-OBSERVABILITY-AUDIT.md) | **Domain H**: Test & CI gaps, zero structured logging, zero `X-Request-Id`, PII in logs, DB/FE telemetry (`AUD2-QA-*`, `AUD2-OBS-*`) |
| **11** | [`11-PRODUCT-GAPS-AND-FEATURE-ROADMAP.md`](./11-PRODUCT-GAPS-AND-FEATURE-ROADMAP.md) | **Domain I**: Orphaned Tax Summary API, ledger bridge gaps, Net Worth history, CSV import, Privacy Mode, carry-forward dispositions (`FEAT2-*`) |
| **12** | [`12-MASTER-FINDINGS-REGISTER.md`](./12-MASTER-FINDINGS-REGISTER.md) | Complete deduplicated register of all technical findings (`AUD2-*`) and product items (`FEAT2-*`) with severity, priority & target phase |
| **13** | [`13-IMPLEMENTATION-ROADMAP.md`](./13-IMPLEMENTATION-ROADMAP.md) | Controlled phased remediation & improvement plan (`A2-1` through `A2-8`) with acceptance criteria and verification gates |
| **14** | [`14-PHASE-EXECUTION-LOG.md`](./14-PHASE-EXECUTION-LOG.md) | Live traceability log linking phases, findings, commits, test runs, and final verification |

---

## Executive Snapshot (Verified 2026-12-05)

| Severity | Technical Findings (`AUD2-*`) | Product Opportunities (`FEAT2-*`) |
| :--- | :---: | :---: |
| **Critical** | **18** | — |
| **High** | **31** | 5 (P1 High-Value) |
| **Medium** | **26** | 5 (P2 Medium-Value) |
| **Low** | **7** | 2 (P3 Cleanup/Deferred) |
| **Total** | **82** | **12** *(+ Initiative 03: Fractional Real Estate)* |

> [!IMPORTANT]
> **Next Action**: Review [`00-AUDIT-OVERVIEW.md`](./00-AUDIT-OVERVIEW.md) and [`13-IMPLEMENTATION-ROADMAP.md`](./13-IMPLEMENTATION-ROADMAP.md), then approve Phase `A2-1` (or adjust phase ordering/scope) before any code modifications begin.
