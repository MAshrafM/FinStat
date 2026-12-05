# 12 — Master Findings Register (Deduplicated)

> **Total Tracked Items**: **82 Technical Findings (`AUD2-*`)** + **12 Product Opportunities (`FEAT2-*`)** *(plus Initiative 03: Fractional Real Estate extracted to `docs/plans/03-fractional-real-estate/`)*  
> **Status Legend**: `Open` (Audit Complete — Awaiting Roadmap Approval)  
> **Type Legend**: `Defect` = Confirmed Defect | `Risk` = Suspected Risk | `Improvement` = Architecture/Product Improvement

---

## 1. Security (`AUD2-SEC-*`)

| ID | Type | Sev | Pri | Module | Primary Files | Summary | Complexity | Target Phase | Status |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :---: | :---: | :---: |
| `AUD2-SEC-001` | Defect | **Critical** | P0 | Auth / Delegation | `routes/users.js:81-131,385-472`, `routes/auth.js:406-483` | `view_only` delegate can self-escalate to `full_access`, edit profile, or hijack 2FA | Low | `A2-1a` | Open |
| `AUD2-SEC-002` | Defect | **Critical** | P0 | Dependencies | `backend/package.json`, `frontend/package.json` | 11 backend prod CVEs (2 Critical: `mongoose`, `proxy-addr`; 7 High incl. `jws`, `xlsx`) & 90 frontend CVEs (CRA) | Med | `A2-1d` (BE) / `A2-7b` (FE) | Open |
| `AUD2-SEC-003` | Defect | **High** | P0 | Auth / Refresh | `routes/auth.js:286-316,354-357` | Logged-out refresh token usable for 30s; non-atomic refresh rotation race | Low | `A2-1a` | Open |
| `AUD2-SEC-004` | Defect | **High** | P0 | Multi-Tenant | 9 modules (`payrollService`, `ledgerService`, `budgets`, `currency`, `mutualFundTrades`, `admin`, etc.) | Cross-tenant IDOR existence oracle (`403` vs `404`, incl. `AUD-SEC-010`) | Med | `A2-1b` | Open |
| `AUD2-SEC-005` | Defect | **High** | P0 | Export | `routes/export.js:35-43,50-194,310` | Wrong tenant scope (`req.user.id`), soft-delete leak, CSV Formula Injection, raw 500 leak | Low | `A2-1b` | Open |
| `AUD2-SEC-006` | Defect | **High** | P1 | Rate Limiting | `middleware/rateLimiter.js`, `routes/export.js:19-30` | In-memory `MemoryStore` bypassed on Vercel serverless; no global API limiter | Med | `A2-1e` | Open |
| `AUD2-SEC-007` | Defect | **High** | P1 | RegExp / ReDoS | `routes/categories.js:82`, `utils/ruleEngine.js:24-31,66` | Unescaped RegExp in categories; `evaluateRules` runs regex on event loop without timeout | Low | `A2-1b` | Open |
| `AUD2-SEC-008` | Improvement | Med | P2 | Crypto / JWT | `utils/totpUtils.js:21-56`, `middleware/auth.js:26` | TOTP uses unauthenticated `aes-256-cbc` & no replay guard; `jwt.verify` omits `algorithms: ['HS256']` | Med | `A2-1a` | Open |
| `AUD2-SEC-009` | Defect | Med | P2 | Audit Logging | `auth.js`, `users.js`, `admin.js`, `backup.js` (`getClientIp`) | Trusts spoofable leftmost `x-forwarded-for` instead of Express `req.ip` | Low | `A2-1b` | Open |
| `AUD2-SEC-010` | Risk | Med | P2 | Refresh CSRF | `routes/auth.js:56,260,346` | `sameSite: 'none'` refresh cookie lacks `Origin`/`Referer` check on `/refresh` & `/logout` | Low | `A2-1a` | Open |

---

## 2. Transaction Safety & Duplicate Operations (`AUD2-TX-*`)

