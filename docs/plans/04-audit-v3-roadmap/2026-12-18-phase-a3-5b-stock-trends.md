# Phase 5b (`W5b`) — Stock Market Trends, Watchlist & Deterministic Technical Signals

| Field | Value |
|---|---|
| **Title** | Phase 5b (`W5b`): Canonical EGX Ticker Normalizer, Global `StockHistoryCache` (`close` + `adjclose`), Tenant `StockWatchlist` (50-Ticker Cap + Backup), Golden-Validated Deterministic Technical Signals (SMA 20/50/200, SMA-Seeded Wilder RSI-14, Iteration Win Rate, Rule 0–5 Precedence) & Dark Graphite `StockTrendsPage` (`/trades/trends`) |
| **Issue / ticket** | `AUDIT-V3-W5B` (Parent: `AUDIT-V3-MASTER` `v1.4` Approved; Milestones M1–M4 & W5a Completed on `main@1e7a42f`) |
| **Baseline Commit SHA** | `main@1e7a42f` |
| **Tier / Size / Confidence** | **T2** *(with mandatory golden-case technical indicator & win-rate gate before UI exposure per Master Plan `ADR-04` & Overarching Accuracy Principle)* / **L** (5 isolated units `U1`–`U5` on `phase-a3-5b-stock-trends`) / **High** |
| **Tier reason and exclusion checks** | Introduces 2 new Mongoose models (global non-tenant `StockHistoryCache` excluded from backup; tenant-scoped `StockWatchlist` included in EJSON backup), `tickerNormalizer.js` SSRF-safe fixed-host Yahoo v8 fetcher, pure golden-validated `stockTechnicalMath.js` (SMA 20/50/200, SMA-seeded Wilder RSI-14, 52W range, integer-piastre `Trade.iteration` Win Rate with `Break-Even`, Rule 0 invalid-price guard + ordered Rules 1–5 precedence), `/api/stocks/*` REST endpoints registered in `NEW_ENDPOINTS`, bounded `≤20`-ticker isolated cron sync in `/api/jobs/forex-revaluation`, and Dark Graphite `StockTrendsPage` (`/trades/trends`) with full Privacy Mode & FRA-safe non-advisory disclaimer. Zero new npm dependencies; zero breaking changes to existing APIs or `data-testid`/`aria-label` attributes. |
| **Plan version** | `v0.2` |
| **Date** | `2026-12-18` |
| **Status** | `Completed` |
| **Author** | Antigravity AI Agent |

### Change Log

| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| `v0.1` | 2026-12-18 | Initial governed sub-plan for `W5b` (final sub-plan of Audit v3) derived from approved Master Action Plan `v1.4` (`R9`, `R10`, `ADR-04`, `T9`, `T10`) and live `2026-12-18` Yahoo v8 EGX probe (`COMI.CA`, `TMGH.CA`, `SWDY.CA`: all HTTP 200 with 244 bars, 243 finite `adjclose` & `close`). | Lock exact schemas, SSRF-safe normalizer, golden indicator/signal/win-rate math, API contracts, and UI Privacy Mode/a11y requirements before code changes | n/a |
| `v0.2` | 2026-12-18 | Applied `/review-plan` Round 1 (`APPROVED WITH CHANGES`, `gemini-3.8-flash`): (1) `MAJOR-1`: verified & included EJSON backup restore support for `'stockwatchlists'` alongside `backupExporter.js` (`backupImporter.js` / `routes/backup.js`); (2) `MAJOR-2`: updated completed-iteration Win Rate grouping key to coalesce `trade.underlyingStockCode || trade.stockCode` so standard equity trades and rights trades both group under their canonical ticker; (3) `MINOR-1`: mandated immediate `/api/stocks/trends` refetch in `StockTrendsPage.js` after watchlist add/remove; (4) `MINOR-2`: added optional `100ms` inter-request throttle in `syncStaleStockHistories` (skipped under `NODE_ENV === 'test'`); recorded maintainer approval in §11. | Resolve all Round 1 review findings and authorize execution | No |

---

## 1. Summary

