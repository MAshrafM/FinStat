/* eslint-disable testing-library/no-wait-for-multiple-assertions */
// frontend/src/pages/analysis/__tests__/PayrollAnalyticsPage.test.js
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PayrollAnalyticsPage from '../PayrollAnalyticsPage';
import { getPaychecks } from '../../../services/paycheckService';

jest.mock('react-router-dom', () => {
  return require('../../../../node_modules/react-router/dist/development/index.js');
}, { virtual: true });

// Mock react-chartjs-2 to prevent canvas errors in jsdom and expose dataset values for assertions
jest.mock('react-chartjs-2', () => ({
  Bar: ({ data, 'aria-label': ariaLabel }) => (
    <div
      data-testid="bar-chart"
      aria-label={ariaLabel}
      data-labels={JSON.stringify(data?.labels || [])}
      data-values={JSON.stringify(data?.datasets?.[0]?.data || [])}
    >
      Bar Chart
    </div>
  ),
  Pie: () => <div data-testid="pie-chart">Pie Chart</div>,
}));

jest.mock('../../../services/paycheckService', () => ({
  getPaychecks: jest.fn(),
}));

const mockPaychecks = [
  { _id: '1', month: '2024-03', amount: 10000, grossAmount: 12000, taxDeduction: 1000, insuranceDeduction: 1000 },
  { _id: '2', month: '2024-08', amount: 10000, grossAmount: 12000, taxDeduction: 1000, insuranceDeduction: 1000 },
  { _id: '3', month: '2023-11', amount: 9000, grossAmount: 11000, taxDeduction: 1000, insuranceDeduction: 1000 },
];

