// backend/services/fractionalRealEstateService.js
const mongoose = require('mongoose');
const FractionalProperty = require('../models/FractionalProperty');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { executeInTransaction } = require('../utils/ledgerHelpers');
const {
  createExpenditureFromFractionalEvent,
  reverseIncomeExpenditure,
} = require('../utils/incomeBridge');
const {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
} = require('../utils/errors');
const { logger } = require('../utils/logger');

const CADENCE_MONTHS = {
  monthly: 1,
  quarterly: 3,
  semi_annual: 6,
  annual: 12,
};

function assertCanModify(canModify) {
  if (!canModify) {
    throw new ForbiddenError('View-only accounts cannot modify fractional real estate positions');
  }
}

function clearPortfolioCache(userId) {
  try {
    const { invalidatePortfolioCache } = require('../utils/portfolioService');
    if (typeof invalidatePortfolioCache === 'function') {
      invalidatePortfolioCache(userId);
    }
  } catch (_err) {
    // Ignore if portfolioService unavailable in isolated unit test
  }
}

/**
 * Adds `months` to a UTC date with end-of-month clamping (e.g., Jan 31 + 1m -> Feb 28/29).
 */
function addMonthsUtcClamped(baseDate, monthsToAdd) {
  const d = new Date(baseDate);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + monthsToAdd;
  const day = d.getUTCDate();
  const targetYear = year + Math.floor(month / 12);
  const targetMonth = ((month % 12) + 12) % 12;
  const lastDayOfMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfMonth);
  return new Date(Date.UTC(targetYear, targetMonth, clampedDay, 12, 0, 0));
}

function generateInstallmentSchedule({ count, amountInPiastres, firstDueDate, cadence = 'monthly' }) {
  const stepMonths = CADENCE_MONTHS[cadence] || 3;
  const amount = fromPiastres(amountInPiastres);
  const items = [];
  for (let i = 0; i < count; i += 1) {
    items.push({
      _id: new mongoose.Types.ObjectId(),
      dueDate: addMonthsUtcClamped(firstDueDate, i * stepMonths),
      amount,
      amountInPiastres,
      status: 'pending',
      paidDate: null,
      note: `Installment #${i + 1}`,
      linkedExpenditureId: null,
    });
  }
  return items;
}

/**
 * Pure integer-piastre metrics calculator for a FractionalProperty document.
 */