- **Problem / context:** On `main@1e7a42f`, FinStat tracks stock trades, corporate actions (splits, bonus shares, and EGX subscription rights), and live spot prices (`backend/utils/marketPriceService.js`), but lacks (1) canonical EGX ticker vs. provider symbol separation (`COMI` vs. `COMI.CA`) with SSRF protection, (2) a durable 1Y OHLCV history cache storing both raw `close` and split/dividend-adjusted `adjclose`, (3) a custom stock watchlist, and (4) deterministic technical indicators (SMA 20/50/200, SMA-seeded Wilder RSI-14, 52W range), corporate-action-adjusted trade markers, completed-iteration stock win rate (`Wins / Break-Even / Losses`), and FRA-safe deterministic signals.
- **Goal:** Ship `backend/utils/tickerNormalizer.js`, global non-tenant `StockHistoryCache` (`close` + `adjclose`, `3.5s` `AbortController` deadline, `fresh | stale | unavailable | degraded`, never blocking `/portfolio` or `/dashboard`), tenant-scoped `StockWatchlist` (50-ticker cap, included in `backupExporter.js:COLLECTIONS_TO_EXPORT`), pure golden-validated `backend/utils/stockTechnicalMath.js` (SMA 20/50/200, SMA-seeded Wilder RSI-14, 52W range, consistent `adjclose` basis for indicators/chart/transformed trade markers, integer-piastre completed `Trade.iteration` Win Rate with `Break-Even` and symmetric half-away-from-zero boundary rounding, `concentration`, Rule 0 invalid-price guard + ordered Rules 1–5), `/api/stocks/*` REST endpoints registered in `NEW_ENDPOINTS`, bounded `≤20`-ticker isolated cron sync in `/api/jobs/forex-revaluation`, and Dark Graphite `StockTrendsPage` (`/trades/trends`) with full Privacy Mode (DOM, Chart.js tooltips, `aria-label`s), D19 mobile cards, and FRA-safe non-advisory disclaimer — **closing Milestone M5 and the entire Audit v3 roadmap**.
- **Non-goals:** AI/LLM narrative stock commentary or regulated investment advice (`R16`), intraday 1m/5m streaming quotes, automated order execution, or non-EGX brokerage integrations.
- **Reversibility:** Two-way door: `StockHistoryCache` and `StockWatchlist` are additive collections; `/api/stocks/*` and `/trades/trends` are strictly additive and revertible per unit (`U1`–`U5`).
- **Baseline (`main@1e7a42f`):**
  - `backend/utils/backupExporter.js:10-35`: `COLLECTIONS_TO_EXPORT` allowlist (will append `'stockwatchlists'` only; global `stockhistorycaches` stays excluded).
  - `backend/routes/jobs.js:28-47`: `/api/jobs/forex-revaluation` already runs isolated `syncBenchmarks()` in its own `try/catch` (will add an independently `try/catch`-isolated bounded `syncStaleStockHistories({ maxTickers: 20 })` step, skipped under `NODE_ENV === 'test'` unless a `fetcher` override is passed).
  - `backend/models/Trade.js:69-71`: stores `iteration`, `totalValueInPiastres`, `feesInPiastres`, `priceInPiastres`.
  - Live Yahoo v8 EGX probe (`2026-12-18`): `COMI.CA` (244 bars, 243 `adjclose`/`close`), `TMGH.CA` (244 bars, 243 `adjclose`/`close`), `SWDY.CA` (244 bars, 243 `adjclose`/`close`) — all HTTP 200.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance Criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R9-1** | Shall | *(U1 — Canonical Ticker Normalizer, `StockHistoryCache` & `StockWatchlist`)* Create `backend/utils/tickerNormalizer.js` separating canonical EGX `stockCode` (`COMI`) from `providerSymbols.yahoo` (`COMI.CA`) with strict allowlist regex (`^[A-Z0-9.-]{1,20}$`, rejecting path traversal / SSRF payloads with `400`) against fixed hardcoded `https://query1.finance.yahoo.com/v8/finance/chart/`. Create global non-tenant `backend/models/StockHistoryCache.js` storing both raw `close` and split/dividend-adjusted `adjclose` bars, `priceTimestamp`, and `status: 'fresh' \| 'stale' \| 'unavailable' \| 'degraded'` (excluded from tenant backup). Create tenant-scoped `backend/models/StockWatchlist.js` (unique `{ user, stockCode }`, capped at **50 tickers/user**, added to `backupExporter.js:COLLECTIONS_TO_EXPORT`). | **Given** `comi.ca`, `COMI`, and SSRF payload `../../admin`, **When** normalizing and syncing `StockHistoryCache` or saving `StockWatchlist`, **Then** `COMI` & `COMI.CA` are stored separately, SSRF returns `400`, both `close` and `adjclose` are persisted globally (excluded from tenant backup), `StockWatchlist` is included in `COLLECTIONS_TO_EXPORT` and rejects the 51st ticker with `400`, and Yahoo failure never blocks `/portfolio` or `/dashboard`. | **Must** |