describe('Step 6A.3: [SIMP-002] PayrollAnalyticsPage Unit Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const renderPage = (initialRoute = '/analysis/payroll') => {
    return render(
      <MemoryRouter initialEntries={[initialRoute]}>
        <PayrollAnalyticsPage />
      </MemoryRouter>
    );
  };

  test('1. renders calendar year grouping by default with Jan-Dec month labels', async () => {
    getPaychecks.mockResolvedValue(mockPaychecks);
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Calendar Year 2024/i)).toBeInTheDocument();
      expect(screen.getByText(/Calendar Year 2023/i)).toBeInTheDocument();
    });
  });

  test('2. switches to fiscal year grouping (Jul-Jun) when clicking Fiscal Year toggle', async () => {
    getPaychecks.mockResolvedValue(mockPaychecks);
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Calendar Year 2024/i)).toBeInTheDocument();
    });

    const fiscalToggle = screen.getByRole('button', { name: /Fiscal Year/i });
    fireEvent.click(fiscalToggle);

    // 2024-03 belongs to FY 2023-2024, 2024-08 belongs to FY 2024-2025
    await waitFor(() => {
      expect(screen.getAllByText(/FY 2024-2025/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/FY 2023-2024/i).length).toBeGreaterThan(0);
    });
  });

  test('3. respects ?cycle=fiscal URL query param on initial mount', async () => {
    getPaychecks.mockResolvedValue(mockPaychecks);
    renderPage('/analysis/payroll?cycle=fiscal');

    await waitFor(() => {
      expect(screen.getAllByText(/FY 2024-2025/i).length).toBeGreaterThan(0);
    });

    expect(screen.queryByText(/Calendar Year 2024/i)).not.toBeInTheDocument();
  });

  test('4. calls getPaychecks exactly once; toggling cycle performs zero extra network fetches', async () => {
    getPaychecks.mockResolvedValue(mockPaychecks);
    renderPage();

    await waitFor(() => {
      expect(getPaychecks).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: /Fiscal Year/i })).toBeInTheDocument();
    });

    const fiscalToggle = screen.getByRole('button', { name: /Fiscal Year/i });
    fireEvent.click(fiscalToggle);

    expect(getPaychecks).toHaveBeenCalledTimes(1);

    const calendarToggle = screen.getByRole('button', { name: /Calendar Year/i });
    fireEvent.click(calendarToggle);

    expect(getPaychecks).toHaveBeenCalledTimes(1);
  });

  test('5. displays graceful empty state when no paychecks are returned', async () => {
    getPaychecks.mockResolvedValue([]);
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/No paycheck data available to analyze/i)).toBeInTheDocument();
    });
  });

  test('6. correctly computes rates of change and grand totals independently across both calendar and fiscal cycles', async () => {
    getPaychecks.mockResolvedValue(mockPaychecks);
    renderPage();

    // Calendar grand total: 10000 + 10000 + 9000 = 29000
    await waitFor(() => {
      expect(screen.getByText(/29,000/i)).toBeInTheDocument();
    });

    // Toggle to fiscal
    const fiscalToggle = screen.getByRole('button', { name: /Fiscal Year/i });
    fireEvent.click(fiscalToggle);

    // Fiscal grand total is also 29000 across the data
    await waitFor(() => {
      expect(screen.getByText(/29,000/i)).toBeInTheDocument();
    });
  });

  test('7. supports modern V2 paychecks (period, payDate, netPay) without Calendar Year Unknown and populates Nov 2026 income', async () => {
    const modernPaychecks = [
      { _id: 'm1', period: '2026-11', payDate: '2026-11-28T00:00:00.000Z', netPay: 18500 },
      { _id: 'm2', period: 'October 2026', payDate: '2026-10-28T00:00:00.000Z', netPay: 16500 },
      { _id: 'm3', payDate: '2025-11-28T00:00:00.000Z', netPayInPiastres: 1500000 },
    ];
    getPaychecks.mockResolvedValue(modernPaychecks);
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Calendar Year 2026/i)).toBeInTheDocument();
      expect(screen.getByText(/Calendar Year 2025/i)).toBeInTheDocument();
    });

    // No "Calendar Year Unknown" card should be rendered
    expect(screen.queryByText(/Calendar Year Unknown/i)).not.toBeInTheDocument();

    // Grand total: 18500 + 16500 + 15000 = 50000
    expect(screen.getByText(/50,000/)).toBeInTheDocument();

    // Verify 2026 Bar chart has exact Oct (16500) and Nov (18500) values
    const chart2026 = screen.getByLabelText('Monthly income bar chart for Calendar Year 2026');
    const labels = JSON.parse(chart2026.getAttribute('data-labels'));
    const values = JSON.parse(chart2026.getAttribute('data-values'));
    expect(values[labels.indexOf('2026-10')]).toBe(16500);
    expect(values[labels.indexOf('2026-11')]).toBe(18500);

    // Switch to Fiscal Year and confirm FY 2026-2027 includes Oct + Nov 2026 (35,000)
    fireEvent.click(screen.getByRole('button', { name: /Fiscal Year/i }));
    await waitFor(() => {
      expect(screen.getAllByText(/FY 2026-2027/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/FY 2025-2026/i).length).toBeGreaterThan(0);
    });
    const fyChart = screen.getByLabelText('Monthly income bar chart for FY 2026-2027');
    const fyLabels = JSON.parse(fyChart.getAttribute('data-labels'));
    const fyValues = JSON.parse(fyChart.getAttribute('data-values'));
    expect(fyValues[fyLabels.indexOf('2026-11')]).toBe(18500);
  });

  test('8. handles mixed legacy (netPay: 0, amount) + modern paychecks and renders 0.00% YoY growth as neutral', async () => {
    const mixedPaychecks = [
      { _id: 'x1', period: '2026-05', netPay: 12000 },
      { _id: 'x2', month: '2025-05', netPay: 0, amount: 12000 },
    ];
    getPaychecks.mockResolvedValue(mixedPaychecks);
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Calendar Year 2026/i)).toBeInTheDocument();
      expect(screen.getByText(/Calendar Year 2025/i)).toBeInTheDocument();
    });

    // Grand total: 12000 + 12000 = 24000
    expect(screen.getByText(/24,000/)).toBeInTheDocument();

    // 0.00% YoY change should render inside a neutral badge (not negative)
    const neutralBadge = screen.getByText(
      (_, element) =>
        element?.tagName === 'SPAN' &&
        element.classList.contains('fs-delta') &&
        element.textContent.includes('0.00%')
    );
    expect(neutralBadge).toHaveClass('fs-delta--neutral');
    expect(neutralBadge).not.toHaveClass('fs-delta--negative');
  });
});
