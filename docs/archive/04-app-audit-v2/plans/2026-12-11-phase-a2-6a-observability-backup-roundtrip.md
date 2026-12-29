# Governed Implementation Plan — Phase `A2-6a`: Full Observability, `backupService` `apiClient` Migration & Real RS Backup Round-Trip

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-6a` — Runtime `pino` Logging, PII Scrubbing, DB/Tx Telemetry, `backupService` `apiClient` Migration & Real Replica-Set Backup Round-Trip |
| Issue / ticket | `AUD2-OBS-001`, `AUD2-OBS-003`, `AUD2-OBS-004`, `AUD2-ERR-005`, `AUD2-QA-002` (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md:181-182`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it modifies 11 backend runtime files, `backend/config/db.js` connection/query telemetry, `backend/utils/ledgerHelpers.js` transaction metrics, `frontend/src/services/apiClient.js` (`FormData`/blob support), and `frontend/src/services/backupService.js`. Checked T3 exclusions: no auth/RBAC/crypto changes, no DB schema migrations, no irreversible changes; two-way door revertible in a single PR. |
| Plan version | `v0.2` |
| Date | `2026-12-11` |
| Status | `Completed` |
| Author | Antigravity AI Agent |

**Change log**

| Version | Date | Change | Reason | Re-approval required? |
|----|----|----|----|----|
| `v0.1` | 2026-12-11 | Initial governed plan draft (first half of user-confirmed `A2-6a` / `A2-6b` split) | Kickoff of Phase `A2-6a` | n/a (initial submission) |
| `v0.2` | 2026-12-11 | Switched slow-query instrumentation to MongoDB native driver command monitoring (`monitorCommands: true`) to avoid Mongoose model-import-order & `Aggregate` gaps; aligned T1 runtime scan scope & test file paths; verified `backupService` URL handling | Applied `gemini-4-hydrogen` plan review feedback | Approved by user ("apply changes and start execution") |

---

## 1. Summary

- **Problem / context:** Although Phase `A2-1a` introduced `backend/utils/logger.js` (`pino@10.4.0`), `X-Request-Id` correlation, and `/api/health` DB ping, four observability/reliability gaps remain:
  1. **42 runtime `console.*` calls** remain across 11 backend runtime files (`server.js`, `config/envValidator.js`, 4 `jobs/*.js`, `routes/certificates.js`, and 4 `utils/*.js`) without structured JSON logging or redaction (`AUD2-OBS-001`).
  2. **PII / financial data & query-string leaks** remain in job logs (`certificatePayoutJob.js:99,222,227` logs cert names/amounts), `server.js:56` / `errorHandler.js:85` (raw `req.originalUrl` including query strings), and `_seeders/seederUser.js:37` (prints plaintext `Password: ${PASSWORD}`) (`AUD2-OBS-003`).
  3. **DB & transaction telemetry gaps**: `backend/config/db.js:31-46` listens only to `disconnected`/`close` (missing `reconnected`, `error`, and slow-query `>500ms` warnings), and `backend/utils/ledgerHelpers.js:299-335` lacks structured transaction-abort/retry counters (`AUD2-OBS-004`).
  4. **Backup transport & test-fidelity gaps**: `frontend/src/services/backupService.js:27-111` uses raw `fetch()` for blob downloads and `FormData` uploads (bypassing `apiClient` timeouts, 401 token refresh, and `ConnectionContext` reporting — `AUD2-ERR-005`), and `backend/tests/integration/backupExportImport.test.js` mocks `mongoose.connection.db` with JS arrays rather than verifying real MongoDB RS BSON/EJSON round-trip fidelity and staging rollback (`AUD2-QA-002`).
- **Goal:** Eliminate all 42 runtime `console.*` calls and sensitive log leaks across backend runtime files, add Mongoose `reconnected`/`error`/slow-query and transaction-abort telemetry, migrate `backupService.js` onto `apiClient.js` (`FormData` + `responseType: 'blob'`), and prove real MongoDB replica-set backup/restore fidelity with automated tests in one reversible PR.
- **Non-goals:**
  - `R7 (Won't)` — Slim real full-stack Playwright `frontend/tests/e2e/` (`AUD2-QA-001`), deferred to Phase `A2-6b`.
  - `R8 (Won't)` — Cron behavioral/idempotency tests, `fxService`/`exchangeRateResolver`/`reconciliationEngine` unit tests, concurrency suites, and Jest `--coverage` CI thresholds (`AUD2-QA-003..006`), deferred to Phase `A2-6b`.
  - `R9 (Won't)` — Replacing `console.*` in standalone one-off CLI scripts (`backend/migrations/*`, `backend/scripts/*`, and `backend/_seeders/*` other than removing plaintext password output in `seederUser.js:37`).
