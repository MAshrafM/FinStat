/* eslint-disable testing-library/no-container, testing-library/no-node-access, no-restricted-syntax */
// frontend/src/pages/dashboard/__tests__/useDashboardData.test.js
import { renderHook, waitFor } from '@testing-library/react';
import useDashboardData, { normDiv, changeBetween } from '../useDashboardData';
import * as authCtx from '../../../context/AuthContext';
import * as dashboardSvc from '../../../services/dashboardService';

jest.mock('../../../context/AuthContext');
jest.mock('../../../services/dashboardService');

describe('Phase A3-1a (U2): useDashboardData Consolidated Summary Hook Tests', () => {
  const buildSummaryResponse = (overrides = {}) => ({
    success: true,
    data: {
      netWorth: {
        liquidBank: 25000,
        liquidCash: 0,
        liquidPrepaid: 0,
        brokerCash: 0,
        totalLiquidAssets: 25000,
        investedMarketValue: 723000,
        lendingReceivables: 1000,
        creditCardLiabilities: 5000,
        totalAssets: 749000,
        totalLiabilities: 5000,
        netWorth: 744000,
      },
      creditCards: {
        totalLimit: 35000,
        totalOutstanding: 5000,
        totalAvailable: 30000,
      },
      budgets: [
        {
          budgetId: 'b1',
          category: 'Groceries',
          budgetedAmount: 5000,
          spentAmount: 4000,
          percentageUsed: 80,
          alertStatus: 'green',
        },
      ],
      lending: {
        totalOutstanding: 100000,
        totalBorrowed: 150000,
        activeLoansCount: 2,
      },
      savingsForex: {
        totalCertValue: 40000,
        totalCertExpectedReturns: 48000,
        activeCertCount: 1,
        totalForexValue: 11000,
        totalForexGainLoss: 1000,
        forexHoldingCount: 1,
      },
      realEstates: [
        { purchasePrice: 500000, currentValuation: 600000, status: 'Owned' },
      ],
      assetBreakdown: {
        stocks: { invested: 50000, current: 65000 },
        mutualFunds: { invested: 10000, current: 12000 },
        gold: { invested: 20000, current: 30000 },
        certificates: { invested: 40000, current: 40000, expectedReturns: 48000 },
        currency: { invested: 10000, current: 11000 },
        realEstate: { invested: 500000, current: 600000 },
      },
      ...overrides,
    },
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authCtx.useAuth.mockReturnValue({
      user: { fullName: 'Mohamed Ashraf', role: 'admin' },
      canModify: true,
    });
    dashboardSvc.getDashboardSummary.mockResolvedValue(buildSummaryResponse());
  });

  test('1. returns initial loading state while consolidated summary request is pending', () => {
    dashboardSvc.getDashboardSummary.mockReturnValueOnce(new Promise(() => {}));
    const { result } = renderHook(() => useDashboardData());
    expect(result.current.isLoading).toBe(true);
    expect(dashboardSvc.getDashboardSummary).toHaveBeenCalledTimes(1);
  });

  test('2. safely guards against empty payload without throwing', async () => {
    authCtx.useAuth.mockReturnValueOnce({});
    dashboardSvc.getDashboardSummary.mockResolvedValueOnce({ success: true, data: {} });

    const { result } = renderHook(() => useDashboardData());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.calculations.netWorth).toBe(0);
    expect(result.current.calculations.totalPaid).toBe(0);
  });

  test('3. normDiv and changeBetween handle zero denominator safely without NaN', () => {
    expect(normDiv(100, 0)).toBe(0);
    expect(normDiv(0, 0)).toBe(0);
    expect(normDiv(100, 50)).toBe(2);
    expect(changeBetween(150, 0)).toBeNull();
    expect(changeBetween(150, 100)).toBe(50);
  });

  test('4. calculates annualized CAGR accurately from consolidated assetBreakdown', async () => {
    const { result } = renderHook(() => useDashboardData());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(Number(result.current.calculations.goldCAGR)).toBeGreaterThan(0);

    dashboardSvc.getDashboardSummary.mockResolvedValueOnce(
      buildSummaryResponse({
        assetBreakdown: {
          stocks: { invested: 0, current: 0 },
          mutualFunds: { invested: 0, current: 0 },
          gold: { invested: 0, current: 0 },
          certificates: { invested: 0, current: 0, expectedReturns: 0 },
          currency: { invested: 0, current: 0 },
          realEstate: { invested: 0, current: 0 },
        },
      })
    );
    const { result: zeroResult } = renderHook(() => useDashboardData());
    await waitFor(() => expect(zeroResult.current.isLoading).toBe(false));
    expect(Number(zeroResult.current.calculations.goldCAGR)).toBe(0);
  });

  test('5. reconciles canonical netWorth, creditOutstanding, realEstates & single API call', async () => {
    const { result } = renderHook(() => useDashboardData());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(dashboardSvc.getDashboardSummary).toHaveBeenCalledTimes(1);
    expect(result.current.calculations.netWorth).toBe(744000);
    expect(result.current.calculations.creditOutstanding).toBe(5000);
    expect(result.current.calculations.realEstateTotalCurrent).toBe(600000);
    expect(result.current.holdings).toHaveLength(8);
  });

  test('6. surfaces error state cleanly when summary fetch rejects', async () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    dashboardSvc.getDashboardSummary.mockRejectedValueOnce(new Error('Network down'));

    const { result } = renderHook(() => useDashboardData());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.error).toBe('Network down');
    consoleSpy.mockRestore();
  });

  test('7. maps portfolio.allocations (investedAmount/currentValue) and keeps Bank & Credit isolated from negative brokerCash', async () => {
    dashboardSvc.getDashboardSummary.mockResolvedValueOnce(
      buildSummaryResponse({
        assetBreakdown: undefined,
        netWorth: {
          liquidBank: 25000,
          liquidCash: 5000,
          liquidPrepaid: 1000,
          brokerCash: -80000,
          totalLiquidAssets: -49000,
          lendingReceivables: 0,
          creditCardLiabilities: 2000,
          totalAssets: 500000,
          netWorth: 498000,
        },
        portfolio: {
          allocations: [
            { assetType: 'Stock', investedAmount: 40000, currentValue: 55000 },
            { assetType: 'Mutual Fund', investedAmount: 20000, currentValue: 24000 },
            { assetType: 'Gold', investedAmount: 30000, currentValue: 42000 },
            { assetType: 'Real Estate', investedAmount: 300000, currentValue: 350000 },
          ],
        },
      })
    );

    const { result } = renderHook(() => useDashboardData());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.calculations.stockCurrent).toBe(55000);
    expect(result.current.calculations.mfValue).toBe(24000);
    expect(result.current.calculations.goldCurrent).toBe(42000);
    expect(result.current.calculations.realEstateTotalCurrent).toBe(350000);

    const bankHolding = result.current.holdings.find((h) => h.key === 'bank');
    expect(bankHolding.current).toBe(25000);
    expect(result.current.calculations.totalLiquidCash).toBe(31000);
  });
});
