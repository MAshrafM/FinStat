// backend/utils/corporateActionEngine.js
const CorporateAction = require('../models/CorporateAction');
const Trade = require('../models/Trade');
const { toPiastres } = require('./currencyUtils');

/**
 * Clones a trade object and preserves all necessary properties without mutating the original.
 */
function cloneTrade(trade) {
  const obj = trade.toObject ? trade.toObject() : { ...trade };
  return {
    ...obj,
    date: new Date(obj.date),
    shares: Number(obj.shares || 0),
    price: Number(obj.price || 0),
    fees: Number(obj.fees || 0),
    totalValue: Number(obj.totalValue || 0),
    priceInPiastres: Number(obj.priceInPiastres || 0),
    feesInPiastres: Number(obj.feesInPiastres || 0),
    totalValueInPiastres: Number(obj.totalValueInPiastres || 0),
    iteration: obj.iteration,
    underlyingStockCode: obj.underlyingStockCode || null,
    rightsSource: obj.rightsSource || null,
    rightsUnits: obj.rightsUnits !== undefined && obj.rightsUnits !== null ? Number(obj.rightsUnits) : null,
    subscriptionPrice: obj.subscriptionPrice !== undefined && obj.subscriptionPrice !== null ? Number(obj.subscriptionPrice) : null,
    subscriptionPriceInPiastres: obj.subscriptionPriceInPiastres !== undefined && obj.subscriptionPriceInPiastres !== null ? Number(obj.subscriptionPriceInPiastres) : null,
    linkedRightsActionId: obj.linkedRightsActionId || null,
  };
}

/**
 * Applies corporate actions (splits and bonus issues) to a list of trades on-the-fly.
 * 
 * Order of operations:
 * 1. Sorts trades chronologically by date.
 * 2. Applies relevant corporate actions that took effect AFTER each trade occurred.
 * 3. Returns the adjusted list of trades ready for downstream aggregation & iteration grouping.
 * 
 * @param {Array} trades - Raw trades from DB
 * @param {Array} corporateActions - Array of CorporateAction records
 * @returns {Array} Adjusted trade records (clones)
 */
function applyCorporateActions(trades = [], corporateActions = []) {
  if (!Array.isArray(trades) || trades.length === 0) return [];
  if (!Array.isArray(corporateActions) || corporateActions.length === 0) {
    return trades.map(cloneTrade);
  }

  /**
   * Precedence & Emergency Incident Response:
   * 1. ENABLE_DYNAMIC_SPLITS is a global kill switch (Default: true). When set to 'false' in process.env,
   *    applyCorporateActions returns early without applying ANY multipliers, regardless of per-action
   *    appliedDynamically flags. Intended strictly for emergency incident rollback.
   * 2. When ENABLE_DYNAMIC_SPLITS !== 'false', the per-action appliedDynamically flag is the sole authority:
   *    only actions with appliedDynamically === true are dynamically applied. Actions with false or undefined
   *    are safely skipped to prevent double-multiplication on top of already mutated trades.
   */
  const enableDynamicSplits = process.env.ENABLE_DYNAMIC_SPLITS !== 'false';
  if (!enableDynamicSplits) {
    return trades.map(cloneTrade);
  }

  // Filter corporate actions to strictly those explicitly marked for dynamic application (fail-safe)
  const dynamicActions = corporateActions.filter((a) => a.appliedDynamically === true);
  if (dynamicActions.length === 0) {
    return trades.map(cloneTrade);
  }

  // Sort trades chronologically
  const sortedTrades = trades.map(cloneTrade).sort((a, b) => a.date - b.date);

  // Sort corporate actions chronologically by effective date
  const sortedActions = [...dynamicActions].sort(
    (a, b) => new Date(a.effectiveDate) - new Date(b.effectiveDate)
  );

  for (const action of sortedActions) {
    const actionStock = (action.stockCode || '').toUpperCase().trim();
    const actionBroker = action.broker;
    const actionEffectiveDate = new Date(action.effectiveDate);
    const type = action.type; // 'split', 'bonus', or 'rights_issue'
    if (type !== 'split' && type !== 'bonus') continue;
    const ratio = Number(action.ratio || 1);

    if (ratio <= 0) continue;

    for (const trade of sortedTrades) {
      const tradeStock = (trade.stockCode || '').toUpperCase().trim();
      const tradeBroker = trade.broker;
      const tradeDate = new Date(trade.date);

      // AUD2-FUNC-001: Mark matching wizard-generated Split audit trades so costBasisEngine
      // does not apply the same split a second time (preventing ratio^2 share inflation).
      if (
        trade.type === 'Split' &&
        type === 'split' &&
        tradeStock === actionStock &&
        tradeBroker === actionBroker
      ) {
        const sameDay =
          !Number.isNaN(tradeDate.getTime()) &&
          !Number.isNaN(actionEffectiveDate.getTime()) &&
          tradeDate.toISOString().slice(0, 10) === actionEffectiveDate.toISOString().slice(0, 10);
        const sameRatio = Math.abs(Number(trade.splitRatio || 0) - ratio) < 1e-6;
        if (trade.appliedDynamically === true || (sameDay && sameRatio)) {
          trade._skipSplitInCostBasis = true;
        }
        continue;
      }

      // Match stock, broker, and verify that the trade occurred BEFORE the corporate action effective date
      if (
        tradeStock === actionStock &&
        tradeBroker === actionBroker &&
        tradeDate < actionEffectiveDate &&
        ['Buy', 'Sell', 'Dividend', 'RightsExercise'].includes(trade.type)
      ) {
        if (type === 'split') {
          // In a 2:1 split (ratio = 2), shares are multiplied by 2, price is divided by 2
          trade.shares = Number((trade.shares * ratio).toFixed(4));
          if (trade.price > 0) {
            trade.price = Number((trade.price / ratio).toFixed(4));
            trade.priceInPiastres = toPiastres(trade.price);
          }
        } else if (type === 'bonus') {
          // In a 10% bonus issue (ratio = 0.10), shares multiply by (1 + 0.10) = 1.10
          const multiplier = 1 + ratio;
          trade.shares = Number((trade.shares * multiplier).toFixed(4));
          if (trade.price > 0) {
            trade.price = Number((trade.price / multiplier).toFixed(4));
            trade.priceInPiastres = toPiastres(trade.price);
          }
        }
        // Total cash values (totalValue, fees) remain unchanged as no cash changed hands
      }
    }
  }

  return sortedTrades;
}