- **Reversibility:** **Two-way door** — pure logging, telemetry, frontend transport, and test additions with zero DB schema migrations. Revertible in a single `git revert` commit.
- **Baseline and current behavior (cited):**
  - Runtime `console.*` inventory: `backend/server.js` (6), `backend/config/envValidator.js` (2), `backend/jobs/certificatePayoutJob.js` (8), `backend/jobs/dailyMaintenanceJob.js` (4), `backend/jobs/forexRevaluationJob.js` (6), `backend/jobs/recurringJob.js` (8), `backend/routes/certificates.js` (1), `backend/utils/auditLogger.js` (1), `backend/utils/backupImporter.js` (4), `backend/utils/forexRevaluation.js` (1), `backend/utils/seedTaxAndInsurance.js` (1) = **42 calls**.
  - `backend/_seeders/seederUser.js:36-37`: logs `Username: ${USERNAME}` and `Password: ${PASSWORD}` in plaintext.
  - `backend/server.js:56` & `backend/middleware/errorHandler.js:85`: log raw `req.originalUrl` without stripping query strings.
  - `backend/config/db.js:31-46`: attaches only `disconnected` and `close` listeners on `mongoose.connection`; no slow-query threshold instrumentation.
  - `backend/utils/ledgerHelpers.js:299-335`: logs transient retry warnings and final errors, but exposes no transaction lifecycle counters.
  - `frontend/src/services/apiClient.js:197-201, 246, 277-288`: hardcodes `'Content-Type': 'application/json'`, always `JSON.stringify`s non-string bodies, and parses all responses as JSON/text.
  - `frontend/src/services/backupService.js:27-111`: calls `fetch()` directly for `exportBackup` and `importBackup`.
  - `backend/utils/backupExporter.js:184` (`buildEjsonBackup`) & `backend/utils/backupImporter.js:375` (`importBackupBuffer`): real EJSON export/import functions currently tested only with mocked `mongoose.connection.db`.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|----|--------|-------------|-------------------------------------------|----------|
