// frontend/src/components/ProtectedRoute.js
import React, { useState, useMemo, useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import Navbar from './Navbar';
import Sidebar from './Sidebar';
import CommandPalette from './common/CommandPalette';
import { useAuth } from '../context/AuthContext';
import ViewOnlyBanner from './common/ViewOnlyBanner';
import ErrorBoundary from './common/ErrorBoundary';
import { DataProvider } from '../context/DataContext';
import { GoldProvider } from '../context/GoldContext';
import { MFProvider } from '../context/MFContext';
import { CertProvider } from '../context/CertContext';
import { CurrProvider } from '../context/CurrContext';
import { BankProvider } from '../context/BankContext';
import { CreditProvider } from '../context/CreditContext';
import { Loading } from './ui';
// Route configuration for better maintainability
const ROUTE_CONFIG = {
  basicRoutes: ['/dashboard', '/summary', '/portfolio', '/goals', '/salary-profile', '/paycheck-log', '/expenditures', '/trades', '/real-estate', '/real-estate/new', '/real-estate/edit', '/real-estate/fractional', '/analysis/payroll', '/salary/rules', '/lending', '/reports/tax-summary'],
  contextRoutes: {
    data: ['/trades/new', '/trades/add', '/trades/edit', '/trade-summary', '/corporate-actions'],
    gold: ['/gold-wallet/summary'],
    mf: ['/mutual-funds/summary'],
    cert: ['/certificates'],
    curr: ['/currency'],
    credit: ['/credit-cards']
  },
  fullDataRoutes: [] // Dashboard now consumes consolidated GET /api/dashboard/summary directly (AUDIT-V3 W1a U2)
};

// Helper function to determine required providers
const getRequiredProviders = (pathname) => {
  const { basicRoutes, contextRoutes, fullDataRoutes } = ROUTE_CONFIG;
  
  // Check if route needs no providers
  if (basicRoutes.includes(pathname)) {
    return [];
  }
  
  // Check if route needs all providers
  if (fullDataRoutes.some(route => pathname.startsWith(route))) {
    // eslint-disable-next-line no-restricted-syntax -- 'gold' is a context provider key, not a CSS color
    return ['data', 'gold', 'mf', 'cert', 'curr', 'bank', 'credit'];
  }
  
  // Check specific context needs
  const requiredProviders = [];
  Object.entries(contextRoutes).forEach(([key, routes]) => {
    if (routes.some(route => pathname.startsWith(route))) {
      requiredProviders.push(key);
    }
  });
  
  return requiredProviders;
};

// Provider wrapper component
const ProviderWrapper = ({ providers, children }) => {
  const providerMap = {
    data: DataProvider,
    gold: GoldProvider,
    mf: MFProvider,
    cert: CertProvider,
    curr: CurrProvider,
    bank: BankProvider,
    credit: CreditProvider
  };

  // Recursively wrap children with required providers
  return providers.reduce((acc, providerKey) => {
    const Provider = providerMap[providerKey];
    return Provider ? <Provider>{acc}</Provider> : acc;
  }, children);
};

const ProtectedRoute = () => {
  const { user, token, isAdmin, isManager } = useAuth();
  const activeUserKey = user?.id || user?._id || 'anon';
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const handleSidebarToggle = () => setSidebarOpen(prev => !prev);

  useEffect(() => {
    const handleGlobalShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCmdkOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, []);

  // Memoize required providers to avoid recalculation on every render
  const requiredProviders = useMemo(() => 
    getRequiredProviders(location.pathname), 
    [location.pathname]
  );

  if (!token) {
    return <Navigate to="/" replace />;
  }

  // Tax Brackets and Social Insurance configs are strictly Admin-only
  const isAdminOnlyRoute =
    location.pathname.startsWith('/admin/tax-brackets') ||
    location.pathname.startsWith('/admin/social-insurance');
  if (isAdminOnlyRoute && !isAdmin) {
    return <Navigate to="/dashboard" replace />;
  }

  if (location.pathname.startsWith('/admin') && !isAdmin && !isManager) {
    return <Navigate to="/dashboard" replace />;
  }

  const isFullBleedPage =
    location.pathname.startsWith('/portfolio') ||
    location.pathname.startsWith('/real-estate');

  return (
    <div className="App">
      <a href="#main-content" className="fs-skip-link">
        Skip to main content
      </a>
      <Navbar
        onSidebarToggle={handleSidebarToggle}
        onOpenCommandPalette={() => setCmdkOpen(true)}
      />
      <Sidebar />
      <CommandPalette isOpen={cmdkOpen} onClose={() => setCmdkOpen(false)} />
      <main
        id="main-content"
        tabIndex={-1}
        className={`main-content fs-page ${sidebarOpen ? 'sidebar-open' : ''} ${
          isFullBleedPage ? 'full-bleed' : ''
        }`}
      >
        <ViewOnlyBanner />
        <ErrorBoundary resetKey={location.pathname} variant="route">
          <React.Suspense fallback={<Loading variant="route" text="Loading session..." />}>
            {requiredProviders.length > 0 ? (
              <ProviderWrapper key={activeUserKey} providers={requiredProviders}>
                <Outlet />
              </ProviderWrapper>
            ) : (
              <Outlet key={activeUserKey} />
            )}
          </React.Suspense>
        </ErrorBoundary>
      </main>
    </div>
  );
};

export default ProtectedRoute;