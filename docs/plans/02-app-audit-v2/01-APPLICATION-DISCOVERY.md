# 01 — Application-Wide Discovery & Baseline Census

> **Verified Against**: Actual repository files on `main` (2026-12-05)

---

## 1. Repository & Stack Census

| Layer | Technology | Verified Inventory |
| :--- | :--- | :--- |
| **Frontend** | React `19.1.1`, React Router `7.7.1`, Chart.js `4.5.0`, `react-scripts 5.0.1` (CRA), Playwright `1.49.0` | **74 `<Route>` declarations** (`62` active protected routes, `10` redirects, `1` `*` landing, `1` `ProtectedRoute`), **64 `React.lazy` chunks**, **10 Contexts** (`Auth`, `Toast`, `Theme`, `Data`, `Gold`, `MF`, `Cert`, `Curr`, `Bank`, `Credit`), **105** Jest test files + **2** standalone suites + **31** Playwright visual specs |
| **Backend** | Node.js, Express `5.1.0`, Mongoose `8.16.5`, Zod `4.4.3`, Helmet `8.3.0`, JWT, Speakeasy 2FA | **28** route files, **8** domain services, **31** Mongoose models, **6** middleware files, **4** cron/job files, **25** Zod schema files, **5** migrations, **47** unit test files + **62** integration test files |
| **Deployment** | Vercel (`backend/vercel.json`, `frontend/vercel.json`) + MongoDB Atlas Replica Set | Backend: `@vercel/node` entrypoint `backend/index.js` + 2 Vercel Crons (`/api/jobs/daily-maintenance` `0 2 * * *`, `/api/jobs/forex-revaluation` `0 18 * * *`). Frontend: `deploymentEnabled: false` in `frontend/vercel.json`. |
| **CI/CD** | GitHub Actions (`.github/workflows/ci.yml`) | Syntax check (`node -c` on 4 files), backend Jest on MongoDB 6.0 RS, frontend build + Jest + Stylelint + token/tone/ratchet + diff-only ESLint |

---

## 2. Backend Inventory (Verified File-by-File)

### 2.1 Entrypoints, Config & Middleware
- **Entrypoints**: `backend/index.js` (5L, exports `server.js`), `backend/server.js` (233L)
- **Config**: `backend/config/db.js` (57L), `backend/config/envValidator.js` (43L), `backend/config/verifyTransactionSupport.js` (64L)
- **Middleware (6)**: `auth.js` (37L), `authorize.js` (32L), `cronAuth.js` (46L), `errorHandler.js` (82L), `rateLimiter.js` (21L), `validate.js` (71L)
- **Background Jobs (4)**: `certificatePayoutJob.js`, `dailyMaintenanceJob.js`, `forexRevaluationJob.js`, `recurringJob.js`

### 2.2 Express Routers (28 Files) & Service Delegation
- **Thin Controllers (5)**: `expenditures.js` (244L -> `ledgerService`), `paychecks.js` (131L -> `payrollService`), `trade.js` (153L -> `tradeExecutionService`), `jobs.js` (34L -> `jobs/*`), `reports.js` (52L -> `comprehensiveReportService`, `taxSummaryReportService`).
- **Hybrid Routers (5)**: `lendingLoans.js` (348L), `lendingPersons.js` (272L), `portfolio.js` (172L), `taxBrackets.js` (102L), `backup.js` (152L).
- **Fat Routers (18)**: `creditCards.js` (**975L**), `users.js` (586L), `auth.js` (514L), `admin.js` (476L), `salaryProfiles.js` (441L), `certificates.js` (415L), `export.js` (317L), `mutualFundTrades.js` (310L), `currency.js` (301L), `golds.js` (299L), `debtPayoff.js` (224L), `budgets.js` (212L), `realEstates.js` (193L), `categorizationRules.js` (169L), `recurringSuggestions.js` (158L), `categories.js` (143L), `corporateActions.js` (107L), `socialInsurance.js` (71L).

### 2.3 Mongoose Models (31 Files)
`AccountDelegation`, `Budget`, `CardPayment`, `CardTransaction`, `CategorizationRule`, `Category`, `Certificate`, `CorporateAction`, `CreditCard`, `Currency`, `DebtPayoffPlan`, `Expenditure`, `ForexRateHistory`, `Gold`, `Loan`, `LoanTransaction`, `LoginAudit`, `MarketPriceCache`, `MutualFundTrade`, `Paycheck`, `Person`, `RealEstate`, `RebalancingTarget`, `RecurringBill`, `RecurringSuggestion`, `RefreshToken`, `SalaryProfile`, `SocialInsurance`, `TaxBracket`, `Trade`, `User`.

