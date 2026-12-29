# 02 — Architecture & Cross-Module Dependency Analysis

---

## 1. Current Full-Stack Request & Data Architecture

```mermaid
flowchart LR
    UI["React 19 SPA (64 lazy pages)"] --> API["apiClient.js (fetch + 401 queue + auto-toast)"]
    UI --> RawFetch["backupService.js (raw fetch — bypasses apiClient)"]
    API --> Express["Express 5 (backend/server.js)"]
    RawFetch --> Express
    Express --> MW["Helmet -> CORS -> express.json -> cookieParser"]
    MW --> Routes["28 Routers (5 thin, 5 hybrid, 18 fat)"]
    Routes --> Services["8 Domain Services (backend/services/)"]
    Routes --> Utils["Calculation & Bridge Utils (backend/utils/)"]
    Services --> Utils
    Utils --> Models["31 Mongoose Models"]
    Routes --> Models
    Models --> Mongo[("MongoDB Atlas RS (maxPoolSize=1 prod)")]
```

---

## 2. Cross-Module Financial Dependency & Bridge Matrix

FinStat's cash balances (`Bank`, `Cash`, `Prepaid`) live as materialized running balances on the `Expenditure` collection, maintained by `backend/utils/ledgerHelpers.js` and bridged from other modules via `backend/utils/incomeBridge.js` and `backend/utils/cardPaymentBridge.js`.

| Source Module | Create Bridge? | Update Amount/Date Sync? | Delete Reversal? | Restore Sync? | Wrapped in ACID Tx? |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Paychecks** (`payrollService.js`) | Yes (Inflow) | **NO** (metadata only) | Yes | **NO** | Create only (not restore) |
| **Stock Trades** (`tradeExecutionService.js`) | Yes (TopUp/Withdraw) | **NO** (metadata only) | Yes | Yes | **NO** |
| **Mutual Funds** (`mutualFundTrades.js`) | Buy & Coupon only (**Sell missing**) | **NO** (metadata only) | Yes | Yes | **NO** |
| **Gold** (`golds.js`) | Buy & Sale | **NO** (metadata only; sale edit ignored) | Yes | Yes | **NO** |
| **Certificates** (`certificates.js`, `certificatePayoutJob.js`) | Purchase, Interest, Withdrawal | **NO** (metadata only) | Purchase & Withdrawal only (**Interest payouts orphaned**) | Purchase only (**Withdrawal missing**) | **NO** |
| **Foreign Currency** (`currency.js`) | Purchase | **NO** (metadata only) | Yes | Yes | **NO** |
| **Credit Cards** (`creditCards.js`) | Purchase & Payment | **NO** (`PUT /payments/:id` drifts) | Partial (`paidAmount` not reversed) | **NO** | Payments only (not Tx CRUD or Delete) |
| **Real Estate** (`realEstates.js`) | **NONE** | N/A | N/A | N/A | **NO** |
| **Lending (P2P)** (`lendingService.js`) | **NONE** | N/A | N/A | N/A | Yes (loan+tx only) |

> [!CAUTION]
> Because `incomeBridge` sync functions only update `description` and `categories`, **every financial edit across 6 asset/income modules silently breaks cash ledger reconciliation**. Furthermore, 5 of those 6 modules perform multi-document writes outside MongoDB transactions.

---

## 3. Frontend Context Hydration & Coupling Analysis

`frontend/src/components/ProtectedRoute.js:17-74` dynamically wraps routes in 7 domain contexts (`DataProvider`, `GoldProvider`, `MFProvider`, `CertProvider`, `CurrProvider`, `BankProvider`, `CreditProvider`).

### Architectural Weaknesses Identified
1. **Mount/Unmount Thrashing**: Navigating `/dashboard` → `/certificates` → `/dashboard` unmounts and remounts all 7 providers, re-firing **21 concurrent HTTP requests** on every return to Dashboard.
2. **Zero Account-Switch Invalidation**: Switching delegated accounts via `AccountSwitcher` updates `AuthContext`, but none of the 7 providers re-fetch on `user?.id` change, and `MFContext`'s module-level `priceCache` (`Map`) is never cleared on logout/switch.
3. **Duplicated Client-Side Calculations**: `DataContext.js` fetches up to 1,000 raw trades and recomputes `walletBalance`, `totalCostBasis`, and `brokerMetrics` client-side—diverging from backend `costBasisEngine` and silently truncating histories >1,000 trades.
4. **Unmemoized Provider Values & Artificial Latency**: `ToastContext` and all 7 domain contexts pass unmemoized `value={{ ... }}` objects; 6 of 7 domain contexts sleep `300ms` in `finally` before clearing `isLoading`.
5. **Static Bundle Coupling**: While all 64 pages are `React.lazy`, `ProtectedRoute.js` statically imports all 7 domain contexts (pulling `lodash/isEqual` and all domain services into the initial entry bundle).

---

## 4. Target Architectural Direction (Post-Audit v2)

1. **Canonical Backend Services**: Extract remaining fat routers (`creditCards`, `auth`, `users`, `certificates`, `golds`, `currency`, `mutualFundTrades`) into `backend/services/` with a single canonical `netWorthService` and `ledgerBridgeService`.
2. **ACID + Idempotency Layer**: Standardize `executeInTransaction()` on `session.withTransaction()` with per-user ledger locking + `Idempotency-Key` middleware on all financial `POST` endpoints.
3. **Unified Frontend Transport & Connectivity Layer**: Harden `apiClient.js` (fix 401 queue rejection, caller `AbortController`, `FormData`/blob support, structured error types), introduce `ConnectionContext` (persistent offline banner + `/api/health` recovery), and establish a single-responsibility toast policy.
4. **Serverless-Safe MongoDB Access**: Per-request `connectDB()` middleware, explicit driver timeouts, `maxPoolSize: 5` on Vercel, compound `{ user, deletedAt, date }` indexes, and batched aggregations.
