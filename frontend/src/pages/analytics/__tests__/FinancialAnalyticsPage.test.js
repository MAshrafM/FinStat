// frontend/src/pages/analytics/__tests__/FinancialAnalyticsPage.test.js
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe, toHaveNoViolations } from 'jest-axe';
import FinancialAnalyticsPage from '../FinancialAnalyticsPage';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { createMockApiServer } from '../../../test-utils/mockApiServer';
import { clearApiCache } from '../../../services/apiClient';

expect.extend(toHaveNoViolations);

const capturedChartOptions = [];

jest.mock('react-chartjs-2', () => ({
  Bar: ({ options }) => {
    capturedChartOptions.push(options);
    return <div data-testid="mock-bar-chart" />;
  },
  Line: ({ options }) => {
    capturedChartOptions.push(options);
    return <div data-testid="mock-line-chart" />;
  },
}));

const MOCK_BREAKDOWN = {
  range: '90d',
  granularStartDate: '2026-12-18',
  snapshots: [
    {
      snapshotDate: '2026-12-01',
      allocationMode: 'coarse_3',
      netWorthInPiastres: 10000000,
      totalAssetsInPiastres: 10000000,
      liabilitiesInPiastres: 0,
      coarseInPiastres: {
        liquidAssetsInPiastres: 4000000,
        investedAssetsInPiastres: 6000000,
        lendingReceivablesInPiastres: 0,
      },
      allocationInPiastres: null,
    },
    {
      snapshotDate: '2026-12-18',
      allocationMode: 'granular_8',
      netWorthInPiastres: 12000000,
      totalAssetsInPiastres: 12000000,
      liabilitiesInPiastres: 0,
      coarseInPiastres: {
        liquidAssetsInPiastres: 5000000,
        investedAssetsInPiastres: 7000000,
        lendingReceivablesInPiastres: 0,
      },
      allocationInPiastres: {
        equities: 2000000,
        mutualFunds: 1000000,
        certificates: 1000000,
        gold: 1000000,
        realEstate: 1500000,
        forex: 500000,
        liquidCash: 5000000,
        receivables: 0,
      },
    },
  ],
  latestAllocation: {
    snapshotDate: '2026-12-18',
    allocationMode: 'granular_8',
    allocationInPiastres: {
      equities: 2000000,
      mutualFunds: 1000000,
      certificates: 1000000,
      gold: 1000000,
      realEstate: 1500000,
      forex: 500000,
      liquidCash: 5000000,
      receivables: 0,
    },
  },
};

const MOCK_COMPARISONS_MOM = {
  period: 'mom',
  summary: {
    currentSpendingInPiastres: 2500000,
    priorSpendingInPiastres: 2000000,
    spendingDeltaInPiastres: 500000,
    spendingDeltaPct: 25,
    currentIncomeInPiastres: 6000000,
    priorIncomeInPiastres: 6000000,
    incomeDeltaInPiastres: 0,
    incomeDeltaPct: 0,
    currentNetSavingsInPiastres: 3500000,
    priorNetSavingsInPiastres: 4000000,
    currentSavingsRatePct: 58.33,
    priorSavingsRatePct: 66.67,
  },
  categories: [
    {
      category: 'Groceries',
      currentInPiastres: 1500000,
      priorInPiastres: 1200000,
      deltaInPiastres: 300000,
      deltaPct: 25,
    },
  ],
};

const MOCK_COMPARISONS_YOY = {
  ...MOCK_COMPARISONS_MOM,
  period: 'yoy',
  summary: {
    ...MOCK_COMPARISONS_MOM.summary,
    currentSpendingInPiastres: 30000000,
    spendingDeltaPct: 10,
  },
};

