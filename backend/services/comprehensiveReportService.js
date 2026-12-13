// backend/services/comprehensiveReportService.js
const mongoose = require('mongoose');
const Paycheck = require('../models/Paycheck');
const Expenditure = require('../models/Expenditure');
const CreditCard = require('../models/CreditCard');
const CardTransaction = require('../models/CardTransaction');
const Trade = require('../models/Trade');
const MutualFundTrade = require('../models/MutualFundTrade');
const Gold = require('../models/Gold');
const Certificate = require('../models/Certificate');
const Currency = require('../models/Currency');
const RealEstate = require('../models/RealEstate');
const FractionalProperty = require('../models/FractionalProperty');
const { computeFractionalMetrics } = require('./fractionalRealEstateService');
const Budget = require('../models/Budget');
const DebtPayoffPlan = require('../models/DebtPayoffPlan');
const CategorizationRule = require('../models/CategorizationRule');
const { calculateBudgetsProgressBatch } = require('../utils/budgetCalculator');
const { calculateAccruedInterest } = require('../utils/interestAccrual');
const { fromPiastres } = require('../utils/currencyUtils');
const lendingService = require('./lendingService');
const netWorthService = require('./netWorthService');

/**
 * Validates and parses startYear / endYear query options.
 * Defaults to last 3 calendar years (currentYear - 2 to currentYear).
 */
function parseYearRange({ startYear, endYear }) {
  const currentYear = new Date().getFullYear();
  const parsedEnd = endYear !== undefined && endYear !== null && endYear !== '' ? Number(endYear) : currentYear;
  const parsedStart = startYear !== undefined && startYear !== null && startYear !== '' ? Number(startYear) : currentYear - 2;

  if (Number.isNaN(parsedStart) || Number.isNaN(parsedEnd)) {
    const err = new Error('Invalid year format. Years must be numeric integers.');
    err.statusCode = 400;
    throw err;
  }

  if (parsedStart > parsedEnd) {
    const err = new Error('startYear cannot be greater than endYear.');
    err.statusCode = 400;
    throw err;
  }

  if (parsedEnd - parsedStart > 5) {
    const err = new Error('Year range cannot exceed 5 years to protect execution limits.');
    err.statusCode = 400;
    throw err;
  }

  const periodStart = new Date(Date.UTC(parsedStart, 0, 1, 0, 0, 0, 0));
  const periodEnd = new Date(Date.UTC(parsedEnd, 11, 31, 23, 59, 59, 999));

  return {
    startYear: parsedStart,
    endYear: parsedEnd,
    periodStart,
    periodEnd,
  };
}

/**
 * Aggregates financial data across all 12 modules sequentially to respect
 * Vercel single-connection limits (maxPoolSize: 1).
 */
