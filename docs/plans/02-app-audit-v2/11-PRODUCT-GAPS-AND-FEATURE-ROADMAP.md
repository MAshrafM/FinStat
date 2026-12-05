# 11 — Domain I: Product Gaps, Workflows & Feature Roadmap

> **Domain**: I — Product Owner Assessment & Feature Completeness  
> **Scope**: All 62 active routes, navigation shell, cross-module financial workflows, reporting/analytics, and carry-forward items from Overhauls #1 & #2  
> **Principle**: Every recommendation below is tied to a concrete, verified gap in FinStat with direct personal-finance user value.

---

## 1. High-Value Product Gaps & Quick Wins (`FEAT2-*`)

| ID | Priority | Complexity | Gap & Codebase Evidence | Concrete User Benefit & Recommended Feature |
| :--- | :---: | :---: | :--- | :--- |
| **`FEAT2-001`** | **P1 (Quick Win)** | Low | **Orphaned Statutory Tax Summary API**: `GET /api/reports/tax-summary` (`backend/routes/reports.js:34-49`, `taxSummaryReportService.js`) is fully built and tested, yet **0 frontend files call it**. | Expose a "Tax Year-End Summary" view under `/reports/financial` (or `/salary/rules`) with print/PDF export so Egyptian users get instant annual tax/SI statements. |
| **`FEAT2-002`** | **P1 (Quick Win)** | Low | **Navigation Gaps & Stale Branding**: `Sidebar.js:9-74` omits existing pages `/salary/simulator`, `/analytics/purchasing-power`, and `/expenditures/bills`; `Sidebar.js:212` still renders `FinanceHub` instead of `FinStat`. | Add those 3 live features to Sidebar navigation and fix brand text to `FinStat`. |
| **`FEAT2-003`** | **P1 (Quick Win)** | Low | **Privacy Mode (Mask Monetary Balances)**: 0 occurrences across `frontend/src/`. | Add a `privacyMode` toggle in `ThemeContext` / `SettingsPage` + header eye icon masking balances (`••••• EGP`) when viewing finances in public. |
| **`FEAT2-004`** | **P1 (Quick Win)** | Low | **Themed 404 Page**: `App.js:120` maps `*` to `<LandingPage />`, dumping authenticated users to the marketing/login page on mistyped URLs. | Replace catch-all with a themed `NotFoundPage` offering a direct "Return to Dashboard" CTA for authenticated users. |
| **`FEAT2-005`** | **P1** | Medium | **Multi-Facet Expenditure Search & CSV/XLSX Statement Import**: `ExpenditureLogPage.js:75,173-176` only filters by `selectedType` (no text search, date range, category, payment method, or amount range); zero bank/card statement CSV import exists despite `csv-parser` & `ruleEngine.js` already being present. | Add full multi-facet filter bar to `ExpenditureLogPage` and a preview-and-deduplicate CSV/Excel statement import wizard wired into `ruleEngine.js` auto-categorization. |
| **`FEAT2-006`** | **P2** | Medium | **Historical Net Worth Snapshots & 30/90-Day Cash Flow Forecast**: No `NetWorthSnapshot` model exists in `backend/models/` — users cannot track net worth growth over time or see upcoming cash runway (recurring bills + card dues + certificate payouts + expected paychecks). | Add monthly/daily `NetWorthSnapshot` cron + historical Net Worth trend chart on Dashboard/Portfolio, plus a 30/90-day Cash Flow Runway widget. |
| **`FEAT2-007`** | **P2** | High | **Complete Cross-Module Ledger Bridges & Multi-Bank Account Support**: Real Estate (`realEstates.js`), Lending (`lendingService.js`), and Mutual Fund `Sell` (`mutualFundTrades.js`) do not bridge to the cash ledger; FinStat only supports 3 flat buckets (`Bank`, `Cash`, `Prepaid`) with no named bank/wallet accounts (CIB, NBE, Instapay, Vodafone Cash). | Bridge MF `Sell`, Lending disbursements/repayments, and Real Estate installments/rent to the cash ledger (optional toggle per entry); design a named `BankAccount` model for multi-bank tracking. |
| **`FEAT2-008`** | **P2** | Medium | **Proactive Due-Date Notifications & Financial Goals**: No upcoming-due alert center for credit card due dates, recurring bills, maturing certificates, or overdue P2P loans; no `Goal` model for emergency fund / savings targets. | Add an in-app Upcoming-Events notification bell in the shell (next 7 days + overdue) and a lightweight Financial Goals progress tracker. |
| **`FEAT2-009`** | **P2** | Low | **Expanded Print Stylesheets (`@media print`)**: Only `ComprehensiveReport.css:283` has `@media print`; missing on `StatementCyclePage`, `PaycheckLog`, `LoanDetailPage`, and Tax Summary. | Extract shared print utility rules (`theme-print.css`) and apply to Statements, Tax Summary, Paychecks, and Lending Person Statements. |
| **`FEAT2-010`** | **P2** | Medium | **Global Quick-Jump / Search Palette (`Ctrl+K`)**: 62 active routes across 15+ modules with no quick navigation or cross-module record search. | Add a lightweight `Ctrl+K` command palette for instant route navigation and quick search across expenditures, trades, loans, and certificates. |
| **`FEAT2-011`** | **P3** | Medium | **PWA Installability Phase 1 (`FEAT-010` replacement)**: `frontend/public/manifest.json:21-24` has CRA boilerplate (`#000000`/`#ffffff`, duplicate `site.webmanifest`) and 0 Service Worker files. | Align `manifest.json` with Dark Graphite (`#101114`), remove duplicate `site.webmanifest`, and add a minimal Workbox app-shell Service Worker for mobile installability (keep native mobile app deferred). |
| **`FEAT2-012`** | **P3 (Cleanup)** | Low | **Dead Code Removal**: Unrouted legacy pages (`CalendarAnalysis.js`, `FiscalAnalysis.js`, `SocialInsurancePage.js`, `TaxesPage.js`), dead `Navbar.js`/`Navbar.css`, stale `/bank-accounts` entry in `ProtectedRoute.js:25`, unused `csv-parser` if not wired to `FEAT2-005`. | Remove confirmed dead files after verifying zero test/import references. |

