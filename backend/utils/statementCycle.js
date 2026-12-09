// backend/utils/statementCycle.js
const { addMonthsClamped } = require('./interestAccrual');

/**
 * Returns safe day of month clamped to the days in the given year/month (0-indexed month) in UTC (AUD2-FUNC-023).
 */
const getClampedDate = (year, month, day) => {
  const maxDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const clampedDay = Math.min(Math.max(1, day), maxDays);
  return new Date(Date.UTC(year, month, clampedDay, 23, 59, 59, 999));
};

/**
 * Calculates current statement period boundaries and due dates for a credit card.
 *
 * @param {Object} card - CreditCard instance with statementCloseDay, paymentDueDay
 * @param {Date} [asOfDate=new Date()]
 * @returns {{ startDate: Date, endDate: Date, closeDate: Date, dueDate: Date, daysUntilClose: number, daysUntilDue: number, isOverdue: boolean }}
 */
const getStatementPeriod = (card, asOfDate = new Date()) => {
  const target = new Date(asOfDate);
  const closeDay = card.statementCloseDay || card.billingCycleDay || 25;
  const dueDay = card.paymentDueDay || 15;

  const currentYear = target.getUTCFullYear();
  const currentMonth = target.getUTCMonth();
  const currentDate = target.getUTCDate();

  let closeYear = currentYear;
  let closeMonth = currentMonth;

  if (currentDate > closeDay) {
    // Current cycle closes next month
    closeMonth += 1;
    if (closeMonth > 11) {
      closeMonth = 0;
      closeYear += 1;
    }
  }

  // End/Close date of the current cycle
  const closeDate = getClampedDate(closeYear, closeMonth, closeDay);

  // Start date of current cycle: 1 day after previous month's close date
  let prevMonth = closeMonth - 1;
  let prevYear = closeYear;
  if (prevMonth < 0) {
    prevMonth = 11;
    prevYear -= 1;
  }
  const prevClose = getClampedDate(prevYear, prevMonth, closeDay);
  const startDate = new Date(prevClose.getTime() + 1); // 1 ms after prev close (UTC 00:00:00.000 of next day)

  // Due date: typically due in the month following the close date on paymentDueDay
  let dueMonth = closeMonth + 1;
  let dueYear = closeYear;
  if (dueMonth > 11) {
    dueMonth = 0;
    dueYear += 1;
  }
  const dueDate = getClampedDate(dueYear, dueMonth, dueDay);

  const msPerDay = 1000 * 60 * 60 * 24;
  const targetMidnight = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
  const closeMidnight = Date.UTC(closeDate.getUTCFullYear(), closeDate.getUTCMonth(), closeDate.getUTCDate());
  const dueMidnight = Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate());

  const daysUntilClose = Math.max(0, Math.round((closeMidnight - targetMidnight) / msPerDay));
  const daysUntilDue = Math.round((dueMidnight - targetMidnight) / msPerDay);
  const isOverdue = daysUntilDue < 0;

  return {
    startDate,
    endDate: closeDate,
    closeDate,
    dueDate,
    daysUntilClose,
    daysUntilDue,
    isOverdue,
  };
};

/**
 * Returns an array of statement cycle windows for the last N months.
 *
 * @param {Object} card
 * @param {{ months?: number, asOfDate?: Date }} options
 * @returns {Array<Object>}
 */
const getStatementCycles = (card, options = {}) => {
  const months = options.months || 6;
  const asOf = options.asOfDate ? new Date(options.asOfDate) : new Date();
  const cycles = [];

  for (let i = 0; i < months; i++) {
    const probeDate = addMonthsClamped(asOf, -i);
    const period = getStatementPeriod(card, probeDate);

    // Avoid duplicates if probe dates fall in same cycle
    const alreadyExists = cycles.some(
      (c) => c.closeDate.toISOString().slice(0, 10) === period.closeDate.toISOString().slice(0, 10)
    );
    if (!alreadyExists) {
      cycles.push({
        cycleIndex: cycles.length,
        ...period,
      });
    }
  }

  return cycles.sort((a, b) => b.closeDate.getTime() - a.closeDate.getTime());
};

/**
 * Assigns a specific transaction date to its corresponding statement cycle.
 *
 * @param {Object} card
 * @param {Date|string} txDate
 * @returns {Object}
 */
const assignTransactionToCycle = (card, txDate) => {
  return getStatementPeriod(card, new Date(txDate));
};

module.exports = {
  getStatementPeriod,
  getStatementCycles,
  assignTransactionToCycle,
};