const MOCK_BENCHMARKS = {
  range: '90d',
  householdTwr: {
    twrStatus: 'ok',
    cumulativeReturnPct: 8.5,
    approximatedIntervals: [],
    series: [
      { date: '2026-12-01', periodReturnPct: 0, cumulativeReturnPct: 0, isApproximated: false },
      { date: '2026-12-18', periodReturnPct: 8.5, cumulativeReturnPct: 8.5, isApproximated: false },
    ],
  },
  benchmarks: {
    gold24kEgp: {
      symbol: 'GOLD_24K_EGP',
      label: 'COMEX Gold Futures–Derived EGP per Gram (24K Equivalent)',
      disclaimer:
        'Indicative international benchmark derived from COMEX Gold Futures (GC=F / 31.1035) × USD/EGP (EGP=X); excludes local Egyptian retail premiums.',
      status: 'fresh',
      cumulativeReturnPct: 4.2,
      series: [
        { date: '2026-12-01', close: 4000, cumulativeReturnPct: 0 },
        { date: '2026-12-18', close: 4168, cumulativeReturnPct: 4.2 },
      ],
    },
    usdEgp: {
      symbol: 'USD_EGP',
      label: 'USD/EGP Exchange Rate',
      status: 'fresh',
      cumulativeReturnPct: 1.5,
      series: [
        { date: '2026-12-01', close: 49.0, cumulativeReturnPct: 0 },
        { date: '2026-12-18', close: 49.74, cumulativeReturnPct: 1.5 },
      ],
    },
    egx30: {
      symbol: 'EGX30',
      label: 'EGX30 Index',
      status: 'deferred',
      reason: 'Deferred per Q1: live Yahoo v8 probe (^CASE30) returned only 1 historical bar.',
      series: [],
      cumulativeReturnPct: null,
    },
  },
};

const MOCK_FIRE = {
  startingCapital: 120000,
  fireTarget: 6000000,
  netAnnualSpending: 240000,
  realReturnPct: 5.36,
  horizonYears: 30,
  derivedDefaults: {
    investableNetAssets: 120000,
    annualLivingSpending: 300000,
    projectedNetRentalIncome: 60000,
  },
  scenarios: {
    conservative: { realReturnPct: 2.36, yearsToFire: 24, finalWealth: 7200000, curve: [{ year: 0, projectedWealth: 120000 }] },
    base: { realReturnPct: 5.36, yearsToFire: 18, finalWealth: 9500000, curve: [{ year: 0, projectedWealth: 120000 }] },
    optimistic: { realReturnPct: 8.36, yearsToFire: 14, finalWealth: 14000000, curve: [{ year: 0, projectedWealth: 120000 }] },
  },
  disclaimer:
    'Illustrative mathematical projection only — not financial, tax, or investment advice.',
};

const MOCK_INCOME_MIX = {
  months: 12,
  activeInPiastres: 6000000,
  passiveInPiastres: 2000000,
  capitalGainsInPiastres: 2000000,
  excludedInPiastres: 15000000,
  totalRecognizedInPiastres: 10000000,
  percentages: { active: 60, passive: 20, capitalGains: 20 },
};

const MOCK_ANOMALIES = {
  months: 12,
  accountStatus: 'insufficient_history',
  minMonthsRequired: 6,
  anomalies: [],
};

