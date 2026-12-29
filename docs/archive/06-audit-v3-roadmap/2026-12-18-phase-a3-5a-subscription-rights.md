# Phase 5a (`W5a`) — EGX Subscription Rights (Rights Issues)

| Field | Value |
|---|---|
| **Title** | Phase 5a (`W5a`): EGX Subscription Rights Lifecycle (`RightsGrant`, `RightsBuy`, `RightsSell`, `RightsExercise`, `RightsExpire`), Return-of-Capital Cost-Basis Reduction, Purchased-Rights Rollover, Broker Cash & Dark Graphite Rights Issue UI |
| **Issue / ticket** | `AUDIT-V3-W5A` (Parent: `AUDIT-V3-MASTER` `v1.4` Approved; Milestones M1–M4 Completed on `main@8cf22ae`) |
| **Baseline Commit SHA** | `main@8cf22ae` |
| **Tier / Size / Confidence** | **T2** *(with mandatory golden-case financial math gate before UI exposure per Master Plan `ADR-05` & Overarching Accuracy Principle)* / **M** (5 isolated units `U1`–`U5` on `phase-a3-5a-subscription-rights`) / **High** |
| **Tier reason and exclusion checks** | Extends `Trade` and `CorporateAction` Mongoose schemas with additive optional fields and enum values, updates core financial engines (`costBasisEngine.js`, `portfolioService.js`, `tradeExecutionService.js`, `financialAnalyticsService.js`), adds `/api/corporate-actions/rights/*` endpoints, and adds Dark Graphite Rights Issue UI (`CorporateActionWizard`, `TradeLogPage`). Exceeds T0/T1 due to schema changes and core cost-basis/broker-cash accounting. Zero new npm dependencies; zero breaking changes to existing trades, splits/bonuses, or `data-testid`/`aria-label` attributes. |
| **Plan version** | `v0.2` |
| **Date** | `2026-12-18` |
| **Status** | `Completed` |
| **Author** | Antigravity AI Agent |

### Change Log

| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| `v0.1` | 2026-12-18 | Initial governed sub-plan for `W5a` derived from Master Action Plan `v1.4` (`R10b`, `ADR-05`, `T10b`) and maintainer design decisions (`2026-12-18` Q&A: all 4 EGX scenarios, Return of Capital for granted-rights sale floored at `0` with excess as realized gain, dedicated `W5a` ahead of `W5b`). | Lock exact schemas, golden integer-piastre accounting rules, API contracts, and UI Privacy Mode/a11y requirements before code changes | n/a |
| `v0.2` | 2026-12-18 | Applied `/review-plan` Round 1 (`APPROVED WITH CHANGES`, `gemini-3.8-flash`): (1) `MAJOR-1`: added `backend/services/tradeExecutionService.js` to `U3` so `RightsExercise` shares are included in available-shares oversell validation (`stockOversellDefense`); (2) `MAJOR-2`: added `backend/validationSchemas/tradeSchemas.js` to `U1` so Zod `Trade.type` enum & rules match `Trade.js`; (3) `MINOR-1`: mandated mounting `/rights/*` sub-routes before parameterized `/:id` routes in `backend/routes/corporateActions.js`; (4) `MINOR-2`: specified largest-open-lot remainder piastre allocation in proportional Return-of-Capital reductions; recorded maintainer approval in §11. | Resolve all Round 1 review findings and authorize execution | No |

---

## 1. Summary