| **R10-1** | Shall | *(U2 — Pure Golden-Validated Technical Indicator, Signal & Iteration Win-Rate Engine — Mandatory Pre-UI Gate)* Create pure domain module `backend/utils/stockTechnicalMath.js` operating on a **single consistent `adjclose` basis** and implementing: (a) **SMA 20 / 50 / 200** (`null` when insufficient bars), **52-week high/low** (over last `≤252` bars), and **SMA-seeded Wilder RSI-14** verified against independent golden vectors (`±0.01`); (b) **Corporate-Action Trade Marker Transform** mapping raw execution price onto the `adjclose` coordinate scale using `adjclose / close` ratio on the trade date (preserving raw execution price for tooltip display); (c) **Completed `Trade.iteration` Win Rate** aggregating realized P&L per completed iteration strictly from integer-piastre fill arithmetic (symmetric half-away-from-zero rounding at fill boundary) into 3 buckets: `Win` (`> 0`), **`Break-Even`** (`=== 0`), `Loss` (`< 0`), with `winRate = wins / (wins + losses)` (splitting one exit into 3 partial fills counts as 1 cycle); (d) **Concentration** `(positionMarketValue / totalEquitiesMarketValue) * 100` (`0` for non-held watchlist tickers, `null` when price invalid or `totalEquitiesMarketValue <= 0`); (e) **Strict Ordered Signal Precedence (Rule 0–5)** with **Rule 0** finite positive price & finite SMA validity guard (`null`/`undefined`/`NaN`/`0`/`-10` → `Watch` with `"Invalid or unavailable price data"`), Rule 1 `<50` bars or non-finite RSI → `Watch`, Rule 2 `concentration > 25` OR (`RSI14 > 70 && price > SMA20 * 1.15`) → `Trim Alert`, Rule 3 `RSI14 < 35 && price < SMA50` → `Accumulate Zone`, Rule 4 `price >= SMA50 && RSI14 <= 70` → `Bullish Trend / Hold`, Rule 5 fallback → `Watch`, plus FRA-safe non-advisory disclaimer. | **Given** golden unit suite `stockTechnicalMath.test.js` (`T10-Golden`) with 250-day bars, independent Wilder RSI golden vectors, corporate-action split trade markers, 1 iteration split into 3 partial exits, break-even & `±0.0049`/`±0.005`/`±0.0051` boundary fills, Rule 0 invalid prices (`null`, `undefined`, `NaN`, `0`, `-10`), exact `concentration = 25%` boundary, `concentration = 30%` + bullish (`Trim Alert`), `totalEquities <= 0`, watchlist `concentration = 0`, and `< 50` bars, **When** executed, **Then** every indicator, marker, iteration win-rate classification, and signal matches golden vectors with `0` drift. | **Must** |
| **R10-2** | Shall | *(U3 — Stock History Sync Service, Watchlist CRUD & Isolated Cron Sync)* Create `backend/services/stockHistoryService.js` (fixed-host Yahoo v8 fetcher with `3.5s` `AbortController` deadline, durable `fresh \| stale \| unavailable \| degraded` status, `syncStaleStockHistories({ maxTickers: 20, fetcher })` skipping live Yahoo under `NODE_ENV === 'test'` unless `fetcher` injected) and `backend/services/stockAnalyticsService.js` (computing held + watchlist technical signals, concentration, iteration win rate, and trade markers; Watchlist CRUD enforcing 50-ticker cap, Viewer `403`, tenant `404` IDOR). Wire `syncStaleStockHistories({ maxTickers: 20 })` inside an independent `try/catch` step in `backend/routes/jobs.js` (`/api/jobs/forex-revaluation`). | **Given** mocked Yahoo v8 responses (and simulated 429/timeout outage), held `Trade` rows, and `StockWatchlist` items, **When** syncing and querying stock analytics, **Then** Yahoo 429 returns durable `stale`/`degraded` without blocking `/portfolio` or failing `/api/jobs/forex-revaluation`, cron caps sync at `≤20` stale tickers/run, and Watchlist enforces 50-ticker cap, Viewer `403`, and tenant `404`. | **Must** |
| **R10-3** | Shall | *(U4 — `/api/stocks/*` REST Endpoints, Zod Schemas, Telemetry & RS Suite)* Create `backend/validationSchemas/stockSchemas.js` (Zod `.strict()`) and `backend/routes/stocks.js` mounted at `/api/stocks` in `backend/server.js` exposing: `GET /api/stocks/trends` (held + watchlist technical overview), `GET /api/stocks/:ticker/history` (detailed 1Y `adjclose` + `close` chart, indicators, transformed trade markers, signal, iteration win rate), `GET /api/stocks/watchlist`, `POST /api/stocks/watchlist` (`idempotency`, Viewer `403`, 50-ticker cap), `DELETE /api/stocks/watchlist/:ticker` (Viewer `403`, tenant `404`). Mount static `/trends` and `/watchlist` routes **before** `/:ticker/history`. Register all 5 routes in `backend/tests/fixtures/newEndpoints.js`. | **Given** authenticated owner, viewer, and second-tenant tokens on a real MongoDB replica set, **When** calling all 5 `/api/stocks/*` routes + EJSON backup export/import + `observabilityTelemetry.test.js`, **Then** SSRF tickers return `400`, 51st watchlist item returns `400`, Viewer POST/DELETE return `403` (GET returns `200`), tenant isolation holds (`404`), `StockWatchlist` round-trips through EJSON backup while `StockHistoryCache` is excluded, and `observabilityTelemetry.test.js` passes 100%. | **Must** |
| **R10-4** | Story | *(U5 — Dark Graphite `StockTrendsPage` (`/trades/trends`), Privacy Mode & a11y)* As an EGX investor, I want a **Technical Signals & Trade Analytics** page (`/trades/trends`, linked in `Sidebar.js` under `Investments & Wealth`) displaying (1) Held & Watchlist overview cards/table with deterministic signal badges (`Trim Alert`, `Accumulate Zone`, `Bullish Trend / Hold`, `Watch`), RSI-14, SMA 20/50/200, 52W range, and concentration; (2) Watchlist add/remove controls (hidden for Viewers); (3) Interactive `adjclose` price & SMA chart with transformed Buy/Sell trade markers (`createPrivacyTooltipCallbacks()`, Privacy-safe `aria-label`); (4) Personal Completed-Iteration Win Rate (`Wins / Break-Even / Losses`); and (5) prominent FRA-safe **"Technical Signals — Not Investment Advice"** disclaimer, with full Privacy Mode, `.fs-btn`, D19 mobile cards, and `jest-axe` (0 violations). | **Given** `StockTrendsPage` rendered via `renderWithProviders` + `mockApiServer` (real `apiClient.js`), **When** viewing held + watchlist signals, adding/removing a watchlist ticker, selecting a ticker to inspect its chart & win rate, enabling `data-fs-privacy="true"`, and running `jest-axe`, **Then** 0 monetary values leak in DOM, Chart.js tooltips, or `aria-label`s, FRA-safe disclaimer renders, Viewer hides watchlist mutations, CSS passes `stylelint` + `lint-tones`, `testid-guard` passes, and `jest-axe` reports `0` violations. | **Must** |
| **R11-W5b** | Shall | *(U5 — Standards, Telemetry, Regression Gate & Audit v3 Closure)* All new/modified backend and frontend files shall pass `eslint --max-warnings=0`, `stylelint`, `lint-tones.js`, `testid-guard.js`, `tokens.js --check`, `observabilityTelemetry.test.js` (`0` runtime `console.*`), and existing Trade/Portfolio/Backup/Sidebar regression suites. | **Given** all automated lint, token, telemetry, and regression gates, **When** run on `phase-a3-5b-stock-trends`, **Then** every gate passes with 0 warnings/violations. | **Must** |

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

