// backend/services/rightsIssueService.js
const mongoose = require('mongoose');
const CorporateAction = require('../models/CorporateAction');
const Trade = require('../models/Trade');
const { executeInTransaction } = require('../utils/ledgerHelpers');
const { calculateCostBasis } = require('../utils/costBasisEngine');
const { invalidatePortfolioCache } = require('../utils/portfolioService');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { BadRequestError, ForbiddenError } = require('../utils/errors');

const RIGHTS_TRADE_TYPES = ['RightsGrant', 'RightsBuy', 'RightsSell', 'RightsExercise', 'RightsExpire'];

/**
 * Computes current available rights units for (userId, broker, underlyingStockCode) inside an optional session.
 */
async function getAvailableRightsSummary(userId, broker, underlyingStockCode, session = null) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const query = Trade.find({
    user: userObjectId,
    broker,
    deletedAt: null,
    $or: [{ stockCode: underlyingStockCode }, { underlyingStockCode }],
  }).sort({ date: 1, _id: 1 });
  if (session) query.session(session);
  const trades = await query.lean();
  const costRes = calculateCostBasis(trades, 'fifo');
  return costRes.rightsSummary;
}

/**
 * 1. Grant subscription rights (0 cash, 0 cost basis; records CorporateAction + RightsGrant trade).
 */
async function grantRights({ userId, data, canModify, completeIdempotency = null }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const underlying = data.underlyingStockCode.toUpperCase().trim();
  const rightsTicker = data.rightsTicker.toUpperCase().trim();
  const subPriceP = toPiastres(data.subscriptionPrice || 0);
  const subFeesP = toPiastres(data.subscriptionFees || 0);

  const result = await executeInTransaction(
    async (session) => {
      const action = new CorporateAction({
        user: userId,
        stockCode: underlying,
        broker: data.broker,
        type: 'rights_issue',
        ratio: data.ratio || 1,
        effectiveDate: new Date(data.date),
        rightsTicker,
        subscriptionPrice: fromPiastres(subPriceP),
        subscriptionPriceInPiastres: subPriceP,
        subscriptionFees: fromPiastres(subFeesP),
        subscriptionFeesInPiastres: subFeesP,
        expiryDate: data.expiryDate ? new Date(data.expiryDate) : null,
        notes: data.notes || '',
        appliedDynamically: false,
      });
      await action.save({ session });

      const trade = new Trade({
        user: userId,
        date: new Date(data.date),
        broker: data.broker,
        stockCode: rightsTicker,
        underlyingStockCode: underlying,
        type: 'RightsGrant',
        rightsSource: 'granted',
        rightsUnits: data.rightsUnits,
        shares: data.rightsUnits,
        price: 0,
        priceInPiastres: 0,
        fees: 0,
        feesInPiastres: 0,
        totalValue: 0,
        totalValueInPiastres: 0,
        subscriptionPrice: fromPiastres(subPriceP),
        subscriptionPriceInPiastres: subPriceP,
        linkedRightsActionId: action._id,
      });
      await trade.save({ session });

      const payload = { corporateAction: action, trade };
      if (completeIdempotency) {
        await completeIdempotency(session, 201, payload);
      }
      return payload;
    },
    { userId, acquireLedgerLock: false }
  );

  invalidatePortfolioCache(userId);
  return result;
}

/**
 * 2. Buy tradable subscription rights on EGX market.
 */
async function buyRights({ userId, data, canModify, completeIdempotency = null }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const underlying = data.underlyingStockCode.toUpperCase().trim();
  const rightsTicker = data.rightsTicker.toUpperCase().trim();
  const priceP = toPiastres(data.price);
  const feesP = toPiastres(data.fees || 0);
  const totalP = Math.round(data.rightsUnits * priceP) + feesP;

  const trade = await executeInTransaction(
    async (session) => {
      const doc = new Trade({
        user: userId,
        date: new Date(data.date),
        broker: data.broker,
        stockCode: rightsTicker,
        underlyingStockCode: underlying,
        type: 'RightsBuy',
        rightsSource: 'purchased',
        rightsUnits: data.rightsUnits,
        shares: data.rightsUnits,
        price: fromPiastres(priceP),
        priceInPiastres: priceP,
        fees: fromPiastres(feesP),
        feesInPiastres: feesP,
        totalValue: fromPiastres(totalP),
        totalValueInPiastres: totalP,
      });
      await doc.save({ session });
      if (completeIdempotency) {
        await completeIdempotency(session, 201, doc);
      }
      return doc;
    },
    { userId, acquireLedgerLock: false }
  );

  invalidatePortfolioCache(userId);
  return trade;
}

