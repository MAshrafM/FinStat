# Phase 1a (`W1a`) — DB Safety Hotfix & Dashboard/Portfolio Latency Optimization

| Field | Value |
|---|---|
| **Title** | Phase 1a (`W1a`): Local-Only Test DB Allowlist Hotfix & Dashboard/Portfolio Latency Optimization |
| **Issue / ticket** | `AUDIT-V3-W1A` (Parent: `AUDIT-V3-MASTER` `v1.3.3` Approved) |
| **Baseline Commit SHA** | `main@c9e6713` |
| **Tier / Size / Confidence** | **T2** / **M** (5 isolated mergeable units `U1`–`U5` on `phase-a3-1a-db-guard-latency`) / **High** |
| **Tier reason and exclusion checks** | Modifies `backend/config/db.js`, core portfolio/dashboard/market-price/report services, 3 Mongoose model indexes, `ProtectedRoute.js`, `useDashboardData.js`, `PortfolioDashboard.js`, and `apiClient.js`. Touches DB indexes and core financial aggregation paths → T0 ineligible; `K2` (score 6) & `K8` (score 6) force at least T2. |
| **Plan version** | `v0.2` |
| **Date** | `2026-12-14` |
| **Status** | `Ready for Merge (All U1–U5 Verified)` |
| **Author** | Antigravity AI Agent |

### Change Log

| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| `v0.1` | 2026-12-13 | Initial governed sub-plan for `W1a` derived from approved Master Action Plan `v1.3.3` | Lock exact file edits, 5 mergeable units, and falsifiable tests before code changes | n/a |
| `v0.2` | 2026-12-14 | Applied `/review-plan` Round 1 findings: (1) MAJOR 1: explicit default `ttl: 0` (in-flight dedupe only; never TTL-cached) for all GET endpoints not on the `30s` allowlist; (2) MAJOR 2: `PortfolioDashboard.js` sources allocation data directly from `summaryData.allocations` (already returned by `portfolioService.js:1029`); (3) MINOR 1–3: `typeof BroadcastChannel !== 'undefined'` JSDOM guard, verified `status` field on `Gold.js` & `RealEstate.js`, and comma-delimited replica-set host parsing in `assertSafeTestUri(uri)`. Recorded maintainer approval. | Resolve both MAJOR & all 3 MINOR review findings prior to execution | n/a |

---

## 1. Summary