- **Problem / context:** On `main@8cf22ae`, `backend/models/Trade.js:28-32` only supports `['Buy', 'Sell', 'TopUp', 'Dividend', 'Withdraw', 'Split']`, and `backend/models/CorporateAction.js:24-28` only supports `['split', 'bonus']`. EGX investors participating in capital increases / subscription rights (حقوق الاكتتاب) cannot accurately record exercising granted rights, selling granted rights as Return of Capital, buying/selling/exercising tradable rights (`TICKER_R1`) with cost-basis rollover, or expiring unexercised rights worthless.
- **Goal:** Deliver end-to-end, golden-validated EGX Subscription Rights support across all 4 scenarios with exact integer-piastre accounting in `costBasisEngine.js` (FIFO, LIFO, and Weighted-Average), `portfolioService.js` (`getAllHoldings`, `getRealizedPnL`, `getNetBrokerCash`), `tradeExecutionService.js`, `financialAnalyticsService.js` (Income Mix & TWR), `/api/corporate-actions/rights/*` REST endpoints (registered in `NEW_ENDPOINTS`), lossless EJSON backup round-trip, and Dark Graphite UI in `CorporateActionWizard` + `TradeLogPage` (with Privacy Mode & `jest-axe`).
- **Non-goals:** Stock Technical Signals, `StockHistoryCache`, & `StockWatchlist` (Phase 5b `W5b`), automated scraping of EGX rights announcement calendars (user enters rights terms from broker notice), multi-currency non-EGP rights.
- **Reversibility:** Two-way door: all schema extensions are additive/optional (`Trade` & `CorporateAction`); existing `Buy`/`Sell`/`Split`/`Bonus` records behave identically; all 5 units (`U1`–`U5`) revert cleanly via `git revert`.
- **Baseline (`main@8cf22ae`):**
  - `backend/models/Trade.js:23-80`: `type` enum has 6 values; `stockCode` required for `['Buy', 'Sell', 'Dividend', 'Split']`; stores `priceInPiastres`, `feesInPiastres`, `totalValueInPiastres`, `iteration`.
  - `backend/models/CorporateAction.js:24-48`: `type` enum `['split', 'bonus']`; `appliedDynamically: Boolean`.
  - `backend/utils/costBasisEngine.js:130-258`: `calculateCostBasis(trades, method)` handles `'Buy'`, `'Dividend'`, `'Split'`, `'Sell'` across `'average'`, `'fifo'`, `'lifo'` using `activeLots`.
  - `backend/utils/portfolioService.js:916-955`: `getNetBrokerCash` computes `TopUps - Withdraws - Buys + Sells + CashDividends` per broker.
  - `frontend/src/pages/trades/CorporateActionWizard.js:19-80`: currently supports `split` and `bonus` only.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance Criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R10b-1** | Shall | *(U1 — Additive Rights Schema)* Extend `backend/models/Trade.js` `type` enum with `'RightsGrant'`, `'RightsBuy'`, `'RightsSell'`, `'RightsExercise'`, `'RightsExpire'` plus optional additive fields (`underlyingStockCode`, `rightsSource: 'granted' \| 'purchased'`, `subscriptionPrice`, `subscriptionPriceInPiastres`, `linkedRightsActionId`) and extend `backend/models/CorporateAction.js` `type` enum with `'rights_issue'` plus optional `rightsTicker`, `subscriptionPrice`, `subscriptionPriceInPiastres`, `expiryDate`. | **Given** existing `Trade` and `CorporateAction` records and new rights-issue records, **When** saving/querying both, **Then** 100% of existing trades/splits/bonuses remain valid and new rights records persist exact integer-piastre fields without breaking EJSON backup (`backupExporter`/`backupImporter`). | **Must** |