| ID | Type | Sev | Pri | Module | Primary Files | Summary | Complexity | Target Phase | Status |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :---: | :---: | :---: |
| `AUD2-TX-001` | Defect | **Critical** | P0 | Asset & Card Bridges | `certificates.js`, `currency.js`, `golds.js`, `mutualFundTrades.js`, `tradeExecutionService.js`, `creditCards.js` | 5 core modules + partial card routes execute multi-doc bridge writes outside transactions | High | `A2-2` | Open |
| `AUD2-TX-002` | Defect | **Critical** | P0 | Certificate Payouts | `jobs/certificatePayoutJob.js`, `incomeBridge.js:978-1057`, `routes/certificates.js:146-279` | Non-transactional payout cron & manual routes with zero idempotency -> duplicate deposits | Med | `A2-2` | Open |
| `AUD2-TX-003` | Defect | **Critical** | P0 | All Financial POSTs | `backend/routes/*.js`, `backend/middleware/` | Zero HTTP `Idempotency-Key` support -> retries/double-clicks create duplicate records | High | `A2-2` | Open |
| `AUD2-TX-004` | Defect | **Critical** | P0 | Ledger Balances | `utils/ledgerHelpers.js:138-258`, `services/ledgerService.js:222-279` | Running-balance write skew (phantom read) corrupts ledger under concurrent same-date writes | Med | `A2-2` | Open |
| `AUD2-TX-005` | Defect | **Critical** | P0 | Transaction Helper | `utils/ledgerHelpers.js:266-296` | Manual `startTransaction`/`commitTransaction` lacks transient/commit retry + silent non-tx fallback | Med | `A2-2` | Open |
| `AUD2-TX-006` | Defect | **High** | P0 | Recurring Bills | `services/ledgerService.js:522-593` | `payRecurringBill` reads bill outside tx -> double-click pays bill twice | Low | `A2-2` | Open |
| `AUD2-TX-007` | Defect | **High** | P1 | Trades & MF | `tradeExecutionService.js:240,342`, `mutualFundTrades.js:260` | TOCTOU race on available shares/units outside tx -> oversell possible | Med | `A2-2` | Open |
| `AUD2-TX-008` | Defect | **High** | P1 | Card Payments | `routes/creditCards.js:509-645` | Float `paidAmount` arithmetic + silent overpayment clamp while debiting full bank amount | Low | `A2-3` | Open |
| `AUD2-TX-009` | Defect | **High** | P2 | Salary Profiles | `routes/salaryProfiles.js` | Non-transactional `isDefault` toggle + no partial unique index | Low | `A2-2` | Open |
| `AUD2-TX-010` | Defect | Med | P2 | Recurring Cron | `utils/recurringDetector.js:144-177`, `models/RecurringSuggestion.js` | Non-atomic `findOne`+`create` without unique index -> duplicate suggestions | Low | `A2-2` | Open |
| `AUD2-TX-011` | Defect | Med | P2 | Forex Cron | `jobs/forexRevaluationJob.js:42-50`, `models/ForexRateHistory.js` | Upsert without unique index on `{ baseCurrency, date }` | Low | `A2-2` | Open |

---

## 3. Functional Correctness & Financial Accuracy (`AUD2-FUNC-*`)

