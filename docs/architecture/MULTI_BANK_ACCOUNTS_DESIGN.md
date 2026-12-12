# Multi-Bank & E-Wallet Account Architecture Design (`FEAT2-007`)

> **Status**: Proposed Architecture Design Record (ADR) — delivered in Audit v2 Phase `A2-8c-3`  
> **Scope**: Evolving FinStat's cash ledger from 3 flat buckets (`Bank`, `Cash`, `Prepaid`) to named multi-bank / e-wallet accounts (e.g., CIB Checking, NBE Savings, Instapay, Vodafone Cash) without breaking historical `Expenditure` running-balance replay or `netWorthService` parity.

---

## 1. Current Baseline & Problem Statement

FinStat currently models liquid balances across three fixed buckets on `backend/models/Expenditure.js`:
- `bank` / `bankInPiastres`, `cash` / `cashInPiastres`, `prepaid` / `prepaidInPiastres`
- `runningBalances.{bank, cash, prepaid}` and `runningBalancesInPiastres.{bank, cash, prepaid}`
- `paymentMethod`: `'Bank' | 'Cash' | 'Prepaid'`
- `backend/utils/netWorthService.js` reads the latest non-deleted `Expenditure`'s `runningBalancesInPiastres.{bank, cash, prepaid}` to compute total liquid cash.

**Limitation:** Egyptian households commonly maintain multiple bank accounts (CIB, NBE, QNB, Banque Misr), Instapay-linked accounts, and mobile e-wallets (Vodafone Cash, Telda, Klivvr). Collapsing all bank accounts into a single `Bank` bucket prevents per-institution reconciliation and inter-bank transfer tracking.

---

## 2. Proposed `BankAccount` Mongoose Schema (`backend/models/BankAccount.js`)

```js
const BankAccountSchema = new mongoose.Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },           // e.g. "CIB Salary Checking"
    institution: { type: String, trim: true, maxlength: 80, default: '' },       // e.g. "CIB", "NBE", "Vodafone Cash"
    accountType: {
      type: String,
      enum: ['Bank', 'Cash', 'Prepaid', 'EWallet', 'Savings'],
      required: true,
      default: 'Bank',
    },
    legacyBucket: {
      type: String,
      enum: ['bank', 'cash', 'prepaid'],
      required: true,
      default: 'bank', // Maps cleanly to legacy runningBalances.{bank, cash, prepaid} rollups
    },
    currency: { type: String, uppercase: true, trim: true, default: 'EGP' },
    openingBalanceInPiastres: { type: Number, default: 0 },
    currentBalanceInPiastres: { type: Number, default: 0 },                      // Materialized per-account balance
    last4: { type: String, trim: true, maxlength: 4, default: '' },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

BankAccountSchema.plugin(softDeletePlugin);
BankAccountSchema.index({ user: 1, deletedAt: 1, isActive: 1 });
BankAccountSchema.index(
  { user: 1, legacyBucket: 1, isDefault: 1 },
  { unique: true, partialFilterExpression: { isDefault: true, deletedAt: null } }
);
```

### Key Design Properties
- **Integer-Piastre Precision:** `openingBalanceInPiastres` and `currentBalanceInPiastres` preserve FinStat's zero-float-drift invariant.
- **Partial Unique Default Index:** Guarantees at most one default account per `(user, legacyBucket)` for seamless fallback when legacy callers pass `paymentMethod: 'Bank'` without an explicit `bankAccountId`.
- **Soft-Delete & Tenant Isolation:** Uses `softDeletePlugin` and strict `{ user: req.effectiveUserId, deletedAt: null }` scoping on all queries.

---

## 3. Backward-Compatible `Expenditure` Dual-Key Migration

Add two optional nullable fields to `backend/models/Expenditure.js`:
- `bankAccountId: { type: Schema.Types.ObjectId, ref: 'BankAccount', default: null }`
- `toBankAccountId: { type: Schema.Types.ObjectId, ref: 'BankAccount', default: null }` (for inter-bank transfers)
- `accountRunningBalanceInPiastres: { type: Number, default: null }`

Add partial index:
```js
ExpenditureSchema.index(
  { user: 1, bankAccountId: 1, date: -1, _id: -1 },
  { partialFilterExpression: { bankAccountId: { $type: 'objectId' }, deletedAt: null } }
);
```