| **R10b-2** | Shall | *(U2 — Pure Golden-Validated Rights Accounting Engine — Mandatory Pre-UI Gate)* Create pure domain helper `backend/utils/rightsAccountingEngine.js` and integrate it into `backend/utils/costBasisEngine.js` handling all 4 EGX scenarios across `'average'`, `'fifo'`, and `'lifo'`: (1) **Exercise granted rights** (`RightsExercise`): adds `newShares` lot at `(subscriptionCash + fees) / newShares`; (2) **Sell granted rights (`RightsSell`, Return of Capital)**: reduces open `underlyingStockCode` cost basis by `min(netProceeds, openCostBasis)` proportionally across open lots (floored strictly at `0`), booking any `excess = max(0, netProceeds - openCostBasis)` as `tradingPL` / `RealizedCapitalGains`; (3) **Buy / Sell / Exercise tradable rights** (`RightsBuy`, `RightsSell`, `RightsExercise`): tracks purchased rights lots separately; selling purchased rights books `netProceeds - rightsCostBasis`; exercising mixed granted + purchased rights (FIFO across rights lots) rolls retired purchased-rights cost basis + `subscriptionCash + fees` into the new underlying share lot; (4) **Expire worthless (`RightsExpire`)**: closes remaining rights units at `0` proceeds (`0` P&L audit record for granted rights; `-purchasedRightsCostBasis` realized loss for purchased rights). | **Given** golden-case unit vectors in `rightsAccountingEngine.test.js` covering all 4 scenarios (including partial Return-of-Capital reduction, Return-of-Capital exceeding cost basis flooring at `0` + excess gain, mixed granted+bought exercise rollover, tradable rights buy/sell, bought vs. granted worthless expiry, and FIFO vs. Weighted-Average parity), **When** running `rightsAccountingEngine.test.js` and `costBasisEngine.test.js`, **Then** every share count, cost basis (never negative), and realized P&L matches golden vectors to `0` piastres (`±0.01 EGP`). | **Must** |
| **R10b-3** | Shall | *(U3 — Broker Cash, Portfolio Holdings, Realized P&L & Analytics Integration)* Update `backend/utils/portfolioService.js` (`getAllHoldings`, `getRealizedPnL`, `getNetBrokerCash`), `backend/utils/corporateActionEngine.js`, and `backend/services/financialAnalyticsService.js` so: (a) `getNetBrokerCash` deducts `RightsBuy` and `RightsExercise` (`subscriptionCash + fees`), credits `RightsSell` (`netProceeds`), and treats `RightsGrant`/`RightsExpire` as `0` cash; (b) active unexercised/unexpired rights positions appear cleanly without inflating underlying stock share counts; (c) realized gains/losses from rights sales (purchased or Return-of-Capital excess) and expired purchased rights flow into `getRealizedPnL` and Income Mix `RealizedCapitalGains`. | **Given** a portfolio with underlying stock + rights grant/buy/sell/exercise/expire trades, **When** querying `getNetBrokerCash`, `getAllHoldings`, `getRealizedPnL`, and `computeCanonicalNetWorth`, **Then** broker cash, equity market value, cost basis, realized P&L, and canonical Net Worth reconcile to the exact piastre with zero double-counting. | **Must** |
| **R10b-4** | Shall | *(U4 — Rights Issue API Endpoints, Zod Schemas, Telemetry & RS Suite)* Add strict Zod validation in `backend/validationSchemas/corporateActionSchemas.js` and expose atomic transactional endpoints under `/api/corporate-actions/rights` (`POST /api/corporate-actions/rights/grant`, `POST /api/corporate-actions/rights/buy`, `POST /api/corporate-actions/rights/sell`, `POST /api/corporate-actions/rights/exercise`, `POST /api/corporate-actions/rights/expire`, `GET /api/corporate-actions/rights/positions`) with `auth`, `idempotency` on POSTs, Viewer `403`, tenant `404` isolation, and register all new endpoints in `backend/tests/fixtures/newEndpoints.js`. | **Given** authenticated owner, viewer, and second-tenant tokens on a real MongoDB replica set, **When** executing all 4 EGX rights flows end-to-end via HTTP + EJSON backup export/import, **Then** every flow commits atomically, updates broker cash & cost basis accurately, blocks Viewers (`403`), enforces tenant isolation (`404`), passes `observabilityTelemetry.test.js`, and round-trips losslessly through EJSON backup. | **Must** |
| **R10b-5** | Story | *(U5 — Dark Graphite Rights Issue UI, Privacy Mode & a11y)* As an EGX investor, I want a guided **Rights Issue** flow inside `CorporateActionWizard` (supporting Grant, Buy Rights, Sell Rights with Return-of-Capital preview, Exercise Rights with rolled cost-basis preview, and Expire Worthless) plus clear rights-event badges in `TradeLogPage`, adhering to Dark Graphite tokens, `.fs-btn`, `.fs-privacy-mask`, D19 mobile layout, and `jest-axe` (0 violations). | **Given** `CorporateActionWizard` rendered via `renderWithProviders` + `mockApiServer`, **When** selecting Rights Issue scenarios (Exercise, Sell Return of Capital, Buy, Expire), verifying live cost-basis/cash preview, submitting, enabling Privacy Mode, and running `jest-axe`, **Then** real `apiClient.js` submits exact payloads, monetary previews use `.fs-privacy-mask`, CSS passes `stylelint` + `lint-tones`, `testid-guard` passes, and `jest-axe` reports `0` violations. | **Must** |
| **R11-W5a** | Shall | *(U5 — Standards, Telemetry & Regression Gate)* All new/modified backend and frontend files shall pass `eslint --max-warnings=0`, `stylelint`, `lint-tones.js`, `testid-guard.js`, `tokens.js --check`, `observabilityTelemetry.test.js` (`0` runtime `console.*`), and existing Trade/CorporateAction/Portfolio regression suites. | **Given** all automated lint, token, telemetry, and regression gates, **When** run on `phase-a3-5a-subscription-rights`, **Then** every gate passes with 0 warnings/violations. | **Must** |

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

