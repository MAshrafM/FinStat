# FinStat Audit v4 — Verified Findings Register (`main@0aed553`)

**Audit Date:** 2026-12-29  
**Baseline Commit:** `main@0aed553`  
**Audit Scope:** Full-stack read-only inspection across 3 lenses: (1) Backend Security & Auth, (2) Financial Integrity, Database & Backup, and (3) Frontend Security, Privacy Mode, UX & PWA Readiness.  
**Rule:** Every finding below is verified directly against current source files and line numbers — zero assumptions carried over from Audit v1/v2/v3.

---

## Summary Counts

| Severity | Count | Assigned Phase |
| :---: | :---: | :--- |
| **P0 (Critical)** | **3** | `P0a` (`INT-001`, `INT-002`), `P0b` (`BKP-001`) |
| **P1 (High)** | **12** | `P0a` (`SEC-001`, `SEC-002`, `INT-003`–`INT-006`, `DB-001`), `P0b` (`BKP-002`, `FE-001`–`FE-004`) |
| **P2 (Medium)** | **11** | `P0a` (`SEC-003`, `SEC-004`), `P0b` (`INT-007`, `FE-005`–`FE-009`), `P3` (`PWA-001`) |
| **P3 (Low)** | **5** | `P0a` (`SEC-005`, `SEC-006`), `P0b` (`FE-010`, `DB-002`) |

---

## 1. Critical Findings (`P0`)

| ID | Area | File & Lines | Verified Finding | Target Phase |
|---|---|---|---|---|
| **INT-001** | Ledger Atomicity | `backend/services/ledgerService.js:948-951, 974-1001, 1157-1196, 1214-1277` | `updateExpenditure`, `deleteExpenditure`, and `restoreExpenditure` read the target `Expenditure` **outside** `executeInTransaction` (before acquiring `User.ledgerVersion` lock) and compute deltas from that stale outer doc. Concurrent delete/restore requests serialize on the lock and apply `applyAccountDeltas` + `propagateBalanceChanges` **twice**, corrupting `BankAccount` and running balances. | `P0a` |
| **INT-002** | Card Bridge Integrity | `backend/routes/creditCards.js:259-260, 337-357`; `backend/utils/cardPaymentBridge.js:62-77` | `PUT /api/credit-cards/transactions/:id` updates `linkedExpenditureId.date` directly via `Expenditure.updateOne` without recomputing `runningBalances`. Because `calculatePreviousBalance` does not exclude `Credit Card` rows, moving a card purchase forward plants a stale historical balance snapshot at the new date. | `P0a` |
| **BKP-001** | Disaster Recovery | `backend/utils/backupExporter.js:10-36` | **7 active tenant financial collections** are missing from `COLLECTIONS_TO_EXPORT`: `recurringbills`, `goals`, `loans`, `people`, `categories`, `networthsnapshots`, and `accountdelegations`. Additionally, `pendingsmstransactions` (contains sensitive `rawBody`) should be explicitly listed in `BLOCKED_COLLECTIONS`. | `P0b` |

---

## 2. High Findings (`P1`)

