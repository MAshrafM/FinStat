// backend/services/creditCardService.js
const CreditCard = require('../models/CreditCard');
const CardTransaction = require('../models/CardTransaction');
const CardPayment = require('../models/CardPayment');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { getStatementPeriod } = require('../utils/statementCycle');
const { withSession } = require('../utils/ledgerHelpers');
const { syncCardPaymentExpenditure } = require('../utils/cardPaymentBridge');
const { NotFoundError, BadRequestError } = require('../utils/errors');

/**
 * Returns unified UTC-clamped statement cycle boundaries for a credit card (AUD2-FUNC-014).
 */
function getCardCycleBoundary(card, now = new Date()) {
  const period = getStatementPeriod(card, now);
  return {
    cycleStart: period.startDate,
    cycleEnd: period.endDate,
    dueDate: period.dueDate,
    period,
  };
}

/**
 * Pure read-only predicate checking whether an installment's cyclePaidInPiastres
 * belongs to an earlier billing cycle (AUD2-BE-002).
 */
function needsCycleReset(transaction, cycleStart) {
  if (!transaction || transaction.type !== 'Installment') return false;
  const cyclePaidInPiastres = transaction.installmentDetails?.cyclePaidInPiastres || 0;
  if (cyclePaidInPiastres <= 0) return false;
  const lastReset = transaction.installmentDetails?.lastCycleReset;
  if (lastReset) {
    return new Date(lastReset) < cycleStart;
  }
  const activityDate = transaction.updatedAt || transaction.date;
  return Boolean(activityDate && new Date(activityDate) < cycleStart);
}

/**
 * Derives a transaction's total and paid amounts in integer piastres with float fallback.
 */
function getTxPiastres(tx) {
  const totalInPiastres =
    tx.amountInPiastres !== undefined && tx.amountInPiastres !== null && tx.amountInPiastres !== 0
      ? tx.amountInPiastres
      : toPiastres(tx.amount || 0);
  const paidInPiastres =
    tx.paidAmountInPiastres !== undefined && tx.paidAmountInPiastres !== null && tx.paidAmountInPiastres !== 0
      ? tx.paidAmountInPiastres
      : toPiastres(tx.paidAmount || 0);
  return { totalInPiastres, paidInPiastres };
}

/**
 * Applies an integer-piastre payment allocation to a single CardTransaction inside a session (AUD2-FUNC-005, AUD2-TX-008).
 */
async function applyAllocationToTransaction(tx, allocPiastres, cycleStart, session = null) {
  if (!tx || allocPiastres <= 0) return null;

  const { totalInPiastres, paidInPiastres } = getTxPiastres(tx);
  const remainingInPiastres = Math.max(0, totalInPiastres - paidInPiastres);
  const applied = Math.min(allocPiastres, remainingInPiastres);
  if (applied <= 0) return null;

  const newPaidInPiastres = paidInPiastres + applied;
  tx.amountInPiastres = totalInPiastres;
  tx.paidAmountInPiastres = newPaidInPiastres;
  tx.paidAmount = fromPiastres(newPaidInPiastres);
  tx.status = newPaidInPiastres >= totalInPiastres ? 'Paid' : (newPaidInPiastres > 0 ? 'Partial' : 'Due');

  let cyclePaidDeltaInPiastres = 0;
  if (tx.type === 'Installment') {
    tx.installmentDetails = tx.installmentDetails || {};
    const baseCyclePaid = needsCycleReset(tx, cycleStart)
      ? 0
      : (tx.installmentDetails.cyclePaidInPiastres || 0);
    tx.installmentDetails.cyclePaidInPiastres = baseCyclePaid + applied;
    tx.installmentDetails.lastCycleReset = cycleStart;
    cyclePaidDeltaInPiastres = applied;
  }

  await tx.save(session ? { session } : undefined);

  return {
    transaction: tx._id,
    amountInPiastres: applied,
    cyclePaidDeltaInPiastres,
  };
}

/**
 * Reverses all transaction allocations recorded on a CardPayment (AUD2-FUNC-005).
 */
