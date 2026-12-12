// frontend/src/pages/dashboard/__tests__/DashboardAnalyticsCards.test.js
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { expectNoA11yViolations } from '../../../../tests/a11y/expectNoA11yViolations';
import NetWorthTrendCard from '../NetWorthTrendCard';
import CashFlowRunwayCard from '../CashFlowRunwayCard';
import * as dashboardService from '../../../services/dashboardService';

jest.mock('../../../services/dashboardService', () => ({
  getNetWorthHistory: jest.fn(),
  getCashFlowRunway: jest.fn(),
}));

jest.mock('react-chartjs-2', () => ({
  Line: ({ data }) => (
    <div data-testid="mock-networth-line-chart">{JSON.stringify(data.labels)}</div>
  ),
}));

describe('Phase A2-8b-2 (FEAT2-006): NetWorthTrendCard & CashFlowRunwayCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('NetWorthTrendCard renders snapshots, switches ranges (90D -> 1Y), applies fs-privacy-mask, and passes a11y', async () => {
    dashboardService.getNetWorthHistory
      .mockResolvedValueOnce({
        data: {
          range: '90d',
          snapshots: [
            { snapshotDate: '2026-01-01', netWorth: 100000 },
            { snapshotDate: '2026-02-01', netWorth: 120000 },
          ],
          summary: { startNetWorth: 100000, latestNetWorth: 120000, changeEgp: 20000, changePct: 20 },
        },
      })
      .mockResolvedValueOnce({
        data: {
          range: '1y',
          snapshots: [
            { snapshotDate: '2025-03-01', netWorth: 60000 },
            { snapshotDate: '2026-02-01', netWorth: 120000 },
          ],
          summary: { startNetWorth: 60000, latestNetWorth: 120000, changeEgp: 60000, changePct: 100 },
        },
      });

    const { container } = render(<NetWorthTrendCard />);

    await waitFor(() => {
      expect(screen.getByTestId('mock-networth-line-chart')).toBeInTheDocument();
    });
    expect(screen.getByText('+EGP 20,000.00')).toHaveClass('fs-privacy-mask');

    fireEvent.click(screen.getByRole('button', { name: '1Y' }));

    await waitFor(() => {
      expect(dashboardService.getNetWorthHistory).toHaveBeenLastCalledWith('1y', expect.any(Object));
    });
    expect(screen.getByText('+EGP 60,000.00')).toBeInTheDocument();

    await expectNoA11yViolations(container);
  });

  test('CashFlowRunwayCard renders 30d/90d forecast, status badge, upcoming events, fs-privacy-mask, and passes a11y', async () => {
    dashboardService.getCashFlowRunway
      .mockResolvedValueOnce({
        data: {
          days: 30,
          startingLiquidCash: 20000,
          projectedInflows: 16200,
          projectedOutflows: 5000,
          netCashFlow: 11200,
          projectedEndingCash: 31200,
          status: 'Healthy',
          events: [
            { date: '2026-03-15', label: 'Rent & Internet', type: 'outflow', source: 'Recurring Bill', amount: 3000 },
            { date: '2026-03-28', label: 'Estimated Monthly Salary', type: 'inflow', source: 'Payroll Baseline', amount: 15000 },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          days: 90,
          startingLiquidCash: 20000,
          projectedInflows: 48600,
          projectedOutflows: 15000,
          netCashFlow: 33600,
          projectedEndingCash: 53600,
          status: 'Healthy',
          events: [],
        },
      });

    const { container } = render(<CashFlowRunwayCard />);

    await waitFor(() => {
      expect(screen.getByTestId('runway-status-badge')).toHaveTextContent('Healthy');
    });
    expect(screen.getByText('EGP 31,200.00')).toHaveClass('fs-privacy-mask');
    expect(screen.getByText('Rent & Internet')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '90 Days' }));

    await waitFor(() => {
      expect(dashboardService.getCashFlowRunway).toHaveBeenLastCalledWith(90, expect.any(Object));
    });
    expect(screen.getByText('EGP 53,600.00')).toBeInTheDocument();

    await expectNoA11yViolations(container);
  });
});
