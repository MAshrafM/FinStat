# 07 — Domain E: Frontend Performance, State Management & Architecture Audit

> **Domain**: E — Frontend Performance & Architecture  
> **Scope**: `frontend/src/App.js`, `ProtectedRoute.js`, `frontend/src/context/*` (10 contexts), `frontend/src/pages/*`, `frontend/src/services/*`  
> **Summary**: **1 Critical**, **3 High**, **3 Medium**, **1 Low** (8 findings)

---

## 1. Critical Finding

### `AUD2-FE-001` — Cross-Account Stale Data & Uninvalidated `MFContext` Price Cache on Account Switch
- **Type**: Confirmed Defect | **Severity**: Critical | **Priority**: P0 | **Complexity**: Low
- **Module**: Delegated Account Switching / Context Hydration
- **Files & Lines**: `frontend/src/components/layout/AccountSwitcher.js:67-94`, `frontend/src/components/ProtectedRoute.js:124-130`, `frontend/src/context/{Data,Gold,MF,Cert,Curr,Bank,Credit}Context.js`, `frontend/src/context/MFContext.js:14-19`
- **Problem & Evidence**: All 7 domain contexts fetch once on mount (`useEffect(..., [])`) and never subscribe to `useAuth().user?.id`. Switching accounts via `AccountSwitcher` updates `AuthContext`, yet every mounted context and page continues rendering the **previous user's financial data** until full page reload. `MFContext.js:14` holds a module-scoped `priceCache = new Map()` that is never cleared on logout or account switch.
- **Impact**: Users viewing a delegated family/dependent account see mixed or wrong financial figures from another user's session.
- **Recommended Solution**: Key `ProviderWrapper` / `<Outlet />` in `ProtectedRoute.js` by `user?.id` (`key={user?.id || 'anon'}`) so all domain contexts cleanly reset and re-fetch on account switch, and clear `MFContext`'s `priceCache` on `app:auth-change`.
- **Verification**: Jest + RTL test switching `AuthContext.user.id` and verifying all contexts re-fetch and `priceCache` resets.

---

## 2. High Findings

### `AUD2-FE-002` — Dashboard 21-Request Fan-Out, Duplicate Calls & Broken `isLoading` / Dead `error` State
- **Type**: Confirmed Defect | **Severity**: High | **Priority**: P1 | **Complexity**: Medium
- **Module**: Dashboard (`useDashboardData.js`, `Dashboard.js`, `DashboardSummary.js`)
- **Files & Lines**: `frontend/src/components/ProtectedRoute.js:41-43`, `frontend/src/pages/dashboard/useDashboardData.js:53-163, 429-450`, `frontend/src/pages/Dashboard.js:19-35`, `frontend/src/pages/DashboardSummary.js:31-45`
- **Problem & Evidence**:
  1. Mounting `/dashboard` fires **21 concurrent HTTP requests**: 13 across 7 contexts + 5 in `useDashboardData.js` (including **duplicate** `getCertificates()` and `getCurrency()` calls already made by `CertProvider` and `CurrProvider`) + 2 in `Dashboard.js` + 1 in `AccountSwitcher.js`.
  2. `useDashboardData.js:429-450` checks truthiness of `{}` and `0` default values in `hasMinimumData`, setting `isLoading = false` on render 1 before any API resolves (causing `0.00 EGP` flashes and CLS).
  3. `useDashboardData.js:54` declares `const [error] = useState(null);` with no setter and ignores all 7 contexts' `error` states — `DashboardSummary.js:35-45`'s error state is dead code.
- **Recommended Solution**: Eliminate duplicate `getCertificates()`/`getCurrency()` calls; derive `isLoading` and `error` accurately from underlying context states; consolidate Dashboard initial load behind a dedicated backend `/api/dashboard/summary` endpoint in Phase `A2-5`.
- **Verification**: Unit test in `useDashboardData.test.js` asserting `isLoading === true` while contexts load, `error` surfaces on failure, and duplicate fetches are absent.

### `AUD2-FE-003` — Unmemoized Context Values Causing App-Wide Cascading Re-Renders
- **Type**: Confirmed Defect | **Severity**: High | **Priority**: P1 | **Complexity**: Low
- **Module**: React Contexts
- **Files & Lines**: `ToastContext.js:78` (also mutates `window.__showToast` during render at line 48), `DataContext.js:415-430`, `BankContext.js:40`, `CertContext.js:27, 127-134`, `CreditContext.js:20, 40`, `CurrContext.js:67-73`, `GoldContext.js:60-67`, `MFContext.js:179-186`
- **Problem & Evidence**: 8 of 10 React contexts construct a fresh `value={{ ... }}` object on every render. Whenever any toast opens or dismisses, `ToastContext` re-renders **every** `useToast()` consumer in the entire app.
- **Recommended Solution**: Wrap every provider `value` in `useMemo` and helper callbacks in `useCallback`; move `window.__showToast` assignment strictly inside `useEffect`.
- **Verification**: React render-count unit test asserting toast state changes do not re-render memoized `useToast()` children.

