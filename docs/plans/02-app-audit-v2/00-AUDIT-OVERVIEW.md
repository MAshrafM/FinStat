# 00 — FinStat Comprehensive Audit v2: Executive Overview

> **Audit Date**: 2026-12-05  
> **Codebase Commit Baseline**: `main` (clean working tree, post-Multi-Theme Expansion `v1.8`)  
> **Audit Scope**: Full-stack evidence-based audit across all 9 mandatory domains (`A`–`I`)  
> **Code Modifications Made**: **None** (strict read-only discovery and audit)

---

## 1. Purpose & Methodology

This audit evaluates the entire **FinStat** personal finance platform (MongoDB, Express 5, React 19, Node.js, Vercel deployment) from first principles against the **actual current source code**. Existing documentation was treated as a starting map only and verified directly against code; every finding in this suite cites exact file paths, line numbers, concrete evidence, actual user/system impact, severity, priority, recommended fix, dependencies, implementation complexity, and verification method.

### Classification Criteria
- **Severity**:
  - **Critical**: Financial data loss/corruption, severe calculation distortion, unauthorized access/privilege escalation, or systemic integrity failures.
  - **High**: Major functional failures, duplicate financial operations, broken loading/error states, high-severity security vulnerabilities, or major reliability bottlenecks.
  - **Medium**: Significant performance, UX, maintainability, observability, or secondary functional issues.
  - **Low**: Minor improvements, hygiene, and technical debt.
- **Finding Types**: Every finding is explicitly tagged as **Confirmed Defect**, **Suspected Risk**, or **Improvement Opportunity**.

---

## 2. Severity Distribution by Audit Domain

| Domain | Document | Critical | High | Medium | Low | Total |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **A. Functional Correctness & Financial Accuracy** | `03-FUNCTIONAL-AUDIT.md` | 8 | 11 | 8 | 1 | **28** |
| **B. Backend Architecture & Reliability** | `04-BACKEND-AND-API-AUDIT.md` | 0 | 2 | 4 | 2 | **8** |
| **C. Database Performance & Integrity** | `05-DATABASE-AND-PERFORMANCE-AUDIT.md` | 2 | 11 | 7 | 1 | **21** |
| **D. Transaction Safety & Duplicate Operations** | `06-TRANSACTION-AND-DATA-INTEGRITY-AUDIT.md` | 5 | 4 | 2 | 0 | **11** |
| **E. Frontend Performance & Architecture** | `07-FRONTEND-AND-UX-AUDIT.md` | 1 | 3 | 3 | 1 | **8** |
| **F. Error Handling & Server Connection UX** | `08-ERROR-HANDLING-AND-CONNECTIVITY-AUDIT.md` | 1 | 3 | 1 | 1 | **6** |
| **G. Security & Data Protection** | `09-SECURITY-AUDIT.md` | 2 | 5 | 3 | 0 | **10** |
| **H. Testing & Observability** | `10-TESTING-AND-OBSERVABILITY-AUDIT.md` | 0 | 6 | 5 | 0 | **11** |
| **I. Product Gaps & Feature Completeness** | `11-PRODUCT-GAPS-AND-FEATURE-ROADMAP.md` | — | 5 (P1) | 5 (P2) | 2 (P3) | **12** |

*(Note: Cross-cutting defects such as Vercel cold-start DB handling and missing transactions are analyzed in their primary domain and cross-referenced in the deduplicated [`12-MASTER-FINDINGS-REGISTER.md`](./12-MASTER-FINDINGS-REGISTER.md), which tracks **82 unique technical findings** and **12 product initiatives**, with Fractional Real Estate extracted to Initiative 03.)*

---

## 3. Top 12 Most Urgent Risks (Immediate P0 Attention)

