# Product Requirements Document (PRD) — Initiative 03: Fractional Real Estate (`SAFE by Madinet Masr` & `Nawy Shares`)

> **Version**: `1.0`  
> **Date**: `2026-12-12`  
> **Status**: Agreed via `/grill-me` design interview; governs Phases **`F1`** and **`F2`**  
> **Prerequisites**: Audit v2 Phases `A2-2` (ACID + Idempotency) and `A2-3` (canonical `netWorthService` + transactional `incomeBridge`) — **Complete on `main`**.

---

## 1. Purpose & Product Scope

Fractional real estate platforms in Egypt allow retail investors to purchase fractional shares of residential and commercial properties. FinStat models the two primary Egyptian providers with their distinct accounting semantics rather than collapsing them into generic investments:

1. **SAFE by Madinet Masr (`SAFE_Madinet_Masr`)** — Income-generating & capital-appreciation fractional units:
   - Funding: fully funded share purchase (`totalShares`, `unitPurchasePriceInPiastres`, `currentUnitPriceInPiastres`).
   - Income: manual periodic **rental distributions** (`date`, `grossAmountInPiastres`, optional `feesInPiastres`, optional `taxInPiastres`, derived `netPayoutInPiastres = gross - fees - tax`).
   - Exits: **partial or full share exits** (`sharesSold`, `salePriceInPiastres`, `feesInPiastres`, proportional cost basis, realized P&L).
2. **Nawy Shares (`Nawy_Shares`)** — Off-plan fractional properties (capital appreciation & eventual resale, no rental income):
   - Funding: either **`fully_funded`** (lump-sum share purchase) OR **`installment`** (down payment + auto-generated editable installment schedule: `monthly | quarterly | semi_annual | annual` cadence + count).
   - Exits: **partial or full share exits** at/after delivery, OR **Early Resale Option** on installment plans (realized P&L computed strictly on **actual paid capital to date** net of resale/assignment fees; automatically cancels all remaining unpaid installments).

### Partner & Regulatory Disclaimer
FinStat is a **user-entered personal finance tracker**. It does not connect to SAFE by Madinet Masr or Nawy Shares brokerage APIs, does not execute trades or legal assignments, and does not provide tax or legal advice. All valuations, rental payouts, installment schedules, and resale figures are manually maintained by the user.

---

## 2. Canonical Accounting & Valuation Rules (Integer Piastres)

All monetary values are stored in **integer piastres** (`1 EGP = 100 piastres`) alongside EGP float mirrors for UI ergonomics.

### 2.1 Active Equity & Net Worth Contribution
Let `remainingShares = totalShares - sum(exits.sharesSold)` (guard `remainingShares >= 0`).
- **SAFE by Madinet Masr** (`fundingType = 'fully_funded'`):
  - `activeCostBasisInPiastres = round(totalCostBasisInPiastres * (remainingShares / totalShares))`
  - `activeValuationInPiastres = round(remainingShares * currentUnitPriceInPiastres)` (or `0` when `remainingShares === 0`)
  - **Net Worth contribution** = `activeValuationInPiastres`
- **Nawy Shares — Fully Funded** (`fundingType = 'fully_funded'`):
  - Same as SAFE: **Net Worth contribution** = `activeValuationInPiastres = round(remainingShares * currentUnitPriceInPiastres)`
- **Nawy Shares — Installment Plan** (`fundingType = 'installment'`):
  - `paidToDateInPiastres = downPaymentInPiastres + sum(installments where status === 'paid' -> amountInPiastres)`
  - `remainingCommitmentInPiastres = sum(installments where status === 'pending' -> amountInPiastres)`
  - **Net Worth contribution (Conservative Cost Basis)**: `paidToDateInPiastres` (for active positions; `0` once fully exited/early-resold).
  - **Informational Estimated Valuation**: `estimatedMarketValueInPiastres = round(remainingShares * currentUnitPriceInPiastres)` and `informationalAppreciationInPiastres = estimatedMarketValueInPiastres - totalContractPriceInPiastres` displayed on the Fractional Real Estate UI only (excluded from Net Worth until delivery/resale).