- **Problem / context:** On `main@c9e6713`, `backend/config/db.js:128-132` allows `NODE_ENV=test` callers to connect to remote Atlas URIs (18 legacy tests risk live data wipe); `/dashboard` mounts 7 legacy data providers (`ProtectedRoute.js:42-45`) firing **18+ HTTP calls** while discarding `/api/dashboard/summary` (`useDashboardData.js:107-121`); `portfolioService.js:58-1036` queries `Trade` 5× and other collections 3× serially; `dashboardSummaryService.js:41-65` runs `getAllHoldings()` 2× and `lendingService`/`CardTransaction` 3×; `PortfolioDashboard.js:30-104` amplifies `getAllHoldings()` 3–6×; `marketPriceService.js:90-370` has no in-flight coalescing and 16s–27s serial timeouts; `comprehensiveReportService.js:63-570` runs 19+ serial DB queries; 3 hot collections lack compound indexes; and `apiClient.js` has no endpoint-scoped caching or in-flight deduplication.
- **Goal:** Ship Commit 1's strict local-only DB test allowlist guard in `backend/config/db.js`, then eliminate Dashboard/Portfolio waterfalls (`18+` → `≤4` initial Dashboard requests; `3–6×` → `1×` Portfolio `getAllHoldings`; `≤1×` per collection in `portfolioService`), cap cold external price fetches to a shared `3.5s` deadline with cancellation & SWR, batch `comprehensiveReportService`, add 3 compound indexes, and add tenant-isolated endpoint-scoped `apiClient.js` caching — achieving `≥50%` measured warm backend query-duration reduction over a captured `main@c9e6713` baseline.
- **Non-goals:** UI/UX & Privacy Mode fixes (`W1b`), migrating the 18 legacy `connectDB()` test files (`W2a`), Multi-Bank schema (`W3a`), Analytics (`W4`), Stock Trends (`W5`).
- **Reversibility:** Two-way door across all 5 units (`U1`–`U5`); each unit lands as an isolated, independently revertible commit on `phase-a3-1a-db-guard-latency`.
- **Baseline (`main@c9e6713`):** Static code trace verified (`18+` Dashboard requests, `5×` `Trade` scans, `3–6×` `PortfolioDashboard` `getAllHoldings`, `16s–27s` price timeouts); `A3` shell import audit verified (`Sidebar.js`, `Navbar.js`, `AccountSwitcher.js` use only `AuthContext`/`ThemeContext`, zero legacy data contexts). Pre-change warm/cold backend query timing baseline captured in `U1` via a deterministic benchmark script on seeded RS DB before `U2`–`U5` edits.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance Criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R1a** | Shall | *(U1 — Commit 1 Hotfix)* `backend/config/db.js` shall enforce an **allowlist** when `NODE_ENV === 'test'`, parsing single-host and comma-delimited replica-set URIs (`mongodb://host1:port1,host2:port2/db`), permitting only `localhost`, `127.0.0.1`, `::1`, or in-memory `MongoMemoryReplSet` URIs and throwing immediately before `mongoose.connect()` on any remote host (blocking both `mongodb+srv://` and non-SRV `mongodb://...mongodb.net`). | **Given** `NODE_ENV=test` with `mongodb+srv://...` or `mongodb://cluster0.mongodb.net/...`, **When** `connectDB()` is called, **Then** it throws without calling `mongoose.connect()`; **And** both `mongodb://127.0.0.1:27017/finstat_test` and `mongodb://127.0.0.1:27017,127.0.0.1:27018/finstat_test?replicaSet=rs0` connect normally. | **Must** |
| **R1b-1** | Shall | *(U2 — Dashboard Consolidation)* `GET /api/dashboard/summary` shall include `realEstates`, `pendingRecurCount`, and `upcomingBills` (or dedicated lightweight fields); `useDashboardData.js` shall read all Dashboard metrics from `/api/dashboard/summary` (dropping all 7 legacy context imports); `/dashboard` and `/summary` shall be removed from `fullDataRoutes` in `ProtectedRoute.js:42-45`; `DashboardSummary.js` shall render `NetWorthTrendCard` and `CashFlowRunwayCard` in parallel with per-card skeletons instead of blocking behind full-page `<Loading />`. | **Given** an authenticated multi-asset user loading `/dashboard`, **When** the page mounts, **Then** `/dashboard` fires `≤4` initial HTTP requests (summary + trend + runway + notifications), zero legacy data providers mount, `DashboardSummary.js` stays `≤120` lines, and all existing `data-testid` attributes & displayed values remain identical. | **Must** |
| **R1b-2** | Shall | *(U3 — Backend Single-Pass, Batching & Indexes)* `portfolioService.js` shall fetch each collection `≤1×` via bounded `Promise.all` (`≤5`) and parallelize `getFundPrice`; `dashboardSummaryService.js` shall share one `portfolio` + `canonicalNetWorth` pass (`0` duplicate `getAllHoldings`/`lendingService`/`CardTransaction` calls); `PortfolioDashboard.js` shall lazy-init `costBasisMethod`, drop redundant `getPortfolioAllocation()` (sourcing allocation data directly from `summaryData.allocations` already returned by `portfolioService.js:1029` / `GET /api/portfolio/summary`, or unified `/overview`), and fix the double-fetch toggle bug (`1×` `getAllHoldings` per load/toggle); `comprehensiveReportService.js` shall batch independent queries into bounded `Promise.all` groups (`≤4`); compound indexes shall be added to `CardTransaction`, `Gold` (verified `status` field), and `RealEstate` (verified `status` field). | **Given** a multi-asset user calling `getPortfolioSummary`, `getDashboardSummary`, `generateComprehensiveReport`, or loading `/portfolio`, **When** executed on a cold cache, **Then** each collection is queried `≤1×` in `portfolioService`, `PortfolioDashboard` renders full allocation charts from `summaryData.allocations` while triggering `1×` `getAllHoldings` on mount & on FIFO toggle, warm backend query duration drops `≥50%` vs. `U1` baseline, and all existing financial calculations remain byte-identical. | **Must** |
| **R1b-3** | Shall | *(U4 — Market Price Coalescing, Cancellation & SWR)* `marketPriceService.js` shall coalesce concurrent in-flight requests per cache key, enforce a shared `3.5s` `AbortController` deadline, abort the underlying upstream request when subscriber count drops to `0` or `3.5s` expires, check MongoDB `MarketPriceCache` on cold memory miss (SWR returning `fresh\|stale\|unavailable\|degraded` + `priceTimestamp`), and guard cache writes by timestamp so a late/timed-out fetch never overwrites a newer cache entry. | **Given** 3 concurrent cold-cache callers to `getStockPrices`/`getGoldPrices` or a stalled upstream, **When** invoked, **Then** only 1 upstream HTTP request fires, stalled upstream resolves within `3.5s` with durable stale fallback, aborting all subscribers aborts upstream, and a late response with older timestamp cannot overwrite a newer cached price. | **Must** |
| **R1b-4** | Shall | *(U5 — Endpoint-Scoped `apiClient.js` Cache)* `apiClient.js` shall implement an in-memory-only (never persisted) GET cache with **explicit allowlist-only** policies: `30s` TTL ONLY for allowlisted summary/analytics routes (`/dashboard/summary`, `/portfolio/*`, `/reports/*`, `/analytics/*`); **`ttl: 0` (bypass TTL cache; in-flight dedupe ONLY) as the explicit default for ALL unlisted GET routes** as well as transactional routes (`/expenditures*`, `/bank-accounts*`, `/credit-cards*`, `/auth/*`); composite key `${effectiveUserId}:${accountContext}:${url}`, monotonic `mutationGeneration` included in the in-flight dedupe key AND checked on TTL cache write (`startGen === mutationGeneration`), decoupled caller `AbortSignal`s, and `typeof BroadcastChannel !== 'undefined'`-guarded `BroadcastChannel('finstat-cache-invalidation')` cross-tab purge. | **Given** `apiClient.get()` calls across summary, transactional, and unlisted endpoints (e.g. `/goals`, `/certificates`), **When** mutating (`POST`/`PUT`/`PATCH`/`DELETE`), switching user/account (`app:auth-change`), aborting 1 of 2 sibling callers, or writing in Tab A, **Then** transactional & unlisted GETs never hit TTL cache, post-mutation GETs never join pre-mutation in-flight GETs, late pre-mutation summary GETs never poison post-mutation cache, cross-tab `BroadcastChannel` purges Tab B (safely guarded in JSDOM), and aborting 1 caller leaves its sibling unaffected. | **Must** |

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

