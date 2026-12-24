// frontend/src/pages/dashboard/useDashboardData.js
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FaChartLine,
  FaChartPie,
  FaExchangeAlt,
  FaGem,
  FaHandshake,
  FaHome,
  FaLandmark,
  FaUniversity,
} from 'react-icons/fa';

import { useAuth } from '../../context/AuthContext';
import { getDashboardSummary } from '../../services/dashboardService';
import { formatCurrency } from '../../utils/formatters';
import { isAbortedError } from '../../utils/errorHelpers';
import { normDiv as helperNormDiv } from '../../utils/helper';

export const normDiv = (val, base) => {
  if (typeof helperNormDiv === 'function') {
    return helperNormDiv(val, base);
  }
  if (!base || Number.isNaN(base) || base <= 0) return 0;
  return (val || 0) / base;
};

export const changeBetween = (current, base) => {
  if (!base || base <= 0) return null;
  return ((current - base) / base) * 100;
};

export const safeArray = (data) => (Array.isArray(data) ? data : []);
export const safeNumber = (value) => (typeof value === 'number' && !Number.isNaN(value) ? value : 0);
export const safeObject = (obj) => (obj && typeof obj === 'object' ? obj : {});

const DEFAULT_INIT_YEAR = 2022;
const CURRENT_YEAR = new Date().getFullYear();

const DEFAULT_SAVINGS_FOREX = {
  totalCertValue: 0,
  totalCertExpectedReturns: 0,
  activeCertCount: 0,
  totalForexValue: 0,
  totalForexGainLoss: 0,
  forexHoldingCount: 0,
};