### 2.2 Partial & Full Share Exits
For any exit event (`type: 'share_sale' | 'early_resale'`):
- `netProceedsInPiastres = salePriceInPiastres - feesInPiastres`
- **Standard Share Sale (`share_sale`)**:
  - `proportionalCostBasisInPiastres = round(totalCostBasisInPiastres * (sharesSold / totalShares))`
  - `realizedPnLInPiastres = netProceedsInPiastres - proportionalCostBasisInPiastres`
- **Nawy Early Resale (`early_resale`, installment plans only)**:
  - Requires selling all remaining shares (`sharesSold === remainingShares`).
  - `realizedPnLInPiastres = netProceedsInPiastres - paidToDateInPiastres`
  - Automatically marks all `'pending'` installments as `'cancelled'`, sets `status = 'exited'`.

### 2.3 SAFE Rental Distributions & Total Return
- Each rental event stores `date`, `grossAmountInPiastres`, `feesInPiastres` (default `0`), `taxInPiastres` (default `0`), `netPayoutInPiastres = gross - fees - tax` (validated `>= 0`).
- `cumulativeNetRentInPiastres = sum(rentalPayouts.netPayoutInPiastres)`
- `totalReturnInPiastres = cumulativeNetRentInPiastres + realizedPnLInPiastres + unrealizedGainInPiastres`
- `totalReturnPct = totalInvestedInPiastres > 0 ? (totalReturnInPiastres / totalInvestedInPiastres) * 100 : 0`

### 2.4 Cash Ledger Bridge (`incomeBridge.js`)
Every cash-moving event supports an opt-in `syncToLedger: boolean` (default `false`) + `paymentMethod: 'Bank' | 'Cash' | 'Prepaid'` (default `'Bank'`):
- Initial purchase / down payment → `W` outflow (`categories: ['Real Estate']`, `linkedFractionalPropertyId`)
- Nawy installment `Mark Paid` → `W` outflow (`categories: ['Real Estate']`, `linkedFractionalPropertyId`, `linkedFractionalEventId`)
- SAFE rental payout → `T` inflow (`categories: ['Rental Income']`, `linkedFractionalPropertyId`, `linkedFractionalEventId`)
- Share exit / Early Resale → `T` inflow (`categories: ['Real Estate Sale']`, `linkedFractionalPropertyId`, `linkedFractionalEventId`)
- All bridged expenditures are protected by `isBridgeRecord()` (`400` on direct edit/delete) and atomically reversed via `reverseIncomeExpenditure()` on event/property deletion inside `executeInTransaction(..., { acquireLedgerLock: true })`.

---

## 3. Navigation, UI & Roll-Up Architecture

- **Unified `/real-estate` Hub**: Adds a clean segmented tab bar (`Whole Properties` | `Fractional Real Estate`, URL-synced via `?tab=whole|fractional`) at the top of `RealEstateLogPage.js` plus a dedicated detail view `/real-estate/fractional/:id` for managing SAFE rental logs, Nawy installment schedules, valuation updates, and partial/early-resale exits.
- **Design System**: Dark Graphite / 4-theme `var(--fs-*)` tokens, D19 mobile cards at `<= 768px` (`0px` horizontal overflow at `390px`), `.fs-privacy-mask` on all monetary figures, `ProtectedAction` viewer hiding, `useSubmitGuard` + `Idempotency-Key` on financial mutations, and `0` `jest-axe` violations.
- **Asset Class Roll-Up (Phase `F2`)**: Rolls up into the existing `Real Estate` asset class across `netWorthService`, `portfolioService` (XIRR), Rebalancing, and `comprehensiveReportService` (with a Whole vs. Fractional sub-breakdown); Nawy pending installments surface in `notificationService` (Notification Bell) and `cashFlowRunwayService` (30/90-day Cash Flow Runway).

---

## 4. Phased Delivery Roadmap

| Phase | Scope | Target |
|---|---|---|
| **Phase `F1`** | PRD (`PRD.md`), `FractionalProperty` model, pure `fractionalRealEstateService.js`, Zod schemas, `/api/fractional-real-estate` routes, opt-in `incomeBridge.js` helpers + `isBridgeRecord()` guard, `/real-estate?tab=fractional` tab + create/edit modal + `/real-estate/fractional/:id` detail page, real-RS & Jest/a11y tests | Current |
| **Phase `F2`** | Cross-module roll-ups into `netWorthService`, `portfolioService` (XIRR), `notificationService`, `cashFlowRunwayService`, `comprehensiveReportService`, and backup/export round-trip | Next |