async function reversePaymentAllocations(payment, userId, session = null) {
  const allocations = Array.isArray(payment?.allocations) ? payment.allocations : [];
  for (const alloc of allocations) {
    if (!alloc?.transaction || !alloc.amountInPiastres) continue;
    const tx = await withSession(
      CardTransaction.findOne({ _id: alloc.transaction, user: userId, deletedAt: null }),
      session
    );
    if (!tx) continue;

    const { totalInPiastres, paidInPiastres } = getTxPiastres(tx);
    const newPaidInPiastres = Math.max(0, paidInPiastres - alloc.amountInPiastres);
    tx.amountInPiastres = totalInPiastres;
    tx.paidAmountInPiastres = newPaidInPiastres;
    tx.paidAmount = fromPiastres(newPaidInPiastres);
    tx.status = newPaidInPiastres >= totalInPiastres ? 'Paid' : (newPaidInPiastres > 0 ? 'Partial' : 'Due');

    if (tx.type === 'Installment' && alloc.cyclePaidDeltaInPiastres > 0) {
      tx.installmentDetails = tx.installmentDetails || {};
      const currentCyclePaid = tx.installmentDetails.cyclePaidInPiastres || 0;
      tx.installmentDetails.cyclePaidInPiastres = Math.max(0, currentCyclePaid - alloc.cyclePaidDeltaInPiastres);
    }

    await tx.save(session ? { session } : undefined);
  }
}

/**
 * Allocates a payment amount (in integer piastres) FIFO across oldest active Due/Partial transactions (AUD2-FUNC-005).
 */
async function allocatePaymentFifo(card, paymentPiastres, userId, cycleStart, session = null) {
  let remaining = Math.max(0, Math.round(Number(paymentPiastres) || 0));
  if (remaining <= 0) return [];

  const candidates = await withSession(
    CardTransaction.find({
      card: card._id,
      user: userId,
      status: { $in: ['Due', 'Partial'] },
      deletedAt: null,
    }).sort({ date: 1, _id: 1 }),
    session
  );

  const allocations = [];
  if (!Array.isArray(candidates)) return allocations;

  for (const tx of candidates) {
    if (remaining <= 0) break;
    const { totalInPiastres, paidInPiastres } = getTxPiastres(tx);
    const txRemaining = Math.max(0, totalInPiastres - paidInPiastres);
    if (txRemaining <= 0) continue;

    const toApply = Math.min(remaining, txRemaining);
    const applied = await applyAllocationToTransaction(tx, toApply, cycleStart, session);
    if (applied) {
      allocations.push(applied);
      remaining -= applied.amountInPiastres;
    }
  }

  return allocations;
}

/**
 * Restores a soft-deleted payment's saved allocations directly to their targeted transactions,
 * falling back to FIFO only if allocations are empty or for any unallocated remainder (AUD2-DB-009, AUD2-FUNC-005).
 */
async function restorePaymentAllocations(payment, card, userId, cycleStart, session = null) {
  const totalPiastres = payment.amountInPiastres ?? toPiastres(payment.amount);
  const savedAllocs = Array.isArray(payment.allocations) ? payment.allocations : [];
  const newAllocations = [];
  let remaining = totalPiastres;

  for (const alloc of savedAllocs) {
    if (remaining <= 0) break;
    if (!alloc?.transaction || !alloc.amountInPiastres) continue;
    const tx = await withSession(
      CardTransaction.findOne({ _id: alloc.transaction, user: userId, deletedAt: null }),
      session
    );
    if (!tx) continue;

    const toApply = Math.min(remaining, alloc.amountInPiastres);
    const applied = await applyAllocationToTransaction(tx, toApply, cycleStart, session);
    if (applied) {
      newAllocations.push(applied);
      remaining -= applied.amountInPiastres;
    }
  }

  if (remaining > 0 && savedAllocs.length === 0) {
    const fifoAllocs = await allocatePaymentFifo(card, remaining, userId, cycleStart, session);
    newAllocations.push(...fifoAllocs);
  }

  payment.allocations = newAllocations;
  return newAllocations;
}

/**
 * Atomically updates a CardPayment, reversing old allocations, re-allocating (preserving single-target
 * allocations and rejecting overpayments with 400), and syncing the linked Expenditure (AUD2-FUNC-005).
 */