| ID | Area | File & Lines | Verified Finding | Target Phase |
|---|---|---|---|---|
| **SEC-001** | RBAC / Delegation | `backend/routes/users.js:240-257`; `backend/services/userDelegationService.js:153-187, 196-239`; `backend/utils/authHelpers.js:11-17` | **Viewer-Role Transitive Delegation Bypass:** `POST /api/users/delegations` omits `authorize(['admin', 'manager'])` and `req.canModify`. A read-only `viewer` (whose `managedBy` points to Manager `M`) can delegate access to arbitrary user `A`; when `A` switches into the viewer account, `getEffectiveUserId()` resolves `managedBy` to `M`, leaking `M`'s financial data without `M`'s consent. | `P0a` |
| **SEC-002** | Token Isolation | `backend/routes/smsIngest.js:47-92`; `backend/services/smsIngestService.js:172-228` | **Delegated Session SMS Token Persistence:** `/api/sms-ingest/token` (`GET`/`POST`/`DELETE`) omits `blockDelegatedSession`. A `full_access` delegate can mint/rotate a persistent `fs_sms_...` token on the delegator's `User` doc that survives delegation revocation. | `P0a` |
| **INT-003** | Rights Concurrency | `backend/services/rightsIssueService.js:155-188, 207-241, 258-290` | `sellRights`, `exerciseRights`, and `expireRights` check `getAvailableRightsSummary` inside `executeInTransaction(..., { acquireLedgerLock: false })`. Concurrent calls read the same snapshot and perform disjoint `Trade` inserts, allowing negative rights balances. | `P0a` |
| **INT-004** | `last4` Routing Race | `backend/routes/creditCards.js:57-74, 81-108, 149-158`; `backend/models/CreditCard.js:24` | `POST /cards` and `PUT /cards/:id` run `assertUniqueLast4ForUser` outside `executeInTransaction`, and `POST /cards/:id/restore` skips `assertUniqueLast4ForUser` entirely, allowing duplicate `last4` values that misroute incoming SMS. | `P0a` |
| **INT-005** | SMS Dedup Race | `backend/services/smsIngestService.js:258-312`; `backend/models/PendingSmsTransaction.js:107` | `ingestMessage` checks `findOne({ user, dedupHash })` then `create()`, while `{ user: 1, dedupHash: 1 }` is non-unique — concurrent MacroDroid retries can create duplicate pending items. | `P0a` |
| **INT-006** | Net Worth Accuracy | `backend/services/netWorthService.js:59-67, 68-107` | (1) `$max: [0, { $subtract: [...] }]` discards negative credit-card refund rows (overstating debt vs. `creditCardService.js:294-297`); (2) `.catch(() => null)` / `.catch(() => [])` silently converts transient DB errors into `0` assets/liabilities. | `P0a` |
| **DB-001** | Soft-Delete Leak | `backend/services/statementImportService.js:320` | `CategorizationRule.find({ user: userId, isActive: true })` omits `deletedAt: null`, so soft-deleted rules match during CSV/XLSX import previews. | `P0a` |
| **BKP-002** | Backup Security & Restore | `backend/utils/backupExporter.js:52-54, 68-74, 124-126, 155-157`; `backend/utils/backupImporter.js:26-117, 427-433` | (1) Per-user backup filters `users` by `user` instead of `_id` (always exports `users: []`); (2) `REDACTED_USER_BACKUP_FIELDS` omits `smsIngestTokenHash`/`smsIngestTokenCreatedAt`; (3) standalone restore drops `partialFilterExpression` / TTL index options & misses `creditcards.limitInPiastres` / `cardpayments.amountInPiastres` backfills. | `P0b` |
| **FE-001** | Multi-Tenant UI Leak | `frontend/src/components/common/NotificationBell.js:44-80` | `NotificationBell` fetches once on mount (`[]` deps) and never refetches when `userKey` changes on account switch, leaving the previous account's alerts visible; also silently shows `"All clear"` on API failure. | `P0b` |
| **FE-002** | Chart Theme Bug | `frontend/src/styles/chartTheme.js:115-153, 167-194`; `FinancialAnalyticsPage.js:163, 190-206`; `StockTrendsPage.js:123, 167-179` | `baseChartOptions(overrides)` and `doughnutDefaults(overrides)` spread `...overrides` *after* constructing `plugins`/`scales`, clobbering theme colors whenever callers pass overrides; analytics/trends pages also memoize palette with `[]` instead of `useChartPalette()`. | `P0b` |
| **FE-003** | Privacy Mode Leaks | `chartTheme.js:145-149`; `SmsQuickLogModal.js:183-191`; `TradeForm.js:439, 441, 627-634`; `FinancialAnalyticsPage.js:574-607`; `RecurringBills.js:785-786` | Chart Y-axis ticks render raw EGP amounts on canvas in Privacy Mode; `SmsQuickLogModal` fee/total, `TradeForm` Sell avg/target/Total Value, FIRE inputs, and `RecurringBills` Pay ConfirmModal lack `.fs-privacy-mask`. | `P0b` |
| **FE-004** | Idempotency Guard | `frontend/src/hooks/useSubmitGuard.js:49-57`; `AccountsPage.js:162-201`; `AddTradePage.js:22-33` | Callers swallow errors inside `runWithGuard`, causing it to clear `idempotencyKeyRef.current` even after network/timeout failures and defeating duplicate-submission protection on retry. | `P0b` |

---

## 3. Medium & Low Findings (`P2` / `P3`)

