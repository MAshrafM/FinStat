# FinStat v4 — Governed Multi-Phase Master Action Plan

| Field | Value |
|---|---|
| **Title** | FinStat v4 Master Action Plan (`v1.4` — Household Edition): Audit v4 Security, Trustworthy Backup & Single-Tx Tenant Restore, Financial Atomicity, Independent Reconciliation, SMS Drift & Budget Pacing, Thin-First Egyptian BNPL, CAPMAS CPI Real Wealth, and Optional Evening Digest |
| **Issue / ticket** | `FINSTAT-V4-MASTER` (Active Initiative `01-v4-masterplan`) |
| **Audience & Platform** | **Personal & Household Use** (solo maintainer + family viewer) on **$0 Free Tier** (Vercel Hobby + MongoDB Atlas M0, `maxPoolSize: 5`, 512 MB storage) |
| **Baseline Commit SHA** | `main@0aed553` *(verified 43-model inventory, `BankAccount.js:33-53`, & `00-AUDIT-V4-FINDINGS.md` pinned to `0aed553`)* |
| **Tier / Size** | **T2** / **XL** (**11 tight phases** across **5 independently shippable releases**; **Initial Approval Scope: `V4.0` Foundation ONLY**) |
| **Plan version** | `v1.4` |
| **Date** | `2026-12-29` |
| **Status** | `Approved (V4.0 Foundation)` *(V4.1–V4.4 approved independently per release)* |
| **Author** | Antigravity AI Agent |

### Change Log

| Version | Date | Key Changes |
|---|---|---|
| `v0.1`–`v1.3` | `2026-12-29` | Initial Audit v4 roadmap through `v1.3` (`/review-plan` `APPROVED` — backup-before-migration, single-tx tenant restore, allowlisted `User` preferences, repo-wide `User.password` audit, `$cond` + `E11000`-retry rate limiter). |
| `v1.4` | `2026-12-29` | **Resolved all 4 V4.0 approval blockers, 4 BNPL fixes & 6 smaller corrections:** (1) `P0b-B` reconciliation during restore blocks ONLY on **new** drift introduced by the restore (reporting pre-existing historical drift) + added one-time **Historical Drift Discovery & Repair** step; (2) single-tx tenant restore acquires **`acquireUserLedgerLock`** and audits all writers (SMS approval, cron, cards, ledger, rights) to respect it; (3) separated **Tenant EJSON Restore** from **Total-Loss DR (`mongodump`/`mongorestore`, rehearsed once into a scratch DB + weekly `mongodump` routine)**; (4) added **Restore Safety Gate** (mandatory fresh pre-restore export + dry-run count/latest-date diff + explicit confirmation); (5) moved basic BNPL due-date Bell alerts, basic overdue status, partially-paid onboarding, `Valu` card migration, and BNPL backup round-trip into `P4a` (updated `P4a` estimate to `5.0–7.5 d`, mid `6.25 d`); (6) fixed `A1` (Vercel Hobby: 100 daily crons, 300s max duration, 59m jitter → `20:00–22:00` Cairo), `A3` (16 MB per-oplog-entry limit), verified `BankAccount.institution` & additive `openingBalanceInPiastres` for `REC-BANK-001`, sender/bank+`last4` SMS matching in `P1`, restored compact Appendices (§9), and scoped §8 approval to **`V4.0` Foundation only**. |

---

## 1. Summary, Users & Definition of Success

- **Who this is for:** A solo household maintainer (`manager`/`admin`) and a read-only family member (`viewer`) running FinStat on **$0 free infrastructure** (Vercel Hobby + MongoDB Atlas M0).
- **Guiding Principle:** *Every financial operation must be explainable, reproducible, reversible where possible, and independently reconcilable.*
- **Product Success Outcomes (Definition of Success):**
  1. **Zero unexplained balance discrepancies:** Historical drift from legacy `INT` bugs is discovered & repaired once (`P0b-B`), and independent cross-domain reconciliation (`R21`) reports `0` piastres drift going forward.
  2. **Proven backup & restore:** Both Tenant EJSON Restore (preserving auth/2FA/delegations) and Total-Loss `mongodump`/`mongorestore` (rehearsed into a scratch DB) are verified end-to-end.
  3. **Fast, trustworthy SMS capture:** Approving a captured bank/wallet SMS takes `< 10 seconds` with accurate 4-state drift awareness and 1-tap rule learning.
  4. **Zero missed BNPL/bill due dates & zero day-5 rent false alarms:** Basic BNPL due-date Bell reminders & overdue flags in `P4a`, plus variable-spend-only budget pacing in `P2`.
  5. **Zero Privacy Mode leaks:** Masking hides all monetary numbers across DOM, modals, and Chart.js axes/tooltips.
- **Reversibility Statement:** *"Phase-revertible at the application layer, with separately governed and recoverable data migrations."*
  - **Code-reversible:** `git revert <merge-sha>`.
  - **Schema-compatible:** Expand/contract additive fields so old & new app versions coexist.
  - **Data-mutating** (SMS deduplication, index migration, restore, BNPL ledger, CPI revisions): Pre-change `mongodump` + EJSON backup, migration log, post-check reconciliation, and compensating/recovery runbook.