### Assumptions

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | Yahoo Finance v8 returns `close` and `adjclose` 1Y daily bars for EGX `*.CA` tickers (`2026-12-18` probe: `COMI.CA`, `TMGH.CA`, `SWDY.CA` all returned 244 bars, HTTP 200). | Persistent 403/429 from Vercel runtime. *(Fallback: `StockHistoryCache` serves durable `stale` bars or explicit `degraded` state with `SMA200: null` and `Watch` signal; never blocks `/portfolio` or `/dashboard`.)* | Verified locally `2026-12-18`; test 429/timeout durable fallback in `T9`/`T10-API`. | `U3` | Agent |
| **A2** | `StockWatchlist` is tenant-scoped and included in `backupExporter.js:COLLECTIONS_TO_EXPORT`, while `StockHistoryCache` is global and excluded from tenant EJSON backup. | `StockHistoryCache` leaks into tenant EJSON export or `StockWatchlist` is lost on restore. | Assert both in `stockTrendsApi.test.js` EJSON round-trip test. | `U4` | Agent |
| **A3** | Adding `/api/stocks/*` to `frontend/src/services/apiClient.js` cache allowlist (or using standard `apiClient.get` with mutation invalidation) keeps watchlist add/remove immediately reflected without stale reads. | Adding/removing a watchlist item shows stale list. | Verify immediate UI refresh after `POST`/`DELETE /api/stocks/watchlist` in `T10-UI`. | `U5` | Agent |

- **Constraints (`AGENTS.md`)**: Integer-piastre fill P&L arithmetic, atomic multi-tenant scoping (`404` IDOR), Viewer `403`, `maxPoolSize: 5` bounded `Promise.all` (`≤4`), zero runtime `console.*`, Dark Graphite tokens (`tokens.json` only, `[data-fs-theme]` prefix, `.fs-btn`, `.fs-privacy-mask` + `createPrivacyTooltipCallbacks()`, D19 mobile `0px` overflow at `390px`, `testid-guard.js`), zero new npm dependencies, update root `CHANGELOG.md`.
- **Dependencies**: `Trade.js`, `CorporateAction.js`, `costBasisEngine.js`, `corporateActionEngine.js`, `portfolioService.js`, `backupExporter.js`, `routes/jobs.js`, `chartTheme.js`, `renderWithProviders`, `mockApiServer`, `jest-axe`.
- **Open Questions**: _None._

---

## 4. Design and Proposed Changes (5 Isolated Units)

### Key Architectural Decisions (`ADR-04`)
- **Canonical vs. Provider Symbol & Fixed Upstream Host (`R9-1`)**:
  - `tickerNormalizer.js`: strips whitespace, uppercases, validates strictly against `/^[A-Z0-9.-]{1,20}$/` (rejecting `/`, `..`, `?`, `#`, whitespace, or empty strings with `BadRequestError` `400`).
  - Splits canonical `stockCode` (e.g., `COMI` — stripping trailing `.CA` if supplied) from `providerSymbols: { yahoo: 'COMI.CA' }` (appending `.CA` for EGX tickers without an exchange suffix).
  - Fixed URL prefix `https://query1.finance.yahoo.com/v8/finance/chart/` — zero user-supplied URLs/hosts.
- **Consistent `adjclose` Basis & Dual-Price Storage (`R9-1`, `R10-1`)**:
  - `StockHistoryCache.bars[]`: `{ date: 'YYYY-MM-DD', close: Number, adjclose: Number }` (rounded to 4dp for split precision).
  - Trade marker transform: for each `Buy`/`Sell`/`RightsExercise` trade on `date`, find matching bar (or nearest prior bar within 7 days); `adjRatio = bar.close > 0 ? bar.adjclose / bar.close : 1`; `adjustedMarkerPrice = round2(rawPrice * adjRatio)`. Tooltip displays both raw execution price and split-adjusted coordinate (masked under Privacy Mode).