/**
 * 3. Sell subscription rights (granted -> Return of Capital; purchased -> Realized P&L).
 */
async function sellRights({ userId, data, canModify, completeIdempotency = null }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const underlying = data.underlyingStockCode.toUpperCase().trim();
  const rightsTicker = data.rightsTicker.toUpperCase().trim();
  const priceP = toPiastres(data.price);
  const feesP = toPiastres(data.fees || 0);
  const netProceedsP = Math.max(0, Math.round(data.rightsUnits * priceP) - feesP);

  const trade = await executeInTransaction(
    async (session) => {
      const avail = await getAvailableRightsSummary(userId, data.broker, underlying, session);
      if (data.rightsUnits > avail.remainingRights + 1e-6) {
        throw new BadRequestError(
          `Insufficient rights balance. Available: ${avail.remainingRights}, Requested: ${data.rightsUnits}`
        );
      }

      const doc = new Trade({
        user: userId,
        date: new Date(data.date),
        broker: data.broker,
        stockCode: rightsTicker,
        underlyingStockCode: underlying,
        type: 'RightsSell',
        rightsSource: data.rightsSource || null,
        rightsUnits: data.rightsUnits,
        shares: data.rightsUnits,
        price: fromPiastres(priceP),
        priceInPiastres: priceP,
        fees: fromPiastres(feesP),
        feesInPiastres: feesP,
        totalValue: fromPiastres(netProceedsP),
        totalValueInPiastres: netProceedsP,
      });
      await doc.save({ session });
      if (completeIdempotency) {
        await completeIdempotency(session, 201, doc);
      }
      return doc;
    },
    { userId, acquireLedgerLock: false }
  );

  invalidatePortfolioCache(userId);
  return trade;
}

/**
 * 4. Exercise subscription rights into underlying shares (rolls purchased-rights cost basis into new share lot).
 */
async function exerciseRights({ userId, data, canModify, completeIdempotency = null }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const underlying = data.underlyingStockCode.toUpperCase().trim();
  const newShares = Number(data.newShares || data.rightsUnits);
  const subPriceP = toPiastres(data.subscriptionPrice);
  const feesP = toPiastres(data.fees || 0);
  const totalP = Math.round(newShares * subPriceP) + feesP;

  const trade = await executeInTransaction(
    async (session) => {
      const avail = await getAvailableRightsSummary(userId, data.broker, underlying, session);
      if (data.rightsUnits > avail.remainingRights + 1e-6) {
        throw new BadRequestError(
          `Insufficient rights balance to exercise. Available: ${avail.remainingRights}, Requested: ${data.rightsUnits}`
        );
      }

      const doc = new Trade({
        user: userId,
        date: new Date(data.date),
        broker: data.broker,
        stockCode: underlying,
        underlyingStockCode: underlying,
        type: 'RightsExercise',
        rightsUnits: data.rightsUnits,
        shares: newShares,
        price: fromPiastres(subPriceP),
        priceInPiastres: subPriceP,
        subscriptionPrice: fromPiastres(subPriceP),
        subscriptionPriceInPiastres: subPriceP,
        fees: fromPiastres(feesP),
        feesInPiastres: feesP,
        totalValue: fromPiastres(totalP),
        totalValueInPiastres: totalP,
      });
      await doc.save({ session });
      if (completeIdempotency) {
        await completeIdempotency(session, 201, doc);
      }
      return doc;
    },
    { userId, acquireLedgerLock: false }
  );

  invalidatePortfolioCache(userId);
  return trade;
}

/**
 * 5. Expire unexercised rights worthless (0 P&L audit for granted; realized loss for purchased).
 */