- **Out of Scope (Won't):** Auto SMS balance writes (`R11`), auto historical recategorization (`R11b`), real-time per-SMS push (`R12`), Firebase/hosting migration (`R13`), live CAPMAS scraping (`R14`). *(Future v5+ candidates: Financial Calendar, Reconciliation Center UI, Financial Health Scorecard.)*
- **Verified Baseline (`main@0aed553`):** See [00-AUDIT-V4-FINDINGS.md](./00-AUDIT-V4-FINDINGS.md) (`3 P0`, `12 P1`, `11 P2`, `5 P3`). Verified `43` Mongoose model files in `backend/models/`; `backupExporter.js:10-36` exports `25` (`21` tenant + `4` system) and omits `8` active tenant collections; `BankAccount.js:33-53` uses `institution` (not `bank`) and does not yet store `openingBalanceInPiastres`.

---

## 2. Requirements & Priorities (Proper MoSCoW)

| ID | Release / Phase | Priority | Requirement | Acceptance Criteria (Given / When / Then) |
|---|---|---|---|---|
| **R1a** | `V4.0` / `P0a-security` | **Must** | Close `SEC-001`–`SEC-006`: block `viewer` on `POST /users/delegations` & `switchAccount` targeting any `viewer`; mount `blockDelegatedSession` on `/sms-ingest/token*`; distributed `MongooseRateLimitStore` on `RateLimitEntry` using **atomic update-pipeline `$cond` reset on `{ key }`** + **single `E11000` retry** on concurrent first-insert bursts; verify Vercel `trust proxy` / `X-Forwarded-For`; **strict fail-closed (`503`)** on sensitive SMS/auth endpoints during store outage (verify MacroDroid retry on `503` in `A6`); static `/api/health` production error codes; `User.password select: false` with a **repository-wide caller audit** (`backend/routes/`, `services/`, `scripts/`, tests) adding `.select('+password')` to all legitimate verification queries; expanded `logger.js` redaction; `R15` zero-PII audit logs. | **Given** viewer delegation, delegated SMS token, expired `RateLimitEntry` doc, concurrent first-insert burst, 2 app instances, store outage/recovery, spoofed `X-Forwarded-For`, and password-verification callers, **When** tested in real-RS `T1a`, **Then** viewer/delegate return `403`, expired & burst `key`s succeed without `E11000`, sensitive endpoints return `503` on outage and auto-recover, audited password flows pass while default queries omit `password`, and `/api/health` leaks zero driver strings. |
| **R2a** | `V4.0` / `P0b-A` *(runs BEFORE `P0a-integrity`)* | **Must** | **Trustworthy 33-Collection Exporter, Lock-Protected Single-Tx Tenant Restore & Rehearsed `mongodump` DR (`BKP-001`, `BKP-002`, `SEC-004`, `R20`):** Add all **8** missing active tenant collections (`accountdelegations`, `categories`, `goals`, `loans`, `loantransactions`, `networthsnapshots`, `people`, `recurringbills`) for a verified **43/43 model registry** (`loadAllModels()` parity test); fix per-user `users` `_id` filter; redact `smsIngestTokenHash`/`smsIngestTokenCreatedAt` + XLSX `password` & formula neutralization; add `exportRateLimiter`. **Lock-Protected Single-Tx Tenant Restore:** Acquires **`acquireUserLedgerLock(userId, session)`** inside one MongoDB RS transaction (**audit & enforce `acquireUserLedgerLock` across all writers** — SMS approval, cron/recurring bills, credit cards, ledger, rights — so no concurrent write leaks into restored data); never touches shared collection indexes; validates schema/ownership/conflicts; updates `User` via an **explicit allowlist of restorable preference fields** (strictly preserving live `password`, all 2FA secrets/flags, `role`, `managedBy`, `smsIngestTokenHash`, `smsIngestTokenCreatedAt`, and current `accountdelegations`); runs structural/count/referential invariant checks before commit. **Mistaken-Restore Safety Gate:** Require (1) fresh pre-restore EJSON export first, (2) dry-run comparison showing per-collection **record counts & latest dates** for both live DB and backup file, and (3) explicit confirmation before commit. **Total-Loss DR (`mongodump`/`mongorestore`):** Explicitly separate total-loss DB recovery (including lost user accounts, which EJSON cannot rebuild) using `mongodump`/`mongorestore`, **rehearsed once into a scratch DB** in `P0b-A`, plus a standing **weekly `mongodump` operational routine**. | **Given** real-scale household backup (`10k` docs) + pre-v4 legacy backup, live user with password/2FA/role/SMS token & revoked delegate, concurrent SMS/cron write attempt during restore, dry-run diff preview, injected structural failure, and scratch-DB `mongodump`/`mongorestore` rehearsal, **When** verified in `T2a`, **Then** 43/43 model parity holds, concurrent writes block/serialize via `acquireUserLedgerLock`, dry-run shows live vs. backup counts/latest dates, auth/2FA/role/delegations stay intact, failed restore aborts atomically, `10k`-doc time/memory is benchmarked, and scratch-DB `mongorestore` succeeds. |
| **R1b** | `V4.0` / `P0a-integrity` *(runs AFTER `P0b-A`)* | **Must** | Close `INT-001`–`INT-006`, `DB-001`: re-read `Expenditure` & verify `deletedAt` **inside** `executeInTransaction` (`update`/`delete`/`restore`); acquire `acquireUserLedgerLock` inside `executeInTransaction` on `PUT /credit-cards/transactions/:id` and recompute linked `Expenditure.runningBalances` (`{ date: 1, _id: 1 }`); `acquireLedgerLock: true` on `sellRights`/`exerciseRights`/`expireRights`; **Issuer-Scoped Partial Unique Indexes**: `{ user, bank, last4 }` on `CreditCard` and **`{ user, institution, last4 }`** on `BankAccount` (verified against `BankAccount.js:33-42`, `partialFilterExpression: { deletedAt: null, last4: { $gt: '' } }`), plus `{ user, dedupHash }` (`{ dedupHash: { $gt: '' } }`) on `PendingSmsTransaction`, preceded by verified EJSON + `mongodump` backup and read-only `preflightUniqueIndexesV4.js` (also reporting missing/empty `bank`/`institution` on active `last4` docs); preserve negative card refunds in `netWorthService` & propagate DB errors; add `deletedAt: null` in `statementImportService.js:320`. | **Given** concurrent `deleteExpenditure`/`restoreExpenditure`, concurrent card date moves, concurrent `sellRights`, missing-`bank`/`institution` preflight check, two cards/accounts from different issuers with same `last4`, same-issuer duplicate `last4`, duplicate & null `dedupHash`, and negative card refund, **When** executed in real-RS `T1b`, **Then** deltas apply once (0-piastre drift), different-issuer same-`last4` coexist while same-issuer duplicate returns `409`, duplicate `dedupHash` returns `200 { duplicate: true }`, and Net Worth matches `creditCardService`. |
| **R2b** | `V4.0` / `P0b-B` | **Must** | Close `FE-001`–`FE-010`, `INT-007`, `DB-002` (hot indexes, `NotificationBell` `userKey` refetch, `chartTheme.js` deep-merge, Privacy Mode Y-axis/modal masks, `useSubmitGuard` retry fix, modals/Escape, `DataLoader.js` removal) + **Formal `R21` Cross-Domain Reconciliation & One-Time Drift Repair**: add additive `openingBalanceInPiastres` on `BankAccount` (seeded during one-time drift discovery); build independent non-circular `REC-BANK-001`, `REC-CARD-001`, `REC-NW-001` (incl. **loan receivables**), `REC-PORT-001`, `REC-RUNWAY-001` (projection) exposed via `GET /api/reconciliation/check` and CI; **One-Time Historical Drift Discovery & Repair Step** (read-only scan of existing production data → report any legacy drift from old `INT` bugs → maintainer-confirmed alignment script); wire `R21` into `P0b-A` tenant restore so restore **blocks ONLY on *new* discrepancies introduced by the restore itself** while reporting pre-existing backup drift cleanly. | **Given** multi-module RS dataset (incl. loan receivables), a backup containing pre-existing drift vs. a restore introducing new drift, account switch, theme toggle, Privacy Mode, and `useSubmitGuard` error, **When** tested in `T2b`, **Then** faithful backups with pre-existing drift still restore (reporting the pre-existing drift), new restore-introduced drift aborts atomically, one-time repair aligns baseline to `0` drift, and 0 monetary leaks appear in Privacy Mode. |
| **R3** | `V4.1` / `P1` | **Must** | **4-State Read-Only SMS Drift Detector** (Appendix §9.1: `MATCH` `\|delta\| <= 100p`, `DRIFT` `> 100p`, `INDETERMINATE`, `UNSUPPORTED`; exact `computeCardSummaryFromTransactions()` parity; **match cards/accounts by sender/bank/institution + `last4`** when two issuers share a `last4`; 0 auto-writes) + **Race-Safe 1-Tap Categorization Rule** (Arabic/English normalization: `NFKC`, strip diacritics/tatweel, Alef/Yeh/Teh Marbuta, Arabic-Indic `٠-٩`→`0-9`, lowercase, **replace punctuation with spaces** so `WE-FBB-Pre` → `we fbb pre`, collapse whitespace & trim; disabled if `< 2` chars; DB partial unique index; deterministic tie-breaker). | **Given** `\|delta\| == 100` (`MATCH`), `101` (`DRIFT`), two cards from different banks sharing `last4`, delayed/hold `INDETERMINATE`, non-EGP `UNSUPPORTED`, and normalization vectors (`"WE-FBB-Pre"` → `"we fbb pre"`, `"أَحْمَد"`/`"احمد"`, `"فوري ١٢٣"`/`"فوري 123"`), **When** tested in `T3`, **Then** issuer+`last4` disambiguates cleanly and all drift/normalization/uniqueness checks pass. |
| **R4** | `V4.1` / `P2` | **Must** | **Mid-Month Budget Pacing** (Appendix §9.3, `budgetPacingEngine.js`, `Africa/Cairo` elapsed calendar days): **separates committed recurring bills from variable spending** (exact `Expenditure.recurringBillId` / committed-bill linkage rule defined in `P2` sub-plan) and projects **only variable spending** (`projectedTotal = committedBillsActualOrScheduled + (variableSpend / daysElapsed * daysInMonth)`); defines BNPL budget attribution (purchase price once at purchase; principal repayments are liability settlements); nets refunds; rejects `<= 0` budgets; days 1–3 noise guard preserving actual overspend; alert dedup & budget-edit re-trigger (`R19`); surfaced on `BudgetsPage`, `BudgetPacingAlertCard`, and Bell. | **Given** a 10,000 EGP budget with 6,000 EGP committed rent on day 5 + 1,000 EGP variable spend, **When** evaluated in `T4`, **Then** variable spend projects linearly (`6,000 EGP/mo`) without extrapolating rent (`12,000 EGP` total, not `42,000 EGP`), and threshold/refund/dedup rules pass golden + property tests. |
| **R6** | `V4.2` / `P4a` | **Must** | **Thin End-to-End Egyptian BNPL Slice (`ValU`, `Halan`, `Aman`):** **Hard Gate before code:** Maintainer approves BNPL Domain Spec & CreditFacility Capability Matrix (Option A Discriminated vs. Option B Separate aggregates; see Appendix §9.2). Delivers **immediately usable core workflow**: create configurable BNPL plan (immutable contract snapshot), **onboard existing partially-paid plans** (`paidInstallments` / remaining schedule) + **migrate existing `Valu` `CreditCard` doc without double-counting**, view schedule & what's due this month, **basic due-date Bell alerts & basic overdue status** (delivering *"zero missed due dates"*), record installment payment (idempotent, zero double-counting), wire into Net Worth (**`remainingPrincipal + accruedUnpaidCharges`**, displaying total remaining scheduled payments incl. unearned future interest separately) & Cash Flow Runway, and include **BNPL export/restore round-trip** in `backupExporter.js` / `loadAllModels()`. | **Given** approved Capability Matrix, partially-paid onboarding + `Valu` migration, upcoming/overdue due dates, and EJSON backup/restore (`T6`), **Then** schedule & Net Worth equations hold to `0` piastres, Bell alerts surface upcoming/overdue installments, `Valu` debt is not double-counted, EJSON round-trips cleanly, and UI passes `jest-axe`, Privacy Mode, `AGENTS.md` D19 (`390px`), and `verify-baseline-manifest.js`. |
| **R7** | `V4.2` / `P4b` | **Should** | **Advanced BNPL Lifecycle & Obligations Dashboard (Optional Follow-On):** Partial-payment configurable allocation priority, late-penalty calculation (`R16`), refunds/cancellations, chargebacks/disputed holds, versioned rescheduling, dated early-settlement quotes (`calculatedAt`, `validUntil`), and Aggregated BNPL Obligations Dashboard (*"Settle Everything Today"*). | **Given** partial-payment, penalty, refund, reschedule, and early-settlement events (`T7`), **Then** total accrued obligation reconciles to `0` piastres (`REC-BNPL-001`) and passes `jest-axe`, Privacy Mode, D19 `390px`, and `verify-baseline-manifest.js`. |
| **R8** / **R9** | `V4.3` / `P5a`–`P5b` | **Should** | **CAPMAS Urban Headline CPI Engine & Real Wealth Dashboard:** **Hard Gate before `P5a` code:** CAPMAS Data Spec locking authoritative `CAPMAS` series vs. `CBE_REPRODUCTION`, official-to-internal (`2020-01 = 100.0000`) base conversion & rebase splice formula, full double-precision intermediate math, versioned non-destructive revisions (`R17`), and published-only seeding. Reconciles nominal returns with `financialAnalyticsMath.js` TWR, applies Fisher $r_{\text{real}} = \frac{1+r_{\text{nom}}}{1+\pi}-1$, and ships Real Wealth Dashboard + FIRE simulator separating **Historical CPI** from **User-Assumed Inflation** (`T8`, `T9`). | **Given** golden Fisher, rebase-splice, missing-month, and versioned-revision tests (`T8`, `T9`), **Then** results match to `±0.01%`, Viewer gets `403`, FIRE separates historical vs. assumed inflation, and UI passes Privacy Mode, `jest-axe`, D19 `390px`, and `verify-baseline-manifest.js`. |
| **R5** | `V4.4` / `P3` | **Could** | **Optional User-Visible Evening Daily Financial Digest Notification (`ADR-04` Hard Gate):** Separates (1) push provider (VAPID vs. FCM push-only), (2) Vercel Hobby execution constraints, and (3) platform migration (out of scope). Runs inside the **existing `18:00 UTC` cron (`~20:00–22:00 Cairo` evening window accounting for DST + up to 59m daily cron jitter)**, sending 1 user-visible privacy-safe digest per active device (deduplicated per user+date, Viewer `managedBy` isolated, `410` auto-pruned, `sw.js` offline fix, best-effort delivery) (`T5`). | **Given** approved `ADR-04` and opted-in Manager/Viewer (`T5`), **Then** evening digest dispatches cleanly at `18:00 UTC`, `410` prunes expired devices, Viewer isolation holds, and delegated sessions return `403`. |

---

## 3. Key Assumptions & Free-Tier Operational Reality

| ID | Assumption | Falsified if... | Verification |
|---|---|---|---|
| **A1** | Vercel Hobby allows up to **100** daily cron jobs (once/day each) and serverless functions up to **300s**; daily crons can fire up to **59 minutes late**, so `18:00 UTC` delivers in `~20:00–22:00 Cairo` across winter/summer DST. | Vercel Hobby limits change. | Confirm in `ADR-04` (`P3`). |
| **A2** | Vercel `X-Forwarded-For` + `trust proxy` resists client IP spoofing. | Spoofed header bypasses limiter. | Security test in `P0a-security` (`T1a`). |
| **A3** | Realistic single-tenant restore (`<= 10k` docs) completes within Atlas M0 transaction time/memory limits (note: MongoDB's 16 MB oplog limit applies **per oplog entry**, not the whole transaction). | `10k`-doc restore exceeds 60s tx timeout or serverless memory. | **Benchmark time & memory in `P0b-A` (`T2a`)**. |
| **A4** | Official published **CAPMAS Urban Headline CPI** figures & base-period metadata are available (`2020-01` to latest published month). | Historical readings unavailable. | Verify at `P5a` gate. |
| **A5** | Exact `ValU`, `Halan`, and `Aman` contract terms vary by contract and are unverified. | Hardcoded terms mismatch real statements. | Validate against real statements at `P4a` gate; keep every term editable per purchase. |
| **A6** | MacroDroid HTTP POST action can be configured to retry (or alert locally) if `/api/sms-ingest/receive` returns `503` during a MongoDB outage. | MacroDroid drops failed SMS silently. | Verify MacroDroid retry setting in `P0a-security`. |

- **Free-Tier Backup Practice (`$0` M0):** Atlas Free M0 has no standard automated backups or PITR. Start a **weekly `mongodump` routine today** (and rehearse restoring one dump into a scratch database in `P0b-A`) for total-loss DR, paired with our 33-collection EJSON export/restore for in-app tenant recovery.

---

## 4. Core Technical Specifications

### 4.1 Verified 43/43 Mongoose Model Registry (`main@0aed553`, `P0b-A`)
- **29 Exported Tenant Collections (21 existing + 8 newly added):** `bankaccounts`, `budgets`, `cardpayments`, `cardtransactions`, `categorizationrules`, `certificates`, `corporateactions`, `creditcards`, `debtpayoffplans`, `expenditures`, `fractionalproperties`, `golds`, `mutualfundtrades`, `paychecks`, `realestates`, `rebalancingtargets`, `recurringsuggestions`, `salaryprofiles`, `stockwatchlists`, `trades`, `users` *(per-user `_id: userId` filter; tenant restore updates only an explicit allowlist of user preference fields, strictly preserving live `password`, all 2FA secrets/flags, `role`, `managedBy`, `smsIngestTokenHash`, `smsIngestTokenCreatedAt`)* **+ 8 added:** `accountdelegations` *(exported for audit/DR; live delegations preserved on tenant restore)*, `categories`, `goals`, `loans`, `loantransactions`, `networthsnapshots`, `people`, `recurringbills`.
- **4 System Collections (`SYSTEM_COLLECTIONS` — read-only on tenant restore):** `currencies`, `forexratehistories`, `socialinsurances`, `taxbrackets`.
- **2 Blocked Security Collections (never exported/imported):** `refreshtokens`, `loginaudits`.
- **8 Ephemeral/Cache Exclusions:** `benchmarkhistories`, `idempotencyrecords`, `marketpricecaches`, `networthshadowmetrics`, `pendingsmstransactions`, `piastreshadowmetrics`, `ratelimitentries`, `stockhistorycaches`. *(Future v4 additions classified at creation: `cpiindices` [global], `pushsubscriptions` [device-bound], BNPL [exported tenant in `P4a`].)*

### 4.2 Formal `R21` Independent Cross-Domain Reconciliation (`P0b-B`)
*Non-circularity rule: expected formulas aggregate raw persisted documents directly, independent of the service being verified. During tenant restore, `R21` blocks ONLY on **new** drift introduced by the restore and reports pre-existing backup drift.*

| ID | Class | Domain | Independent Expected Formula | Actual Source | Tolerance | Trigger & Failure Behavior |
|---|---|---|---|---|---|---|
| **REC-BANK-001** | Accounting Invariant | Bank / Prepaid / E-Wallet | `openingBalanceInPiastres` *(additive field seeded in `P0b-B`)* `+ sum(signed non-deleted Expenditure/transfer deltas)` | `BankAccount.currentBalanceInPiastres` | `0` piastres | CI, diagnostic endpoint; wired into restore tx in `P0b-B` (blocks new drift only) |
| **REC-CARD-001** | Accounting Invariant | Credit Cards | `sum(non-deleted CardTransaction purchases/fees + negative refunds) - sum(CardPayment allocations)` | `creditCardService` outstanding | `0` piastres | CI, diagnostic endpoint; wired into restore tx in `P0b-B` |
| **REC-BNPL-001** *(P4a)* | Accounting Invariant | BNPL Plans | `remainingPrincipal + accruedUnpaidCharges` from BNPL ledger events | BNPL summary & Net Worth BNPL liability | `0` piastres | Restore tx, CI, diagnostic endpoint |
| **REC-NW-001** | Accounting Invariant | Net Worth | `sum(Bank + Stocks + MF + Gold + Certs + FX + RealEstate + Fractional + Loan Receivables) - sum(Card + BNPL + Loan Liabilities)` | `netWorthService` Net Worth total | `0` piastres | CI, diagnostic endpoint; wired into restore tx in `P0b-B` |
| **REC-PORT-001** | Accounting Invariant | Investment Portfolios | `sum(net shares/units from raw Trade/MutualFundTrade/CorporateAction * latest price)` | Portfolio valuation summary | `0` piastres | CI, diagnostic endpoint; wired into restore tx in `P0b-B` |
| **REC-RUNWAY-001** | Operational Projection | Cash Flow Runway | Liquid cash + scheduled inflows − scheduled bills/card/BNPL obligations | `cashFlowRunwayService` projection | Exact arithmetic on inputs | CI & diagnostic endpoint (warning only) |

### 4.3 Data-Mutating Migration Runbook (`P0a-integrity`)
1. `P0b-A` completes first; take a fresh EJSON export AND a `mongodump` backup.
2. Run `preflightUniqueIndexesV4.js` in **read-only mode** → report colliding `{ user, bank, last4 }` (`CreditCard`), `{ user, institution, last4 }` (`BankAccount`), missing/empty `bank`/`institution` on active `last4` docs, and colliding `{ user, dedupHash }`.
3. Preserve a JSON backup copy of colliding `PendingSmsTransaction` clones; require explicit maintainer confirmation before `--fix-dedup`.
4. Never corrupt a real card's `last4` — issuer-scoped keys allow two real cards from different banks with the same `last4`.
5. Drop legacy non-unique indexes and create partial unique indexes; verify `getIndexes()` and run `R21` reconciliation.

---

## 5. Testing, Coverage & Performance

- **Test Matrix:** `T1a` (`P0a-security`), `T2a` (`P0b-A` lock-protected single-tx restore + writer-lock audit + dry-run safety gate + `10k`-doc time/memory benchmark + 43-model parity + scratch-DB `mongorestore` rehearsal), `T1b` (`P0a-integrity`), `T2b` (`P0b-B` `R21` + loan receivables + pre-existing vs. new restore drift + one-time drift repair + Privacy Mode), `T3` (`P1` SMS 4-state + issuer+`last4` disambiguation + space-punctuation normalization), `T4` (`P2` variable-only budget pacing), `T6` (`P4a` thin BNPL + Bell due-date alerts + onboarding/`Valu` migration + BNPL backup round-trip), `T7` (`P4b` advanced BNPL), `T8`/`T9` (`P5a`/`P5b` CPI & Real Wealth), `T5` (`P3` evening `18:00 UTC` digest).
- **Coverage:** `100%` branch coverage on pure financial engines (`budgetPacingEngine.js`, `bnplEngine.js`, `cpiRealReturnEngine.js`) and `SEC-001`–`SEC-003` auth/rate-limit guards; meaningful integration & RTL/`jest-axe` coverage elsewhere.
- **Measured Performance Targets (Baseline-vs-Target per Phase on Local RS & Atlas M0 `maxPoolSize: 5`):**
  - Warm simple API (`1k`–`5k` tx, 5 concurrent): p95 `< 300 ms`, `<= 3` DB queries; cold-start tracked (`<= +15%`).
  - Complex aggregations (`10k` tx + `2k` trades, 3 concurrent): p95 `< 800 ms`, `0` `COLLSCAN`, `0` N+1 loops.
  - Dashboard initial load: `<= 4` initial HTTP calls.
  - Single-tx tenant backup export & restore (`10k` docs, `33` collections): `< 5 s` Local RS; Atlas M0 wall-clock time & memory benchmarked (`A3`).
  - Frontend bundle: `< +35 KB` main gzip/phase (total + lazy chunks logged in CI).

---

## 6. Risk Register (Focused Top Risks)

| ID | Risk | Score | Mitigation & Detection | Recovery | Phase |
|---|---|---|---|---|---|
| **K1** | Single-tx tenant restore exceeds Atlas M0 tx time/memory on `10k` docs or allows concurrent write leak | **6 (High)** | Benchmark `10k`-doc time/memory in `T2a` (`A3`); acquire `acquireUserLedgerLock` across restore & all writers. | Single-tx aborts cleanly; total-loss fallback uses rehearsed `mongodump`/`mongorestore`. | `P0b-A` |
| **K2** | Tenant restore overwrites auth/2FA/roles, revives revoked delegates, or accidentally wipes newer data | **6 (High)** | Explicit `User` preferences allowlist + preserve `accountdelegations` + mandatory fresh pre-restore export & dry-run count/date diff before confirmation. | Re-import fresh pre-restore EJSON export or weekly `mongodump`. | `P0b-A` |
| **K3** | Pre-existing drift from old `INT` bugs blocks restoring a faithful backup | **6 (High)** | Restore blocks ONLY on *new* drift introduced by restore (reporting pre-existing drift) + one-time drift discovery & repair step (`P0b-B`). | Run repair script to align baseline to `0` drift. | `P0b-B` |
| **K4** | Data migration (`--fix-dedup`, index swap) corrupts or blocks real records | **6 (High)** | `P0b-A` completes first + `mongodump`; read-only preflight (incl. missing `bank`/`institution`); issuer-scoped `last4`. | Re-insert backed-up JSON docs / drop new index. | `P0a-integrity` |
| **K5** | `RateLimitEntry` unique `key` upsert throws `E11000` on expired doc or concurrent first-insert burst | **4 (Med)** | Atomic update-pipeline `$cond` reset on `{ key }` + single retry on `E11000` first-insert race; test in `T1a`. | Hotfix pipeline; monitor `rate_limit_store_error`. | `P0a-security` |
| **K6** | BNPL double-counts existing `Valu` debt, includes unearned future interest in Net Worth, or breaks `CreditCard` | **6 (High)** | Hard Capability Matrix gate; explicit `Valu` migration; Net Worth = `remainingPrincipal + accruedUnpaidCharges`; `REC-BNPL-001`. | Select Option B (separate aggregates); compensating ledger entry. | `P4a` |
| **K7** | Budget pacing fires false alarms on day-5 rent/committed bills | **4 (Med)** | Project variable spend only; keep committed bills un-extrapolated (`T4`). | Adjust classification rule in pure `budgetPacingEngine.js`. | `P2` |
| **K8** | CPI revisions/rebasing drift or SMS `503` drops a message | **4 (Med)** | Authoritative CAPMAS + versioned `revisions[]` (`P5a`); verify MacroDroid retry/local alert (`A6`). | Revert CPI active pointer; manual log from Android SMS inbox. | `P5a` / `P0a-security` |

---

## 7. Delivery Plan & Independent Per-Release Definition of Done

```text
V4.0 Foundation (APPROVE NOW):  P0a-security ──▶ P0b-A (33-Coll Exporter + Locked Single-Tx Restore + mongodump DR) ──▶ P0a-integrity ──▶ P0b-B (FE Reliability + R21 + Drift Repair)
                                                                                                                                               │
                     ┌──────────────────────────────────────┬──────────────────────────────┬───────────────────────────────────────────────────┴──────────────┐
                     ▼                                      ▼                              ▼                                                                  ▼
V4.1 Daily Ops:   P1 (SMS Drift + 1-Tap)               P2 (Variable Budget Pacing)    V4.2 BNPL:                                                         V4.3 Wealth (Should):
                                                                                      P4a (Thin End-to-End Slice + Due Alerts + Valu Migration — Must)   P5a (CPI Engine)
                                                                                           │                                                                  │
                                                                                           ▼                                                                  ▼
                                                                                      P4b (Advanced BNPL — Should)                                       P5b (Real Wealth UI)

V4.4 Optional (Could):  P0b-B + ADR-04 (Hard Gate) ──▶ P3 (Evening 18:00 UTC / ~20:00–22:00 Cairo Digest)
```

| Release | Phase | Priority | Depends On | Impl. Est. | Midpoint | Rollback Class |
| :---: | :--- | :---: | :--- | :---: | :---: | :--- |
| **V4.0** | **P0a-security** (`SEC-001`–`SEC-006`, `$cond`+retry rate limiter, repo-wide `password` audit) | **Must** | — | 2.0–3.0 d | 2.50 d | Code-rev |
| **V4.0** | **P0b-A** (33-coll/43-model exporter, locked single-tx restore, safety gate, `mongodump` rehearsal) | **Must** | `P0a-security` | 2.5–4.0 d | 3.25 d | Code-rev + Data-mutating |
| **V4.0** | **P0a-integrity** (`INT-001`–`INT-006`, `DB-001`, issuer-scoped `bank`/`institution` + `last4`) | **Must** | `P0b-A` | 3.0–4.0 d | 3.50 d | Code-rev + Data-mutating |
| **V4.0** | **P0b-B** (`FE-001`–`FE-010`, hot indexes, `R21` incl. receivables, one-time drift discovery/repair) | **Must** | `P0a-integrity` | 2.0–3.0 d | 2.50 d | Code-rev + Data-mutating |
| **V4.1** | **P1** (4-state SMS drift, issuer+`last4` match, space-punctuation Arabic/English 1-tap rule) | **Must** | `P0b-B` | 1.5–2.0 d | 1.75 d | Code-rev / Schema-compat |
| **V4.1** | **P2** (Variable-spend-only budget pacing, `Africa/Cairo`, alert dedup `R19`) | **Must** | `P0b-B` | 2.0–3.0 d | 2.50 d | Code-rev / Schema-compat |
| **V4.2** | **P4a** (**Hard Gate: BNPL Matrix** + Thin BNPL UI, Due-Date Bell Alerts, Onboarding/`Valu` Migration, Backup) | **Must** | `P0b-B` | 5.0–7.5 d | 6.25 d | Schema-compat + Data-mutating |
| **V4.2** | **P4b** (Advanced BNPL: partial/penalties/refunds/reschedule/settlement quotes/dashboard) | **Should** | `P4a` | 3.0–5.0 d | 4.00 d | Code-rev / Schema-compat |
| **V4.3** | **P5a** (**Hard Gate: CAPMAS CPI Spec** + `CpiIndex` + TWR-reconciled Fisher engine) | **Should** | `P0b-B` | 3.0–4.0 d | 3.50 d | Schema-compat + Data-mutating |
| **V4.3** | **P5b** (Real Wealth Dashboard & FIRE Historical vs. User-Assumed Inflation) | **Should** | `P5a` | 2.0–4.0 d | 3.00 d | Code-rev |
| **V4.4** | **P3** (**Hard Gate: `ADR-04`** + Optional Evening `18:00 UTC` Digest) | **Could** | `P0b-B` + `ADR-04` | 2.0–3.0 d | 2.50 d | Code-rev / Schema-compat |

- **Effort Envelope (verified arithmetic):**
  - **`V4.0` Foundation (Current Approval Scope, 4 phases):** **`9.5–14.0 d`** (midpoint **`11.75 d`**).
  - **Core `Must` Scope (`V4.0` + `V4.1` + `P4a`, 7 phases):** **`18.0–26.5 d`** (midpoint **`22.25 d`**).
  - **Full Optional Scope (all 11 phases):** **`28.0–42.5 d`** (midpoint **`35.25 d`**; `+20%` contingency: `~33.5–51.0 d`).
- **Independent Per-Release Definition of Done:** Each release (`V4.0`–`V4.4`) is independently "Done" once its tests, CI gates, `R21` reconciliation, and `CHANGELOG.md` entry are green.

---

## 8. Streamlined Governance & Approval Record

- **Initial Approval Scope:** **`V4.0` Foundation ONLY** (`P0a-security` → `P0b-A` → `P0a-integrity` → `P0b-B`). Later releases (`V4.1`–`V4.4`) are approved independently at their respective kickoff/gate reviews.
- **Per-Phase Gate:** Short `plan-gov` sub-plan + `/review-plan` + maintainer approval → `phase-v4-<slug>` branch → green local `--runInBand` Jest & linters + green CI → walkthrough + `CHANGELOG.md` → merge to `main`.
- **Verification Status:** All design items in `v1.4` are `Design Addressed`; all code/test/benchmark verifications remain `Implementation Pending`.

| Version approved | Approver (name / role) | Date | Scope approved | Citation Spot-Check |
|---|---|---|---|---|
| `v1.4` | Maintainer (User) | `2026-12-29` | **`V4.0` Foundation ONLY** (`P0a-security` → `P0b-A` → `P0a-integrity` → `P0b-B`) | Verified `ledgerService.js:1157-1196`, `users.js:240-257`, `backupExporter.js:10-36` |

---

## 9. Sub-Plan Reference Appendices (Preserved Domain Tables)

### Appendix 9.1 — SMS Balance Semantics (`P1`)
- **Threshold:** `|delta| <= 100` piastres (`<= 1.00 EGP`) = **`MATCH`**; `|delta| > 100` piastres = **`DRIFT`** (read-only banner).
- **NBE Credit Card (`المتاح`):** Post-tx available credit vs. `computeCardSummaryFromTransactions()`; non-EGP → `UNSUPPORTED`; holds/FX fee/delayed SMS (`>2h` or newer tx posted)/missing balance → `INDETERMINATE`.
- **NBE Prepaid / IPN / Debit / Instant Transfer (`المتاح`):** Post-tx available balance vs. `BankAccount.currentBalanceInPiastres ± amount`; issuer/sender + `last4` disambiguation.
- **Vodafone Cash (`رصيدك الحالي`):** Post-tx wallet balance after fee; missing balance/unparsed fee/delayed SMS → `INDETERMINATE`.
- **InstaPay / Telda / Fawry Notifications:** Evaluated only when balance is present; otherwise `INDETERMINATE`.

### Appendix 9.2 — BNPL Financial Event Impact Matrix (`P4a` / `P4b`)
- **Purchase / Down Payment (`P4a`):** `outstandingPrincipal += financedPrincipal`; purchase price counts **once** in category budget; Net Worth liability = `remainingPrincipal + accruedUnpaidCharges` (unearned future interest displayed separately).
- **Scheduled Installment Payment (`P4a`):** Reduces `outstandingPrincipal` & `accruedInterest`/`financedFees`; principal = liability settlement (not budget spend); interest/fees = financing cost.
- **Overdue (`P4a` basic flag & Bell alert; `P4b` penalties):** Flags installment overdue on due date; `P4b` tracks late penalties separately outside standard amortization.
- **Partial Payment / Refund / Chargeback / Reschedule / Early Settlement (`P4b`):** Configurable allocation priority; refunds reduce principal & credit category; chargebacks freeze accrual; rescheduling versions schedule without erasing history; early settlement uses dated quote (`calculatedAt`, `validUntil`).

### Appendix 9.3 — Budget Pacing Thresholds & Precedence (`P2`)
- **Timezone & Formula:** `Africa/Cairo` elapsed calendar days; `projectedTotal = committedBillsActualOrScheduled + (variableSpend / daysElapsed * daysInMonth)`.
- **Precedence:** (1) `budget <= 0` → `no_budget`; (2) `actual > budget` → **`Over Pace`** (even on days 1–3); (3) days 1–3 suppress variable extrapolation (`>= 80%` actual → **`Caution`**, else **`On Track`**); (4) days `>= 4`: `projected > 100%` → **`Over Pace`**, `90–100%` projected or `>= 80%` actual → **`Caution`**, else **`On Track`**.
