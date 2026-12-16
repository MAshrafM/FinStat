// backend/services/cashFlowRunwayService.js
const mongoose = require('mongoose');
const Expenditure = require('../models/Expenditure');
const RecurringBill = require('../models/RecurringBill');
const CreditCard = require('../models/CreditCard');
const Certificate = require('../models/Certificate');
const Paycheck = require('../models/Paycheck');
const FractionalProperty = require('../models/FractionalProperty');
const { computeAllCardSummaries } = require('./creditCardService');
const { addMonthsClamped, calculateNextPayoutDate } = require('../utils/interestAccrual');
const { toPiastres, fromPiastres } = require('../utils/currencyUtils');
const { resolveLiquidBalanceInPiastres } = require('../utils/ledgerHelpers');
const { getTenantLiquidBalancesInPiastres } = require('./bankAccountService');
const { toUtcDateKey } = require('./netWorthSnapshotService');

const MAX_ITERATIONS = 60;
const INTERVAL_MONTHS = {
  monthly: 1,
  quarterly: 3,
  annually: 12,
  yearly: 12,
};

const advanceBillDate = (date, frequency) => {
  const d = new Date(date);
  if (frequency === 'weekly') {
    return new Date(d.getTime() + 7 * 24 * 60 * 60 * 1000);
  }
  if (frequency === 'quarterly') {
    return addMonthsClamped(d, 3);
  }
  if (frequency === 'yearly') {
    return addMonthsClamped(d, 12);
  }
  return addMonthsClamped(d, 1);
};

/**
 * Projects 30-day or 90-day Cash Flow Runway for a user in exact integer piastres:
 *  - Starting liquid cash (Bank + Cash + Prepaid from latest non-deleted Expenditure)
 *  - Projected Outflows: active RecurringBills in window + unpaid CreditCard amountDueThisMonth
 *  - Projected Inflows: active Certificate interest payouts in window + estimated monthly net salary
 */