async function expireRights({ userId, data, canModify, completeIdempotency = null }) {
  if (!canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const underlying = data.underlyingStockCode.toUpperCase().trim();
  const rightsTicker = data.rightsTicker.toUpperCase().trim();

  const trade = await executeInTransaction(
    async (session) => {
      const avail = await getAvailableRightsSummary(userId, data.broker, underlying, session);
      if (data.rightsUnits > avail.remainingRights + 1e-6) {
        throw new BadRequestError(
          `Insufficient rights balance to expire. Available: ${avail.remainingRights}, Requested: ${data.rightsUnits}`
        );
      }

      const doc = new Trade({
        user: userId,
        date: new Date(data.date),
        broker: data.broker,
        stockCode: rightsTicker,
        underlyingStockCode: underlying,
        type: 'RightsExpire',
        rightsUnits: data.rightsUnits,
        shares: data.rightsUnits,
        price: 0,
        priceInPiastres: 0,
        fees: 0,
        feesInPiastres: 0,
        totalValue: 0,
        totalValueInPiastres: 0,
      });
      await doc.save({ session });
      if (completeIdempotency) {
        await completeIdempotency(session, 201, doc);
      }
      return doc;
    },
    { userId, acquireLedgerLock: false }
  );

  invalidatePortfolioCache(userId);
  return trade;
}

/**
 * 6. List rights positions & summaries grouped by (broker, underlyingStockCode).
 */
async function getRightsPositions({ userId, broker = null, underlyingStockCode = null }) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const match = { user: userObjectId, deletedAt: null };
  if (broker) match.broker = broker;

  const allTrades = await Trade.find(match).sort({ date: 1, _id: 1 }).lean();

  const caMatch = { user: userObjectId, type: 'rights_issue', deletedAt: null };
  if (broker) caMatch.broker = broker;
  if (underlyingStockCode) caMatch.stockCode = underlyingStockCode.toUpperCase().trim();
  const rightsActions = await CorporateAction.find(caMatch).sort({ effectiveDate: -1, _id: -1 }).lean();
  const latestActionByGroup = new Map();
  for (const act of rightsActions) {
    const key = `${act.broker}::${(act.stockCode || '').toUpperCase().trim()}`;
    if (!latestActionByGroup.has(key)) {
      latestActionByGroup.set(key, act);
    }
  }

  // Identify (broker, underlyingStockCode) groups that have at least one rights trade
  const groupsWithRights = new Set();
  const rightsTickerByGroup = new Map();
  const tradesByGroup = new Map();

  for (const t of allTrades) {
    const groupSymbol = (t.underlyingStockCode || t.stockCode || '').toUpperCase().trim();
    if (!groupSymbol) continue;
    if (underlyingStockCode && groupSymbol !== underlyingStockCode.toUpperCase().trim()) continue;

    const key = `${t.broker}::${groupSymbol}`;
    if (!tradesByGroup.has(key)) {
      tradesByGroup.set(key, { broker: t.broker, underlyingStockCode: groupSymbol, trades: [] });
    }
    tradesByGroup.get(key).trades.push(t);

    if (RIGHTS_TRADE_TYPES.includes(t.type)) {
      groupsWithRights.add(key);
      if (t.type !== 'RightsExercise' && t.stockCode) {
        rightsTickerByGroup.set(key, t.stockCode);
      }
    }
  }

  const positions = [];
  for (const key of groupsWithRights) {
    const group = tradesByGroup.get(key);
    const costRes = calculateCostBasis(group.trades, 'fifo');
    const latestAction = latestActionByGroup.get(key) || null;

    let grantedRights = 0;
    let purchasedRights = 0;
    let soldRights = 0;
    let exercisedRights = 0;
    let expiredRights = 0;
    let fallbackSubPrice = 0;

    for (const t of group.trades) {
      const u = Number(t.rightsUnits || t.shares || 0);
      if (t.type === 'RightsGrant') {
        grantedRights += u;
        if (typeof t.subscriptionPrice === 'number') fallbackSubPrice = t.subscriptionPrice;
      } else if (t.type === 'RightsBuy') {
        purchasedRights += u;
      } else if (t.type === 'RightsSell') {
        soldRights += u;
      } else if (t.type === 'RightsExercise') {
        exercisedRights += u;
      } else if (t.type === 'RightsExpire') {
        expiredRights += u;
      }
    }

    const subscriptionPrice =
      latestAction && typeof latestAction.subscriptionPrice === 'number'
        ? latestAction.subscriptionPrice
        : fallbackSubPrice;
    const subscriptionFees =
      latestAction && typeof latestAction.subscriptionFees === 'number' ? latestAction.subscriptionFees : 0;

    positions.push({
      broker: group.broker,
      underlyingStockCode: group.underlyingStockCode,
      rightsTicker: latestAction?.rightsTicker || rightsTickerByGroup.get(key) || `${group.underlyingStockCode}_R1`,
      underlyingCurrentShares: costRes.currentShares,
      underlyingRemainingCostBasis: costRes.remainingCostBasis,
      grantRatio: latestAction?.ratio ?? null,
      subscriptionPrice,
      subscriptionFees,
      grantedRights,
      purchasedRights,
      soldRights,
      exercisedRights,
      expiredRights,
      ...costRes.rightsSummary,
    });
  }

  return positions;
}

module.exports = {
  grantRights,
  buyRights,
  sellRights,
  exerciseRights,
  expireRights,
  getRightsPositions,
};