function computeFractionalMetrics(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const totalShares = Number(obj.totalShares || 0);
  const exits = Array.isArray(obj.exits) ? obj.exits : [];
  const rentals = Array.isArray(obj.rentalPayouts) ? obj.rentalPayouts : [];
  const installments = Array.isArray(obj.installments) ? obj.installments : [];

  const sharesSold = Number(
    exits.reduce((sum, ex) => sum + Number(ex.sharesSold || 0), 0).toFixed(6)
  );
  const remainingShares = Math.max(0, Number((totalShares - sharesSold).toFixed(6)));

  const totalContractP = Number(obj.totalContractPriceInPiastres || 0);
  const currentUnitP = Number(obj.currentUnitPriceInPiastres || 0);
  const isInstallment = obj.fundingType === 'installment';

  const paidInstallmentsP = installments
    .filter((inst) => inst.status === 'paid')
    .reduce((sum, inst) => sum + Number(inst.amountInPiastres || 0), 0);
  const pendingInstallments = installments
    .filter((inst) => inst.status === 'pending')
    .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
  const remainingCommitmentP = pendingInstallments.reduce(
    (sum, inst) => sum + Number(inst.amountInPiastres || 0),
    0
  );

  const paidToDateP = isInstallment
    ? Number(obj.downPaymentInPiastres || 0) + paidInstallmentsP
    : totalContractP;

  const priorExitCostBasisP = exits.reduce((sum, ex) => sum + Number(ex.costBasisInPiastres || 0), 0);
  const activeCostBasisP =
    remainingShares <= 0 ? 0 : Math.max(0, paidToDateP - priorExitCostBasisP);

  const estimatedMarketValueP =
    remainingShares <= 0 ? 0 : Math.round(remainingShares * currentUnitP);

  // Conservative Net Worth contribution per PRD §2.1:
  // - SAFE & Nawy fully_funded -> active market valuation
  // - Nawy installment -> Paid Capital Only until delivery/resale (0 when exited)
  const netWorthEquityP =
    remainingShares <= 0
      ? 0
      : isInstallment
        ? paidToDateP
        : estimatedMarketValueP;

  const informationalAppreciationP =
    remainingShares <= 0 ? 0 : estimatedMarketValueP - totalContractP;

  const cumulativeNetRentP = rentals.reduce(
    (sum, r) => sum + Number(r.netPayoutInPiastres || 0),
    0
  );
  const realizedPnLP = exits.reduce((sum, ex) => sum + Number(ex.realizedPnLInPiastres || 0), 0);
  const unrealizedGainP =
    remainingShares <= 0 || isInstallment ? 0 : estimatedMarketValueP - activeCostBasisP;

  const totalReturnP = cumulativeNetRentP + realizedPnLP + unrealizedGainP;
  const totalReturnPct =
    paidToDateP > 0 ? Number(((totalReturnP / paidToDateP) * 100).toFixed(2)) : 0;

  const nextPendingInstallment =
    pendingInstallments.length > 0
      ? {
          _id: pendingInstallments[0]._id,
          dueDate: pendingInstallments[0].dueDate,
          amount: fromPiastres(pendingInstallments[0].amountInPiastres),
          amountInPiastres: pendingInstallments[0].amountInPiastres,
        }
      : null;

  // SAFE / Fractional whole-property informational & return estimates (never added directly to Net Worth)
  const propTotalShares = Number(obj.propertyTotalShares || 0) > 0 ? Number(obj.propertyTotalShares) : null;
  const propTotalPriceP =
    obj.propertyTotalPriceInPiastres != null && Number(obj.propertyTotalPriceInPiastres) > 0
      ? Number(obj.propertyTotalPriceInPiastres)
      : obj.propertyTotalPrice != null && Number(obj.propertyTotalPrice) > 0
        ? toPiastres(obj.propertyTotalPrice)
        : propTotalShares && obj.unitPurchasePriceInPiastres
          ? Math.round(propTotalShares * Number(obj.unitPurchasePriceInPiastres))
          : null;
  const ownershipPct =
    propTotalShares && remainingShares > 0
      ? Number(((remainingShares / propTotalShares) * 100).toFixed(4))
      : null;

  const estCapIncPct =
    obj.estAnnualCapitalIncreasePct !== null && obj.estAnnualCapitalIncreasePct !== undefined
      ? Number(obj.estAnnualCapitalIncreasePct)
      : null;
  const avgRentRetPct =
    obj.avgAnnualRentalReturnPct !== null && obj.avgAnnualRentalReturnPct !== undefined
      ? Number(obj.avgAnnualRentalReturnPct)
      : null;
  const hasReturnEstimates = estCapIncPct !== null || avgRentRetPct !== null;
  const estAnnualTotalReturnPct = hasReturnEstimates
    ? Number(((estCapIncPct || 0) + (avgRentRetPct || 0)).toFixed(2))
    : null;

  const estAnnualCapitalGainP =
    estCapIncPct !== null && remainingShares > 0
      ? Math.round(estimatedMarketValueP * (estCapIncPct / 100))
      : null;
  const estAnnualRentP =
    avgRentRetPct !== null && remainingShares > 0
      ? Math.round(estimatedMarketValueP * (avgRentRetPct / 100))
      : null;
  const estAnnualTotalReturnP =
    hasReturnEstimates && remainingShares > 0
      ? (estAnnualCapitalGainP || 0) + (estAnnualRentP || 0)
      : null;
  const projected1YearValueP =
    estAnnualCapitalGainP !== null && remainingShares > 0
      ? estimatedMarketValueP + estAnnualCapitalGainP
      : null;

  return {
    ...obj,
    metrics: {
      sharesSold,
      remainingShares,
      paidToDate: fromPiastres(paidToDateP),
      paidToDateInPiastres: paidToDateP,
      remainingCommitment: fromPiastres(remainingCommitmentP),
      remainingCommitmentInPiastres: remainingCommitmentP,
      activeCostBasis: fromPiastres(activeCostBasisP),
      activeCostBasisInPiastres: activeCostBasisP,
      estimatedMarketValue: fromPiastres(estimatedMarketValueP),
      estimatedMarketValueInPiastres: estimatedMarketValueP,
      netWorthEquity: fromPiastres(netWorthEquityP),
      netWorthEquityInPiastres: netWorthEquityP,
      informationalAppreciation: fromPiastres(informationalAppreciationP),
      informationalAppreciationInPiastres: informationalAppreciationP,
      cumulativeNetRent: fromPiastres(cumulativeNetRentP),
      cumulativeNetRentInPiastres: cumulativeNetRentP,
      realizedPnL: fromPiastres(realizedPnLP),
      realizedPnLInPiastres: realizedPnLP,
      unrealizedGain: fromPiastres(unrealizedGainP),
      unrealizedGainInPiastres: unrealizedGainP,
      totalReturn: fromPiastres(totalReturnP),
      totalReturnInPiastres: totalReturnP,
      totalReturnPct,
      pendingInstallmentCount: pendingInstallments.length,
      nextPendingInstallment,
      propertyTotalPrice: propTotalPriceP !== null ? fromPiastres(propTotalPriceP) : null,
      propertyTotalShares: propTotalShares,
      ownershipPct,
      estAnnualCapitalIncreasePct: estCapIncPct,
      avgAnnualRentalReturnPct: avgRentRetPct,
      estAnnualTotalReturnPct,
      estAnnualCapitalGain: estAnnualCapitalGainP !== null ? fromPiastres(estAnnualCapitalGainP) : null,
      estAnnualRent: estAnnualRentP !== null ? fromPiastres(estAnnualRentP) : null,
      estAnnualTotalReturn: estAnnualTotalReturnP !== null ? fromPiastres(estAnnualTotalReturnP) : null,
      projected1YearValue: projected1YearValueP !== null ? fromPiastres(projected1YearValueP) : null,
    },
  };
}

