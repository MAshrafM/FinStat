// backend/utils/reconciliationEngine.js
const CardTransaction = require('../models/CardTransaction');
const CardPayment = require('../models/CardPayment');
const { toPiastres, fromPiastres } = require('./currencyUtils');
const { calculateInstallmentSchedule } = require('./installmentAmortization');
const { addMonthsClamped } = require('./interestAccrual');

/**
 * Reconciles a card statement cycle against logged transactions, payments, and actual statement balance.
 * Uses pure chronological installment scheduling (independent of mutable tx.status/paidAmount)
 * and signs/filters non-installment transactions by type (AUD2-FUNC-015).
 *
 * @param {Object} card - CreditCard instance
 * @param {Date|string} cycleStart
 * @param {Date|string} cycleEnd
 * @param {number} actualStatementBalance
 * @param {String|ObjectId} userId
 * @returns {Promise<Object>}
 */
const reconcileCycle = async (card, cycleStart, cycleEnd, actualStatementBalance, userId) => {
  const start = new Date(cycleStart);
  const end = new Date(cycleEnd);
  const actualBal = Number(actualStatementBalance) || 0;

  // Fetch all non-deleted transactions up to cycleEnd once and classify chronologically
  const allTransactions = await CardTransaction.find({
    card: card._id,
    user: userId,
    date: { $lte: end },
    deletedAt: null,
  }).sort({ date: 1 }).lean();

  const [prevPayments, cyclePayments] = await Promise.all([
    CardPayment.find({
      card: card._id,
      user: userId,
      date: { $lt: start },
      deletedAt: null,
    }).lean(),
    CardPayment.find({
      card: card._id,
      user: userId,
      date: { $gte: start, $lte: end },
      deletedAt: null,
    }).sort({ date: 1 }).lean(),
  ]);

  let prevChargesInPiastres = 0;
  let cycleChargesInPiastres = 0;
  const cycleTransactions = [];

  for (const tx of allTransactions) {
    const txDate = new Date(tx.date);
    if (tx.type === 'Installment') {
      const amortization = calculateInstallmentSchedule(tx);
      const schedule = amortization?.schedule || [];
      for (let k = 0; k < schedule.length; k++) {
        const installmentDate = addMonthsClamped(txDate, k);
        const monthlyPiastres = schedule[k].amountInPiastres;
        if (installmentDate < start) {
          prevChargesInPiastres += monthlyPiastres;
        } else if (installmentDate >= start && installmentDate <= end) {
          cycleChargesInPiastres += monthlyPiastres;
          cycleTransactions.push({
            _id: tx._id,
            date: installmentDate,
            description: `${tx.description} (Installment ${k + 1}/${schedule.length})`,
            amount: fromPiastres(monthlyPiastres),
            type: tx.type,
            category: tx.category,
          });
        }
      }
    } else {
      const rawPiastres = tx.amountInPiastres || toPiastres(tx.amount);
      const isCredit = tx.type === 'Refund' || tx.type === 'Payment';
      const signedPiastres = isCredit ? -Math.abs(rawPiastres) : Math.abs(rawPiastres);

      if (txDate < start) {
        prevChargesInPiastres += signedPiastres;
      } else if (txDate >= start && txDate <= end) {
        cycleChargesInPiastres += signedPiastres;
        cycleTransactions.push({
          _id: tx._id,
          date: tx.date,
          description: tx.description,
          amount: fromPiastres(signedPiastres),
          type: tx.type,
          category: tx.category,
        });
      }
    }
  }

  const prevPaymentsInPiastres = prevPayments.reduce(
    (sum, p) => sum + (p.amountInPiastres || toPiastres(p.amount)),
    0
  );
  const cyclePaymentsInPiastres = cyclePayments.reduce(
    (sum, p) => sum + (p.amountInPiastres || toPiastres(p.amount)),
    0
  );

  const openingBalanceInPiastres = Math.max(0, prevChargesInPiastres - prevPaymentsInPiastres);
  const expectedBalanceInPiastres = openingBalanceInPiastres + cycleChargesInPiastres - cyclePaymentsInPiastres;

  const openingBalance = fromPiastres(openingBalanceInPiastres);
  const totalCycleTransactions = fromPiastres(cycleChargesInPiastres);
  const totalCyclePayments = fromPiastres(cyclePaymentsInPiastres);
  const expectedBalance = fromPiastres(expectedBalanceInPiastres);
  const discrepancyInPiastres = toPiastres(actualBal) - expectedBalanceInPiastres;
  const discrepancy = fromPiastres(discrepancyInPiastres);
  const isReconciled = Math.abs(discrepancyInPiastres) < 1;

  let discrepancyAnalysis = '';
  if (!isReconciled) {
    if (discrepancy > 0) {
      discrepancyAnalysis = `Actual statement balance is higher by ${discrepancy.toFixed(2)} EGP. Possible causes: unlogged interest fees, late fees, annual card charges, or missing purchase receipts.`;
    } else {
      discrepancyAnalysis = `Actual statement balance is lower by ${Math.abs(discrepancy).toFixed(2)} EGP. Possible causes: unlogged payments, cashbacks, refunds, or duplicate transactions logged in FinStat.`;
    }
  } else {
    discrepancyAnalysis = 'Statement perfectly reconciled! All logged charges and payments match the bank statement.';
  }

  return {
    cardId: card._id,
    cardName: card.name,
    cycleStart: start,
    cycleEnd: end,
    openingBalance,
    totalTransactions: totalCycleTransactions,
    totalPayments: totalCyclePayments,
    expectedBalance,
    actualStatementBalance: actualBal,
    discrepancy,
    discrepancyInPiastres,
    isReconciled,
    analysis: discrepancyAnalysis,
    transactionCount: cycleTransactions.length,
    paymentCount: cyclePayments.length,
    transactions: cycleTransactions,
    payments: cyclePayments.map((p) => ({
      _id: p._id,
      date: p.date,
      amount: p.amount,
      paymentSource: p.paymentSource,
    })),
  };
};

module.exports = {
  reconcileCycle,
};