| ID | Severity | Area | File & Lines | Verified Finding | Target Phase |
|---|---|---|---|---|---|
| **SEC-003** | P2 | Rate Limiting | `backend/middleware/smsIngestAuth.js:19-36`; `backend/routes/smsIngest.js:25-29` | `smsIngestRateLimiter` uses non-distributed `MemoryStore` and keys pre-auth on arbitrary `X-SMS-Ingest-Token` headers (bypassable with random fake headers). Move to `MongooseRateLimitStore` with IP pre-auth limiter + post-auth per-user limiter. | `P0a` |
| **SEC-004** | P2 | Export Hardening | `backend/utils/backupExporter.js:92-110, 144-178`; `backend/routes/backup.js:57-63` | `buildXlsxBackup()` retains bcrypt `password` hashes and lacks formula-injection (`=,+,-,@`) neutralization; `GET /api/admin/backup/export` omits `exportRateLimiter`. | `P0b` |
| **SEC-005** | P3 | Info Disclosure | `backend/server.js:168-174, 202-209` | Unauthenticated `/api/health` returns raw `err.message` in 503 responses in production; replace with static codes (`'connect_failed'`, `'ping_failed'`). | `P0a` |
| **SEC-006** | P3 | Defense-in-Depth | `User.js:10-13`; `logger.js:4`; `errorHandler.js:21-28`; `routes/goals.js:41, 57, 74` | Add `select: false` to `User.password` (with `.select('+password')` in `routes/auth.js:136`); expand `SENSITIVE_KEY_PATTERN` (`rawBody`, `smsIngestToken*`, `cronSecret`, `encryptionKey`); strip raw conflicting `${value}` from E11000 409 message; use `getValidated()` in `routes/goals.js`. | `P0a` |
| **INT-007** | P2 | Float Drift, Indexes & Fractional Rollback | `ledgerService.js:325-328, 492, 545, 597, 778-781, 1106-1109`; `creditCards.js:853`; `BankAccount.js:84-85`; `RecurringBill.js:104-105`; `fractionalRealEstateService.js:394-469, 985-986` | Derive running-balance EGP from `fromPiastres()`; add `{ user: 1, deletedAt: 1, last4: 1 }` on `BankAccount` and cross-tenant cron index on `RecurringBill`; restore cancelled installments on `deleteExit` of `early_resale`; use `resolveExchangeRate` in `smsIngestService.js:413-417` for non-EGP card approvals. | `P0b` |
| **FE-005** | P2 | Stale Badge | `ExpenditureSubNav.js:55-67`; `SmsInboxPage.js:77-93` | SMS Inbox unread badge does not refresh after approve/dismiss on `/expenditures/sms-inbox` (dispatch lightweight `app:sms-inbox-changed` event). | `P0b` |
| **FE-006** | P2 | Fetch Races | `SmsInboxPage.js:35-57`; `StockTrendsPage.js:75-89`; `FinancialAnalyticsPage.js:98-138` | Missing `AbortController`/sequence guards on tab/ticker/range switches; `FinancialAnalyticsPage` all-or-nothing `Promise.all` breaks all 6 panels if one fails. | `P0b` |
| **FE-007** | P2 | Destructive Confirmations | `SettingsPage.js:363-383`; `SmsInboxPage.js:85-93`; `StockTrendsPage.js:112-121` | Missing `ConfirmModal` on SMS Token Rotate/Revoke, Quick Dismiss, and Watchlist Remove. | `P0b` |
| **FE-008** | P2 | SPA Nav, Modal A11y & Edit Error | `TradeForm.js:459`; `EditTradePage.js:17-21`; `RecurringBills.js:504-506, 559-575`; `AccountsPage.js:494-501`; `SmsQuickLogModal.js:40-76` | Fix `RecurringBills` modal Escape trap & mobile card `CreditCard` label; fix `EditTradePage` infinite spinner on error; prevent `SmsQuickLogModal` effect from resetting edits on array reference change; add Escape/backdrop close on `AccountsPage` modal; use `apiClient` cross-tab `storage` cache eviction. | `P0b` |
| **FE-009** | P2 | `apiClient` Refresh Edge Cases | `frontend/src/services/apiClient.js:150-158, 257-263, 573-592`; `AuthContext.js:143-148` | Dispatch `app:auth-change` even when `/auth/refresh` returns `{ token }` without `user`; cancel queued 401 subscribers when `callerSignal` aborts; clear `getResponseCache` on cross-tab `storage` logout. | `P0b` |
| **PWA-001** | P2 | Service Worker & Manifest | `frontend/public/sw.js:57-66`; `manifest.json:1-27`; `index.html:7, 13`; `registerServiceWorker.js:40` | Fix offline cache-miss `TypeError` in `sw.js`; add `push` & `notificationclick` listeners; align `theme_color` / `apple-touch-icon` / `maskable` icon; wire `app:sw-updated` reload prompt. | `P3` |
| **FE-010** | P3 | Hygiene | `SettingsPage.js:112-119`; `DataLoader.js:13-230`; `AccountsPage.js:68-70` | Use `AuthContext.updateUser()` in `SettingsPage`; remove unused `DataLoader.js` (contains banned raw hex); add `shouldShowErrorToast(err)` guards. | `P0b` |
| **DB-002** | P3 | Query Bounds | `recurringDetector.js:39-44`; `routes/creditCards.js:77`; `routes/mutualFundTrades.js:54` | Bound `recurringDetector` lookback window (12 months) and add `.lean()` on read-only queries. | `P0b` |
