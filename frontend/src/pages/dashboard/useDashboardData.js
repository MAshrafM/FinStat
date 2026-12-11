// frontend/src/pages/dashboard/useDashboardData.js
import { useEffect, useMemo, useState } from 'react';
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
import { useData } from '../../context/DataContext';
import { useGoldData } from '../../context/GoldContext';
import { useMFData } from '../../context/MFContext';
import { useCertData } from '../../context/CertContext';
import { useCurrData } from '../../context/CurrContext';
import { useBankData } from '../../context/BankContext';
import { useCreditData } from '../../context/CreditContext';
import { getRealEstates } from '../../services/realEstateService';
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
  activeCertCount: 0,
  totalForexValue: 0,
  totalForexGainLoss: 0,
  forexHoldingCount: 0,
};

export const useDashboardData = () => {
  const { user = null, canModify = false } = useAuth() || {};
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState(null);
  const [budgetProgressList, setBudgetProgressList] = useState([]);
  const [savingsForexSummary, setSavingsForexSummary] = useState(DEFAULT_SAVINGS_FOREX);

  const dataContext = useData() || {};
  const goldContext = useGoldData() || {};
  const mfContext = useMFData() || {};
  const certContext = useCertData() || {};
  const currContext = useCurrData() || {};
  const bankContext = useBankData() || {};
  const creditContext = useCreditData() || {};

  const { summaryMetrics = {} } = dataContext;
  const { overallTotalPaid = 0, goldtotalNow = 0 } = goldContext;
  const { overallTotals = {} } = mfContext;
  const { certificateSummary = {} } = certContext;
  const { currencySummary = [] } = currContext;
  const { bankAccountData = {} } = bankContext;
  const { creditCardsSummary = {} } = creditContext;
  const [realEstates, setRealEstates] = useState([]);
  const [lendingSummary, setLendingSummary] = useState(null);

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

    Promise.allSettled([
      getDashboardSummary(reqOptions),
      getRealEstates({ status: 'Owned' }),
    ]).then(([summaryResult, reResult]) => {
      if (!isMounted) return;

      if (reResult.status === 'fulfilled') {
        setRealEstates(safeArray(reResult.value));
      } else if (!isAbortedError(reResult.reason)) {
        console.error('Failed to load real estate for summary:', reResult.reason);
      }

      if (summaryResult.status === 'fulfilled') {
        const payload = summaryResult.value?.data || summaryResult.value || {};
        setBudgetProgressList(safeArray(payload.budgets));
        setLendingSummary(
          payload.lending && typeof payload.lending === 'object' ? payload.lending : null
        );

        const sf = safeObject(payload.savingsForex);
        setSavingsForexSummary({
          totalCertValue: safeNumber(sf.totalCertValue),
          activeCertCount: safeNumber(sf.activeCertCount),
          totalForexValue: safeNumber(sf.totalForexValue),
          totalForexGainLoss: safeNumber(sf.totalForexGainLoss),
          forexHoldingCount: safeNumber(sf.forexHoldingCount),
        });
      } else if (!isAbortedError(summaryResult.reason)) {
        console.error('Failed to load dashboard summary:', summaryResult.reason);
        setSummaryError(summaryResult.reason);
        setBudgetProgressList([]);
        setLendingSummary(null);
        setSavingsForexSummary(DEFAULT_SAVINGS_FOREX);
      }

      setSummaryLoading(false);
    });

    return () => {
      isMounted = false;
      if (controller) controller.abort();
    };
  }, []);

  const safeCurrencySummary = useMemo(() => safeArray(currencySummary), [currencySummary]);

  const calculations = useMemo(() => {
    const currencyTotalPrice = safeCurrencySummary.reduce(
      (sum, item) => sum + safeNumber(item.totalPrice),
      0
    );
    const currencyCurrentValue = safeCurrencySummary.reduce(
      (sum, item) => sum + safeNumber(item.currentPrice) * safeNumber(item.totalAmount),
      0
    );

    const goldPaid = safeNumber(overallTotalPaid);
    const goldCurrent = safeNumber(goldtotalNow);

    const certAmount = safeNumber(safeObject(certificateSummary).totalActiveAmount);
    const certReturns = safeNumber(safeObject(certificateSummary).totalExpectedReturns);

    const mfAmount = safeNumber(safeObject(overallTotals).totalOfAllMF);
    const mfValue = safeNumber(safeObject(overallTotals).totalSellingValue);
    const mfProfit = safeObject(overallTotals).totalProfit;

    const stockAmount = safeNumber(safeObject(summaryMetrics).netDeposits);
    const stockProfit = safeNumber(safeObject(summaryMetrics).totalProfitNow);
    const stockCurrent = stockAmount + stockProfit;

    const bankBalance = safeNumber(safeObject(bankAccountData).bank);
    const cashBalance = safeNumber(safeObject(bankAccountData).cash);
    const prepaidBalance = safeNumber(safeObject(bankAccountData).prepaid);
    const totalLiquidCash = bankBalance + cashBalance + prepaidBalance;
    const creditAvailable = safeNumber(safeObject(creditCardsSummary).totalAvailable);
    const creditOutstanding = safeNumber(safeObject(creditCardsSummary).totalOutstanding);

    const realEstateTotalPaid = realEstates.reduce(
      (sum, item) => sum + safeNumber(item.purchasePrice),
      0
    );
    const realEstateTotalCurrent = realEstates.reduce(
      (sum, item) => sum + safeNumber(item.currentValuation),
      0
    );

    const lendingReceivables = safeNumber(lendingSummary?.totalOutstanding) / 100;

    const totalPaid =
      goldPaid +
      certAmount +
      mfAmount +
      stockAmount +
      totalLiquidCash +
      currencyTotalPrice +
      realEstateTotalPaid +
      lendingReceivables;
    const totalCurrent =
      goldCurrent +
      certAmount +
      mfValue +
      stockCurrent +
      totalLiquidCash +
      currencyCurrentValue +
      realEstateTotalCurrent +
      lendingReceivables;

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
      netWorth: totalCurrent - creditOutstanding,
    };
  }, [
    overallTotalPaid,
    goldtotalNow,
    certificateSummary,
    overallTotals,
    summaryMetrics,
    bankAccountData,
    creditCardsSummary,
    safeCurrencySummary,
    realEstates,
    lendingSummary,
    INVESTMENT_PERIOD,
  ]);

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

  const anyContextLoading = Boolean(
    dataContext.isLoading ||
      goldContext.isLoading ||
      mfContext.isLoading ||
      certContext.isLoading ||
      currContext.isLoading ||
      bankContext.isLoading ||
      creditContext.isLoading
  );

  const hasMinimumData = Boolean(
    summaryMetrics &&
      overallTotalPaid !== undefined &&
      overallTotals &&
      certificateSummary &&
      safeCurrencySummary &&
      bankAccountData &&
      creditCardsSummary
  );

  const isLoading = summaryLoading || anyContextLoading || !hasMinimumData;
  const error =
    summaryError ||
    dataContext.error ||
    goldContext.error ||
    mfContext.error ||
    certContext.error ||
    currContext.error ||
    bankContext.error ||
    creditContext.error ||
    null;

  const now = new Date();
  const dateLabel = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const monthLabel = now.toLocaleString('default', { month: 'long', year: 'numeric' });

  return {
    isLoading,
    error,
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
    activeAssetCount,
    monthLabel,
    dateLabel,
  };
};

export default useDashboardData;

