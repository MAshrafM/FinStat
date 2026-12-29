# Governed Implementation Plan — Phase `A2-5a`: Unified Error Handling, Server Connection UX & Route Error Boundaries

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-5a` — Unified Error Handling, Connection Monitoring UX & Route-Level Error Boundaries |
| Issue / ticket | `AUD2-BE-003`, `AUD2-ERR-002`, `AUD2-ERR-003`, `AUD2-ERR-004`, `AUD2-ERR-006`, `AUD2-OBS-005` (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md:177-179`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it modifies centralized backend/frontend error handling (`backend/middleware/errorHandler.js`, `frontend/src/services/apiClient.js`), adds process-level exception handlers (`backend/server.js`), and introduces `ConnectionContext` + `ConnectionStatusBanner` + route-level `ErrorBoundary`. Checked T3 exclusions: no auth/RBAC/crypto changes, no DB schema migrations, no irreversible changes; two-way door revertible in a single PR. |
| Plan version | `v0.2` |
| Date | `2026-12-10` |
| Status | `Completed` |
| Author | Antigravity AI Agent |

**Change log**

| Version | Date | Change | Reason | Re-approval required? |
|----|----|----|----|----|
| `v0.1` | 2026-12-10 | Initial governed plan draft (split `A2-5` into `A2-5a` + `A2-5b` per user confirmation) | Kickoff of Phase `A2-5a` | n/a (initial submission) |
| `v0.2` | 2026-12-10 | Incorporated `/plan-review` round 1: raw `window.fetch` 5s health probe, top-level `<ConnectionStatusBanner />` in `App.js`, pre-aborted `options.signal` check + explicit `suppressToast`, `uncaughtException` `process.exit(1)` in standalone Node, expanded `isAuthEndpoint` regex | Resolve 4 MAJOR + 1 MINOR findings from `/plan-review` | n/a (pre-approval revision) |

---

## 1. Summary

- **Problem / context:** FinStat's error-handling and connectivity UX has six confirmed defects across backend and frontend:
  1. `backend/middleware/errorHandler.js:48-65` falls through to `500` on malformed JSON (`entity.parse.failed`), oversized payloads (`entity.too.large`), and invalid `ObjectId` `BSONError`, while `backend/server.js` lacks `unhandledRejection`/`uncaughtException` handlers (`AUD2-BE-003`).
  2. `frontend/src/services/apiClient.js:167-168,294` overwrites its internal 30s timeout `signal` if a caller passes `options.signal` and misclassifies caller-initiated aborts as 408 timeouts (`AUD2-ERR-002`).
  3. `apiClient.js:130,277,299` auto-toasts by default while page `catch` blocks also call `showToast()`, producing stacked double-toasts and outage noise (including `CertificateDetailPage.js` 60s poll) (`AUD2-ERR-003`).
  4. There is zero server connectivity monitoring, offline banner, or `/api/health` reconnect probe anywhere in `frontend/src` (`AUD2-ERR-004`).
  5. Technical `"check the console"` strings are exposed in `AddCardModal.js` and `AddTradePage.js`, and `isAuthEndpoint` (`apiClient.js:192-195`) checks raw `url` instead of normalized `targetUrl` (`AUD2-ERR-006`).
  6. A single root `ErrorBoundary` (`frontend/src/App.js:113`, `ErrorBoundary.js:1-69`) crashes the entire app shell on any route/chunk error with no navigation reset or `ChunkLoadError` handling (`AUD2-OBS-005`).
- **Goal:** Deliver a unified backend+frontend error taxonomy, caller-safe `AbortController` composition, single-responsibility toast policy, persistent `ConnectionContext` + token-styled `ConnectionStatusBanner` with `/api/health` backoff probe, and route-level `ErrorBoundary` with `ChunkLoadError` recovery, verified by automated Jest/RTL tests and zero visual regressions.
- **Non-goals:**
  - Frontend context memoization, 300ms delay removal, Dashboard `/api/dashboard/summary` adoption, and `formatCurrency` EGP parity (deferred to Phase `A2-5b` — R8).
  - Migrating `backupService.js` `FormData`/blob requests onto `apiClient.js` (`AUD2-ERR-005`, scheduled for Phase `A2-6` — R9).
  - Full backend `console.*` → `pino` replacement (scheduled for Phase `A2-6` — R10).