async function generateComprehensiveReport(userId, options = {}) {
  const { startYear, endYear, periodStart, periodEnd } = parseYearRange(options);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  // 1. Paychecks (supporting both canonical payDate and legacy date/grossAmount fields)
  const paychecks = await Paycheck.find({
    user: userObjectId,
    deletedAt: null,
    $or: [
      { payDate: { $gte: periodStart, $lte: periodEnd } },
      { date: { $gte: periodStart, $lte: periodEnd } },
    ],
  }).sort({ payDate: 1, date: 1 }).lean();

  let totalGrossSalary = 0;
  let totalNetPay = 0;
  let totalTax = 0;
  let totalInsurance = 0;
  let totalMartyrsFund = 0;
  const paycheckMonthlyMap = {};

  for (const p of paychecks) {
    const gross = Number(p.grossSalary) || Number(p.grossAmount) || (p.grossSalaryInPiastres ? p.grossSalaryInPiastres / 100 : 0) || (p.grossAmountInPiastres ? p.grossAmountInPiastres / 100 : 0) || 0;
    const net = Number(p.netPay) || Number(p.amount) || (p.netPayInPiastres ? p.netPayInPiastres / 100 : 0) || (p.amountInPiastres ? p.amountInPiastres / 100 : 0) || 0;
    const tax = Number(p.taxDetails?.actualTax) || Number(p.taxDeduction) || (p.taxDeductionInPiastres ? p.taxDeductionInPiastres / 100 : 0) || 0;
    const ins = Number(p.insuranceDetails?.actualEmployeeShare) || Number(p.insuranceDeduction) || (p.insuranceDeductionInPiastres ? p.insuranceDeductionInPiastres / 100 : 0) || 0;
    const martyrs = Number(p.martyrsFund) || (p.martyrsFundInPiastres ? p.martyrsFundInPiastres / 100 : 0) || 0;

    totalGrossSalary += gross;
    totalNetPay += net;
    totalTax += tax;
    totalInsurance += ins;
    totalMartyrsFund += martyrs;

    const rawDate = p.payDate || p.date;
    let ym = rawDate ? new Date(rawDate).toISOString().substring(0, 7) : null;
    if (!ym && (p.period || p.month)) {
      const match = (p.period || p.month).match(/^(\d{4})-(\d{2})/);
      if (match) ym = `${match[1]}-${match[2]}`;
    }

    if (ym) {
      if (!paycheckMonthlyMap[ym]) {
        paycheckMonthlyMap[ym] = { yearMonth: ym, grossSalary: 0, netPay: 0, tax: 0, insurance: 0, martyrsFund: 0 };
      }
      paycheckMonthlyMap[ym].grossSalary += gross;
      paycheckMonthlyMap[ym].netPay += net;
      paycheckMonthlyMap[ym].tax += tax;
      paycheckMonthlyMap[ym].insurance += ins;
      paycheckMonthlyMap[ym].martyrsFund += martyrs;
    }
  }

  // 2. Expenditures (AUD2-FUNC-008: strictly transactionType 'W', include credit card purchases,
  // exclude top-ups/transfers/card settlements & investment bridges)
  const expenditures = await Expenditure.find({
    user: userObjectId,
    date: { $gte: periodStart, $lte: periodEnd },
    deletedAt: null,
    transactionType: 'W',
    bridgeDirection: null,
    linkedPaycheckId: null,
    linkedGoldId: null,
    linkedCertificateId: null,
    linkedTradeId: null,
    linkedCurrencyId: null,
    linkedMfTradeId: null,
    linkedCardPaymentId: null,
    $or: [
      { autoGenerated: { $ne: true } },
      { linkedCardTransactionId: { $ne: null } },
    ],
  }).sort({ date: 1 }).lean();

  // Capital Deployments (Bridge outflows)
  const capitalDeployments = await Expenditure.find({
    user: userObjectId,
    date: { $gte: periodStart, $lte: periodEnd },
    deletedAt: null,
    autoGenerated: true,
    bridgeDirection: 'outflow',
  }).sort({ date: 1 }).lean();

  const totalCapitalDeployed = capitalDeployments.reduce(
    (acc, e) => acc + (Number(e.transactionValue) || 0),
    0
  );

  let totalSpent = 0;
  const expenditureMonthlyMap = {};
  const categorySpendMap = new Map();

  for (const e of expenditures) {
    const val = Number(e.transactionValue) || 0;
    totalSpent += val;
    if (e.date) {
      const ym = new Date(e.date).toISOString().substring(0, 7);
      if (!expenditureMonthlyMap[ym]) {
        expenditureMonthlyMap[ym] = { yearMonth: ym, totalSpent: 0, count: 0 };
      }
      expenditureMonthlyMap[ym].totalSpent += val;
      expenditureMonthlyMap[ym].count += 1;
    }

    // AUD2-FUNC-008: Honor splits without $unwind double-counting across multi-category expenses
    if (Array.isArray(e.splits) && e.splits.length > 0) {
      for (const s of e.splits) {
        const cat = s.category || 'Uncategorized';
        const prev = categorySpendMap.get(cat) || { category: cat, totalSpent: 0, count: 0 };
        prev.totalSpent += Number(s.amount) || 0;
        prev.count += 1;
        categorySpendMap.set(cat, prev);
      }
    } else {
      const cat = (Array.isArray(e.categories) && e.categories.length > 0 && e.categories[0]) || 'Uncategorized';
      const prev = categorySpendMap.get(cat) || { category: cat, totalSpent: 0, count: 0 };
      prev.totalSpent += val;
      prev.count += 1;
      categorySpendMap.set(cat, prev);
    }
  }

  const spendByCategory = Array.from(categorySpendMap.values())
    .map((c) => ({
      category: c.category,
      totalSpent: Number(c.totalSpent.toFixed(2)),
      count: c.count,
    }))
    .sort((a, b) => b.totalSpent - a.totalSpent);

  // 3. Credit Cards & Card Transactions
  const cards = await CreditCard.find({ user: userObjectId, deletedAt: null }).lean();
  const totalCreditLimit = cards.reduce((sum, c) => sum + (Number(c.limit) || 0), 0);
  const targetCardIds = cards.map(c => c._id);

  let totalOutstandingBalance = 0;
  if (targetCardIds.length > 0) {
    const cardBalances = await CardTransaction.aggregate([
      {
        $match: {
          card: { $in: targetCardIds },
          user: userObjectId,
          type: { $in: ['Purchase', 'Installment'] },
          status: { $in: ['Due', 'Partial'] },
          deletedAt: null,
        },
      },
      {
        $group: {
          _id: null,
          total: {
            $sum: { $subtract: ['$amount', { $ifNull: ['$paidAmount', 0] }] },
          },
        },
      },
    ]);
    if (cardBalances.length > 0) {
      totalOutstandingBalance = Number(cardBalances[0].total) || 0;
    }
  }

  const cardTransactions = await CardTransaction.find({
    user: userObjectId,
    date: { $gte: periodStart, $lte: periodEnd },
    deletedAt: null,
  }).lean();

  let totalCardCharged = 0;
  let totalCardPaid = 0;
  for (const ct of cardTransactions) {
    const amt = ct.amount !== undefined && ct.amount !== null ? Number(ct.amount) : (ct.amountInPiastres ? ct.amountInPiastres / 100 : 0);
    const paid = ct.paidAmount !== undefined && ct.paidAmount !== null ? Number(ct.paidAmount) : (ct.paidAmountInPiastres ? ct.paidAmountInPiastres / 100 : 0);
    // AUD2-FUNC-008: Sign CardTransaction by type so Refunds/Payments subtract rather than add
    if (ct.type === 'Refund' || ct.type === 'Payment') {
      totalCardCharged -= Math.abs(amt);
    } else {
      totalCardCharged += Math.abs(amt);
    }
    totalCardPaid += paid;
  }

  // 4. Stock Market Trades
  const trades = await Trade.find({
    user: userObjectId,
    date: { $gte: periodStart, $lte: periodEnd },
    deletedAt: null,
  }).sort({ date: 1 }).lean();

  const stockHoldings = {};
  let tradeRealizedGains = 0;
  let totalTradeBuyValue = 0;
  let totalTradeSellValue = 0;
  let totalDividendIncome = 0;

  for (const t of trades) {
    const code = t.stockCode || 'UNKNOWN';
    if (!stockHoldings[code]) stockHoldings[code] = { cumShares: 0, cumCost: 0 };
    const h = stockHoldings[code];
    const shares = Number(t.shares) || 0;
    const price = Number(t.price) || 0;
    const fees = Number(t.fees) || 0;

    if (t.type === 'Buy') {
      const buyVal = shares * price + fees;
      totalTradeBuyValue += buyVal;
      h.cumShares += shares;
      h.cumCost += buyVal;
    } else if (t.type === 'Sell') {
      const sellVal = shares * price - fees;
      totalTradeSellValue += sellVal;
      const avgBuyPrice = h.cumShares > 0 ? (h.cumCost / h.cumShares) : 0;
      const costBasis = avgBuyPrice * shares;
      tradeRealizedGains += (sellVal - costBasis);
      h.cumShares = Math.max(0, h.cumShares - shares);
      h.cumCost = Math.max(0, h.cumCost - costBasis);
    } else if (t.type === 'Dividend') {
      // AUD2-FUNC-008: Use totalValue (fallback to price only if totalValue absent)
      totalDividendIncome += Number(t.totalValue) || price;
    }
  }

  // 5. Mutual Fund Trades
  const mfTrades = await MutualFundTrade.find({
    user: userObjectId,
    date: { $gte: periodStart, $lte: periodEnd },
    deletedAt: null,
  }).sort({ date: 1 }).lean();

  const mfHoldings = {};
  let mfRealizedGains = 0;
  let totalMfSubscriptions = 0;
  let totalMfRedemptions = 0;
  let totalCouponIncome = 0;

  for (const mt of mfTrades) {
    const code = mt.code || mt.name || 'UNKNOWN';
    if (!mfHoldings[code]) mfHoldings[code] = { cumUnits: 0, cumCost: 0 };
    const h = mfHoldings[code];
    const units = Number(mt.units) || 0;
    const price = Number(mt.price) || 0;
    const fees = Number(mt.fees) || 0;

    if (mt.type === 'Buy') {
      const subVal = units * price + fees;
      totalMfSubscriptions += subVal;
      h.cumUnits += units;
      h.cumCost += subVal;
    } else if (mt.type === 'Sell') {
      const redVal = units * price - fees;
      totalMfRedemptions += redVal;
      const avgPrice = h.cumUnits > 0 ? (h.cumCost / h.cumUnits) : 0;
      const costBasis = avgPrice * units;
      mfRealizedGains += (redVal - costBasis);
      h.cumUnits = Math.max(0, h.cumUnits - units);
      h.cumCost = Math.max(0, h.cumCost - costBasis);
    } else if (mt.type === 'Coupon') {
      // AUD2-FUNC-008: Use totalValue (fallback to price only if totalValue absent)
      totalCouponIncome += Number(mt.totalValue) || price;
    }
  }

  // 6. Gold Holdings
  const allGold = await Gold.find({ user: userObjectId, deletedAt: null }).lean();
  let endHoldingGrams = 0;
  let totalGoldPurchasesCost = 0;
  let periodGoldBoughtGrams = 0;
  let periodGoldSoldGrams = 0;

  for (const g of allGold) {
    const weight = Number(g.weight) || 0;
    const paid = Number(g.paid) || 0;
    const buyDate = g.date ? new Date(g.date) : null;
    const sellDate = g.sellingDate ? new Date(g.sellingDate) : null;

    if (buyDate && buyDate <= periodEnd) {
      endHoldingGrams += weight;
      totalGoldPurchasesCost += paid;
      if (buyDate >= periodStart) {
        periodGoldBoughtGrams += weight;
      }
    }
    if (sellDate && sellDate <= periodEnd) {
      endHoldingGrams = Math.max(0, endHoldingGrams - weight);
      totalGoldPurchasesCost = Math.max(0, totalGoldPurchasesCost - paid);
      if (sellDate >= periodStart) {
        periodGoldSoldGrams += weight;
      }
    }
  }

  // 7. Investment Certificates
  const certificates = await Certificate.find({
    user: userObjectId,
    startDate: { $lte: periodEnd },
    deletedAt: null,
    $and: [
      { $or: [{ maturityDate: null }, { maturityDate: { $gte: periodStart } }] },
      { $or: [{ status: { $ne: 'withdrawn' } }, { withdrawalDate: { $gte: periodStart } }] },
    ],
  }).lean();

  let totalCertificatesPrincipal = 0;
  let estimatedAccruedInterest = 0;

  for (const cert of certificates) {
    const principal = Number(cert.amount) || 0;
    const isActiveAtEnd = cert.status !== 'withdrawn' && (!cert.maturityDate || new Date(cert.maturityDate) >= periodEnd);
    if (isActiveAtEnd) {
      totalCertificatesPrincipal += principal;
    }
    // AUD2-FUNC-008: Pro-rata accrual over the report period via interestAccrual.js (capped at maturity/withdrawal)
    const certStart = cert.startDate ? new Date(cert.startDate) : periodStart;
    const effectiveStart = certStart > periodStart ? certStart : periodStart;
    const accrual = calculateAccruedInterest(
      {
        ...cert,
        lastPayoutDate: effectiveStart,
        interest: cert.interest ?? cert.annualInterestRate ?? cert.interestRate ?? 0,
      },
      periodEnd
    );
    estimatedAccruedInterest += accrual.accruedInterest;
  }
  estimatedAccruedInterest = Number(estimatedAccruedInterest.toFixed(2));

  // 8. Foreign Currencies
  const currencies = await Currency.find({ user: userObjectId, deletedAt: null }).lean();
  let totalForexValuationEGP = 0;
  let periodForexCashFlow = 0;

  for (const curr of currencies) {
    const val = curr.currentValueInPiastres ? curr.currentValueInPiastres / 100 : (Number(curr.price) || 0);
    totalForexValuationEGP += val;
    if (curr.date && new Date(curr.date) >= periodStart && new Date(curr.date) <= periodEnd) {
      periodForexCashFlow += Number(curr.price) || 0;
    }
  }

  // 9. Real Estate (Whole + Fractional roll-up)
  const properties = await RealEstate.find({
    user: userObjectId,
    purchaseDate: { $lte: periodEnd },
    deletedAt: null,
    $or: [{ status: { $ne: 'Sold' } }, { sellingDate: { $gte: periodStart } }],
  }).lean();

  const activeProperties = properties.filter(
    (p) => p.status !== 'Sold' || (p.sellingDate && new Date(p.sellingDate) > periodEnd)
  );
  const wholeRealEstateAcquisitionCost = activeProperties.reduce((sum, p) => sum + (Number(p.purchasePrice) || 0), 0);
  const wholeRealEstateMarketValue = activeProperties.reduce((sum, p) => sum + (Number(p.currentValuation) || 0), 0);

  let fractionalProperties = [];
  if (typeof FractionalProperty?.find === 'function') {
    const fracQuery = FractionalProperty.find({
      user: userObjectId,
      purchaseDate: { $lte: periodEnd },
      deletedAt: null,
    });
    const rawFrac = fracQuery && typeof fracQuery.lean === 'function' ? await fracQuery.lean() : await fracQuery;
    fractionalProperties = Array.isArray(rawFrac) ? rawFrac : [];
  }

  let fractionalPaidCapital = 0;
  let fractionalNetWorthEquity = 0;
  let fractionalCumulativeNetRent = 0;
  let fractionalRealizedPnL = 0;
  let periodFractionalNetRent = 0;
  let periodFractionalRealizedPnL = 0;
  for (const frac of fractionalProperties) {
    const m = computeFractionalMetrics(frac).metrics;
    fractionalPaidCapital += m.paidToDate;
    fractionalNetWorthEquity += m.netWorthEquity;
    fractionalCumulativeNetRent += m.cumulativeNetRent;
    fractionalRealizedPnL += m.realizedPnL;
    for (const rp of frac.rentalPayouts || []) {
      const rpDate = rp.date ? new Date(rp.date) : null;
      if (rpDate && rpDate >= periodStart && rpDate <= periodEnd) {
        const net = rp.netPayoutInPiastres !== undefined ? fromPiastres(rp.netPayoutInPiastres) : (Number(rp.netPayout) || 0);
        periodFractionalNetRent += net;
      }
    }
    for (const ex of frac.exits || []) {
      const exDate = ex.date ? new Date(ex.date) : null;
      if (exDate && exDate >= periodStart && exDate <= periodEnd) {
        const pnl = ex.realizedPnLInPiastres !== undefined ? fromPiastres(ex.realizedPnLInPiastres) : (Number(ex.realizedPnL) || 0);
        periodFractionalRealizedPnL += pnl;
      }
    }
  }

  const totalRealEstateAcquisitionCost = Number((wholeRealEstateAcquisitionCost + fractionalPaidCapital).toFixed(2));
  const totalRealEstateMarketValue = Number((wholeRealEstateMarketValue + fractionalNetWorthEquity).toFixed(2));
  const realEstateBreakdown = {
    whole: {
      count: activeProperties.length,
      acquisitionCost: Number(wholeRealEstateAcquisitionCost.toFixed(2)),
      marketValue: Number(wholeRealEstateMarketValue.toFixed(2)),
    },
    fractional: {
      count: fractionalProperties.length,
      paidCapital: Number(fractionalPaidCapital.toFixed(2)),
      netWorthEquity: Number(fractionalNetWorthEquity.toFixed(2)),
      cumulativeNetRent: Number(fractionalCumulativeNetRent.toFixed(2)),
      realizedPnL: Number(fractionalRealizedPnL.toFixed(2)),
    },
  };

  // 10. Budgets & Utilization (Computed strictly within each budget's specific timeframe)
  const budgets = await Budget.find({
    user: userObjectId,
    deletedAt: null,
    $or: [
      { year: { $gte: startYear, $lte: endYear } },
      { year: { $exists: false } },
    ],
  }).sort({ category: 1 }).lean();

  const categoryBudgetMap = {};
  // AUD2-DB-011 & AUD2-FUNC-018: Batched single-query budget evaluation (honors splits & bridge exclusions)
  const budgetProgressList = await calculateBudgetsProgressBatch(userObjectId, budgets);

  for (const progress of budgetProgressList) {
    const actual = Number(progress?.spentAmount) || 0;
    const rawBudget = Number(progress?.budgetedAmount) || 0;
    const category = progress.category;

    if (!categoryBudgetMap[category]) {
      categoryBudgetMap[category] = {
        category,
        budgetedAmount: 0,
        actualSpent: 0,
      };
    }

    categoryBudgetMap[category].budgetedAmount += rawBudget;
    categoryBudgetMap[category].actualSpent += actual;
  }

  const budgetUtilization = Object.values(categoryBudgetMap).map(c => {
    const budgeted = Math.round(c.budgetedAmount * 100) / 100;
    const actual = Math.round(c.actualSpent * 100) / 100;
    const utilPct = budgeted > 0 ? Number(((actual / budgeted) * 100).toFixed(1)) : 0;
    return {
      category: c.category,
      budgetedAmount: budgeted,
      actualSpent: actual,
      utilizationPercentage: utilPct,
    };
  });

  // 11. Debt Payoff Plan
  const debtPlan = await DebtPayoffPlan.findOne({ user: userObjectId, isActive: true, deletedAt: null }).lean();
  const debtSummary = debtPlan
    ? {
        hasActivePlan: true,
        strategy: debtPlan.strategy,
        projectedPayoffDate: debtPlan.projectedPayoffDate,
        monthlyBudget: Number(debtPlan.monthlyBudget) || 0,
        totalInterestSaved: debtPlan.totalInterestSavedInPiastres ? debtPlan.totalInterestSavedInPiastres / 100 : 0,
      }
    : {
        hasActivePlan: false,
        totalInterestSaved: 0,
      };

  // 12. Categorization Rules & Coverage
  const activeRulesCount = await CategorizationRule.countDocuments({
    user: userObjectId,
    isActive: true,
    deletedAt: null,
  });

  const totalPeriodExpenditures = expenditures.length;
  const categorizedCount = expenditures.filter(e => {
    const cats = e.categories || [];
    return cats.length > 0 && cats[0] !== 'Other' && cats[0] !== 'Uncategorized';
  }).length;

  const autoCategorizationCoverage = totalPeriodExpenditures > 0
    ? Number(((categorizedCount / totalPeriodExpenditures) * 100).toFixed(1))
    : 100;

  // 13. Peer-to-Peer Loans & Receivables
  const loansSummary = await lendingService.getSummaryAggregate(userObjectId, {
    periodStart,
    periodEnd,
  });

  // Executive KPI Summary (AUD2-FUNC-002: canonical netWorthService behind USE_CANONICAL_NET_WORTH with shadow telemetry)
  const legacyInvestedAssets = totalTradeBuyValue + totalMfSubscriptions + totalGoldPurchasesCost + totalCertificatesPrincipal + totalRealEstateMarketValue;
  const legacyLiquidAssets = totalForexValuationEGP;
  const legacyTotalLiabilities = totalOutstandingBalance;
  const receivables = fromPiastres(loansSummary.totalOutstanding || 0);
  const legacyNetWorth = Number((legacyLiquidAssets + legacyInvestedAssets + receivables - legacyTotalLiabilities).toFixed(2));

  const canonical = await netWorthService.computeCanonicalNetWorth(userObjectId);
  const useCanonical = netWorthService.isCanonicalNetWorthEnabled();
  if (!useCanonical) {
    await netWorthService.recordShadowComparison({
      surface: 'comprehensive_report',
      legacyNetWorth,
      canonicalNetWorth: canonical.netWorth,
    });
  }

  const investedAssets = useCanonical ? canonical.investedMarketValue : legacyInvestedAssets;
  const liquidAssets = useCanonical ? canonical.totalLiquidAssets : legacyLiquidAssets;
  const totalLiabilities = useCanonical ? canonical.totalLiabilities : legacyTotalLiabilities;
  const totalReceivables = useCanonical ? canonical.lendingReceivables : receivables;
  const netWorth = useCanonical ? canonical.netWorth : legacyNetWorth;

  const totalGrossIncome = Number((
    totalGrossSalary
    + totalDividendIncome
    + tradeRealizedGains
    + totalCouponIncome
    + mfRealizedGains
    + periodFractionalNetRent
    + periodFractionalRealizedPnL
  ).toFixed(2));
  const totalExpenses = Number((totalSpent + totalTax + totalInsurance + totalMartyrsFund).toFixed(2));
  const savingsRate = totalGrossIncome > 0 ? Number(((totalGrossIncome - totalExpenses) / totalGrossIncome * 100).toFixed(1)) : 0;

  return {
    meta: {
      userId: userId.toString(),
      startYear,
      endYear,
      generatedAt: new Date().toISOString(),
    },
    kpi: {
      netWorth,
      liquidAssets,
      investedAssets,
      totalLiabilities,
      totalReceivables,
      totalGrossIncome,
      totalExpenses,
      savingsRate,
      totalCapitalDeployed,
    },
    assetAllocation: canonical.assetAllocation,
    payroll: {
      totalGrossSalary,
      totalNetPay,
      totalTax,
      totalInsurance,
      totalMartyrsFund,
      monthlyTrend: Object.values(paycheckMonthlyMap).sort((a, b) => a.yearMonth.localeCompare(b.yearMonth)),
    },
    expenditures: {
      totalSpent,
      spendByCategory,
      monthlyTrend: Object.values(expenditureMonthlyMap).sort((a, b) => a.yearMonth.localeCompare(b.yearMonth)),
      capitalDeployments: {
        totalCapitalDeployed,
        count: capitalDeployments.length,
      },
    },
    creditCards: {
      totalLimit: totalCreditLimit,
      currentBalance: totalOutstandingBalance,
      periodCharged: totalCardCharged,
      periodPaid: totalCardPaid,
    },
    investments: {
      equities: {
        totalBuyValue: totalTradeBuyValue,
        totalSellValue: totalTradeSellValue,
        realizedGains: tradeRealizedGains,
        dividendIncome: totalDividendIncome,
      },
      mutualFunds: {
        totalSubscriptions: totalMfSubscriptions,
        totalRedemptions: totalMfRedemptions,
        realizedGains: mfRealizedGains,
        couponIncome: totalCouponIncome,
      },
      gold: {
        endHoldingGrams,
        totalCost: totalGoldPurchasesCost,
        periodBoughtGrams: periodGoldBoughtGrams,
        periodSoldGrams: periodGoldSoldGrams,
      },
      certificates: {
        totalPrincipalHeld: totalCertificatesPrincipal,
        estimatedAccruedInterest,
      },
      realEstate: {
        acquisitionCost: totalRealEstateAcquisitionCost,
        currentMarketValue: totalRealEstateMarketValue,
      },
    },
    realEstateBreakdown,
    currency: {
      totalForexValuationEGP,
      periodCashFlow: periodForexCashFlow,
    },
    budget: {
      categories: budgetUtilization,
    },
    debtPayoff: debtSummary,
    categorizationRules: {
      activeRulesCount,
      autoCategorizationCoverage,
    },
    loans: {
      // AUD2-FUNC-008: Convert raw piastre aggregates to EGP to match all other report metrics
      totalBorrowed: fromPiastres(loansSummary.totalBorrowed || 0),
      totalRepaid: fromPiastres(loansSummary.totalRepaid || 0),
      totalOutstanding: fromPiastres(loansSummary.totalOutstanding || 0),
      activeLoansCount: loansSummary.activeLoansCount,
      personsCount: loansSummary.personsCount,
      topDebtors: Array.isArray(loansSummary.topDebtors)
        ? loansSummary.topDebtors.map((d) => ({
            ...d,
            balance: fromPiastres(d.balanceInPiastres !== undefined ? d.balanceInPiastres : (d.balance || 0)),
          }))
        : [],
    },
  };
}

module.exports = {
  parseYearRange,
  generateComprehensiveReport,
};
