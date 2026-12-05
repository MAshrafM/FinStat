# Initiative 03: Fractional Real Estate Investments (SAFE by Madinet Masr & Nawy Shares)

> **Status**: **Scoped / Deferred to Separate PRD** (Extracted from Audit v2 per Engineering Review)  
> **Hard Prerequisites**: Audit v2 Phases **`A2-2`** (ACID transactions + HTTP Idempotency) and **`A2-3`** (canonical `netWorthService` + transactional `incomeBridge`) must be **in production and stable** (not merely merged) before implementation begins.

---

## 1. Why a Separate Initiative?

Fractional Real Estate is a **new product vertical**, not a minor enhancement to whole-property tracking (`backend/models/RealEstate.js`). It requires its own Product Requirements Document (PRD), accounting semantics, partner-specific workflows, and success metrics without gating Audit v2 remediation (`A2-1`–`A2-7`).

---

## 2. Core Provider Distinction (Required in PRD)

The data model and UI must distinguish **two distinct Egyptian fractional real estate providers** (not generic investment types):

| Dimension | **SAFE by Madinet Masr** (`SAFE_Madinet_Masr`) | **Nawy Shares** (`Nawy_Shares`) |
| :--- | :--- | :--- |
| **Property Focus** | Income-generating & capital-appreciation fractional units | Off-plan fractional properties (appreciation & eventual resale) |
| **Return Profile** | **Rental income** (periodic distributions) **+** **capital appreciation** | **Capital appreciation & eventual resale only** (no rental income) |
| **Funding Structure** | Fractional share purchase (share count, unit price, valuation updates) | **Fully funded ownership** (`fully_funded`) **OR** **Installment-based investment** (`installment`: down payment + scheduled installments, paid vs. remaining commitment) |
| **Exit / Liquidity** | Share resale / exit (total return = cumulative rental payouts + capital gain) | Eventual resale at/after delivery **OR** **Early Resale Option** on installment plans (realized P&L computed strictly on **actual paid capital to date** net of resale/assignment fees; cancels remaining unpaid installments) |
| **Ledger & Analytics** | Optional transactional `incomeBridge` for purchases, rental payouts, and exits; integer-piastre precision; canonical `netWorthService` & XIRR integration | Optional transactional `incomeBridge` for down payments, installments, and resale/early-resale proceeds; Net Worth uses **paid equity + appreciation** (not unpaid contract commitment); upcoming installments surface in Cash Flow Runway & Due-Date Notifications |

---

## 3. Pre-Implementation Checklist (Before Creating `PLAN.md`)
1. Confirm `A2-2` and `A2-3` are live in production and stable.
2. Author full PRD covering accounting rules (partial exits, early-resale assignment fees, rental tax treatment if any, valuation update cadence) and UI wireframes adhering to Dark Graphite / 4-theme tokens & D19 mobile cards.
3. Define success metrics and partner/regulatory disclaimers (user-entered tracking vs. live brokerage integration).
