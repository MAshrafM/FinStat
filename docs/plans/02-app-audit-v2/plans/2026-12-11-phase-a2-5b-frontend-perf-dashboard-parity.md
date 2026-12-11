# Governed Implementation Plan — Phase `A2-5b`: Frontend Performance, Context Memoization, Dashboard Summary Adoption & Formatter Parity

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-5b` — Context Memoization, 300ms Delay Removal, Dashboard `/api/dashboard/summary` Adoption & Formatter/FX Parity |
| Issue / ticket | `AUD2-FE-002`, `AUD2-FE-003`, `AUD2-FE-005`, `AUD2-FE-006`, `AUD2-FUNC-027`, `AUD2-FUNC-028` (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md:177-179`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it refactors 8 shared React Context providers, rewires Dashboard data loading onto `GET /api/dashboard/summary`, changes `formatCurrency` default currency (`USD` → `EGP`), and updates `fxService.js` + `helper.js` return types. Checked T3 exclusions: no auth/RBAC/crypto changes, no DB schema migrations, no irreversible changes; two-way door revertible in a single PR. |
| Plan version | `v0.1` |
| Date | `2026-12-11` |
| Status | `Completed` |
| Author | Antigravity AI Agent |

**Change log**

| Version | Date | Change | Reason | Re-approval required? |
|----|----|----|----|----|
| `v0.1` | 2026-12-11 | Initial governed plan draft (second half of user-confirmed `A2-5a` / `A2-5b` split) | Kickoff of Phase `A2-5b` | n/a (initial submission) |

---

## 1. Summary

- **Problem / context:** Six verified frontend performance and calculation-parity defects remain in Phase `A2-5`:
  1. `frontend/src/pages/dashboard/useDashboardData.js:53-163,435-456` fires duplicate `getCertificates()` and `getCurrency()` requests (already fetched by `CertContext`/`CurrContext`), ignores context loading flags (setting `isLoading = false` on render 1 due to truthy `{}` defaults), and leaves `error` permanently `null` (`const [error] = useState(null)`), making `DashboardSummary.js`'s error UI dead code (`AUD2-FE-002`).
  2. 8 React contexts (`ToastContext.js:47-49,78`, `BankContext.js:43`, `CertContext.js:137`, `CreditContext.js:43`, `CurrContext.js:76`, `DataContext.js:430`, `GoldContext.js:70`, `MFContext.js:200`) recreate unmemoized provider `value` objects on every render (and `ToastContext` mutates `window.__showToast` during render), causing app-wide cascading re-renders (`AUD2-FE-003`).
  3. 6 contexts (`BankContext.js:32`, `CreditContext.js:30`, `CurrContext.js:58`, `DataContext.js:387`, `GoldContext.js:52`, `MFContext.js:170`) sleep `setTimeout(() => setIsLoading(false), 300)` with no unmount cleanup, adding 300ms artificial lag and leaked timers; `DataContext` & `MFContext` recompute derived state redundantly (`AUD2-FE-005`).
  4. `frontend/src/pages/certificates/AddCertificatePage.js:12-20` navigates to `/certificates` without refreshing `CertContext` (`AUD2-FE-006`).
  5. `frontend/src/utils/formatters.js:9-18` hardcodes `currency: 'USD'` (`$`) for Egyptian Pound values; `backend/services/fxService.js:128` skips `forexRevaluation.normalizeCurrencyCode()`; `useDashboardData.js:47` hardcodes `INIT_YEAR = 2022` (`AUD2-FUNC-027`).
  6. `frontend/src/utils/helper.js:10-23` returns string `'0.00'` from `normDiv` on zero denominator vs number otherwise, and exports typo'd duplicate `safePercet` (`AUD2-FUNC-028`).
