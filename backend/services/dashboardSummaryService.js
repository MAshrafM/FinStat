// backend/services/dashboardSummaryService.js
/**
 * Phase A2-4b: Consolidated backend Dashboard Summary aggregator.
 * Parallelizes canonical Net Worth, portfolio summary, batched credit cards,
 * active monthly budgets, lending receivables, and savings/forex metrics in one request.
 */
const mongoose = require('mongoose');
const CreditCard = require('../models/CreditCard');
const Certificate = require('../models/Certificate');
const Currency = require('../models/Currency');
const RealEstate = require('../models/RealEstate');
const { computeCanonicalNetWorth } = require('./netWorthService');
const { computeEmergencyLiquidity } = require('../utils/emergencyLiquidityEngine');
const { computeAllCardSummaries } = require('./creditCardService');
const { getSummaryAggregate } = require('./lendingService');
const portfolioService = require('../utils/portfolioService');
const { calculateAllBudgetsProgress } = require('../utils/budgetCalculator');

function isCertificateActiveAt(cert, now) {
  if (!cert || cert.status === 'withdrawn' || cert.status === 'matured') return false;
  const start = cert.startDate ? new Date(cert.startDate) : null;
  if (start && now < start) return false;

  let maturity = cert.maturityDate ? new Date(cert.maturityDate) : null;
  if (!maturity && start && cert.period) {
    maturity = new Date(start);
    maturity.setUTCMonth(maturity.getUTCMonth() + Number(cert.period));
  }
  if (maturity && now > maturity) return false;
  return true;
}

/**
 * Returns a consolidated Dashboard snapshot for a single user (or delegated target user).
 * @param {string|mongoose.Types.ObjectId} userId
 * @param {Date} [now=new Date()]
 */
async function getDashboardSummary(userId, now = new Date()) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;

  const [
    portfolio,
    cards,
    budgets,
    lending,
    certificates,
    currencies,
    realEstates,
  ] = await Promise.all([
    portfolioService.getPortfolioSummary(userId),
    CreditCard.find({ user: userObjectId, deletedAt: null }).lean(),
    calculateAllBudgetsProgress(userObjectId, {
      period: 'monthly',
      year: currentYear,
      month: currentMonth,
    }),
    getSummaryAggregate(userObjectId),
    Certificate.find({ user: userObjectId, deletedAt: null })
      .select('amount interest period status startDate maturityDate')
      .lean(),
    Currency.find({ user: userObjectId, deletedAt: null })
      .select('amount price currentRate purchaseRate currentValueInPiastres priceInPiastres')
      .lean(),
    RealEstate.find({ user: userObjectId, deletedAt: null, status: 'Owned' })
      .select('name type location purchasePrice currentValuation status')
      .lean(),
  ]);

  // Reuse canonicalNetWorthDetails computed inside getPortfolioSummary when present (0 duplicate scans)
  const netWorth = portfolio?.canonicalNetWorthDetails || (await computeCanonicalNetWorth(userObjectId));

  // Batched credit card summary (O(1) query via computeAllCardSummaries)
  let creditCards = {
    totalLimit: 0,
    totalOutstanding: 0,
    totalAvailable: 0,
    totalDueThisMonth: 0,
    cardCount: cards.length,
  };

  if (cards.length > 0) {
    const cardSummaries = await computeAllCardSummaries(cards, userObjectId, now);
    const totalLimit = Number(cards.reduce((sum, c) => sum + (Number(c.limit) || 0), 0).toFixed(2));
    const totalOutstanding = Number(cardSummaries.reduce((sum, s) => sum + s.outstandingBalance, 0).toFixed(2));
    const totalDueThisMonth = Number(cardSummaries.reduce((sum, s) => sum + s.amountDueThisMonth, 0).toFixed(2));
    creditCards = {
      totalLimit,
      totalOutstanding,
      totalAvailable: Number((totalLimit - totalOutstanding).toFixed(2)),
      totalDueThisMonth,
      cardCount: cards.length,
    };
  }

  // Savings & Forex summary (mirrors Dashboard savingsForexSummary card)
  const activeCerts = certificates.filter((c) => isCertificateActiveAt(c, now));
  const totalCertValue = Number(
    activeCerts.reduce((sum, c) => sum + (Number(c.amount) || 0), 0).toFixed(2)
  );
  const totalCertExpectedReturns = Number(
    activeCerts
      .reduce((sum, c) => {
        const amt = Number(c.amount) || 0;
        const rate = Number(c.interest) || 0;
        const years = (Number(c.period) || 12) / 12;
        return sum + amt + amt * (rate / 100) * years;
      }, 0)
      .toFixed(2)
  );

  let totalForexValue = 0;
  let totalForexCost = 0;
  for (const curr of currencies) {
    const val = curr.currentValueInPiastres
      ? curr.currentValueInPiastres / 100
      : (Number(curr.amount) || 0) * (Number(curr.currentRate || curr.purchaseRate) || 0);
    const cost = curr.priceInPiastres
      ? curr.priceInPiastres / 100
      : Number(curr.price) || 0;
    totalForexValue += val;
    totalForexCost += cost;
  }

  const savingsForex = {
    totalCertValue,
    totalCertExpectedReturns,
    activeCertCount: activeCerts.length,
    totalForexValue: Number(totalForexValue.toFixed(2)),
    totalForexGainLoss: Number((totalForexValue - totalForexCost).toFixed(2)),
    forexHoldingCount: currencies.length,
  };

  // Consolidated per-asset breakdown derived from portfolio.allocations (eliminates 7 legacy contexts)
  const allocList = Array.isArray(portfolio?.allocations) ? portfolio.allocations : [];
  const findAlloc = (assetType) => allocList.find((a) => a.assetType === assetType) || {};
  const stockAlloc = findAlloc('Stock');
  const mfAlloc = findAlloc('Mutual Fund');
  const goldAlloc = findAlloc('Gold');
  const certAlloc = findAlloc('Certificate');
  const currAlloc = findAlloc('Currency');
  const reAlloc = findAlloc('Real Estate');

  const assetBreakdown = {
    stocks: {
      invested: Number(stockAlloc.investedAmount || 0),
      current: Number(stockAlloc.currentValue || 0),
    },
    mutualFunds: {
      invested: Number(mfAlloc.investedAmount || 0),
      current: Number(mfAlloc.currentValue || 0),
    },
    gold: {
      invested: Number(goldAlloc.investedAmount || 0),
      current: Number(goldAlloc.currentValue || 0),
    },
    certificates: {
      invested: Number(certAlloc.investedAmount || totalCertValue),
      current: Number(certAlloc.currentValue || totalCertValue),
      expectedReturns: totalCertExpectedReturns,
    },
    currency: {
      invested: Number(currAlloc.investedAmount || totalForexCost.toFixed(2)),
      current: Number(currAlloc.currentValue || totalForexValue.toFixed(2)),
    },
    realEstate: {
      invested: Number(reAlloc.investedAmount || 0),
      current: Number(reAlloc.currentValue || 0),
    },
  };

  const emergencyLiquidity = computeEmergencyLiquidity({
    netWorth,
    holdings: Array.isArray(portfolio?.holdings) ? portfolio.holdings : [],
    now,
  });

  return {
    generatedAt: now.toISOString(),
    netWorth,
    portfolio,
    creditCards,
    budgets,
    lending,
    savingsForex,
    realEstates,
    assetBreakdown,
    emergencyLiquidity,
  };
}

module.exports = {
  getDashboardSummary,
};