| ID | Type | Sev | Pri | Module | Primary Files | Summary | Complexity | Target Phase | Status |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :---: | :---: | :---: |
| `AUD2-FUNC-001` | Defect | **Critical** | P0 | Stock Splits | `corporateActionEngine.js:124-180`, `costBasisEngine.js:186-197` | Double-application of stock splits (`ratio^2` shares, `price / ratio^2`) | Med | `A2-3` | Open |
| `AUD2-FUNC-002` | Defect | **Critical** | P0 | Net Worth | `comprehensiveReportService.js`, `fxService.js`, `useDashboardData.js`, `portfolioService.js` | Four divergent Net Worth formulas (double-counting & omissions across surfaces) | High | `A2-3` | Open |
| `AUD2-FUNC-003` | Defect | **Critical** | P0 | Payroll Tax | `utils/salaryCalculator.js:176-224`, `utils/taxCalculator.js:126` | Non-taxable salary components (`isTaxable: false`) are still taxed | Low | `A2-3` | Open |
| `AUD2-FUNC-004` | Defect | **Critical** | P0 | Ledger Bridges | `utils/incomeBridge.js` (6 `sync*` fns), `ledgerService.js:660`, `golds.js:230` | All 6 `sync*Expenditure` ignore amount/date/account edits; bridge records editable directly | High | `A2-3` | Open |
| `AUD2-FUNC-005` | Defect | **Critical** | P0 | Credit Cards | `routes/creditCards.js:425-496,619-636` | `POST /payments` never reduces `paidAmount`; `PUT/DELETE` desync expenditure & card balance | High | `A2-3` | Open |
| `AUD2-FUNC-006` | Defect | **Critical** | P0 | Mutual Funds | `routes/mutualFundTrades.js:104-192`, `utils/portfolioService.js:153-171,612-675` | `Sell` unbridged, no oversell check, broken cost basis, omitted from `getRealizedPnL` | Med | `A2-3` | Open |
| `AUD2-FUNC-007` | Defect | **Critical** | P0 | Portfolio XIRR | `utils/portfolioService.js:433-607,825-832` | XIRR includes salary Bank/Cash/Prepaid in terminal value without cash flows; omits cert inflows | Med | `A2-3` | Open |
| `AUD2-FUNC-008` | Defect | **Critical** | P0 | Reports | `services/comprehensiveReportService.js:116-594` | Counts Top-Ups/Transfers as spend, omits card purchases, uses `price` for dividends, returns loans in piastres | High | `A2-3` | Open |
| `AUD2-FUNC-009` | Defect | **High** | P1 | Rebalancing | `utils/rebalancingEngine.js:69-101` | Hallucinates broker cash from stock market value; omits real estate from allocation percentages | Low | `A2-3` | Open |
| `AUD2-FUNC-010` | Defect | **High** | P1 | Cost Basis | `utils/costBasisEngine.js:214-232` | `'average'` method `remainingCostBasis` wrong on bonus shares & re-entry cycles | Low | `A2-3` | Open |
| `AUD2-FUNC-011` | Defect | **High** | P1 | Payroll | `services/payrollService.js:233-241` | `!== false` overrides special disbursement `false` defaults for SI & Martyrs Fund | Low | `A2-3` | Open |
| `AUD2-FUNC-012` | Defect | **High** | P1 | Restore Flows | `payrollService.js:543`, `ledgerService.js:870`, `certificates.js:382-412` | Restore/delete flows orphan interest payouts & leave restored running balances/tax chains stale | Med | `A2-3` | Open |
| `AUD2-FUNC-013` | Defect | **High** | P1 | Installments | `utils/installmentAmortization.js:22-59` | `monthsPaid` off-by-one when Month 1 holds remainder piastres; unclamped local Date | Low | `A2-3` | Open |
| `AUD2-FUNC-014` | Defect | **High** | P1 | Credit Cards | `routes/creditCards.js:316-319,661-728,799-855` | Cycle mismatch across summaries, `cyclePaidInPiastres` ignored, min-payment double-count | Med | `A2-3` | Open |
| `AUD2-FUNC-015` | Defect | **High** | P1 | Reconciliation | `utils/reconciliationEngine.js:22-60` | Adds Refunds/Payments as positive charges & counts full installment principal | Low | `A2-3` | Open |
| `AUD2-FUNC-016` | Defect | **High** | P1 | Certificates | `utils/interestAccrual.js:25-31` | Accrues interest indefinitely past `maturityDate` | Low | `A2-3` | Open |
| `AUD2-FUNC-017` | Defect | **High** | P1 | Portfolio | `utils/portfolioService.js:637-639,693-696` | `getStockNetTopUps` fallback inflates invested; open-position dividends omitted from P&L | Low | `A2-3` | Open |
| `AUD2-FUNC-018` | Defect | **High** | P1 | Budgets | `comprehensiveReportService.js:410-429` | Diverges from `budgetCalculator.js` (counts `'S'`/`'na'` as budget spend, ignores splits) | Low | `A2-3` | Open |
| `AUD2-FUNC-019` | Defect | **High** | P1 | Expenditures | `services/ledgerService.js:742-755` | `updateExpenditure` does not re-validate existing `splits` on `transactionValue` change | Low | `A2-3` | Open |
| `AUD2-FUNC-020` | Defect | Med | P2 | Currency Utils | `utils/currencyUtils.js:8-29` | IEEE-754 rounding (`1.005 -> 100`) & `Infinity` bypass | Low | `A2-3` | Open |
| `AUD2-FUNC-021` | Defect | Med | P2 | Insurance | `utils/insuranceCalculator.js:40-45` | `null`/`""` share rates coerce to `0%` instead of `11%`/`18.75%` | Low | `A2-3` | Open |
| `AUD2-FUNC-022` | Defect | Med | P2 | Ledger Helpers | `utils/ledgerHelpers.js:72-109,225-232` | Self-transfer creates money out of thin air; float `$inc` drifts from piastres | Low | `A2-3` | Open |
| `AUD2-FUNC-023` | Defect | Med | P2 | Statement Cycle | `utils/statementCycle.js:6-32,101-116` | Local TZ shift + `.setMonth` March-31 overflow skips February | Low | `A2-3` | Open |
| `AUD2-FUNC-024` | Defect | Med | P2 | Debt Payoff | `routes/debtPayoff.js:85`, `debtPayoffCalculator.js:134-173` | Ignores `minimumPaymentFixed`; infinite-growth debt silently caps at 360 months | Low | `A2-3` | Open |
| `AUD2-FUNC-025` | Defect | Med | P2 | Lending | `services/lendingService.js:59-74` | Allows backdated `repay` creating negative intermediate running balance | Low | `A2-3` | Open |
| `AUD2-FUNC-026` | Defect | Med | P2 | Payroll | `services/payrollService.js:128-162,524` | Local `getFullYear()` in delete; `priorYtdGross` includes future paychecks in preview | Low | `A2-3` | Open |
| `AUD2-FUNC-027` | Defect | Med | P2 | FX / FE Parity | `fxService.js:31,114`, `formatters.js:9-18`, `useDashboardData.js:47`, `DataContext.js:149,226` | `formatCurrency` hardcodes `USD` (`$`) for EGP; CAGR hardcodes `2022`; `DataContext` truncates at 1,000 trades | Med | `A2-5` | Open |
| `AUD2-FUNC-028` | Defect | Low | P3 | FE Utils | `frontend/src/utils/helper.js:10,20-23` | `normDiv` inconsistent return type; typo `safePercet` | Low | `A2-5` | Open |