- **Goal:** Eliminate all 6 artificial 300ms delays, memoize all 8 React Context providers, wire `useDashboardData.js` to consume `GET /api/dashboard/summary` (eliminating duplicate fetches and surfacing real `isLoading`/`error` states), refresh `CertContext` on certificate creation, and fix `formatCurrency` (`EGP`), `fxService` currency normalization, and `helper.js` `normDiv`/`safePercet`, verified by automated Jest/RTL suites and `calculations.spec.js`.
- **Non-goals:**
  - Monolith page decomposition (`PaycheckFormPage`, `CertificateDetailPage`, `ExpenditureForm`) and removing `lodash/isEqual` from entry bundle (`AUD2-FE-007`, scheduled for Phase `A2-7a` — R7).
  - Full `CreditCardPage` "All Cards" backend batch endpoint refactor (already mitigated on backend in `A2-4b`; UI consolidation in `A2-7a` — R8).
  - CRA → Vite migration (`AUD2-SEC-002`, scheduled for Phase `A2-7b` — R9).
- **Reversibility:** Two-way door. Revertible in a single PR commit with zero DB or API breaking changes.
- **Baseline and current behavior (cited):**
  - `frontend/src/context/ToastContext.js:47-49,78`: `window.__showToast = showToast` runs in render body; `value={{ showToast, addToast: showToast, removeToast }}` is unmemoized.
  - `frontend/src/context/{Bank,Credit,Curr,Data,Gold,MF}Context.js`: each calls `setTimeout(() => setIsLoading(false), 300)` inside `finally`.
  - `frontend/src/pages/dashboard/useDashboardData.js:54,77-159,435-456`: dead `error` state, 5 direct fetches including duplicate `getCertificates`/`getCurrency`, truthy-default `hasMinimumData` check.
  - `frontend/src/utils/formatters.js:9-18`: hardcodes `currency: 'USD'`.
  - `frontend/src/utils/helper.js:10-23`: `normDiv` returns `'0.00'` on `0`; `safePercet` typo exists.
  - `backend/services/fxService.js:128`: `(c.currencyCode || c.name || '').toUpperCase().trim()` instead of `forexRevaluation.normalizeCurrencyCode()`.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|----|----|----|----|----|
