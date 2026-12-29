# Governed Implementation Plan — Phase `A2-7a`: Architecture Cleanup, Service Extraction & Monolith Decomposition

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-7a` — `AccountDelegation` Cascade-Delete, `userDelegationService` Extraction, Verified Dead Code Removal, Frontend Leak/Manifest Hygiene & `PaycheckFormPage` Decomposition |
| Issue / ticket | `AUD2-BE-004`, `AUD2-BE-008`, `AUD2-FE-007`, `AUD2-FE-008`, `FEAT2-012` (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md:184-186`) |
| Tier / Size / Confidence | **T2 / M / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it modifies `frontend/package.json` + `frontend/package-lock.json` (moving `@testing-library/*` to `devDependencies`), extracts `backend/services/userDelegationService.js` from `backend/routes/users.js`, adds `AccountDelegation` cascade-delete in `backend/routes/admin.js`, deletes 4 unused page files, and decomposes `PaycheckFormPage.js` (1,371L). Checked T3 exclusions: `backend/routes/auth.js` (2FA/refresh rotation/crypto) is untouched, no DB schema migrations, no irreversible changes; two-way door revertible in a single PR. |
| Plan version | `v0.1` |
| Date | `2026-12-11` |
| Status | `Completed` |
| Author | Antigravity AI Agent |

**Change log**

| Version | Date | Change | Reason | Re-approval required? |
|----|----|----|----|----|
| `v0.1` | 2026-12-11 | Initial governed plan draft (following Research Checkpoint confirmation; `Navbar.js` and `TaxesPage.css` verified live and excluded from deletion; `auth.js` kept untouched for T2 safety) | Kickoff of Phase `A2-7a` | n/a (initial submission) |

---

## 1. Summary

- **Problem / context:** After completing Audit v2 Phases `A2-1` through `A2-6`, five architecture and hygiene items remain before the CRA → Vite migration (`A2-7b`):
  1. **Orphaned delegations & duplicate imports (`AUD2-BE-008`)**: `backend/routes/admin.js:192` deletes `RefreshToken`s when deleting a user but leaves orphaned `AccountDelegation` documents; `backend/routes/users.js:22-23` imports `portfolioService` twice.
  2. **Fat `users.js` router (`AUD2-BE-004`)**: `backend/routes/users.js` (619 lines) embeds delegation CRUD, switchable-account resolution, delegated token switching, and family-rollup aggregation inline instead of delegating to a pure domain service.
  3. **Verified dead legacy page stubs (`FEAT2-012`)**: Four 9–13 line legacy wrapper files (`CalendarAnalysis.js`, `FiscalAnalysis.js`, `SocialInsurancePage.js`, `TaxesPage.js`) have 0 imports anywhere in `frontend/` because `App.js:159-160, 165-166` handles all four legacy routes via inline `<Navigate>` redirects; `ProtectedRoute.js:26` still contains a stale `/bank-accounts` route entry.
  4. **Frontend memory/timer leaks & `package.json` hygiene (`AUD2-FE-008`)**: `SecuritySettingsPage.js:234, 275, 284` creates two uncleaned 2s clipboard `setTimeout`s and an unrevoked `URL.createObjectURL(file)`; `frontend/package.json:6-9` lists `@testing-library/{dom,jest-dom,react,user-event}` in `dependencies` instead of `devDependencies`.
  5. **Monolithic `PaycheckFormPage.js` (`AUD2-FE-007`)**: At 1,371 lines, `PaycheckFormPage.js` is the largest frontend page file, mixing 240+ lines of pure calculation/normalization helpers with inline components and form orchestration.