- **SMA-Seeded Wilder RSI-14 (`R10-1`)**:
  - Needs `>= 15` bars (14 price deltas). Initial `avgGain = sum(first 14 gains) / 14`, `avgLoss = sum(first 14 losses) / 14`. Subsequent bars: `avgGain = (prevAvgGain * 13 + gain) / 14`, `avgLoss = (prevAvgLoss * 13 + loss) / 14`. If `avgLoss === 0`, `RSI = avgGain === 0 ? 50 : 100`; else `RS = avgGain / avgLoss`, `RSI = 100 - 100 / (1 + RS)`.
- **Integer-Piastre Completed `Trade.iteration` Win Rate (`R10-1`)**:
  - Group stock trades by `(broker, trade.underlyingStockCode || trade.stockCode, iteration)` so standard equity trades (`stockCode`) and rights trades (`underlyingStockCode`) both group cleanly under their canonical ticker. An iteration is **completed** when `currentShares === 0` AND (`totalSharesSold > 0` OR `rightsRealizedPLInPiastres !== 0`).
  - Compute realized P&L per fill using integer-piastre arithmetic (`totalValueInPiastres`, `feesInPiastres`) with symmetric half-away-from-zero rounding (`Math.sign(x) * Math.floor(Math.abs(x) + 0.5)`) at the fill boundary, summing into `iterationRealizedPnLInPiastres`:
    - `> 0` → `Win`
    - `=== 0` → `Break-Even`
    - `< 0` → `Loss`
  - `winRatePct = (wins + losses) > 0 ? round2((wins / (wins + losses)) * 100) : null`.
- **Strict Ordered Signal Precedence (Rule 0–5, first match wins)**:
  - **Rule 0**: `!Number.isFinite(price) || price <= 0` OR (when `bars >= 50`, `!Number.isFinite(sma20) || !Number.isFinite(sma50)`) → `Watch` (`"Invalid or unavailable price data"`).
  - **Rule 1**: `bars < 50` OR `rsi14 === null` OR `!Number.isFinite(rsi14)` → `Watch` (`"Insufficient history (< 50 sessions)"`).
  - **Rule 2**: `(concentration !== null && concentration > 25)` OR (`rsi14 > 70 && price > sma20 * 1.15`) → `Trim Alert`.
  - **Rule 3**: `rsi14 < 35 && price < sma50` → `Accumulate Zone` *(Rule 0 guarantees finite positive `price` & finite `sma50`; Rule 2 guarantees `concentration <= 25%`)*.
  - **Rule 4**: `price >= sma50 && rsi14 <= 70` → `Bullish Trend / Hold`.
  - **Rule 5**: Default fallback → `Watch`.

### Changes by Unit
- **Unit 1 (`U1` — Ticker Normalizer, `StockHistoryCache`, `StockWatchlist` & Backup Allowlist)**:
  - `[NEW]` `backend/utils/tickerNormalizer.js`: Strict EGX ticker normalization & SSRF allowlist validator.
  - `[NEW]` `backend/models/StockHistoryCache.js`: Global non-tenant dual-price (`close` + `adjclose`) 1Y bar cache.
  - `[NEW]` `backend/models/StockWatchlist.js`: Tenant-scoped watchlist (`user`, `stockCode`, `providerSymbols.yahoo`, `notes`, unique `{ user: 1, stockCode: 1 }`).
  - `[MODIFY]` `backend/utils/backupExporter.js` (and verify `backend/utils/backupImporter.js` / `backend/routes/backup.js`): Append `'stockwatchlists'` to `COLLECTIONS_TO_EXPORT` so EJSON export & restore both round-trip `StockWatchlist` (keeping global `stockhistorycaches` excluded).
- **Unit 2 (`U2` — Pure Golden-Validated Technical Math Engine — Mandatory Pre-UI Gate)**:
  - `[NEW]` `backend/utils/stockTechnicalMath.js`: Pure SMA 20/50/200, 52W high/low, SMA-seeded Wilder RSI-14, corporate-action marker transform, integer-piastre completed `Trade.iteration` Win Rate (with `Break-Even` & symmetric half-away-from-zero boundary rounding), `concentration`, and Rule 0–5 deterministic signals + FRA-safe disclaimer.
  - `[NEW]` `backend/tests/unit/stockTechnicalMath.test.js`: Comprehensive golden-case unit suite (`T10-Golden`).
- **Unit 3 (`U3` — `stockHistoryService.js`, `stockAnalyticsService.js` & Isolated Cron Sync)**:
  - `[NEW]` `backend/services/stockHistoryService.js`: Fixed-host Yahoo v8 fetcher (`3.5s` deadline, durable `fresh | stale | unavailable | degraded`), `getStockHistory(ticker)`, and `syncStaleStockHistories({ maxTickers: 20, fetcher })` (skips live network under `NODE_ENV === 'test'` unless `fetcher` passed).
  - `[NEW]` `backend/services/stockAnalyticsService.js`: Orchestrates held + watchlist trends, detailed ticker analytics, and Watchlist CRUD (50-ticker cap, Viewer `403`, tenant `404`).
  - `[MODIFY]` `backend/routes/jobs.js`: Invoke `syncStaleStockHistories({ maxTickers: 20 })` inside an independent `try/catch` step in `/api/jobs/forex-revaluation`.