### Dual-Write Compatibility Rules
1. **Default System Accounts:** On first migration (idempotent script `backend/scripts/migrateMultiBankAccounts.js`), seed three default `BankAccount` records per user (`Primary Bank` → `legacyBucket: 'bank'`, `Cash Wallet` → `legacyBucket: 'cash'`, `Prepaid Card` → `legacyBucket: 'prepaid'`, all `isDefault: true`).
2. **Legacy Callers Preserved:** Existing endpoints and bridges (`incomeBridge.js`, `statementImportService.js`, `cardPaymentBridge.js`) continue accepting `paymentMethod: 'Bank' | 'Cash' | 'Prepaid'`. When `bankAccountId` is omitted, `ledgerService.js` resolves the user's `isDefault: true` account for that `legacyBucket`.
3. **Bucket Rollups Preserved:** Every write continues maintaining `runningBalances.{bank, cash, prepaid}` and `runningBalancesInPiastres.{bank, cash, prepaid}` (summed by `legacyBucket`) so existing charts, reports, and `ExpenditureLogPage` never regress during rollout.

---

## 4. Per-Account Running Balance Replay & `netWorthService` Integration

### Per-Account Replay (`backend/utils/ledgerHelpers.js`)
- `calculatePreviousAccountBalance(userId, bankAccountId, date, excludeId, session)`: queries the latest non-deleted `Expenditure` for `{ user, bankAccountId, deletedAt: null }` strictly before `(date, excludeId)`, falling back to `BankAccount.openingBalanceInPiastres`.
- `propagateAccountBalanceChanges(userId, bankAccountId, deltaInPiastres, fromDate, fromId, session)`: runs inside the same `executeInTransaction(..., { userId, acquireLedgerLock: true })` session, updating `accountRunningBalanceInPiastres` on subsequent rows for that `bankAccountId` AND atomically `$inc`-ing `BankAccount.currentBalanceInPiastres`.
- **Inter-Bank Transfers (`transactionType: 'na'`):** Debits `bankAccountId` (`-deltaP`) and credits `toBankAccountId` (`+deltaP`). When both accounts share `legacyBucket: 'bank'`, the aggregate `runningBalances.bank` net delta is `0` while each named account's `currentBalanceInPiastres` updates accurately.

### `netWorthService.js` & `cashFlowRunwayService.js`
- Feature-flagged via `USE_MULTI_BANK_LIQUID_BALANCE` (default `false` during shadow validation):
  - When enabled, liquid cash equals the sum of `currentBalanceInPiastres` across all active non-deleted `BankAccount` documents (converted to EGP via `fxService.js` for non-EGP foreign accounts), replacing the 3-bucket `Expenditure` read.
  - Shadow-read invariant: for single-currency EGP users with no foreign bank accounts, `sum(BankAccount.currentBalanceInPiastres)` MUST equal `runningBalancesInPiastres.bank + cash + prepaid` to the exact piastre.

---

## 5. API, UI Surface & Phased Rollout Plan

### API Surface (`/api/bank-accounts`)
- `GET /api/bank-accounts` — list active accounts with balances & summary totals.
- `POST /api/bank-accounts` — create named account (`auth`, `canModify`, `idempotency`, Zod validation).
- `PUT /api/bank-accounts/:id` — rename, toggle `isDefault`, or archive (`isActive: false`).
- `DELETE /api/bank-accounts/:id` — soft-delete (blocked with `409` if non-zero balance or linked active expenditures unless reassigned).
- `POST /api/bank-accounts/transfer` — atomic inter-account transfer (`idempotency` + `acquireLedgerLock: true`).

### UI Surface
- Dedicated `/settings/accounts` (or `/accounts`) management page following Dark Graphite D19 card layout + `.fs-privacy-mask`.
- Account selector dropdown on `ExpenditureForm`, `StatementImportModal`, `PaycheckFormPage`, and `incomeBridge`-enabled asset forms (defaulting to the user's default account).
- Account filter facet on `ExpenditureLogPage` alongside existing `paymentMethod` filter.

### Phased Rollout & Rollback
1. **Phase MB-1 (Additive Model & Backfill):** Deploy `BankAccount` model, `/api/bank-accounts` CRUD, and idempotent migration script creating default bucket accounts + backfilling `bankAccountId` on historical `Expenditure` rows. *(Rollback: drop `bankaccounts` collection, unset `bankAccountId`.)*
2. **Phase MB-2 (Dual-Write & Shadow Parity):** Enable dual-write in `ledgerService.js` + `incomeBridge.js` and verify 0-piastre drift between `BankAccount` sums and `runningBalancesInPiastres` via nightly parity check.
3. **Phase MB-3 (UI Cutover & Inter-Bank Transfers):** Ship `/accounts` page, form account selectors, and `USE_MULTI_BANK_LIQUID_BALANCE=true`. *(Rollback: flip `USE_MULTI_BANK_LIQUID_BALANCE=false` — legacy 3-bucket columns remain intact.)*