/**
 * Creates a corporate action and optionally logs an audit Split trade.
 * Invalidates portfolio cache immediately.
 * 
 * @param {String} userId
 * @param {Object} payload - { stockCode, broker, type, ratio, effectiveDate, notes, logTrade }
 * @returns {Promise<Object>} { corporateAction, trade }
 */
async function createSplitWizard(userId, {
  stockCode,
  broker,
  type = 'split',
  ratio,
  effectiveDate,
  notes = '',
  logTrade = true,
}) {
  const normStockCode = (stockCode || '').toUpperCase().trim();
  const effDate = new Date(effectiveDate);

  // 1. Create CorporateAction
  const corporateAction = new CorporateAction({
    user: userId,
    stockCode: normStockCode,
    broker,
    type,
    ratio: Number(ratio),
    effectiveDate: effDate,
    notes,
    appliedDynamically: true,
  });

  await corporateAction.save();

  let loggedTrade = null;
  if (logTrade) {
    // Determine active iteration for this stock & broker
    const recentTrade = await Trade.findOne({
      user: userId,
      stockCode: normStockCode,
      broker,
      deletedAt: null,
    }).sort({ date: -1, createdAt: -1 });

    const iteration = recentTrade?.iteration || 1;

    loggedTrade = new Trade({
      user: userId,
      date: effDate,
      broker,
      stockCode: normStockCode,
      type: 'Split',
      price: 0,
      priceInPiastres: 0,
      shares: 0,
      fees: 0,
      feesInPiastres: 0,
      totalValue: 0,
      totalValueInPiastres: 0,
      splitRatio: Number(ratio),
      appliedDynamically: true,
      iteration,
    });

    await loggedTrade.save();
  }

  // Invalidate user's portfolio cache without top-level circular dependency
  try {
    const { invalidatePortfolioCache } = require('./portfolioService');
    if (typeof invalidatePortfolioCache === 'function') {
      invalidatePortfolioCache(userId);
    }
  } catch (_err) {
    // ignore
  }

  return {
    corporateAction,
    trade: loggedTrade,
  };
}

module.exports = {
  applyCorporateActions,
  createSplitWizard,
  cloneTrade,
};