> [!NOTE]
> **Extracted Initiative (`INIT-03`)**: **Fractional Real Estate Investments (SAFE by Madinet Masr & Nawy Shares)** was promoted to its own dedicated product initiative at [`docs/plans/03-fractional-real-estate/README.md`](../03-fractional-real-estate/README.md) with its own PRD and hard production dependency on `A2-2` and `A2-3`. Audit v2 tracks exactly **12** product items (`FEAT2-001`–`FEAT2-012`).

---

## 2. Formal Disposition of Carry-Forward Items (`docs/plans/02-app-audit-v2/README.md`)

| Previous Item | Current Codebase Status | Audit v2 Disposition |
| :--- | :--- | :--- |
| **`MF-SEC-005` — Cloud object storage for attachments** | No file attachment feature currently exposed outside admin backup upload (`multer` in-memory). | **Keep Deferred** (not needed until receipt/document upload feature is scoped). |
| **`FEAT-010` — Mobile native app** | Web app is responsive (`390px` D19 cards verified). | **Replace with `FEAT2-011` (PWA Phase 1)**; keep native mobile app deferred. |
| **Print stylesheet (`@media print`)** | Exists only on `ComprehensiveReport.css:283`. | **Adopt (`FEAT2-009`)** across Statements, Tax Summary, and Lending. |
| **RTL / Arabic localization** | Zero i18n framework or `dir="rtl"` present. | **Keep Deferred** to a dedicated i18n phase if Arabic UI is prioritized. |
| **Privacy mode (mask balances)** | Absent. | **Adopt (`FEAT2-003`)** — high-value quick win. |
| **Themed 404 page** | `*` routes to `<LandingPage />`. | **Adopt (`FEAT2-004`)** — quick win. |
| **`@layer` CSS cascade & Storybook** | Not present; 4-theme token pipeline already stable (`0` Stylelint violations). | **Defer** — low ROI compared to functional, transaction, and error-UX priorities. |