| ID | Assumption | Falsified if... | Method | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | Removing `/dashboard` & `/summary` from `fullDataRoutes` breaks zero child or shell components (`Sidebar`, `Navbar`, `AccountSwitcher`, `pages/dashboard/**`). | Any rendered component on `/dashboard` calls a legacy data context hook. | Already static-verified on `main@c9e6713`; re-verified by Dashboard integration test in `U2`. | `U2` | Agent |
| **A2** | Bounded `Promise.all` concurrency (`≤4–5`) in `portfolioService` & `comprehensiveReportService` fits within Vercel's `maxPoolSize: 5`. | Pool wait timeouts or `MongoPoolClearedError` occur under test load. | Run `a2_3dNetWorthAndReports.test.js` & `comprehensiveReportService.test.js` against RS. | `U3` | Agent |

- **Constraints**: Preserve all `data-testid` / `aria-label` (Invariant I5), `DashboardSummary.js ≤ 120` lines, zero raw hex/named colors, `eslint --max-warnings=0`, `testid-guard.js`, `calculations.spec.js` green.
- **Dependencies**: Zero new npm packages required (conditional `compression` deferred unless standalone latency profiling warrants it).
- **Open Questions**: _None._

---

## 4. Design and Proposed Changes (5 Isolated Mergeable Units)

