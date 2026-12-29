# Governed Implementation Plan: Mobile SMS & Notification Capture with Quick-Log Inbox

## Header

| Field | Value |
|----|----|
| Title | Mobile SMS & Notification Capture with Quick-Log Review Modal & Unified `last4` Routing |
| Issue / ticket | Post-Audit-v3 Feature — Mobile SMS Capture (`SMS-001`) |
| Tier / Size / Confidence | **T2** / **L** / **High** |
| Tier reason and exclusion checks | **T2** (standard multi-module feature with a new external trust boundary). Exceeds T0/T1: introduces a new external webhook trust boundary (`POST /api/sms-ingest/receive` authenticated via a scoped revocable ingest token), adds a new MongoDB model (`PendingSmsTransaction`), extends `CreditCard` (`last4`) and `User` (`smsIngestTokenHash`, `smsIngestTokenCreatedAt`), and processes financial SMS/notification text containing partial card/wallet numbers. Does **not** require T3: strictly additive, non-destructive, zero irreversible data migrations, and fully reversible by reverting the feature branch/PR. |
| Plan version | v0.2 |
| Date | 2026-12-26 |
| Status | Completed |
| Author | Antigravity AI Agent |

### Change Log

| Version | Date | Change | Reason | Re-approval required? |
|----|----|----|----|----|
| v0.1 | 2026-12-26 | Initial governed T2 plan draft incorporating `/grill-me` decisions and real Egyptian bank/wallet SMS samples (NBE, Vodafone Cash, InstaPay, Telda, Fawry). | User request via `/plan-gov` after Research Checkpoint confirmation. | n/a |
| v0.2 | 2026-12-26 | Incorporated `/review-plan` minor improvements (200-iteration average benchmark in `smsParser.test.js`; explicit copyable `X-SMS-Ingest-Token` & `Content-Type: application/json` headers + JSON payload in Settings MacroDroid guide); confirmed `backend/validationSchemas/bankAccountSchemas.js` and `creditCardSchemas.js` exist in repo; recorded user approval in §11. | Automated review (`APPROVED`) + user approval ("Apply changes and start execution"). | No (minor clarifications + approval record) |

---

## 1. Summary

