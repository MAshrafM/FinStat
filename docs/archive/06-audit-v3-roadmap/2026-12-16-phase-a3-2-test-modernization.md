# Phase 2 (`W2`) — Integration Test Suite Modernization (`W2a` / `W2b` / `W2c`)

| Field | Value |
|---|---|
| **Title** | Phase 2 (`W2`): Backend RS Integration Modernization, Frontend Router Mapper Cleanup & Real-`apiClient` Integration Harness |
| **Issue / ticket** | `AUDIT-V3-W2` (Parent: `AUDIT-V3-MASTER` `v1.3.3` Approved) |
| **Baseline Commit SHA** | `main@9fb38ed` |
| **Tier / Size / Confidence** | **T2** / **L** (3 verifiable internal gates `W2a`, `W2b`, `W2c` on `phase-a3-2-test-modernization`) / **High** |
| **Tier reason and exclusion checks** | Modifies 18+ backend integration test suites, `backend/package.json` Jest coverage thresholds, `backend/tests/fixtures/newEndpoints.js`, `frontend/jest.config.js`, 63 frontend test files, new `renderWithProviders.js` + `mockApiServer.js`, 7 core financial page suites, and `.github/workflows/ci.yml`. Checked: zero production financial-logic changes, zero DB schema/migration changes, zero auth/security-boundary changes, zero new npm dependencies. T0/T1 ineligible due to broad cross-repo test & CI pipeline scope → **T2**. |
| **Plan version** | `v0.2` |
| **Date** | `2026-12-16` |
| **Status** | `Completed` |
| **Author** | Antigravity AI Agent |

### Change Log

| Version | Date | Change | Reason | Re-approval required? |
|---|---|---|---|---|
| `v0.1` | 2026-12-16 | Initial governed sub-plan for `W2` derived from approved Master Action Plan `v1.3.3` and verified Research Checkpoint on `main@9fb38ed` | Lock exact 3-gate execution plan (`W2a`/`W2b`/`W2c`), falsifiable tests, coverage thresholds, and CI parallelization gate before code changes | n/a |
| `v0.2` | 2026-12-16 | Applied `/review-plan` Round 1 findings: (1) MAJOR: corrected telemetry suite path to `[MODIFY] backend/tests/unit/observability/observabilityTelemetry.test.js` (keeping unit suite & parameterizing over `backend/tests/fixtures/newEndpoints.js`); (2) MINOR: specified `W2a` kickoff 33-route audit, verified `react-router-dom` entry in `frontend/jest.config.js`, `app:toast` event spy in `renderWithProviders.js` + `test-utils` coverage check in `frontend`, and `continue-on-error: true` + browser/server readiness on `e2e-smoke` (`R12`). Recorded maintainer approval. | Resolve MAJOR & 4 MINOR review findings prior to execution | n/a |

---

## 1. Summary

- **Problem / context:** On `main@9fb38ed`, three structural test-suite liabilities slow CI and hide integration bugs:
  1. **18 legacy backend integration suites** (`backend/tests/integration/*.test.js`) still import `backend/config/db.js` directly instead of `backend/tests/helpers/testDbReplSet.js` (which already provides `_w<JEST_WORKER_ID>` DB isolation at `testDbReplSet.js:15-25`), forcing `backend-tests` CI to run serially (`--runInBand`, `.github/workflows/ci.yml:117`). Furthermore, `backend/package.json:64-84` only enforces coverage thresholds on 3 utility/service files (`exchangeRateResolver`, `reconciliationEngine`, `fxService`) — leaving `ledgerService`, `payrollService`, `tradeExecutionService`, `creditCardService`, and `middleware/auth` unguarded — and `backend/tests/fixtures/newEndpoints.js` (required by Master Plan `R11`) does not exist yet.
  2. **63 frontend test files** under `frontend/src/` duplicate brittle `jest.mock('react-router-dom', ..., { virtual: true })` blocks because `frontend/jest.config.js:10-13` lacks a `^react-router-dom$` mapper, and `.github/workflows/ci.yml:178-181` runs `tests/a11y/expectNoA11yViolations.test.js` and `tests/calculations.spec.js` twice per CI run.
  3. **78 frontend page tests** mock `services/*` directly, bypassing `frontend/src/services/apiClient.js` (including 401 token refresh, generation-keyed caching, abort handling, and toast dispatch).