---

## 4. Database, Performance & Backend Architecture (`AUD2-DB-*`, `AUD2-BE-*`)

| ID | Type | Sev | Pri | Module | Primary Files | Summary | Complexity | Target Phase | Status |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :---: | :---: | :---: |
| `AUD2-DB-001` | Defect | **Critical** | P0 | DB Connection | `config/db.js:23-53`, `server.js:194-224` | No per-request `connectDB()` middleware on Vercel serverless | Med | `A2-4` | Open |
| `AUD2-DB-005` | Defect | **Critical** | P0 | Soft Delete | `utils/softDeletePlugin.js` + 6 query sites | Missing pre-query hooks + 6 active soft-delete leaks (`SocialInsurance`, `cardPaymentBridge`, `export`) | Med | `A2-1c` | Open |
| `AUD2-DB-002` | Defect | **High** | P0 | DB Timeouts | `config/db.js:29-31` | Missing `serverSelectionTimeoutMS` / `socketTimeoutMS` / `maxIdleTimeMS` (>10s Vercel limit) | Low | `A2-4` | Open |
| `AUD2-DB-003` | Defect | **High** | P0 | DB Pool | `config/db.js:10-13` | `maxPoolSize` defaults to `1` in prod/Vercel -> serializes all parallel queries | Low | `A2-4` | Open |
| `AUD2-DB-004` | Defect | **High** | P0 | DB Recovery | `config/db.js:46-48` | `process.exit(1)` inside `connectDB()` crashes Lambda; no `disconnected` cache reset | Low | `A2-4` | Open |
| `AUD2-DB-006` | Defect | **High** | P1 | Indexes | `models/Certificate.js:6-104` | Zero index on `user` -> full collection scan on every user query | Low | `A2-4` | Open |
| `AUD2-DB-007` | Defect | **High** | P1 | Indexes | `models/Expenditure.js` (22+ indexes) + 8 models | `Expenditure` index bloat (9 non-sparse `linked*Id` indexes); missing `{ user, deletedAt, date }` compounds | Med | `A2-4` | Open |
| `AUD2-DB-008` | Defect | **High** | P2 | Piastres | `Budget`, `Expenditure.splits`, `Paycheck`, `SalaryProfile`, `CardTransaction`, `RecurringSuggestion` | Float-only monetary fields violating integer-piastre invariant | High | `A2-4` | Open |
| `AUD2-DB-009` | Defect | **High** | P1 | Ref Integrity | `routes/creditCards.js:81,303,464,498`, `lendingPersons.js:225` | Missing cascade soft-delete on CreditCard/Person & missing expenditure re-link on restore | Med | `A2-3` | Open |
| `AUD2-DB-010` | Defect | **High** | P1 | N+1 Queries | `routes/creditCards.js:801-854,927-945` | `2*N` sequential `CardTransaction.aggregate()` loops in `/overall-summary` & `/utilization` | Med | `A2-4` | Open |
| `AUD2-DB-011` | Defect | **High** | P1 | N+1 Queries | `services/comprehensiveReportService.js:407-444` | Per-budget sequential `Expenditure.aggregate()` loop | Low | `A2-4` | Open |
| `AUD2-DB-012` | Defect | **High** | P1 | Write Loops | `forexRevaluation.js`, `cardPaymentBridge.js`, `payrollService.js`, `recurringDetector.js` | Sequential `await doc.save()` loops instead of `bulkWrite()` | Med | `A2-4` | Open |
| `AUD2-DB-013` | Risk | **High** | P2 | Ledger Scale | `utils/ledgerHelpers.js:194-240` | Full-ledger `updateMany` propagation on backdated edits inside tx | High | `A2-4` | Open |
| `AUD2-DB-014` | Defect | Med | P2 | Health Check | `server.js:94-104` | `/api/health` checks cached `readyState` without live `db.admin().ping()` | Low | `A2-4` | Open |
| `AUD2-DB-015` | Risk | Med | P2 | Budget Index | `models/Budget.js:62-68` | `autoIndex: false` prevents unique partial index creation on fresh DBs | Low | `A2-4` | Open |
| `AUD2-DB-016` | Improvement | Med | P2 | TTL / History | `models/LoginAudit.js`, `models/ForexRateHistory.js` | No TTL index on `LoginAudit`; redundant `date` indexes on `ForexRateHistory` | Low | `A2-4` | Open |
| `AUD2-DB-017` | Defect | Med | P2 | Unique Index | `models/RebalancingTarget.js:5-43` | Missing unique partial index on `{ user }` where `{ isActive: true }` | Low | `A2-4` | Open |
| `AUD2-DB-018` | Improvement | Med | P2 | Pagination | `golds`, `mutualFundTrades`, `creditCards`, `certificates`, `currency`, `realEstates`, `lendingPersons` | Unbounded `.find()` queries without pagination/hard limits | Med | `A2-4` | Open |
| `AUD2-DB-019` | Improvement | Med | P2 | Projections | `portfolioService.js` (12+ queries), `tradeExecutionService.js`, asset routes | Read-only queries omit `.lean()` and `.select()` | Low | `A2-4` | Open |
| `AUD2-DB-020` | Defect | Med | P1 | Atomic Scope | `routes/currency.js:207,261`, `routes/mutualFundTrades.js:214,252` | Non-atomic `findById` + unscoped `findByIdAndUpdate` | Low | `A2-1b` | Open |
| `AUD2-DB-021` | Improvement | Low | P3 | Indexes | `models/Loan.js`, `models/Person.js` | Redundant single-field `deletedAt`/`user` indexes | Low | `A2-4` | Open |
| `AUD2-BE-001` | Defect | **High** | P0 | Serverless | `server.js:194-224` | Cold-start seeding on every invocation + `process.exit(1)` crash loop | Med | `A2-4` | Open |
| `AUD2-BE-002` | Defect | **High** | P1 | API Safety | `routes/creditCards.js:336-416` | `GET /transactions/due/:cardId` executes `updateMany` DB writes (even for viewers) | Low | `A2-3` | Open |
| `AUD2-BE-003` | Defect | Med | P1 | Error Handling | `middleware/errorHandler.js:48-62`, `reports.js`, `server.js` | Malformed JSON/Multer/BSON return 500; manual `try/catch` in `reports.js`; no `unhandledRejection` handler | Low | `A2-5` | Open |
| `AUD2-BE-004` | Improvement | Med | P2 | Architecture | 18 fat routers (esp. `creditCards.js` 975L) | Extract pure domain services (`creditCardService`, `authService`, `userDelegationService`) | High | `A2-3` / `A2-7` | Open |
| `AUD2-BE-005` | Defect | Med | P1 | Family Rollup | `routes/users.js:536-572` | Hardcodes `totalDebts = 0` and runs sequential N+1 portfolio summaries | Low | `A2-3` | Open |
| `AUD2-BE-006` | Defect | Med | P1 | Validation | 7 endpoints (`creditCards`, `categories`, `lendingLoans`, `mutualFundTrades`, `socialInsurance`, `backup`, `reports`) | Missing Zod `validate` middleware & unclamped `months` param | Low | `A2-4` | Open |
| `AUD2-BE-007` | Defect | Low | P3 | RBAC | `routes/portfolio.js:79` | `POST /clear-cache` missing `req.canModify` check | Low | `A2-1b` | Open |
| `AUD2-BE-008` | Defect | Low | P3 | Hygiene | `admin.js:198`, `users.js:19`, `auth.js:280,360`, `package.json:20` | Orphaned `AccountDelegation` on user delete, unused imports, deprecated `clearCookie` `maxAge` | Low | `A2-7a` | Open |