async function getCashFlowRunway(userId, days = 30, now = new Date()) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const horizonDays = Number(days) === 90 ? 90 : 30;

  const windowStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
  );
  const windowEnd = new Date(windowStart.getTime() + horizonDays * 24 * 60 * 60 * 1000);
  const paycheckLookbackStart = new Date(windowStart.getTime() - 90 * 24 * 60 * 60 * 1000);

  const [
    latestExp,
    multiBankLiquid,
    bills,
    cards,
    certificates,
    recentPaychecks,
    fractionalProps,
  ] = await Promise.all([
    Expenditure.findOne({ user: userObjectId, deletedAt: null })
      .sort({ date: -1, _id: -1 })
      .select('bank cash prepaid runningBalances runningBalancesInPiastres')
      .lean(),
    getTenantLiquidBalancesInPiastres(userObjectId).catch(() => null),
    RecurringBill.find({ user: userObjectId, isActive: true, deletedAt: null })
      .select('name amount amountInPiastres frequency nextDueDate category')
      .lean(),
    CreditCard.find({ user: userObjectId, deletedAt: null }).lean(),
    Certificate.find({ user: userObjectId, deletedAt: null, status: { $nin: ['withdrawn', 'matured'] } })
      .select('name amount amountInPiastres interest payoutInterval startDate lastPayoutDate maturityDate period')
      .lean(),
    Paycheck.find({
      user: userObjectId,
      deletedAt: null,
      $or: [
        { payDate: { $gte: paycheckLookbackStart, $lte: windowEnd } },
        { date: { $gte: paycheckLookbackStart, $lte: windowEnd } },
      ],
    })
      .select('netSalary netPay netSalaryInPiastres netPayInPiastres payDate date')
      .lean(),
    typeof FractionalProperty?.find === 'function'
      ? FractionalProperty.find({
          user: userObjectId,
          deletedAt: null,
          fundingType: 'installment',
          status: { $ne: 'exited' },
        })
          .select('propertyName installments')
          .lean()
      : Promise.resolve([]),
  ]);

  const useMultiBank = Boolean(multiBankLiquid);
  const bankP = useMultiBank
    ? multiBankLiquid.bank
    : resolveLiquidBalanceInPiastres(latestExp, 'bank');
  const cashP = useMultiBank
    ? multiBankLiquid.cash
    : resolveLiquidBalanceInPiastres(latestExp, 'cash');
  const prepaidP = useMultiBank
    ? multiBankLiquid.prepaid
    : resolveLiquidBalanceInPiastres(latestExp, 'prepaid');
  const startingLiquidCashInPiastres = bankP + cashP + prepaidP;

  let inflowsInPiastres = 0;
  let outflowsInPiastres = 0;
  const events = [];

  // 1b. Pending Nawy Shares Installments (Outflows)
  for (const prop of Array.isArray(fractionalProps) ? fractionalProps : []) {
    for (const inst of prop.installments || []) {
      if (inst.status !== 'pending' || !inst.dueDate) continue;
      const dueDate = new Date(inst.dueDate);
      if (Number.isNaN(dueDate.getTime()) || dueDate < windowStart || dueDate > windowEnd) continue;
      const amtP = Math.round(Number(inst.amountInPiastres || 0));
      if (amtP <= 0) continue;
      outflowsInPiastres += amtP;
      events.push({
        date: toUtcDateKey(dueDate),
        type: 'fractional_installment',
        direction: 'outflow',
        label: `Nawy Installment: ${prop.propertyName}`,
        amount: fromPiastres(amtP),
        amountInPiastres: amtP,
      });
    }
  }

  // 1. Recurring Bills (Outflows)
  for (const bill of bills) {
    if (!bill.nextDueDate) continue;
    let cursor = new Date(bill.nextDueDate);
    if (Number.isNaN(cursor.getTime())) continue;

    const amtP = Number.isFinite(bill.amountInPiastres) && bill.amountInPiastres > 0
      ? Math.round(bill.amountInPiastres)
      : toPiastres(bill.amount || 0);
    if (amtP <= 0) continue;

    let steps = 0;
    while (cursor < windowStart && steps < MAX_ITERATIONS) {
      cursor = advanceBillDate(cursor, bill.frequency);
      steps += 1;
    }

    while (cursor >= windowStart && cursor <= windowEnd && steps < MAX_ITERATIONS) {
      outflowsInPiastres += amtP;
      events.push({
        date: toUtcDateKey(cursor),
        label: bill.name,
        type: 'outflow',
        source: 'Recurring Bill',
        amount: fromPiastres(amtP),
      });
      cursor = advanceBillDate(cursor, bill.frequency);
      steps += 1;
    }
  }

  // 2. Credit Card Dues (Outflows)
  if (cards.length > 0) {
    const cardSummaries = await computeAllCardSummaries(cards, userObjectId, now);
    cardSummaries.forEach((summary, idx) => {
      const dueAmount = Number(summary?.amountDueThisMonth) || 0;
      if (dueAmount <= 0) return;
      const dueP = toPiastres(dueAmount);
      outflowsInPiastres += dueP;
      const cardDoc = cards[idx];
      const dueDay = Math.min(28, Math.max(1, Number(cardDoc?.dueDay) || 15));
      let dueDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), dueDay, 12, 0, 0, 0));
      if (dueDate < windowStart) {
        dueDate = addMonthsClamped(dueDate, 1);
      }
      events.push({
        date: toUtcDateKey(dueDate),
        label: `${cardDoc?.name || 'Credit Card'} Statement Due`,
        type: 'outflow',
        source: 'Credit Card',
        amount: fromPiastres(dueP),
      });
    });
  }

  // 3. Certificate Interest Payouts (Inflows)
  for (const cert of certificates) {
    const principal = Number(cert.amount ?? (cert.amountInPiastres ? cert.amountInPiastres / 100 : 0));
    const annualRate = Number(cert.interest) || 0;
    if (principal <= 0 || annualRate <= 0) continue;

    const intervalKey = String(cert.payoutInterval || 'monthly').toLowerCase();
    const intervalMonths = INTERVAL_MONTHS[intervalKey] || 1;
    const payoutsPerYear = 12 / intervalMonths;
    const payoutP = toPiastres((principal * (annualRate / 100)) / payoutsPerYear);
    if (payoutP <= 0) continue;

    const maturity = cert.maturityDate ? new Date(cert.maturityDate) : null;
    let nextPayout = calculateNextPayoutDate(cert, windowStart);
    let steps = 0;

    while (nextPayout && !Number.isNaN(nextPayout.getTime()) && steps < MAX_ITERATIONS) {
      if (maturity && nextPayout > maturity) break;
      if (nextPayout > windowEnd) break;
      if (nextPayout >= windowStart) {
        inflowsInPiastres += payoutP;
        events.push({
          date: toUtcDateKey(nextPayout),
          label: `${cert.name || 'Certificate'} Interest`,
          type: 'inflow',
          source: 'Certificate Payout',
          amount: fromPiastres(payoutP),
        });
      }
      nextPayout = addMonthsClamped(nextPayout, intervalMonths);
      steps += 1;
    }
  }

  // 4. Expected Monthly Net Salary Baseline (Inflows from last 90 days paychecks)
  if (recentPaychecks.length > 0) {
    const netValuesP = recentPaychecks
      .map((p) => {
        if (Number.isFinite(p.netSalaryInPiastres) && p.netSalaryInPiastres > 0) return Math.round(p.netSalaryInPiastres);
        if (Number.isFinite(p.netPayInPiastres) && p.netPayInPiastres > 0) return Math.round(p.netPayInPiastres);
        return toPiastres(Number(p.netSalary) || Number(p.netPay) || 0);
      })
      .filter((v) => v > 0);

    if (netValuesP.length > 0) {
      const avgMonthlyNetP = Math.round(
        netValuesP.reduce((sum, v) => sum + v, 0) / netValuesP.length
      );
      const payCycles = Math.floor(horizonDays / 30);
      for (let i = 1; i <= payCycles; i += 1) {
        const payDate = new Date(windowStart.getTime() + i * 28 * 24 * 60 * 60 * 1000);
        if (payDate <= windowEnd) {
          inflowsInPiastres += avgMonthlyNetP;
          events.push({
            date: toUtcDateKey(payDate),
            label: 'Estimated Monthly Salary',
            type: 'inflow',
            source: 'Payroll Baseline',
            amount: fromPiastres(avgMonthlyNetP),
          });
        }
      }
    }
  }

  events.sort((a, b) => a.date.localeCompare(b.date));

  const netCashFlowInPiastres = inflowsInPiastres - outflowsInPiastres;
  const projectedEndingCashInPiastres = startingLiquidCashInPiastres + netCashFlowInPiastres;

  let status = 'Healthy';
  if (projectedEndingCashInPiastres < 0) {
    status = 'Deficit';
  } else if (
    outflowsInPiastres > 0 &&
    projectedEndingCashInPiastres < Math.round(outflowsInPiastres * 0.25)
  ) {
    status = 'Tight';
  }

  return {
    days: horizonDays,
    windowStart: toUtcDateKey(windowStart),
    windowEnd: toUtcDateKey(windowEnd),
    startingLiquidCash: fromPiastres(startingLiquidCashInPiastres),
    startingLiquidCashInPiastres,
    liquidAccountsSource: useMultiBank ? 'bank_accounts' : 'legacy_expenditure',
    projectedInflows: fromPiastres(inflowsInPiastres),
    projectedOutflows: fromPiastres(outflowsInPiastres),
    netCashFlow: fromPiastres(netCashFlowInPiastres),
    projectedEndingCash: fromPiastres(projectedEndingCashInPiastres),
    status,
    events: events.slice(0, 30),
  };
}

module.exports = {
  getCashFlowRunway,
};
