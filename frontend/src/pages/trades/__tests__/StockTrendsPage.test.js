// frontend/src/pages/trades/__tests__/StockTrendsPage.test.js
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe, toHaveNoViolations } from 'jest-axe';
import StockTrendsPage from '../StockTrendsPage';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { createMockApiServer } from '../../../test-utils/mockApiServer';
import { clearApiCache } from '../../../services/apiClient';

expect.extend(toHaveNoViolations);

const capturedChartOptions = [];

jest.mock('react-chartjs-2', () => ({
  Line: ({ options }) => {
    capturedChartOptions.push(options);
    return <div data-testid="mock-stock-line-chart" />;
  },
}));

const MOCK_OVERVIEW = {
  disclaimer:
    'Deterministic technical signals computed from historical price data — informational only and not regulated investment advice.',
  totalEquitiesMarketValue: 50000,
  watchlistCount: 1,
  watchlistLimit: 50,
  items: [
    {
      stockCode: 'COMI',
      isHeld: true,
      isWatchlisted: true,
      signal: 'Bullish Trend / Hold',
      latestAdjClose: 85.5,
      concentration: 20,
      indicators: { sma20: 82, sma50: 80, sma200: 75, rsi14: 58.2, high52w: 90, low52w: 65 },
      winRate: { wins: 2, breakEven: 1, losses: 1, winRatePct: 66.67 },
    },
  ],
};

const MOCK_DETAIL = {
  stockCode: 'COMI',
  signal: 'Bullish Trend / Hold',
  barsCount: 2,
  avgCost: 72.0,
  bars: [
    { date: '2026-12-01', close: 84, adjclose: 84 },
    { date: '2026-12-18', close: 85.5, adjclose: 85.5 },
  ],
  smaSeries: { sma20: [null, 84.75], sma50: [null, null], sma200: [null, null] },
  indicators: { sma20: 84.75, sma50: 80, sma200: 75, rsi14: 58.2, high52w: 90, low52w: 65 },
  markers: [{ date: '2026-12-01', type: 'Buy', shares: 100, rawPrice: 84, adjustedPrice: 84 }],
  winRate: { wins: 2, breakEven: 1, losses: 1, winRatePct: 66.67 },
};

describe('StockTrendsPage (Phase 5b W5b U5 — T10-UI Real-apiClient RTL + Privacy + jest-axe)', () => {
  let apiServer;

  beforeEach(() => {
    clearApiCache();
    capturedChartOptions.length = 0;
    document.documentElement.removeAttribute('data-fs-privacy');

    apiServer = createMockApiServer();
    apiServer.get('/api/stocks/trends', () => ({ status: 200, body: MOCK_OVERVIEW }));
    apiServer.get('/api/stocks/COMI/history', () => ({ status: 200, body: MOCK_DETAIL }));
    apiServer.post('/api/stocks/watchlist', ({ body }) => ({
      status: 201,
      body: { data: { stockCode: body.ticker.toUpperCase() } },
    }));
  });

  afterEach(() => {
    apiServer.restore();
    document.documentElement.removeAttribute('data-fs-privacy');
  });

  test('renders signals & FRA disclaimer, adds watchlist ticker, inspects chart with Privacy Mode masking, and passes jest-axe', async () => {
    const { container } = renderWithProviders(<StockTrendsPage />, {
      route: '/trades/trends',
      user: { id: 'u1', username: 'owner', role: 'manager', canModify: true },
    });

    await waitFor(() => {
      expect(screen.getByTestId('stock-trends-page')).toBeInTheDocument();
    });

    expect(screen.getByTestId('stock-trends-disclaimer')).toHaveTextContent(/not regulated investment advice/i);

    // Inspect COMI detail panel
    const inspectButtons = screen.getAllByRole('button', { name: 'Inspect' });
    await userEvent.click(inspectButtons[0]);

    expect(await screen.findByText('66.67%')).toBeInTheDocument();
    expect(screen.getByTestId('ticker-detail-panel')).toBeInTheDocument();

    // Activate Privacy Mode and assert chart aria-label & tooltip mask
    document.documentElement.setAttribute('data-fs-privacy', 'true');
    await waitFor(() => {
      const chartImg = screen.getByRole('img');
      expect(chartImg.getAttribute('aria-label')).toMatch(/Privacy Mode/i);
    });

    const labelFn = capturedChartOptions[capturedChartOptions.length - 1]?.plugins?.tooltip?.callbacks?.label;
    expect(labelFn({ dataset: { label: 'Adjusted Close (EGP)' }, parsed: { y: 85.5 } })).toBe(
      'Adjusted Close (EGP): ••••••'
    );

    // Add watchlist ticker
    await userEvent.type(screen.getByRole('textbox', { name: /EGX Ticker/i }), 'TMGH');
    await userEvent.click(screen.getByRole('button', { name: /Add to Watchlist/i }));

    // Accessibility gate (0 violations)
    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });

  test('hides watchlist add/remove controls for Viewer users', async () => {
    renderWithProviders(<StockTrendsPage />, {
      route: '/trades/trends',
      user: { id: 'v1', username: 'viewer', role: 'viewer', canModify: false },
    });

    await waitFor(() => {
      expect(screen.getByTestId('stock-trends-page')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Add to Watchlist/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });
});