---

## 5. Frontend, Error UX, Testing & Observability (`AUD2-FE-*`, `AUD2-ERR-*`, `AUD2-QA-*`, `AUD2-OBS-*`)

| ID | Type | Sev | Pri | Module | Primary Files | Summary | Complexity | Target Phase | Status |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :---: | :---: | :---: |
| `AUD2-FE-001` | Defect | **Critical** | P0 | Account Switch | `ProtectedRoute.js:124`, `AccountSwitcher.js:67`, 7 contexts, `MFContext.js:14` | Switching accounts displays previous user's stale financial data; `priceCache` never cleared | Low | `A2-1a` | Open |
| `AUD2-ERR-001` | Defect | **Critical** | P0 | Auth Refresh | `services/apiClient.js:45-86,175-231` | Failed 401 refresh drops queued promises (permanent stuck spinners); refresh fetch has no timeout | Low | `A2-1a` | Open |
| `AUD2-FE-004` | Defect | **High** | P0 | Forms | 9 financial forms/modals (`TradeForm`, `ExpenditureForm`, `CertificateForm`, 5 Card modals, `CertificateDetailPage`) | Missing `isSubmitting` double-submit guard -> duplicate financial records on double-click | Low | `A2-2` / `A2-5` | Open |
| `AUD2-ERR-003` | Defect | **High** | P0 | Toast UX | `services/apiClient.js:108,243,265`, 112 page `showToast` sites, `CertificateDetailPage.js:216` | `apiClient` auto-toast + page `catch` toasts cause double-toasting & polling toast storms | Med | `A2-5` | Open |
| `AUD2-ERR-004` | Defect | **High** | P0 | Connectivity UX | Entire `frontend/src` | Zero offline/server-down detection, persistent banner, `/api/health` probe, or reconnect UX | Med | `A2-5` | Open |
| `AUD2-ERR-002` | Defect | **High** | P1 | Cancellation | `services/apiClient.js:121-147,259-269` | Caller `signal` overwrites timeout; caller abort misclassified as 408 timeout + error toast | Low | `A2-5` | Open |
| `AUD2-FE-002` | Defect | **High** | P1 | Dashboard | `useDashboardData.js:53-163,429-450`, `Dashboard.js`, `ProtectedRoute.js:41` | 21-request fan-out (2 duplicates), broken `isLoading` (false on render 1), dead `error` state | Med | `A2-5` | Open |
| `AUD2-FE-003` | Defect | **High** | P1 | Context Perf | `ToastContext.js:48,78` + all 7 domain contexts | Unmemoized context `value` causes app-wide cascading re-renders | Low | `A2-5` | Open |
| `AUD2-ERR-005` | Defect | Med | P1 | Backup Client | `services/backupService.js:31,90`, `services/apiClient.js:115,143` | Raw `fetch()` bypasses `apiClient` (no 401 refresh, timeout, or error normalization) | Low | `A2-6` | Open |
| `AUD2-FE-005` | Defect | Med | P2 | Context Perf | 6 domain contexts (`Data`, `Bank`, `Credit`, `Curr`, `Gold`, `MF`) | Uncleaned artificial 300ms `setTimeout` delays & duplicate derived-state effects | Low | `A2-5` | Open |
| `AUD2-FE-006` | Improvement | Med | P2 | Caching / N+1 | `ProtectedRoute.js:17-74`, `AddCertificatePage.js`, `CreditCardPage.js:100-106` | Provider unmount/remount thrashing, stale cert list post-add, `1 + 3N` All-Cards API fan-out | Med | `A2-5` | Open |
| `AUD2-FE-007` | Improvement | Med | P2 | Complexity | Top 5 pages (801–1,265 lines), `ProtectedRoute.js:8-14` | Monolithic page files & static bundle coupling of 7 contexts + `lodash/isEqual` | High | `A2-7` | Open |
| `AUD2-ERR-006` | Defect | Low | P2 | Error Copy | `AddCardModal.js:40`, `AddTradePage.js:28`, `apiClient.js:170` | Exposes `"check the console"` strings to users; `isAuthEndpoint` checks un-normalized `url` | Low | `A2-5` | Open |
| `AUD2-FE-008` | Defect | Low | P3 | Cleanup | `SecuritySettingsPage.js:226,262,271`, `frontend/package.json:6-9` | Uncleaned timers/ObjectURL; `@testing-library/*` in `dependencies` | Low | `A2-7` | Open |
| `AUD2-QA-001` | Improvement | **High** | P1 | E2E Tests | `frontend/playwright.config.js`, `frontend/tests/e2e/` | Zero true full-stack E2E browser tests (all 31 Playwright specs mock APIs) | Med | `A2-6` | Open |
| `AUD2-QA-002` | Defect | **High** | P1 | Backup Tests | `backend/tests/integration/backupExportImport.test.js:89-116` | Backup/restore tests mock MongoDB with JS arrays; real BSON/index round-trip untested | Med | `A2-6` | Open |
| `AUD2-QA-003` | Defect | **High** | P1 | Cron Tests | `backend/tests/integration/jobsApi.test.js:32-70` | Zero behavioral/idempotency tests for forex revaluation, recurring detection, daily maintenance | Med | `A2-6` | Open |
| `AUD2-QA-004` | Improvement | **High** | P1 | Module Tests | `fxService`, `exchangeRateResolver`, `reconciliationEngine`, 5 routes | Zero dedicated unit/CRUD tests for core FX/reconciliation utilities & 5 routers | Med | `A2-6` | Open |
| `AUD2-QA-005` | Improvement | Med | P1 | Concurrency | `backend/tests/integration/` | Missing mid-tx rollback, write-skew concurrency & idempotency replay tests | Med | `A2-2` / `A2-6` | Open |
| `AUD2-QA-006` | Improvement | Med | P1 | CI Gates | `.github/workflows/ci.yml` | No backend ESLint, no coverage reporting, no `npm audit` gate, diff-only FE ESLint | Low | `A2-6` | Open |
| `AUD2-OBS-001` | Improvement | **High** | P1 | Logging | 49 runtime `console.*` calls across `backend/` | Zero structured JSON logging or field redaction | Med | `A2-6` | Open |
| `AUD2-OBS-002` | Improvement | **High** | P1 | Tracing | `server.js:23-112`, `errorHandler.js:50-56` | Zero `X-Request-Id` correlation IDs or HTTP access/latency metrics | Low | `A2-6` | Open |
| `AUD2-OBS-003` | Defect | Med | P1 | Log Privacy | `certificatePayoutJob.js:91`, `errorHandler.js:50`, `seederUser.js:36` | Logs EGP amounts, cert names, raw URLs, and seeder plaintext passwords | Low | `A2-6` | Open |
| `AUD2-OBS-004` | Improvement | Med | P2 | DB Telemetry | `config/db.js`, `server.js:94`, `ledgerHelpers.js:266` | No Mongoose lifecycle listeners, slow-query logging, or tx-abort metrics | Low | `A2-6` | Open |
| `AUD2-OBS-005` | Improvement | Med | P2 | FE Telemetry | `App.js:113`, `ErrorBoundary.js`, `index.js:20` | Root-only `ErrorBoundary` (no route/widget isolation or `ChunkLoadError` recovery); no-op Web Vitals | Low | `A2-5` / `A2-6` | Open |