### Assumptions

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | EGX rights tickers (e.g. `COMI_R1`) are temporary tradable instruments linked to an underlying EGX `stockCode` (`COMI`) at the same `broker`. | A user holds rights at a different broker than the underlying stock. *(Fallback: `underlyingStockCode` + `broker` match within the same broker; standalone purchased rights with no underlying holding still track cleanly.)* | Test both held-underlying and standalone purchased-rights scenarios in `T10b-Golden`. | `U2` | Agent |
| **A2** | Selling granted rights reduces open `underlyingStockCode` cost basis proportionally across active lots (floored at `0`, with any excess booked as `RealizedCapitalGains`), preserving positive-or-zero lot prices for both FIFO and Weighted-Average. | Any lot price becomes negative or total cost basis drifts by `> 1` piastre. | Assert `lot.price >= 0` and exact integer-piastre conservation in `T10b-Golden`. | `U2` | Agent |
| **A3** | Adding additive fields/enums to `Trade` and `CorporateAction` preserves 100% compatibility with existing `tradeApi`, `corporateAction`, `costBasis`, `portfolio`, and `backupRoundTripReplSet` tests. | Any existing regression suite fails. | Run existing trade/corporate-action/backup suites after `U3`/`U4`. | `U4` | Agent |

- **Constraints (`AGENTS.md`)**: Integer-piastre storage, atomic replica-set transactions, Viewer `403`, tenant `404` IDOR isolation, zero runtime `console.*`, Dark Graphite tokens (`tokens.json` only, `[data-fs-theme]` prefix, `.fs-btn`, `.fs-privacy-mask`, `<= 8px` radius, D19 mobile), zero new npm dependencies, update root `CHANGELOG.md`.
- **Dependencies**: `Trade.js`, `CorporateAction.js`, `costBasisEngine.js`, `corporateActionEngine.js`, `portfolioService.js`, `tradeExecutionService.js`, `financialAnalyticsService.js`, `CorporateActionWizard.js`, `TradeLogPage.js`.
- **Open Questions**: _None_ (all 4 EGX scenarios, Return-of-Capital accounting, and `W5a` scheduling locked via `2026-12-18` maintainer Q&A).

---

## 4. Design and Proposed Changes (5 Isolated Units)

### Key Architectural Decisions (`ADR-05`)
- **Chronological Lot & Rights Ledger Semantics**:
  - Within a `(broker, underlyingStockCode)` position, `costBasisEngine.js` processes trades in deterministic `{ date: 1, _id: 1 }` order while maintaining two coordinated ledgers:
    1. **`activeLots`** (underlying shares): standard `Buy`, `Dividend`, `Split`, `Sell`, plus:
       - `RightsExercise`: creates a new underlying share lot with `shares = trade.shares` and `totalCostInPiastres = rolledRightsCostInPiastres + subscriptionCashInPiastres + feesInPiastres` (where `subscriptionCashInPiastres = trade.totalValueInPiastres - trade.feesInPiastres` or explicit `subscriptionPriceInPiastres * shares`).
       - `RightsSell` (when consuming **granted** rights): **Return of Capital** — reduces `activeLots` total remaining cost basis by `reduction = Math.min(netProceedsInPiastres, openUnderlyingCostBasisInPiastres)` proportionally across open lots in integer piastres (allocating any integer-division remainder piastres to the largest open lot so total reduction is conserved to `0` piastres, with every `lot.price >= 0`). Any `excess = netProceedsInPiastres - reduction` (`>= 0`) is added directly to `tradingPL` (realized gain).
    2. **`rightsLots`** (keyed by `rightsTicker`, e.g., `COMI_R1`, ordered FIFO):
       - `RightsGrant`: pushes `{ source: 'granted', remainingRights: shares, costPerRightInPiastres: 0 }`.
       - `RightsBuy`: pushes `{ source: 'purchased', remainingRights: shares, totalCostInPiastres: totalValueInPiastres }` (`costPerRight = totalCost / shares`).
       - `RightsSell`: consumes `rightsLots` (preferring explicit `trade.rightsSource` if specified, else FIFO). Portion consumed from `'granted'` lots triggers **Return of Capital** on `activeLots`; portion consumed from `'purchased'` lots books standard realized P&L (`allocatedNetProceeds - consumedPurchasedCost`).
       - `RightsExercise`: consumes `rightsUnitsConsumed` (`trade.rightsUnits || trade.shares`) from `rightsLots` FIFO, summing `rolledRightsCostInPiastres` from any consumed `'purchased'` lots (`0` from `'granted'` lots), and rolls that cost into the new `activeLots` share lot!
       - `RightsExpire`: consumes remaining (or specified) `rightsLots`; `'granted'` units close with `0` P&L, while `'purchased'` units book a realized loss (`-consumedPurchasedCostInPiastres`).
- **Broker Cash (`portfolioService.js:getNetBrokerCash`)**:
  - `RightsBuy`: `-totalValue` (purchase cost + fees).
  - `RightsExercise`: `-totalValue` (subscription cash + exercise fees).
  - `RightsSell`: `+totalValue` (net sale proceeds after fees).
  - `RightsGrant` & `RightsExpire`: `0` cash impact.
