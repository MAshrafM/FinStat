# Plan 02: Application Audit v2 & Improvement Roadmap

> **Status**: Scoping / Ready for Audit Execution  
> **Preceding Baseline**: Audit v1 Closure Report (`docs/archive/01-audit-remediation/closure/ACTION_PLAN_CLOSURE_REPORT.md`) + UI Overhaul Phase 14A Sign-Off  
> **Goal**: Conduct a fresh, evidence-based full-stack audit of FinStat to uncover current gaps, regressions, technical debt, performance bottlenecks, UX friction, and high-value product enhancements.

---

## 1. Why Audit v2 Now?

Since Audit v1 closed on 2026-11-07, FinStat underwent a massive 14-phase UI overhaul touching all 65 routes, CSS architecture, and frontend test suites. Audit v2 establishes a fresh ground-truth assessment across **code, architecture, UX, security, and product capabilities** so future development targets the highest-leverage improvements.

---

## 2. Carry-Forward Items from Overhauls #1 & #2

Review and decide disposition for all previously deferred items:

| Source | ID / Item | Previous Rationale | Audit v2 Question |
| :--- | :--- | :--- | :--- |
| Audit v1 | `MF-SEC-005` — Cloud object storage for attachments | Deferred to Cloud Storage phase | Still needed, or out of scope? |
| Audit v1 | `FEAT-010` — Mobile native app | Deferred to Mobile roadmap | Keep deferred, or evaluate PWA installability / offline caching? |
| UI Overhaul | Print stylesheet (`@media print`) | Non-goal in v1 | Should Comprehensive Financial Report & Statements get dedicated print layouts? |
| UI Overhaul | RTL / Arabic localization | Deferred (logical properties noted) | Is Arabic/RTL a priority for Egyptian users? |
| UI Overhaul | Privacy mode (mask balances) | Deferred product feature | Quick win for Dashboard & Nav? |
| UI Overhaul | Themed 404 page | `*` currently redirects to Landing | Replace catch-all with proper authenticated 404 view? |
| UI Overhaul | `@layer` CSS cascade & Storybook | Deferred post-Phase 12 | Worth adopting alongside Multi-Theme? |

---

## 3. Audit v2 Evaluation Dimensions

When executing Audit v2, produce findings across these 6 dimensions:

1. **Security & Auth Re-Audit**:
   - Check for any newly introduced IDOR, RBAC, XSS, CSRF, rate-limit, dependency CVE (`npm audit`), or secrets-hygiene gaps.
   - Verify `AUD-SEC-010` (paycheck PUT/DELETE 403 vs 404 consistency noted during Phase 5B.1a).
2. **Performance & Scalability (Frontend + Backend)**:
   - Frontend bundle size, code-splitting (`React.lazy` route chunks), Lighthouse / Core Web Vitals (LCP, CLS, INP), re-render profiling, and Chart.js memory cleanup.
   - Backend query plans, missing compound indexes, slow aggregations, serverless cold-start time, and memory usage.
3. **Architecture & Code Quality**:
   - Remaining fat routers outside `backend/services/` (Audit v1 extracted payroll, trades, expenditures, lending — what about credit cards, certificates, gold, real estate, portfolio?).
   - Frontend state/context duplication, stale hooks, dead code, and test flakiness or coverage gaps.
4. **Data Integrity & Financial Accuracy**:
   - Verify integer-piastre consistency across all models, multi-currency FX edge cases, soft-delete cascade consistency, and backup/restore round-trip fidelity.
5. **UX, Workflows & Accessibility**:
   - Friction in everyday user journeys (data entry speed, bulk import/CSV, search/filtering, keyboard shortcuts, empty states, error recovery, mobile `390px` ergonomics).
6. **Product Gaps & Feature Opportunities**:
   - Identify missing personal finance capabilities (e.g., net worth history snapshots/trends, goal tracking, bank/CSV statement import, tax year-end summary, notifications/alerts, PWA support).

---

## 4. Expected Deliverables (Stored in This Folder)

When Audit v2 runs, save its artifacts directly here:
- `BASELINE_ASSESSMENT.md` — Current metrics (test counts, coverage, bundle size, `npm audit`, route/module census)
- `MASTER_FINDINGS.md` — Severity-ranked technical & UX findings (`AUD2-*`)
- `PRODUCT_GAPS.md` — Functional gaps and high-value feature proposals (`FEAT2-*`)
- `ACTION_PLAN.md` — Phased remediation & feature roadmap with acceptance criteria and verification gates
- `PROGRESS.md` — Live execution tracker