### `AUD2-FE-004` — Missing Double-Submit Protection on 9 Financial Mutation Forms & Modals
- **Type**: Confirmed Defect | **Severity**: High | **Priority**: P0 | **Complexity**: Low
- **Module**: Financial Forms & Modals
- **Files & Lines**:
  1. `pages/trades/TradeForm.js:163-195` (`AddTradePage.js:21-30`, `EditTradePage.js`)
  2. `pages/expenditure/ExpenditureForm.js:424` (`AddExpenditurePage.js:31-39`)
  3. `pages/certificates/CertificateForm.js:83-107` (`AddCertificatePage.js:12-20`)
  4. `pages/credit-cards/AddTransactionModal.js:168-177`
  5. `pages/credit-cards/EditTransactionModal.js:193-202`
  6. `pages/credit-cards/AddCardModal.js:20-43, 112`
  7. `pages/credit-cards/EditCardModal.js`
  8. `pages/credit-cards/PartialPaymentModal.js:33-60, 159`
  9. `pages/certificates/CertificateDetailPage.js:252-260` (`handleConfirmDelete`)
- **Problem & Evidence**: None of these 9 mutation surfaces guard submit/confirm handlers with an `isSubmitting` ref/state or disable the submit button while the request is in flight.
- **Impact**: Double-clicking Submit creates duplicate trades, expenditures, certificates, card charges, and settlement payments. *(Positive: unsaved form data IS preserved on error.)*
- **Recommended Solution**: Create a shared `useSubmitGuard()` hook (using `useRef` + `useState` + per-attempt UUID `Idempotency-Key`) and apply it to all 9 forms/modals.
- **Verification**: RTL tests double-clicking Submit on each form/modal and asserting the API service is invoked **once**.

---

## 3. Medium & Low Findings

| ID | Sev | Module | File & Lines | Finding & Recommended Solution |
| :--- | :---: | :--- | :--- | :--- |
| **`AUD2-FE-005`** | Med | Artificial Delays & Duplicate Compute | `DataContext.js:373-404`, `BankContext.js:32-34`, `CreditContext.js:30-32`, `CurrContext.js:58-60`, `GoldContext.js:52-54`, `MFContext.js:152-177` | 6 contexts sleep `setTimeout(() => setIsLoading(false), 300)` without unmount cleanup; `DataContext` & `MFContext` compute derived summary metrics twice with `lodash/isEqual`. Remove all 300ms timers and derive via `useMemo`. |
| **`AUD2-FE-006`** | Med | Provider Thrashing, Stale Mutation Cache & Card N+1 | `ProtectedRoute.js:17-74`, `AddCertificatePage.js:15-16`, `CreditCardPage.js:100-106` | Navigating away from `/dashboard` and back unmounts/remounts all 7 providers; `AddCertificatePage` navigates to `/certificates` without refreshing `CertContext`; `CreditCardPage` "All Cards" mode fires `1 + 3N` API requests. Add shared query cache/invalidation and batch card summary endpoint. |
| **`AUD2-FE-007`** | Med | Monolithic Page Components & Static Context Bundle | `PaycheckFormPage.js` (1,265L), `CertificateDetailPage.js` (1,029L), `ExpenditureForm.js` (934L), `CertificateLogPage.js` (916L), `TradeSummaryPage.js` (801L), `ProtectedRoute.js:8-14` | Top 5 pages exceed 800–1,265 lines; `ProtectedRoute.js` statically imports all 7 domain contexts + `lodash/isEqual` into the entry chunk. Incrementally decompose top monolithic forms/pages and remove `lodash/isEqual` from entry bundle. |
| **`AUD2-FE-008`** | Low | Minor Timer / ObjectURL Leaks & `package.json` Hygiene | `SecuritySettingsPage.js:226, 262, 271`, `frontend/package.json:6-9` | Uncleaned 2s clipboard timers and unrevoked `URL.createObjectURL(file)`; `@testing-library/*` listed in `dependencies` instead of `devDependencies`. |