async function listFractionalProperties(userId, filters = {}) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const query = { user: userObjectId, deletedAt: null };
  if (filters.provider && filters.provider !== 'all') {
    query.provider = filters.provider;
  }
  if (filters.status && filters.status !== 'all') {
    query.status = filters.status;
  }

  const docs = await FractionalProperty.find(query).sort({ purchaseDate: -1, createdAt: -1 }).lean();
  const items = docs.map(computeFractionalMetrics);

  let totalNetWorthEquityP = 0;
  let totalPaidCapitalP = 0;
  let totalRemainingCommitmentP = 0;
  let totalCumulativeRentP = 0;
  let totalRealizedPnLP = 0;

  for (const item of items) {
    totalNetWorthEquityP += item.metrics.netWorthEquityInPiastres;
    totalPaidCapitalP += item.metrics.paidToDateInPiastres;
    totalRemainingCommitmentP += item.metrics.remainingCommitmentInPiastres;
    totalCumulativeRentP += item.metrics.cumulativeNetRentInPiastres;
    totalRealizedPnLP += item.metrics.realizedPnLInPiastres;
  }

  return {
    items,
    summary: {
      count: items.length,
      totalNetWorthEquity: fromPiastres(totalNetWorthEquityP),
      totalNetWorthEquityInPiastres: totalNetWorthEquityP,
      totalPaidCapital: fromPiastres(totalPaidCapitalP),
      totalPaidCapitalInPiastres: totalPaidCapitalP,
      totalRemainingCommitment: fromPiastres(totalRemainingCommitmentP),
      totalRemainingCommitmentInPiastres: totalRemainingCommitmentP,
      totalCumulativeRent: fromPiastres(totalCumulativeRentP),
      totalCumulativeRentInPiastres: totalCumulativeRentP,
      totalRealizedPnL: fromPiastres(totalRealizedPnLP),
      totalRealizedPnLInPiastres: totalRealizedPnLP,
    },
  };
}

async function getFractionalPropertyById(userId, id) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const doc = await FractionalProperty.findOne({ _id: id, user: userObjectId, deletedAt: null }).lean();
  if (!doc) {
    throw new NotFoundError('Fractional real estate position not found');
  }
  return computeFractionalMetrics(doc);
}

async function createFractionalProperty({ userId, data, canModify, onBeforeCommit = null }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const isNawy = data.provider === 'Nawy_Shares';
  const fundingType = isNawy ? 'installment' : 'fully_funded';
  const investmentOption = isNawy ? 'off_plan' : (data.investmentOption || 'rented');
  const unitPurchaseP = toPiastres(data.unitPurchasePrice);
  const currentUnitP = toPiastres(data.currentUnitPrice ?? data.unitPurchasePrice);
  const totalContractP = data.totalContractPrice
    ? toPiastres(data.totalContractPrice)
    : Math.round(data.totalShares * unitPurchaseP);

  const downPaymentP =
    fundingType === 'installment' ? toPiastres(data.downPayment || 0) : totalContractP;

  const installments =
    fundingType === 'installment'
      ? generateInstallmentSchedule({
          count: data.installmentCount,
          amountInPiastres: toPiastres(data.installmentAmount),
          firstDueDate: data.firstInstallmentDate,
          cadence: data.cadence || 'monthly',
        })
      : [];

  const initialOutflowP = fundingType === 'installment' ? downPaymentP : totalContractP;
  const shouldSync = Boolean(data.syncToLedger) && initialOutflowP > 0;
  const paymentMethod = data.paymentMethod || 'Bank';

  const created = await executeInTransaction(
    async (session) => {
      const doc = new FractionalProperty({
        user: userObjectId,
        provider: data.provider,
        fundingType,
        investmentOption,
        propertyName: data.propertyName,
        developer: data.developer || '',
        location: data.location || '',
        totalShares: data.totalShares,
        unitPurchasePrice: fromPiastres(unitPurchaseP),
        unitPurchasePriceInPiastres: unitPurchaseP,
        currentUnitPrice: fromPiastres(currentUnitP),
        currentUnitPriceInPiastres: currentUnitP,
        propertyTotalPrice:
          data.propertyTotalPrice != null ? fromPiastres(toPiastres(data.propertyTotalPrice)) : null,
        propertyTotalPriceInPiastres:
          data.propertyTotalPrice != null ? toPiastres(data.propertyTotalPrice) : null,
        propertyTotalShares:
          data.propertyTotalShares != null ? Number(data.propertyTotalShares) : null,
        estAnnualCapitalIncreasePct:
          data.estAnnualCapitalIncreasePct != null ? Number(data.estAnnualCapitalIncreasePct) : null,
        avgAnnualRentalReturnPct:
          data.avgAnnualRentalReturnPct != null ? Number(data.avgAnnualRentalReturnPct) : null,
        purchaseDate: new Date(data.purchaseDate),
        downPayment: fromPiastres(downPaymentP),
        downPaymentInPiastres: downPaymentP,
        totalContractPrice: fromPiastres(totalContractP),
        totalContractPriceInPiastres: totalContractP,
        installments,
        status: 'active',
        notes: data.notes || '',
      });
      await doc.save({ session });

      if (shouldSync) {
        const label = fundingType === 'installment' ? 'Down Payment' : 'Share Purchase';
        const exp = await createExpenditureFromFractionalEvent({
          property: doc,
          amountInPiastres: initialOutflowP,
          date: doc.purchaseDate,
          direction: 'outflow',
          category: 'Real Estate',
          description: `${doc.provider.replace(/_/g, ' ')} ${label}: ${doc.propertyName}`,
          paymentMethod,
          userId: userObjectId,
          session,
        });
        if (exp) {
          doc.linkedInitialExpenditureId = exp._id;
          await doc.save({ session });
        }
      }

      const serialized = computeFractionalMetrics(doc);
      if (onBeforeCommit) {
        await onBeforeCommit(session, serialized);
      }
      return serialized;
    },
    { userId: userObjectId, acquireLedgerLock: shouldSync }
  );

  clearPortfolioCache(userId);
  logger.info(
    { propertyId: created._id.toString(), provider: created.provider, fundingType },
    'Created fractional real estate position'
  );
  return created;
}

