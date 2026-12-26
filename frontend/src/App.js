// frontend/src/App.js
import React from 'react';
import { BrowserRouter as Router, Route, Routes, Navigate } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute'; // Keep standard import for immediate auth evaluation
import { ToastProvider } from './context/ToastContext';
import { ConnectionProvider } from './context/ConnectionContext';
import ConnectionStatusBanner from './components/common/ConnectionStatusBanner';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import ErrorBoundary from './components/common/ErrorBoundary';
import { Loading } from './components/ui';
import './App.css';

const LandingPage = React.lazy(() => import('./pages/LandingPage'));
const NotFoundPage = React.lazy(() => import('./pages/NotFoundPage'));
const Dashboard = React.lazy(() => import('./pages/Dashboard'));
const Portfolio = React.lazy(() => import('./pages/portfolio/PortfolioDashboard'));

// User Profile
const ProfilePage = React.lazy(() => import('./pages/profile/ProfilePage'));

// Salary Management & Profiles
const SalaryProfilePage = React.lazy(() => import('./pages/salary/SalaryProfilePage'));
const PaycheckFormPage = React.lazy(() => import('./pages/salary/PaycheckFormPage'));

// Salary & Paycheck Support
const PaycheckLog = React.lazy(() => import('./pages/paycheck/PaycheckLog'));
const SalaryHistory = React.lazy(() => import('./pages/salary/SalaryHistory'));
const EditProfilePage = React.lazy(() => import('./pages/salary/EditProfilePage'));
const EditHistoryRecord = React.lazy(() => import('./pages/salary/EditHistoryRecord'));
const UpdateSalary = React.lazy(() => import('./pages/salary/UpdateSalary'));

// Pay Analysis
const PayrollAnalyticsPage = React.lazy(() => import('./pages/analysis/PayrollAnalyticsPage'));

// Social Insurance & Taxes (User & Admin)
const PayrollRulesHub = React.lazy(() => import('./pages/salary/PayrollRulesHub'));
const TaxSimulator = React.lazy(() => import('./pages/salary/TaxSimulator'));
const TaxConfigPage = React.lazy(() => import('./pages/admin/TaxConfigPage'));
const InsuranceConfigPage = React.lazy(() => import('./pages/admin/InsuranceConfigPage'));
const BackupPage = React.lazy(() => import('./pages/admin/BackupPage'));

// Expenditures
const ExpenditureLogPage = React.lazy(() => import('./pages/expenditure/ExpenditureLogPage'));
const AddExpenditurePage = React.lazy(() => import('./pages/expenditure/AddExpenditurePage'));
const EditExpenditurePage = React.lazy(() => import('./pages/expenditure/EditExpenditurePage'));
const ExpenditureAnalysisPage = React.lazy(() => import('./pages/expenditure/ExpenditureAnalysisPage'));
const RulesPage = React.lazy(() => import('./pages/expenditure/RulesPage'));
const RecurringSuggestionsPage = React.lazy(() => import('./pages/expenditure/RecurringSuggestionsPage'));
const RecurringBills = React.lazy(() => import('./pages/expenditure/RecurringBills'));
const BudgetsPage = React.lazy(() => import('./pages/expenditure/BudgetsPage'));
const SmsInboxPage = React.lazy(() => import('./pages/expenditure/SmsInboxPage'));

// Trades
const TradeLogPage = React.lazy(() => import('./pages/trades/TradeLogPage'));
const AddTradePage = React.lazy(() => import('./pages/trades/AddTradePage'));
const EditTradePage = React.lazy(() => import('./pages/trades/EditTradePage'));
const TradeSummaryPage = React.lazy(() => import('./pages/trades/TradeSummaryPage'));
const StockTrendsPage = React.lazy(() => import('./pages/trades/StockTrendsPage'));

// Mutual Funds
const MutualFundLogPage = React.lazy(() => import('./pages/mutual-funds/MutualFundLogPage'));
const AddMutualFundPage = React.lazy(() => import('./pages/mutual-funds/AddMutualFundPage'));
const EditMutualFundPage = React.lazy(() => import('./pages/mutual-funds/EditMutualFundPage'));
const MutualFundSummaryPage = React.lazy(() => import('./pages/mutual-funds/MutualFundSummaryPage'));

// Gold Logs
const GoldLogPage = React.lazy(() => import('./pages/gold/GoldLogPage'));
const AddGoldPage = React.lazy(() => import('./pages/gold/AddGoldPage'));
const EditGoldPage = React.lazy(() => import('./pages/gold/EditGoldPage'));
const GoldSummaryPage = React.lazy(() => import('./pages/gold/GoldSummaryPage'));
const PurchasingPowerChart = React.lazy(() => import('./pages/analytics/PurchasingPowerChart'));
const FinancialAnalyticsPage = React.lazy(() => import('./pages/analytics/FinancialAnalyticsPage'));