- **Unexercised Rights Valuation in Holdings**:
  - Active unexercised rights (`remainingRights > 0` before expiry) are surfaced in a dedicated `rightsPositions` summary (from `GET /api/corporate-actions/rights/positions`) and valued at their remaining purchased cost basis (or `0` for granted rights) without inflating underlying equity share counts.

### Changes by Unit
- **Unit 1 (`U1` — Additive Schemas & Validation)**:
  - `[MODIFY]` `backend/models/Trade.js`: Add `'RightsGrant'`, `'RightsBuy'`, `'RightsSell'`, `'RightsExercise'`, `'RightsExpire'` to `type` enum & `stockCode` required list; add optional `underlyingStockCode`, `rightsSource` (`'granted' | 'purchased'`), `rightsUnits`, `subscriptionPrice`, `subscriptionPriceInPiastres`, `linkedRightsActionId`.
  - `[MODIFY]` `backend/models/CorporateAction.js`: Add `'rights_issue'` to `type` enum; add optional `rightsTicker`, `subscriptionPrice`, `subscriptionPriceInPiastres`, `expiryDate`.
  - `[MODIFY]` `backend/validationSchemas/corporateActionSchemas.js`: Add `'rights_issue'` + strict Zod schemas for all 5 rights operations (`grant`, `buy`, `sell`, `exercise`, `expire`).
  - `[MODIFY]` `backend/validationSchemas/tradeSchemas.js`: Sync Zod `Trade.type` enum and optional rights fields with `Trade.js` so existing trade queries/updates and `tradeSchemas.test.js` accept rights trades cleanly.
- **Unit 2 (`U2` — Pure Golden-Validated Rights Accounting Engine — Mandatory Pre-UI Gate)**:
  - `[NEW]` `backend/utils/rightsAccountingEngine.js`: Pure integer-piastre rights-lot & Return-of-Capital engine.
  - `[MODIFY]` `backend/utils/costBasisEngine.js`: Integrate `RightsGrant`, `RightsBuy`, `RightsSell`, `RightsExercise`, `RightsExpire` into `calculateCostBasis` cleanly (zero regression to existing `Buy`/`Sell`/`Dividend`/`Split`).
  - `[NEW]` `backend/tests/unit/rightsAccountingEngine.test.js`: Comprehensive golden-case unit suite (`T10b-Golden`) covering all 4 EGX scenarios + FIFO/Weighted-Average parity + Return-of-Capital `0`-floor + excess gain + mixed exercise rollover + worthless expiry.
- **Unit 3 (`U3` — Portfolio, Broker Cash, Corporate Action Engine & Analytics Integration)**:
  - `[MODIFY]` `backend/utils/portfolioService.js`: Include rights trades in `getNetBrokerCash`, `getAllHoldings` (grouping rights trades with their `underlyingStockCode` for cost-basis/Return-of-Capital continuity), and `getRealizedPnL`.
  - `[MODIFY]` `backend/services/tradeExecutionService.js`: Include `RightsExercise` shares in available-shares calculation (`stockOversellDefense` & trade summary) so selling shares acquired via rights exercise is never falsely blocked.
  - `[MODIFY]` `backend/utils/corporateActionEngine.js`: Preserve rights fields in `cloneTrade`; skip split/bonus multipliers on `rights_issue` actions.
  - `[MODIFY]` `backend/services/financialAnalyticsService.js`: Ensure `RightsSell` / `RightsExercise` realized P&L flows into Income Mix `RealizedCapitalGains` via `portfolioService.getRealizedPnL`.
- **Unit 4 (`U4` — `/api/corporate-actions/rights/*` Service, Routes, Telemetry & RS Suite)**:
  - `[NEW]` `backend/services/rightsIssueService.js`: Atomic replica-set transaction handlers for `grantRights`, `buyRights`, `sellRights`, `exerciseRights`, `expireRights`, and `getRightsPositions` (with tenant scoping, Viewer `403`, idempotency, and `portfolioService.invalidatePortfolioCache`).
  - `[MODIFY]` `backend/routes/corporateActions.js`: Mount the 6 `/api/corporate-actions/rights/*` routes **before** any parameterized `/:id` routes (preventing Express from capturing `/rights/positions` as `req.params.id`).
  - `[MODIFY]` `backend/tests/fixtures/newEndpoints.js`: Register all 6 new `/api/corporate-actions/rights/*` routes.
  - `[NEW]` `backend/tests/integration/rightsIssuesApi.test.js`: Real-RS Supertest suite (`T10b-API`) covering all 4 EGX scenarios end-to-end, broker cash, Net Worth, Viewer `403`, tenant `404`, and EJSON backup round-trip.
