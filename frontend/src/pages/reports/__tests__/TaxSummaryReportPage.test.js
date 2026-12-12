// frontend/src/pages/reports/__tests__/TaxSummaryReportPage.test.js
jest.mock('react-router-dom', () => {
  return require('../../../../node_modules/react-router/dist/development/index.js');
}, { virtual: true });

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expectNoA11yViolations } from '../../../../tests/a11y/expectNoA11yViolations';
import TaxSummaryReportPage from '../TaxSummaryReportPage';
import { getTaxSummaryReport } from '../../../services/reportService';

jest.mock('../../../services/reportService', () => ({
  getTaxSummaryReport: jest.fn(),
}));

const MOCK_REPORT = {
  meta: {
    userId: 'u1',
    year: 2026,
    generatedAt: '2026-12-12T10:00:00.000Z',
    statutoryLaw: 'Egyptian Tax Law 175/2023 & Law 200/2020',
  },
  payrollSummary: {
    paycheckCount: 12,
    totalGrossSalary: 300000,
    totalSocialInsurance: 18000,
    personalExemption: 20000,
    netTaxableIncome: 262000,
  },
  statutoryTax: {
    calculatedAnnualTax: 39250,
    actualTaxPaid: 41000,
    reconciliationDelta: 1750,
    status: 'Overpaid',
    effectiveRate: 0.1498,
  },
  martyrsFund: {
    calculatedAnnualMartyrsFund: 150,
    actualMartyrsFundPaid: 150,
    reconciliationDelta: 0,
  },
  bracketsBreakdown: [
    {
      level: 1,
      bracket: '0 to 40,000 EGP/yr',
      rate: 0,
      taxableAmount: 40000,
      tax: 0,
    },
    {
      level: 2,
      bracket: '40,000 to 55,000 EGP/yr',
      rate: 10,
      taxableAmount: 15000,
      tax: 1500,
    },
  ],
};

describe('FEAT2-001: TaxSummaryReportPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders statutory tax KPIs, bracket breakdown, Overpaid badge, print trigger, and passes a11y', async () => {
    getTaxSummaryReport.mockResolvedValueOnce(MOCK_REPORT);
    const printSpy = jest.spyOn(window, 'print').mockImplementation(() => {});

    const { container } = render(
      <MemoryRouter>
        <TaxSummaryReportPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('tax-reconciliation-status')).toHaveTextContent('Overpaid');
    });

    expect(getTaxSummaryReport).toHaveBeenCalledWith(new Date().getFullYear(), expect.any(Object));
    expect(screen.getByText('EGP 300,000.00')).toBeInTheDocument();
    expect(screen.getByText('EGP 39,250.00')).toBeInTheDocument();
    expect(screen.getAllByText('0 to 40,000 EGP/yr').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /print \/ pdf/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();

    await expectNoA11yViolations(container);
  });

  test('refetches when selecting a different year and renders clean empty state on 404', async () => {
    getTaxSummaryReport
      .mockResolvedValueOnce(MOCK_REPORT)
      .mockRejectedValueOnce({ status: 404, message: 'No tax bracket configuration found for year 2021' });

    render(
      <MemoryRouter>
        <TaxSummaryReportPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('tax-reconciliation-status')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/select tax year/i), { target: { value: '2021' } });

    await waitFor(() => {
      expect(screen.getByText(/no tax configuration for 2021/i)).toBeInTheDocument();
    });
    expect(getTaxSummaryReport).toHaveBeenLastCalledWith(2021, expect.any(Object));
  });
});