---

## 6. Product & Feature Opportunities (`FEAT2-*`)

| ID | Pri | Module | Summary | Complexity | Target Phase | Status |
| :--- | :---: | :--- | :--- | :---: | :---: | :---: |
| `FEAT2-001` | P1 | Reports | Expose existing `GET /api/reports/tax-summary` API in frontend UI | Low | `A2-8a` | Open |
| `FEAT2-002` | P1 | Navigation | Add `/salary/simulator`, `/analytics/purchasing-power`, `/expenditures/bills` to Sidebar & fix `FinanceHub` -> `FinStat` | Low | `A2-8a` | Open |
| `FEAT2-003` | P1 | Shell / UX | Privacy Mode toggle (mask monetary balances globally) | Low | `A2-8a` | Open |
| `FEAT2-004` | P1 | Routing | Replace `*` LandingPage catch-all with themed `NotFoundPage` | Low | `A2-8a` | Open |
| `FEAT2-005` | P1 | Expenditures | Multi-facet search/filter bar + CSV/XLSX bank statement import wizard | Med | `A2-8b` | Open |
| `FEAT2-006` | P2 | Analytics | Historical `NetWorthSnapshot` trend chart + 30/90-day Cash Flow Runway | Med | `A2-8b` | Open |
| `FEAT2-007` | P2 | Ledger / Banking | Complete optional ledger bridges for Lending/Real Estate + design named `BankAccount` model | High | `A2-8c` | Open |
| `FEAT2-008` | P2 | Engagement | Proactive Due-Date Notifications bell + Financial Goals tracker | Med | `A2-8c` | Open |
| `FEAT2-009` | P2 | Printing | Shared `@media print` stylesheets for Statements, Tax Summary, Lending | Low | `A2-8c` | Open |
| `FEAT2-010` | P2 | Navigation | Global `Ctrl+K` Quick-Jump & Cross-Module Search palette | Med | `A2-8c` | Open |
| `FEAT2-011` | P3 | PWA | Phase 1 PWA installability (`manifest.json` alignment + Workbox app shell, integrated with `ConnectionContext`) | Med | `A2-8c` | Open |
| `FEAT2-012` | P3 | Hygiene | Remove verified dead legacy pages/components (`Navbar.js`, 4 unrouted pages) | Low | `A2-7a` | Open |