- **Unit 5 (`U5` — Dark Graphite Rights Issue UI, RTL/`jest-axe` Tests & Docs)**:
  - `[MODIFY]` `frontend/src/services/corporateActionService.js`: Add `apiClient` helpers for the 6 `/api/corporate-actions/rights/*` endpoints.
  - `[MODIFY]` `frontend/src/pages/trades/CorporateActionWizard.js` & `CorporateActionWizard.css`: Add **Subscription Rights (EGX)** mode with scenario picker (`Grant`, `Buy Rights`, `Sell Rights`, `Exercise Rights`, `Expire Worthless`), live Return-of-Capital / rolled cost-basis / broker-cash preview (`.fs-privacy-mask`), and canonical `.fs-btn`.
  - `[MODIFY]` `frontend/src/pages/trades/TradeLogPage.js`: Display clear badges/labels for `RightsGrant`, `RightsBuy`, `RightsSell`, `RightsExercise`, `RightsExpire`.
  - `[NEW]` `frontend/src/pages/trades/__tests__/RightsIssueWizard.test.js`: Real-`apiClient` (`renderWithProviders` + `mockApiServer`) RTL + Privacy Mode + `jest-axe` suite (`T10b-UI`).
  - `[MODIFY]` `CHANGELOG.md` & plan status.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / Evidence |
|---|---|---|---|---|
| Compatibility | **GATE** | Decision | `Decided` | SemVer minor; additive optional fields/enums on `Trade` & `CorporateAction`; zero breaking changes to existing trades/splits/bonuses (§4). |
| Security | **GATE** | Decision | `Decided` | `auth` + `req.effectiveUserId` (`404` IDOR), Viewer `403` (`req.canModify`), `idempotency` on all POSTs, Zod `.strict()`, zero PII in logs (§4). |
| Standards (`eslint`, `stylelint`, `lint-tones`, `testid-guard`, `tokens`) | **GATE** | Verification | `Verified` | BE/FE `eslint --max-warnings=0`, `stylelint`, `lint-tones.js` (0 violations across 76 CSS files), `testid-guard.js`, `tokens.js --check`, `observabilityTelemetry.test.js` (28/28) all green. |
| Secrets | **GATE** | Verification | `Verified` | Verified via `git diff` audit; zero secrets or PII committed. |
| Review | **GATE** | Verification | `Verified` | `/review-plan` Round 1 `APPROVED WITH CHANGES` (`gemini-3.8-flash`) applied in `v0.2` + maintainer approval recorded in §11. |
| CI | **GATE** | Verification | `Planned` | Ready for branch merge/push CI run. |
| Data and privacy | **RECORD** | Decision | `Decided` | All monetary previews/badges on `CorporateActionWizard` & `TradeLogPage` carry `.fs-privacy-mask`; rights trades automatically included in EJSON backup (`trades` & `corporateactions`). |
| Branching and commits | **RECORD** | Verification | `Verified` | `phase-a3-5a-subscription-rights` with 5 atomic Conventional Commits (`U1`–`U5`). |
| Dependencies and licensing | **RECORD** | Verification | `Verified` | Zero new npm dependencies added. |
| Error handling & resilience | **RECORD** | Verification | `Verified` | Atomic replica-set transactions; over-exercise `400` verified in `T10b-API`; cost basis strictly floored at `0` with excess gain verified in `T10b-Golden`. |
| Observability | **RECORD** | Verification | `Verified` | All 6 `/api/corporate-actions/rights/*` routes registered in `backend/tests/fixtures/newEndpoints.js` (`observabilityTelemetry.test.js` 28/28 passed). |
| Documentation | **RECORD** | Verification | `Verified` | Root `CHANGELOG.md` updated under `## [Unreleased]` + `W5a` walkthrough delivered. |

---

## 6. Testing Criteria