async function updateFractionalProperty({ userId, id, data, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const doc = await FractionalProperty.findOne({ _id: id, user: userObjectId, deletedAt: null });
  if (!doc) {
    throw new NotFoundError('Fractional real estate position not found');
  }

  if (data.propertyName !== undefined) doc.propertyName = data.propertyName;
  if (data.developer !== undefined) doc.developer = data.developer;
  if (data.location !== undefined) doc.location = data.location;
  if (data.notes !== undefined) doc.notes = data.notes;
  if (data.investmentOption !== undefined && doc.provider === 'SAFE_Madinet_Masr') {
    doc.investmentOption = data.investmentOption;
  }
  if (data.purchaseDate !== undefined) {
    doc.purchaseDate = new Date(data.purchaseDate);
  }
  let sharesOrUnitPriceChanged = false;
  if (data.totalShares !== undefined) {
    const exits = Array.isArray(doc.exits) ? doc.exits : [];
    const sharesSold = Number(
      exits.reduce((sum, ex) => sum + Number(ex.sharesSold || 0), 0).toFixed(6)
    );
    if (Number(data.totalShares) < sharesSold) {
      throw new BadRequestError(
        `Total shares (${data.totalShares}) cannot be less than shares already sold (${sharesSold})`
      );
    }
    doc.totalShares = Number(data.totalShares);
    sharesOrUnitPriceChanged = true;
  }
  if (data.unitPurchasePrice !== undefined) {
    const purchaseP = toPiastres(data.unitPurchasePrice);
    doc.unitPurchasePriceInPiastres = purchaseP;
    doc.unitPurchasePrice = fromPiastres(purchaseP);
    sharesOrUnitPriceChanged = true;
  }
  if (sharesOrUnitPriceChanged && doc.fundingType === 'fully_funded') {
    const newContractP = Math.round(doc.totalShares * doc.unitPurchasePriceInPiastres);
    doc.totalContractPriceInPiastres = newContractP;
    doc.totalContractPrice = fromPiastres(newContractP);
    doc.downPaymentInPiastres = newContractP;
    doc.downPayment = fromPiastres(newContractP);
  }
  if (data.currentUnitPrice !== undefined) {
    const unitP = toPiastres(data.currentUnitPrice);
    doc.currentUnitPriceInPiastres = unitP;
    doc.currentUnitPrice = fromPiastres(unitP);
  }
  if (data.propertyTotalPrice !== undefined) {
    if (data.propertyTotalPrice === null) {
      doc.propertyTotalPrice = null;
      doc.propertyTotalPriceInPiastres = null;
    } else {
      const propP = toPiastres(data.propertyTotalPrice);
      doc.propertyTotalPriceInPiastres = propP;
      doc.propertyTotalPrice = fromPiastres(propP);
    }
  }
  if (data.propertyTotalShares !== undefined) {
    doc.propertyTotalShares = data.propertyTotalShares === null ? null : Number(data.propertyTotalShares);
  }
  if (data.estAnnualCapitalIncreasePct !== undefined) {
    doc.estAnnualCapitalIncreasePct =
      data.estAnnualCapitalIncreasePct === null ? null : Number(data.estAnnualCapitalIncreasePct);
  }
  if (data.avgAnnualRentalReturnPct !== undefined) {
    doc.avgAnnualRentalReturnPct =
      data.avgAnnualRentalReturnPct === null ? null : Number(data.avgAnnualRentalReturnPct);
  }

  await doc.save();
  clearPortfolioCache(userId);
  return computeFractionalMetrics(doc);
}

async function addRentalPayout({ userId, id, data, canModify, onBeforeCommit = null }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const grossP = toPiastres(data.grossAmount);
  const feesP = toPiastres(data.fees || 0);
  const taxP = toPiastres(data.tax || 0);
  const netP = grossP - feesP - taxP;
  if (netP < 0) {
    throw new BadRequestError('Fees plus tax cannot exceed gross rental amount');
  }

  const shouldSync = Boolean(data.syncToLedger) && netP > 0;
  const paymentMethod = data.paymentMethod || 'Bank';

  return executeInTransaction(
    async (session) => {
      const doc = await FractionalProperty.findOne({
        _id: id,
        user: userObjectId,
        deletedAt: null,
      }).session(session);
      if (!doc) {
        throw new NotFoundError('Fractional real estate position not found');
      }
      if (doc.provider !== 'SAFE_Madinet_Masr' || doc.investmentOption === 'off_plan') {
        throw new BadRequestError('Rental payouts are only supported on SAFE Rented Property positions');
      }

      const rentalId = new mongoose.Types.ObjectId();
      doc.rentalPayouts.push({
        _id: rentalId,
        date: new Date(data.date),
        grossAmount: fromPiastres(grossP),
        grossAmountInPiastres: grossP,
        fees: fromPiastres(feesP),
        feesInPiastres: feesP,
        tax: fromPiastres(taxP),
        taxInPiastres: taxP,
        netPayout: fromPiastres(netP),
        netPayoutInPiastres: netP,
        note: data.note || '',
        linkedExpenditureId: null,
      });

      const pushed = doc.rentalPayouts[doc.rentalPayouts.length - 1];
      if (shouldSync) {
        const exp = await createExpenditureFromFractionalEvent({
          property: doc,
          eventId: rentalId,
          amountInPiastres: netP,
          date: pushed.date,
          direction: 'inflow',
          category: 'Rental Income',
          description: `SAFE Rental Payout: ${doc.propertyName}`,
          paymentMethod,
          userId: userObjectId,
          session,
        });
        if (exp) {
          pushed.linkedExpenditureId = exp._id;
        }
      }

      await doc.save({ session });
      const serialized = computeFractionalMetrics(doc);
      if (onBeforeCommit) {
        await onBeforeCommit(session, serialized);
      }
      return serialized;
    },
    { userId: userObjectId, acquireLedgerLock: shouldSync }
  ).then((res) => {
    clearPortfolioCache(userId);
    return res;
  });
}

async function deleteRentalPayout({ userId, id, rentalId, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  return executeInTransaction(
    async (session) => {
      const doc = await FractionalProperty.findOne({
        _id: id,
        user: userObjectId,
        deletedAt: null,
      }).session(session);
      if (!doc) {
        throw new NotFoundError('Fractional real estate position not found');
      }

      const target = doc.rentalPayouts.find((r) => r._id.toString() === rentalId.toString());
      if (!target) {
        throw new NotFoundError('Rental payout not found');
      }

      if (target.linkedExpenditureId) {
        await reverseIncomeExpenditure(target.linkedExpenditureId, userObjectId, session);
      }

      doc.rentalPayouts = doc.rentalPayouts.filter((r) => r._id.toString() !== rentalId.toString());
      await doc.save({ session });
      return computeFractionalMetrics(doc);
    },
    { userId: userObjectId, acquireLedgerLock: true }
  ).then((res) => {
    clearPortfolioCache(userId);
    return res;
  });
}

async function payInstallment({ userId, id, installmentId, data = {}, canModify, onBeforeCommit = null }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const shouldSync = Boolean(data.syncToLedger);
  const paymentMethod = data.paymentMethod || 'Bank';

  return executeInTransaction(
    async (session) => {
      const doc = await FractionalProperty.findOne({
        _id: id,
        user: userObjectId,
        deletedAt: null,
      }).session(session);
      if (!doc) {
        throw new NotFoundError('Fractional real estate position not found');
      }

      const inst = doc.installments.find((i) => i._id.toString() === installmentId.toString());
      if (!inst) {
        throw new NotFoundError('Installment not found');
      }
      if (inst.status !== 'pending') {
        throw new ConflictError(`Installment is already ${inst.status}`);
      }

      inst.status = 'paid';
      inst.paidDate = data.paidDate ? new Date(data.paidDate) : new Date();
      if (data.note !== undefined) inst.note = data.note;

      if (shouldSync && inst.amountInPiastres > 0) {
        const exp = await createExpenditureFromFractionalEvent({
          property: doc,
          eventId: inst._id,
          amountInPiastres: inst.amountInPiastres,
          date: inst.paidDate,
          direction: 'outflow',
          category: 'Real Estate',
          description: `Nawy Installment Payment: ${doc.propertyName}`,
          paymentMethod,
          userId: userObjectId,
          session,
        });
        if (exp) {
          inst.linkedExpenditureId = exp._id;
        }
      }

      await doc.save({ session });
      const serialized = computeFractionalMetrics(doc);
      if (onBeforeCommit) {
        await onBeforeCommit(session, serialized);
      }
      return serialized;
    },
    { userId: userObjectId, acquireLedgerLock: shouldSync }
  ).then((res) => {
    clearPortfolioCache(userId);
    return res;
  });
}

async function updateInstallment({ userId, id, installmentId, data, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const doc = await FractionalProperty.findOne({ _id: id, user: userObjectId, deletedAt: null });
  if (!doc) {
    throw new NotFoundError('Fractional real estate position not found');
  }

  const inst = doc.installments.find((i) => i._id.toString() === installmentId.toString());
  if (!inst) {
    throw new NotFoundError('Installment not found');
  }
  if (inst.status !== 'pending') {
    throw new ConflictError('Only pending installments can be edited');
  }

  if (data.dueDate !== undefined) inst.dueDate = new Date(data.dueDate);
  if (data.amount !== undefined) {
    const amountP = toPiastres(data.amount);
    inst.amountInPiastres = amountP;
    inst.amount = fromPiastres(amountP);
  }
  if (data.note !== undefined) inst.note = data.note;

  await doc.save();
  clearPortfolioCache(userId);
  return computeFractionalMetrics(doc);
}

async function addPurchaseTranche({ userId, id, data, canModify, onBeforeCommit = null }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const shares = Number(data.shares);
  const pricePerShareP = toPiastres(data.pricePerShare);
  const feesP = toPiastres(data.fees || 0);
  const totalCostP = Math.round(shares * pricePerShareP) + feesP;
  const shouldSync = Boolean(data.syncToLedger) && totalCostP > 0;
  const paymentMethod = data.paymentMethod || 'Bank';
  const updateCurrentPrice = data.updateCurrentPrice !== false;

  return executeInTransaction(
    async (session) => {
      const doc = await FractionalProperty.findOne({
        _id: id,
        user: userObjectId,
        deletedAt: null,
      }).session(session);
      if (!doc) {
        throw new NotFoundError('Fractional real estate position not found');
      }
      if (doc.provider !== 'SAFE_Madinet_Masr' || doc.fundingType !== 'fully_funded') {
        throw new BadRequestError('Buying additional share tranches is only supported on SAFE by Madinet Masr positions');
      }

      const purchaseId = new mongoose.Types.ObjectId();
      doc.purchases.push({
        _id: purchaseId,
        date: new Date(data.date),
        shares,
        pricePerShare: fromPiastres(pricePerShareP),
        pricePerShareInPiastres: pricePerShareP,
        fees: fromPiastres(feesP),
        feesInPiastres: feesP,
        totalCost: fromPiastres(totalCostP),
        totalCostInPiastres: totalCostP,
        note: data.note || '',
        linkedExpenditureId: null,
      });

      const pushed = doc.purchases[doc.purchases.length - 1];

      // Update aggregate shares, total contract cost, weighted-average unitPurchasePrice, & status
      doc.totalShares = Number((Number(doc.totalShares || 0) + shares).toFixed(6));
      const newContractP = Number(doc.totalContractPriceInPiastres || 0) + totalCostP;
      doc.totalContractPriceInPiastres = newContractP;
      doc.totalContractPrice = fromPiastres(newContractP);
      doc.downPaymentInPiastres = newContractP;
      doc.downPayment = fromPiastres(newContractP);

      const weightedAvgP = doc.totalShares > 0 ? Math.round(newContractP / doc.totalShares) : pricePerShareP;
      doc.unitPurchasePriceInPiastres = weightedAvgP;
      doc.unitPurchasePrice = fromPiastres(weightedAvgP);

      if (updateCurrentPrice) {
        doc.currentUnitPriceInPiastres = pricePerShareP;
        doc.currentUnitPrice = fromPiastres(pricePerShareP);
      }

      doc.status = (doc.exits || []).length > 0 ? 'partially_exited' : 'active';

      if (shouldSync) {
        const exp = await createExpenditureFromFractionalEvent({
          property: doc,
          eventId: purchaseId,
          amountInPiastres: totalCostP,
          date: pushed.date,
          direction: 'outflow',
          category: 'Real Estate',
          description: `SAFE Additional Shares (${shares}): ${doc.propertyName}`,
          paymentMethod,
          userId: userObjectId,
          session,
        });
        if (exp) {
          pushed.linkedExpenditureId = exp._id;
        }
      }

      await doc.save({ session });
      const serialized = computeFractionalMetrics(doc);
      if (onBeforeCommit) {
        await onBeforeCommit(session, serialized);
      }
      return serialized;
    },
    { userId: userObjectId, acquireLedgerLock: shouldSync }
  ).then((res) => {
    clearPortfolioCache(userId);
    return res;
  });
}

async function deletePurchaseTranche({ userId, id, purchaseId, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  return executeInTransaction(
    async (session) => {
      const doc = await FractionalProperty.findOne({
        _id: id,
        user: userObjectId,
        deletedAt: null,
      }).session(session);
      if (!doc) {
        throw new NotFoundError('Fractional real estate position not found');
      }

      const target = (doc.purchases || []).find((p) => p._id.toString() === purchaseId.toString());
      if (!target) {
        throw new NotFoundError('Purchase tranche not found');
      }

      const sharesSold = Number(
        (doc.exits || []).reduce((sum, ex) => sum + Number(ex.sharesSold || 0), 0).toFixed(6)
      );
      const newTotalShares = Number((Number(doc.totalShares || 0) - Number(target.shares || 0)).toFixed(6));
      if (newTotalShares < sharesSold - 1e-6 || newTotalShares <= 0) {
        throw new BadRequestError(
          `Cannot delete this tranche; remaining total shares (${newTotalShares}) would be below shares already sold (${sharesSold})`
        );
      }

      if (target.linkedExpenditureId) {
        await reverseIncomeExpenditure(target.linkedExpenditureId, userObjectId, session);
      }

      doc.purchases = doc.purchases.filter((p) => p._id.toString() !== purchaseId.toString());
      doc.totalShares = newTotalShares;
      const newContractP = Math.max(
        0,
        Number(doc.totalContractPriceInPiastres || 0) - Number(target.totalCostInPiastres || 0)
      );
      doc.totalContractPriceInPiastres = newContractP;
      doc.totalContractPrice = fromPiastres(newContractP);
      doc.downPaymentInPiastres = newContractP;
      doc.downPayment = fromPiastres(newContractP);

      const weightedAvgP = newTotalShares > 0 ? Math.round(newContractP / newTotalShares) : 0;
      doc.unitPurchasePriceInPiastres = weightedAvgP;
      doc.unitPurchasePrice = fromPiastres(weightedAvgP);

      const remainingShares = Math.max(0, Number((newTotalShares - sharesSold).toFixed(6)));
      doc.status = remainingShares <= 0 ? 'exited' : (doc.exits || []).length > 0 ? 'partially_exited' : 'active';

      await doc.save({ session });
      return computeFractionalMetrics(doc);
    },
    { userId: userObjectId, acquireLedgerLock: true }
  ).then((res) => {
    clearPortfolioCache(userId);
    return res;
  });
}

async function recordExit({ userId, id, data, canModify, onBeforeCommit = null }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const pricePerShareP =
    data.salePricePerShare !== undefined
      ? toPiastres(data.salePricePerShare)
      : data.sharesSold > 0
        ? Math.round(toPiastres(data.salePrice) / Number(data.sharesSold))
        : 0;
  const salePriceP =
    data.salePricePerShare !== undefined
      ? Math.round(Number(data.sharesSold) * pricePerShareP)
      : toPiastres(data.salePrice);
  const feesP = toPiastres(data.fees || 0);
  if (feesP > salePriceP) {
    throw new BadRequestError('Exit fees cannot exceed gross sale proceeds');
  }
  const netProceedsP = salePriceP - feesP;
  const shouldSync = Boolean(data.syncToLedger) && netProceedsP > 0;
  const paymentMethod = data.paymentMethod || 'Bank';

  return executeInTransaction(
    async (session) => {
      const doc = await FractionalProperty.findOne({
        _id: id,
        user: userObjectId,
        deletedAt: null,
      }).session(session);
      if (!doc) {
        throw new NotFoundError('Fractional real estate position not found');
      }

      const preMetrics = computeFractionalMetrics(doc).metrics;
      if (preMetrics.remainingShares <= 0) {
        throw new ConflictError('Position has no remaining shares to exit');
      }
      if (data.sharesSold > preMetrics.remainingShares + 1e-6) {
        throw new BadRequestError(
          `Cannot sell ${data.sharesSold} shares; only ${preMetrics.remainingShares} remaining`
        );
      }

      const hasPendingInstallments = doc.installments.some((i) => i.status === 'pending');

      if (data.exitType === 'share_sale' && hasPendingInstallments) {
        throw new BadRequestError(
          'Cannot execute share_sale while installments are pending; use early_resale or pay remaining installments first'
        );
      }

      let costBasisP = 0;
      const isFinalExit = Math.abs(data.sharesSold - preMetrics.remainingShares) < 1e-6;

      if (data.exitType === 'early_resale') {
        if (doc.provider !== 'Nawy_Shares' || doc.fundingType !== 'installment') {
          throw new BadRequestError('early_resale is only available on Nawy Shares installment plans');
        }
        if (!isFinalExit) {
          throw new BadRequestError('early_resale must exit all remaining shares');
        }
        costBasisP = preMetrics.paidToDateInPiastres;
        for (const inst of doc.installments) {
          if (inst.status === 'pending') {
            inst.status = 'cancelled';
          }
        }
      } else {
        // share_sale: Weighted Average Cost from active remaining cost basis (0-piastre drift on final exit)
        costBasisP = isFinalExit
          ? preMetrics.activeCostBasisInPiastres
          : Math.round(preMetrics.activeCostBasisInPiastres * (data.sharesSold / preMetrics.remainingShares));
      }

      const realizedPnLP = netProceedsP - costBasisP;
      const exitId = new mongoose.Types.ObjectId();

      doc.exits.push({
        _id: exitId,
        exitType: data.exitType,
        date: new Date(data.date),
        sharesSold: data.sharesSold,
        pricePerShare: fromPiastres(pricePerShareP),
        pricePerShareInPiastres: pricePerShareP,
        salePrice: fromPiastres(salePriceP),
        salePriceInPiastres: salePriceP,
        fees: fromPiastres(feesP),
        feesInPiastres: feesP,
        netProceeds: fromPiastres(netProceedsP),
        netProceedsInPiastres: netProceedsP,
        costBasis: fromPiastres(costBasisP),
        costBasisInPiastres: costBasisP,
        realizedPnL: fromPiastres(realizedPnLP),
        realizedPnLInPiastres: realizedPnLP,
        note: data.note || '',
        linkedExpenditureId: null,
      });

      const pushed = doc.exits[doc.exits.length - 1];
      doc.status = isFinalExit ? 'exited' : 'partially_exited';

      if (shouldSync) {
        const label = data.exitType === 'early_resale' ? 'Early Resale' : 'Share Sale';
        const exp = await createExpenditureFromFractionalEvent({
          property: doc,
          eventId: exitId,
          amountInPiastres: netProceedsP,
          date: pushed.date,
          direction: 'inflow',
          category: 'Real Estate Sale',
          description: `${doc.provider.replace(/_/g, ' ')} ${label}: ${doc.propertyName}`,
          paymentMethod,
          userId: userObjectId,
          session,
        });
        if (exp) {
          pushed.linkedExpenditureId = exp._id;
        }
      }

      await doc.save({ session });
      const serialized = computeFractionalMetrics(doc);
      if (onBeforeCommit) {
        await onBeforeCommit(session, serialized);
      }
      return serialized;
    },
    { userId: userObjectId, acquireLedgerLock: shouldSync }
  ).then((res) => {
    clearPortfolioCache(userId);
    return res;
  });
}

async function deleteExit({ userId, id, exitId, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  return executeInTransaction(
    async (session) => {
      const doc = await FractionalProperty.findOne({
        _id: id,
        user: userObjectId,
        deletedAt: null,
      }).session(session);
      if (!doc) {
        throw new NotFoundError('Fractional real estate position not found');
      }

      const target = (doc.exits || []).find((ex) => ex._id.toString() === exitId.toString());
      if (!target) {
        throw new NotFoundError('Exit event not found');
      }

      if (target.linkedExpenditureId) {
        await reverseIncomeExpenditure(target.linkedExpenditureId, userObjectId, session);
      }

      doc.exits = doc.exits.filter((ex) => ex._id.toString() !== exitId.toString());
      doc.status = doc.exits.length > 0 ? 'partially_exited' : 'active';

      await doc.save({ session });
      return computeFractionalMetrics(doc);
    },
    { userId: userObjectId, acquireLedgerLock: true }
  ).then((res) => {
    clearPortfolioCache(userId);
    return res;
  });
}

async function deleteFractionalProperty({ userId, id, canModify }) {
  assertCanModify(canModify);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  await executeInTransaction(
    async (session) => {
      const doc = await FractionalProperty.findOne({
        _id: id,
        user: userObjectId,
        deletedAt: null,
      }).session(session);
      if (!doc) {
        throw new NotFoundError('Fractional real estate position not found');
      }

      const linkedIds = [];
      if (doc.linkedInitialExpenditureId) linkedIds.push(doc.linkedInitialExpenditureId);
      for (const inst of doc.installments || []) {
        if (inst.linkedExpenditureId) linkedIds.push(inst.linkedExpenditureId);
      }
      for (const r of doc.rentalPayouts || []) {
        if (r.linkedExpenditureId) linkedIds.push(r.linkedExpenditureId);
      }
      for (const p of doc.purchases || []) {
        if (p.linkedExpenditureId) linkedIds.push(p.linkedExpenditureId);
      }
      for (const ex of doc.exits || []) {
        if (ex.linkedExpenditureId) linkedIds.push(ex.linkedExpenditureId);
      }

      for (const expId of linkedIds) {
        await reverseIncomeExpenditure(expId, userObjectId, session);
      }

      await doc.softDelete(session);
    },
    { userId: userObjectId, acquireLedgerLock: true }
  );

  clearPortfolioCache(userId);
  logger.info({ propertyId: id }, 'Soft-deleted fractional real estate position');
  return { id, deleted: true };
}

module.exports = {
  generateInstallmentSchedule,
  computeFractionalMetrics,
  listFractionalProperties,
  getFractionalPropertyById,
  createFractionalProperty,
  updateFractionalProperty,
  addRentalPayout,
  deleteRentalPayout,
  addPurchaseTranche,
  deletePurchaseTranche,
  payInstallment,
  updateInstallment,
  recordExit,
  deleteExit,
  deleteFractionalProperty,
};