- **Unit 1 (`U1` — Commit 1 DB Safety Hotfix + Baseline Benchmark)**:
  - `[MODIFY]` `backend/config/db.js`: Add `assertSafeTestUri(uri)` parsing `URL` / hostnames when `NODE_ENV === 'test'`; allow only `localhost`, `127.0.0.1`, `::1`, or `global.__MONGO_MEMORY_URI__`; throw `Error('Refusing to connect to non-local MongoDB URI in NODE_ENV=test')` otherwise.
  - `[NEW]` `backend/tests/unit/dbSafetyGuard.test.js` (`T1a`).
  - Capture pre-change warm backend timing baseline (seeded RS script measuring `getPortfolioSummary`, `getDashboardSummary`, `generateComprehensiveReport` query counts & ms).
- **Unit 2 (`U2` — Dashboard Consolidation)**:
  - `[MODIFY]` `backend/services/dashboardSummaryService.js` (include `realEstates` summary + `pendingRecurCount` + `upcomingBills` from existing services in one pass).
  - `[MODIFY]` `frontend/src/components/ProtectedRoute.js` (remove `/dashboard` and `/summary` from `fullDataRoutes`).
  - `[MODIFY]` `frontend/src/pages/dashboard/useDashboardData.js` (consume `/api/dashboard/summary` directly; remove all 7 legacy context hooks).
  - `[MODIFY]` `frontend/src/pages/DashboardSummary.js` (render `NetWorthTrendCard` & `CashFlowRunwayCard` in parallel without blocking behind full-page `<Loading />`, keeping `≤120` lines).
- **Unit 3 (`U3` — Backend Single-Pass, Batching, Indexes & `PortfolioDashboard` 1-Pass)**:
  - `[MODIFY]` `backend/utils/portfolioService.js` (single-pass `fetchPortfolioRawData` bounded `Promise.all` ≤ 5 + parallel `getFundPrice` + pure in-memory rollups).
  - `[MODIFY]` `backend/services/dashboardSummaryService.js` (share single `portfolio` + `canonicalNetWorth` computation).
  - `[MODIFY]` `backend/services/comprehensiveReportService.js` (3 bounded `Promise.all` batches ≤ 4 + pass shared data to `computeCanonicalNetWorth`).
  - `[MODIFY]` `backend/models/CardTransaction.js` (`{ user: 1, deletedAt: 1, status: 1, type: 1 }`), `backend/models/Gold.js` (`{ user: 1, deletedAt: 1, status: 1 }`), `backend/models/RealEstate.js` (`{ user: 1, deletedAt: 1, status: 1 }`).
  - `[MODIFY]` `frontend/src/pages/portfolio/PortfolioDashboard.js` (lazy `useState` for `costBasisMethod`, drop redundant `getPortfolioAllocation`, fix `handleMethodChange` double-fetch).
- **Unit 4 (`U4` — Market Price Coalescing, Cancellation & SWR)**:
  - `[MODIFY]` `backend/utils/marketPriceService.js` (per-key `inFlight` map with subscriber ref-count + shared `3.5s` `AbortController` + MongoDB `MarketPriceCache` SWR on cold miss + `priceStatus` / `priceTimestamp` + timestamp overwrite guard).
- **Unit 5 (`U5` — Endpoint-Scoped `apiClient.js` Cache)**:
  - `[MODIFY]` `frontend/src/services/apiClient.js` (in-memory cache map, endpoint policy matcher [`30s` summary/analytics vs `0s` transactional], composite `${effectiveUserId}:${accountContext}:${url}` key, `mutationGeneration` in in-flight key & TTL write guard, decoupled caller `AbortSignal`s, `BroadcastChannel` + `storage` fallback cross-tab purge).