- **Unit 4 (`U4` — `/api/stocks/*` Schemas, Routes, Telemetry & Real-RS Suite)**:
  - `[NEW]` `backend/validationSchemas/stockSchemas.js`: Strict Zod schemas for ticker param, watchlist add body, and trends query.
  - `[NEW]` `backend/routes/stocks.js` + `[MODIFY]` `backend/server.js`: Mount `/api/stocks` with static `/trends` & `/watchlist` routes strictly **before** `/:ticker/history`.
  - `[MODIFY]` `backend/tests/fixtures/newEndpoints.js`: Register all 5 `/api/stocks/*` routes.
  - `[NEW]` `backend/tests/integration/stockTrendsApi.test.js`: Real-RS Supertest suite (`T9` & `T10-API`).
- **Unit 5 (`U5` — Dark Graphite `StockTrendsPage`, Sidebar/App Wiring, RTL/`jest-axe` Tests & Docs)**:
  - `[NEW]` `frontend/src/services/stockTrendsService.js`: `apiClient`-backed client for all 5 `/api/stocks/*` endpoints.
  - `[NEW]` `frontend/src/pages/trades/StockTrendsPage.js` & `StockTrendsPage.css`: Dark Graphite Technical Signals & Trade Analytics page (held + watchlist table/D19 mobile cards, watchlist add/remove hidden for Viewers, interactive `adjclose` + SMA 20/50/200 Chart.js chart with transformed Buy/Sell markers & `createPrivacyTooltipCallbacks()`, Privacy-safe `aria-label`s, Completed-Iteration Win Rate card, FRA-safe non-advisory disclaimer).
  - `[MODIFY]` `frontend/src/App.js` (`/trades/trends`) & `frontend/src/components/Sidebar.js` (`Stock Signals` under `Investments & Wealth`).
  - `[NEW]` `frontend/src/pages/trades/__tests__/StockTrendsPage.test.js`: Real-`apiClient` (`renderWithProviders` + `mockApiServer`) RTL + Privacy Mode + Viewer RBAC + `jest-axe` suite (`T10-UI`).
  - `[MODIFY]` `CHANGELOG.md` & plan status.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / Evidence |
|---|---|---|---|---|
| Compatibility | **GATE** | Decision | `Decided` | SemVer minor; strictly additive collections, routes, and UI (§4). |
| Security | **GATE** | Decision | `Decided` | `auth` + `req.effectiveUserId` (`404` IDOR), Viewer `403` on watchlist mutations, fixed Yahoo host + strict ticker allowlist regex (`400` SSRF), `StockHistoryCache` excluded from tenant backup, zero PII in logs (§4). |
| Standards (`eslint`, `stylelint`, `lint-tones`, `testid-guard`, `tokens`) | **GATE** | Verification | `Verified` | BE/FE `eslint --max-warnings=0`, `stylelint`, `lint-tones.js` (0 violations across 77 CSS files), `testid-guard.js`, `tokens.js --check`, `observabilityTelemetry.test.js` (33/33) all green. |
| Secrets | **GATE** | Verification | `Verified` | Verified via `git diff` audit; zero secrets or PII committed. |
| Review | **GATE** | Verification | `Verified` | `/review-plan` Round 1 `APPROVED WITH CHANGES` (`gemini-3.8-flash`) applied in `v0.2` + maintainer approval recorded in §11. |
| CI | **GATE** | Verification | `Planned` | Ready for branch merge/push CI run. |
| Data and privacy | **RECORD** | Decision | `Decided` | Full Privacy Mode on `StockTrendsPage` (DOM `.fs-privacy-mask`, `createPrivacyTooltipCallbacks()`, reactive Privacy-safe `aria-label`s); `StockWatchlist` in EJSON backup; global `StockHistoryCache` excluded. |
| Branching and commits | **RECORD** | Verification | `Verified` | `phase-a3-5b-stock-trends` with 5 atomic Conventional Commits (`U1`–`U5`). |
| Dependencies and licensing | **RECORD** | Verification | `Verified` | Zero new npm dependencies added. |
| Error handling & resilience | **RECORD** | Verification | `Verified` | `3.5s` `AbortController` + durable `stale`/`degraded` fallback verified in `T9`; isolated `try/catch` & `≤20` cron cap verified. |
| Observability | **RECORD** | Verification | `Verified` | All 5 `/api/stocks/*` endpoints registered in `backend/tests/fixtures/newEndpoints.js` (`observabilityTelemetry.test.js` 33/33 passed). |
| Documentation | **RECORD** | Verification | `Verified` | Root `CHANGELOG.md` updated under `## [Unreleased]` + `W5b` walkthrough delivered. |

---

## 6. Testing Criteria

