# 08 — Domain F: Error Handling & Server Connection UX Audit

> **Domain**: F — Error Handling Lifecycle & Server Connection Monitoring UX  
> **Scope**: `frontend/src/services/apiClient.js`, `backupService.js`, `frontend/src/utils/errorHelpers.js`, `frontend/src/context/ToastContext.js`, `frontend/src/components/common/ErrorBoundary.js`, all page `catch` blocks  
> **Summary**: **1 Critical**, **3 High**, **1 Medium**, **1 Low** (6 findings) + **Unified Error & Connectivity Architecture Blueprint**

---

## 1. Confirmed Defects

### `AUD2-ERR-001` — 401 Refresh Queue Deadlock Leaves Concurrent Callers Permanently Hung (Stuck Spinners)
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Low
- **Files & Lines**: `frontend/src/services/apiClient.js:45-86, 175-231`
- **Problem & Evidence**:
  1. When multiple requests receive `401` concurrently, subsequent requests queue into `refreshSubscribers` (`lines 216-229`). If `refreshAccessToken()` fails, `catch (refreshErr)` (`lines 191-194`) clears `refreshSubscribers = []` **without rejecting queued promises** — leaving all queued callers permanently pending and their loading spinners stuck forever.
  2. `refreshAccessToken()` (`lines 60-86`) calls raw `fetch()` with **no timeout / `AbortController`**. If `/api/auth/refresh` hangs during a server outage, `isRefreshing` stays `true` indefinitely and deadlocks all future 401 handling.
- **Recommended Solution**: Store `{ resolve, reject }` objects in `refreshSubscribers`, reject all queued entries on refresh failure, and add a 10s `AbortController` timeout to `refreshAccessToken()`.
- **Verification**: Unit tests in `apiClient.test.js` firing 3 concurrent 401 requests when `/auth/refresh` fails (and when it times out), asserting all 3 promises reject cleanly.

### `AUD2-ERR-002` — Missing Caller `AbortController` Support & Misclassified Request Cancellation
- **Type**: Confirmed Defect | **Severity**: High | **Priority**: P1 | **Complexity**: Low
- **Files & Lines**: `frontend/src/services/apiClient.js:121-147, 259-269`
- **Problem & Evidence**: `apiClient` attaches its internal timeout `signal` at line 145 **before** `...restOptions` at line 146 — passing `options.signal` silently disables the 30s timeout. Meanwhile, `catch` (`line 260`) treats any `AbortError` as a **408 timeout** and emits `'Request timed out – please try again.'`. Zero pages/contexts currently use `AbortController`.
- **Recommended Solution**: Compose caller signal + timeout signal cleanly, tag timeout aborts explicitly (`timedOut = true`), and rethrow caller-initiated aborts silently (`isAborted: true`, no toast).
- **Verification**: Unit tests verifying caller abort does not emit a toast and does not disable timeout when not aborted.

### `AUD2-ERR-003` — `apiClient` Auto-Toast + Page `catch` Toasts Cause Double-Toasting & Outage Noise
- **Type**: Confirmed Defect | **Severity**: High | **Priority**: P0 | **Complexity**: Medium
- **Files & Lines**: `frontend/src/services/apiClient.js:108, 199-201, 243-245, 265-267`, `ToastContext.js:23-34`, `CertificateDetailPage.js:190-192, 215-220, 254-259, 311`, `AddTradePage.js:23-28`, `EditTradePage.js:28`, `CertificateLogPage.js:241, 261`, `DebtPayoffPage.js:95`, `PaycheckFormPage.js:344-366`, `BackupPage.js:80, 105, 146`, `SecuritySettingsPage.js:171, 190`
- **Problem & Evidence**: `suppressToast` defaults to `false` in `apiClient`, yet only 6 call sites pass `suppressToast: true` while 112 page/component sites also call `showToast()`. Because `apiClient` emits Toast #1 (`'Unable to connect...'` or server error) and the page `catch` emits Toast #2 (`'Error creating trade...'`), `ToastContext`'s exact-string deduplication is bypassed — stacking 2+ toasts per failure. Furthermore, `CertificateDetailPage.js:216` polls `getAccruedInterest(id)` every 60s without `suppressToast: true`, repeatedly popping toasts during an outage.
- **Recommended Solution**: Adopt the Unified Error-Handling Policy (§2 below): network/outage failures route exclusively to `ConnectionContext` (zero per-request toasts); validation/business errors are rendered inline by forms/callers; `apiClient` stops emitting generic toasts by default (or sets `error.toastShown = true` and callers only toast when `!err.toastShown`).
- **Verification**: Integration/RTL tests simulating a 500 error and a network outage across Dashboard (21 requests) asserting **0 stacked error toasts** and exactly **1 persistent offline banner**.