### Decision-Gate Answers (for §5)
- **Compatibility**: SemVer **minor**; `/api/dashboard/summary` adds optional fields only; zero breaking API or `data-testid` changes.
- **Security**: Local-only DB test allowlist eliminates remote Atlas wipe risk; composite `${effectiveUserId}:${accountContext}:${url}` in-memory cache prevents cross-tenant/cross-account leakage and never persists sensitive data to browser storage.
- **Data & Privacy**: Zero PII in logs; zero sensitive responses stored in `localStorage`/`sessionStorage`.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / Evidence |
|---|---|---|---|---|
| Compatibility | **GATE** | Decision | `Decided` | SemVer minor; additive fields on `/api/dashboard/summary`; zero breaking contracts (§4). |
| Security | **GATE** | Decision | `Decided` | Strict local-only DB test allowlist (`R1a`); tenant/context-isolated in-memory `apiClient` cache (`R1b-4`) (§4). |
| Standards (`eslint`, `testid-guard`) | **GATE** | Verification | `Verified` | `eslint --max-warnings=0` green across all touched BE & FE files; `node frontend/scripts/testid-guard.js` passed against `c9e6713`. |
| Secrets | **GATE** | Verification | `Verified` | `git diff` audited across `U1`–`U5` (`fbef74e..a870d96`); zero secrets or credentials committed; `backend/_seeders/` gitignored. |
| Review | **GATE** | Verification | `Verified` | `/review-plan` Round 1 findings resolved in `v0.2`; maintainer approved on 2026-12-14. |
| CI | **GATE** | Verification | `In Progress` | Pending push of `phase-a3-1a-db-guard-latency` & merge confirmation. |
| Data and privacy | **RECORD** | Decision | `Decided` | In-memory-only FE cache; zero PII in logs (§4). |
| Branching and commits | **RECORD** | Verification | `Verified` | `phase-a3-1a-db-guard-latency`: `fbef74e` (U1), `37ff446` (U2), `9d30605` (U3), `c4596ef` (U4), `a870d96` (U5). |
| Dependencies | **RECORD** | Verification | `Verified` | Zero new dependencies added (`package.json` untouched). |
| Error handling & resilience | **RECORD** | Verification | `Verified` | `marketPriceCoalescing.test.js` (4/4) + `apiClient.test.js` & `apiClientCache.test.js` (10/10) pass. |
| Observability | **RECORD** | Verification | `Verified` | Structured `pino` logs preserved; zero runtime `console.*` added in backend. |
| Feature flags | **RECORD** | Verification | `Verified` | `N/A: all changes are backward-compatible and individually revertible by commit.` |
| Documentation | **RECORD** | Verification | `Verified` | `CHANGELOG.md` updated under `[Unreleased]` + `W1a` walkthrough delivered. |

---

## 6. Testing Criteria