| Test ID | Covers | Type | Input / Scenario | Expected Result | Falsifiability Method |
|---|---|---|---|---|---|
| **T10-Golden** | R10-1 | Golden Unit (BE) | Execute `stockTechnicalMath.test.js`: 250-day bars + independent Wilder RSI-14 golden vectors, SMA 20/50/200, 52W range, corporate-action split marker transform, 1 iteration split into 3 partial exits, Break-Even (`=== 0`) & half-piastre boundary fills (`±0.0049`, `±0.005`, `±0.0051`), Rule 0 invalid prices (`null`, `undefined`, `NaN`, `0`, `-10`), exact `concentration = 25%` boundary, `concentration = 30%` + bullish (`Trim Alert`), `totalEquities <= 0`, watchlist `concentration = 0`, `< 50` bars | All indicators match golden vectors (`±0.01`); none of `null`/`undefined`/`NaN`/`0`/`-10` ever trigger `Accumulate Zone`/`Trim Alert`/`Bullish Trend / Hold`; 3 partial exits count as 1 cycle; symmetric half-away-from-zero boundary rounding exact; all Rules 0–5 fire cleanly | Fails if Rule 0 guard, golden RSI/SMA, consistent `adjclose` marker transform, iteration win-rate rounding, or precedence order is stubbed/removed. |
| **T9 & T10-API** | R9-1, R10-2, R10-3 | Integration (BE RS) | Normalize `comi.ca`/`COMI` & reject `../../admin` (`400`); sync `StockHistoryCache` (`close` + `adjclose`) from mocked Yahoo v8 + simulate 429 outage (`status: 'stale'`) + verify cron `≤20` cap & forex isolation; test Watchlist CRUD (50-ticker cap → 51st returns `400`, Viewer `403`, tenant `404`), `GET /api/stocks/trends`, `GET /api/stocks/COMI/history`, and EJSON backup round-trip (`stockwatchlists` preserved, `stockhistorycaches` excluded) | All endpoints return accurate signals & history; SSRF `400`; 51st watchlist `400`; Viewer `403`; tenant `404`; EJSON backup includes `stockwatchlists` and excludes `stockhistorycaches` | Fails if symbol separation, fixed host, 50-ticker cap, cron cap, RBAC/IDOR, or backup scoping is broken. |
| **T10-UI** | R10-4 | Integration (FE RTL + a11y) | Render `StockTrendsPage` via `renderWithProviders` + `mockApiServer`: verify held + watchlist signals & FRA disclaimer, add/remove watchlist ticker, inspect ticker chart & win rate, verify Viewer hides mutations, toggle `data-fs-privacy="true"` (DOM + tooltips + `aria-label`s), run `jest-axe` | Real `apiClient.js` fetches/mutates `/api/stocks/*`; 0 monetary leaks in DOM, Chart.js tooltips, or `aria-label`s under Privacy Mode; FRA disclaimer rendered; `jest-axe` reports `0` violations | Fails if `StockTrendsPage`, watchlist flow, Privacy Mode, disclaimer, or a11y is broken. |
| **T11-W5b** | R11-W5b | Automated Gate | Run `observabilityTelemetry.test.js` (with 5 new `/api/stocks/*` routes in `NEW_ENDPOINTS`), BE/FE `eslint --max-warnings=0`, `stylelint`, `lint-tones.js`, `testid-guard.js`, `tokens.js --check`, `SidebarHubs.test.js` | All gates pass with `0` warnings/violations and `0` runtime `console.*` | Fails immediately on any uninstrumented route or lint/token violation. |

- **Coverage Target**: `>= 80%` line / `>= 70%` branch on `tickerNormalizer.js`, `stockTechnicalMath.js`, `stockHistoryService.js`, `stockAnalyticsService.js`, and `StockTrendsPage.js`.

---

## 7. Definition of Done

- [x] All Must requirements (`R9-1`, `R10-1`–`R10-4`, `R11-W5b`) implemented across `U1`–`U5`
- [x] **[GATE]** Golden-case unit suite `stockTechnicalMath.test.js` (`T10-Golden`) green **before** `U5` UI is built (`7/7` passed)
- [x] All falsifiable tests (`T10-Golden`, `T9`/`T10-API`, `T10-UI`, `T11-W5b`) + regression suites green
- [x] **[GATE]** `eslint`, `stylelint`, `lint-tones.js`, `testid-guard.js`, `tokens.js --check`, `jest-axe`, Privacy Mode checks, and `observabilityTelemetry.test.js` green
- [x] Every §5 item `Verified` with cited artifact (CI pending merge/push)
- [x] Root `CHANGELOG.md` updated under `## [Unreleased]` + `W5b` walkthrough delivered
- [x] Plan status set to `Completed` upon merge to `main` (closing Milestone **M5** and **Audit v3**)

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency | Owner | Review Trigger | Last Reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K4** (`TOP3`) | **Yahoo Finance v8 throttles/blocks Vercel egress IPs on `*.CA` history sync** | 2 | 3 | **6 (High)** | Yes | Fixed Yahoo host, `3.5s` `AbortController`, durable `StockHistoryCache` (`stale`/`degraded`), bounded `≤20` stale tickers/cron run, isolated `try/catch` in `/api/jobs/forex-revaluation`. | Serve cached `StockHistoryCache` with `"Stale"` badge or `Watch` (`SMA200: null`); never block `/portfolio` or `/dashboard`. | Agent | `U3` | 2026-12-18 |
| **K8** (`TOP3`) | **Signal false positives on invalid prices or split-unadjusted markers** | 2 | 3 | **6 (High)** | Yes | Mandatory `T10-Golden` unit gate testing Rule 0 invalid prices (`null`/`undefined`/`NaN`/`0`/`-10`), consistent `adjclose` basis, and exact `25%` concentration boundary before `U5` UI. | Default any non-finite indicator/price to `Watch` with explicit status message. | Agent / User | `U2` exit gate | 2026-12-18 |
| **K-W5b-3** (`TOP3`) | **Watchlist abuse or cron timeout from unbounded tickers** | 2 | 2 | **4 (Med)** | Yes | Hard 50-ticker/user cap in `stockAnalyticsService.js` (`400`) + global `≤20` stale tickers/cron run budget in `stockHistoryService.js`. | Lower per-run cron cap to `10` if serverless duration approaches timeout. | Agent | `U3`/`U4` | 2026-12-18 |