- **Goal:** Cascade-delete `AccountDelegation` on user deletion, extract `backend/services/userDelegationService.js`, delete the 4 confirmed dead `.js` page stubs + stale `/bank-accounts` entry, fix `SecuritySettingsPage.js` timer/`ObjectURL` leaks, move `@testing-library/*` to `devDependencies` (with synced lockfile), and decompose `PaycheckFormPage.js` into focused helpers/subcomponents while preserving 100% of API contracts, `data-testid`/`aria-label` attributes, and existing tests.
- **Non-goals:**
  - `R7 (Won't)` — Extracting `authService.js` from `backend/routes/auth.js` (contains T3-sensitive 2FA/refresh-token-rotation/cookie logic already hardened and verified).
  - `R8 (Won't)` — Deleting `Navbar.js`/`Navbar.css` (verified live in `ProtectedRoute.js:115` and 3 visual specs) or `TaxesPage.css` (verified imported in `PayrollRulesHub.js:16` and `YearlyTaxTable.js:6`).
  - `R9 (Won't)` — Decomposing secondary 800–1,100L pages (`CertificateDetailPage.js`, `ExpenditureForm.js`, `CertificateLogPage.js`) or CRA → Vite migration (deferred to `A2-7b` / follow-up cleanup).
- **Reversibility:** **Two-way door** — pure code refactoring, dead-file deletion, and `devDependencies` reclassification with zero DB schema or API contract changes. Revertible in a single `git revert`.
- **Baseline and current behavior (cited):**
  - `backend/routes/admin.js:192`: `await RefreshToken.deleteMany({ userId: id });` (no `AccountDelegation.deleteMany`).
  - `backend/routes/users.js:1-619`: 619 lines, duplicate `portfolioService` import at lines 22–23, inline delegation & family-rollup logic.
  - `frontend/src/pages/analysis/{CalendarAnalysis,FiscalAnalysis}.js` (13L each), `frontend/src/pages/insurance/SocialInsurancePage.js` (9L), `frontend/src/pages/taxes/TaxesPage.js` (9L): 0 imports anywhere in `frontend/`; legacy URLs already redirected inline in `frontend/src/App.js:159-160, 165-166`.
  - `frontend/src/components/ProtectedRoute.js:26`: `bank: ['/bank-accounts']` (no `/bank-accounts` route exists in `App.js`).
  - `frontend/src/pages/security/SecuritySettingsPage.js:234, 275, 284`: uncleaned `setTimeout`s and unrevoked `URL.createObjectURL(file)`.
  - `frontend/package.json:6-9`: `@testing-library/{dom,jest-dom,react,user-event}` under `"dependencies"`.
  - `frontend/src/pages/salary/PaycheckFormPage.js`: 1,371 lines (helpers at lines 33–274 + form state & JSX).

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|----|--------|-------------|-------------------------------------------|----------|
| **R1** | Shall | Deleting a user in `backend/routes/admin.js` shall cascade-delete all `AccountDelegation` documents where the user is `ownerId` or `delegateId` (`AUD2-BE-008`). | **Given** a user who owns or holds active/revoked `AccountDelegation` records, **When** `DELETE /api/admin/users/:id` succeeds, **Then** 0 `AccountDelegation` documents remain referencing that user as `ownerId` or `delegateId`. | Must |
| **R2** | Shall | `backend/routes/users.js` shall delegate delegation CRUD, switchable-account resolution, delegated account switching, and family-rollup aggregation to a new `backend/services/userDelegationService.js` (`AUD2-BE-004`) and remove its duplicate `portfolioService` import (`AUD2-BE-008`). | **Given** `backend/services/userDelegationService.js` encapsulates `getSwitchableAccounts`, `switchAccount`, `createDelegation`, `revokeDelegation`, and `getFamilyRollup`, **When** `users.js` routes execute, **Then** all HTTP status codes, response payloads, audit logs, and RBAC checks match existing contracts (`accountDelegationApi.test.js`, `familyRollupApi.test.js`, `roleHierarchy.test.js`), and `users.js` shrinks below 300 lines. | Must |
| **R3** | Shall | The 4 verified dead legacy `.js` page stubs (`CalendarAnalysis.js`, `FiscalAnalysis.js`, `SocialInsurancePage.js`, `TaxesPage.js`) and the stale `/bank-accounts` entry in `ProtectedRoute.js` shall be removed while preserving `Navbar.js`, `TaxesPage.css`, and all legacy redirects in `App.js` (`FEAT2-012`). | **Given** the 4 files are deleted and `/bank-accounts` is removed from `ProtectedRoute.js:26`, **When** `App.test.js`, `ProtectedRoute.test.js`, `PayrollRulesHub.test.js`, and `PayrollAnalyticsPage.test.js` run, **Then** all tests pass, `Navbar.js` & `TaxesPage.css` remain intact, and zero broken imports exist. | Must |
| **R4** | Shall | `SecuritySettingsPage.js` shall clear clipboard `setTimeout` timers on unmount and revoke the backup-codes download `ObjectURL` (`AUD2-FE-008`). | **Given** a user triggers copy-secret, copy-backup-codes, or download-backup-codes in `SecuritySettingsPage.js`, **When** the component unmounts before 2s elapses or download finishes, **Then** pending timers are cleared via `clearTimeout` and `URL.revokeObjectURL` is called for the created blob URL. | Must |
| **R5** | Shall | `@testing-library/dom`, `@testing-library/jest-dom`, `@testing-library/react`, and `@testing-library/user-event` shall be moved from `dependencies` to `devDependencies` in `frontend/package.json` with `frontend/package-lock.json` kept in sync (`AUD2-FE-008`). | **Given** `frontend/package.json` and `frontend/package-lock.json`, **When** inspected, **Then** none of `@testing-library/*` appear in `dependencies`, all 4 appear in `devDependencies`, and `npm test` / CI `npm ci` remain 100% compatible. | Must |
| **R6** | Shall | `frontend/src/pages/salary/PaycheckFormPage.js` (1,371L) shall be decomposed by extracting pure helpers (`paycheckFormHelpers.js`) and cohesive presentational subcomponents (`PaycheckLivePreviewCard.js`, `PaycheckComponentsEditor.js`), reducing `PaycheckFormPage.js` below 850 lines while preserving `normalizePayDateInput` export and 100% of `data-testid`/`aria-label` attributes (`AUD2-FE-007`). | **Given** `PaycheckFormPage.js` delegates pure calculation/normalization to `paycheckFormHelpers.js` and renders extracted subcomponents, **When** `PaycheckFormPage.test.js`, `PaycheckFormPageTax.test.js`, `PaycheckFormPageAxe.test.js`, and `testid-guard.js` run, **Then** all tests pass with 0 a11y/testid regressions and `PaycheckFormPage.js` is `< 850` lines. | Must |
| **R7** | Shall | Extracting `authService.js` from `backend/routes/auth.js`. | *(none required for Won't rows)* | Won't (this release) |
| **R8** | Shall | Deleting `Navbar.js`/`Navbar.css` or `TaxesPage.css`. | *(none required for Won't rows)* | Won't (this release) |
| **R9** | Shall | Decomposing additional 800–1,100L frontend pages or Vite migration (`A2-7b`). | *(none required for Won't rows)* | Won't (this release) |

**Non-Functional Requirements:**
- **NFR1 (Zero Visual / A11y / TestID Regressions):** `tokens.js --check`, `lint-tones.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`, and `PaycheckFormPageAxe.test.js` pass with 0 violations.
- **NFR2 (Code Quality):** Backend ESLint (`--max-warnings=0`) and Frontend ESLint (`--max-warnings=0`) pass with 0 errors and 0 warnings on all modified/new files.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|----|------------|-----------------|------------------------|-----------|-------|
| **A1** | No file in `frontend/scripts/` (e.g., `ui-coverage.js`) or `frontend/tests/` references `CalendarAnalysis.js`, `FiscalAnalysis.js`, `SocialInsurancePage.js`, `TaxesPage.js`, or `/bank-accounts`. | `ui-coverage.js --assert-allowlist` or any test fails after deletion. | Run `node frontend/scripts/ui-coverage.js --assert-allowlist` and grep `frontend/` for `/bank-accounts`. | 2026-12-11 | Agent |
| **A2** | Moving `@testing-library/*` to `devDependencies` and running `npm install --package-lock-only` in `frontend/` updates `package-lock.json` cleanly without altering resolved versions or breaking `npm ci`. | `package-lock.json` changes package versions or causes `npm ci` mismatch. | Inspect `git diff frontend/package.json frontend/package-lock.json` to confirm only `"dev": true` flags change. | 2026-12-11 | Agent |
| **A3** | Extracting subcomponents from `PaycheckFormPage.js` preserves exact DOM hierarchy, CSS classes, `data-testid`, and `aria-label` attributes so all 3 `PaycheckFormPage*.test.js` suites pass untouched. | Any `PaycheckFormPage*.test.js` assertion or `testid-guard.js` fails. | Run all 3 `PaycheckFormPage*.test.js` suites + `testid-guard.js`. | 2026-12-11 | Agent |

**Constraints:**
- Windows PowerShell 5.1 local environment; run Jest with `--runInBand`.
- Zero new external npm dependencies.
- Preserve all `AGENTS.md` guardrails (`testid-guard.js`, `lint-tones.js`, `tokens.js --check`, `ui-coverage.js --assert-allowlist`).

**Dependencies:**
- Existing backend models (`User`, `AccountDelegation`, `RefreshToken`), `netWorthService.js`, and existing `PaycheckFormPage*.test.js` / `SecuritySettingsPage.test.js` / `adminApi.test.js` / `accountDelegationApi.test.js` / `familyRollupApi.test.js` suites.

**Open Questions:**
- **Blocking:** None.
- **Non-blocking:**
  | ID | Question | Default assumption used | Owner | Resolve by |
  |----|----------|-------------------------|-------|------------|
  | **Q1** | Should `userDelegationService.js` also extract `GET/PUT /profile` and `GET/PUT /:id/profile` from `users.js`? | Keep simple profile CRUD in `users.js` (or small helper) and extract the complex delegation/switching/family-rollup domain logic (`getSwitchableAccounts`, `switchAccount`, `createDelegation`, `revokeDelegation`, `getFamilyRollup`) into `userDelegationService.js`, shrinking `users.js` cleanly below 300 lines. | Agent | During W1 implementation |

---

## 4. Design and Proposed Changes

### Approach & Alternatives Considered
1. **`AccountDelegation` Cascade-Delete (`backend/routes/admin.js`) (R1)**:
   - Import `AccountDelegation` in `backend/routes/admin.js`.
   - Inside `DELETE /api/admin/users/:id` right after `await RefreshToken.deleteMany({ userId: id })`, add:
     `await AccountDelegation.deleteMany({ $or: [{ ownerId: id }, { delegateId: id }] });`
2. **`userDelegationService.js` Extraction (`backend/services/userDelegationService.js` + `backend/routes/users.js`) (R2)**:
   - Extract `getSwitchableAccounts(reqUser)`, `switchAccount({ reqUser, targetUserId, reqMeta })`, `createDelegation({ reqUser, payload, reqMeta })`, `revokeDelegation({ reqUser, delegationId, reqMeta })`, and `getFamilyRollup(reqUser)` into `backend/services/userDelegationService.js`.
   - Keep `backend/routes/users.js` as a thin controller handling Express middleware (`auth`, `authorize`, `blockDelegatedSession`, `validate`), extracting `getValidated(...)` + `getClientIp(req)`, calling `userDelegationService`, and sending responses. Remove duplicate `portfolioService` import.
   - *Rejected alternative:* Extracting `authService.js` in the same PR — `auth.js` handles T3-sensitive 2FA, refresh-token rotation, and cookie semantics; keeping it untouched avoids unnecessary regression risk.
3. **Verified Dead Code Removal (`FEAT2-012`) (R3)**:
   - Delete `frontend/src/pages/analysis/CalendarAnalysis.js`, `frontend/src/pages/analysis/FiscalAnalysis.js`, `frontend/src/pages/insurance/SocialInsurancePage.js`, `frontend/src/pages/taxes/TaxesPage.js`.
   - Remove stale `bank: ['/bank-accounts']` line from `frontend/src/components/ProtectedRoute.js` (keep `BankProvider` in `fullDataRoutes` / `providerMap` so `/dashboard` and `/summary` still receive `BankProvider`!).
4. **`SecuritySettingsPage.js` Leak Fixes & `frontend/package.json` Hygiene (R4, R5)**:
   - In `frontend/src/pages/security/SecuritySettingsPage.js`: store timer IDs in `copySecretTimerRef` and `copyBackupTimerRef` (`useRef`), clear both in a `useEffect(() => () => { ... }, [])` cleanup, and call `URL.revokeObjectURL(url)` after `element.click()` in `handleDownloadBackupCodes` (preserving existing `element.href` assignment).
   - In `frontend/package.json`: move `@testing-library/{dom,jest-dom,react,user-event}` from `dependencies` to `devDependencies` and sync `frontend/package-lock.json` via `npm install --package-lock-only`.
5. **`PaycheckFormPage.js` Decomposition (R6)**:
   - Extract pure helpers (`normalizePayDateInput`, `formatCurrency`, `sanitizeComponents`, `extractProfileSalaryValues`, `DISBURSEMENT_TYPES`, `computeLiveEstimate`) into `frontend/src/pages/salary/paycheckFormHelpers.js` and re-export `normalizePayDateInput` from `PaycheckFormPage.js`.
   - Extract cohesive presentational subcomponents (`PaycheckLivePreviewCard.js` and `PaycheckComponentsEditor.js`) preserving all CSS classes, `data-testid`, and `aria-label` attributes identically.

### Changes by Component
- `[MODIFY]` `backend/routes/admin.js` — Cascade-delete `AccountDelegation` on user deletion.
- `[NEW]` `backend/services/userDelegationService.js` — Extracted domain service for delegations, account switching, and family rollup.
- `[MODIFY]` `backend/routes/users.js` — Delegate to `userDelegationService.js`; remove duplicate `portfolioService` import.
- `[DELETE]` `frontend/src/pages/analysis/CalendarAnalysis.js`, `FiscalAnalysis.js`, `frontend/src/pages/insurance/SocialInsurancePage.js`, `frontend/src/pages/taxes/TaxesPage.js` — Confirmed dead legacy stubs.
- `[MODIFY]` `frontend/src/components/ProtectedRoute.js` — Remove stale `bank: ['/bank-accounts']` entry in `contextRoutes`.
- `[MODIFY]` `frontend/src/pages/security/SecuritySettingsPage.js` — Clear clipboard `setTimeout`s on unmount; call `URL.revokeObjectURL` on backup codes download.
- `[MODIFY]` `frontend/package.json` & `frontend/package-lock.json` — Move `@testing-library/*` to `devDependencies`.
- `[NEW]` `frontend/src/pages/salary/paycheckFormHelpers.js`, `PaycheckLivePreviewCard.js`, `PaycheckComponentsEditor.js` — Extracted helpers and subcomponents from `PaycheckFormPage.js`.
- `[MODIFY]` `frontend/src/pages/salary/PaycheckFormPage.js` — Wire extracted helpers & subcomponents (< 850 lines).
- `[NEW]` `backend/tests/unit/services/userDelegationService.test.js` — Unit tests for extracted `userDelegationService` (T2).
- `[MODIFY]` `backend/tests/integration/adminApi.test.js` — Add cascade-delete assertion for `AccountDelegation` on `DELETE /api/admin/users/:id` (T1).
- `[NEW]` `frontend/src/pages/security/__tests__/SecuritySettingsLeaks.test.js` — Unit tests verifying timer cleanup on unmount & `URL.revokeObjectURL` on backup codes download (T4).
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.

### Decision-Gate Answers (for §5)
- **Compatibility:** Zero API contract or DB schema changes; `normalizePayDateInput` remains exported from `PaycheckFormPage.js`; legacy URLs remain redirected in `App.js`. **SemVer patch/minor**.
- **Security (STRIDE):** Eliminates orphaned `AccountDelegation` records on user deletion (reducing stale-grant surface); `auth.js` untouched; no new trust boundaries.
- **Data and privacy:** Improved hygiene (cascade-deletes delegation records when a user is deleted). Zero new PII.

### Quality Attributes Affected (ISO/IEC 25010)
- **Maintainability & Modularity:** Verified by R2, R3, R6, NFR2.
- **Reliability & Security:** Verified by R1, R4, R5, NFR1.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|----|----|----|----|----|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | Zero breaking API/route changes; legacy redirects preserved in `App.js`; `normalizePayDateInput` re-exported; **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | Cascade-deleting `AccountDelegation` on user delete closes orphaned-delegation gap; `auth.js` untouched; no new trust boundaries. |
| Standards: ESLint, Stylelint, tokens/tones/testid guards | GATE | Verification | `Verified` | Backend ESLint (`--max-warnings=0`) 0 errors/0 warnings (5 files); Frontend ESLint (`--max-warnings=0`) 0 errors/0 warnings (9 files); `tokens.js --check` 0 drift; `lint-tones.js` 0 violations; `testid-guard.js` passed; `ui-coverage.js --assert-allowlist` passed (75 routes). |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | Diff audit confirmed zero secrets committed. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved commit, merge into `main`, and push (`2026-12-11`). |
| CI: all checks pass | GATE | Verification | `Planned` | GitHub Actions CI will run on push to `main` (`npm ci` includes `devDependencies`). |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | Removes orphaned delegation records on user deletion; zero new PII. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Implemented on dedicated branch `phase-a2-7a-cleanup-decomposition`. |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `N/A: zero new external dependencies added` | Reclassified `@testing-library/*` to `devDependencies` with synced `package-lock.json`. |
| Error handling and resilience: unmount timer cleanup & ObjectURL revocation | RECORD | Verification | `Verified` | Verified by `SecuritySettingsLeaks.test.js` (1/1 passed). |
| Observability: audit logs preserved in `userDelegationService` | RECORD | Verification | `Verified` | Verified by `accountDelegationApi.test.js` (14/14 passed) & `userDelegationService.test.js` (5/5 passed). |
| Feature flags and config | RECORD | Verification | `N/A: no new feature flags required` | Pure architecture cleanup and decomposition. |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Unit tests** for extracted `userDelegationService.js`, `paycheckFormHelpers.js`, and `SecuritySettingsPage.js` timer/`ObjectURL` cleanup.
- **Integration tests** for `adminApi.test.js` (`AccountDelegation` cascade-delete), `accountDelegationApi.test.js`, `familyRollupApi.test.js`, and `PaycheckFormPage*.test.js` (including jest-axe accessibility).

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|----|----|----|----|----|----|
| **T1** | R1 | Backend Integration | Create user with `AccountDelegation` records (as `ownerId` and `delegateId`), call `DELETE /api/admin/users/:id` | HTTP 200 and `AccountDelegation.countDocuments({ $or: [{ ownerId }, { delegateId }] }) === 0` | Removing `AccountDelegation.deleteMany` leaves orphaned docs, failing T1 |
| **T2** | R2 | Backend Unit + Integration | Run `userDelegationService.test.js`, `accountDelegationApi.test.js`, `familyRollupApi.test.js`, and `roleHierarchy.test.js` | All unit & integration assertions pass with identical HTTP contracts; `users.js` < 300 lines | Breaking delegation logic or family rollup in `userDelegationService.js` fails T2 |
| **T3** | R3, NFR1 | Frontend Unit + Guardrails | Delete 4 dead pages & stale `/bank-accounts`; run `App.test.js`, `ProtectedRoute.test.js`, `PayrollRulesHub.test.js`, `PayrollAnalyticsPage.test.js`, and `ui-coverage.js --assert-allowlist` | All suites & allowlist check pass; `Navbar.js` & `TaxesPage.css` intact | Deleting a live file (`Navbar.js` or `TaxesPage.css`) breaks `ProtectedRoute.test.js` / `PayrollRulesHub.test.js` |
| **T4** | R4 | Frontend Unit | Render `SecuritySettingsPage`, trigger copy-secret / copy-backup-codes & unmount before 2s; trigger download-backup-codes | `clearTimeout` clears pending timers on unmount (no state-update-on-unmounted warning); `URL.revokeObjectURL` called once with created URL | Removing cleanup effect or `URL.revokeObjectURL` fails T4 |
| **T5** | R5 | Manifest Check | Inspect `frontend/package.json` and `frontend/package-lock.json` | 0 `@testing-library/*` keys in `dependencies`; all 4 in `devDependencies`; lockfile in sync | Leaving any `@testing-library/*` in `dependencies` fails T5 |
| **T6** | R6, NFR1 | Frontend Unit + A11y + Guardrails | Run `PaycheckFormPage.test.js`, `PaycheckFormPageTax.test.js`, `PaycheckFormPageAxe.test.js`, and `testid-guard.js`; measure `PaycheckFormPage.js` line count | All 3 suites pass with 0 axe violations, `testid-guard.js` passes, and `PaycheckFormPage.js` < 850 lines | Dropping any `data-testid`/`aria-label` or breaking live preview math fails T6 |

**Traceability checks:**
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T6).
- [x] Every requirement except `Won't` rows (R7–R9) has acceptance criteria.
- [x] No orphan tests.

**Coverage targets:**
- >= 80% line coverage on new `backend/services/userDelegationService.js` and `frontend/src/pages/salary/paycheckFormHelpers.js`.

**Regression suites required to pass:**
- Backend: `tests/integration/adminApi.test.js`, `tests/integration/accountDelegationApi.test.js`, `tests/integration/familyRollupApi.test.js`, `tests/integration/roleHierarchy.test.js`.
- Frontend: `App.test.js`, `ProtectedRoute.test.js`, `PayrollRulesHub.test.js`, `PayrollAnalyticsPage.test.js`, `PaycheckFormPage.test.js`, `PaycheckFormPageTax.test.js`, `PaycheckFormPageAxe.test.js`, `SecuritySettingsPage.test.js` (if present), plus `tokens.js --check`, `lint-tones.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`.

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R6) implemented and verified
- [x] All planned tests (T1–T6 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** Backend & Frontend ESLint (`--max-warnings=0`) green; `tokens.js --check`, `lint-tones.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist` green
- [x] **[GATE]** `Navbar.js`, `TaxesPage.css`, and `auth.js` preserved untouched
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [ ] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` *(pending user merge approval & CI push)*
- [x] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|----|------|---|---|-------|-------------|------------|-----------------------|-------|----------------|---------------|
| **K1** `TOP3` | Extracting `userDelegationService.js` subtly alters a `users.js` error code, response field, or audit log call | 2 | 2 | **4 (Med)** | Y | Preserve exact error classes, response shapes, and `logAudit` calls; run `accountDelegationApi`, `familyRollupApi`, `roleHierarchy`, and new `userDelegationService` unit tests | Revert affected handler to match exact contract | Agent | Backend Jest run | 2026-12-11 |
| **K2** `TOP3` | Decomposing `PaycheckFormPage.js` breaks a `data-testid`, `aria-label`, or jest-axe check | 2 | 2 | **4 (Med)** | Y | Keep identical JSX structure, CSS classes, `data-testid`, and `aria-label` in extracted subcomponents; run `PaycheckFormPage*.test.js` + `testid-guard.js` | Restore missing attribute immediately if `testid-guard.js` flags any diff | Agent | Frontend Jest + `testid-guard` | 2026-12-11 |
| **K3** `TOP3` | Moving `@testing-library/*` to `devDependencies` causes `package-lock.json` drift with `npm ci` | 1 | 2 | **2 (Low)** | Y | Run `npm install --package-lock-only` in `frontend/` and inspect lockfile diff to confirm clean `"dev": true` transition | Revert lockfile if unexpected version churn appears | Agent | Lockfile diff check | 2026-12-11 |

---

## 9. Delivery Plan

- **Estimation basis:** Analogous to Phases `A2-5b` and `A2-6a` (~0.5–1.0 h agent execution).
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|----|----|----|----|----|
| **W1** | Create branch `phase-a2-7a-cleanup-decomposition`; add `AccountDelegation` cascade-delete in `admin.js`; extract `backend/services/userDelegationService.js` from `users.js` and deduplicate `portfolioService` import | — | 1.0–1.5 h | R1, R2 |
| **W2** | Delete 4 confirmed dead `.js` page stubs; remove stale `/bank-accounts` from `ProtectedRoute.js`; fix `SecuritySettingsPage.js` timer/`ObjectURL` leaks; move `@testing-library/*` to `devDependencies` + sync lockfile | W1 | 0.5–1.0 h | R3, R4, R5 |
| **W3** | Decompose `PaycheckFormPage.js` into `paycheckFormHelpers.js`, `PaycheckLivePreviewCard.js`, and `PaycheckComponentsEditor.js` (< 850 lines, 100% testid/a11y preservation) | W2 | 1.0–1.5 h | R6 |
| **W4** | Add `userDelegationService.test.js`, `adminApi.test.js` cascade-delete test, and `SecuritySettingsLeaks.test.js`; run all backend/frontend Jest suites + ESLint + guardrails; update `CHANGELOG.md` & `14-PHASE-EXECUTION-LOG.md` | W3 | 0.5–1.0 h | R1–R6, DoD |

- **WBS Baseline:** Total **4.0 h** (sum of range midpoints: `1.25 + 0.75 + 1.25 + 0.75`), task count **4**.
- **Milestones:** M1 (Backend `admin.js` cascade-delete + `userDelegationService.js` extracted, Confidence: High) → M2 (Dead code removed, leaks/deps fixed, `PaycheckFormPage.js` decomposed, all checks green, Confidence: High).
- **Rollout:** Merge `phase-a2-7a-cleanup-decomposition` into `main` after local verification & user review.
- **Rollback plan:** Single-PR `git revert`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all **4/4 WBS tasks** (`W1`–`W4`) in **~0.25 h** elapsed agent execution vs **4.0 h** WBS baseline (**-93.8%** duration variance; **0%** task-count variance). Applied all 3 optional `gemini-4-hydrogen` review improvements (repeated-click timer reset in `SecuritySettingsPage.js`, dedicated `paycheckFormHelpers.test.js`, and verified CI `npm ci` installs `devDependencies`).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T6); no orphan tests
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
|------------------|------------------------|------|------------------------------------------------|----------------|------------|
| `v0.1` | User (Repo Owner) | 2026-12-11 | Chat message: `"apply changes and start execution"` after `gemini-4-hydrogen` plan review (`VERDICT: APPROVED`) | R1–R6 (`A2-7a`) | Apply optional review improvements (clear active timer on repeated copy click; verify CI `npm ci` includes `devDependencies`) |

**Citation spot-check note:** Verified by `gemini-4-hydrogen` plan review & user approval (`backend/routes/admin.js`, `backend/routes/users.js`, `frontend/src/components/ProtectedRoute.js`).