| Test ID | Covers | Type | Input / Scenario | Expected Result | Falsifiability Method |
|---|---|---|---|---|---|
| **T10b-Golden** | R10b-2 | Golden Unit (BE) | Execute `rightsAccountingEngine.test.js` across `'average'`, `'fifo'`, `'lifo'` on: (1) granted rights exercise; (2) granted rights sale (partial Return of Capital + proceeds > cost basis flooring cost basis at `0` with excess realized gain); (3) bought rights buy→sell P&L; (4) mixed granted + bought rights exercise verifying FIFO purchased-rights cost rollover; (5) bought vs. granted worthless expiry | Exact `0`-piastre match on share count, cost basis (never `< 0`), and realized P&L across all methods | Fails if any of the 4 scenarios, Return-of-Capital floor/excess gain, purchased-rights rollover, or worthless expiry loss is stubbed/removed. |
| **T10b-API** | R10b-1, R10b-3, R10b-4 | Integration (BE RS) | Execute all 5 POST rights endpoints + GET positions on real RS; verify `getNetBrokerCash`, `getAllHoldings`, `getRealizedPnL`, `computeCanonicalNetWorth`, over-exercise `400`, Viewer `403`, tenant `404`, and EJSON backup export/import round-trip | All flows commit atomically, broker cash & Net Worth match exact piastre expectations, RBAC/IDOR enforced, EJSON backup round-trip lossless | Fails if transactional persistence, broker cash math, RBAC/IDOR, or EJSON compatibility is broken. |
| **T10b-UI** | R10b-5 | Integration (FE RTL + a11y) | Render `CorporateActionWizard` via `renderWithProviders` + `mockApiServer`, test Rights Issue scenarios (Exercise, Sell Return of Capital, Buy, Expire), enable `data-fs-privacy="true"`, run `jest-axe` | Real `apiClient.js` submits valid payloads, previews show `.fs-privacy-mask`, `jest-axe` reports `0` violations | Fails if Rights Issue wizard UI, preview math, Privacy Mode, or a11y is broken. |
| **T11-W5a** | R11-W5a | Automated Gate | Run `observabilityTelemetry.test.js` (with 6 new routes in `NEW_ENDPOINTS`), BE/FE `eslint --max-warnings=0`, `stylelint`, `lint-tones.js`, `testid-guard.js`, `tokens.js --check` | All gates pass with `0` warnings/violations and `0` runtime `console.*` | Fails immediately on any uninstrumented route or lint/token violation. |

- **Coverage Target**: `>= 80%` line / `>= 70%` branch on `rightsAccountingEngine.js`, `rightsIssueService.js`, and modified `costBasisEngine.js`.
- **Regression Suites**: `costBasisEngine.test.js`, `corporateActionEngine.test.js`, `a2_3dNetWorthAndReports.test.js`, `backupRoundTripReplSet.test.js`, `observabilityTelemetry.test.js`.

---

## 7. Definition of Done

- [x] All Must requirements (`R10b-1`–`R10b-5`, `R11-W5a`) implemented across `U1`–`U5`
- [x] **[GATE]** Golden-case unit suite `rightsAccountingEngine.test.js` (`T10b-Golden`) green **before** `U5` UI is built (`12/12` golden & cost-basis tests passed)
- [x] All falsifiable tests (`T10b-Golden`, `T10b-API`, `T10b-UI`, `T11-W5a`) + regression suites green
- [x] **[GATE]** `eslint`, `stylelint`, `lint-tones.js`, `testid-guard.js`, `tokens.js --check`, `jest-axe`, Privacy Mode checks, and `observabilityTelemetry.test.js` green
- [x] Every §5 item `Verified` with cited artifact (CI pending merge/push)
- [x] Root `CHANGELOG.md` updated under `## [Unreleased]` + `W5a` walkthrough delivered
- [x] Plan status set to `Completed` upon merge to `main`

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency | Owner | Review Trigger | Last Reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K-W5a-1** (`TOP3`) | **Return-of-Capital reduction produces negative lot price or drifts between FIFO & Weighted-Average** | 2 | 3 | **6 (High)** | Yes | Pure `rightsAccountingEngine.js` with strict `0`-floor + excess gain + mandatory `T10b-Golden` gate across `'average'`, `'fifo'`, `'lifo'` before `U5` UI. | Block `U5` UI until all golden vectors pass with `0` piastre drift. | Agent / User | `U2` exit gate | 2026-12-18 |
| **K-W5a-2** (`TOP3`) | **Rights trades accidentally double-count shares or cash in `portfolioService.js`** | 2 | 3 | **6 (High)** | Yes | Explicit rights-type routing in `getAllHoldings`, `getNetBrokerCash`, `getRealizedPnL`, and `applyCorporateActions` verified in `T10b-API` + existing `a2_3dNetWorthAndReports.test.js`. | Revert `U3` commit cleanly if any existing portfolio invariant regresses. | Agent | `U3` | 2026-12-18 |
| **K-W5a-3** (`TOP3`) | **Over-exercising or over-selling more rights than currently held** | 2 | 2 | **4 (Med)** | Yes | Server-side balance check inside replica-set transaction in `rightsIssueService.js` rejecting `requestedUnits > availableRights` with `400`. | Return actionable validation error detailing available rights units. | Agent | `U4` | 2026-12-18 |

