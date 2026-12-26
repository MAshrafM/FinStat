// backend/services/notificationService.js
const mongoose = require('mongoose');
const RecurringBill = require('../models/RecurringBill');
const CreditCard = require('../models/CreditCard');
const Certificate = require('../models/Certificate');
const Loan = require('../models/Loan');
const FractionalProperty = require('../models/FractionalProperty');
const PendingSmsTransaction = require('../models/PendingSmsTransaction');
require('../models/Person'); // Ensure Person schema is registered for populate
const { computeAllCardSummaries } = require('./creditCardService');
const { fromPiastres } = require('../utils/currencyUtils');
const { logger } = require('../utils/logger');

const CERT_LOOKAHEAD_DAYS = 30;
const AGED_LOAN_DAYS = 60;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const SEVERITY_RANK = {
  overdue: 0,
  upcoming: 1,
  info: 2,
};

function startOfUtcDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addDays(date, days) {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

/**
 * Aggregates proactive upcoming and overdue financial alerts for a user across:
 * - Recurring Bills (overdue or due within `days`)
 * - Credit Cards (amountDueThisMonth > 0 with dueDate <= today + days)
 * - Active Certificates (maturing within 30 days or past maturity while still active)
 * - Active P2P Receivables / Loans (positive balance with no activity >= 60 days)
 *
 * @param {string|import('mongoose').Types.ObjectId} userId
 * @param {number} [days=7]
 * @param {Date} [now=new Date()]
 * @returns {Promise<{ days: number, totalCount: number, overdueCount: number, items: Array<Object> }>}
 */
async function getUpcomingNotifications(userId, days = 7, now = new Date()) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const todayStart = startOfUtcDay(now);
  const windowEnd = new Date(addDays(todayStart, days).getTime() + MS_PER_DAY - 1);
  const certWindowEnd = new Date(addDays(todayStart, CERT_LOOKAHEAD_DAYS).getTime() + MS_PER_DAY - 1);

  const [bills, cards, certificates, loans, fractionalProps, pendingSmsItems] = await Promise.all([
    RecurringBill.find({
      user: userObjectId,
      isActive: true,
      deletedAt: null,
      nextDueDate: { $lte: windowEnd },
    })
      .select('name category amount amountInPiastres nextDueDate frequency')
      .lean(),
    CreditCard.find({
      user: userObjectId,
      deletedAt: null,
    }).lean(),
    Certificate.find({
      user: userObjectId,
      deletedAt: null,
      status: 'active',
      maturityDate: { $ne: null, $lte: certWindowEnd },
    })
      .select('name amount amountInPiastres maturityDate')
      .lean(),
    Loan.find({
      user: userObjectId,
      status: 'Active',
      deletedAt: null,
    })
      .populate('person', 'name')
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
    typeof PendingSmsTransaction?.find === 'function'
      ? PendingSmsTransaction.find({
          user: userObjectId,
          status: 'pending',
        })
          .sort({ createdAt: -1 })
          .limit(20)
          .select('source parsed.provider parsed.merchant parsed.amount parsed.amountInPiastres parsed.last4 parsed.transactionDate createdAt')
          .lean()
      : Promise.resolve([]),
  ]);

  const cardSummaries = cards.length > 0 ? await computeAllCardSummaries(cards, userObjectId, now) : [];

  const items = [];

  // 1. Recurring Bills
  for (const bill of bills) {
    const dueDate = new Date(bill.nextDueDate);
    const isOverdue = dueDate < todayStart;
    const amount = bill.amountInPiastres ? fromPiastres(bill.amountInPiastres) : bill.amount;
    items.push({
      id: `bill-${bill._id}`,
      type: 'recurring_bill',
      severity: isOverdue ? 'overdue' : 'upcoming',
      title: isOverdue ? `Overdue bill: ${bill.name}` : `Upcoming bill: ${bill.name}`,
      subtitle: bill.category || 'Recurring Bill',
      amount,
      dueDate: dueDate.toISOString(),
      link: '/expenditures/bills',
    });
  }

  // 2. Credit Card Payment Due Dates
  for (const summary of cardSummaries) {
    if (!summary || summary.amountDueThisMonth <= 0 || !summary.dueDate) continue;
    const dueDate = new Date(summary.dueDate);
    if (dueDate > windowEnd) continue;
    const isOverdue = dueDate < todayStart;
    const cardName = summary.cardDetails?.name || 'Credit Card';
    items.push({
      id: `card-${summary.cardDetails._id}`,
      type: 'credit_card',
      severity: isOverdue ? 'overdue' : 'upcoming',
      title: isOverdue ? `Overdue card payment: ${cardName}` : `Card payment due: ${cardName}`,
      subtitle: summary.cardDetails?.bank || 'Credit Card',
      amount: summary.amountDueThisMonth,
      dueDate: dueDate.toISOString(),
      link: '/credit-cards',
    });
  }

  // 3. Maturing Certificates (30-day lookahead or past maturity while still active)
  for (const cert of certificates) {
    const maturityDate = new Date(cert.maturityDate);
    const isOverdue = maturityDate < todayStart;
    const amount = cert.amountInPiastres ? fromPiastres(cert.amountInPiastres) : cert.amount;
    items.push({
      id: `cert-${cert._id}`,
      type: 'certificate',
      severity: isOverdue ? 'overdue' : 'upcoming',
      title: isOverdue ? `Matured certificate: ${cert.name}` : `Certificate maturing: ${cert.name}`,
      subtitle: 'Bank Certificate',
      amount,
      dueDate: maturityDate.toISOString(),
      link: `/certificates/${cert._id}`,
    });
  }

  // 4. Aged Active P2P Receivables (Loans with positive balance and >= 60 days since last activity)
  for (const loan of loans) {
    const txList = Array.isArray(loan.transactions) ? loan.transactions : [];
    const borrowedP = txList
      .filter((t) => t.type === 'borrow')
      .reduce((sum, t) => sum + (t.amountInPiastres || 0), 0);
    const repaidP = txList
      .filter((t) => t.type === 'repay')
      .reduce((sum, t) => sum + (t.amountInPiastres || 0), 0);
    const balanceP = borrowedP - repaidP;
    if (balanceP <= 0) continue;

    const lastActivityMs =
      txList.length > 0
        ? Math.max(...txList.map((t) => new Date(t.date).getTime()))
        : new Date(loan.createdAt || now).getTime();
    const ageDays = Math.floor((todayStart.getTime() - lastActivityMs) / MS_PER_DAY);
    if (ageDays < AGED_LOAN_DAYS) continue;

    const personName = loan.person?.name || 'Borrower';
    items.push({
      id: `loan-${loan._id}`,
      type: 'aged_receivable',
      severity: 'info',
      title: `Aged receivable: ${personName}`,
      subtitle: `No activity for ${ageDays} days`,
      amount: fromPiastres(balanceP),
      dueDate: new Date(lastActivityMs).toISOString(),
      link: `/lending/loans/${loan._id}`,
    });
  }

  // 5. Pending Nawy Shares Installments (overdue or due within `days`)
  for (const prop of Array.isArray(fractionalProps) ? fractionalProps : []) {
    for (const inst of prop.installments || []) {
      if (inst.status !== 'pending' || !inst.dueDate) continue;
      const dueDate = new Date(inst.dueDate);
      if (Number.isNaN(dueDate.getTime()) || dueDate > windowEnd) continue;
      const isOverdue = dueDate < todayStart;
      items.push({
        id: `frac-inst-${inst._id}`,
        type: 'fractional_installment',
        severity: isOverdue ? 'overdue' : 'upcoming',
        title: isOverdue
          ? `Overdue installment: ${prop.propertyName}`
          : `Upcoming installment: ${prop.propertyName}`,
        subtitle: 'Nawy Shares Installment',
        amount: fromPiastres(inst.amountInPiastres || 0),
        dueDate: dueDate.toISOString(),
        link: `/real-estate/fractional/${prop._id}`,
      });
    }
  }

  // 6. Pending Mobile SMS / App Notification Transactions awaiting review
  for (const sms of Array.isArray(pendingSmsItems) ? pendingSmsItems : []) {
    const p = sms.parsed || {};
    const txDate = new Date(p.transactionDate || sms.createdAt || now);
    const amount = p.amountInPiastres ? fromPiastres(p.amountInPiastres) : (p.amount || 0);
    const providerLabel = (p.provider || sms.source || 'SMS').toUpperCase();
    const last4Suffix = p.last4 ? ` •••• ${p.last4}` : '';
    items.push({
      id: `sms-${sms._id}`,
      type: 'pending_sms',
      severity: 'upcoming',
      title: `Review ${sms.source === 'notification' ? 'notification' : 'SMS'}: ${p.merchant || 'Transaction'}`,
      subtitle: `${providerLabel}${last4Suffix} · Tap to log`,
      amount,
      dueDate: Number.isNaN(txDate.getTime()) ? now.toISOString() : txDate.toISOString(),
      link: `/expenditures/sms-inbox?review=${sms._id}`,
    });
  }

  items.sort((a, b) => {
    const sevDiff = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    if (sevDiff !== 0) return sevDiff;
    return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
  });

  const overdueCount = items.filter((item) => item.severity === 'overdue').length;

  logger.debug(
    { days, totalCount: items.length, overdueCount },
    'Aggregated upcoming financial notifications'
  );

  return {
    days,
    totalCount: items.length,
    overdueCount,
    items,
  };
}

module.exports = {
  getUpcomingNotifications,
  CERT_LOOKAHEAD_DAYS,
  AGED_LOAN_DAYS,
};