// Certificates
const CertificateLogPage = React.lazy(() => import('./pages/certificates/CertificateLogPage'));
const CertificateDetailPage = React.lazy(() => import('./pages/certificates/CertificateDetailPage'));
const AddCertificatePage = React.lazy(() => import('./pages/certificates/AddCertificatePage'));
const EditCertificatePage = React.lazy(() => import('./pages/certificates/EditCertificatePage'));

// Currency
const CurrencyLogPage = React.lazy(() => import('./pages/currency/CurrencyLogPage'));
const CurrencyDetailPage = React.lazy(() => import('./pages/currency/CurrencyDetailPage'));
const AddCurrencyPage = React.lazy(() => import('./pages/currency/AddCurrencyPage'));
const EditCurrencyPage = React.lazy(() => import('./pages/currency/EditCurrencyPage'));

// Real Estate
const RealEstateLogPage = React.lazy(() => import('./pages/real-estate/RealEstateLogPage'));
const AddRealEstatePage = React.lazy(() => import('./pages/real-estate/AddRealEstatePage'));
const EditRealEstatePage = React.lazy(() => import('./pages/real-estate/EditRealEstatePage'));
const FractionalDetailPage = React.lazy(() => import('./pages/real-estate/fractional/FractionalDetailPage'));

// Credit Cards
const CreditCardPage = React.lazy(() => import('./pages/credit-cards/CreditCardPage'));
const StatementCyclePage = React.lazy(() => import('./pages/credit-cards/StatementCyclePage'));
const DebtPayoffPage = React.lazy(() => import('./pages/credit-cards/DebtPayoffPage'));
const ReconciliationPage = React.lazy(() => import('./pages/credit-cards/ReconciliationPage'));

// Security & Access Control
const SecuritySettingsPage = React.lazy(() => import('./pages/security/SecuritySettingsPage'));
const SettingsPage = React.lazy(() => import('./pages/profile/SettingsPage'));
const RecycleBin = React.lazy(() => import('./pages/profile/RecycleBin'));

// Advanced Portfolio & Corporate Actions
const CorporateActionWizard = React.lazy(() => import('./pages/trades/CorporateActionWizard'));
const CorporateActionsList = React.lazy(() => import('./pages/trades/CorporateActionsList'));
const RebalancingPage = React.lazy(() => import('./pages/portfolio/RebalancingPage'));
const ComprehensiveReportPage = React.lazy(() => import('./pages/reports/ComprehensiveReportPage'));
const TaxSummaryReportPage = React.lazy(() => import('./pages/reports/TaxSummaryReportPage'));

// Lending Tracker (P2P Personal Loans & Receivables)
const LendingDashboardPage = React.lazy(() => import('./pages/lending/LendingDashboardPage'));
const PersonDetailPage = React.lazy(() => import('./pages/lending/PersonDetailPage'));
const LoanDetailPage = React.lazy(() => import('./pages/lending/LoanDetailPage'));

// Financial Goals
const GoalsPage = React.lazy(() => import('./pages/goals/GoalsPage'));

// Multi-Bank & E-Wallet Accounts
const AccountsPage = React.lazy(() => import('./pages/accounts/AccountsPage'));

// Admin User Management
const AdminDashboard = React.lazy(() => import('./pages/admin/AdminDashboard'));