### `AUD2-ERR-004` — Complete Absence of Server Connection Monitoring, Offline Banner, or Reconnect Recovery
- **Type**: Confirmed Defect | **Severity**: High | **Priority**: P0 | **Complexity**: Medium
- **Files & Lines**: Entire `frontend/src` (0 occurrences of `navigator.onLine`, `online`/`offline` listeners, `/api/health` probe, or connection status component); `App.js:113` (single root `ErrorBoundary`)
- **Problem & Evidence**: When the server goes down or the internet drops, only a transient 4.5s toast flashes and disappears, leaving users staring at empty tables / `0.00 EGP` cards with no clue the app is offline and no automatic recovery when connectivity returns. A failed `React.lazy()` chunk during an outage crashes the entire app shell into the generic root `ErrorBoundary`.
- **Recommended Solution**: Build centralized `ConnectionContext` + persistent `ConnectionStatusBanner` + route-level `ErrorBoundary` with `ChunkLoadError` retry (§2 below).
- **Verification**: RTL tests toggling `offline`/`online` events and mocking `status === 0` responses -> verifying persistent banner appears, suppresses per-request network toasts, probes `/api/health` with backoff, and clears cleanly on recovery.

### `AUD2-ERR-005` — `backupService.js` Raw `fetch()` Bypasses `apiClient` (No Timeout, No 401 Refresh, No Error Normalization)
- **Type**: Confirmed Defect | **Severity**: Medium | **Priority**: P1 | **Complexity**: Low
- **Files & Lines**: `frontend/src/services/backupService.js:31, 90`, `frontend/src/services/apiClient.js:115-119, 143`
- **Problem & Evidence**: `apiClient.js` hardcodes `'Content-Type': 'application/json'` and `JSON.stringify(body)`, forcing `backupService.js` to use raw `fetch()` for `FormData` upload and blob download.
- **Recommended Solution**: Add `FormData` and `responseType: 'blob'` support to `apiClient.js` and migrate `backupService.js` onto `apiClient`.

### `AUD2-ERR-006` — Technical Error Strings Exposed to Users & `isAuthEndpoint` Path Match Fragility
- **Type**: Confirmed Defect | **Severity**: Low | **Priority**: P2 | **Complexity**: Low
- **Files & Lines**: `AddCardModal.js:40` (`"Failed to create card. Please check the console."`), `AddTradePage.js:28` (`"Error creating trade. See console for details."`), `errorHelpers.js:61`, `apiClient.js:170-173`
- **Recommended Solution**: Replace all `"check the console"` strings with actionable user copy; match `isAuthEndpoint` against normalized `targetUrl`.

---

## 2. Unified Error-Handling & Connectivity Architecture Blueprint

To directly address user dissatisfaction with error handling and server connection notifications:

### A. Structured Error Taxonomy (`ApiError.category`)
Every `ApiError` thrown by `apiClient.js` is classified into one of 6 explicit categories:
1. **`validation`** (`400`, `422` with `data.errors[]`): Never auto-toasted; returned with field map so forms highlight inline errors and preserve all unsaved user input.
2. **`business`** (`400`, `409`, `422` domain rule like insufficient shares / overpayment): Single concise toast or inline form alert; never retried automatically.
3. **`auth`** (`401`, `403`): `401` triggers single-flight refresh; if refresh fails, emits **one** session-expired notice and redirects cleanly; `403` displays permission message.
4. **`server`** (`500`, `502`, `503`, `504`): Includes `requestId` (`X-Request-Id`) for support diagnostics; safe `GET` requests may offer a "Retry" action; **financial `POST`/`PUT`/`DELETE` mutations are NEVER blindly retried** unless backed by the same `Idempotency-Key`.
5. **`network` / `offline`** (`status === 0` or `!navigator.onLine`): **Zero per-request toasts.** Instead dispatches `app:connection-degraded` to `ConnectionContext`.
6. **`timeout` / `aborted`** (`408` vs caller `AbortError`): Caller aborts are silent. Timeouts on **writes** explicitly warn: *"The request timed out — please check your log before retrying to avoid duplicate entries"* (distinguishing unknown outcome from definitive failure!).

### B. Centralized `ConnectionContext` & Persistent Banner
- **State Machine**: `online` → `degraded` (after 1 network failure or `offline` event) → `reconnecting` (exponential backoff `GET /api/health` probe: 3s, 6s, 12s, 24s, max 30s; paused when `document.hidden`) → `online`.
- **UI**: A slim, accessible (`role="status"`, token-styled using `--fs-warning` / `--fs-negative` — no raw hex) persistent top banner inside `ProtectedRoute`:
  - Offline/Unreachable: *"Unable to reach FinStat server. Retrying automatically… [Retry Now]"*
  - Recovery: Banner smoothly updates to *"Connection restored"* for 3 seconds and auto-dismisses (no toast spam on reconnect, and zero notification if the blip lasted < 2s).
- **Safe Retry Policy**:
  - `GET`: safe automatic retry (max 1 retry with jitter on 502/503/504) + manual Retry button on error states.
  - `POST` / `PUT` / `DELETE`: never auto-retried on timeout/5xx without a confirmed `Idempotency-Key`; always preserves form state.
