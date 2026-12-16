// frontend/src/test-utils/__tests__/coreFinancialPagesIntegration.test.js
/**
 * Phase A3-2 Gate W2c (R4b / T4b):
 * Real-apiClient integration tests across all 7 core financial pages
 * (Dashboard, Expenditures, Credit Cards, Trades, Paychecks, Lending, Portfolio)
 * plus 401 token-refresh & error-toast verification — zero `services/*` mocks.
 */
import React from 'react';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { createMockApiServer } from '../mockApiServer';
import { renderWithProviders } from '../renderWithProviders';
import apiClient from '../../services/apiClient';
import { CreditProvider } from '../../context/CreditContext';
import DashboardSummary from '../../pages/DashboardSummary';
import ExpenditureLogPage from '../../pages/expenditure/ExpenditureLogPage';
import CreditCardPage from '../../pages/credit-cards/CreditCardPage';
import TradeLogPage from '../../pages/trades/TradeLogPage';
import PaycheckLog from '../../pages/paycheck/PaycheckLog';
import LendingDashboardPage from '../../pages/lending/LendingDashboardPage';
import PortfolioDashboard from '../../pages/portfolio/PortfolioDashboard';

jest.mock('react-chartjs-2', () => ({
  Line: () => <div data-testid="mock-chart-line" />,
  Doughnut: () => <div data-testid="mock-chart-doughnut" />,
  Bar: () => <div data-testid="mock-chart-bar" />,
}));