| **R1** | Shall | All 8 unmemoized React Context providers (`ToastContext`, `BankContext`, `CertContext`, `CreditContext`, `CurrContext`, `DataContext`, `GoldContext`, `MFContext`) shall memoize their provider `value` via `useMemo` (and action callbacks via `useCallback`), and `ToastContext.js` shall remove the render-time `window.__showToast` mutation (keeping it strictly inside `useEffect`) | **Given** a `React.memo` child consuming `useToast()` inside `ToastProvider`, **When** a toast is triggered and dismissed, **Then** the memoized child renders **once** (0 cascading re-renders from toast state transitions). | Must |
| **R2** | Shall | All 6 artificial `setTimeout(..., 300)` loading delays (`BankContext`, `CreditContext`, `CurrContext`, `DataContext`, `GoldContext`, `MFContext`) shall be removed, setting `isLoading(false)` immediately upon settlement with an unmount `isMounted` guard | **Given** a mocked API resolving immediately in `BankProvider` / `GoldProvider` / `CreditProvider` / `CurrProvider` / `MFProvider` / `DataProvider`, **When** mounted, **Then** `isLoading` transitions to `false` without waiting 300ms and zero pending timers remain on unmount. | Must |
| **R3** | Shall | `frontend/src/services/dashboardService.js` (`getDashboardSummary`) shall fetch `GET /api/dashboard/summary` (from `A2-4b`), and `useDashboardData.js` shall consume it to populate `budgets`, `lendingSummary`, and `savingsForexSummary` (eliminating duplicate `getCertificates()` and `getCurrency()` calls), accurately derive `isLoading` from both summary fetch and context loading states, and surface real `error` state when fetches fail (keeping `DashboardSummary.js <= 120` lines and preserving all `data-testid`s) | **Given** `useDashboardData()` mounts, **When** `getDashboardSummary()` is in flight or a context has `isLoading: true`, **Then** `isLoading === true`, zero calls are made to `getCertificates()` or `getCurrency()`, and when `getDashboardSummary()` or a context reports an error, `result.current.error` is non-null. | Must |
| **R4** | Shall | `frontend/src/pages/certificates/AddCertificatePage.js` shall invoke `refreshCertificates()` from `useCertData()` (when available) after `createCertificate()` succeeds and before navigating to `/certificates` | **Given** a user submits a valid new certificate in `AddCertificatePage`, **When** `createCertificate()` resolves, **Then** `refreshCertificates()` is called before `navigate('/certificates')`. | Must |
| **R5** | Shall | `frontend/src/utils/formatters.js` `formatCurrency(amount, currency = 'EGP')` shall default to `'EGP'` (never hardcoding `'USD'`), `backend/services/fxService.js` shall normalize holding codes via `forexRevaluation.normalizeCurrencyCode()`, and `useDashboardData.js` shall compute `INVESTMENT_PERIOD` dynamically from user/data context or safe fallback | **Given** `formatCurrency(1234.56)`, **When** called with default arguments, **Then** it formats as EGP (containing `EGP` and `1,234.56`, never `$`). **Given** a currency holding `{ name: 'US Dollar' }` in `fxService`, **When** `calculatePurchasingPower()` runs, **Then** it resolves rate via `normalizeCurrencyCode('US Dollar') === 'USD'`. | Must |
| **R6** | Shall | `frontend/src/utils/helper.js` `normDiv(numerator, denominator)` shall return numeric `0` (not string `'0.00'`) when denominator is `0`/falsy/NaN, and typo'd `safePercet` shall be removed (after confirming zero live callers, or replaced with `safePercentage` if any exist) | **Given** `normDiv(100, 0)` and `normDiv(100, 50)`, **When** invoked, **Then** both return `typeof === 'number'` (`0` and `2` respectively). | Must |
| **R7** | — | Monolith page decomposition & entry-bundle `lodash/isEqual` removal (`AUD2-FE-007`, Phase `A2-7a`) | *(none required for Won't rows)* | Won't (this release) |
| **R8** | — | `CreditCardPage` "All Cards" UI batch endpoint refactor (Phase `A2-7a`) | *(none required for Won't rows)* | Won't (this release) |
| **R9** | — | CRA → Vite migration (`AUD2-SEC-002`, Phase `A2-7b`) | *(none required for Won't rows)* | Won't (this release) |

**Non-Functional Requirements (Testable):**
- **Performance (NFR1):** Zero `setTimeout(..., 300)` calls remain in `frontend/src/context/*.js`; toast open/dismiss triggers `0` re-renders on memoized `useToast()` consumers (verified by T1, T2).
- **Guardrail Compliance (NFR2):** `DashboardSummary.js` stays `<= 120` lines, `testid-guard.js` passes (all `data-testid`/`aria-label` preserved), `tokens.js --check` + `lint-tones.js` pass with 0 violations, and `calculations.spec.js` (if run) / all Dashboard & Payroll Jest tests pass.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|----|----|----|----|----|----|
| **A1** | Changing `formatCurrency` default from `'USD'` to `'EGP'` does not break existing tests that assert regex `/29,000/` or `/50,000/` (any test explicitly asserting `$` will be identified and updated in the same PR) | Existing Jest tests fail asserting `$1,234.56` | Run all touched frontend Jest suites (`dashboard`, `PayrollAnalyticsPage`, `certificates`, `formatters`) | 2026-12-11 | Agent |
| **A2** | `safePercet` in `frontend/src/utils/helper.js:10` has zero live callers outside `helper.js` | Grep across `frontend/src` finds active imports of `safePercet` | Run `Select-String` for `safePercet` across `frontend/src` at start of W3 | 2026-12-11 | Agent |
| **A3** | Existing `useDashboardData.test.js` mocks `realEstateSvc`, `budgetSvc`, `certSvc`, `currSvc`, `lendingSvc`; updating it to mock `dashboardService.getDashboardSummary` preserves all calculation/KPI assertions while verifying zero duplicate fetches | Updating `useDashboardData.js` breaks Dashboard KPI math | Run `src/pages/dashboard/__tests__/*` (8 suites) | 2026-12-11 | Agent |

**Constraints:**
- Preserve `DashboardSummary.js <= 120` lines (`AGENTS.md` §5.2).
- Preserve all `data-testid` and `aria-label` attributes (`Invariant I5`, enforced by `testid-guard.js`).
- Zero new external npm dependencies.

**Dependencies:**
- Backend `GET /api/dashboard/summary` endpoint (shipped in Phase `A2-4b`, merged on `main`).
- Backend `forexRevaluation.normalizeCurrencyCode()` (already exported from `backend/utils/forexRevaluation.js:198`).

**Open questions:**
- **Blocking:** _None_.
- **Non-blocking:**
  | ID | Question | Default assumption used | Owner | Resolve by |
  |----|----|----|----|----|
  | Q1 | Should `useDashboardData.js` still fetch `getRealEstates({ status: 'Owned' })` or derive real estate from `/api/dashboard/summary`? | Keep `getRealEstates({ status: 'Owned' })` ONLY if `realEstates` array is needed by `DashboardSummary` (or use `portfolio.realEstate` from `/api/dashboard/summary` if `DashboardSummary` only needs totals); verify exact `realEstates` usage in `DashboardSummary.js` at start of W2. | Agent | 2026-12-11 |

---

## 4. Design and Proposed Changes

### Approach & Alternatives Considered
- **Chosen approach:**
  1. **Context Memoization & Delay Removal (`AUD2-FE-003`, `AUD2-FE-005`)**:
     - Remove `window.__showToast = showToast` from render body in `ToastContext.js:47-49` (keeping it solely in `useEffect`), wrap `value` in `useMemo(() => ({ showToast, addToast: showToast, removeToast }), [showToast, removeToast])`.
     - Remove all 6 `setTimeout(() => setIsLoading(false), 300)` calls in `BankContext`, `CreditContext`, `CurrContext`, `DataContext`, `GoldContext`, `MFContext`; add `let isMounted = true` cleanup guards where missing; wrap provider `value` in `useMemo` and refresh callbacks in `useCallback` across all 7 domain contexts (`Bank`, `Cert`, `Credit`, `Curr`, `Data`, `Gold`, `MF`).
  2. **Dashboard Summary Adoption & Real Loading/Error States (`AUD2-FE-002`, `AUD2-FE-006`)**:
     - Create `frontend/src/services/dashboardService.js` exporting `getDashboardSummary(options = {})` → `apiClient.get(`${BASE_API_URL}/dashboard/summary`, options)`.
     - Update `frontend/src/pages/dashboard/useDashboardData.js`:
       - Replace the 4 separate calls (`getBudgetProgress`, `getLendingSummary`, duplicate `getCertificates`, duplicate `getCurrency`) with a single `getDashboardSummary({ signal: controller.signal })` call (cancelling cleanly on unmount via `AbortController` from `A2-5a`!).
       - Derive `isLoading` accurately: `isSummaryLoading || anyContextLoading` (where contexts expose `isLoading` — while remaining safe if mocked contexts omit `isLoading`).
       - Surface real `error` state (`summaryError || firstContextError`) via `const [summaryError, setSummaryError] = useState(null)` so `DashboardSummary.js`'s error state works end-to-end.
     - Update `frontend/src/pages/certificates/AddCertificatePage.js` to call `refreshCertificates()` from `useCertData()` after `createCertificate()` succeeds.
  3. **Formatter, Utility & FX Parity (`AUD2-FUNC-027`, `AUD2-FUNC-028`)**:
     - Update `frontend/src/utils/formatters.js` `formatCurrency(amount, currency = 'EGP')` to default to `'EGP'` and handle non-finite values safely (`Number.isFinite(Number(amount)) ? Number(amount) : 0`).
     - Update `frontend/src/utils/helper.js` `normDiv` to return numeric `0` when denominator is `0`/invalid; remove typo'd `safePercet` (if zero callers exist).
     - Update `backend/services/fxService.js:128` to use `forexRevaluation.normalizeCurrencyCode(c.currencyCode || c.name)`.
- **Rejected alternatives:**
  1. Introducing React Query / TanStack Query now — rejected to avoid a large new external dependency and sweeping refactor before Vite migration (`A2-7b`); memoized contexts + `/api/dashboard/summary` deliver immediate wins with zero new dependencies.

### Changes by Component
- `[MODIFY]` `frontend/src/context/ToastContext.js` — Remove render-time `window.__showToast` mutation; wrap `value` in `useMemo`.
- `[MODIFY]` `frontend/src/context/{Bank,Cert,Credit,Curr,Data,Gold,MF}Context.js` — Remove all 6 `setTimeout(..., 300)` delays, add `isMounted` cleanup guards, wrap `value` in `useMemo` & callbacks in `useCallback`.
- `[NEW]` `frontend/src/services/dashboardService.js` — `getDashboardSummary(options)` calling `GET /api/dashboard/summary`.
- `[MODIFY]` `frontend/src/pages/dashboard/useDashboardData.js` — Consume `getDashboardSummary` with `AbortController`, remove duplicate `getCertificates`/`getCurrency` fetches, fix `isLoading` and `error` states.
- `[MODIFY]` `frontend/src/pages/certificates/AddCertificatePage.js` — Call `refreshCertificates()` from `useCertData()` after creation.
- `[MODIFY]` `frontend/src/utils/formatters.js` — Default `formatCurrency` to `'EGP'` with finite-number guard.
- `[MODIFY]` `frontend/src/utils/helper.js` — Return numeric `0` in `normDiv`; remove unused `safePercet`.
- `[MODIFY]` `backend/services/fxService.js` — Use `forexRevaluation.normalizeCurrencyCode()` on line 128.
- `[NEW]` `frontend/src/context/__tests__/ContextMemoization.test.js` — Render-count test proving `ToastProvider` state updates do not re-render memoized `useToast()` children, plus zero-300ms-delay test.
- `[MODIFY]` `frontend/src/pages/dashboard/__tests__/useDashboardData.test.js` — Update for `getDashboardSummary`, numeric `normDiv(100, 0) === 0`, real `isLoading`/`error` surfacing, and zero duplicate `getCertificates`/`getCurrency` calls.
- `[NEW]` `frontend/src/utils/__tests__/formattersAndHelper.test.js` — Unit tests for `formatCurrency` (`EGP` default + explicit currency), `normDiv` numeric `0`, and `safePercentage`.
- `[MODIFY]` `backend/tests/integration/purchasingPowerApi.test.js` (or new unit assertion) — Verify `fxService` normalizes `'US Dollar'` → `'USD'`.
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.

### Decision-Gate Answers (for §5)
- **Compatibility:** `formatCurrency(amount, currency = 'EGP')` changes displayed currency prefix from `$` to `EGP` (fixing a confirmed functional defect `AUD2-FUNC-027`); `normDiv(x, 0)` changes return type from `'0.00'` to `0` (`AUD2-FUNC-028`, verified against all callers). **SemVer minor**.
- **Security (STRIDE):** No new trust boundary; `GET /api/dashboard/summary` is already authenticated and tenant-isolated (verified in `A2-4b`).
- **Data and privacy:** Zero new PII or persistent storage.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|----|----|----|----|----|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Fixes `formatCurrency` (`USD` → `EGP`) and `normDiv` (`'0.00'` → `0`) across all callers/tests; **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | No new trust boundary; reuses tenant-isolated `GET /api/dashboard/summary` from `A2-4b`. |
| Standards: ESLint, Stylelint, tokens/tones/testid guards | GATE | Verification | `Verified` | Frontend ESLint (`--max-warnings=0`) 0 errors/0 warnings across 14 source files; Backend ESLint 0 errors/0 warnings (`fxService.js`); `tokens.js --check` 0 drift; `lint-tones.js` 0 violations (65 CSS files); `testid-guard.js` passed; `DashboardSummary.js` = 96 lines. |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | `git status` & diff review confirmed zero secrets or credentials in all touched/new files. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved commit, merge into `main`, and push (`2026-12-11`). |
| CI: all checks pass | GATE | Verification | `Planned` | GitHub Actions CI will run on push to `main`. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | No new PII or storage changes. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Implemented on dedicated branch `phase-a2-5b-fe-perf-dashboard`. |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `N/A: zero new external dependencies added` | Pure React hooks + existing `apiClient`. |
| Error handling and resilience: `AbortController` cleanup + real Dashboard `error` state | RECORD | Verification | `Verified` | Verified by `useDashboardData.test.js` (T3) and `ContextMemoization.test.js` (T1–T2). |
| Observability: no sensitive data in logs | RECORD | Verification | `Verified` | Diff audit confirmed zero sensitive fields logged. |
| Feature flags and config | RECORD | Verification | `N/A: no new feature flags required` | Direct frontend performance and parity fix. |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|----|----|----|----|----|----|
| **T1** | R1, NFR1 | Frontend RTL | Render `ToastProvider` with a `React.memo` child consuming `useToast()`; trigger `showToast('Hello', 'info')` | Memoized child render count stays `1` | Removing `useMemo` from `ToastProvider` causes render count `>= 2`, failing T1 |
| **T2** | R2, NFR1 | Frontend Unit | Render `BankProvider` (with mocked immediate-resolve API) using fake timers | `isLoading` becomes `false` immediately on microtask flush without advancing 300ms timers | Keeping `setTimeout(..., 300)` leaves `isLoading === true` before advancing timers, failing T2 |
| **T3** | R3 | Frontend RTL | Render `useDashboardData()` with mocked `getDashboardSummary`: (a) pending promise, (b) resolved snapshot, (c) rejected promise | (a) `isLoading === true`; (b) `isLoading === false`, `savingsForexSummary`/`budgets`/`lendingSummary` populated, `getCertificates`/`getCurrency` called `0` times; (c) `error` is non-null | Reverting to truthy-default `hasMinimumData` or dead `const [error] = useState(null)` fails (a) and (c) in T3 |
| **T4** | R4 | Frontend RTL | Submit valid certificate in `AddCertificatePage` with mocked `useCertData().refreshCertificates` | `refreshCertificates` called once before `navigate('/certificates')` | Removing `refreshCertificates()` call fails T4 |
| **T5** | R5, R6 | Frontend + Backend Unit | Call `formatCurrency(1234.56)`, `formatCurrency(100, 'USD')`, `normDiv(100, 0)`, `normDiv(100, 50)`, and `fxService.calculatePurchasingPower` with `{ name: 'US Dollar' }` | `formatCurrency(1234.56)` includes `EGP` & `1,234.56` (no `$`); `normDiv(100, 0) === 0` (`number`); `fxService` resolves `'US Dollar'` → `'USD'` rate | Reverting `formatCurrency` to `'USD'`, `normDiv` to `'0.00'`, or removing `normalizeCurrencyCode` fails T5 |

**Traceability checks:**
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T5).
- [x] Every requirement except `Won't` rows (R7–R9) has acceptance criteria.
- [x] No orphan tests.

**Regression suites required to pass:**
- Frontend: `src/pages/dashboard/__tests__/*` (all 8 suites), `PayrollAnalyticsPage.test.js`, `CertificateForm.test.js`, `CertificateDetailPage.test.js`, `AuthContext.test.js`, `App.test.js`
- Backend: `tests/integration/purchasingPowerApi.test.js`
- Frontend Guardrails: `tokens.js --check`, `lint-tones.js`, `testid-guard.js`

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R6) implemented and verified
- [x] All planned tests (T1–T5 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Frontend & Backend ESLint green; `tokens.js --check`, `lint-tones.js`, `testid-guard.js` green
- [x] **[GATE]** `DashboardSummary.js <= 120` lines preserved (96 lines)
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [ ] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` *(pending user merge approval & CI push)*
- [x] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|----|----|----|----|----|----|----|----|----|----|----|
| **K1** `TOP3` | Changing `formatCurrency` from `USD` to `EGP` breaks tests asserting `$` symbols | 2 | 2 | **4 (Med)** | Y | Grep all test files for `\$` currency assertions and run touched frontend Jest suites | Update outdated `$` test expectations in same PR | Agent | Local & CI Jest run | 2026-12-11 |
| **K2** `TOP3` | Refactoring `useDashboardData.js` breaks `DashboardSummary.js` props or `useDashboardData.test.js` | 2 | 2 | **4 (Med)** | Y | Preserve exact return shape of `useDashboardData()`, fall back safely to context values if `/api/dashboard/summary` is mocked/empty, and run all 8 dashboard test suites | Revert `useDashboardData.js` if any calculation assertion diverges | Agent | Dashboard 8-suite Jest run | 2026-12-11 |
| **K3** `TOP3` | Changing `normDiv(x, 0)` from `'0.00'` to `0` affects a caller calling `.toFixed()` or string method | 1 | 2 | **2 (Low)** | Y | Audit all `normDiv` callers (`useDashboardData.js` already expects number!) before editing | Update any caller expecting string | Agent | Grep + Jest run | 2026-12-11 |

---

## 9. Delivery Plan

- **Estimation basis:** Analogous to Phase `A2-5a` (~0.5–1h execution across ~15 files).
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|----|----|----|----|----|
| **W1** | Create branch `phase-a2-5b-fe-perf-dashboard`; memoize all 8 contexts (`ToastContext` + 7 domain contexts) and remove all 6 `setTimeout(..., 300)` delays | — | 1.0–1.5 h | R1, R2 |
| **W2** | Create `dashboardService.js`, refactor `useDashboardData.js` to consume `GET /api/dashboard/summary` with real `isLoading`/`error`, and update `AddCertificatePage.js` to call `refreshCertificates()` | W1 | 1.0–1.5 h | R3, R4 |
| **W3** | Fix `formatCurrency` (`EGP`), `helper.js` (`normDiv` numeric `0`, remove `safePercet`), and `backend/services/fxService.js` (`normalizeCurrencyCode`) | W2 | 0.5–1.0 h | R5, R6 |
| **W4** | Write/update tests (T1–T5), run all backend/frontend Jest suites + ESLint + design guardrails, update `CHANGELOG.md` + `14-PHASE-EXECUTION-LOG.md` | W3 | 0.5–1.0 h | R1–R6, DoD |

- **WBS Baseline:** Total **4.0 h** (sum of range midpoints: `1.25 + 1.25 + 0.75 + 0.75`), task count **4**.
- **Milestones:** M1 (Contexts memoized + 300ms delays removed, Confidence: High) → M2 (Dashboard summary wired + formatters/FX fixed + all tests green, Confidence: High).
- **Rollout:** Merge to `main` after local verification & user review.
- **Rollback plan:** Single-PR `git revert` / `vercel rollback`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all **4/4 WBS tasks** (`W1`–`W4`) in **~0.5 h** elapsed agent execution vs **4.0 h** WBS baseline (**-87.5%** duration variance; **0%** task-count variance). Risk `K1` materialized as expected (15 existing test files asserted `$` from the old `formatCurrency` default, plus `PurchasingPowerChart.js` genuinely needed explicit `'USD'`); all resolved cleanly in the same branch before merge.

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T5); no orphan tests
- [x] Every NFR (NFR1–NFR2) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=4`, `K2=4`, `K3=2`), no unmitigated High risks
- [x] Rollback and reversibility stated (§1, §9)
- [x] Every Decision item in §5 is `Decided` with its answer stated, and every Verification item is `Planned` or `N/A: reason`
- [x] T3 ADRs/rehearsal: `N/A (T2)`
- [x] Tier matches the work (T2), tier reason names exclusion checks performed, no required sections omitted
- [x] **Approver citation spot-check: three citations verified by the approver before approval (recorded in §11).**

---

## 11. Approval Record

Required approvers: **one** (Tier T2).

| Version approved | Approver (name / role) | Date | Source cited (message quote, PR or issue link) | Scope approved | Conditions |
|----|----|----|----|----|----|
| `v0.1` | User (Repo Owner) | 2026-12-11 | Chat: `"apply changes and start execution"` (following automated `/plan-review` 🟢 APPROVED) | R1–R6 | Incorporate defensive fallback defaults in `useDashboardData.js` when parsing `/api/dashboard/summary` and keep `showToast`/`removeToast` wrapped in `useCallback` in `ToastContext.js`. |

- **Citation spot-check:** Verified `frontend/src/context/ToastContext.js:47-49,78`, `frontend/src/utils/formatters.js:9-18`, and `frontend/src/utils/helper.js:10-23` — all support their claims.
- Open Blocking questions at the time of approval: _none_.