function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <ConnectionProvider>
          <AuthProvider>
            <ThemeProvider>
              <ConnectionStatusBanner />
              <Router>
            <React.Suspense fallback={<Loading variant="route" text="Loading application..." />}>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route element={<ProtectedRoute />}>
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/accounts" element={<AccountsPage />} />
                <Route path="/goals" element={<GoalsPage />} />
                <Route path="/portfolio" element={<Portfolio />} />
                <Route path="/portfolio/rebalancing" element={<RebalancingPage />} />
                <Route path="/reports/financial" element={<ComprehensiveReportPage />} />
                <Route path="/reports/tax-summary" element={<TaxSummaryReportPage />} />
                <Route path="/summary" element={<Navigate to="/dashboard" replace />} />
                <Route path="/profile" element={<ProfilePage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/settings/recycle-bin" element={<RecycleBin />} />
                <Route path="/security" element={<SecuritySettingsPage />} />
                <Route path="/corporate-actions" element={<CorporateActionsList />} />
                <Route path="/corporate-actions/wizard" element={<CorporateActionWizard />} />
                <Route path="/admin" element={<AdminDashboard />} />
                <Route path="/admin/tax-brackets" element={<TaxConfigPage />} />
                <Route path="/admin/social-insurance" element={<InsuranceConfigPage />} />
                <Route path="/admin/backup" element={<BackupPage />} />
                
                {/* Salary & Paycheck Routes (Canonical & Legacy Redirects) */}
                <Route path="/salary-profile" element={<Navigate to="/salary/profiles" replace />} />
                <Route path="/salary/profiles" element={<SalaryProfilePage />} />
                <Route path="/salary-profile/history" element={<SalaryHistory />} />
                <Route path="/salary-profile/edit" element={<EditProfilePage />} />
                <Route path="/salary-profile/history/edit/:historyId" element={<EditHistoryRecord />} />
                <Route path="/salary-profile/update" element={<UpdateSalary />} />

                <Route path="/paycheck-log" element={<Navigate to="/salary/paychecks" replace />} />
                <Route path="/salary/paychecks" element={<PaycheckLog />} />
                <Route path="/paycheck-log/new" element={<Navigate to="/salary/paychecks/new" replace />} />
                <Route path="/salary/paychecks/new" element={<PaycheckFormPage />} />
                <Route path="/paycheck-log/edit/:id" element={<Navigate to="/salary/paychecks" replace />} />
                <Route path="/salary/paychecks/edit/:id" element={<PaycheckFormPage />} />

                {/* Analytics */}
                <Route path="/analysis/payroll" element={<PayrollAnalyticsPage />} />
                <Route path="/analysis/calendar" element={<Navigate to="/analysis/payroll?cycle=calendar" replace />} />
                <Route path="/analysis/fiscal" element={<Navigate to="/analysis/payroll?cycle=fiscal" replace />} />

                {/* Social Insurance & Taxes (Canonical & Legacy Redirects) */}
                <Route path="/salary/rules" element={<PayrollRulesHub />} />
                <Route path="/salary/simulator" element={<TaxSimulator />} />
                <Route path="/social-insurance" element={<Navigate to="/salary/rules?tab=insurance" replace />} />
                <Route path="/taxes" element={<Navigate to="/salary/rules?tab=taxes" replace />} />

                {/* Expenditures & Automation */}
                <Route path="/expenditures" element={<ExpenditureLogPage />} />
                <Route path="/expenditures/new" element={<AddExpenditurePage />} />
                <Route path="/expenditures/edit/:id" element={<EditExpenditurePage />} />
                <Route path="/expenditures/rules" element={<RulesPage />} />
                <Route path="/expenditures/budgets" element={<BudgetsPage />} />
                <Route path="/expenditures/recurring" element={<RecurringSuggestionsPage />} />
                <Route path="/expenditures/bills" element={<RecurringBills />} />
                <Route path="/expenditures/sms-inbox" element={<SmsInboxPage />} />
                <Route path="/expenditure-analysis" element={<ExpenditureAnalysisPage />} />

                {/* Investment Asset Classes (Canonical & Legacy Redirects) */}
                <Route path="/trades" element={<TradeLogPage />} />
                <Route path="/trades/new" element={<Navigate to="/trades/add" replace />} />
                <Route path="/trades/add" element={<AddTradePage />} />
                <Route path="/trades/edit/:id" element={<EditTradePage />} />
                <Route path="/trade-summary" element={<TradeSummaryPage />} />
                <Route path="/trades/trends" element={<StockTrendsPage />} />
                <Route path="/mutual-funds" element={<MutualFundLogPage />} />
                <Route path="/mutual-funds/new" element={<AddMutualFundPage />} />
                <Route path="/mutual-funds/edit/:id" element={<EditMutualFundPage />} />
                <Route path="/mutual-funds/summary" element={<MutualFundSummaryPage />} />
                <Route path="/gold-wallet" element={<GoldLogPage />} />
                <Route path="/gold-wallet/new" element={<AddGoldPage />} />
                <Route path="/gold-wallet/edit/:id" element={<EditGoldPage />} />
                <Route path="/gold-wallet/summary" element={<GoldSummaryPage />} />
                <Route path="/analytics/purchasing-power" element={<PurchasingPowerChart />} />
                <Route path="/analytics/financial" element={<FinancialAnalyticsPage />} />
                <Route path="/certificates" element={<CertificateLogPage />} />
                <Route path="/certificates/:id" element={<CertificateDetailPage />} />
                <Route path="/certificates/new" element={<AddCertificatePage />} />
                <Route path="/certificates/edit/:id" element={<EditCertificatePage />} />
                <Route path="/currency" element={<CurrencyLogPage />} />
                <Route path="/currency/:id" element={<CurrencyDetailPage />} />
                <Route path="/currency/new" element={<AddCurrencyPage />} />
                <Route path="/currency/edit/:id" element={<EditCurrencyPage />} />
                <Route path="/real-estate" element={<RealEstateLogPage />} />
                <Route path="/real-estate/new" element={<AddRealEstatePage />} />
                <Route path="/real-estate/edit/:id" element={<EditRealEstatePage />} />
                <Route path="/real-estate/fractional/:id" element={<FractionalDetailPage />} />
                <Route path="/credit-cards" element={<CreditCardPage />} />
                <Route path="/credit-cards/statements" element={<StatementCyclePage />} />
                <Route path="/credit-cards/debt-payoff" element={<DebtPayoffPage />} />
                <Route path="/credit-cards/reconcile" element={<ReconciliationPage />} />

                {/* Lending Tracker (P2P Personal Loans & Receivables) */}
                <Route path="/lending" element={<LendingDashboardPage />} />
                <Route path="/lending/persons/:id" element={<PersonDetailPage />} />
                <Route path="/lending/loans/:id" element={<LoanDetailPage />} />
              </Route>
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </React.Suspense>
          </Router>
          </ThemeProvider>
        </AuthProvider>
        </ConnectionProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}

export default App;