| Test ID | Covers | Type | Input / Scenario | Expected Result | Falsifiability Method |
|---|---|---|---|---|---|
| **T1a** | R1a | Unit (BE) | Call `connectDB()` with `NODE_ENV=test` & `mongodb+srv://...`, `mongodb://cluster0.mongodb.net/...`, and `mongodb://127.0.0.1:27017/test` | Both remote URIs throw before `mongoose.connect()`; `127.0.0.1` connects | Fails on pre-change `backend/config/db.js`. |
| **T1b-1** | R1b-1, R1b-2 | Integration (BE + FE) | Mount `/dashboard` & `/portfolio` (incl. FIFO toggle); spy on Mongoose `.find`/`.aggregate` calls in `portfolioService.getPortfolioSummary` & `dashboardSummaryService`; run before/after timing benchmark | Dashboard fires `≤4` initial HTTP requests; `portfolioService` queries each collection `≤1×`; `PortfolioDashboard` fires `1×` `getAllHoldings` on mount & toggle; warm backend query duration drops `≥50%` vs. `U1` baseline | Fails on pre-change code (`18+` calls, `5×` `Trade` scans, `3–6×` `getAllHoldings`). |
| **T1b-2** | R1b-3 | Unit (BE) | Fire 3 concurrent cold `getStockPrices` calls; simulate stalled upstream (`> 5s`); abort all subscribers; simulate late older response arriving after newer write | Only 1 upstream HTTP call fires; resolves within `3.5s` with stale fallback; 0 subscribers aborts upstream `AbortSignal`; older timestamp cannot overwrite newer cache | Fails on pre-change `marketPriceService.js`. |
| **T1b-3** | R1b-4 | Unit + Integration (FE) | Verify transactional GETs (`/expenditures`, `/bank-accounts`) bypass TTL cache; switch tenant/account; run 4-step balance GET → mutation → 2nd balance GET race; run summary GET at gen `N` → mutation (`N+1`) → late gen `N` arrival → subsequent GET; fire `BroadcastChannel` purge; abort 1 of 2 sibling callers | Zero cross-tenant hits; transactional GETs hit network; 2nd balance GET does NOT join stale in-flight GET; late pre-mutation summary GET does NOT poison TTL cache; cross-tab purge clears Tab B; sibling subscriber resolves | Fails if `startGen === mutationGeneration`, in-flight generation key, `0s` transactional policy, `BroadcastChannel`, or decoupled `AbortSignal` is stubbed. |

- **Regression Suites**: `backend/tests/unit/dbResilience.test.js`, `backend/tests/unit/utils/portfolioService.test.js`, `backend/tests/integration/a2_3dNetWorthAndReports.test.js`, `backend/tests/integration/fractionalRollups.test.js`, `backend/tests/unit/comprehensiveReportService.test.js`, `frontend/src/services/apiClient.test.js`, `frontend/src/pages/__tests__/DashboardSummary.test.js` (or existing dashboard/portfolio tests), `frontend/tests/calculations.spec.js`, `frontend/scripts/testid-guard.js`.
- **Coverage Target**: ≥80% line / ≥70% branch on changed code; 100% on `assertSafeTestUri` in `backend/config/db.js`.

---

## 7. Definition of Done

- [x] All Must requirements (`R1a`, `R1b-1`–`R1b-4`) implemented across `U1`–`U5`
- [x] All tests (`T1a`, `T1b-1`–`T1b-3`) + regression suites green and falsifiable
- [x] **[GATE]** `eslint --max-warnings=0` (BE + FE), `testid-guard.js`, `calculations.spec.js` (11/11), and `a2_3dNetWorthAndReports.test.js` (3/3) green on `phase-a3-1a-db-guard-latency`
- [x] **[GATE]** `DashboardSummary.js` at 103 lines (`≤ 120`) preserved; zero secrets committed
- [x] Every §5 item `Verified` with cited artifact (CI pending push)
- [x] Walkthrough produced + `CHANGELOG.md` updated
- [ ] Plan status set to `Completed` upon merge to `main`

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency | Owner | Review Trigger | Last Reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** (`TOP3`) | **Client GET cache returns wrong tenant/account data or stale balances** | 2 | 3 | **6 (High)** | Yes | Composite `${effectiveUserId}:${accountContext}:${url}` key; `0s` TTL on transactional GETs; `mutationGeneration` in in-flight key & TTL write guard; `BroadcastChannel` purge; `T1b-3`. | Revert `U5` commit (or set summary TTL to `0`). | Agent | `U5` | 2026-12-13 |
| **K2** (`TOP3`) | **Dashboard provider removal breaks a child component or causes navigation flash** | 2 | 2 | **4 (Med)** | Yes | Verified `A3` (0 legacy context consumers in `Sidebar`/`Navbar`/`AccountSwitcher`/`pages/dashboard/**` except `useDashboardData.js`); verify route transitions in `U2`. | Revert `U2` commit. | Agent | `U2` | 2026-12-13 |
| **K3** (`TOP3`) | **Parallel `portfolioService` queries break an existing unit test mock order** | 2 | 2 | **4 (Med)** | Yes | Preserve exported function signatures and run `portfolioService.test.js` + `a2_3dNetWorthAndReports.test.js` + `fractionalRollups.test.js` immediately after `U3`. | Adjust mock assertions only where test relied on sequential ordering. | Agent | `U3` | 2026-12-13 |