---

## 3. Vercel Deployment & Serverless Constraints

1. **Unawaited Cold-Start DB Boot (`backend/server.js:194-224`)**: `startServer()` runs asynchronously on module import without an Express middleware awaiting `connectDB()`. Incoming cold-start requests race against DB connection, while `startServer()` runs `verifyTransactionSupport()` and two DB seeders on every cold start and calls `process.exit(1)` on error.
2. **Serverless Pool Size = 1 (`backend/config/db.js:10-13`)**: `maxPoolSize` defaults to `1` when `NODE_ENV === 'production' || process.env.VERCEL`, serializing all `Promise.all` queries and concurrent requests on a warm container.
3. **Missing Driver Timeouts (`backend/config/db.js:29-31`)**: Default 30s `serverSelectionTimeoutMS` exceeds Vercel Hobby's 10s limit.
4. **In-Memory Rate Limiting (`backend/middleware/rateLimiter.js`, `backend/routes/export.js`)**: `express-rate-limit` uses default `MemoryStore`, which does not share state across serverless instances or cold starts.
5. **At-Least-Once Vercel Crons (`backend/vercel.json:9-18`)**: `/api/jobs/daily-maintenance` and `/api/jobs/forex-revaluation` can fire concurrently or be retried, yet `certificatePayoutJob.js` lacks transactional/atomic deduplication.
6. **Frontend Vercel Config (`frontend/vercel.json:1-6`)**: Has `deploymentEnabled: false` and no SPA catch-all rewrite (`/* -> /index.html`); direct deep-links on Vercel would return 404 unless configured in Vercel project settings.

---

## 4. Dependency & CVE Baseline (`npm audit --omit=dev`, 2026-12-05)

| Package Scope | Total CVEs | Critical | High | Moderate | Low | Notable Packages |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Backend (prod)** | **11** | **2** | **7** | 2 | 0 | **Critical**: `mongoose@8.16.5` (NoSQL injection/prototype pollution), `proxy-addr` (IP spoofing). **High**: `jws` (HMAC verification), `xlsx@0.18.5` (unfixable prototype pollution & ReDoS), `axios`, `body-parser`, `follow-redirects`, `path-to-regexp`, `zod <4.6.6`. Also `multer@1.4.5-lts.1` (deprecated 1.x). |
| **Frontend (prod)** | **90** | **4** | **35** | 45 | 6 | Primarily driven by deprecated `react-scripts@5.0.1` (CRA) transitive dependencies (`webpack-dev-server`, `ws`, `postcss-load-config`, etc.), plus `@testing-library/*` mistakenly listed in `dependencies` instead of `devDependencies` (`frontend/package.json:6-9`). |

---

## 5. Documentation-vs-Code Drift Discovered

1. **HTTP Client**: `docs/ai-context/PROJECT_CONTEXT.md:14` states frontend uses **Axios** (`apiClient.js`); actual `frontend/src/services/apiClient.js` uses native **`fetch()`** (and `axios` is not even installed in `frontend/package.json`).
2. **Backend Thin-Controller Claim**: `PROJECT_CONTEXT.md:46` describes `backend/routes/*.js` as "Express thin controllers"; actual audit shows **18 of 28** routers remain fat routers with inline Mongoose queries and business logic.
3. **ACID Transaction Claim**: `AGENTS.md §5.2` lists ACID transactions for multi-document financial mutations as a verified invariant; actual audit shows **5 core financial modules** (Certificates, Gold, Currency, Mutual Funds, Trades) and partial Credit Card routes execute multi-document bridge writes **without transactions**.
4. **Orphaned & Dead Code**:
   - `GET /api/reports/tax-summary` is implemented and tested on the backend, with **zero** frontend consumers.
   - `frontend/src/components/Navbar.js` (`Navbar.css`) and 4 legacy pages (`CalendarAnalysis.js`, `FiscalAnalysis.js`, `SocialInsurancePage.js`, `TaxesPage.js`) have zero active routes/imports.
   - `frontend/src/components/Sidebar.js:212` still displays the old brand name `FinanceHub`.
   - `backend/package.json:20` includes unused `csv-parser`.
   - `ProtectedRoute.js:25` references non-existent route `/bank-accounts`.
5. **Git Secrets Hygiene**: Confirmed via `git ls-files` that `.env`, `.env.local`, `backend/_seeders/db_backup_*.{json,xlsx}`, and `.vercel/*` are **not** tracked in git.