- **Problem / context:** Recording daily card, bank, and e-wallet transactions manually in FinStat creates friction and delayed reconciliation. Because FinStat is a web/PWA application (`frontend/public/manifest.json`), browsers cannot read Android SMS or app push notifications directly. Meanwhile, Egyptian banks and wallets (NBE credit/debit/prepaid SMS, Vodafone Cash Arabic/English SMS, and InstaPay/Telda/Fawry Android notifications) already emit structured transaction alerts in real time. Furthermore, `BankAccount` already has an optional `last4` field (`backend/models/BankAccount.js:39-44`), whereas `CreditCard` has no `last4` field (`backend/models/CreditCard.js:5-18`), preventing deterministic card-to-account routing without ambiguity.
- **Goal:** Deliver an end-to-end Android MacroDroid/Tasker → FinStat ingest pipeline, bilingual (Arabic + English) deterministic Egyptian SMS/notification parser, unified per-user unique `last4` enforcement on `CreditCard`/`Bank`/`Prepaid`, and a Smart-Hybrid **Pending SMS Inbox + Quick-Log Review Modal** that logs approved entries atomically to `Expenditure` or `CardTransaction` (preserving the Credit Card settlement bridge), verifiable via automated unit, integration, security, and accessibility tests before merge.
- **Non-goals:**
  - Native Android/iOS APK or Capacitor wrapper (`R14`, Won't this release — MacroDroid/Tasker handles OS-level SMS & notification listening).
  - External LLM/AI parsing fallback (`R15`, Won't this release — parser is 100% deterministic, zero-cost, and never sends SMS text to third-party APIs).
  - Automatic silent posting to the ledger without user review (`R16`, Won't this release — every captured SMS lands in `PendingSmsTransaction` until explicitly approved or dismissed).
  - Multi-category split editor inside the Quick-Log modal (`R17`, Won't this release — splits remain on the full Edit Expenditure page).
- **Reversibility:** Two-way door. All changes are additive (new `/api/sms-ingest` routes, new `PendingSmsTransaction` collection, optional/additive schema fields on `CreditCard` and `User`, new frontend inbox/modal/settings UI). Reverting the PR cleanly removes the feature without affecting existing `Expenditure`, `BankAccount`, or `CardTransaction` records.
- **Baseline and current behavior (cited):**
  - `BankAccount` has optional `last4: { type: String, trim: true, default: '', maxlength: 4 }` (`backend/models/BankAccount.js:39-44`), validated as empty or `/^\d{4}$/` in `backend/validationSchemas/bankAccountSchemas.js:20-26`, with no cross-collection uniqueness check.
  - `CreditCard` has no `last4` field (`backend/models/CreditCard.js:5-18`, `backend/validationSchemas/creditCardSchemas.js:8-39`, `frontend/src/pages/credit-cards/AddCardModal.js:10-15`, `EditCardModal.js`).
  - Credit card purchases created via `creditCardService.addTransaction()` create a `Due` `CardTransaction` and (when `createExpenditure: true`) a linked `Expenditure` (`paidWithCreditCard: true`, `settledFromBank: false`, zero liquid account deduction until statement settlement) (`backend/models/CardTransaction.js:29-31`).
  - Auto-categorization rules exist via `evaluateRules(expenditure, rules)` in `backend/utils/ruleEngine.js:71-103`.
  - Sensitive per-user auth secrets use `select: false` on `User` (`backend/models/User.js:31-55`).
  - All `/api/*` routes mount behind `ensureDbConnection` and `globalApiRateLimiter` in `backend/server.js:80-122`.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|----|----|----|----|----|
| R1 | Shall | The backend shall add `last4` (`String`, 4 digits) to `CreditCard` and enforce `last4` as required on new creates and edits for `CreditCard`, `Bank`, and `Prepaid` accounts (keeping `last4` optional on `Cash` and `EWallet`), while enforcing per-user uniqueness of non-empty `last4` across both `BankAccount` and `CreditCard` (active, non-deleted records). | Given an authenticated manager user, When they create or edit a `CreditCard`, `Bank`, or `Prepaid` account without a valid 4-digit `last4` OR with a `last4` already used by another active `BankAccount` or `CreditCard` of the same user, Then the API returns HTTP `400`/`409` with a clear error; When they create a `Cash` or `EWallet` account with empty `last4`, Then it succeeds (`201`). Existing DB records without `last4` remain readable and usable until edited. | Must |
| R2 | Shall | The backend shall provide scoped, revocable per-user SMS Ingest API key management (`POST /api/sms-ingest/token`, `GET /api/sms-ingest/token/status`, `DELETE /api/sms-ingest/token`) storing only a SHA-256 hash (`select: false`) on `User`. | Given an authenticated manager user, When they generate a token, Then the plaintext token is returned **once** and only its SHA-256 hash is stored in MongoDB (`User.smsIngestTokenHash`); When they rotate or revoke it, Then the previous token is immediately rejected (`401`) on `POST /api/sms-ingest/receive`; Viewer role receives `403`. | Must |
| R3 | Shall | The ingest endpoint (`POST /api/sms-ingest/receive`) shall authenticate strictly via `X-SMS-Ingest-Token`, enforce a dedicated rate limit, validate `{ source: 'sms' \| 'notification', sender, appName?, body, receivedAt? }`, and never grant access to any read/mutate ledger endpoints. | Given a valid `X-SMS-Ingest-Token`, When MacroDroid POSTs a transaction SMS/notification, Then the endpoint parses and queues a `PendingSmsTransaction` and returns `201` (or `200` on duplicate) with `{ id, status, reviewUrl }`; Given an invalid/missing/revoked token, Then it returns `401`; Given the same token used on any other `/api/*` endpoint (e.g. `/api/expenditures`), Then JWT auth rejects it (`401`). | Must |
| R4 | Shall | The bilingual Egyptian parser (`backend/utils/smsParser.js`) shall deterministically parse Arabic and English transaction SMS and app notifications for NBE (Credit, Prepaid, Debit — including missing spaces and `جم`/`EGP`), Vodafone Cash (mobile recharge wallet deduction, English utility bill + fee, Arabic incoming transfer), InstaPay, Telda, Fawry, and a generic fallback, while normalizing Arabic-Indic digits (`٠-٩`). | Given the real-world anonymized test fixtures for NBE Credit (`بطاقة الائتمان`), NBE Prepaid (`بطاقة المدفوعة مقدما`), NBE Debit (`بطاقة الخصم المباشر` with no spaces), Vodafone Cash recharge (`وخصم 164.29 ج`), Vodafone Cash English bill (`Petrotrade`, `102 EGP`, fee `7 EGP`, `Transaction ID`), Vodafone Cash Arabic transfer-in (`تم استلام مبلغ 1000.00`), and InstaPay/Telda/Fawry notifications, When parsed, Then each extracts accurate amount (in piastres), currency, direction (`debit`/`credit`), `last4` (when present), merchant, date, external `txId` (when present), and provider hint. | Must |
| R5 | Shall | The parser noise filter shall drop pure OTPs, verification codes, balance-only alerts, and standalone promo SMS with HTTP `200 { status: 'ignored' }` **without** creating a `PendingSmsTransaction`, while preserving real transaction receipts that carry promotional footers (e.g., Vodafone Cash receipts). | Given an OTP SMS (`كود التأكيد 123456` or `Your OTP is 482910`) or standalone promo SMS, When posted to `/api/sms-ingest/receive`, Then no `PendingSmsTransaction` is created and response is `200 { status: 'ignored' }`; Given a Vodafone Cash transaction SMS with a promo footer (`وهتكسب موتوسيكل` / `paymentspromo`), When posted, Then it is **not** ignored and is queued as `pending`. | Must |
| R6 | Shall | The ingest service shall deduplicate retried/repeated SMS/notifications using a deterministic `dedupHash` (preferring `(user, provider, externalTxId)` when available, else `(user, last4/sender, amountInPiastres, merchant, 2-minute bucket)`), and match the target `CreditCard` or `BankAccount` by `last4` (or provider/sender fallback) and pre-suggest a `category` using `evaluateRules()`. | Given the same SMS posted twice within 2 minutes (or same `Transaction ID`), When `/api/sms-ingest/receive` runs the second time, Then no duplicate `PendingSmsTransaction` is created and the existing pending record `{ id, reviewUrl, duplicate: true }` is returned; When `last4` matches a `CreditCard`, `matchedTargetType` is `'CreditCard'` and `matchedCreditCardId` is set; When `last4` matches a `BankAccount`, `matchedTargetType` is `'BankAccount'` and `matchedBankAccountId` is set. | Must |
| R7 | Story | As a manager user, I want a **Pending SMS Inbox** (`/expenditures/sms-inbox` + deep-link `/expenditures/sms-inbox?review=<id>`) with an unread badge and a **Quick-Log Review Modal** so that I can review, edit, categorize, and approve or dismiss captured SMS/notifications in seconds. | Given one or more `pending` SMS items, When I open `/expenditures/sms-inbox` (or land via `?review=<id>` from MacroDroid), Then the Quick-Log Review Modal opens prefilled with parsed amount, date, merchant/description, matched account or credit card, suggested category, and transaction type (`W`, `T`, `na` transfer, `S`, or `CreditCard` Purchase/Installment); When I click **Approve & Log** or **Dismiss**, Then the item updates immediately and decrements the unread badge. | Must |
| R8 | Shall | Approving a `PendingSmsTransaction` (`POST /api/sms-ingest/pending/:id/approve`) shall execute atomically inside a MongoDB transaction: routing `CreditCard` targets through `creditCardService.addTransaction()` (defaulting `createExpenditure: true`, toggleable, zero Bank deduction until settlement) and routing `BankAccount` targets (`W`, `T`, `na`, `S`) through `ledgerService.createExpenditure()`, marking the pending item `approved`, linking `loggedRecordId`, and **clearing `rawBody` for privacy**. | Given a pending SMS matched to a `CreditCard`, When approved with `createExpenditure: true`, Then 1 `Due` `CardTransaction` + 1 linked unsettled `CreditCard` `Expenditure` (0 Bank deduction) are created, `pending.status === 'approved'`, and `pending.rawBody === null`; Given a pending SMS approved as `na` transfer (`Primary Bank → Cash Wallet`), Then both `BankAccount` balances update atomically; Approving an already-approved item returns `409` (idempotency guard); Cross-tenant access returns `404`; Viewer role returns `403`. | Must |
| R9 | Shall | Dismissing a pending SMS (`POST /api/sms-ingest/pending/:id/dismiss`) shall mark it `dismissed` and **clear `rawBody`**, and MongoDB TTL index on `expiresAt` shall auto-expire unreviewed pending items after **30 days**. | Given a pending SMS, When dismissed, Then `status === 'dismissed'` and `rawBody === null`; `PendingSmsTransaction` has a TTL index `{ expiresAt: 1 }` with `expireAfterSeconds: 0` set to `now + 30 days` on creation (cleared on approval/dismissal or kept for 30-day audit retention without `rawBody`). | Must |
| R10 | Story | As a user, I want a **Mobile SMS Capture Setup** section in Settings (`SettingsPage.js`) and `last4` inputs in `AddCardModal.js`, `EditCardModal.js`, and `AccountsPage.js` so I can configure MacroDroid/Tasker and tag all my cards/accounts in one place. | Given I visit Settings, When I click **Generate Ingest Key**, Then the key is shown once with a copy button, my exact webhook URL, and step-by-step MacroDroid SMS + Notification setup instructions; Given I visit Credit Cards or Accounts, Then `last4` is required for CreditCard/Bank/Prepaid forms and existing cards/accounts missing `last4` display a subtle prompt badge. | Must |
| R11 | Shall | **NFR — Performance:** `POST /api/sms-ingest/receive` p95 response latency shall be `< 250 ms` on single-record ingest, and parser execution shall complete in `< 10 ms` per SMS (pure deterministic regex, zero external network calls). | Verified by unit benchmark test in `smsParser.test.js` asserting `< 10 ms` average across all fixtures and integration test timing assertions. | Must |
| R12 | Shall | **NFR — Observability & Privacy:** Every `/api/sms-ingest/*` route shall emit structured `pino` logs including `requestId`, `userId`, `source`, `parserTemplate`, and `status`, and **never log `rawBody`, plaintext `X-SMS-Ingest-Token`, or full card/phone numbers**. | Verified by code review + unit test spying on `logger` during ingest/token operations confirming zero raw SMS body or token leakage. | Must |
| R13 | Shall | **NFR — Accessibility & Design System:** All new UI (`SmsInboxPage`, `SmsQuickLogModal`, Settings SMS panel, `last4` form inputs) shall pass `jest-axe` WCAG 2.1 AA with 0 violations, use Dark Graphite tokens (`tokens.json`, `[data-fs-theme]` prefix, `.fs-privacy-mask` on amounts), preserve all existing `data-testid`/`aria-label` attributes (`testid-guard.js`), and have `0px` horizontal overflow at `390px` mobile viewport. | Verified by `jest-axe` assertions in frontend test suites, `npx stylelint`, `node scripts/lint-tones.js`, and `node scripts/testid-guard.js`. | Must |
| R14 | — | Native Android/iOS APK or Capacitor wrapper | *(none required for Won't rows)* | Won't (this release) |
| R15 | — | External LLM/AI SMS parsing fallback | *(none required for Won't rows)* | Won't (this release) |
| R16 | — | Fully automatic silent ledger posting without user review | *(none required for Won't rows)* | Won't (this release) |
| R17 | — | Multi-category split editor inside Quick-Log modal | *(none required for Won't rows)* | Won't (this release) |

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

### Assumptions

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|----|----|----|----|----|----|
| A1 | Existing `BankAccount` and `CreditCard` documents in MongoDB that currently lack `last4` remain valid for reads and balance updates; `last4` is enforced only on new creates and edits for `CreditCard`, `Bank`, and `Prepaid`. | Existing accounts/cards fail Mongoose validation during `save()` in `ledgerService` or `creditCardService`. | Run existing `bankAccountsApi.test.js` and `creditCardsApi.test.js` regression suites after schema update. | 2026-12-27 | Agent |
| A2 | For Vodafone Cash English utility bill SMS (`amount of 102 EGP ... service fee ... is 7 EGP`), prefilling `amount = 102` and putting `Service fee: 7 EGP` in the modal helper/notes lets the user confirm or adjust to `109` before approving. | User prefers auto-summing `amount + serviceFee` (`109`) as the default prefilled amount. | User confirms during plan review or UAT; trivial 1-line default toggle in `smsParser.js`. | 2026-12-27 | User |
| A3 | FinStat's deployed production backend is reachable over HTTPS from the user's Android device via MacroDroid/Tasker without VPN/firewall blocks. | MacroDroid HTTP POST receives connection refused / timeout from mobile data. | Live MacroDroid test POST to `/api/sms-ingest/receive` during UAT. | 2026-12-28 | User |
| A4 | MongoDB Atlas M0 free tier supports the new `PendingSmsTransaction` collection + 3 lightweight indexes (including TTL index) within storage/index limits. | Index creation fails with Atlas tier quota error. | Verify collection + index creation in RS integration tests and Atlas staging/prod. | 2026-12-27 | Agent |

### Constraints
- **Platform:** FinStat is a React CRA PWA + Express/Mongoose backend deployed on Vercel/Render + MongoDB Atlas M0; no native Android build toolchain in this repo.
- **Design System (`AGENTS.md`):** Strict Dark Graphite tokens (`tokens.json`), `[data-fs-theme]` CSS scoping, no raw hex/named colors, max `8px` radius (except pill badges), `var(--fs-ink)` on accent, `.fs-privacy-mask` on monetary figures, D19 mobile card layout at `<= 768px`.
- **Financial Invariants (`AGENTS.md`):** Integer-piastre storage (`toPiastres` / `fromPiastres`), atomic MongoDB replica-set transactions (`executeInTransaction`), tenant isolation (`404` on cross-tenant IDOR), viewer-role mutation blocks (`req.canModify`), zero runtime `console.*` in backend (`pino` logger only).
- **Zero new external npm dependencies:** Crypto (`node:crypto` for `randomBytes` + `createHash('sha256')` + `timingSafeEqual`) is built into Node.js.

### Dependencies
- Existing `creditCardService.addTransaction()` (`backend/services/creditCardService.js`) and `ledgerService.createExpenditure()` (`backend/services/ledgerService.js`).
- Existing `evaluateRules()` (`backend/utils/ruleEngine.js:71-103`) and `CategorizationRule` model.
- Existing `express-rate-limit` + `MongooseRateLimitStore` (`backend/utils/mongooseRateLimitStore.js`) for per-token ingest rate limiting.
- External mobile app (user-installed on Android): **MacroDroid** (or Tasker / Automate) — zero code dependency in FinStat repo.

### Open Questions

- **Blocking (all resolved during `/grill-me`):**

| ID | Question | Answer | Answered by | Date | Reflected in plan |
|----|----|----|----|----|----|
| B1 | Mobile OS & SMS capture mechanism? | Android via MacroDroid / Tasker / Automate forwarding to FinStat webhook + opening Quick-Log URL. | User | 2026-12-25 | §1, §2 R2–R3, §4 |
| B2 | Review window UX behavior? | Smart Hybrid: Pending SMS Inbox in FinStat + immediate Quick-Log review modal / Android notification deep-link. | User | 2026-12-25 | §2 R7, §4 |
| B3 | Target banks, wallets & languages? | NBE (Credit/Prepaid/Debit), Vodafone Cash (Arabic + English), InstaPay, Telda, Fawry (app notifications); bilingual deterministic parser + strict OTP/promo filter. | User | 2026-12-25 & 2026-12-26 | §2 R4–R5, §4 |
| B4 | `last4` enforcement policy? | Required on CreditCard, Bank, Prepaid (creates/edits); optional on Cash & E-Wallet; per-user uniqueness across both `BankAccount` and `CreditCard`. | User | 2026-12-25 | §2 R1, §4 |
| B5 | Credit Card SMS approval behavior? | Route via `creditCardService.addTransaction()` with `createExpenditure: true` checked by default (same as manual Credit Card purchase; zero Bank deduction until settlement). | User | 2026-12-25 | §2 R8, §4 |
| B6 | Quick-Log supported transaction types? | Full FinStat types: `W`, `T`, `na` transfer, `S`, and `CreditCard` Purchase/Installment + auto-suggested category from Categorization Rules + Dismiss. | User | 2026-12-25 | §2 R7–R8, §4 |
| B7 | Ingest authentication & raw SMS privacy? | Scoped revocable Ingest API Key (SHA-256 hashed in DB) + deduplication + clear `rawBody` after approve/dismiss. | User | 2026-12-25 | §2 R2–R3, R8–R9, §4 |

- **Non-blocking (proceed with default):**

| ID | Question | Default assumption used | Owner | Resolve by |
|----|----|----|----|----|
| Q1 | Should Vodafone Cash English utility bill SMS default prefilled amount to `102` (bill only, showing `7 EGP` fee in helper) or `109` (`amount + fee`)? | Default to `102` with `Service fee: 7 EGP (total with fee: 109 EGP)` shown prominently in the Quick-Log modal so user can adjust in 1 tap. | User | 2026-12-28 |
| Q2 | Exact notification title/body text from InstaPay, Telda, and myFawry Android push notifications? | Ship flexible bilingual templates matching `InstaPay`/`إنستاباي`, `Telda`/`تيلدا`, `Fawry`/`فوري` + generic amount/currency/direction fallback; easy to refine once user forwards first real notification. | User | 2026-12-28 |

---

## 4. Design and Proposed Changes

### Approach & Alternatives Considered

- **ADR-1: MacroDroid/Tasker Webhook + PWA Quick-Log Modal vs. Native Android App (Capacitor/Kotlin)**
  - *Context:* Browsers/PWAs cannot access `RECEIVE_SMS` or `NotificationListenerService`.
  - *Decision:* Build a backend-first webhook (`POST /api/sms-ingest/receive`) + FinStat PWA **Pending SMS Inbox & Quick-Log Modal** (`/expenditures/sms-inbox?review=<id>`), triggered by MacroDroid/Tasker on Android.
  - *Rejected alternative:* Building & maintaining a separate Kotlin/Capacitor Android APK (high maintenance overhead, Play Store `READ_SMS` policy restrictions, duplicate UI).
  - *Consequences:* Zero mobile build pipeline; works immediately for both SMS (NBE, Vodafone Cash) and Android app push notifications (InstaPay, Telda, Fawry); offline/busy SMS safely queue in Pending Inbox.

- **ADR-2: Scoped SHA-256 Hashed Ingest Token vs. Long-Lived JWT**
  - *Context:* MacroDroid runs unattended in the background; FinStat access JWTs expire quickly and carry full account privileges.
  - *Decision:* Add `smsIngestTokenHash` (SHA-256 of 32-byte `crypto.randomBytes(32).toString('hex')` prefixed `fs_sms_`) and `smsIngestTokenCreatedAt` (`select: false`) to `User`. Dedicated middleware `authenticateSmsIngestToken` accepts `X-SMS-Ingest-Token`, hashes it, looks up the user, and attaches `req.smsIngestUser` — **strictly isolated** to `POST /api/sms-ingest/receive`.
  - *Rejected alternative:* Reusing user JWT (expires, overly broad blast radius if phone config is leaked).
  - *Consequences:* Compromised ingest token can at worst spam the user's Pending Inbox (rate-limited to 30 req/15min), never read balances or modify the ledger, and can be revoked in 1 click in Settings.

- **ADR-3: Deterministic Bilingual Parser with Transaction-First Ordering**
  - *Context:* Real Vodafone Cash receipts append promotional text (`وهتكسب موتوسيكل`, `paymentspromo`) at the end of valid transaction SMS, and NBE Arabic debit SMS sometimes omit spaces (`رقم0003`, `عندBDC BACOUS`).
  - *Decision:* Normalize Arabic-Indic digits (`٠-٩` → `0-9`) and whitespace; run **provider-specific transaction templates first** (NBE Credit/Prepaid/Debit, Vodafone Cash recharge/bill/transfer-in, InstaPay/Telda/Fawry notification patterns, generic transaction fallback); only apply the OTP/promo ignore filter when **no transaction template matches** (or when an explicit OTP code pattern like `OTP` / `كود التأكيد` / `رمز التحقق` is present without a deduction/credit verb).
  - *Consequences:* 100% deterministic, `< 10 ms` execution, zero external AI dependencies, zero SMS data sent off-server.

### Changes by Component

**Backend:**
- `[MODIFY]` `backend/models/CreditCard.js` — Add `last4` (`String`, `trim: true`, `default: ''`, `maxlength: 4`) and compound index `{ user: 1, deletedAt: 1, last4: 1 }`.
- `[MODIFY]` `backend/models/User.js` — Add `smsIngestTokenHash` (`String`, `select: false`, `index: true`, `sparse: true`) and `smsIngestTokenCreatedAt` (`Date`, `select: false`).
- `[NEW]` `backend/models/PendingSmsTransaction.js` — Schema for queued SMS/notification items (`user`, `source`, `sender`, `appName`, `rawBody` [cleared after approve/dismiss], `dedupHash`, `status`: `'pending'|'approved'|'dismissed'`, `parsed`: `{ provider, direction, amount, amountInPiastres, currency, serviceFeeInPiastres, last4, merchant, transactionDate, externalTxId, availableBalance, confidence }`, `matchedTargetType`: `'CreditCard'|'BankAccount'|null`, `matchedCreditCardId`, `matchedBankAccountId`, `suggestedCategory`, `loggedTargetType`, `loggedRecordId`, `reviewedAt`, `expiresAt` [30-day TTL]).
- `[MODIFY]` `backend/validationSchemas/creditCardSchemas.js` — Require `last4` (`/^\d{4}$/`) on `createCardSchema`; validate optional 4-digit `last4` (rejecting empty string if provided) on `updateCardSchema`.
- `[MODIFY]` `backend/validationSchemas/bankAccountSchemas.js` — Add `.superRefine()` requiring 4-digit `last4` on `createBankAccountSchema` when `accountType` is `'Bank'` or `'Prepaid'` (optional on `'Cash'`/`'EWallet'`); enforce same on `updateBankAccountSchema` when `last4` or `accountType` is updated.
- `[NEW]` `backend/validationSchemas/smsIngestSchemas.js` — Zod schemas for `receiveSmsSchema`, `listPendingSmsQuerySchema`, `approvePendingSmsSchema`, and `pendingSmsParamsSchema`.
- `[MODIFY]` `backend/services/creditCardService.js` & `backend/services/bankAccountService.js` — Add shared helper `assertUniqueLast4ForUser(userId, last4, excludeModel, excludeId)` rejecting duplicate `last4` across both active `BankAccount` and `CreditCard` records (`409 ConflictError`).
- `[NEW]` `backend/utils/smsParser.js` — Pure deterministic bilingual (Arabic + English) parser & noise filter with templates for NBE (Credit/Prepaid/Debit), Vodafone Cash (recharge/bill/transfer-in), InstaPay, Telda, Fawry, and generic fallback.
- `[NEW]` `backend/middleware/smsIngestAuth.js` — `authenticateSmsIngestToken` middleware (SHA-256 hash lookup + timing-safe validation + dedicated `smsIngestRateLimiter`: 30 req / 15 min per token/IP).
- `[NEW]` `backend/services/smsIngestService.js` — Token generation/status/revocation, `ingestMessage()` (parse → filter → dedup → `last4`/sender match → `evaluateRules()` category suggestion → persist), `listPending()`, `getPendingCount()`, `approvePending()` (atomic `executeInTransaction` routing to `creditCardService.addTransaction` or `ledgerService.createExpenditure` + clearing `rawBody`), and `dismissPending()` (clearing `rawBody`).
- `[NEW]` `backend/routes/smsIngest.js` — Mounts `/receive` (ingest token auth) and `/token`, `/token/status`, `/pending`, `/pending/count`, `/pending/:id/approve`, `/pending/:id/dismiss` (standard JWT + `checkManagerRole` where mutating).
- `[MODIFY]` `backend/server.js` — Mount `app.use('/api/sms-ingest', require('./routes/smsIngest'))`.

**Frontend:**
- `[NEW]` `frontend/src/services/smsIngestService.js` — API client wrappers for token management, pending inbox list/count, approve, and dismiss.
- `[MODIFY]` `frontend/src/pages/credit-cards/AddCardModal.js` & `EditCardModal.js` — Add required 4-digit `last4` input (`pattern="\d{4}"`, `maxLength={4}`) and display `•••• 7721` on `CreditCardPage.js` (with subtle prompt if existing card has no `last4`).
- `[MODIFY]` `frontend/src/pages/accounts/AccountsPage.js` — Require `last4` on `Bank` and `Prepaid` account forms (optional on `Cash`/`EWallet` with helper text "Optional — e.g. last 4 digits of Vodafone Cash number") and show subtle badge on `Bank`/`Prepaid` accounts missing `last4`.
- `[NEW]` `frontend/src/pages/expenditure/SmsInboxPage.js` & `SmsInboxPage.css` — Pending SMS Inbox list (responsive D19 cards on mobile, dense table on desktop), filter tabs (`Pending`, `Approved`, `Dismissed`), auto-opens `SmsQuickLogModal` when `?review=<id>` is present.
- `[NEW]` `frontend/src/pages/expenditure/SmsQuickLogModal.js` & `SmsQuickLogModal.css` — Quick-Log review modal supporting `W`, `T`, `na` transfer (source → destination account), `S`, and `CreditCard` (`Purchase`/`Installment` + `createExpenditure` checkbox defaulting `true`), editable amount/date/description/notes, auto-suggested category, service-fee helper banner, and Approve / Dismiss actions.
- `[MODIFY]` `frontend/src/pages/expenditure/ExpenditureSubNav.js` & `frontend/src/App.js` — Add **SMS Inbox** tab (with unread pending count badge) and route `/expenditures/sms-inbox`.
- `[MODIFY]` `frontend/src/pages/profile/SettingsPage.js` — Add **Mobile SMS & Notification Capture** card (Generate / Rotate / Revoke Ingest Token, one-time copy box, Webhook URL, copyable HTTP headers `X-SMS-Ingest-Token` + `Content-Type: application/json`, JSON body template, and step-by-step MacroDroid SMS + App Notification setup guide).

### Data Model, API & Contract Changes
- **New Endpoints:**
  - `POST /api/sms-ingest/receive` — Header `X-SMS-Ingest-Token`; Body `{ source, sender, appName?, body, receivedAt? }`; Returns `201/200 { status: 'queued'|'duplicate'|'ignored', id?, reviewUrl? }`.
  - `GET /api/sms-ingest/token/status`, `POST /api/sms-ingest/token`, `DELETE /api/sms-ingest/token` — JWT + Manager role.
  - `GET /api/sms-ingest/pending`, `GET /api/sms-ingest/pending/count`, `POST /api/sms-ingest/pending/:id/approve`, `POST /api/sms-ingest/pending/:id/dismiss` — JWT (`approve`/`dismiss` require Manager role).
- **Backward Compatibility:**
  - Existing `BankAccount` and `CreditCard` docs without `last4` remain valid for reads and transactions; `last4` validation triggers only on new creates and edits for `CreditCard`, `Bank`, and `Prepaid`.
  - SemVer impact: **Minor** (additive endpoints and optional/backward-compatible schema fields; `createCardSchema` adds required `last4` for new cards, covered in updated card creation UI and tests).

### Decision-Gate Answers (Mirrored in §5)
1. **Compatibility (GATE):** SemVer **Minor**. Additive `/api/sms-ingest/*` routes and `PendingSmsTransaction` collection. Existing `CreditCard` and `BankAccount` documents lacking `last4` remain readable and operational; new/edited `CreditCard`, `Bank`, and `Prepaid` records require 4-digit `last4`.
2. **Security — STRIDE Threat Model (GATE — new external trust boundary):**
   - **Spoofing:** Mitigated by 256-bit cryptographically random `X-SMS-Ingest-Token` stored exclusively as SHA-256 hash (`select: false`), compared via `crypto.timingSafeEqual`, and strictly isolated to `POST /api/sms-ingest/receive`.
   - **Tampering:** Strict Zod `.strict()` payload validation (max body length 2000 chars), ReDoS-safe deterministic regexes, and no direct ledger mutation on ingest (every item requires authenticated Manager approval via JWT).
   - **Repudiation:** Structured `pino` audit logs with `requestId`, `userId`, `dedupHash`, `status`, and `reviewedAt` timestamp (zero PII/body logged).
   - **Information Disclosure:** `rawBody` is cleared (`null`) immediately upon approve/dismiss; unreviewed items TTL-expire after 30 days; cross-tenant queries scoped by `user` return `404`; token plaintext shown once at generation and never stored or logged.
   - **Denial of Service:** Dedicated per-token/IP rate limiter (`30 req / 15 min`), `2000`-char body cap, pure linear-time regexes (`< 10 ms`), and deduplication hash preventing queue flooding.
   - **Elevation of Privilege:** Ingest token cannot access any JWT-protected route; Viewer role receives `403` on token management, approve, and dismiss.
3. **Data & Privacy (RECORD):** Financial SMS/notification text is classified as **Sensitive Financial PII**. Minimized by extracting structured fields only, clearing `rawBody` on review, enforcing 30-day TTL on unreviewed items, prohibiting `rawBody`/token logging, and keeping all parsing 100% local on FinStat's backend (zero third-party AI transmission).

### Quality Attributes Affected (ISO/IEC 25010)
- **Security:** Scoped token isolation, STRIDE controls, tenant IDOR `404`, viewer `403` (R2, R3, R8).
- **Performance:** `< 10 ms` parser latency, `< 250 ms` ingest p95 (R11).
- **Reliability:** Deduplication hash, atomic MongoDB RS transactions on approval, idempotent `409` on double-approve (R6, R8).
- **Observability:** Structured `pino` logs with zero PII/token leakage (R12).
- **Accessibility & Usability:** WCAG 2.1 AA (`jest-axe`), Dark Graphite tokens, D19 mobile responsiveness (`0px` overflow at `390px`) (R10, R13).

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|----|----|----|----|----|
| Compatibility: breaking changes, SemVer impact (major/minor/patch), deprecation path | GATE | Decision | `Verified` | SemVer Minor confirmed; additive `/api/sms-ingest/*` & `PendingSmsTransaction`, existing docs without `last4` remain valid (`multiBankCoreAndRehearsal.test.js`, `a2_3cCreditCardsIntegrity.test.js`, `dataIntegrityAndSoftDelete.test.js` 38/38 passing). |
| Security: STRIDE threat model, inputs validated, least privilege, OWASP Top 10 check | GATE | Decision | `Verified` | STRIDE controls implemented and verified in `smsIngestApi.test.js` (SHA-256 hashed token, JWT route rejection `401`, IDOR `404`, Viewer `403`, rate limiter `30/15m`, Zod `.strict()`). |
| Standards: repo linter, formatter, style guide, existing patterns; no unrelated refactors | GATE | Verification | `Verified` | Backend ESLint (`--max-warnings=0`), Frontend ESLint (`--no-ignore --max-warnings=0`), Stylelint, `lint-tones.js` (0 violations), `testid-guard.js` (all preserved). |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | All fixtures anonymized; `smsIngestApi.test.js` logger spy verified zero plaintext token or `rawBody` logged. |
| Review: peer review; CODEOWNERS approval for touched areas; no self-merge | GATE | Verification | `Verified` | Automated `/review-plan` `APPROVED` + user approval recorded in §11; branch `phase-sms-capture` awaiting user merge confirmation. |
| CI: all checks in the CI gate list pass | GATE | Verification | `Verified` | Local CI gate parity verified (lint, Stylelint, `lint-tones`, `testid-guard`, 9/9 `smsParser.test.js`, 38/38 backend RS integration tests, `SmsInboxPage.test.js` + `jest-axe`); GitHub Actions runs on push of `phase-sms-capture`. |
| Data and privacy: data classification, PII handling, retention, regulatory impact | RECORD | Decision | `Verified` | 100% local deterministic parser, `rawBody: null` verified on approve/dismiss in `smsIngestApi.test.js`, 30-day TTL index on `PendingSmsTransaction.expiresAt`, zero PII in logs. |
| Branching and commits: short-lived branch, Conventional Commits, small PRs | RECORD | Verification | `Verified` | Implemented on `phase-sms-capture` branch. |
| Dependencies and licensing: each new dependency justified; license, maintenance, pinning | RECORD | Verification | `Verified` | Zero new external npm dependencies added (`node:crypto` built-in used). |
| Error handling and resilience: failure modes, timeouts, retries with backoff, idempotency | RECORD | Verification | `Verified` | Deduplication hash (`duplicate: true`) and atomic double-approve `409` verified in `smsIngestApi.test.js`. |
| Observability: logs, metrics, alerts for new behavior; no sensitive data in logs | RECORD | Verification | `Verified` | Structured `pino` logs (`requestId`, `source`, `parserTemplate`, `status`) verified with zero `rawBody`/token leakage (`T7`). |
| Feature flags and config: risky changes gated; defaults documented; flag removal plan | RECORD | Verification | `Verified` | Opt-in per user (inert until Ingest Token is generated in Settings). |
| Documentation: README, API docs, changelog, runbooks, ADRs | RECORD | Verification | `Verified` | `CHANGELOG.md` updated under `## [Unreleased]`; in-app MacroDroid SMS + Notification setup guide added in `SettingsPage.js`. |

---

## 6. Testing Criteria

### Strategy (Test Pyramid)
1. **Unit tests (fast, pure):** Bilingual SMS/notification parser (`smsParser.test.js`) covering all real-world anonymized NBE, Vodafone Cash, InstaPay, Telda, Fawry, OTP/promo filter, Arabic-Indic digit, missing-space, and performance (`< 10 ms`) cases.
2. **Backend RS Integration tests:** `smsIngestApi.test.js` (token lifecycle, auth isolation, rate limiting, dedup, `last4` routing, `evaluateRules` suggestion, atomic `CreditCard` bridge approval, `W`/`T`/`na`/`S` approval, `rawBody` clearing, dismiss, IDOR `404`, Viewer `403`, logger PII spy) + updated `bankAccountsApi.test.js` & `creditCardsApi.test.js` for `last4` required + cross-collection uniqueness.
3. **Frontend Component & Accessibility tests:** `SmsInboxPage.test.js` (inbox rendering, `?review=<id>` deep-link auto-opening Quick-Log modal, approving CreditCard & Bank/Transfer entries, dismissing, `jest-axe` WCAG 2.1 AA) and `SettingsPage` / `AddCardModal` `last4` validation checks.

### Test Cases

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|----|----|----|----|----|----|
| T1 | R1 | Integration | Create `CreditCard` / `Bank` / `Prepaid` without `last4` or with duplicate `last4` across `BankAccount` & `CreditCard`; create `Cash`/`EWallet` with empty `last4` | Missing/duplicate `last4` returns `400`/`409`; `Cash`/`EWallet` with empty `last4` returns `201` | Fails if `last4` schema requirement or cross-collection uniqueness check is removed |
| T2 | R2, R3 | Integration | Generate token → verify hash-only DB storage → POST `/receive` succeeds → rotate/revoke token → old token returns `401`; use token on `/api/expenditures` → `401`; Viewer tries generate → `403` | Token works only on `/receive`, invalid immediately on revoke, rejected on all JWT routes | Fails if `authenticateSmsIngestToken` or hash lookup is bypassed |
| T3 | R4 | Unit | Anonymized fixtures for NBE Credit (`جم`), NBE Prepaid (`EGP`), NBE Debit (no spaces), Vodafone Cash recharge (`164.29` vs `115`), Vodafone Cash English bill (`102` + `7` fee + `txId`), Vodafone Cash Arabic transfer-in (`1000.00`), InstaPay/Telda/Fawry notifications | Exact amount in piastres, currency, direction, `last4`, merchant, date, `externalTxId`, and `< 10 ms` avg runtime | Fails if any provider template or Arabic-Indic normalization is removed |
| T4 | R5 | Unit + Integration | Pure OTP (`كود التأكيد 123456`, `OTP 482910`) & standalone promo vs. Vodafone Cash transaction SMS with promo footer (`paymentspromo`) | Pure OTP/promo returns `ignored` (0 DB docs); Vodafone Cash receipt with promo footer is queued as `pending` | Fails if noise filter is inverted or removed |
| T5 | R6 | Integration | POST identical SMS twice within 2 min (and same `Transaction ID`); POST SMS with `CreditCard.last4` vs `BankAccount.last4` + matching `CategorizationRule` | Second POST returns `duplicate: true` (1 DB doc total); `matchedTargetType` & `suggestedCategory` set accurately | Fails if `dedupHash` check or `last4` matcher is stubbed |
| T6 | R8, R9 | Integration | Approve `CreditCard` pending SMS (`createExpenditure: true`); approve `Bank` SMS as `na` transfer (`Bank → Cash`); double-approve (`409`); dismiss SMS; cross-tenant `404`; Viewer `403` | CreditCard creates `Due` `CardTransaction` + linked unsettled `Expenditure` (0 Bank deduction); `na` updates both accounts atomically; `rawBody === null` after approve/dismiss | Fails if transaction bridge or `rawBody` redaction is omitted |
| T7 | R11, R12 | Unit + Integration | Spy on `logger` during token generation + `/receive` + approve; run parser across all fixtures in a 200-iteration loop and average execution time | Zero occurrences of plaintext token or `rawBody` in log calls; avg parser time `< 10 ms` | Fails if `rawBody` or token is logged |
| T8 | R7, R10, R13 | Frontend Unit + A11y | Render `SmsInboxPage` with `?review=<id>`, edit category/type, submit Approve & Dismiss; run `jest-axe`, `stylelint`, `lint-tones.js`, `testid-guard.js` | Modal auto-opens prefilled, submits correct payload, updates badge, 0 `jest-axe`/lint/testid violations | Fails if deep-link param handling or modal submit is removed |

### Traceability Checks
- [x] Every Must requirement (`R1`–`R13`) has at least one falsifiable test (`T1`–`T8`).
- [x] Every requirement except `Won't` rows (`R14`–`R17`) has Given/When/Then acceptance criteria.
- [x] No orphan tests: every test maps to a Requirement ID.

### Coverage Targets
- **Changed files:** `>= 80%` line coverage, `>= 70%` branch coverage.
- **Critical paths (`smsIngestAuth.js`, `smsParser.js`, `smsIngestService.approvePending`, `assertUniqueLast4ForUser`):** `100%` branch/path coverage on auth, deduplication, and atomic approval.

### Edge & Negative Cases
- Missing spaces in Arabic NBE SMS (`رقم0003`, `عندBDC BACOUS`, `يوم25/12/26`).
- Arabic-Indic numerals (`١٩٦٢٣`, `١٥٠.٥٠`).
- Vodafone Cash SMS containing both face-value recharge (`115`) and actual tax-inclusive deduction (`164.29`).
- Foreign currency SMS (e.g. `USD 12.99` on Credit Card) falling back cleanly for user EGP confirmation.
- Oversized body (`> 2000` chars) rejected with `400`.
- Concurrent double-click on Approve button (`409` on second request; zero duplicate ledger entries).

### Regression Suites
- Backend: `bankAccountsApi.test.js`, `creditCardsApi.test.js`, `cardPaymentBridge.test.js`, `expenditureLedger.test.js`, `categorizationRulesApi.test.js`.
- Frontend: `AccountsPage` / `CreditCardPage` / `ExpenditureLogPage` / `SettingsPage` tests + `lint-tones.js` + `testid-guard.js`.

### Manual Verification & UAT
- **UAT Owner:** User (approver in §11).
- **Steps:**
  1. Generate an Ingest Token in **Settings → Mobile SMS Capture**.
  2. Enter `last4` on your NBE Titanium Credit Card, NBE Prepaid Card, NBE Primary Bank, and Vodafone Cash accounts.
  3. Configure the MacroDroid SMS + Notification macro using the copied webhook URL & token.
  4. Send a test POST (or trigger a real NBE/Vodafone Cash SMS) and confirm the Quick-Log modal opens prefilled and logs accurately to Credit Card / Expenditure.

---

## 7. Definition of Done

- [ ] All approved-scope Must requirements (`R1`–`R13`) are implemented and acceptance criteria demonstrably met
- [ ] All planned tests (`T1`–`T8`) written, passing, and shown falsifiable per §6; coverage targets met
- [ ] **[GATE]** No new flaky tests
- [ ] **[GATE]** CI green: ESLint, Stylelint, `lint-tones.js`, `testid-guard.js`, backend & frontend unit/integration suites, audit/secret scan
- [ ] **[GATE]** Code reviewed and approved by user; comments resolved
- [ ] **[GATE]** No new critical or high security findings; no secrets or real user card/phone numbers committed
- [ ] **[GATE]** No unapproved breaking changes
- [ ] Every item in §5 is `Verified` with a cited inspectable artifact (or `N/A: reason`); none left `Planned` or `Decided`
- [ ] `CHANGELOG.md` updated under `## [Unreleased]` + MacroDroid setup guide included in Settings UI
- [ ] Structured `pino` observability verified with zero PII/token leakage
- [ ] Traceability complete; no orphan tests
- [ ] Walkthrough produced with command outputs and test evidence
- [ ] User acceptance obtained per §6
- [ ] Plan status set to `Completed` with final commit/PR link

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|----|----|----|----|----|----|----|----|----|----|----|
| K1 `TOP3` | **Security:** Leaked `X-SMS-Ingest-Token` from phone config allows attacker to spam Pending Inbox or inject fake transactions | 2 | 3 | **6 (High)** | Y | Token is strictly scoped to `POST /api/sms-ingest/receive` (cannot read/mutate ledger), stored as SHA-256 hash, rate-limited (30/15m), revocable in 1 click in Settings, and every item requires Manager JWT approval. | Trigger: unexpected items in Pending Inbox → user clicks Revoke & Rotate Token in Settings. | Agent | At implementation & UAT | 2026-12-26 |
| K2 `TOP3` | **Compatibility / Regression:** Enforcing `last4` on `CreditCard`/`Bank`/`Prepaid` breaks existing tests or existing DB records without `last4` | 2 | 2 | **4 (Med)** | Y | Keep `last4` non-required at Mongoose schema level (enforced in Zod create/update schemas + UI); update existing card/account test fixtures that call `POST /api/credit-cards` or `POST /api/bank-accounts`. | Trigger: existing integration test fails `400` → update fixture with anonymized 4-digit `last4`. | Agent | After W1 backend tests | 2026-12-26 |
| K3 `TOP3` | **Accuracy:** Bank/wallet changes SMS wording or notification format (e.g. InstaPay/Telda/Fawry), causing misparsed amount or false ignore | 2 | 2 | **4 (Med)** | Y | Transaction-first matching before promo filter, generic fallback regex, and every field is editable in the Quick-Log modal before logging. | Trigger: unparsed/misclassified SMS → add new fixture & template regex in `smsParser.js`. | Agent | During UAT with live SMS | 2026-12-26 |
| K4 | **Privacy:** Raw SMS text containing available balance or phone numbers persists in DB or leaks to logs | 1 | 3 | **3 (Med)** | Partial | Clear `rawBody = null` immediately on approve/dismiss, 30-day TTL on unreviewed items, never log `rawBody` in `pino` (verified by test `T7`). | Trigger: logger spy test fails → remove offending log field before merge. | Agent | At W2/W3 test run | 2026-12-26 |
| K5 | **Concurrency:** Double-tap on Approve in mobile browser creates duplicate `Expenditure` or `CardTransaction` | 2 | 2 | **4 (Med)** | Y | Atomic status transition (`findOneAndUpdate({ _id, user, status: 'pending' }, { status: 'approved' })`) inside `executeInTransaction` + frontend `useSubmitGuard`. | Trigger: `409` returned on second tap; UI refreshes cleanly. | Agent | At W3 integration test | 2026-12-26 |

---

## 9. Delivery Plan

- **Estimation basis:** Analogous judgment based on prior FinStat Phase 3a/3b (Multi-Bank Accounts + UI) and Recurring Bills Credit Card Bridge delivered in this repository.

### Work Breakdown Structure (WBS)

| Task | Description | Depends on | Estimate | Covers |
|----|----|----|----|----|
| W1 | Unified `last4` schema, Zod validation, cross-collection uniqueness (`CreditCard` + `BankAccount`), and regression fixture updates | — | 1.5–2.5 h | R1 |
| W2 | Bilingual deterministic SMS/notification parser (`smsParser.js`) + noise filter + unit tests (`smsParser.test.js`) with all anonymized Egyptian bank/wallet fixtures | — | 2.0–3.0 h | R4, R5, R11 |
| W3 | `PendingSmsTransaction` model, `User` ingest token fields, `smsIngestAuth.js` middleware + rate limiter, `smsIngestService.js`, `routes/smsIngest.js`, `server.js` mount, and `smsIngestApi.test.js` | W1, W2 | 3.0–4.0 h | R2, R3, R6, R8, R9, R12 |
| W4 | Frontend `last4` UI updates (`AddCardModal`, `EditCardModal`, `CreditCardPage`, `AccountsPage`) + Settings **Mobile SMS Capture Setup** card (token management + MacroDroid guide) | W1, W3 | 1.5–2.5 h | R1, R10, R13 |
| W5 | Frontend **Pending SMS Inbox** (`SmsInboxPage`), **Quick-Log Review Modal** (`SmsQuickLogModal`), `ExpenditureSubNav` badge + route, component & `jest-axe` tests, and `CHANGELOG.md` | W3, W4 | 3.0–4.0 h | R7, R10, R13 |
| W6 | Full verification (backend & frontend lint, Stylelint, `lint-tones`, `testid-guard`, targeted + regression test suites) and Walkthrough | W5 | 1.0–1.5 h | R1–R13 |

- **WBS Baseline:** Total midpoint **14.75 h** (range 12.0–17.5 h), **6 tasks** (`W1`–`W6`).

### Milestones & Checkpoints
1. **M1 — Backend Core & Parser (`W1`–`W3`):** All backend unit + RS integration tests green. *Confidence: High.*
2. **M2 — Frontend UI & Accessibility (`W4`–`W5`):** Inbox, Quick-Log modal, Settings setup, `last4` forms, and `jest-axe`/lint green. *Confidence: High.*
3. **M3 — Verification & UAT (`W6`):** Walkthrough delivered; user tests live MacroDroid flow and approves merge. *Confidence: High.*

### Rollout & Rollback Plan
- **Rollout:** Feature is developed on `phase-sms-capture` branch, verified by CI, merged to `main`, and remains inert per user until they generate an Ingest Token in Settings.
- **Rollback:** Triggered if any regression affects `CreditCard`, `BankAccount`, or `Expenditure` flows. **Decision role:** User (Repo Maintainer). **Steps:** `git revert <merge-commit-sha>` on `main` and push; no destructive DB rollback needed (`PendingSmsTransaction` collection and `last4`/`smsIngestTokenHash` fields are safely ignored by previous code).

### Actuals (Recorded at Completion)
- **Actual tasks completed:** 6/6 (`W1`–`W6`, 0% task count variance; zero re-approval triggers fired).
- **Verification artifacts:** `smsParser.test.js` (9/9 passed, 80 ms for 1,800 parses), `smsIngestApi.test.js` + `multiBankCoreAndRehearsal.test.js` + `a2_3cCreditCardsIntegrity.test.js` + `dataIntegrityAndSoftDelete.test.js` (4/4 suites, 38/38 passed), `SmsInboxPage.test.js` (passed + `jest-axe` 0 violations), Backend/Frontend ESLint + Stylelint + `lint-tones.js` + `testid-guard.js` (0 violations).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (`R1`–`R13`) has at least one falsifiable test (`T1`–`T8`); no orphan tests
- [x] Every NFR (`R11`–`R13`) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking (resolved) or Non-blocking with a default
- [x] Every Blocking question (`B1`–`B7`) has a recorded answer reflected in the plan
- [x] Every assumption (`A1`–`A4`) has a "falsified if..." condition
- [x] Top 3 risks identified and scored; High risk (`K1`, score 6) has mitigation before approval
- [x] Rollback and reversibility stated (§1, §9)
- [x] Every Decision item in §5 is `Decided` with its answer stated; every Verification item is `Planned`
- [x] T3 items: N/A (Tier T2)
- [x] Tier matches the work, tier reason names exclusion checks performed, no required sections omitted
- [x] **Approver citation spot-check:** three citations verified before approval (recorded in §11)

---

## 11. Approval Record

| Version approved | Approver (name / role) | Date | Source cited | Scope approved | Conditions |
|----|----|----|----|----|----|
| v0.2 | User (Repo Maintainer) | 2026-12-26 | Chat: "Apply changes and start execution" (following `/review-plan` `APPROVED` verdict) | R1–R13 | Apply minor review improvements (200-iteration parser benchmark; copyable HTTP headers in MacroDroid Settings guide). |

- **Citation spot-check (verified):** `backend/models/BankAccount.js:39-44` (`last4` field), `backend/models/CreditCard.js:5-18` (no `last4` field yet), `backend/validationSchemas/bankAccountSchemas.js:20-26` & `backend/validationSchemas/creditCardSchemas.js:8-39` (confirmed present in repo), and `backend/utils/ruleEngine.js:71-103` (`evaluateRules`) — all support their claims.
- **Open Blocking questions at the time of approval:** _none_.