1. **Delegated `view_only` Privilege Escalation & 2FA Account Takeover (`AUD2-SEC-001` — Critical)**: A `view_only` delegate can call `POST /api/users/delegations` to grant themselves `full_access`, modify the delegator's profile, or enable 2FA with an attacker-controlled secret (`backend/routes/users.js:81-131, 385-472`, `backend/routes/auth.js:406-483`).
2. **Double-Application of Stock Splits (`AUD2-FUNC-001` — Critical)**: `createSplitWizard` creates both a dynamic `CorporateAction` and a `Split` `Trade`; both `applyCorporateActions` and `costBasisEngine` multiply shares by `ratio`, turning 100 shares into 400 on a 2:1 split (`corporateActionEngine.js:124-180`, `costBasisEngine.js:186-197`).
3. **Four Divergent Net Worth Formulas (`AUD2-FUNC-002` — Critical)**: `fxService` double-counts Bank+Cash+Prepaid; `comprehensiveReportService` omits Bank+Cash+Prepaid and uses period buy volumes; Dashboard omits Cash+Prepaid; `portfolioService` drops overdrafts and omits liabilities/receivables.
4. **Systematic `incomeBridge` CRUD Update Drift (`AUD2-FUNC-004` — Critical)**: All 6 `sync*Expenditure` helpers only update `description`/`categories`, never `transactionValue`, `date`, `paymentMethod`, or running balances—permanently drifting cash balances on every asset/paycheck edit.
5. **Non-Taxable Salary Allowances Still Taxed (`AUD2-FUNC-003` — Critical)**: `salaryCalculator.js:212-224` passes `grossSalary` instead of `taxableIncome` to `calculateTax()`.
6. **Credit Card Payment & Balance Desynchronization (`AUD2-FUNC-005` — Critical)**: `POST /payments` never updates `CardTransaction.paidAmount`; `PUT/DELETE /payments/:id` never update linked expenditures or reverse `paidAmount`; `POST /payments/partial` silently over-debits bank on overpayment.
7. **Five Core Asset Modules Write Multi-Doc Bridges Without Transactions (`AUD2-TX-001` — Critical)** & **Duplicate Certificate Interest Payouts (`AUD2-TX-002` — Critical)**: Certificates, Gold, Currency, Mutual Funds, Trades, and partial Credit Card routes execute multi-collection writes outside MongoDB transactions; certificate payout cron has zero idempotency lock.
8. **Zero HTTP Idempotency Keys (`AUD2-TX-003` — Critical)** + **Missing Double-Submit Guards on 9 Financial Forms (`AUD2-FE-004` — High)**: Double-clicks, network retries, or timeouts after DB commit create duplicate expenditures, trades, card charges, and payments.
9. **Running-Balance Write Skew Phantom Read (`AUD2-TX-004` — Critical)** + **Manual Transaction Lifecycle Without Retry (`AUD2-TX-005` — Critical)**: Concurrent same-date expenditures for the same user read the same prior balance and commit without conflict, corrupting all subsequent running balances; `executeInTransaction()` does not retry `TransientTransactionError` / `UnknownTransactionCommitResult` and silently falls back to non-transactional execution.
10. **Vercel Serverless Cold-Start DB Race & `maxPoolSize=1` (`AUD2-DB-001`, `AUD2-DB-003` — Critical/High)**: No per-request `connectDB()` middleware; fire-and-forget `startServer()` runs seeding on every cold start and calls `process.exit(1)` on error; `maxPoolSize: 1` serializes all concurrent queries.
11. **`softDeletePlugin` Missing Hooks & 5 Active Soft-Delete Leaks (`AUD2-DB-005` — Critical)**: Soft-deleted `SocialInsurance` configs still drive payroll/tax calculations; soft-deleted `Expenditure` docs block `cardPaymentBridge` idempotency.
12. **Frontend 401 Refresh Deadlock, Cross-Account Stale Data & Zero Server Connection UX (`AUD2-ERR-001`, `AUD2-FE-001`, `AUD2-ERR-004` — Critical/High)**: Failed token refresh leaves queued promises permanently hung (stuck spinners); account switching displays the previous user's financial data; zero offline/server-down banner or reconnect recovery exists, while `apiClient` + callers cause double-toasting.

---

## 4. Governance & Next Steps

Per project rules:
1. All remediation is organized into **8 tightly scoped, sequential phases** (`A2-1` through `A2-8`) in [`13-IMPLEMENTATION-ROADMAP.md`](./13-IMPLEMENTATION-ROADMAP.md).
2. Each phase runs on its own `phase-*` branch, preserves all verified invariants (`AGENTS.md` §5.2), includes explicit acceptance criteria and automated verification tests, and updates `CHANGELOG.md` and `14-PHASE-EXECUTION-LOG.md`.
3. **Implementation is paused pending user review and approval of the roadmap.**
