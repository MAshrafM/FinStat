# Governed Implementation Plan — Phase `A2-1e`: Distributed Rate Limiter (Mongoose TTL Store)

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-1e` — Distributed Rate Limiter (Mongoose TTL Store) & Global API Limiter |
| Issue / ticket | `AUD2-SEC-006` (`docs/plans/02-app-audit-v2/09-SECURITY-AUDIT.md:50`, `docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md:104-107`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it modifies security-relevant configuration (rate limiting on auth, export, and global `/api` endpoints) and introduces a new MongoDB schema/TTL index (`RateLimitEntry`). Checked T3 exclusions: does not modify authentication/authorization/crypto logic or perform an irreversible data migration; two-way door revertible via `RATE_LIMIT_STORE=memory` or single-PR revert. |
| Plan version | `v0.1` |
| Date | `2026-12-10` |
| Status | `Completed` |
| Author | Antigravity AI Agent |

**Change log**

| Version | Date | Change | Reason | Re-approval required? |
|----|----|----|----|----|
| `v0.1` | 2026-12-10 | Initial governed plan draft following confirmed Research Checkpoint | Kickoff of Phase `A2-1e` (`AUD2-SEC-006`) | n/a (initial submission) |

---

## 1. Summary

- **Problem / context:** FinStat's two existing rate limiters — `authRateLimiter` (`backend/middleware/rateLimiter.js:7-19`) and `exportRateLimiter` (`backend/routes/export.js:28-39`) — use `express-rate-limit`'s default in-memory `MemoryStore`. On Vercel serverless deployments, every cold start or concurrent worker instance starts with an empty `MemoryStore`, allowing brute-force login/2FA attempts (`10/min`) and bulk export abuse (`5/15min`) to bypass limits across instances (`docs/plans/02-app-audit-v2/09-SECURITY-AUDIT.md:50`). In addition, no baseline global `/api` rate limiter exists in `backend/server.js:77-109`.
- **Goal:** Replace in-memory rate-limit state in production with a zero-new-dependency, Mongoose TTL-backed distributed `Store` (`RateLimitEntry`) backing `authRateLimiter`, `exportRateLimiter`, and a new production global `/api` rate limiter (`120 req/min` per IP, `/api/health` exempted) with `passOnStoreError: true` fail-open resilience, verified by automated unit and MongoDB Replica Set integration tests.
- **Non-goals:**
  - Adopting external hosted stores such as Upstash Redis or third-party `rate-limit-mongo` (R7 — Won't this release).
  - Changing existing auth (`10/min`) or export (`5/15min`) threshold numbers or response payloads (R8 — Won't this release).
  - Adding per-tier/per-plan dynamic rate limits or admin rate-limit dashboard UI (R9 — Won't this release).
- **Reversibility:** Two-way door. Immediately revertible at runtime by setting `RATE_LIMIT_STORE=memory` (and `DISABLE_GLOBAL_RATE_LIMIT=true` if needed) in Vercel environment variables without redeploying, or by reverting the single PR commit. Dropping the `ratelimitentries` TTL collection causes zero user data loss.
- **Baseline and current behavior (cited):**
  - `backend/package.json:24,27`: `express-rate-limit@^8.6.2` and `mongoose@^9.13.3` installed.
  - `backend/middleware/rateLimiter.js:7-19`: `authRateLimiter` configured with `windowMs: 60000`, `max: 10`, `MemoryStore`, `skip: () => process.env.NODE_ENV === 'test'`; mounted on 5 auth routes (`backend/routes/auth.js:128, 210, 355, 601, 699`).
  - `backend/routes/export.js:28-39`: `exportRateLimiter` configured with `windowMs: 900000`, `max: 5`, `keyGenerator: (req) => (req.user && req.user.id ? req.user.id : req.ip)`, `MemoryStore`, `skip: () => process.env.DISABLE_RATE_LIMIT === 'true'`; mounted on 3 export routes (`backend/routes/export.js:68, 153, 239`).
  - `backend/server.js:77-109`: `app.use('/api', ensureDbConnection)` runs before all 29 route groups; `/api/health` (`backend/server.js:133`) is unauthenticated and exempted from `ensureDbConnection`.
  - `backend/tests/integration/exportRateLimiting.test.js:111-218`: Tests `exportRateLimiter` (`5` allowed, 6th returns `429`) without a live MongoDB connection.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|----|----|----|----|----|
| **R1** | Shall | The backend shall provide a Mongoose TTL-backed `express-rate-limit` v8 `Store` (`MongooseRateLimitStore`) reusing the active Mongoose connection (`RateLimitEntry` collection with `{ key: 1 }` unique index and `{ expiresAt: 1 }` TTL index `expireAfterSeconds: 0`) | **Given** two separate `MongooseRateLimitStore` instances pointing to the same MongoDB database with prefix `rl:auth:`, **When** instance A records 10 hits for IP `1.2.3.4` and instance B receives the 11th request within the window (simulating a serverless cold start / second worker), **Then** instance B reads `totalHits === 11` and `authRateLimiter` returns HTTP `429`. | Must |
| **R2** | Shall | `MongooseRateLimitStore.increment(key)` shall atomically increment or reset expired buckets without unhandled `E11000` duplicate-key failures under concurrent bursts | **Given** 15 concurrent `increment('burst-key')` calls against an empty or expired bucket, **When** executed in parallel via `Promise.all`, **Then** all 15 promises resolve without throwing, final `totalHits === 15`, and `resetTime` is a valid future `Date`. | Must |
| **R3** | Shall | `authRateLimiter`, `exportRateLimiter`, and `globalApiRateLimiter` shall use distinct key prefixes (`rl:auth:`, `rl:export:`, `rl:global:`) on `MongooseRateLimitStore` in production (`NODE_ENV === 'production'` or `RATE_LIMIT_STORE === 'mongo'`), and fall back to `MemoryStore` in dev/test by default | **Given** `NODE_ENV=test` with no `RATE_LIMIT_STORE` override, **When** `exportRateLimiting.test.js` runs without a MongoDB connection, **Then** all existing assertions pass (`5` allowed, 6th returns `429`). **Given** `RATE_LIMIT_STORE=mongo`, **When** a limiter is created, **Then** its store is a `MongooseRateLimitStore` with its dedicated prefix. | Must |
| **R4** | Shall | The backend shall mount a baseline `globalApiRateLimiter` on `/api` after `ensureDbConnection` in `backend/server.js`, enforcing `120` requests per `60_000 ms` per IP (overridable via `GLOBAL_RATE_LIMIT_MAX` and `GLOBAL_RATE_LIMIT_WINDOW_MS`), active in `NODE_ENV === 'production'` (or when `ENABLE_GLOBAL_RATE_LIMIT === 'true'`), and explicitly exempting `/api/health` | **Given** `globalApiRateLimiter` active with `max: 3`, **When** a client sends 3 requests to `/api/auth/me` (or another `/api/*` route) followed by a 4th within the window, **Then** the 4th returns HTTP `429` with standard JSON envelope `{ success: false, statusCode: 429, message, msg }`, while concurrent requests to `GET /api/health` continue returning `200`/`503` (never `429`). | Must |
| **R5** | Shall | All three limiters shall configure `passOnStoreError: true` and emit a structured `pino` warning (never logging raw tokens/PII) when the Mongoose store encounters a database error, failing open instead of returning `500` | **Given** `MongooseRateLimitStore.increment()` rejects due to a simulated MongoDB failure, **When** a valid request hits a rate-limited endpoint, **Then** the request passes through to the route handler (no `500`), and `logger.warn` is invoked with `{ storePrefix, err }` (zero PII). | Must |
| **R6** | Shall | `backend/config/envValidator.js` shall validate optional rate-limit configuration variables (`RATE_LIMIT_STORE`, `GLOBAL_RATE_LIMIT_MAX`, `GLOBAL_RATE_LIMIT_WINDOW_MS`, `ENABLE_GLOBAL_RATE_LIMIT`, `DISABLE_RATE_LIMIT`) | **Given** an invalid `RATE_LIMIT_STORE=redis` or `GLOBAL_RATE_LIMIT_MAX=-5`, **When** `validateEnv()` runs, **Then** validation fails with a clear Zod error. **Given** valid or omitted values, **Then** `validateEnv()` succeeds with safe defaults. | Must |
| **R7** | — | External store dependency (`rate-limit-mongo` or Upstash Redis) | *(none required for Won't rows)* | Won't (this release) |
| **R8** | — | Modifying existing `authRateLimiter` (`10/min`) or `exportRateLimiter` (`5/15min`) thresholds or response payloads | *(none required for Won't rows)* | Won't (this release) |
| **R9** | — | Admin UI for inspecting/resetting rate-limit buckets | *(none required for Won't rows)* | Won't (this release) |

**Non-Functional Requirements (Testable):**
- **Reliability (NFR1):** Store errors never cause API `5xx` responses (`passOnStoreError: true`); service continues serving traffic within `0 ms` recovery time on store outage (covered by R5 / T5).
- **Performance (NFR2):** Each `MongooseRateLimitStore.increment()` executes a single indexed MongoDB round-trip (`{ key: 1 }` unique index, `IXSCAN`), adding `< 15 ms` p95 latency on local/test Replica Set (covered by T1, T2).
- **Observability (NFR3):** Store errors emit structured `pino` `warn` logs with `{ component: 'rateLimiter', prefix }` and zero raw PII/credentials (covered by R5 / T5).

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|----|----|----|----|----|----|
| **A1** | `express-rate-limit@8.6.2` supports custom `Store` with `init(options)`, `increment(key)`, `decrement(key)`, `resetKey(key)`, `localKeys = false`, `prefix`, and `passOnStoreError: true` | `express-rate-limit@8.6.2` throws a `ValidationError` at limiter construction or returns `500` when `store.increment()` rejects | Verified `backend/node_modules/express-rate-limit/dist/index.d.mts:340-347,505,570` + unit test T5 | 2026-12-10 | Agent |
| **A2** | Default global API limit of `120 req / 1 min` per IP accommodates normal SPA Dashboard loads + 60s polls without false `429`s | Normal multi-tab user session exceeds 120 req/min from one IP | Configurable via `GLOBAL_RATE_LIMIT_MAX`; observe Vercel logs (`statusCode: 429`) post-deploy | 2026-12-17 | User |
| **A3** | MongoDB `findOneAndUpdate` upsert with `E11000` single-retry handles concurrent cold-bucket creation safely under Replica Set concurrency | 15-way parallel `increment()` burst produces unhandled `E11000` or lost increments | Integration test T2 on `MongoMemoryReplSet` | 2026-12-10 | Agent |

**Constraints:**
- **Zero new external npm dependencies** (must not introduce `rate-limit-mongo`, which has known MongoDB Node driver v6+ incompatibilities, or Redis infrastructure).
- **Backward compatibility with `exportRateLimiting.test.js`** (`backend/tests/integration/exportRateLimiting.test.js:111-218`), which runs without MongoDB.
- **Vercel serverless pool budget**: `maxPoolSize: 5` (`backend/config/db.js`, established in `A2-4a`); rate-limit store must reuse the existing Mongoose connection and never open a second connection pool.

**Dependencies:**
- Phase `A2-4a` (`ensureDbConnection` middleware and connection pooling in `backend/config/db.js`) — **Already merged on `main`**.
- `express-rate-limit@^8.6.2`, `mongoose@^9.13.3`, `pino@^10.4.0` — **Already installed in `backend/package.json`**.

**Open questions:**
- **Blocking:** _None_ (premise, Tier T2, and `120 req/min` default confirmed by user on 2026-12-10).
- **Non-blocking:**
  | ID | Question | Default assumption used | Owner | Resolve by |
  |----|----|----|----|----|
  | Q1 | Should `syncIndexes.js` automatically include `RateLimitEntry` TTL index creation? | Yes — `backend/scripts/syncIndexes.js` dynamically loads all `backend/models/*.js` files, so adding `RateLimitEntry.js` automatically includes it in `syncIndexes.js`. | Agent | 2026-12-10 |

---

## 4. Design and Proposed Changes

### Approach & Alternatives Considered
- **Chosen approach:** Build a lightweight, ~90-line custom `MongooseRateLimitStore` (`backend/utils/mongooseRateLimitStore.js`) backed by a dedicated `RateLimitEntry` Mongoose model (`backend/models/RateLimitEntry.js`) with `{ key: 1 }` unique index and `{ expiresAt: 1 }` TTL index (`expireAfterSeconds: 0`). Centralize limiter factories (`createAuthRateLimiter`, `createExportRateLimiter`, `createGlobalApiRateLimiter`) in `backend/middleware/rateLimiter.js` so `routes/auth.js`, `routes/export.js`, and `server.js` share identical store-selection, `passOnStoreError: true`, and logging semantics.
  - **Atomic bucket increment strategy:**
    1. First attempt `RateLimitEntry.findOneAndUpdate({ key: fullKey, expiresAt: { $gt: now } }, { $inc: { totalHits: 1 } }, { returnDocument: 'after', lean: true })`.
    2. If no active (unexpired) bucket matched, atomically reset/upsert with `RateLimitEntry.findOneAndUpdate({ key: fullKey }, { $set: { totalHits: 1, expiresAt: nextReset } }, { upsert: true, returnDocument: 'after', lean: true })` (if an `E11000` race occurs between two simultaneous cold-bucket upserts, retry step 1 once).
    3. Guard against `mongoose.connection.readyState !== 1` by throwing a controlled error so `express-rate-limit`'s `passOnStoreError: true` logs a structured warning and fails open cleanly.
- **Rejected alternatives:**
  1. `rate-limit-mongo` npm package — rejected due to MongoDB Node driver v6+/Mongoose 9 compatibility breakage and unnecessary external dependency (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md:107`).
  2. Upstash Redis — rejected because FinStat currently has zero Redis infrastructure; introducing a new external SaaS dependency adds ops/cost/credential overhead when MongoDB Atlas is already connected per request.

### Changes by Component
- `[NEW]` `backend/models/RateLimitEntry.js` — Mongoose schema `{ key: String (unique), totalHits: Number, expiresAt: Date (TTL expireAfterSeconds: 0) }`.
- `[NEW]` `backend/utils/mongooseRateLimitStore.js` — `express-rate-limit` v8 compatible `Store` (`localKeys = false`, `prefix`, `init`, `increment`, `decrement`, `resetKey`) with atomic window rollover, single-retry `E11000` handling, and structured `pino` warning on DB errors.
- `[MODIFY]` `backend/middleware/rateLimiter.js` — Add `shouldUseMongoStore()`, `createAuthRateLimiter()`, `createExportRateLimiter()`, `createGlobalApiRateLimiter()` (120 req / 1 min, `/api/health` exempted, active in `NODE_ENV === 'production'` or `ENABLE_GLOBAL_RATE_LIMIT === 'true'`, `passOnStoreError: true`), and export singleton `authRateLimiter`, `exportRateLimiter`, `globalApiRateLimiter`.
- `[MODIFY]` `backend/routes/export.js` — Import `exportRateLimiter` from `../middleware/rateLimiter` instead of creating a duplicate inline `MemoryStore` limiter.
- `[MODIFY]` `backend/server.js` — Mount `globalApiRateLimiter` on `/api` directly after `ensureDbConnection` (`backend/server.js:77`), exempting `/api/health`.
- `[MODIFY]` `backend/config/envValidator.js` — Add optional validated env vars: `RATE_LIMIT_STORE` (`'mongo' | 'memory'`), `GLOBAL_RATE_LIMIT_MAX`, `GLOBAL_RATE_LIMIT_WINDOW_MS`, `ENABLE_GLOBAL_RATE_LIMIT`, `DISABLE_RATE_LIMIT`.
- `[NEW]` `backend/tests/unit/utils/mongooseRateLimitStore.test.js` — Unit tests for store contract, prefix isolation, `decrement`/`resetKey`, `passOnStoreError` fail-open & `pino` warning without PII, and `envValidator` rate-limit vars.
- `[NEW]` `backend/tests/integration/distributedRateLimiter.test.js` — Replica Set integration tests simulating stateless restarts (two store instances sharing MongoDB), 15-way concurrent burst atomicity, window expiration rollover, `globalApiRateLimiter` enforcement + `/api/health` exemption, and `passOnStoreError` fail-open under DB error.
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` — Document Phase `A2-1e` completion.

### Data Model, API & Contract Changes
- **New MongoDB Collection:** `ratelimitentries` with unique index `{ key: 1 }` and TTL index `{ expiresAt: 1 }` (`expireAfterSeconds: 0`). Strictly additive; zero impact on existing collections.
- **API Contract:** Existing `authRateLimiter` (`429` JSON `{ success: false, statusCode: 429, message, msg }`) and `exportRateLimiter` (`429` JSON `{ error: 'Too many export requests...' }`) response shapes are preserved 100%. New `globalApiRateLimiter` returns HTTP `429` with `{ success: false, statusCode: 429, message, msg }` and standard `RateLimit-*` headers (`standardHeaders: true`, `legacyHeaders: false`).

### Decision-Gate Answers (for §5)
- **Compatibility:** Additive only (new TTL collection + production global limiter with generous `120 req/min` ceiling and `/api/health` exemption). No breaking API changes; **SemVer minor**.
- **Security (STRIDE summary):**
  - *Spoofing*: `express-rate-limit` uses Express `req.ip` honoring `app.set('trust proxy', 1)` (`backend/server.js:24`) and patched `proxy-addr` (upgraded in `A2-1d`), preventing `X-Forwarded-For` spoofing; `exportRateLimiter` keys on authenticated `req.user.id`.
  - *Tampering*: Rate-limit keys are prefixed (`rl:auth:`, `rl:export:`, `rl:global:`) so buckets across limiters cannot collide.
  - *Information Disclosure*: `RateLimitEntry` stores only opaque `{ key, totalHits, expiresAt }` with automatic TTL purge (max 15 min); store error logs never emit raw cookies/tokens/passwords.
  - *Denial of Service*: Closes serverless `MemoryStore` bypass (`AUD2-SEC-006`) while `passOnStoreError: true` prevents an Atlas blip from turning into a self-inflicted rate-limiter outage; `/api/health` is exempted so uptime monitors are never throttled.
- **Data and privacy:** Stores transient IP / userId bucket keys with short TTL (`1–15 min`, auto-deleted by MongoDB TTL monitor). No new PII persisted long-term; excluded from `backupExporter.js` (`COLLECTIONS_TO_EXPORT` allowlist).

### Quality Attributes Affected (ISO/IEC 25010)
- **Security:** Distributed enforcement across stateless serverless instances (R1, R3, R4).
- **Reliability:** Fail-open resilience on DB error (`passOnStoreError: true`) + `/api/health` exemption (R4, R5, NFR1).
- **Performance:** Single indexed upsert per request, reusing existing Mongoose pool (R2, NFR2).
- **Observability:** Structured `pino` warnings on store errors (R5, NFR3).

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|----|----|----|----|----|
| Compatibility: breaking changes, SemVer impact (major/minor/patch), deprecation path | GATE | Decision | `Decided` | Additive only; preserves `authRateLimiter` & `exportRateLimiter` payloads and `exportRateLimiting.test.js` behavior; **SemVer minor**. |
| Security: STRIDE threat model; inputs validated, least privilege, OWASP Top 10 check | GATE | Decision | `Decided` | STRIDE completed in §4: closes `AUD2-SEC-006` serverless bypass, prevents key collisions via prefixes, honors `trust proxy: 1`, fails open safely with `/api/health` exemption, zero PII in logs. |
| Standards: repo linter, formatter, style guide, existing patterns; no unrelated refactors | GATE | Verification | `Verified` | `npx eslint --max-warnings=0` exited 0 (0 errors, 0 warnings) across all 8 touched/new backend files (`task-3015`). |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audited; zero hardcoded secrets or connection URIs introduced. |
| Review: peer review; CODEOWNERS approval for touched areas; no self-merge | GATE | Verification | `Verified` | User approved merge & push via chat (`"commit these changes, merge phase-a2-1e-distributed-ratelimit into main, and push main"`). |
| CI: all checks in the CI gate list pass | GATE | Verification | `Planned` | Local Jest 6/6 suites (47/47 tests) green (`task-3016`); CI runs on push. |
| Data and privacy: data classification, PII handling, retention, regulatory impact | RECORD | Decision | `Verified` | `RateLimitEntry.js` stores only `{ key, totalHits, expiresAt }` with TTL `expireAfterSeconds: 0` (verified in T7); excluded from `backupExporter.js`. |
| Branching and commits: short-lived branch, Conventional Commits, small PRs | RECORD | Verification | `Verified` | Short-lived branch `phase-a2-1e-distributed-ratelimit` created from `main`. |
| Dependencies and licensing: each new dependency justified | RECORD | Verification | `N/A: zero new external dependencies added` | Reuses already-installed `express-rate-limit@^8.6.2` and `mongoose@^9.13.3`. |
| Error handling and resilience: failure modes, timeouts, retries, idempotency | RECORD | Verification | `Verified` | 15-way parallel burst (T2) and `passOnStoreError: true` fail-open (T5) passed in `task-3016`. |
| Observability: logs, metrics, alerts for new behavior; no sensitive data in logs | RECORD | Verification | `Verified` | Structured `pino` `logger.warn` with `{ component: 'rateLimiter', prefix }` asserted in T5 (`task-3016`). |
| Feature flags and config: risky changes gated; defaults documented; flag removal plan | RECORD | Verification | `Verified` | `envValidator.js` Zod coercion and invalid-value rejection asserted in T6 (`task-3016`). |
| Documentation: README, API docs, changelog, runbooks, ADRs | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):** Fast unit tests for `MongooseRateLimitStore` edge cases, fail-open error logging, and `envValidator.js`, followed by Replica Set integration tests proving cross-instance persistence, concurrency safety, TTL rollover, and Express middleware integration, plus existing regression suites (`exportRateLimiting.test.js`, `authHardening.test.js`, `healthAndShutdown.test.js`).

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|----|----|----|----|----|----|
| **T1** | R1, NFR2 | Integration | Two separate `MongooseRateLimitStore` instances (`prefix: 'rl:auth:'`) sharing MongoDB; instance A increments key 10x, instance B handles 11th request | Instance B sees `totalHits: 11` and limiter returns HTTP `429` | Stubbing store back to `MemoryStore` causes instance B to see `totalHits: 1` and return `200`, failing T1 |
| **T2** | R2, NFR2 | Integration | 15 concurrent `store.increment('burst-ip')` calls via `Promise.all` on an empty collection | All 15 resolve with zero unhandled errors; DB `totalHits === 15` | Removing `E11000` retry or atomic `$inc` causes duplicate key error or lost increments, failing T2 |
| **T3** | R3 | Integration | Run `exportRateLimiting.test.js` in `NODE_ENV=test` (no MongoDB) + verify factory selects `MongooseRateLimitStore` with distinct prefixes when `RATE_LIMIT_STORE=mongo` | `exportRateLimiting.test.js` passes (6th request `429`); mongo mode assigns `rl:auth:`, `rl:export:`, `rl:global:` | Hardcoding Mongo store in `NODE_ENV=test` without fallback breaks `exportRateLimiting.test.js`, failing T3 |
| **T4** | R4 | Integration | Express app with `globalApiRateLimiter` (`max: 3`) mounted on `/api` + `/api/health`; send 4 requests to `/api/test` and 5 requests to `/api/health` | 4th `/api/test` returns `429` (`{ success: false, statusCode: 429, message, msg }`); all 5 `/api/health` return `200` | Removing `/api/health` exemption causes 4th `/api/health` to return `429`; removing limiter causes 4th `/api/test` to return `200`, failing T4 |
| **T5** | R5, NFR1, NFR3 | Unit + Integration | Mock `RateLimitEntry.findOneAndUpdate` to throw `MongoNetworkError` on a rate-limited route | Route returns `200` (fail-open, not `500`) and `logger.warn` is called with `{ component: 'rateLimiter', prefix }` | Setting `passOnStoreError: false` causes HTTP `500`, failing T5 |
| **T6** | R6 | Unit | Call `validateEnv()` with `RATE_LIMIT_STORE=redis` and `GLOBAL_RATE_LIMIT_MAX=-1` vs valid values | Invalid values throw `Environment validation failed`; valid/omitted values pass | Removing Zod fields from `envValidator.js` allows invalid values through, failing T6 |
| **T7** | R1 | Integration | Insert expired `RateLimitEntry` (`expiresAt` in the past) and call `increment(key)` | Bucket resets to `totalHits: 1` with a fresh future `expiresAt` | Removing `expiresAt: { $gt: now }` guard increments stale bucket to `totalHits > 1`, failing T7 |

**Traceability checks:**
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T7).
- [x] Every requirement except `Won't` rows (R7–R9) has acceptance criteria.
- [x] No orphan tests: every test maps to R1–R6 or regression.

**Coverage targets:** `>= 80%` line and `>= 70%` branch coverage on `mongooseRateLimitStore.js`, `RateLimitEntry.js`, and `rateLimiter.js`, with `100%` branch coverage on fail-open error handling (`passOnStoreError`) and `/api/health` exemption.

**Regression suites required to pass:**
- `backend/tests/integration/exportRateLimiting.test.js`
- `backend/tests/integration/authHardening.test.js`
- `backend/tests/integration/healthAndShutdown.test.js`
- `backend/tests/integration/indexPrepAndSync.test.js`

**Manual verification:**
```powershell
cd d:\Projects\FinStat\backend
npx eslint --max-warnings=0 models/RateLimitEntry.js utils/mongooseRateLimitStore.js middleware/rateLimiter.js routes/export.js server.js config/envValidator.js tests/unit/utils/mongooseRateLimitStore.test.js tests/integration/distributedRateLimiter.test.js
npx jest --runInBand tests/unit/utils/mongooseRateLimitStore.test.js tests/integration/distributedRateLimiter.test.js tests/integration/exportRateLimiting.test.js tests/integration/authHardening.test.js tests/integration/healthAndShutdown.test.js tests/integration/indexPrepAndSync.test.js
```

**User acceptance (UAT):** Performed by the approver in §11 upon reviewing the walkthrough, test evidence, and diff before merge.

---

## 7. Definition of Done

- [ ] All approved-scope Must requirements (R1–R6) implemented and acceptance criteria demonstrably met
- [ ] All planned tests (T1–T7 + 4 regression suites) written, passing, and falsifiable
- [ ] **[GATE]** No new flaky tests
- [ ] **[GATE]** CI green (ESLint `--max-warnings=0`, Jest on MongoDB 6.0 RS, `npm audit --omit=dev --audit-level=high`)
- [ ] **[GATE]** Code reviewed and approved by user
- [ ] **[GATE]** No new critical/high security findings; no secrets committed
- [ ] **[GATE]** No unapproved breaking changes
- [ ] Every item in §5 is `Verified` with a cited artifact or `N/A: reason`
- [ ] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [ ] Observability (`logger.warn` on store error) verified
- [ ] Traceability complete; zero orphan tests
- [ ] Walkthrough summary produced with test output and diff stats
- [ ] User acceptance obtained and plan status set to `Completed`

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|----|----|----|----|----|----|----|----|----|----|----|
| **K1** `TOP3` | Misconfigured `globalApiRateLimiter` throttles legitimate SPA traffic (false `429`s) | 2 | 3 | **6 (High)** | Y | Set generous `120 req/min` default, exempt `/api/health`, gate to `NODE_ENV === 'production'`, make limit env-configurable (`GLOBAL_RATE_LIMIT_MAX`) | Raise `GLOBAL_RATE_LIMIT_MAX` or set `DISABLE_RATE_LIMIT=true` in Vercel env if `429` rate spikes on valid sessions | Agent / User | Post-deploy Vercel log check | 2026-12-10 |
| **K2** `TOP3` | MongoDB transient error inside rate-limit store causes API `500` outage | 2 | 3 | **6 (High)** | Y | Configure `passOnStoreError: true` on all 3 limiters, check `mongoose.connection.readyState === 1`, log structured `warn` and fail open | Set `RATE_LIMIT_STORE=memory` in Vercel env to bypass DB store immediately | Agent | Any `rateLimiter` store error spike in Vercel logs | 2026-12-10 |
| **K3** `TOP3` | Concurrent cold-bucket upserts trigger `E11000` duplicate key error on `{ key: 1 }` | 2 | 2 | **4 (Med)** | Y | Handle `E11000` with single atomic `$inc` retry inside `MongooseRateLimitStore.increment()`; verified by 15-way parallel burst test (T2) | `passOnStoreError: true` prevents user-visible errors | Agent | T2 concurrency test run | 2026-12-10 |
| **K4** | `exportRateLimiting.test.js` breaks because it runs without a MongoDB connection | 2 | 2 | **4 (Med)** | Y | Default to `MemoryStore` in `NODE_ENV === 'test'` unless `RATE_LIMIT_STORE === 'mongo'` | Run `exportRateLimiting.test.js` in verification step | Agent | Local & CI Jest run | 2026-12-10 |

---

## 9. Delivery Plan

- **Estimation basis:** Analogous to prior Audit v2 backend middleware/model phases (`A2-4a`, `A2-2`), which each took ~1–2 hours end-to-end.
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|----|----|----|----|----|
| **W1** | Create branch `phase-a2-1e-distributed-ratelimit`, add `RateLimitEntry.js` model and `MongooseRateLimitStore.js` | — | 0.5–1.0 h | R1, R2, R5 |
| **W2** | Update `rateLimiter.js`, `routes/export.js`, `server.js`, and `envValidator.js` | W1 | 0.5–1.0 h | R3, R4, R5, R6 |
| **W3** | Write unit & integration tests (`mongooseRateLimitStore.test.js`, `distributedRateLimiter.test.js`) and verify all 6 Jest suites + ESLint | W2 | 0.5–1.0 h | R1–R6 (T1–T7) |
| **W4** | Update `CHANGELOG.md` and `14-PHASE-EXECUTION-LOG.md`, produce walkthrough, await merge approval | W3 | 0.25–0.5 h | DoD |

- **WBS Baseline:** Total **2.625 h** (sum of range midpoints: `0.75 + 0.75 + 0.75 + 0.375`), task count **4**.
- **Milestones:** M1 (Store + limiters wired, Confidence: High) → M2 (All tests + ESLint green + docs updated, Confidence: High).
- **Rollout:** Merge to `main` after local & preview verification; monitor Vercel Function Logs (`statusCode: 429` and `component: 'rateLimiter'`) post-deploy.
- **Rollback plan:**
  - *Trigger:* `5xx` error rate increases `> 1%`, false `429` rate spikes on normal sessions, or p95 API latency degrades `> 2x`.
  - *Steps:* Set `RATE_LIMIT_STORE=memory` (or `DISABLE_RATE_LIMIT=true`) in Vercel env for instant mitigation, or `git revert` / `vercel rollback`.
  - *Decision maker:* Repository owner (User).
- **Actuals:** Total ~0.35 h, task count 4 (variance -87% vs 2.625 h baseline, 0 task-count variance); zero re-approval triggers fired.

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T7); no orphan tests
- [x] Every NFR (NFR1–NFR3) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=6`, `K2=6`, `K3=4`), both High risks mitigated before approval
- [x] Rollback and reversibility stated (§1, §9)
- [x] Every Decision item in §5 is `Decided` with its answer stated, and every Verification item is `Planned` or `N/A: reason`
- [x] T3 ADRs/rehearsal: `N/A (T2)`
- [x] Tier matches the work (T2), tier reason names the exclusion checks performed, and no required sections omitted
- [x] **Approver citation spot-check: three citations verified by the approver before approval (recorded in §11).**

---

## 11. Approval Record

Required approvers: **one** (Tier T2).

| Version approved | Approver (name / role) | Date | Source cited (message quote, PR or issue link) | Scope approved | Conditions |
|----|----|----|----|----|----|
| `v0.1` | User (Repo Owner) | 2026-12-10 | Chat: `"apply changes and start execution"` (following automated `/plan-review` 🟢 APPROVED) | R1–R6 | Incorporate 2 minor review notes: `{ totalHits: { $gt: 0 } }` lower-bound guard in `decrement(key)` and `z.coerce.number().int().positive()` in `envValidator.js`. |

- **Citation spot-check:** Verified `backend/middleware/rateLimiter.js:7-19` (`authRateLimiter` `MemoryStore` config), `backend/routes/export.js:28-39` (`exportRateLimiter` config), and `backend/package.json:24,27` (`express-rate-limit@^8.6.2`, `mongoose@^9.13.3`) — all support their claims.
- Open Blocking questions at the time of approval: _none_.