---

## 9. Delivery Plan

- **Estimation basis:** Analogous judgment (`W1a` re-estimated independently from Master Action Plan `v1.3.3`: `3–4 engineering days`, midpoint `3.5 d` = ~21–28 focused hours across 5 units).
- **WBS:**

| Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **U1** | `backend/config/db.js` allowlist test guard + `dbSafetyGuard.test.js` + capture `main@c9e6713` timing baseline | — | 0.5 d | R1a |
| **U2** | Dashboard consolidation (`/api/dashboard/summary` fields, `useDashboardData.js`, `ProtectedRoute.js`, parallel `DashboardSummary.js`) | U1 | 0.75–1.0 d | R1b-1 |
| **U3** | Single-pass `portfolioService`, deduplicated `dashboardSummaryService`, batched `comprehensiveReportService`, 3 compound indexes, `PortfolioDashboard.js` 1-pass | U2 | 1.0–1.25 d | R1b-2 |
| **U4** | `marketPriceService.js` coalescing, shared `3.5s` `AbortController`, zero-subscriber abort, MongoDB SWR & timestamp guard | U1 | 0.5–0.75 d | R1b-3 |
| **U5** | `apiClient.js` endpoint-scoped cache (`30s`/`0s`), composite key, `mutationGeneration` in-flight & TTL write guard, decoupled `AbortSignal`, `BroadcastChannel` + full verification & walkthrough | U2–U4 | 0.5–0.75 d | R1b-4 |

- **WBS Baseline Total:** **`3.625 engineering days`** (range `3.25–4.25 d`), **Task Count:** **5 units**.
- **Rollout & Rollback:** Execute on `phase-a3-1a-db-guard-latency` with 1 atomic commit per unit (`U1`–`U5`), green CI before merge to `main`. Any unit can be reverted independently via `git revert <sha>`.
- **Actuals:** Completed all 5 units (`U1`–`U5`) + pre-execution full DB backup (`db_backup_2026-12-14T10-29-43-732Z.{xlsx,json}`, 36 collections / 4,602 docs) on `2026-12-14` in 1 focused session (~0.5 engineering day vs. `3.625 d` baseline). All targeted unit & integration suites passed with `0` ESLint warnings.

---

## 10. Plan Quality Bar (Standalone)

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented in §1 (with `A3` verified & `U1` timing benchmark)
- [x] Every Must requirement (`R1a`, `R1b-1`–`R1b-4`) has a falsifiable test (`T1a`, `T1b-1`–`T1b-3`); no orphan tests
- [x] Every NFR has a measurable criterion
- [x] No unresolved TBDs; zero blocking questions
- [x] Every assumption has a falsifier, method, and verify-by
- [x] Top 3 risks scored; High risk (`K1`) mitigated
- [x] Rollback and reversibility stated
- [x] Every §5 Decision item is `Decided` and every Verification item is `Planned`
- [x] T3 items: N/A (Tier T2)
- [x] Tier matches work with exclusion checks documented
- [x] **Approver citation spot-check**: three citations verified prior to approval (recorded in §11).

---

## 11. Approval Record (Standalone)

| Version approved | Approver (name / role) | Date | Source cited | Scope approved | Conditions |
|---|---|---|---|---|---|
| `v0.2` | Repository maintainer (user) | 2026-12-14 | Chat message: `"apply changes, make a db backup first using the script at the backend/_seeder folder then start execution"` | `R1a`, `R1b-1`–`R1b-4` (`U1`–`U5`) | Run DB backup script in `backend/_seeders` before code execution. |

- **Citation spot-check**: `backend/config/db.js:128-132`, `frontend/src/components/ProtectedRoute.js:42-45`, `frontend/src/pages/dashboard/useDashboardData.js:107-121` — verified.
- **Open Blocking questions at approval:** _none_