async function updateCardPayment({ paymentId, userId, updateData, session = null }) {
  const payment = await withSession(
    CardPayment.findOne({ _id: paymentId, user: userId, deletedAt: null }),
    session
  );
  if (!payment) {
    throw new NotFoundError('Payment log not found');
  }

  const card = await withSession(
    CreditCard.findOne({ _id: payment.card, user: userId, deletedAt: null }),
    session
  );
  if (!card) {
    throw new NotFoundError('Card not found');
  }

  const prevAllocations = Array.isArray(payment.allocations)
    ? payment.allocations.map((a) => ({
        transaction: a.transaction,
        amountInPiastres: a.amountInPiastres,
        cyclePaidDeltaInPiastres: a.cyclePaidDeltaInPiastres,
      }))
    : [];

  // 1. Reverse previous allocations
  await reversePaymentAllocations(payment, userId, session);

  // 2. Apply updated payment fields
  if (updateData.amount !== undefined) {
    const newPiastres = toPiastres(updateData.amount);
    payment.amountInPiastres = newPiastres;
    payment.amount = fromPiastres(newPiastres);
  }
  if (updateData.date !== undefined) {
    payment.date = new Date(updateData.date);
  }
  if (updateData.paymentSource !== undefined) {
    payment.paymentSource = updateData.paymentSource;
  }

  const targetPiastres = payment.amountInPiastres ?? toPiastres(payment.amount);
  const { cycleStart } = getCardCycleBoundary(card, payment.date || new Date());

  // 3. Re-allocate: preserve single-target allocation when applicable, otherwise FIFO
  let newAllocations = [];
  if (prevAllocations.length === 1) {
    const targetTx = await withSession(
      CardTransaction.findOne({ _id: prevAllocations[0].transaction, user: userId, deletedAt: null }),
      session
    );
    if (targetTx) {
      const { totalInPiastres, paidInPiastres } = getTxPiastres(targetTx);
      const txRemaining = Math.max(0, totalInPiastres - paidInPiastres);
      if (targetPiastres > txRemaining) {
        throw new BadRequestError(
          `Updated payment amount (${fromPiastres(targetPiastres)} EGP) exceeds remaining transaction balance (${fromPiastres(txRemaining)} EGP)`
        );
      }
      const applied = await applyAllocationToTransaction(targetTx, targetPiastres, cycleStart, session);
      if (applied) {
        newAllocations = [applied];
      }
    } else {
      newAllocations = await allocatePaymentFifo(card, targetPiastres, userId, cycleStart, session);
    }
  } else {
    newAllocations = await allocatePaymentFifo(card, targetPiastres, userId, cycleStart, session);
  }

  payment.allocations = newAllocations;
  await payment.save(session ? { session } : undefined);

  // 4. Sync linked Expenditure if present
  if (payment.linkedExpenditureId) {
    await syncCardPaymentExpenditure(payment, card, userId, session);
  }

  return payment;
}

/**
 * Pure computation of unified UTC statement summary for a single CreditCard from its active transactions.
 */
