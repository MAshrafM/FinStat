# 09 — Domain G: Security & Data Protection Audit

> **Domain**: G — Authentication, Authorization, Multi-Tenant Isolation, Input Sanitization & Supply Chain  
> **Scope**: `backend/middleware/*`, `backend/routes/auth.js`, `users.js`, `admin.js`, `export.js`, `backup.js`, `categories.js`, `backend/utils/totpUtils.js`, `ruleEngine.js`, `package.json` (`npm audit`)  
> **Summary**: **2 Critical**, **5 High**, **3 Medium** (10 findings)

---

## 1. Critical Findings

### `AUD2-SEC-001` — Delegated `view_only` Session Privilege Escalation & 2FA Account Takeover
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Low
- **Module**: Auth / Delegated Account Access (`users`, `auth`)
- **Files & Lines**:
  - `backend/routes/users.js:81-131` (`PUT /api/users/profile`)
  - `backend/routes/users.js:356-359` (delegated token issuance)
  - `backend/routes/users.js:385-433` (`POST /api/users/delegations`)
  - `backend/routes/users.js:438-472` (`PUT /api/users/delegations/:id/revoke`)
  - `backend/routes/auth.js:406-438` (`POST /api/auth/2fa/verify-setup`)
  - `backend/routes/auth.js:443-483` (`POST /api/auth/2fa/disable`)
- **Problem & Evidence**: Switching to a `view_only` delegated account mints a JWT with `req.user.id = targetUser._id`, `role = 'viewer'`, `isDelegatedSession = true`. None of the 5 endpoints above check `req.canModify` or reject `req.user.isDelegatedSession`. Furthermore, `POST /api/auth/2fa/verify-setup` accepts a client-supplied `secret` without password verification or server-side pending-secret storage.
- **Impact**: A `view_only` delegate can escalate themselves to `full_access` on the delegator's account, alter the delegator's email/username/nationalId, revoke other delegates, or enable 2FA with an attacker-controlled secret to permanently lock out the account owner.
- **Recommended Solution**:
  1. Add `blockDelegatedSession` middleware (`if (req.user?.isDelegatedSession) throw new ForbiddenError(...)`) to profile edits, delegation management, password changes, and all `/api/auth/2fa/*` endpoints.
  2. Require current password verification on `2fa/verify-setup` and store the pending TOTP secret server-side (short-lived) rather than trusting client-supplied `secret`.
- **Verification**: Integration security tests authenticating as a `view_only` delegate and asserting `403` on all 5 endpoints.

### `AUD2-SEC-002` — Critical Production Dependency CVEs (`mongoose@8.16.5`, `proxy-addr`, plus 7 High Backend & 90 Frontend CVEs)
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Medium
- **Module**: Supply Chain (`backend/package.json`, `frontend/package.json`)
- **Files & Lines**: `backend/package.json:16-33`, `frontend/package.json:5-20`
- **Problem & Evidence** (`npm audit --omit=dev`, 2026-12-05):
  - **Backend (11 prod CVEs: 2 Critical, 7 High, 2 Moderate)**:
    - **Critical**: `mongoose@8.16.5` (Prototype pollution in update casting `GHSA-664h-wqgq-64gw`, NoSQL injection in `sanitizeFilter` `GHSA-wpg9-53fq-2r8h`, `sanitizeProjection` bypass `GHSA-xfcm-rmv3-crmq`).
    - **Critical**: `proxy-addr` (IP spoofing via IPv4-mapped IPv6 `GHSA-jqcg-44mw-7w3h`, directly affecting `app.set('trust proxy', 1)` + rate limiting).
    - **High**: `jws <3.2.3` (improper HMAC verification `GHSA-869p-cjfg-cm3x`), `xlsx@0.18.5` (unfixable Prototype Pollution & ReDoS `GHSA-4r6h-8v6p-xvw6`, `GHSA-5pgg-2g8v-p4x9`), `axios`, `body-parser`, `follow-redirects`, `path-to-regexp`, `zod <4.6.6`. Also `multer@1.4.5-lts.1` (deprecated 1.x).
  - **Frontend (90 prod CVEs: 4 Critical, 35 High, 45 Moderate, 6 Low)**: Primarily transitive build/dev-server deps under deprecated `react-scripts@5.0.1` (CRA).
- **Recommended Solution**: Upgrade `mongoose`, `proxy-addr`, `jws`, `axios`, `body-parser`, `zod`, `multer` (`^2.0.x`) immediately via `npm audit fix` / targeted bumps; replace unfixable `xlsx` with `exceljs`; plan frontend migration from CRA (`react-scripts`) to Vite in a dedicated phase.
- **Verification**: `npm audit --omit=dev --audit-level=high` exits 0 on backend; full Jest test suite passes.

---

## 2. High Findings