describe('FinancialAnalyticsPage (Phase 4 W4 U5 — T8-UI Real-apiClient RTL + Privacy + jest-axe)', () => {
  let apiServer;

  beforeEach(() => {
    clearApiCache();
    capturedChartOptions.length = 0;
    document.documentElement.removeAttribute('data-fs-privacy');

    apiServer = createMockApiServer();
    apiServer.get('/api/analytics/net-worth-breakdown', () => ({ status: 200, body: MOCK_BREAKDOWN }));
    apiServer.get('/api/analytics/comparisons', (req) => ({
      status: 200,
      body: String(req?.url || '').includes('period=yoy') ? MOCK_COMPARISONS_YOY : MOCK_COMPARISONS_MOM,
    }));
    apiServer.get('/api/analytics/benchmarks', () => ({ status: 200, body: MOCK_BENCHMARKS }));
    apiServer.post('/api/analytics/fire-simulate', () => ({ status: 200, body: MOCK_FIRE }));
    apiServer.get('/api/analytics/income-mix', () => ({ status: 200, body: MOCK_INCOME_MIX }));
    apiServer.get('/api/analytics/anomalies', () => ({ status: 200, body: MOCK_ANOMALIES }));
  });

  afterEach(() => {
    apiServer.restore();
    document.documentElement.removeAttribute('data-fs-privacy');
  });

  test('renders all 6 sections via real apiClient, toggles MoM/YoY, runs FIRE simulation, and passes jest-axe', async () => {
    const { container } = renderWithProviders(<FinancialAnalyticsPage />, {
      route: '/analytics/financial',
      user: { id: 'u1', username: 'owner', role: 'manager', canModify: true },
    });

    await waitFor(() => {
      expect(screen.getByTestId('financial-analytics-page')).toBeInTheDocument();
    });

    // Section 1: granularStartDate badge & 8-bucket allocation grid
    expect(screen.getByTestId('granular-start-date-badge')).toHaveTextContent('2026-12-18');
    expect(screen.getByTestId('granular-allocation-grid')).toBeInTheDocument();

    // Section 2: toggle MoM -> YoY
    const yoyBtn = screen.getByRole('button', { name: 'YoY' });
    await userEvent.click(yoyBtn);
    await waitFor(() => {
      expect(screen.getByText(/Period Comparisons \(YOY\)/i)).toBeInTheDocument();
    });

    // Section 3: COMEX Gold & EGX30-deferred notices
    expect(screen.getByTestId('egx30-deferred-notice')).toHaveTextContent(/Deferred per Q1/i);
    expect(screen.getByTestId('benchmark-disclaimers')).toHaveTextContent(/COMEX Gold Futures/i);

    // Section 4: FIRE simulation + non-advisory disclaimer
    expect(screen.getByTestId('fire-disclaimer')).toHaveTextContent(/not financial, tax, or investment advice/i);
    const runBtn = screen.getByRole('button', { name: /Run Simulation/i });
    await userEvent.click(runBtn);
    await waitFor(() => {
      expect(screen.getByText(/18 yrs/i)).toBeInTheDocument();
    });

    // Section 6: <6m anomalies empty state
    expect(screen.getByTestId('anomalies-insufficient-history')).toHaveTextContent(/at least 6/i);

    // Accessibility gate (0 critical/serious violations)
    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });

  test('enforces Privacy Mode across DOM masks, Chart.js tooltip callbacks, and chart aria-labels', async () => {
    renderWithProviders(<FinancialAnalyticsPage />, {
      route: '/analytics/financial',
      user: { id: 'u1', username: 'owner', role: 'manager', canModify: true },
    });

    await waitFor(() => {
      expect(screen.getByTestId('financial-analytics-page')).toBeInTheDocument();
    });

    // Enable Privacy Mode on document root (simulating ThemeContext privacy toggle)
    document.documentElement.setAttribute('data-fs-privacy', 'true');

    // Monetary values in the granular allocation & FIRE cards carry .fs-privacy-mask
    const allocGrid = screen.getByTestId('granular-allocation-grid');
    expect(allocGrid).toHaveTextContent('Liquid Cash');
    const fireTargetValue = screen.getByText(/6,000,000/);
    expect(fireTargetValue).toHaveClass('fs-privacy-mask');

    // Chart aria-labels reactively switch to Privacy Mode and contain no monetary figures
    await waitFor(() => {
      const chartWraps = screen.getAllByRole('img');
      expect(chartWraps.length).toBe(3);
      for (const wrap of chartWraps) {
        expect(wrap.getAttribute('aria-label')).toMatch(/Privacy Mode/i);
      }
    });

    // Every Chart.js tooltip callback masks values under data-fs-privacy="true"
    expect(capturedChartOptions.length).toBeGreaterThanOrEqual(3);
    for (const opts of capturedChartOptions) {
      const labelFn = opts?.plugins?.tooltip?.callbacks?.label;
      expect(typeof labelFn).toBe('function');
      const output = labelFn({ dataset: { label: 'Series' }, parsed: { y: 123456 } });
      expect(output).toBe('Series: ••••••');
      expect(output).not.toContain('123456');
    }
  });
});