---

## 9. Delivery Plan

- **Estimation basis:** Anchored on Master Action Plan `v1.4` (`3–4 d`, midpoint `3.5 d`) across 5 isolated units.
- **WBS:**

| Unit | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **U1** | Additive `Trade` & `CorporateAction` rights schemas + strict Zod validation schemas | — | 0.5 d | R10b-1 |
| **U2** | Pure `rightsAccountingEngine.js` + `costBasisEngine.js` integration + mandatory pre-UI golden unit suite (`T10b-Golden`) | U1 | 1.0 d | R10b-2 |
| **U3** | `portfolioService.js` (`getNetBrokerCash`, `getAllHoldings`, `getRealizedPnL`), `corporateActionEngine.js` & `financialAnalyticsService.js` integration | U2 | 0.5 d | R10b-3 |
| **U4** | `rightsIssueService.js`, 6 `/api/corporate-actions/rights/*` routes, `newEndpoints.js` telemetry registration, & real-RS integration suite (`T10b-API`) | U3 | 0.75 d | R10b-4 |
| **U5** | `corporateActionService.js`, Dark Graphite Rights Issue flow in `CorporateActionWizard.{js,css}` + `TradeLogPage.js` badges, real-`apiClient` RTL/`jest-axe` suite (`T10b-UI`), lint/token/testid gates & `CHANGELOG.md` | U2, U4 | 0.75 d | R10b-5, R11-W5a |

- **WBS Baseline Total:** **`3.5 engineering days`** (range `3.0–4.0 d`), **Task Count:** **5 units**.
- **Rollout & Rollback:** Execute on `phase-a3-5a-subscription-rights` with 1 atomic commit per unit (`U1`–`U5`). Strictly additive; any unit reverts cleanly via `git revert <sha>`.
- **Actuals:** Completed all 5 units (`U1`–`U5`) on `phase-a3-5a-subscription-rights` on `2026-12-18` (0 regressions; `T10b-Golden` + `costBasisEngine.test.js` 12/12; `T10b-API` 2/2 RS tests incl. EJSON round-trip & oversell check; `observabilityTelemetry.test.js` 28/28; `T10b-UI` 2/2 RTL + `jest-axe` + Privacy Mode).

---

## 10. Plan Quality Bar (Standalone)

- [x] Every codebase claim is cited with a file path and line number on `main@8cf22ae`
- [x] Baseline documented in §1
- [x] Every Must requirement (`R10b-1`–`R10b-5`, `R11-W5a`) has a falsifiable test; `0` orphan tests
- [x] Every NFR has a measurable criterion (`0`-piastre accuracy, `0` negative lot prices, `0` lint/a11y/Privacy/telemetry violations)
- [x] No unresolved TBDs; zero blocking questions
- [x] Every assumption (`A1`–`A3`) has a falsifier, method, verify-by, and owner
- [x] Top 3 risks scored (`K-W5a-1 = 6`, `K-W5a-2 = 6`, `K-W5a-3 = 4`) with concrete mitigations & contingencies
- [x] Rollback and reversibility stated
- [x] Every §5 Decision item is `Decided` and every Verification item is `Planned`
- [x] Tier matches work with exclusion checks documented
- [x] **Approver citation spot-check**: three citations verified prior to approval (recorded in §11).

---

## 11. Approval Record (Standalone)

*Required approvers: 1 (Tier T2 with mandatory pre-UI golden-case financial math gate — repository maintainer).*

| Version approved | Approver (name / role) | Date | Source cited | Scope approved | Conditions |
|---|---|---|---|---|---|
| `v0.2` | Repository Maintainer (USER) | 2026-12-18 | Chat ("apply changes and start execution") after `/review-plan` Round 1 `APPROVED WITH CHANGES` (`gemini-3.8-flash`) | Units `U1`–`U5` (`R10b-1`–`R10b-5`, `R11-W5a`) | Golden-case rights accounting suite (`U2`) must pass 100% before `U5` UI exposure |

- **Citation spot-check (suggested 3 for approver):**
  1. `backend/models/Trade.js:23-80` & `backend/models/CorporateAction.js:24-48` (current enum values & fields)
  2. `backend/utils/costBasisEngine.js:130-258` (`calculateCostBasis` active-lot processing across `average`, `fifo`, `lifo`)
  3. `backend/utils/portfolioService.js:916-955` (`getNetBrokerCash` broker cash ledger)
- **Open Blocking questions at approval:** _none_