| ID | Module | File & Lines | Confirmed Defect & Impact | Recommended Solution |
| :--- | :--- | :--- | :--- | :--- |
| **`AUD2-SEC-003`** | Auth / Refresh Rotation | `backend/routes/auth.js:286-302, 313-316, 354-357` | `POST /logout` sets `{ revoked: true, rotatedAt: new Date() }`, which triggers `/refresh`'s 30-second rotation grace window — allowing a **logged-out refresh token to mint a fresh 15-min access token for 30s post-logout**. Normal rotation is also non-atomic (`save()`), allowing concurrent refresh requests to mint duplicate refresh tokens. | Set `rotatedAt: null` on logout; use atomic `RefreshToken.findOneAndUpdate({ tokenHash, revoked: false, expiresAt: { $gt: now } }, { $set: { revoked: true, rotatedAt: now } })` on refresh. |
| **`AUD2-SEC-004`** | Multi-Tenant IDOR Oracle | `payrollService.js:420,516` (`AUD-SEC-010`), `ledgerService.js:667,828`, `budgets.js:147,203`, `categorizationRules.js:128,160`, `corporateActions.js:96`, `currency.js:212,266`, `mutualFundTrades.js:219,257`, `recurringSuggestions.js:88,143`, `admin.js:188-195` | 9 modules query by `_id` alone and return `403` for other users' records vs `404` for non-existent IDs — leaking tenant ObjectId existence and violating the atomic `{ _id, user: req.effectiveUserId }` invariant. | Scope all queries atomically by `{ _id: id, user: effectiveUserId, deletedAt: null }` and return `404 NotFoundError`. |
| **`AUD2-SEC-005`** | Data Export | `backend/routes/export.js:35-43, 50-194, 310` | (1) Queries `req.user.id` instead of `req.effectiveUserId` (broken for viewers); (2) Omits `deletedAt: null` (exports soft-deleted records); (3) `escapeCsvValue` allows **CSV Formula Injection** (`=`, `+`, `-`, `@`, `\t`, `\r`, CWE-1236); (4) Leaks raw `err.message` in manual `500` JSON responses. | Use `req.effectiveUserId` + `deletedAt: null`, prefix formula-triggering cells with `'`, add Zod validation, and use `asyncHandler`. |
| **`AUD2-SEC-006`** | Rate Limiting | `backend/middleware/rateLimiter.js:7-19`, `backend/routes/export.js:19-30` | Uses in-memory `MemoryStore` on Vercel serverless — brute-force login/2FA (`10/min`) and export limits (`5/15min`) are bypassed across cold starts and concurrent instances. No global API rate limiter exists. | Back limiters with a shared store (`rate-limit-mongo` or Upstash Redis) in production and add a baseline global API rate limiter. |
| **`AUD2-SEC-007`** | RegExp / ReDoS | `backend/routes/categories.js:82`, `backend/utils/ruleEngine.js:24-31, 66` | `categories.js:82` passes unescaped `trimmedName` into `new RegExp(...)` (500 crash / regex injection); `ruleEngine.js:66` (`evaluateRules`) executes user regexes on the main event loop, bypassing the 100ms `vm` timeout only used in `testRule()`. | Escape with `escapeRegex(trimmedName)` and enforce `testRegexWithTimeout` (or `re2`) inside `matchesRule()`. |

---

## 3. Medium Findings

| ID | Module | File & Lines | Confirmed Defect & Recommended Solution |
| :--- | :--- | :--- | :--- |
| **`AUD2-SEC-008`** | Crypto & JWT | `backend/utils/totpUtils.js:21-56`, `backend/middleware/auth.js:26` | TOTP secret encryption uses unauthenticated `aes-256-cbc` (no integrity tag), `verifyCode` lacks ±30s replay protection, `speakeasy` is unmaintained; `jwt.verify` omits `algorithms: ['HS256']`. Migrate to `aes-256-gcm` (with backward-compatible decrypt), pin `algorithms: ['HS256']`, and track last-used TOTP timestep on `User`. |
| **`AUD2-SEC-009`** | Audit IP Spoofing | `auth.js:45-51`, `users.js:25-29`, `admin.js:30-34`, `backup.js:20-24` | Copy-pasted `getClientIp()` trusts leftmost `x-forwarded-for` header (spoofable by client) instead of Express `req.ip` (which honors `trust proxy: 1`). Replace all 4 copies with a single helper using `req.ip`. |
| **`AUD2-SEC-010`** | Refresh/Logout CSRF | `backend/routes/auth.js:56, 260, 346` | `refreshToken` cookie uses `sameSite: 'none'` without `Origin`/`Referer` check on `/refresh` and `/logout`, enabling cross-site session revocation/rotation DoS. Validate `Origin`/`Referer` against `allowedOrigins` in production. |