function computeCardSummaryFromTransactions(card, activeTransactions, now = new Date()) {
  const { cycleStart, cycleEnd, dueDate } = getCardCycleBoundary(card, now);

  let purchaseBalanceInPiastres = 0;
  let installmentBalanceInPiastres = 0;
  let totalPurchaseDueInPiastres = 0;
  let totalInstallmentDueInPiastres = 0;
  let unpaidBeforeCycleInPiastres = 0;

  for (const tx of activeTransactions) {
    const { totalInPiastres, paidInPiastres } = getTxPiastres(tx);
    // Preserve negative Purchase refund/adjustment rows (totalInPiastres < 0) so they net against cycle charges
    const remaining = totalInPiastres < 0
      ? totalInPiastres - paidInPiastres
      : Math.max(0, totalInPiastres - paidInPiastres);
    if (remaining === 0) continue;

    if (tx.type === 'Purchase') {
      purchaseBalanceInPiastres += remaining;
      const txDate = new Date(tx.date);
      if (txDate >= cycleStart && txDate <= cycleEnd) {
        totalPurchaseDueInPiastres += remaining;
      } else if (txDate < cycleStart) {
        unpaidBeforeCycleInPiastres += remaining;
      }
    } else if (tx.type === 'Installment') {
      if (remaining <= 0) continue;
      installmentBalanceInPiastres += remaining;
      const monthlyInPiastres =
        tx.installmentDetails?.monthlyPrincipalInPiastres ||
        toPiastres(tx.installmentDetails?.monthlyPrincipal || 0);
      const effectiveCyclePaid = needsCycleReset(tx, cycleStart)
        ? 0
        : (tx.installmentDetails?.cyclePaidInPiastres || 0);
      const cycleRemaining = Math.max(0, monthlyInPiastres - effectiveCyclePaid);
      totalInstallmentDueInPiastres += Math.min(cycleRemaining, remaining);
    }
  }

  purchaseBalanceInPiastres = Math.max(0, purchaseBalanceInPiastres);
  unpaidBeforeCycleInPiastres = Math.max(0, unpaidBeforeCycleInPiastres);

  const outstandingBalanceInPiastres = purchaseBalanceInPiastres + installmentBalanceInPiastres;
  const purchaseBalance = fromPiastres(purchaseBalanceInPiastres);
  const outstandingBalance = fromPiastres(outstandingBalanceInPiastres);
  const availableLimit = Number(((card.limit || 0) - outstandingBalance).toFixed(2));
  const totalPurchaseDue = fromPiastres(totalPurchaseDueInPiastres);
  const totalInstallmentDue = fromPiastres(totalInstallmentDueInPiastres);

  const unpaidBeforeCycle = fromPiastres(unpaidBeforeCycleInPiastres);
  const monthlyApr = (card.apr || 0) / 100 / 12;
  const interestOnUnpaid = unpaidBeforeCycle > 0
    ? Number((unpaidBeforeCycle * monthlyApr).toFixed(2))
    : 0;

  const amountDueThisMonth = Number((totalPurchaseDue + totalInstallmentDue + interestOnUnpaid).toFixed(2));

  // AUD2-FUNC-014: Zero minimum payment on 0 balance; apply percentage/fixed floor to revolving
  // purchase balance only so installments are never double-counted.
  const minPaymentPercent = (card.minimumPaymentPercent || 5) / 100;
  let minimumPaymentDue = 0;
  if (outstandingBalance > 0) {
    const revolvingMinBase = purchaseBalance > 0
      ? Math.max(purchaseBalance * minPaymentPercent, card.minimumPaymentFixed || 0)
      : 0;
    minimumPaymentDue = Number(Math.min(outstandingBalance, revolvingMinBase + totalInstallmentDue).toFixed(2));
  }

  return {
    cardDetails: card,
    cycleStart,
    cycleEnd,
    dueDate,
    outstandingBalance,
    availableLimit,
    amountDueThisMonth,
    totalInstallmentDue,
    totalPurchaseDue,
    interestOnUnpaid,
    minimumPaymentDue,
  };
}

/**
 * Computes unified UTC statement summary for a single CreditCard (AUD2-FUNC-014).
 * Shared by both GET /summary/:cardId and GET /overall-summary so numbers never diverge.
 */
async function computeCardSummary(card, userId, now = new Date()) {
  const activeTransactions = await CardTransaction.find({
    card: card._id,
    user: userId,
    status: { $in: ['Due', 'Partial'] },
    deletedAt: null,
  })
    .select('card type date amount amountInPiastres paidAmount paidAmountInPiastres installmentDetails status')
    .lean();

  return computeCardSummaryFromTransactions(card, activeTransactions, now);
}

/**
 * Batched O(1) query version of computeCardSummary for multiple cards (Phase A2-4b: AUD2-DB-010).
 */
async function computeAllCardSummaries(cards, userId, now = new Date()) {
  if (!Array.isArray(cards) || cards.length === 0) {
    return [];
  }

  const cardIds = cards.map((c) => c._id);
  const allActiveTx = await CardTransaction.find({
    card: { $in: cardIds },
    user: userId,
    status: { $in: ['Due', 'Partial'] },
    deletedAt: null,
  })
    .select('card type date amount amountInPiastres paidAmount paidAmountInPiastres installmentDetails status')
    .lean();

  const txByCard = new Map();
  for (const tx of allActiveTx) {
    const key = tx.card.toString();
    if (!txByCard.has(key)) txByCard.set(key, []);
    txByCard.get(key).push(tx);
  }

  return cards.map((card) =>
    computeCardSummaryFromTransactions(card, txByCard.get(card._id.toString()) || [], now)
  );
}

module.exports = {
  getCardCycleBoundary,
  needsCycleReset,
  getTxPiastres,
  applyAllocationToTransaction,
  reversePaymentAllocations,
  allocatePaymentFifo,
  restorePaymentAllocations,
  updateCardPayment,
  computeCardSummary,
  computeAllCardSummaries,
};