---

## 9. Delivery Plan

- **Estimation basis:** Anchored on Master Action Plan `v1.4` (`4–5 d`, midpoint `4.5 d`) across 5 isolated units.
- **WBS:**

| Unit | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **U1** | `tickerNormalizer.js`, global `StockHistoryCache` (`close` + `adjclose`), tenant `StockWatchlist`, & `backupExporter.js` allowlist (`'stockwatchlists'`) | — | 0.75 d | R9-1 |
| **U2** | Pure `stockTechnicalMath.js` + mandatory pre-UI golden unit suite `stockTechnicalMath.test.js` (`T10-Golden`) | — | 1.0 d | R10-1 |
| **U3** | `stockHistoryService.js` (fixed Yahoo host, `3.5s` deadline, `≤20` cron cap), `stockAnalyticsService.js` (held+watchlist trends, Watchlist CRUD), & isolated `/api/jobs/forex-revaluation` step | U1, U2 | 1.0 d | R10-2 |
| **U4** | `stockSchemas.js`, `/api/stocks/*` routes + `server.js` mount + `newEndpoints.js` + real-RS `stockTrendsApi.test.js` (`T9`, `T10-API`) | U3 | 0.75 d | R10-3 |
| **U5** | `stockTrendsService.js`, Dark Graphite `StockTrendsPage.{js,css}` (Privacy Mode, tooltips, D19 mobile, FRA disclaimer), `App.js` & `Sidebar.js` wiring, `StockTrendsPage.test.js` (`T10-UI`, `jest-axe`), full gates & `CHANGELOG.md` | U2, U4 | 1.0 d | R10-4, R11-W5b |

- **WBS Baseline Total:** **`4.5 engineering days`** (range `4.0–5.0 d`), **Task Count:** **5 units**.
- **Rollout & Rollback:** Execute on `phase-a3-5b-stock-trends` with 1 atomic commit per unit (`U1`–`U5`). Strictly additive; any unit reverts cleanly via `git revert <sha>`.
- **Actuals:** Completed all 5 units (`U1`–`U5`) on `phase-a3-5b-stock-trends` on `2026-12-18` (0 regressions; `T10-Golden` 7/7; `T9`+`T10-API` 2/2 RS tests; `observabilityTelemetry.test.js` 33/33; `T10-UI` 2/2 RTL + `jest-axe` + Privacy Mode; `SidebarHubs.test.js` 11/11).

---

## 10. Plan Quality Bar (Standalone)

- [x] Every codebase claim is cited with a file path and line number on `main@1e7a42f`
- [x] Baseline documented in §1 (including live `2026-12-18` Yahoo v8 EGX probe)
- [x] Every Must requirement (`R9-1`, `R10-1`–`R10-4`, `R11-W5b`) has a falsifiable test; `0` orphan tests
- [x] Every NFR has a measurable criterion (`±0.01` golden accuracy, `3.5s` deadline, `50`-ticker cap, `≤20` cron cap, `0px` overflow at `390px`, `0` lint/a11y/Privacy/telemetry violations)
- [x] No unresolved TBDs; zero blocking questions
- [x] Every assumption (`A1`–`A3`) has a falsifier, method, verify-by, and owner
- [x] Top 3 risks scored (`K4 = 6`, `K8 = 6`, `K-W5b-3 = 4`) with concrete mitigations & contingencies
- [x] Rollback and reversibility stated
- [x] Every §5 Decision item is `Decided` and every Verification item is `Planned`
- [x] Tier matches work with exclusion checks documented
- [x] **Approver citation spot-check**: three citations verified prior to approval (recorded in §11).

---

## 11. Approval Record (Standalone)

*Required approvers: 1 (Tier T2 with mandatory pre-UI golden-case financial math gate — repository maintainer).*

| Version approved | Approver (name / role) | Date | Source cited | Scope approved | Conditions |
|---|---|---|---|---|---|
| `v0.2` | Repository Maintainer (USER) | 2026-12-18 | Chat ("apply changes and start execution") after `/review-plan` Round 1 `APPROVED WITH CHANGES` (`gemini-3.8-flash`) | Units `U1`–`U5` (`R9-1`, `R10-1`–`R10-4`, `R11-W5b`) | Golden-case technical math suite (`U2`) must pass 100% before `U5` UI exposure |

- **Citation spot-check (suggested 3 for approver):**
  1. `backend/utils/backupExporter.js:10-35` (`COLLECTIONS_TO_EXPORT` allowlist — adds `'stockwatchlists'`, excludes global `stockhistorycaches`)
  2. `backend/routes/jobs.js:28-47` (`/api/jobs/forex-revaluation` isolated `try/catch` cron pattern)
  3. `backend/models/Trade.js:69-71` (`iteration` & integer-piastre fields used for completed-iteration Win Rate)
- **Open Blocking questions at approval:** _none_