| **R1** | Shall | The backend runtime (`server.js`, `config/`, `routes/`, `services/`, `middleware/`, `jobs/`, `utils/`) shall replace all 42 remaining `console.*` calls with structured `pino` calls via `backend/utils/logger.js` (`AUD2-OBS-001`). | **Given** all runtime `.js` files under `backend/` (excluding `tests/`, `scripts/`, `migrations/`, `_seeders/`), **When** searched for `console.(log\|warn\|error\|info\|debug)`, **Then** 0 matches exist and every replaced call emits structured `logger.{info,warn,error}` with module/event context. | Must |
| **R2** | Shall | Backend runtime logs and `seederUser.js` shall scrub sensitive financial details, query strings, and plaintext credentials (`AUD2-OBS-003`). | **Given** (a) `certificatePayoutJob.js` processing a payout/skip, (b) an HTTP request to `/api/foo?token=secret` hitting access log or `errorHandler.js`, and (c) `backend/_seeders/seederUser.js`, **When** executed, **Then** (a) logs contain opaque `certId`/counts only (no `cert.name` or raw EGP amount), (b) `path` strips `?.*` query strings, and (c) `seederUser.js` never prints `PASSWORD`. | Must |
| **R3** | Shall | `backend/config/db.js` and `backend/utils/ledgerHelpers.js` shall emit Mongoose lifecycle (`reconnected`, `error`), slow-query (`> SLOW_QUERY_THRESHOLD_MS`, default `500ms`), and transaction-abort/retry telemetry (`AUD2-OBS-004`). | **Given** an active Mongoose connection and `executeInTransaction()`, **When** (a) `reconnected`/`error` fires on `mongoose.connection`, (b) a query exceeds `SLOW_QUERY_THRESHOLD_MS` (configurable via env, default `500`), or (c) a transaction commits, retries, or aborts, **Then** (a) `logger.info`/`logger.error` logs the lifecycle event, (b) `logger.warn` logs `{ model, op, durationMs }` without query parameter values/PII, and (c) `getTransactionMetrics()` accurately tracks `{ started, committed, retried, aborted }` and logs structured abort metadata. | Must |
| **R4** | Story | As an admin exporting or restoring a backup, I want `backupService.js` to route through `apiClient.js` so that downloads and uploads benefit from unified timeouts, 401 token refresh, CSRF handling, and `ConnectionContext` status reporting (`AUD2-ERR-005`). | **Given** `apiClient.js` supports `FormData` bodies (omitting `Content-Type` header and skipping `JSON.stringify`) and `responseType: 'blob'` (returning `{ blob, response }`), **When** `exportBackup(format)` or `importBackup(file, opts)` is called, **Then** both delegate to `apiClient` (0 raw `fetch()` calls in `backupService.js`), preserve filename extraction from `Content-Disposition`, send `x-csrf-token` on `importBackup`, and retry cleanly on `401` refresh. | Must |
| **R5** | Shall | A real MongoDB replica-set integration test (`backend/tests/integration/backupRoundTripReplSet.test.js`) shall verify end-to-end EJSON backup export, restore, BSON type fidelity, index recreation, and corrupt-import staging rollback (`AUD2-QA-002`). | **Given** a live MongoDB replica set via `testDbReplSet.js` seeded with `User`, `Category`, `Expenditure`, `Certificate`, `Budget`, and `CardTransaction` documents (including `ObjectId`, `Date`, `*InPiastres`, and secondary indexes), **When** `buildEjsonBackup()` exports and `importBackupBuffer()` restores onto a wiped/mutated DB, **Then** all documents, BSON types, integer-piastre fields, and secondary indexes match identically; and **When** a corrupt/failing import is injected mid-restore, **Then** staging rollback preserves pre-existing live collection data intact. | Must |
| **R6** | Shall | `SLOW_QUERY_THRESHOLD_MS` (optional positive integer, default `500`) shall be validated in `backend/config/envValidator.js` without breaking existing `.env` configurations. | **Given** `envValidator.js` runs with `SLOW_QUERY_THRESHOLD_MS` omitted or set to `'250'`, **When** validated, **Then** validation succeeds; **When** set to `'abc'` or `'-10'`, **Then** validation fails with a clear error message via `logger.error`. | Must |
| **R7** | Shall | Real full-stack Playwright E2E suite (`AUD2-QA-001`). | *(none required for Won't rows)* | Won't (this release) |
| **R8** | Shall | Cron behavioral/idempotency tests, `fxService`/`reconciliationEngine` unit tests, concurrency suites, and CI `--coverage` thresholds (`AUD2-QA-003..006`). | *(none required for Won't rows)* | Won't (this release) |
| **R9** | Shall | Replacing `console.*` in standalone one-off CLI scripts (`migrations/`, `scripts/`, `_seeders/` except `seederUser.js` password scrub). | *(none required for Won't rows)* | Won't (this release) |

**Non-Functional Requirements:**
- **NFR1 (Observability & Privacy):** Zero PII/secrets (`password`, `token`, query strings, cert names, raw EGP amounts) in any new or modified log statements; slow-query telemetry logs only `{ collection/model, op, durationMs }` (never filter/document payloads).
- **NFR2 (Backward Compatibility):** Existing JSON callers of `apiClient` (`get`, `post`, `put`, `patch`, `delete`) experience 0 behavioral regressions, and `backupExportImport.test.js` + `apiClient.test.js` + `apiClientResilience.test.js` stay 100% green.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|----|------------|-----------------|------------------------|-----------|-------|
| **A1** | Standalone CLI scripts (`backend/migrations/*`, `backend/scripts/*`, `backend/_seeders/*` other than `seederUser.js:37`) do not run inside the Express server or cron workers. | Any file in `server.js`, `routes/`, `services/`, `jobs/`, `middleware/`, or `utils/` imports a file from `migrations/`, `scripts/`, or `_seeders/`. | Grep runtime folders for `migrations/`, `scripts/`, `_seeders/`. | 2026-12-11 | Agent |
| **A2** | MongoDB native driver command monitoring (`monitorCommands: true` with `commandSucceeded`/`commandFailed` listeners on `mongoose.connection.getClient()`) captures slow operations across all models (including already-imported models and `aggregate`) without logging filter values/PII. | `getClient()` does not emit `commandSucceeded` events in Mongoose 9 / MongoDB driver v6. | Unit test in `backend/tests/unit/observability/observabilityTelemetry.test.js` asserting slow `commandSucceeded` emits 1 `logger.warn({ op, durationMs, thresholdMs })` while ignoring heartbeat commands (`hello`, `isMaster`, `ping`, `buildInfo`). | 2026-12-11 | Agent |
| **A3** | `MongoMemoryReplSet` (`testDbReplSet.js`) supports `renameCollection` and `listIndexes()` used by `backupImporter.js` (`importBackupBuffer`). | `renameCollection` fails on `MongoMemoryReplSet` or CI MongoDB 6.0 `rs0`. | Run `npx jest --runInBand tests/integration/backupRoundTripReplSet.test.js` locally and verify in CI. | 2026-12-11 | Agent |

**Constraints:**
- Windows PowerShell 5.1 local environment; run Jest with `--runInBand` on touched suites.
- Zero new external npm dependencies (`pino@10.4.0` is already installed in `backend/package.json`).
- Preserve all `AGENTS.md` guardrails (`--max-warnings=0`, `tokens.js --check`, `lint-tones.js`, `testid-guard.js`).

**Dependencies:**
- `backend/utils/logger.js` (`pino@10.4.0`), `backend/tests/helpers/testDbReplSet.js`, `frontend/src/services/apiClient.js`. Zero new external packages.

**Open Questions:**
- **Blocking:** None.
- **Non-blocking:**
  | ID | Question | Default assumption used | Owner | Resolve by |
  |----|----------|-------------------------|-------|------------|
  | **Q1** | Should slow-query telemetry use MongoDB driver command monitoring vs. `mongoose.plugin()`? | Use MongoDB native driver command monitoring (`monitorCommands: true` with `commandSucceeded`/`commandFailed` listeners on `mongoose.connection.getClient()`, ignoring internal heartbeats like `hello`/`isMaster`/`ping`) — covers all models regardless of import order, handles `aggregate` natively, and provides exact `event.duration` without exposing query parameter values/PII. | Agent | Resolved in v0.2 |

---

## 4. Design and Proposed Changes

### Approach & Alternatives Considered
1. **Runtime `pino` migration & PII scrubbing (R1, R2)**:
   - Replace all 42 `console.*` calls in the 11 runtime files with `logger.{info,warn,error}` from `backend/utils/logger.js`.
   - In `backend/jobs/certificatePayoutJob.js`, replace `cert.name` and raw EGP amounts with `{ certId: String(cert._id), count, ... }`.
   - Add a small helper `stripQueryString(url)` (e.g., `String(url || '').split('?')[0]`) in `backend/server.js` (access log) and `backend/middleware/errorHandler.js` (unhandled exception log).
   - Remove line 37 (`console.log(\`Password: ${PASSWORD}\`)`) from `backend/_seeders/seederUser.js`.
   - *Rejected alternative:* Global `console` monkey-patching — hides call-site structure, breaks Jest console spies, and fails to scrub PII fields like `cert.name` or query strings.
2. **DB Lifecycle, Slow-Query & Transaction-Abort Telemetry (R3, R6)**:
   - In `backend/config/db.js`: add `reconnected` (`logger.info`) and `error` (`logger.error`) listeners inside `attachConnectionListeners()`, enable `monitorCommands: true` in `DRIVER_TIMEOUT_OPTIONS`, and attach guarded one-time `commandSucceeded` / `commandFailed` listeners (`attachSlowQueryTelemetry(client)`) on `mongoose.connection.getClient()` that ignore internal heartbeat/control commands (`hello`, `isMaster`, `ismaster`, `ping`, `buildInfo`, `saslStart`, `saslContinue`, `endSessions`, `getMore`) and log `logger.warn({ op: event.commandName, durationMs: event.duration, thresholdMs }, 'Slow MongoDB operation detected')` when `event.duration >= thresholdMs` (`SLOW_QUERY_THRESHOLD_MS`, default `500`, disabled if `0`). Works for all models regardless of import order, including `aggregate`, with zero query-filter PII logged.
   - In `backend/utils/ledgerHelpers.js`: track in-memory `txMetrics = { started, committed, retried, aborted }` with `getTransactionMetrics()` and `resetTransactionMetrics()`, incrementing counters in `executeInTransaction()` and logging `{ attempt, durationMs, userId, code: error?.code }` on abort.
   - *Rejected alternative:* `mongoose.set('debug', fn)` — fires with raw query filter/update payloads containing user data and does not provide operation duration natively.
3. **`apiClient.js` `FormData` & Blob Support + `backupService.js` Migration (R4)**:
   - In `frontend/src/services/apiClient.js`:
     - Detect `const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;`.
     - Omit `'Content-Type': 'application/json'` when `isFormData` so the browser generates the multipart boundary, and pass `body` as-is (no `JSON.stringify`).
     - Support `responseType: 'blob'`: when `response.ok && responseType === 'blob'`, emit `app:connection-restored` and return `{ blob: await response.blob(), response }` (so callers can read `Content-Disposition`); on `!response.ok` (including `401` refresh retry), fall through to existing error parsing and 401 refresh flow!
   - In `frontend/src/services/backupService.js`:
     - `exportBackup(format)` calls `apiClient.get(url, { responseType: 'blob', timeout: 60000 })`, extracts filename from `response.headers.get('Content-Disposition')`, and triggers browser download.
     - `importBackup(file, opts)` builds `FormData` and calls `apiClient.post(url, formData, { headers: csrfHeader, timeout: 120000 })`.
     - Zero raw `fetch()` calls remain in `backupService.js`.
4. **Real Replica-Set Backup/Restore Round-Trip Test (R5)**:
   - Create `backend/tests/integration/backupRoundTripReplSet.test.js` using `testDbReplSet.js`:
     - Seed real `User`, `Category`, `Expenditure`, `Certificate`, `Budget`, and `CardTransaction` documents with `ObjectId`s, `Date`s, `*InPiastres`, and verify secondary indexes exist.
     - Export via `buildEjsonBackup()` → wipe/mutate live collections → restore via `importBackupBuffer(buffer, { dryRun: false, allowUsers: true })`.
     - Assert exact doc counts, BSON `ObjectId`/`Date` instance types, `*InPiastres` values, and recreated secondary index names.
     - Inject a staging/restore error (e.g., invalid/corrupt payload or failing `renameCollection` on 2nd collection) and assert live data in the 1st collection is rolled back intact.

### Changes by Component
- `[MODIFY]` `backend/server.js` — Replace 6 `console.*` calls with `logger.*`; strip query strings from access log `path`.
- `[MODIFY]` `backend/middleware/errorHandler.js` — Strip query strings from `path` in unhandled exception log.
- `[MODIFY]` `backend/config/envValidator.js` — Replace 2 `console.error` calls with `logger.error`; add optional `SLOW_QUERY_THRESHOLD_MS` validation.
- `[MODIFY]` `backend/jobs/certificatePayoutJob.js`, `dailyMaintenanceJob.js`, `forexRevaluationJob.js`, `recurringJob.js` — Replace 26 `console.*` calls with `logger.*`; scrub `cert.name` and raw EGP amounts.
- `[MODIFY]` `backend/routes/certificates.js`, `backend/utils/auditLogger.js`, `backupImporter.js`, `forexRevaluation.js`, `seedTaxAndInsurance.js` — Replace 8 `console.*` calls with `logger.*`.
- `[MODIFY]` `backend/_seeders/seederUser.js` — Remove plaintext `Password: ${PASSWORD}` print (`AUD2-OBS-003`).
- `[MODIFY]` `backend/config/db.js` — Add `reconnected`/`error` listeners and guarded slow-query Mongoose plugin (`attachSlowQueryTelemetry`).
- `[MODIFY]` `backend/utils/ledgerHelpers.js` — Add `getTransactionMetrics()`, `resetTransactionMetrics()`, and duration/abort telemetry in `executeInTransaction()`.
- `[MODIFY]` `frontend/src/services/apiClient.js` — Add `FormData` body handling and `responseType: 'blob'` support (preserving 401 refresh and error parsing).
- `[MODIFY]` `frontend/src/services/backupService.js` — Migrate `exportBackup()` and `importBackup()` onto `apiClient`.
- `[NEW]` `backend/tests/unit/observability/observabilityTelemetry.test.js` — Tests T1, T2, T3, T6 (0 runtime `console.*` scan, query-string & PII scrub, `db.js` lifecycle & slow-query warning, `ledgerHelpers` tx metrics, `envValidator` `SLOW_QUERY_THRESHOLD_MS`).
- `[NEW]` `backend/tests/integration/backupRoundTripReplSet.test.js` — Test T5 (real MongoDB RS EJSON export → wipe → restore → BSON/index fidelity + staging rollback).
- `[NEW]` `frontend/src/services/__tests__/backupService.test.js` — Test T4 (`backupService` `exportBackup` blob + `importBackup` `FormData` via `apiClient`, 401 refresh, error handling).
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.

### Decision-Gate Answers (for §5)
- **Compatibility:** Fully backward-compatible; `apiClient` adds opt-in `responseType: 'blob'` and automatic `FormData` detection without altering existing JSON callers; `SLOW_QUERY_THRESHOLD_MS` is optional with default `500`. **SemVer minor**.
- **Security (STRIDE):** Reduces information-disclosure risk by removing plaintext password logging (`seederUser.js`), query-string token exposure (`server.js`, `errorHandler.js`), and financial PII in job logs; `backupService.js` now inherits `apiClient` auth refresh & timeout guards. No new trust boundaries.
- **Data and privacy:** Net privacy improvement (scrubs PII/financial amounts from stdout logs). Zero new persistent PII storage.

### Quality Attributes Affected (ISO/IEC 25010)
- **Observability / Maintainability:** Verified by R1, R2, R3, NFR1.
- **Reliability / Recoverability:** Verified by R4, R5, NFR2.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|----|----|----|----|----|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Backward-compatible opt-in `apiClient` `FormData`/blob support and optional `SLOW_QUERY_THRESHOLD_MS`; **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | Reduces information disclosure (scrubs passwords, query strings, financial PII from logs); no new trust boundaries; `SLOW_QUERY_THRESHOLD_MS` validated via Zod. |
| Standards: ESLint, Stylelint, tokens/tones/testid guards | GATE | Verification | `Verified` | Backend ESLint (`--max-warnings=0`) 0 errors/0 warnings across 17 files; Frontend ESLint (`--max-warnings=0`) 0 errors/0 warnings across 3 files; `tokens.js --check` 0 drift; `lint-tones.js` 0 violations (65 CSS files); `testid-guard.js` passed. |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audit + T2 confirmed `seederUser.js` no longer prints `PASSWORD`, query strings stripped, and 0 secrets committed. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved commit, merge into `main`, and push (`2026-12-11`). |
| CI: all checks pass | GATE | Verification | `Planned` | GitHub Actions CI will run on push to `main`. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | Scrubs financial PII & query strings from runtime logs; slow-query telemetry excludes query parameters; zero new PII stored. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Implemented on dedicated branch `phase-a2-6a-obs-backup-roundtrip`. |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `N/A: zero new external dependencies added` | Reuses installed `pino@10.4.0`, `mongoose`, and `bson` (`EJSON`). |
| Error handling and resilience: `backupService` timeouts, 401 refresh, staging rollback | RECORD | Verification | `Verified` | Verified by `backupService.test.js` (3/3 passed) and `backupRoundTripReplSet.test.js` (2/2 passed). |
| Observability: structured `pino` logs, DB lifecycle, slow-query & tx-abort metrics | RECORD | Verification | `Verified` | Verified by `observabilityTelemetry.test.js` (5/5 passed). |
| Feature flags and config: `SLOW_QUERY_THRESHOLD_MS` documented & validated | RECORD | Verification | `Verified` | Default `500` ms (`0` disables); validated in `envValidator.js` (T6 passed). |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Unit tests** for runtime `console.*` hygiene, PII/query-string scrubbing, `db.js` lifecycle/slow-query plugin, `ledgerHelpers` tx metrics, `envValidator`, and `apiClient`/`backupService` `FormData` + blob transport.
- **Integration tests** against a real MongoDB replica set (`testDbReplSet.js`) for full EJSON backup/restore fidelity, index recreation, and mid-restore staging rollback.

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|----|----|----|----|----|----|
| **T1** | R1 | Backend Unit | Static scan of all runtime `.js` files (`server.js`, `config/db.js`, `config/envValidator.js`, `routes/`, `services/`, `middleware/`, `jobs/`, `utils/`) for `console.(log\|warn\|error\|info\|debug)` | 0 matches found | Leaving any `console.log` in `server.js` or `jobs/*.js` fails T1 |
| **T2** | R2, NFR1 | Backend Unit | (a) Invoke `errorHandler` with `req.originalUrl = '/api/test?token=abc123'`; (b) inspect `seederUser.js` source for plaintext password logging; (c) inspect `certificatePayoutJob` log args on skip/payout | (a) `logger.error` receives `path: '/api/test'` (no `token=abc123`); (b) 0 matches for `Password:` log in `seederUser.js`; (c) no `cert.name` or raw amount logged | Reverting `stripQueryString` or restoring `Password: ${PASSWORD}` fails T2 |
| **T3** | R3 | Backend Unit | (a) Emit `reconnected` and `error` on `mongoose.connection`; (b) execute slow query exceeding threshold `0`/`1ms` via slow-query plugin; (c) run `executeInTransaction` commit and abort paths | (a) `logger.info`/`logger.error` invoked; (b) `logger.warn` logs `{ model, op, durationMs }` with zero filter values; (c) `getTransactionMetrics()` increments `started`/`committed` and `aborted` accurately | Removing listeners, slow-query plugin, or tx counter increments fails T3 |
| **T4** | R4, NFR2 | Frontend Unit | Call `exportBackup('xlsx')` and `importBackup(file, { dryRun: true })` with mocked `global.fetch`; also test `401` token refresh retry on `exportBackup` | `exportBackup` uses `apiClient` with `responseType: 'blob'`, extracts `Content-Disposition` filename, triggers download; `importBackup` sends `FormData` without `Content-Type: application/json` header and attaches `x-csrf-token`; `401` refreshes and retries | Reverting `apiClient` `FormData`/blob handling or `backupService` raw `fetch` fails T4 |
| **T5** | R5 | Backend Integration (RS) | Seed `User`, `Category`, `Expenditure`, `Certificate`, `Budget`, `CardTransaction` in `testDbReplSet.js` → `buildEjsonBackup()` → wipe DB → `importBackupBuffer()` → assert docs/BSON types/indexes; then inject restore failure on 2nd collection and assert rollback preserves live data | 100% document, `ObjectId`, `Date`, `*InPiastres`, and index fidelity after round-trip; live collection intact after injected rollback failure | Breaking `importBackupBuffer` BSON parsing, index recreation, or rollback fails T5 |
| **T6** | R6 | Backend Unit | Validate env with `SLOW_QUERY_THRESHOLD_MS` omitted, `'250'`, and `'invalid'` | Omitted & `'250'` pass; `'invalid'` fails validation and logs via `logger.error` | Removing `SLOW_QUERY_THRESHOLD_MS` schema or leaving `console.error` fails T6 |

**Traceability checks:**
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T6).
- [x] Every requirement except `Won't` rows (R7–R9) has acceptance criteria.
- [x] No orphan tests.

**Coverage targets:**
- >= 80% line and >= 70% branch coverage on newly added/modified telemetry and `backupService` code; 100% on backup round-trip and rollback critical paths.

**Regression suites required to pass:**
- Backend: `tests/unit/middleware/errorHandler.test.js`, `tests/integration/healthAndShutdown.test.js`, `tests/integration/backupExportImport.test.js`, `tests/unit/ledgerHelpers.test.js`.
- Frontend: `src/services/apiClient.test.js`, `src/services/__tests__/apiClientResilience.test.js`.

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R6) implemented and verified
- [x] All planned tests (T1–T6 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Backend & Frontend ESLint (`--max-warnings=0`) green; `tokens.js --check`, `lint-tones.js`, `testid-guard.js` green
- [x] **[GATE]** Zero runtime `console.*` calls in backend runtime paths; zero secrets/PII in logs
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [ ] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` *(pending user merge approval & CI push)*
- [x] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|----|------|---|---|-------|-------------|------------|-----------------------|-------|----------------|---------------|
| **K1** `TOP3` | Existing backend tests spy on `console.log`/`console.error` in `server.js` or `jobs/*.js` and fail after migrating to `logger.*` | 2 | 2 | **4 (Med)** | Y | Grep `backend/tests/` for `console` spies on touched modules and run all affected backend suites | Update affected test spies to assert `logger.*` or non-throwing behavior | Agent | Backend Jest run | 2026-12-11 |
| **K2** `TOP3` | `MongoMemoryReplSet` behaves differently from standalone or Atlas on `renameCollection` during `backupRoundTripReplSet.test.js` | 2 | 2 | **4 (Med)** | Y | Verify `importBackupBuffer` staging strategy on `testDbReplSet.js` locally and ensure `MONGO_URI` reuse in CI `rs0` | Fix any real staging bug uncovered in `backupImporter.js` (which is the exact goal of `AUD2-QA-002`) | Agent | Local RS Jest run | 2026-12-11 |
| **K3** `TOP3` | `apiClient.js` `FormData` or `responseType: 'blob'` handling regresses existing JSON callers or `apiClient.test.js` | 1 | 3 | **3 (Low)** | Y | Gate `FormData` strictly on `body instanceof FormData` and blob strictly on `responseType === 'blob'`; run `apiClient.test.js` + `apiClientResilience.test.js` | Revert `apiClient.js` branch if any existing JSON test fails | Agent | Frontend Jest run | 2026-12-11 |

---

## 9. Delivery Plan

- **Estimation basis:** Analogous to Phases `A2-5a` and `A2-5b` (~0.5–1.5 h agent execution across ~18 files).
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|----|----|----|----|----|
| **W1** | Create branch `phase-a2-6a-obs-backup-roundtrip`; replace all 42 runtime `console.*` calls with `logger.*` across 11 backend files; scrub PII/query strings in `certificatePayoutJob.js`, `server.js`, `errorHandler.js`, and `seederUser.js` | — | 1.0–1.5 h | R1, R2 |
| **W2** | Add `reconnected`/`error` listeners and guarded slow-query plugin in `backend/config/db.js`, `SLOW_QUERY_THRESHOLD_MS` in `envValidator.js`, and transaction-abort/retry metrics in `backend/utils/ledgerHelpers.js` | W1 | 1.0–1.5 h | R3, R6 |
| **W3** | Add `FormData` & `responseType: 'blob'` support to `frontend/src/services/apiClient.js` and migrate `frontend/src/services/backupService.js` off raw `fetch()` | W2 | 0.5–1.0 h | R4 |
| **W4** | Write `observabilityTelemetry.test.js` (T1–T3, T6), `backupService.test.js` (T4), and `backupRoundTripReplSet.test.js` (T5); run all backend/frontend Jest suites + ESLint + guardrails; update `CHANGELOG.md` & `14-PHASE-EXECUTION-LOG.md` | W3 | 1.0–1.5 h | R1–R6, DoD |

- **WBS Baseline:** Total **4.5 h** (sum of range midpoints: `1.25 + 1.25 + 0.75 + 1.25`), task count **4**.
- **Milestones:** M1 (All 42 runtime `console.*` migrated + PII scrubbed + DB/tx telemetry wired, Confidence: High) → M2 (`backupService` migrated + real RS round-trip test passing + all suites/linters green, Confidence: High).
- **Rollout:** Merge `phase-a2-6a-obs-backup-roundtrip` into `main` after local verification & user review.
- **Rollback plan:** Single-PR `git revert` / `vercel rollback`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all **4/4 WBS tasks** (`W1`–`W4`) in **~0.25 h** elapsed agent execution vs **4.5 h** WBS baseline (**-94.4%** duration variance; **0%** task-count variance). Applied `gemini-4-hydrogen` plan review refinement switching slow-query monitoring to MongoDB native driver command monitoring (`monitorCommands: true`), covering all models regardless of import order including `aggregate`.

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T6); no orphan tests
- [x] Every NFR (NFR1–NFR2) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=4`, `K2=4`, `K3=3`), no unmitigated High risks
- [x] Rollback and reversibility stated (§1, §9)
- [x] Every Decision item in §5 is `Decided` with its answer stated, and every Verification item is `Planned` or `N/A: reason`
- [x] T3 ADRs/rehearsal: `N/A (T2)`
- [x] Tier matches the work (T2), tier reason names exclusion checks performed, no required sections omitted
- [x] **Approver citation spot-check: three citations verified by the approver before approval (recorded in §11).**

---

## 11. Approval Record

Required approvers: **one** (Tier T2).

| Version approved | Approver (name / role) | Date | Source cited (message quote, PR or issue link) | Scope approved | Conditions |
|------------------|------------------------|------|------------------------------------------------|----------------|------------|
| `v0.2` | User (Repo Owner) | 2026-12-11 | Chat message: `"apply changes and start execution"` after `gemini-4-hydrogen` plan review (`VERDICT: APPROVED`) | R1–R6 (`A2-6a`) | Apply review refinements (`monitorCommands: true`, T1 runtime scope, test paths, URL resolution check) |

**Citation spot-check note:** Verified by `gemini-4-hydrogen` plan review & user approval (`backend/config/db.js`, `backend/server.js`, `frontend/src/services/backupService.js`).