describe('Phase A3-2 (W2c T4b): Real-apiClient Integration Harness across 7 Core Financial Pages', () => {
  let server;

  beforeEach(() => {
    server = createMockApiServer();
    server.setFallback(() => ({ status: 200, body: { success: true, data: [] } }));
  });

  afterEach(() => {
    server.restore();
    localStorage.clear();
  });

  test('0. exercises real apiClient.js 401 single-flight token refresh, mutations, and error toast taxonomy', async () => {
    const { toasts, unmount } = renderWithProviders(<div data-testid="harness-probe" />, {
      token: 'expired-token',
      user: { id: 'u1', username: 'mgr', role: 'manager' },
    });

    // 1. First call returns 401 -> apiClient refreshes -> retries with new token -> 200
    server.get('/api/goals', { status: 401, body: { message: 'Token expired' } }, { once: true });
    server.post('/api/auth/refresh', { status: 200, body: { token: 'fresh-jwt-token' } }, { once: true });
    server.get('/api/goals', { status: 200, body: { success: true, data: { goals: [] } } }, { once: true });

    const res = await apiClient.get('/goals');
    expect(res.data.goals).toEqual([]);
    expect(localStorage.getItem('token')).toBe('fresh-jwt-token');

    // 2. Exercise PUT/PATCH/DELETE + RegExp matcher on mockApiServer
    server.put(/\/api\/goals\/g1$/, (req) => ({ status: 200, body: { updated: req.body.name } }), { once: true });
    server.patch('/api/goals/g1', { status: 200, body: { patched: true } }, { once: true });
    server.delete('/api/goals/g1', { status: 200, body: { deleted: true } }, { once: true });
    expect((await apiClient.put('/goals/g1', { name: 'Saved' })).updated).toBe('Saved');
    expect((await apiClient.patch('/goals/g1', {})).patched).toBe(true);
    expect((await apiClient.delete('/goals/g1')).deleted).toBe(true);

    // 3. 500 error triggers real app:toast error dispatch captured by renderWithProviders
    server.get('/api/goals', { status: 500, body: { message: 'Upstream failure' } }, { once: true });
    await expect(apiClient.get('/goals', { retry: false })).rejects.toThrow('Upstream failure');
    expect(toasts.some((t) => t.type === 'error' && /Upstream failure/i.test(t.message))).toBe(true);

    server.reset();
    expect(server.getRequests()).toEqual([]);
    unmount();
  });

  test('1. Dashboard (DashboardSummary) loads consolidated summary via real apiClient', async () => {
    server.get('/api/dashboard/summary', {
      status: 200,
      body: {
        success: true,
        data: {
          netWorth: {
            liquidBank: 120000,
            liquidCash: 5000,
            liquidPrepaid: 1500,
            brokerCash: 0,
            totalLiquidAssets: 126500,
            lendingReceivables: 0,
            creditCardLiabilities: 4000,
            totalAssets: 526500,
            netWorth: 522500,
          },
          creditCards: { totalLimit: 50000, totalOutstanding: 4000, totalAvailable: 46000 },
          budgets: [],
          lending: { totalOutstanding: 0 },
          savingsForex: { totalCertValue: 100000, totalCertExpectedReturns: 120000, activeCertCount: 1, totalForexValue: 50000 },
          realEstates: [],
          assetBreakdown: {
            stocks: { invested: 80000, current: 100000 },
            mutualFunds: { invested: 50000, current: 60000 },
            gold: { invested: 70000, current: 90000 },
            certificates: { invested: 100000, current: 100000, expectedReturns: 120000 },
            currency: { invested: 45000, current: 50000 },
            realEstate: { invested: 0, current: 0 },
          },
        },
      },
    });
    server.get('/api/dashboard/net-worth-history', { status: 200, body: { success: true, data: { snapshots: [] } } });
    server.get('/api/dashboard/cash-flow-runway', {
      status: 200,
      body: { success: true, data: { startingLiquidCash: 126500, totalInflows: 0, totalOutflows: 0, projectedEndingCash: 126500, events: [] } },
    });

    renderWithProviders(<DashboardSummary />, { route: '/dashboard' });

    await waitFor(() => {
      expect(screen.getByText(/522,500/)).toBeInTheDocument();
    });
    expect(server.getRequests().some((r) => r.pathname === '/api/dashboard/summary')).toBe(true);
  });

  test('2. Expenditures (ExpenditureLogPage) fetches paginated ledger via real apiClient', async () => {
    server.get('/api/expenditures', {
      status: 200,
      body: {
        data: [
          {
            _id: 'exp-1',
            date: '2026-12-10T00:00:00.000Z',
            category: 'Groceries',
            description: 'Weekly supermarket',
            transactionType: 'W',
            paymentMethod: 'Bank',
            amount: 1250,
            runningBalances: { bank: 50000, cash: 1000, prepaid: 500 },
          },
        ],
        total: 1,
        page: 1,
        totalPages: 1,
      },
    });
    server.get('/api/categories', { status: 200, body: [{ _id: 'c1', name: 'Groceries', type: 'expense' }] });
    server.get('/api/expenditures/latest', { status: 200, body: { bank: 50000, cash: 1000, prepaid: 500 } });

    renderWithProviders(<ExpenditureLogPage />, { route: '/expenditures' });

    await waitFor(() => {
      expect(screen.getByText(/Weekly supermarket/i)).toBeInTheDocument();
    });
    expect(server.getRequests().some((r) => r.pathname === '/api/expenditures')).toBe(true);
  });

  test('3. Credit Cards (CreditCardPage) loads card summaries via real apiClient', async () => {
    server.get('/api/credit-cards', {
      status: 200,
      body: [
        {
          _id: 'cc-1',
          name: 'CIB Titanium',
          bank: 'CIB',
          limit: 60000,
          statementDay: 15,
          dueDay: 10,
          outstandingBalance: 4500,
          availableCredit: 55500,
        },
      ],
    });
    server.get('/api/credit-cards/summary', {
      status: 200,
      body: { totalLimit: 60000, totalOutstanding: 4500, totalAvailable: 55500, totalDueThisMonth: 4500, cards: [] },
    });

    renderWithProviders(
      <CreditProvider>
        <CreditCardPage />
      </CreditProvider>,
      { route: '/credit-cards' }
    );

    await waitFor(() => {
      expect(server.getRequests().some((r) => r.pathname.startsWith('/api/credit-cards'))).toBe(true);
    });
  });

  test('4. Trades (TradeLogPage) loads equity trade log via real apiClient', async () => {
    server.get('/api/trades', {
      status: 200,
      body: [
        {
          _id: 'tr-1',
          stockCode: 'COMI',
          transactionType: 'Buy',
          shares: 100,
          pricePerShare: 85,
          totalValue: 8500,
          date: '2026-12-01T00:00:00.000Z',
        },
      ],
    });

    renderWithProviders(<TradeLogPage />, { route: '/trades' });

    await waitFor(() => {
      expect(server.getRequests().some((r) => r.pathname.startsWith('/api/trades'))).toBe(true);
    });
  });

  test('5. Paychecks (PaycheckLog) loads paycheck history via real apiClient', async () => {
    server.get('/api/paychecks', {
      status: 200,
      body: [
        {
          _id: 'pay-1',
          month: 'December',
          year: 2026,
          payDate: '2026-12-01T00:00:00.000Z',
          grossSalary: 40000,
          netPay: 33500,
          deductions: { tax: 4500, socialInsurance: 2000 },
        },
      ],
    });

    renderWithProviders(<PaycheckLog />, { route: '/paycheck-log' });

    await waitFor(() => {
      expect(server.getRequests().some((r) => r.pathname.startsWith('/api/paychecks'))).toBe(true);
    });
  });

  test('6. Lending (LendingDashboardPage) loads P2P receivables via real apiClient', async () => {
    server.get('/api/lending/summary', {
      status: 200,
      body: {
        success: true,
        data: {
          totalOutstanding: 2500000,
          totalLent: 3000000,
          totalRepaid: 500000,
          activeLoansCount: 1,
          overdueLoansCount: 0,
        },
      },
    });
    server.get('/api/lending/persons', {
      status: 200,
      body: {
        success: true,
        data: [{ _id: 'p1', name: 'Ahmed', totalOutstanding: 2500000, activeLoansCount: 1 }],
      },
    });

    renderWithProviders(<LendingDashboardPage />, { route: '/lending' });

    await waitFor(() => {
      expect(screen.getByText(/Ahmed/i)).toBeInTheDocument();
    });
    expect(server.getRequests().some((r) => r.pathname.startsWith('/api/lending'))).toBe(true);
  });

  test('7. Portfolio (PortfolioDashboard) loads summary & holdings in 1 pass via real apiClient', async () => {
    server.get('/api/portfolio/summary', {
      status: 200,
      body: {
        success: true,
        data: {
          totalInvested: 150000,
          totalCurrentValue: 185000,
          netWorth: 185000,
          roi: 23.33,
          xirr: 18.5,
          realizedPnL: 5000,
          unrealizedPnL: 35000,
          allocations: [{ assetType: 'Stock', investedAmount: 150000, currentValue: 185000, currentPercentage: 100 }],
        },
      },
    });
    server.get('/api/portfolio/holdings', {
      status: 200,
      body: {
        success: true,
        data: [
          {
            id: 's1',
            name: 'Commercial International Bank',
            symbol: 'COMI',
            assetType: 'Stock',
            quantity: 1000,
            avgBuyPrice: 80,
            currentPrice: 95,
            totalCost: 80000,
            currentValue: 95000,
            unrealizedPnL: 15000,
            unrealizedPnLPercentage: 18.75,
          },
        ],
      },
    });
    server.get('/api/users/me', {
      status: 200,
      body: { success: true, data: { preferences: { costBasisMethod: 'average' } } },
    });

    renderWithProviders(<PortfolioDashboard />, { route: '/portfolio' });

    await waitFor(() => {
      expect(screen.getAllByText(/Commercial International Bank/i).length).toBeGreaterThan(0);
    });
    const holdingsCalls = server.getRequests().filter((r) => r.pathname === '/api/portfolio/holdings');
    expect(holdingsCalls).toHaveLength(1);

    // Toggle FIFO -> triggers 1 refreshed summary/holdings fetch
    const fifoBtn = screen.queryByRole('button', { name: /FIFO/i });
    if (fifoBtn) {
      fireEvent.click(fifoBtn);
      await waitFor(() => {
        expect(
          server.getRequests().filter((r) => r.pathname === '/api/portfolio/holdings').length
        ).toBeGreaterThanOrEqual(2);
      });
    }
  });
});