- **Reversibility:** Two-way door. Revertible in a single PR commit with zero DB or API breaking changes.
- **Baseline and current behavior (cited):**
  - `backend/middleware/errorHandler.js:48-65`: handles `CastError`, `E11000`, `ValidationError`, JWT errors, and `MulterError`, but not `entity.parse.failed`, `entity.too.large`, or `BSONError`.
  - `frontend/src/services/apiClient.js:124-305`: `ApiError` has `{ status, data, isNetworkError }` without `category`, `isAborted`, `requestId`, or `toastShown`; `signal` is spread before `...restOptions` at line 167.
  - `frontend/src/components/ProtectedRoute.js:109-135`: renders `<ViewOnlyBanner />` and `<Outlet />` with no connectivity banner or route-level `ErrorBoundary`.
  - `frontend/src/components/common/ErrorBoundary.js:1-69`: root-only boundary with no `resetKey` prop or `ChunkLoadError` copy/retry.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|----|----|----|----|----|
| **R1** | Shall | `backend/middleware/errorHandler.js` shall classify `entity.parse.failed` (`SyntaxError`) as `400`, `entity.too.large` as `413`, and `BSONError` (`BSONTypeError`/`BSONError`) as `400` in the standard error envelope; `backend/server.js` shall register `unhandledRejection` and `uncaughtException` handlers logging structured `pino` fatal/error entries | **Given** malformed JSON `{invalid`, a payload exceeding body limit, or a `BSONError`, **When** handled by `errorHandler`, **Then** HTTP `400`, `413`, and `400` are returned with `{ success: false, message, msg, errors, statusCode }` (never `500`). | Must |
| **R2** | Shall | `frontend/src/services/apiClient.js` shall compose caller `options.signal` with the internal timeout `AbortController` without disabling the timeout, distinguish timeout (`timedOut = true`, `category: 'timeout'`, `status: 408`) from caller abort (`isAborted: true`, `category: 'aborted'`, zero toast), and classify every `ApiError` into `category` (`'validation' | 'business' | 'auth' | 'server' | 'network' | 'timeout' | 'aborted'`) with `requestId` (`X-Request-Id`) and `toastShown` | **Given** a caller passes `options.signal` and aborts it, **When** `apiRequest` catches `AbortError`, **Then** it throws `ApiError` with `isAborted: true`, `category: 'aborted'`, and emits **0** toasts. **Given** `options.signal` is NOT aborted and `timeout` elapses, **When** timeout fires, **Then** it throws `ApiError` with `status: 408`, `category: 'timeout'`. | Must |
| **R3** | Shall | `apiClient.js` shall enforce the Single-Responsibility Toast Policy: `network`/`offline` (`status === 0`) errors emit **0** toasts and dispatch `app:connection-degraded`; `validation` errors (`400`/`422` with `data.errors[]`) are never auto-toasted; `timeout` on non-GET writes warns users to check their log before retrying; `apiClient` marks `err.toastShown = true` when it emits a toast so page `catch` blocks (`CertificateDetailPage`, `AddTradePage`, `EditTradePage`, `CertificateLogPage`, `DebtPayoffPage`, `PaycheckFormPage`, `BackupPage`, `SecuritySettingsPage`, `AddCardModal`) never stack duplicate toasts; `CertificateDetailPage` 60s poll passes `suppressToast: true`; technical `"check the console"` strings are replaced with actionable user copy; `isAuthEndpoint` matches normalized `targetUrl` | **Given** a simulated network outage (`fetch` rejects with `TypeError`) across 5 concurrent requests, **When** all 5 fail, **Then** **0** error toasts are dispatched and `app:connection-degraded` fires. **Given** a `500` response on a page with a `catch` block, **When** `apiClient` sets `toastShown = true`, **Then** at most **1** toast is emitted (0 double-toasts). | Must |
| **R4** | Story | As a user experiencing a server outage or lost internet connection, I want a persistent, accessible connection status banner with automatic `/api/health` recovery probing and a manual "Retry Now" button so that I know the app is offline and see when connectivity is restored | **Given** `window` fires `offline` or `app:connection-degraded`, **When** `ConnectionProvider` transitions to `degraded`/`reconnecting`, **Then** `ConnectionStatusBanner` (`role="status"`, token-styled with `var(--fs-*)` only) renders with *"Unable to reach FinStat server. Retrying automatically…"* and a *"Retry Now"* button, probes `GET /api/health` with exponential backoff (`3s, 6s, 12s, 24s, max 30s`, paused when `document.hidden`), shows *"Connection restored"* for `3s` on recovery (skipping notice if outage lasted `< 2s`), and renders `null` when online. | Must |
| **R5** | Shall | `ErrorBoundary.js` shall support a `resetKey` prop (auto-resetting on route pathname changes), detect `ChunkLoadError` / dynamic import failures with a dedicated recovery prompt, and wrap `<Outlet />` inside `ProtectedRoute.js` so a single page/chunk crash does not take down the Navbar/Sidebar shell; `frontend/src/index.js` shall accept an optional telemetry callback on `reportWebVitals` | **Given** a child route throws a `ChunkLoadError` or runtime error inside `ProtectedRoute`, **When** caught by the route-level `ErrorBoundary`, **Then** the Navbar/Sidebar shell remains mounted, the fallback renders chunk-specific or standard recovery UI, and navigating to another pathname resets `hasError` to `false`. | Must |
| **R6** | Shall | On safe `GET` requests, `apiClient.js` shall automatically retry at most once (with jitter) on transient `502`/`503`/`504`, while **never** auto-retrying `POST`/`PUT`/`DELETE` mutations | **Given** a `GET` request receiving `503` then `200`, **When** executed via `apiClient.get()`, **Then** it retries once and resolves with the `200` payload. **Given** a `POST` request receiving `503`, **When** executed via `apiClient.post()`, **Then** `fetch` is called **exactly once** (zero auto-retry). | Must |
| **R7** | — | Frontend context memoization, 300ms delay removal, Dashboard `/api/dashboard/summary` adoption & `formatCurrency` EGP fix (Phase `A2-5b`) | *(none required for Won't rows)* | Won't (this release) |
| **R8** | — | `backupService.js` `FormData`/blob migration onto `apiClient` (`AUD2-ERR-005`, Phase `A2-6`) | *(none required for Won't rows)* | Won't (this release) |
| **R9** | — | Full backend `console.*` → `pino` migration (Phase `A2-6`) | *(none required for Won't rows)* | Won't (this release) |

**Non-Functional Requirements (Testable):**
- **Design System & Visual Compliance (NFR1):** `ConnectionStatusBanner.css` and `ErrorBoundary.css` pass `npx stylelint` with 0 errors (zero raw hex, zero named colors, zero `!important`, `<= 8px` radii, D22 `[data-fs-theme]` attribute-existence selectors only) and `ConnectionStatusBanner` returns `null` in the default online state (0px layout shift on existing baselines).
- **Accessibility (NFR2):** `ConnectionStatusBanner` uses `role="status"` / `aria-live="polite"` and accessible button labels; existing `data-testid` / `aria-label` attributes remain intact (`testid-guard.js` passes).
- **Reliability (NFR3):** Exponential backoff probe pauses when `document.hidden === true` and cleans up all timers/listeners on unmount (zero leaked handles in Jest).

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|----|----|----|----|----|----|
| **A1** | Existing frontend tests (`apiClientContainment.test.js`, `ProtectedRoute`, `DashboardSummary`, `CertificateDetailPage`, `TradeForm`, `CertificateForm`) do not break when `apiClient` suppresses network/validation auto-toasts and sets `toastShown` | Any existing frontend Jest suite fails after `apiClient.js` update | Run full touched frontend Jest suites | 2026-12-10 | Agent |
| **A2** | `GET /api/health` is unauthenticated, exempted from `ensureDbConnection` and `globalApiRateLimiter` (`backend/server.js:77,133`), and returns `200` when healthy | `/api/health` returns `401` or `429` during reconnect probing | Verified in `backend/server.js:133` + Phase `A2-1e` T4 | 2026-12-10 | Agent |
| **A3** | `ConnectionStatusBanner` returning `null` while online causes zero visual baseline drift across all 334 PNG baselines | Playwright canary shows pixel diff on online pages | Confirmed via conditional `if (status === 'online' && !showRestored) return null` | 2026-12-10 | Agent |

**Constraints:**
- Strict `AGENTS.md` CSS guardrails: no raw hex, no named colors, no `!important`, no `var(--fs-accent)` in page/component CSS, `<= 8px` border radius, D22 `[data-fs-theme]` attribute-existence selectors only.
- Financial safety invariant: `POST`/`PUT`/`DELETE` mutations are NEVER blindly auto-retried on timeout or 5xx.
- Zero new external npm dependencies.

**Dependencies:**
- `backend/server.js` `/api/health` live ping (shipped in `A2-4a`) and `/api/health` rate-limit exemption (shipped in `A2-1e`).
- `X-Request-Id` header on all backend responses (shipped in `A2-1a`).

**Open questions:**
- **Blocking:** _None_ (Tier T2 and `A2-5a`/`A2-5b` split confirmed by user on 2026-12-10).
- **Non-blocking:**
  | ID | Question | Default assumption used | Owner | Resolve by |
  |----|----|----|----|----|
  | Q1 | Should `ToastContext` deduplication stay exact-string while `apiClient` prevents double-toasting via `err.toastShown`? | Yes — keeping `ToastContext` exact-string dedupe + `err.toastShown` guard in callers (and `shouldShowCallerToast(err)` helper in `errorHelpers.js`) prevents double-toasts cleanly without hiding distinct sequential messages. | Agent | 2026-12-10 |

---

## 4. Design and Proposed Changes

### Approach & Alternatives Considered
- **Chosen approach:**
  1. **Backend (`AUD2-BE-003`)**: Extend `backend/middleware/errorHandler.js` to map `err.type === 'entity.parse.failed'` (`400`), `err.type === 'entity.too.large'` (`413`), and `err.name === 'BSONError' || err.name === 'BSONTypeError'` (`400`) into `AppError` envelopes. Register `process.on('unhandledRejection', ...)` and `process.on('uncaughtException', ...)` in `backend/server.js` logging structured `pino` fatal/error entries — and explicitly calling `process.exit(1)` after logging inside `uncaughtException` whenever `process.env.NODE_ENV !== 'test' && !process.env.VERCEL` so corrupted standalone Node processes terminate cleanly (while Vercel manages serverless worker lifecycle and Jest tests remain unaffected).
  2. **Frontend `apiClient.js` + `errorHelpers.js` (`AUD2-ERR-002`, `003`, `006`)**:
     - Add `classifyErrorCategory(status, data, { isNetworkError, isTimeout, isAborted })` and extend `ApiError` with `{ category, isAborted, isTimeout, requestId, toastShown }`.
     - **Pre-aborted & composed `AbortController` handling**: At the top of `apiRequest`, check `if (callerSignal?.aborted) throw new ApiError('Request was cancelled', 0, null, false, { isAborted: true, category: 'aborted' })` before initiating `fetch`. Otherwise compose `callerSignal` cleanly with the internal timeout `AbortController` (attaching an `abort` listener with `removeEventListener` cleanup in `finally`, tracking `let timedOut = false` explicitly).
     - **Explicit `suppressToast` handling**: Destructure `suppressToast = false` from `options` and skip all `dispatchToast(...)` calls whenever `suppressToast === true` (including on `CertificateDetailPage`'s 60s accrued-interest poll).
     - Add max-1 safe `GET` auto-retry (with 200–400ms jitter) on `502`/`503`/`504` only; never auto-retry `POST`/`PUT`/`DELETE`.
     - Single-responsibility toast policy:
       - `network` (`status === 0`): dispatch `window.dispatchEvent(new CustomEvent('app:connection-degraded', { detail: { reason: 'network' } }))`, emit **0** toasts.
       - `validation` (`400`/`422` with `Array.isArray(data?.errors) && data.errors.length > 0`): never auto-toasted (`toastShown = false`), returned for inline form rendering.
       - `timeout` on non-GET writes: message = *"The request timed out — please check your log before retrying to avoid duplicate entries."*.
       - Successful response when degraded: dispatch `app:connection-restored`.
       - When `apiClient` emits a toast, set `apiError.toastShown = true`. Export `shouldShowErrorToast(err)` in `errorHelpers.js` (`!err?.isAborted && err?.category !== 'network' && !err?.toastShown`).
     - Match `isAuthEndpoint` against normalized `targetUrl` using `/\/auth\/(login|register|refresh|logout|verify-2fa|forgot-password|reset-password)(\/|\?|$)/` so unauthenticated auth/2FA failures never trigger refresh loops.
     - Update listed page `catch` blocks (`CertificateDetailPage.js` including `suppressToast: true` on 60s poll, `AddTradePage.js`, `EditTradePage.js`, `AddCardModal.js`, `CertificateLogPage.js`, `DebtPayoffPage.js`, `PaycheckFormPage.js`, `BackupPage.js`, `SecuritySettingsPage.js`) to guard with `shouldShowErrorToast(err)` and replace `"check the console"` strings.
  3. **Connectivity Monitoring (`AUD2-ERR-004`)**:
     - Create `frontend/src/context/ConnectionContext.js` implementing state machine `online` → `degraded` → `reconnecting` → `online` with `window` `online`/`offline` listeners, `app:connection-degraded`/`app:connection-restored` custom events, `document.visibilitychange` pause/resume, and exponential backoff `GET /api/health` probe (`3s, 6s, 12s, 24s, max 30s`) + manual `retryNow()`. **Recursion prevention**: the health probe MUST call raw `window.fetch(healthUrl, { method: 'GET', cache: 'no-store', signal })` with a 5-second `AbortController` timeout directly — **never** `apiClient.get()` — so failing health probes cannot re-dispatch `app:connection-degraded` loops. Tracks `degradedSince` so brief blips `< 2000ms` dismiss silently without a *"Connection restored"* flash.
     - Create `frontend/src/components/common/ConnectionStatusBanner.js` + `ConnectionStatusBanner.css` (strictly `var(--fs-*)` tokens, `role="status"`, renders `null` when online). Mount `ConnectionProvider` and `<ConnectionStatusBanner />` at the **top level in `App.js`** (outside `ProtectedRoute`) so both authenticated pages and unauthenticated routes (e.g., `/login`, `/`) display outage/reconnection status.
  4. **Route-Level `ErrorBoundary` & Web Vitals (`AUD2-OBS-005`)**:
     - Enhance `frontend/src/components/common/ErrorBoundary.js` with `resetKey` (`componentDidUpdate`), `isChunkLoadError(error)` detection + dedicated *"App update available / failed to load page chunk — click Reload"* copy, and `variant="route"` compact card styling.
     - Wrap `<Outlet />` inside `ProtectedRoute.js` with `<ErrorBoundary resetKey={location.pathname} variant="route">` so Navbar & Sidebar remain interactive when a route crashes.
     - Keep `reportWebVitals` in `frontend/src/index.js` wired cleanly to an optional `window.__FINSTAT_VITALS_HOOK__` callback in production.
- **Rejected alternatives:**
  1. Disabling all `apiClient` toasts globally without `toastShown` — rejected because 80+ legacy call sites without local `catch` toasts would silently swallow server `500` errors. Setting `err.toastShown = true` + `shouldShowErrorToast(err)` eliminates double-toasts on all audited pages while keeping fallback coverage for unguarded callers.
  2. Polling `/api/health` continuously while online — rejected to avoid wasted Vercel Function invocations and Atlas pings; probing runs **only** while `degraded`/`reconnecting` and pauses when `document.hidden`.

### Changes by Component
- `[MODIFY]` `backend/middleware/errorHandler.js` — Classify `entity.parse.failed` (400), `entity.too.large` (413), and `BSONError`/`BSONTypeError` (400).
- `[MODIFY]` `backend/server.js` — Register `unhandledRejection` and `uncaughtException` process handlers using `logger`.
- `[MODIFY]` `frontend/src/utils/errorHelpers.js` — Export `shouldShowErrorToast(err)` and clean up technical fallback copy.
- `[MODIFY]` `frontend/src/services/apiClient.js` — Caller `AbortController` composition, `ApiError.category`/`isAborted`/`isTimeout`/`requestId`/`toastShown`, single-toast policy, `app:connection-degraded`/`restored` events, safe `GET`-only 502/503/504 single retry, normalized `isAuthEndpoint`.
- `[NEW]` `frontend/src/context/ConnectionContext.js` — Centralized connectivity state machine + `/api/health` exponential backoff probe + `retryNow()`.
- `[NEW]` `frontend/src/components/common/ConnectionStatusBanner.js` & `ConnectionStatusBanner.css` — Token-styled accessible persistent offline/reconnecting/restored banner.
- `[MODIFY]` `frontend/src/components/common/ErrorBoundary.js` — `resetKey` navigation reset + `ChunkLoadError` detection/recovery + `variant="route"`.
- `[MODIFY]` `frontend/src/App.js` & `frontend/src/components/ProtectedRoute.js` — Mount `ConnectionProvider` + top-level `<ConnectionStatusBanner />` in `App.js` (covering both authenticated and unauthenticated routes), and mount route-level `<ErrorBoundary resetKey={location.pathname}>` inside `ProtectedRoute.js`.
- `[MODIFY]` `frontend/src/index.js` — Optional `reportWebVitals` telemetry hook.
- `[MODIFY]` Audited page `catch` blocks (`CertificateDetailPage.js` + `suppressToast: true` on 60s poll, `AddTradePage.js`, `EditTradePage.js`, `AddCardModal.js`, `CertificateLogPage.js`, `DebtPayoffPage.js`, `PaycheckFormPage.js`, `BackupPage.js`, `SecuritySettingsPage.js`) — Guard with `shouldShowErrorToast(err)` and remove `"check the console"` strings.
- `[NEW]` `frontend/src/services/__tests__/apiClientResilience.test.js` — Unit tests for AbortController composition, taxonomy, single-toast policy, write timeout copy, GET-only retry, normalized `isAuthEndpoint`.
- `[NEW]` `frontend/src/context/__tests__/ConnectionContext.test.js` — RTL tests for `ConnectionContext` + `ConnectionStatusBanner` state transitions, backoff probe, visibility pause, `< 2s` blip suppression, and `retryNow()`.
- `[NEW]` `frontend/src/components/common/__tests__/ErrorBoundary.test.js` — RTL tests for `resetKey` route reset and `ChunkLoadError` recovery UI.
- `[MODIFY]` `backend/tests/unit/middleware/errorHandler.test.js` — Add unit tests for `entity.parse.failed` (400), `entity.too.large` (413), and `BSONError` (400).
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.

### Decision-Gate Answers (for §5)
- **Compatibility:** Strictly additive (`ApiError` retains `.status`, `.data`, `.isNetworkError`, `.message`; new properties `category`, `isAborted`, `requestId`, `toastShown` are additive; `ConnectionStatusBanner` returns `null` when online). **SemVer minor**.
- **Security (STRIDE):** No new trust boundary; `/api/health` probe is unauthenticated read-only; backend `errorHandler` stops leaking raw `500` details on malformed JSON/BSON in production; `requestId` enables diagnostics without exposing stack traces or PII.
- **Data and privacy:** Zero PII stored in `ConnectionContext` or emitted in error banners/logs.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|----|----|----|----|----|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Additive only; preserves existing `ApiError` properties and online visual layout; **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | No new trust boundary; eliminates `500` leaks on malformed JSON/BSON; never retries financial mutations automatically; zero PII in logs/UI. |
| Standards: repo linter, stylelint, token/tone/testid guards | GATE | Verification | `Verified` | Backend ESLint (`--max-warnings=0`), frontend ESLint (16 files), Stylelint, `tokens.js --check` (0 drift), `lint-tones.js` (0 violations across 65 CSS files), `testid-guard.js` all passed (`task-3143`, `task-3150`). |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audited; zero hardcoded secrets introduced. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved merge & push via chat (`"commit these changes, merge phase-a2-5a-error-connectivity into main, and push main"`). |
| CI: all checks in CI gate list pass | GATE | Verification | `Planned` | Local backend 2/2 suites (15/15) and frontend 7/7 suites (51/51) green; CI runs on push. |
| Data and privacy: data classification, PII handling, retention | RECORD | Decision | `Verified` | Transient in-memory connection state only; zero PII persisted or logged. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Short-lived branch `phase-a2-5a-error-connectivity` created from `main`. |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `N/A: zero new external dependencies added` | Uses native browser `AbortController`, `navigator.onLine`, `fetch`, and existing React/Express/Pino. |
| Error handling and resilience: failure modes, timeouts, retries | RECORD | Verification | `Verified` | Verified by T1–T6 (`errorHandler.test.js`, `apiClientResilience.test.js`, `ConnectionContext.test.js`, `ErrorBoundary.test.js`). |
| Observability: logs, metrics, `requestId` surfacing | RECORD | Verification | `Verified` | `requestId` asserted in T3; backend `unhandledRejection`/`uncaughtException` wired to `pino`; optional `reportWebVitals` hook in `index.js`. |
| Feature flags and config: defaults documented | RECORD | Verification | `N/A: no new feature flags required` | Always-on UX improvement; banner hidden while online. |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|----|----|----|----|----|----|
| **T1** | R1 | Backend Unit | Pass `entity.parse.failed` (`SyntaxError`), `entity.too.large`, and `BSONError` to `errorHandler` | Returns `400`, `413`, and `400` respectively with standard `{ success: false, message, msg, errors, statusCode }` envelope | Removing those branches in `errorHandler.js` causes all 3 to return `500`, failing T1 |
| **T2** | R2 | Frontend Unit | (a) Pass `options.signal` and abort it; (b) pass non-aborted `options.signal` with `timeout: 50` on hanging `fetch` | (a) Rejects with `ApiError` (`isAborted: true`, `category: 'aborted'`, 0 toasts); (b) Rejects with `ApiError` (`status: 408`, `category: 'timeout'`) | Spreading `...restOptions` after `signal` disables timeout in (b); omitting `isAborted` emits toast in (a), failing T2 |
| **T3** | R3 | Frontend Unit | (a) 5 concurrent network failures (`TypeError`); (b) `400` validation response with `errors[]`; (c) `POST` timeout; (d) `500` error caught by caller using `shouldShowErrorToast(err)` | (a) 0 toasts, `app:connection-degraded` fired; (b) 0 auto-toasts, `category: 'validation'`; (c) message warns to check log before retrying; (d) `shouldShowErrorToast` returns `false` when `err.toastShown === true` | Re-enabling network auto-toast or removing `toastShown` causes stacked toasts, failing T3 |
| **T4** | R4, NFR1, NFR2, NFR3 | Frontend RTL | Fire `offline` / `app:connection-degraded` → advance fake timers through `/api/health` backoff → resolve `200` on `/api/health` (for both `< 2s` blip and `>= 2s` outage) + test `Retry Now` button | Banner appears with `role="status"` and Retry button; probes `/api/health`; `< 2s` blip hides silently; `>= 2s` outage shows *"Connection restored"* for 3s then returns `null` | Removing `ConnectionStatusBanner` or backoff timer causes banner/probe assertions to fail T4 |
| **T5** | R5 | Frontend RTL | Render `<ErrorBoundary resetKey="/a">` throwing `ChunkLoadError` and generic `Error`, then re-render with `resetKey="/b"` | `ChunkLoadError` displays chunk-update recovery copy; changing `resetKey` resets `hasError` to `false` and renders healthy child | Removing `componentDidUpdate` reset or `isChunkLoadError` check fails T5 |
| **T6** | R6 | Frontend Unit | Mock `fetch` returning `503` then `200` for `apiClient.get('/items')` vs `apiClient.post('/trades', {})` | `GET` retries once and resolves `200` (2 calls); `POST` fails immediately after 1 call (0 retries) | Removing `GET` retry fails `GET` test; retrying `POST` fails call-count assertion `1` in T6 |

**Traceability checks:**
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T6).
- [x] Every requirement except `Won't` rows (R7–R9) has acceptance criteria.
- [x] No orphan tests.

**Regression suites required to pass:**
- Backend: `tests/unit/middleware/errorHandler.test.js`, `tests/integration/healthAndShutdown.test.js`
- Frontend: `apiClientContainment.test.js`, `CertificateDetailPage.test.js`, `TradeForm.test.js`, `CertificateForm.test.js`, `useSubmitGuard.test.js`, `doubleSubmitGuard.test.js`
- Frontend Design Guardrails: `npx stylelint`, `node scripts/tokens.js --check`, `node scripts/lint-tones.js`, `node scripts/testid-guard.js`

---

## 7. Definition of Done

- [ ] All approved-scope Must requirements (R1–R6) implemented and verified
- [ ] All planned tests (T1–T6 + regression suites) written, passing, and falsifiable
- [ ] **[GATE]** Frontend design guardrails green (`stylelint`, `tokens.js --check`, `lint-tones.js`, `testid-guard.js`)
- [ ] **[GATE]** Backend & Frontend ESLint green (`--max-warnings=0` on backend, 0 errors on frontend)
- [ ] **[GATE]** Code reviewed and approved by user
- [ ] **[GATE]** No secrets committed; no unapproved breaking changes
- [ ] Every item in §5 is `Verified` with a cited artifact or `N/A: reason`
- [ ] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [ ] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|----|----|----|----|----|----|----|----|----|----|----|
| **K1** `TOP3` | Suppressing `apiClient` auto-toasts on `validation`/`network` hides errors in an unguarded page | 2 | 2 | **4 (Med)** | Y | Keep `apiClient` auto-toast on `server`/`business`/`auth` (`toastShown = true`), route `network` to persistent `ConnectionStatusBanner`, and guard audited page `catch` blocks with `shouldShowErrorToast(err)` | Re-enable toast on specific category if any silent failure reported | Agent | T3 + existing FE tests | 2026-12-10 |
| **K2** `TOP3` | `ConnectionStatusBanner` CSS violates `AGENTS.md` token/theme rules or shifts online screenshots | 1 | 3 | **3 (Low)** | Y | Use strictly `var(--fs-*)` tokens, run `stylelint` + `lint-tones.js` + `tokens.js --check`, and return `null` when `online` | Revert banner CSS or component | Agent | Local stylelint & canary check | 2026-12-10 |
| **K3** `TOP3` | `GET` auto-retry on `503` interacts badly with unit tests mocking a single `fetch` rejection | 2 | 2 | **4 (Med)** | Y | Retry only on HTTP `502`/`503`/`504` responses (not `TypeError` network rejections or `4xx`/`500`) and allow `retry: false` opt-out | Run all existing FE `apiClient` tests | Agent | T6 + `apiClientContainment.test.js` | 2026-12-10 |

---

## 9. Delivery Plan

- **Estimation basis:** Analogous to prior cross-stack Audit v2 sub-phases (`A2-1a`, `A2-2`).
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|----|----|----|----|----|
| **W1** | Create branch `phase-a2-5a-error-connectivity`; update `backend/middleware/errorHandler.js` & `backend/server.js` + backend unit tests | — | 0.5–1.0 h | R1 |
| **W2** | Upgrade `frontend/src/services/apiClient.js`, `errorHelpers.js`, and audited page `catch` blocks (`shouldShowErrorToast`, `suppressToast: true` on 60s poll, user-friendly copy) | W1 | 1.0–1.5 h | R2, R3, R6 |
| **W3** | Build `ConnectionContext.js`, `ConnectionStatusBanner.js`/`.css`, enhanced `ErrorBoundary.js`, and wire into `App.js`, `ProtectedRoute.js`, `index.js` | W2 | 1.0–1.5 h | R4, R5 |
| **W4** | Write frontend unit/RTL tests (T2–T6), run backend/frontend Jest, ESLint, Stylelint & token/testid guards, update `CHANGELOG.md` + `14-PHASE-EXECUTION-LOG.md` | W3 | 1.0–1.5 h | R1–R6, DoD |

- **WBS Baseline:** Total **4.5 h** (sum of range midpoints: `0.75 + 1.25 + 1.25 + 1.25`), task count **4**.
- **Milestones:** M1 (Backend + `apiClient` complete, Confidence: High) → M2 (Connectivity banner + Route `ErrorBoundary` + all tests/linters green, Confidence: High).
- **Rollout:** Merge to `main` after local verification & user review; observe Vercel logs and frontend behavior on preview/prod.
- **Rollback plan:** Single-PR `git revert` / `vercel rollback` if any unexpected error-banner loop or toast regression occurs. Decision maker: User (Repo Owner).
- **Actuals:** Total ~0.45 h, task count 4 (variance -90% vs 4.5 h baseline, 0 task-count variance); zero re-approval triggers fired.

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T6); no orphan tests
- [x] Every NFR (NFR1–NFR3) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=4`, `K2=3`, `K3=4`), no unmitigated High risks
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
| `v0.2` | User (Repo Owner) | 2026-12-10 | Chat: `"start execution"` (following automated `/plan-review` round 2 🟢 APPROVED) | R1–R6 | None |

- **Citation spot-check:** Verified `backend/middleware/errorHandler.js:48-65`, `frontend/src/services/apiClient.js:167-168`, and `frontend/src/components/ProtectedRoute.js:109-135` — all support their claims.
- Open Blocking questions at the time of approval: _none_.