export const useDashboardData = () => {
  const { user = null, canModify = false } = useAuth() || {};
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState(null);
  const [summaryPayload, setSummaryPayload] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const refetch = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const startYear = user?.createdAt ? new Date(user.createdAt).getUTCFullYear() : DEFAULT_INIT_YEAR;
  const INVESTMENT_PERIOD = Math.max(
    CURRENT_YEAR - (Number.isFinite(startYear) ? startYear : DEFAULT_INIT_YEAR),
    1
  );

  useEffect(() => {
    let isMounted = true;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const reqOptions = controller ? { signal: controller.signal } : {};

    setSummaryLoading(true);
    setSummaryError(null);

    getDashboardSummary(reqOptions)
      .then((res) => {
        if (!isMounted) return;
        const payload = res?.data || res || {};
        setSummaryPayload(payload);
        setSummaryLoading(false);
      })
      .catch((err) => {
        if (!isMounted || isAbortedError(err)) return;
        console.error('Failed to load dashboard summary:', err);
        setSummaryError(err?.message || 'Unable to load dashboard summary');
        setSummaryPayload(null);
        setSummaryLoading(false);
      });

    return () => {
      isMounted = false;
      if (controller) controller.abort();
    };
  }, [refreshTick]);

  const budgetProgressList = useMemo(
    () => safeArray(summaryPayload?.budgets),
    [summaryPayload]
  );

  const lendingSummary = useMemo(
    () => (summaryPayload?.lending && typeof summaryPayload.lending === 'object' ? summaryPayload.lending : null),
    [summaryPayload]
  );

  const realEstates = useMemo(
    () => safeArray(summaryPayload?.realEstates),
    [summaryPayload]
  );

  const savingsForexSummary = useMemo(() => {
    const sf = safeObject(summaryPayload?.savingsForex);
    return {
      ...DEFAULT_SAVINGS_FOREX,
      totalCertValue: safeNumber(sf.totalCertValue),
      totalCertExpectedReturns: safeNumber(sf.totalCertExpectedReturns),
      activeCertCount: safeNumber(sf.activeCertCount),
      totalForexValue: safeNumber(sf.totalForexValue),
      totalForexGainLoss: safeNumber(sf.totalForexGainLoss),
      forexHoldingCount: safeNumber(sf.forexHoldingCount),
    };
  }, [summaryPayload]);

  const calculations = useMemo(() => {
    const nw = safeObject(summaryPayload?.netWorth);
    const cc = safeObject(summaryPayload?.creditCards);
    const ab = safeObject(summaryPayload?.assetBreakdown);

    // Fallback to portfolio.allocations if assetBreakdown is absent in older fixtures
    const allocList = safeArray(summaryPayload?.portfolio?.allocations);
    const findAlloc = (assetType) => allocList.find((a) => a.assetType === assetType) || {};

    const stockObj = ab.stocks || findAlloc('Stock');
    const mfObj = ab.mutualFunds || findAlloc('Mutual Fund');
    // eslint-disable-next-line no-restricted-syntax -- 'gold' is an asset class key
    const goldObj = ab.gold || findAlloc('Gold');
    const certObj = ab.certificates || findAlloc('Certificate');
    const currObj = ab.currency || findAlloc('Currency');
    const reObj = ab.realEstate || findAlloc('Real Estate');

    const pickInvested = (obj) =>
      safeNumber(obj?.invested !== undefined ? obj.invested : obj?.investedAmount);
    const pickCurrent = (obj) =>
      safeNumber(obj?.current !== undefined ? obj.current : obj?.currentValue);

    const goldPaid = pickInvested(goldObj);
    const goldCurrent = pickCurrent(goldObj);

    const certAmount = safeNumber(pickCurrent(certObj) || savingsForexSummary.totalCertValue);
    const certReturns = safeNumber(
      certObj.expectedReturns || savingsForexSummary.totalCertExpectedReturns || certAmount
    );

    const mfAmount = pickInvested(mfObj);
    const mfValue = pickCurrent(mfObj);
    const mfProfit = mfValue - mfAmount;

    const stockAmount = pickInvested(stockObj);
    const stockCurrent = pickCurrent(stockObj);

    const bankBalance = safeNumber(nw.liquidBank);
    const cashBalance = safeNumber(nw.liquidCash);
    const prepaidBalance = safeNumber(nw.liquidPrepaid);
    const brokerCash = safeNumber(nw.brokerCash);
    const totalLiquidCash = bankBalance + cashBalance + prepaidBalance;

    const creditAvailable = safeNumber(cc.totalAvailable);
    const creditOutstanding =
      cc.totalOutstanding !== undefined
        ? safeNumber(cc.totalOutstanding)
        : safeNumber(nw.creditCardLiabilities);

    const currencyTotalPrice = pickInvested(currObj);
    const currencyCurrentValue = safeNumber(
      pickCurrent(currObj) || savingsForexSummary.totalForexValue
    );

    const realEstateTotalPaid =
      reObj.invested !== undefined || reObj.investedAmount !== undefined
        ? pickInvested(reObj)
        : realEstates.reduce((sum, item) => sum + safeNumber(item.purchasePrice), 0);
    const realEstateTotalCurrent =
      reObj.current !== undefined || reObj.currentValue !== undefined
        ? pickCurrent(reObj)
        : realEstates.reduce((sum, item) => sum + safeNumber(item.currentValuation), 0);

    const lendingReceivables =
      nw.lendingReceivables !== undefined
        ? safeNumber(nw.lendingReceivables)
        : safeNumber(lendingSummary?.totalOutstanding) / 100;

    const totalPaid =
      goldPaid +
      certAmount +
      mfAmount +
      stockAmount +
      totalLiquidCash +
      currencyTotalPrice +
      realEstateTotalPaid +
      lendingReceivables;

    const computedCurrent =
      goldCurrent +
      certAmount +
      mfValue +
      stockCurrent +
      totalLiquidCash +
      currencyCurrentValue +
      realEstateTotalCurrent +
      lendingReceivables;

    const totalCurrent =
      nw.totalAssets !== undefined ? safeNumber(nw.totalAssets) : computedCurrent;

    const netWorth =
      nw.netWorth !== undefined ? safeNumber(nw.netWorth) : totalCurrent - creditOutstanding;

    const goldCAGR =
      goldPaid > 0
        ? ((Math.pow(normDiv(goldCurrent, goldPaid), 1 / INVESTMENT_PERIOD) - 1) * 100).toFixed(2)
        : 0;
    const certCAGR =
      certAmount > 0
        ? ((Math.pow(normDiv(certReturns, certAmount), 1 / INVESTMENT_PERIOD) - 1) * 100).toFixed(2)
        : 0;
    const mfCAGR =
      mfAmount > 0
        ? ((Math.pow(normDiv(mfValue, mfAmount), 1 / INVESTMENT_PERIOD) - 1) * 100).toFixed(2)
        : 0;
    const stockCAGR =
      stockAmount > 0
        ? ((Math.pow(normDiv(stockCurrent, stockAmount), 1 / INVESTMENT_PERIOD) - 1) * 100).toFixed(2)
        : 0;

    const totalGain = totalCurrent - totalPaid;
    const totalGainPct = totalPaid > 0 ? (totalGain / totalPaid) * 100 : 0;

    return {
      goldPaid,
      goldCurrent,
      goldCAGR,
      certAmount,
      certReturns,
      certCAGR,
      mfAmount,
      mfValue,
      mfProfit,
      mfCAGR,
      stockAmount,
      stockCurrent,
      stockCAGR,
      bankBalance,
      cashBalance,
      prepaidBalance,
      brokerCash,
      totalLiquidCash,
      creditAvailable,
      creditOutstanding,
      currencyTotalPrice,
      currencyCurrentValue,
      realEstateTotalPaid,
      realEstateTotalCurrent,
      realEstates,
      lendingReceivables,
      totalPaid,
      totalCurrent,
      totalGain,
      totalGainPct,
      netWorth,
    };
  }, [summaryPayload, savingsForexSummary, realEstates, lendingSummary, INVESTMENT_PERIOD]);

  const holdings = useMemo(() => {
    const c = calculations;

    return [
      {
        // eslint-disable-next-line no-restricted-syntax
        key: 'gold',
        // eslint-disable-next-line no-restricted-syntax
        name: 'Gold',
        subtitle: 'Bullion & jewellery',
        icon: FaGem,
        current: c.goldCurrent,
        invested: c.goldPaid,
        metaLabel: 'Invested',
        metaValue: c.goldPaid,
        delta: changeBetween(c.goldCurrent, c.goldPaid),
        viewPath: '/gold-wallet',
        addPath: '/gold-wallet/new',
      },
      {
        key: 'certificates',
        name: 'Certificates',
        subtitle: 'Fixed-income deposits',
        icon: FaUniversity,
        current: c.certAmount,
        invested: c.certAmount,
        metaLabel: 'Expected returns',
        metaValue: c.certReturns,
        delta: changeBetween(c.certReturns, c.certAmount),
        viewPath: '/certificates',
        addPath: '/certificates/new',
      },
      {
        key: 'funds',
        name: 'Mutual Funds',
        subtitle: 'Managed portfolios',
        icon: FaChartPie,
        current: c.mfValue,
        invested: c.mfAmount,
        metaLabel: 'Invested',
        metaValue: c.mfAmount,
        delta: changeBetween(c.mfValue, c.mfAmount),
        viewPath: '/mutual-funds',
        addPath: '/mutual-funds/new',
      },
      {
        key: 'stocks',
        name: 'Stocks',
        subtitle: 'Trading portfolio',
        icon: FaChartLine,
        current: c.stockCurrent,
        invested: c.stockAmount,
        metaLabel: 'Net deposits',
        metaValue: c.stockAmount,
        delta: changeBetween(c.stockCurrent, c.stockAmount),
        viewPath: '/trades',
        addPath: '/trades/add',
      },
      {
        key: 'bank',
        name: 'Bank & Credit',
        subtitle: 'Cash and card accounts',
        icon: FaLandmark,
        current: c.bankBalance,
        invested: c.bankBalance,
        metaLabel: 'Credit available',
        metaValue: c.creditAvailable,
        delta: null,
        note: c.creditOutstanding > 0 ? `${formatCurrency(c.creditOutstanding)} due` : 'No balance due',
        viewPath: '/credit-cards',
        addPath: null,
      },
      {
        key: 'currency',
        name: 'Foreign Currency',
        subtitle: 'Multi-currency wallet',
        icon: FaExchangeAlt,
        current: c.currencyCurrentValue,
        invested: c.currencyTotalPrice,
        metaLabel: 'Cost basis',
        metaValue: c.currencyTotalPrice,
        delta: changeBetween(c.currencyCurrentValue, c.currencyTotalPrice),
        viewPath: '/currency',
        addPath: '/currency/new',
      },
      {
        key: 'real-estate',
        name: 'Real Estate',
        subtitle: 'Property portfolio',
        icon: FaHome,
        current: c.realEstateTotalCurrent,
        invested: c.realEstateTotalPaid,
        metaLabel: 'Purchase price',
        metaValue: c.realEstateTotalPaid,
        delta: changeBetween(c.realEstateTotalCurrent, c.realEstateTotalPaid),
        viewPath: '/real-estate',
        addPath: '/real-estate/new',
      },
      {
        key: 'lending',
        name: 'Receivables',
        subtitle: 'Personal loans & tracking',
        icon: FaHandshake,
        current: c.lendingReceivables,
        invested: c.lendingReceivables,
        metaLabel: 'Total Borrowed',
        metaValue: safeNumber(lendingSummary?.totalBorrowed) / 100,
        delta: null,
        note: (lendingSummary?.activeLoansCount || 0) > 0 ? `${lendingSummary.activeLoansCount} active loans` : 'No active loans',
        viewPath: '/lending',
        addPath: '/lending',
      },
    ];
  }, [calculations, lendingSummary]);

  const activeAssetCount = useMemo(
    () => holdings.filter((asset) => asset.current > 0 || asset.invested > 0).length,
    [holdings]
  );

  const assetMix = useMemo(() => {
    const list = holdings.filter((asset) => asset.current > 0);
    return {
      list,
      total: list.reduce((sum, asset) => sum + asset.current, 0),
    };
  }, [holdings]);

  const budgetTotals = useMemo(() => {
    const budgeted = budgetProgressList.reduce(
      (sum, item) => sum + safeNumber(item.budgetedAmount),
      0
    );
    const spent = budgetProgressList.reduce((sum, item) => sum + safeNumber(item.spentAmount), 0);

    return {
      budgeted,
      spent,
      pct: budgeted > 0 ? (spent / budgeted) * 100 : 0,
    };
  }, [budgetProgressList]);

  const { dateLabel, monthLabel } = useMemo(() => {
    const now = new Date();
    return {
      dateLabel: now.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
      }),
      monthLabel: now.toLocaleString('default', { month: 'long', year: 'numeric' }),
    };
  }, []);

  return {
    isLoading: summaryLoading,
    error: summaryError,
    refetch,
    user,
    canModify,
    calculations,
    assetMix,
    holdings,
    budgetTotals,
    budgetProgressList,
    savingsForexSummary,
    realEstates,
    lendingSummary,
    emergencyLiquidity: summaryPayload?.emergencyLiquidity || null,
    activeAssetCount,
    monthLabel,
    dateLabel,
  };
};

export default useDashboardData;