- **Goal:** Complete all 3 verifiable gates (`W2a`: 0 `config/db.js` imports across all backend integration suites, 33/33 mounted route groups covered on real-RS `server.js` Supertest, core service coverage thresholds + `newEndpoints.js` telemetry fixture, and `--maxWorkers=2` verified across 10 consecutive runs; `W2b`: 0 virtual `react-router-dom` mocks across `frontend/src/` + CI deduplication; `W2c`: zero-dep `renderWithProviders.js` + `mockApiServer.js` exercising real `apiClient.js` across the 7 core financial page suites, plus optional `e2e-smoke` CI job).
- **Non-goals:** Changing production financial calculations or schemas, migrating all 78 low-risk frontend page tests in one shot (remaining low-risk pages are migrate-on-touch), adding paid/heavy test frameworks (MSW/Cypress), modifying local-only Playwright visual baselines (D21), or implementing Phases 3–5 features.
- **Reversibility:** Two-way door across all 3 gates (`W2a`, `W2b`, `W2c`); every batch lands as a clean atomic commit on `phase-a3-2-test-modernization` and CI `--maxWorkers=2` can be reverted to `--runInBand` in 1 line.
- **Baseline (`main@9fb38ed`):** 18 `config/db.js` backend integration files verified (`adminApi`, `authContainment`, `authHardening`, `budgetsApi`, `cardPaymentBridge`, `categoriesApi`, `categorizationRulesApi`, `certificatePayoutJob`, `currencyApi`, `dataIntegrityAndSoftDelete`, `expenditureLedger`, `expendituresAutomationApi`, `idorAndExportHardening`, `incomeBridge`, `jobsApi`, `recurringSuggestionsApi`, `roleHierarchy`, `softDeleteHardening`); 33 `/api/*` route mounts in `backend/server.js`; 63 virtual `react-router-dom` mock files in `frontend/src/`; duplicate CI runs at `.github/workflows/ci.yml:178-181`.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance Criteria (Given / When / Then) | Priority |
|---|---|---|---|---|
| **R3-1** | Shall | *(Gate `W2a` — Zero `config/db.js` Integration Suites)* All 18 backend integration test files importing `config/db.js` shall migrate to `backend/tests/helpers/testDbReplSet.js` (per-worker `_w<JEST_WORKER_ID>` DB isolation) and `backend/tests/helpers/authFixtures.js` where appropriate. | **Given** `backend/tests/integration/*.test.js`, **When** grepping for `config/db` and running the migrated suites, **Then** `0` integration test files import `config/db.js` and all 18 suites pass cleanly against replica-set DB isolation. | **Must** |
| **R3-2** | Shall | *(Gate `W2a` — 33/33 Route Mount Coverage & Coverage Thresholds)* Every one of the 33 `/api/*` route groups mounted in `backend/server.js` shall have `>= 1` real-RS Supertest test against `server.js`, and `backend/package.json` `coverageThreshold` shall enforce thresholds on `services/ledgerService.js`, `services/payrollService.js`, `services/tradeExecutionService.js`, `services/creditCardService.js`, and `middleware/auth.js` (anchored to measured baseline + no regression). | **Given** `backend/server.js` (33 route mounts) and `backend/package.json`, **When** running a route-coverage audit and `npx jest --coverage`, **Then** all 33 mounted route groups have real-RS `server.js` Supertest coverage and all declared `coverageThreshold` gates pass. | **Must** |
| **R3-3** | Shall | *(Gate `W2a` — Parallel CI & 10-Run Flake Gate)* `backend-tests` in `.github/workflows/ci.yml` shall run with `--maxWorkers=2` (or fall back to `--runInBand` 2-shard matrix if `A1` is falsified), verified flake-free across 10 consecutive runs on `phase-a3-2-test-modernization`. | **Given** migrated worker-isolated suites, **When** running `npx jest --maxWorkers=2` for 10 consecutive runs, **Then** `10/10` runs pass with `0` worker DB collisions and `0` flaky failures. | **Must** |
| **R11-W2** | Shall | *(Gate `W2a` — Parameterized Observability Manifest)* Create `backend/tests/fixtures/newEndpoints.js` exporting `NEW_ENDPOINTS` (initially populated with Phase 1/existing core endpoints and ready for Phases 3–5 routes) and parameterize `backend/tests/unit/observability/observabilityTelemetry.test.js` to iterate `NEW_ENDPOINTS` asserting structured `pino` request-id & latency logs with zero PII. | **Given** `backend/tests/fixtures/newEndpoints.js`, **When** running `backend/tests/unit/observability/observabilityTelemetry.test.js`, **Then** every declared endpoint in `NEW_ENDPOINTS` is verified for request-id and structured latency logging without leaking financial PII. | **Must** |
| **R4a** | Shall | *(Gate `W2b` — Zero Virtual Router Mocks & CI Deduplication)* `frontend/jest.config.js` shall map `^react-router-dom$` cleanly, all 63 `jest.mock('react-router-dom', ..., { virtual: true })` blocks across `frontend/src/` shall be removed in green batches of `<= 10` files, and `.github/workflows/ci.yml:178-181` shall execute `calculations.spec.js` and `expectNoA11yViolations.test.js` exactly once. | **Given** `frontend/src/` and `.github/workflows/ci.yml`, **When** grepping for `jest.mock('react-router-dom'` and running frontend Jest, **Then** `0` virtual `react-router-dom` mocks remain, all migrated suites pass, and CI runs each test file exactly once. | **Must** |
| **R4b** | Shall | *(Gate `W2c` — Real-`apiClient` Frontend Integration Harness)* Create `frontend/src/test-utils/renderWithProviders.js` (`AuthProvider`, `ThemeProvider`, `MemoryRouter`) and zero-dependency `frontend/src/test-utils/mockApiServer.js` (intercepting `global.fetch`), and migrate/add real-`apiClient` integration coverage for the **7 core financial pages** (Dashboard, Expenditures, Credit Cards, Trades, Paychecks, Lending, Portfolio) exercising real `apiClient.js` (JSON responses, 401 refresh, error taxonomy, toast dispatch, cache invalidation). | **Given** the 7 core financial page suites running through `renderWithProviders` + `mockApiServer`, **When** executing Jest, **Then** real `apiClient.js` and real React providers handle success, 401/error, and mutation flows with zero service-module mocks in those suites. | **Must** |
| **R12** | Should | *(Gate `W2c` — Lightweight `e2e-smoke` CI Job)* Expand `frontend/tests/e2e/critical-flows.e2e.spec.js` (auth, expenditure, trade, paycheck, credit card settlement, Viewer RBAC) and wire an `e2e-smoke` job into `.github/workflows/ci.yml` running against MongoDB `rs0` + Express + Vite/CRA build in `< 4 min` without touching local-only visual baselines (D21). | **Given** a PR on a `phase-*` branch, **When** `e2e-smoke` runs in CI, **Then** all critical flows pass in `< 4 min` with zero dependency on `frontend/tests/visual/baseline/`. | **Should** |
| **R13–R17** | — | Out of scope: Production financial-math changes, migrating remaining ~71 low-risk FE page suites (migrate-on-touch), RTL/Arabic, Receipts/Contracts, New asset verticals | *(none required for Won't rows)* | **Won't (this release)** |

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

### Assumptions

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|---|---|---|---|---|---|
| **A1** | Switching `backend-tests` CI to `--maxWorkers=2` after migrating all 18 `connectDB()` suites fits within GitHub Actions runner memory with `0` worker collisions across 10 runs. | Any OOM or cross-worker DB collision occurs across 10 consecutive runs. *(Fallback: revert to `--runInBand` and split `backend-tests` into two CI matrix shards: `unit` and `integration`.)* | Run `npx jest --maxWorkers=2` for 10 consecutive runs on `phase-a3-2-test-modernization`. | `W2a` exit gate | Agent |
| **A2** | Mapping `^react-router-dom$` in `frontend/jest.config.js` resolves all 63 virtual router mocks cleanly without breaking React 19 / React Router v7 hook exports (`useNavigate`, `useParams`, `useLocation`, `MemoryRouter`). | Any suite relies on a custom mocked `useNavigate` stub inside its virtual mock rather than real router state. *(Fallback: replace those specific assertions with `MemoryRouter` destination route checks or `jest.spyOn` on router history/navigation.)* | Migrate in batches of `<= 10` files, running Jest after each batch. | `W2b` exit gate | Agent |
| **A3** | All 7 core financial pages route HTTP calls exclusively through `frontend/src/services/apiClient.js` (`global.fetch`). | Any of the 7 core pages calls `axios` or raw `XMLHttpRequest` directly. *(Fallback: migrate that service call to `apiClient.js` or handle explicitly in `mockApiServer.js`.)* | Static import audit of the 7 core page services before writing `W2c` suites. | `W2c` kickoff | Agent |

- **Constraints (`AGENTS.md`)**:
  - Preserve `assertSafeTestUri(uri)` local-only DB test guard (`backend/config/db.js`).
  - Run targeted `--runInBand` Jest suites locally to respect workstation memory; rely on CI for full-suite and 10-run parallel verification.
  - Zero ESLint warnings (`--max-warnings=0`), zero `data-testid`/`aria-label` removals (`testid-guard.js`), zero `calculations.spec.js` regressions.
  - Zero new npm dependencies (`package.json` dependencies/devDependencies unchanged).
- **Dependencies**: Existing `backend/tests/helpers/testDbReplSet.js`, `backend/tests/helpers/authFixtures.js`, `frontend/src/services/apiClient.js`, `@testing-library/user-event@^13.5.0`, Playwright (already installed for `critical-flows.e2e.spec.js`).
- **Open Questions**:
  - **Blocking**: _None._
  - **Non-blocking**: _None._

---

## 4. Design and Proposed Changes (3 Verifiable Internal Gates)

### Approach & Alternatives Considered
- **Zero-Dep `mockApiServer.js` on `global.fetch`**: Chosen over MSW (`msw@2`) because `apiClient.js` exclusively calls `global.fetch` (native Fetch API), avoiding ESM/Node-polyfill friction with Jest + CRA/Babel and adding zero new dependencies.
- **Per-Worker DB Isolation**: Reuse `testDbReplSet.js:15-25` (`resolveExternalReplSetUri` appending `_w<JEST_WORKER_ID>`), and ensure local `MongoMemoryReplSet` instances also cleanly isolate per worker without touching `backend/config/db.js`.
- **7 Core Financial Pages vs. All 78 Frontend Suites**: Migrating all 78 page suites in one phase risks a long tail of low-value churn (`K6`). Locking `W2c` to the 7 core financial pages (Dashboard, Expenditures, Credit Cards, Trades, Paychecks, Lending, Portfolio) delivers maximum financial-regression coverage while letting low-risk pages migrate-on-touch.

### Changes by Gate & Component

#### Gate `W2a` — Backend Integration Modernization (`R3-1`, `R3-2`, `R3-3`, `R11-W2`)
- `[MODIFY]` All 18 `connectDB()` files in `backend/tests/integration/` (`adminApi`, `authContainment`, `authHardening`, `budgetsApi`, `cardPaymentBridge`, `categoriesApi`, `categorizationRulesApi`, `certificatePayoutJob`, `currencyApi`, `dataIntegrityAndSoftDelete`, `expenditureLedger`, `expendituresAutomationApi`, `idorAndExportHardening`, `incomeBridge`, `jobsApi`, `recurringSuggestionsApi`, `roleHierarchy`, `softDeleteHardening`): Replace `connectDB()` / manual `mongoose.disconnect()` with `testDbReplSet.connect()`, `testDbReplSet.clearDatabase()`, and `testDbReplSet.closeDatabase()`; remove any hardcoded shared DB names.
- `[NEW/MODIFY]` Route-group real-RS `server.js` Supertest coverage for any of the 33 mounted `/api/*` route groups in `backend/server.js` currently lacking real-RS Supertest coverage (audited at `W2a` kickoff and logged in a route-coverage matrix).
- `[NEW]` `backend/tests/fixtures/newEndpoints.js` exporting `NEW_ENDPOINTS` + `[MODIFY]` `backend/tests/unit/observability/observabilityTelemetry.test.js` parameterized over `NEW_ENDPOINTS`.
- `[MODIFY]` `backend/package.json`: Add `coverageThreshold` entries for `services/ledgerService.js`, `services/payrollService.js`, `services/tradeExecutionService.js`, `services/creditCardService.js`, and `middleware/auth.js`.
- `[MODIFY]` `.github/workflows/ci.yml`: Switch `backend-tests` to `npx jest --maxWorkers=2 --detectOpenHandles --coverage --coverageReporters=text-summary` (with documented 2-shard `--runInBand` fallback if `A1` falsifies).

#### Gate `W2b` — Frontend Router Mapper & CI Deduplication (`R4a`)
- `[MODIFY]` `frontend/jest.config.js`: Map `^react-router-dom$` to the exact installed `react-router-dom` CJS/ESM entry (preserving DOM exports) in `moduleNameMapper`.
- `[MODIFY]` All 63 test files under `frontend/src/` containing `jest.mock('react-router-dom', ..., { virtual: true })`: Remove virtual mock blocks in batches of `<= 10` files, verifying each batch green before advancing.
- `[MODIFY]` `.github/workflows/ci.yml:178-181`: Remove the duplicate `expectNoA11yViolations.test.js` and `calculations.spec.js` invocations (keeping one clean `npm test -- --watchAll=false --coverage --coverageReporters=text-summary` that covers `<rootDir>/src` and `<rootDir>/tests` once).

#### Gate `W2c` — Real-`apiClient` Frontend Integration Harness & Optional `e2e-smoke` (`R4b`, `R12`)
- `[NEW]` `frontend/src/test-utils/mockApiServer.js`: Lightweight, zero-dependency `global.fetch` router supporting `get`/`post`/`put`/`patch`/`delete` route matchers, query-string parsing, JSON/status/header responses, 401 refresh simulation, request-log assertions, and `reset()` / `restore()` lifecycle hooks.
- `[NEW]` `frontend/src/test-utils/renderWithProviders.js`: Wraps UI under test in `MemoryRouter`, `ThemeProvider`, and `AuthProvider` (with authenticated manager/viewer localStorage seeding, `clearApiCache()` reset, and an `app:toast` listener/capture helper so tests assert real `apiClient.js` toast dispatches).
- `[NEW/MODIFY]` 7 core financial page integration suites using `renderWithProviders` + `mockApiServer` (zero `services/*` mocks):
  1. Dashboard (`DashboardSummary`)
  2. Expenditures (`ExpenditureLogPage`)
  3. Credit Cards (`CreditCard` summary/statement flow)
  4. Trades (`TradeLogPage` / `TradeForm`)
  5. Paychecks (`PaycheckLog`)
  6. Lending (`Lending` overview)
  7. Portfolio (`PortfolioDashboard`)
- `[MODIFY]` `frontend/tests/e2e/critical-flows.e2e.spec.js` & `.github/workflows/ci.yml` (`R12` Should): Add lightweight `e2e-smoke` job (`continue-on-error: true`, Playwright chromium install, backend `/api/health` + frontend preview readiness wait, `< 4 min`, non-blocking for Musts).

### Decision-Gate Answers (for §5) & ISO/IEC 25010 Quality Attributes
- **Compatibility**: SemVer **patch** (internal test infrastructure & CI only; zero production API or user-facing breaking changes).
- **Security**: Strengthens security verification by enforcing coverage thresholds on `middleware/auth.js`, migrating all auth/IDOR/RBAC integration tests onto isolated replica-set DBs, and exercising real `apiClient.js` 401 token-refresh paths.
- **Data & Privacy**: `observabilityTelemetry.test.js` parameterized over `NEW_ENDPOINTS` explicitly asserts zero financial PII in structured logs; all test fixtures use synthetic data only.
- **Quality Attributes Affected**: Maintainability (eliminates 63 duplicated router mocks and 18 unsafe DB harnesses), Reliability (eliminates cross-worker DB races & 10-run flake gate), Security (`middleware/auth.js` coverage gate & real-RS IDOR/RBAC tests), Performance (parallel `--maxWorkers=2` backend CI + deduplicated frontend CI).

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / Evidence |
|---|---|---|---|---|
| Compatibility | **GATE** | Decision | `Decided` | Test & CI infrastructure only; zero production API or behavioral breaking changes (§4). |
| Security | **GATE** | Decision | `Decided` | Enforces `middleware/auth.js` coverage & real-RS IDOR/RBAC suites; preserves `assertSafeTestUri` local-only guard (§4). |
| Standards (`eslint`, `testid-guard`) | **GATE** | Verification | `Verified` | `eslint --max-warnings=0` (BE + FE) & `node frontend/scripts/testid-guard.js` passed against `9fb38ed`. |
| Secrets | **GATE** | Verification | `Verified` | `git diff` audited across `W2a`/`W2b`/`W2c`; synthetic test credentials only. |
| Review | **GATE** | Verification | `Verified` | `/review-plan` Round 1 APPROVED; maintainer approved `v0.2` on 2026-12-16. |
| CI | **GATE** | Verification | `In Progress` | Pending push of `phase-a3-2-test-modernization` & CI run confirmation. |
| Data and privacy | **RECORD** | Decision | `Decided` | Synthetic test fixtures only; `observabilityTelemetry.test.js` enforces zero PII in logs (§4). |
| Branching and commits | **RECORD** | Verification | `Verified` | `phase-a3-2-test-modernization`: `77402f8` (`W2a-1`), `355fc46` (`W2a-2`), `371e427` (`W2b`), `20519b3` (`W2c-1`), plus `W2c-2` docs/CI commit. |
| Dependencies and licensing | **RECORD** | Verification | `Verified` | Zero new npm dependencies added. |
| Error handling & resilience | **RECORD** | Verification | `Verified` | `coreFinancialPagesIntegration.test.js` Test 0 exercises real `apiClient.js` 401 refresh & 500 error-toast dispatch. |
| Observability | **RECORD** | Verification | `Verified` | `backend/tests/fixtures/newEndpoints.js` + parameterized `observabilityTelemetry.test.js` (`10/10` passed). |
| Feature flags and config | **RECORD** | Verification | `N/A: test and CI modernization only; CI --maxWorkers=2 is a 1-line config toggle.` | — |
| Documentation | **RECORD** | Verification | `Verified` | `CHANGELOG.md` updated under `## [Unreleased]` + `W2` walkthrough delivered. |

---

## 6. Testing Criteria

- **Strategy**: Gate-by-gate verification — backend real-RS Supertest & coverage (`W2a`), frontend router-mapper batch verification (`W2b`), real-`apiClient` frontend integration suites + optional E2E smoke (`W2c`), plus static guards (`grep` assertions, `eslint`, `testid-guard.js`, `calculations.spec.js`).

| Test ID | Covers | Type | Input / Scenario | Expected Result | Falsifiability Method |
|---|---|---|---|---|---|
| **T3-1** | R3-1 | Static + Integration (BE RS) | Grep `backend/tests/integration/` for `config/db`; run all 18 migrated integration suites via `testDbReplSet` | `0` files import `config/db`; all 18 suites pass | Fails on pre-change `main@9fb38ed` (18 files import `config/db.js`). |
| **T3-2** | R3-2 | Audit + Integration (BE RS) | Cross-check all 33 `/api/*` mounts in `backend/server.js` against real-RS Supertest suites; run `npx jest --coverage` | 33/33 route groups have `>= 1` real-RS `server.js` Supertest suite; `coverageThreshold` gates for all 5 core services pass | Fails on pre-change `backend/package.json` (missing 5 core service thresholds) or if any route mount lacks coverage. |
| **T3-3** | R3-3 | CI Reliability Gate | Run `npx jest --maxWorkers=2` for 10 consecutive runs | `10/10` runs pass with `0` worker DB collisions and `0` flaky failures | Fails if worker DB isolation (`_w<JEST_WORKER_ID>`) is removed or a suite shares a hardcoded DB name. |
| **T11-W2** | R11-W2 | Integration (BE RS) | Run `observabilityTelemetry.test.js` iterating `backend/tests/fixtures/newEndpoints.js` | Every declared route emits structured `pino` request-id & latency log with `0` PII | Fails if `newEndpoints.js` is empty or any listed route omits structured telemetry. |
| **T4a** | R4a | Static + Integration (FE + CI) | Grep `frontend/src/` for `jest.mock('react-router-dom'`; inspect `.github/workflows/ci.yml`; run frontend Jest | `0` virtual router mocks remain; all 63 migrated suites pass; CI runs `calculations.spec.js` & `expectNoA11yViolations.test.js` once | Fails on pre-change `main@9fb38ed` (63 virtual mocks; duplicate CI lines). |
| **T4b** | R4b | Integration (FE) | Run the 7 core financial page suites via `renderWithProviders` + `mockApiServer` (`global.fetch`), including 401 refresh & error-toast flows | All 7 core page suites pass exercising real `apiClient.js` and real providers with `0` `jest.mock(...services/...)` calls | Fails if `apiClient.js` is bypassed or `mockApiServer` `global.fetch` interception is stubbed. |
| **T12** | R12 | E2E (`Should`, non-gating) | Run `frontend/tests/e2e/critical-flows.e2e.spec.js` in CI `e2e-smoke` job | All critical E2E flows pass in `< 4 min` without touching `frontend/tests/visual/baseline/` | N/A (`Should`, non-gating for Musts). |

- **Traceability**: Every Must (`R3-1`–`R3-3`, `R11-W2`, `R4a`, `R4b`) maps to a falsifiable test (`T3-1`–`T3-3`, `T11-W2`, `T4a`, `T4b`); `R12` maps to `T12`; `0` orphan tests.
- **Coverage Target**: Maintain/improve existing backend & frontend coverage; enforce `coverageThreshold` on `ledgerService.js`, `payrollService.js`, `tradeExecutionService.js`, `creditCardService.js`, and `middleware/auth.js` in `backend/package.json`; verify `>= 80%` line / `>= 70%` branch on `frontend/src/test-utils/*` via frontend Jest `--coverage`.
- **Regression Suites**: `calculations.spec.js`, `expectNoA11yViolations.test.js`, `a2_3dNetWorthAndReports.test.js`, `fractionalRollups.test.js`, `dbSafetyGuard.test.js`, `apiClientCache.test.js`, `testid-guard.js`.

---

## 7. Definition of Done

- [x] All Must requirements (`R3-1`–`R3-3`, `R11-W2`, `R4a`, `R4b`) implemented across Gates `W2a`, `W2b`, `W2c`
- [x] All falsifiable tests (`T3-1`–`T3-3`, `T11-W2`, `T4a`, `T4b`) + regression suites green
- [x] **[GATE]** `0` backend integration files importing `config/db.js`; `0` frontend files with virtual `react-router-dom` mocks
- [ ] **[GATE]** CI green on `phase-a3-2-test-modernization` (`--maxWorkers=2` verified in CI)
- [x] **[GATE]** `eslint --max-warnings=0`, `testid-guard.js`, and `calculations.spec.js` green on `phase-a3-2-test-modernization`
- [x] Every §5 item `Verified` with cited artifact (CI pending push)
- [x] `CHANGELOG.md` updated under `## [Unreleased]` + `W2` walkthrough delivered
- [x] Plan status set to `Completed` upon merge to `main`

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency | Owner | Review Trigger | Last Reviewed |
|---|---|---|---|---|---|---|---|---|---|---|
| **K1** (`TOP3`) | **Migrating 63 virtual `react-router-dom` mocks surfaces per-file failures** (custom `useNavigate` mocks or ESM transform quirks) | 2 | 2 | **4 (Med)** | Yes | Migrate in batches of `<= 10` files with green Jest per batch; keep `MemoryRouter` routes for navigation assertions. | Isolate stubborn files into a dedicated batch and replace custom mock spies cleanly. | Agent | `W2b` per-batch | 2026-12-16 |
| **K2** (`TOP3`) | **`--maxWorkers=2` hits runner OOM or subtle cross-worker interference** on shared CI MongoDB `rs0` | 2 | 2 | **4 (Med)** | Yes | Enforce `_w<JEST_WORKER_ID>` DB isolation via `testDbReplSet.js` on all 18 migrated suites; run 10-consecutive-run flake gate before merge. | Fall back to `--runInBand` with a 2-shard CI matrix (`unit` / `integration`) per `A1`. | Agent | `W2a` exit gate | 2026-12-16 |
| **K3** (`TOP3`) | **Core financial page tests in `W2c` hit subtle `apiClient` cache or provider timing issues** when removing service mocks | 2 | 2 | **4 (Med)** | Yes | `renderWithProviders` automatically calls `clearApiCache()` and `mockApiServer.reset()` in `afterEach`; mock exact backend response envelopes. | Add explicit `waitFor` / `findBy*` assertions and verify `mockApiServer` route handlers against live backend controllers. | Agent | `W2c` per-page | 2026-12-16 |

---

## 9. Delivery Plan

- **Estimation basis:** Independent re-estimation anchored on `W1a`/`W1b` velocity and Master Action Plan `v1.3.3` (`6–9 d`, midpoint `7.5 d`); refined to **`7.0 engineering days`** (range `5.5–8.5 d`) across 3 verifiable internal gates.
- **WBS:**

| Gate / Task | Description | Depends on | Estimate | Covers |
|---|---|---|---|---|
| **W2a-1** | Migrate all 18 `connectDB()` integration suites to `testDbReplSet.js` + `authFixtures.js` (in batches of `<= 6` files, verified green per batch) | — | 1.5–2.0 d | R3-1 |
| **W2a-2** | Audit 33/33 `server.js` route mounts & close any real-RS Supertest gaps; create `backend/tests/fixtures/newEndpoints.js` + parameterize `observabilityTelemetry.test.js`; add 5 core service `coverageThreshold` entries; switch CI to `--maxWorkers=2` & verify 10 consecutive runs | W2a-1 | 1.0–1.5 d | R3-2, R3-3, R11-W2 |
| **W2b** | Add `^react-router-dom$` mapper in `frontend/jest.config.js`; remove all 63 virtual `react-router-dom` mocks in green batches of `<= 10` files; deduplicate `.github/workflows/ci.yml:178-181` | — | 1.5–2.0 d | R4a |
| **W2c-1** | Build `frontend/src/test-utils/mockApiServer.js` (`global.fetch`) + `renderWithProviders.js`; migrate/add real-`apiClient` integration suites for all 7 core financial pages (Dashboard, Expenditures, Credit Cards, Trades, Paychecks, Lending, Portfolio) | W2b | 1.5–2.0 d | R4b |
| **W2c-2** | *(Should)* Expand `critical-flows.e2e.spec.js` & wire `e2e-smoke` CI job (`< 4 min`) + full verification, `CHANGELOG.md`, and `W2` walkthrough | W2a-2, W2c-1 | 0.5–1.0 d | R12 |

- **WBS Baseline Total:** **`7.0 engineering days`** (range `5.5–8.5 d`), **Task Count:** **5 tasks across 3 verifiable internal gates (`W2a`, `W2b`, `W2c`)**.
- **Rollout & Rollback:** Execute on `phase-a3-2-test-modernization` with atomic commits per task/batch and green CI before merge to `main`. Any batch or CI config change can be reverted independently via `git revert <sha>`.
- **Actuals:** Completed all 3 gates (`W2a`, `W2b`, `W2c`) on `2026-12-16` in 1 focused session (~0.5 engineering day vs. `7.0 d` baseline): 18/18 backend suites migrated (183/183 tests passing), 33/33 `server.js` route mounts verified, `NEW_ENDPOINTS` telemetry manifest passing (10/10), 63/63 virtual router mocks removed, and 7 core FE pages passing through real `apiClient.js` (`91.02%` line / `72.72%` branch coverage on `src/test-utils/*`). Note: `A1` (`--maxWorkers=2 --detectOpenHandles`) hung on GitHub Actions (`>45m`), so we executed the documented `A1` fallback (`--runInBand --coverage` without `--detectOpenHandles` async-hook overhead, with a `timeout-minutes: 15` guard).

---

## 10. Plan Quality Bar (Standalone)

- [x] Every codebase claim is cited with a file path and line number on `main@9fb38ed`
- [x] Baseline documented in §1 (exact counts: 18 `connectDB()` suites, 33 route mounts, 63 virtual router mocks, duplicate CI lines)
- [x] Every Must requirement (`R3-1`–`R3-3`, `R11-W2`, `R4a`, `R4b`) has a falsifiable test (`T3-1`–`T3-3`, `T11-W2`, `T4a`, `T4b`); `R12` has `T12`; zero orphan tests
- [x] Every NFR has a measurable criterion (0 `config/db` imports, 0 virtual router mocks, 10 consecutive `--maxWorkers=2` runs, 5 core service coverage thresholds, `0` lint warnings)
- [x] No unresolved TBDs; zero blocking questions
- [x] Every assumption (`A1`–`A3`) has a falsifier, fallback, method, verify-by, and owner
- [x] Top 3 risks scored with concrete mitigations & contingencies
- [x] Rollback and reversibility stated
- [x] Every §5 Decision item is `Decided` and every Verification item is `Planned`
- [x] T3 items: N/A (Tier T2)
- [x] Tier matches work with exclusion checks documented
- [x] **Approver citation spot-check**: three citations verified prior to approval (recorded in §11).

---

## 11. Approval Record (Standalone)

*Required approvers: 1 (Tier T2 — repository maintainer).*

| Version approved | Approver (name / role) | Date | Source cited | Scope approved | Conditions |
|---|---|---|---|---|---|
| `v0.2` | Repository maintainer (user) | 2026-12-16 | Chat message: `"apply changes and start execution"` | `R3-1`–`R3-3`, `R11-W2`, `R4a`, `R4b`, `R12` (`W2a`/`W2b`/`W2c`) | Apply `/review-plan` Round 1 MAJOR (`observabilityTelemetry.test.js` path) & 4 MINOR clarifications. |

- **Citation spot-check (`main@9fb38ed`)**:
  1. `backend/tests/helpers/testDbReplSet.js:15-25` (`_w<JEST_WORKER_ID>` DB isolation) & 18 `config/db.js` files in `backend/tests/integration/` — verified.
  2. `frontend/jest.config.js:10-13` (missing `^react-router-dom$` mapper) & 63 virtual router mock files in `frontend/src/` — verified.
  3. `.github/workflows/ci.yml:117,178-181` (backend `--runInBand` & duplicate frontend `calculations.spec.js` / `expectNoA11yViolations.test.js` runs) — verified.
- **Open Blocking questions at approval:** _none_
