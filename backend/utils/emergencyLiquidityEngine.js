// backend/utils/emergencyLiquidityEngine.js
/**
 * Pure, deterministic Egypt Emergency Cash / Liquidity Ladder Engine.
 * Uses Egypt's Sunday–Thursday business week (Africa/Cairo timezone) to compute
 * exact earliest bank-arrival dates, calendar days, and a cumulative 3-stage ladder:
 *   - Today (0d)
 *   - Within 3 Days (<= 3d)
 *   - Within 7 Days (<= 7d)  [Headline: totalLiquidatable7d]
 * Plus beyond-7-day liquidatable items (e.g., MF 5 on Thu–Sat) and illiquid/locked items.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function round2(val) {
  return Math.round(Number(val) * 100) / 100;
}

/**
 * Returns the YYYY-MM-DD calendar date in Africa/Cairo timezone.
 */
function getCairoDateKey(dateInput = new Date()) {
  const d = new Date(dateInput);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (y && m && day) return `${y}-${m}-${day}`;
  } catch {
    // Fallback to UTC+2 offset if Intl timeZone data is unavailable
  }
  const shifted = new Date(d.getTime() + 2 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function parseDateKey(dateKey) {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

function formatDateKey(dateObj) {
  return dateObj.toISOString().slice(0, 10);
}

function addCalendarDays(dateObj, days) {
  return new Date(dateObj.getTime() + days * DAY_MS);
}

/**
 * Egypt business weekdays: Sunday (0) through Thursday (4). Weekend: Friday (5), Saturday (6).
 */
function isEgyptWeekday(dateObj) {
  const dow = dateObj.getUTCDay();
  return dow >= 0 && dow <= 4;
}

function nextEgyptWeekday(dateObj) {
  let cursor = new Date(dateObj.getTime());
  while (!isEgyptWeekday(cursor)) {
    cursor = addCalendarDays(cursor, 1);
  }
  return cursor;
}

function addEgyptBusinessDays(dateObj, businessDays) {
  let cursor = new Date(dateObj.getTime());
  let remaining = businessDays;
  while (remaining > 0) {
    cursor = addCalendarDays(cursor, 1);
    if (isEgyptWeekday(cursor)) {
      remaining -= 1;
    }
  }
  return cursor;
}

/**
 * MF 5 rule: Sellable Sunday–Wednesday, money arrives in bank on the upcoming Sunday.
 * On Thursday–Saturday, the next sell window is Sunday, arriving the following Sunday.
 */
function computeMf5ArrivalDate(todayUtc) {
  const dow = todayUtc.getUTCDay(); // 0=Sun..6=Sat
  if (dow >= 0 && dow <= 3) {
    // Sun(0)->+7d, Mon(1)->+6d, Tue(2)->+5d, Wed(3)->+4d
    return addCalendarDays(todayUtc, 7 - dow);
  }
  // Thu(4)->+10d, Fri(5)->+9d, Sat(6)->+8d
  return addCalendarDays(todayUtc, 7 - dow + 7);
}

function addCalendarMonths(dateObj, months) {
  const y = dateObj.getUTCFullYear();
  const m = dateObj.getUTCMonth();
  const d = dateObj.getUTCDate();
  const target = new Date(Date.UTC(y, m + months, 1));
  const lastDayOfTargetMonth = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDayOfTargetMonth));
  return target;
}

function calendarDaysDiff(fromUtc, toUtc) {
  return Math.max(0, Math.round((toUtc.getTime() - fromUtc.getTime()) / DAY_MS));
}

function extractBrokerFromHolding(holding) {
  if (holding.broker) return String(holding.broker).trim();
  const match = String(holding.name || '').match(/\(([^)]+)\)\s*$/);
  return match ? match[1].trim() : '';
}

/**
 * Classifies a single portfolio holding's liquidity timing from `todayUtc` (Cairo calendar date).
 */
function classifyHoldingLiquidity(holding, todayUtc) {
  const amount = round2(Number(holding.currentValue || 0));
  const assetType = holding.assetType;
  const name = holding.name || holding.symbol || assetType;
  const id = String(holding.id || '');

  // 1. Foreign Currency & Gold -> Immediate (0d)
  if (assetType === 'Currency') {
    return {
      id,
      name,
      assetType,
      amount,
      isLiquidatable: true,
      calendarDays: 0,
      earliestArrivalDate: formatDateKey(todayUtc),
      ruleLabel: 'Foreign Currency — Immediate',
      lockUntilDate: null,
    };
  }

  if (assetType === 'Gold') {
    return {
      id,
      name,
      assetType,
      amount,
      isLiquidatable: true,
      calendarDays: 0,
      earliestArrivalDate: formatDateKey(todayUtc),
      ruleLabel: 'Gold — Immediate',
      lockUntilDate: null,
    };
  }

  // 2. Mutual Funds (MF 4, MF 5, MF Fawry, Tamayoz, default)
  if (assetType === 'Mutual Fund') {
    const labelText = `${holding.name || ''} ${holding.symbol || ''}`;

    if (/\b(mf\s*4|nbe\s*4|4th|fund\s*4|mf4|nbe4)\b/i.test(labelText)) {
      return {
        id,
        name,
        assetType,
        amount,
        isLiquidatable: true,
        calendarDays: 0,
        earliestArrivalDate: formatDateKey(todayUtc),
        ruleLabel: 'MF 4 — Any day (Immediate)',
        lockUntilDate: null,
      };
    }

    if (/\b(mf\s*5|nbe\s*5|5th|fund\s*5|mf5|nbe5)\b/i.test(labelText)) {
      const arrival = computeMf5ArrivalDate(todayUtc);
      return {
        id,
        name,
        assetType,
        amount,
        isLiquidatable: true,
        calendarDays: calendarDaysDiff(todayUtc, arrival),
        earliestArrivalDate: formatDateKey(arrival),
        ruleLabel: 'MF 5 — Sell Sun–Wed, settles Sunday',
        lockUntilDate: null,
      };
    }

    if (/fawry/i.test(labelText)) {
      const arrival = nextEgyptWeekday(todayUtc);
      return {
        id,
        name,
        assetType,
        amount,
        isLiquidatable: true,
        calendarDays: calendarDaysDiff(todayUtc, arrival),
        earliestArrivalDate: formatDateKey(arrival),
        ruleLabel: 'MF Fawry — Any Egypt weekday (Sun–Thu)',
        lockUntilDate: null,
      };
    }

    const isTamayoz = /tamayoz|tamayuz/i.test(labelText);
    const sellDay = nextEgyptWeekday(todayUtc);
    const arrival = addEgyptBusinessDays(sellDay, 2);
    return {
      id,
      name,
      assetType,
      amount,
      isLiquidatable: true,
      calendarDays: calendarDaysDiff(todayUtc, arrival),
      earliestArrivalDate: formatDateKey(arrival),
      ruleLabel: isTamayoz
        ? 'Tamayoz — Weekday + 2 business days'
        : 'Mutual Fund — Weekday + 2 business days',
      lockUntilDate: null,
    };
  }

  // 3. Stocks (Telda vs. Thndr / EFG / default)
  if (assetType === 'Stock') {
    const broker = extractBrokerFromHolding(holding);
    const sellDay = nextEgyptWeekday(todayUtc);

    if (/telda/i.test(broker)) {
      const arrival = addCalendarDays(sellDay, 2);
      return {
        id,
        name,
        assetType,
        broker,
        amount,
        isLiquidatable: true,
        calendarDays: calendarDaysDiff(todayUtc, arrival),
        earliestArrivalDate: formatDateKey(arrival),
        ruleLabel: 'Telda — 2 days from any weekday',
        lockUntilDate: null,
      };
    }

    const arrival = addEgyptBusinessDays(sellDay, 2);
    return {
      id,
      name,
      assetType,
      broker: broker || 'Broker',
      amount,
      isLiquidatable: true,
      calendarDays: calendarDaysDiff(todayUtc, arrival),
      earliestArrivalDate: formatDateKey(arrival),
      ruleLabel: `${broker || 'Broker'} — Weekday + 2 business days`,
      lockUntilDate: null,
    };
  }

  // 4. Fractional Real Estate (6-month lockup + 7 days to bank) vs. Owned Real Estate (non-liquidatable)
  if (assetType === 'Real Estate') {
    if (id.startsWith('frac_')) {
      const rawPurchase = holding.purchaseDate || holding.updatedAt || null;
      const purchaseKey = rawPurchase ? getCairoDateKey(rawPurchase) : null;
      const unlockDate = purchaseKey ? addCalendarMonths(parseDateKey(purchaseKey), 6) : null;

      if (unlockDate && todayUtc.getTime() >= unlockDate.getTime()) {
        const arrival = addCalendarDays(todayUtc, 7);
        return {
          id,
          name,
          assetType: 'Fractional Real Estate',
          amount,
          isLiquidatable: true,
          calendarDays: 7,
          earliestArrivalDate: formatDateKey(arrival),
          ruleLabel: 'Fractional Real Estate (≥ 6m) — 7 days to bank',
          lockUntilDate: null,
        };
      }

      return {
        id,
        name,
        assetType: 'Fractional Real Estate',
        amount,
        isLiquidatable: false,
        calendarDays: null,
        earliestArrivalDate: null,
        ruleLabel: 'Fractional Real Estate — Locked (< 6 months)',
        lockUntilDate: unlockDate ? formatDateKey(unlockDate) : null,
      };
    }

    return {
      id,
      name,
      assetType: 'Owned Real Estate',
      amount,
      isLiquidatable: false,
      calendarDays: null,
      earliestArrivalDate: null,
      ruleLabel: 'Owned Real Estate — Non-liquidatable',
      lockUntilDate: null,
    };
  }

  // 5. Bank Certificates -> Non-liquidatable
  if (assetType === 'Certificate') {
    return {
      id,
      name,
      assetType,
      amount,
      isLiquidatable: false,
      calendarDays: null,
      earliestArrivalDate: null,
      ruleLabel: 'Bank Certificate — Non-liquidatable',
      lockUntilDate: null,
    };
  }

  return null;
}

/**
 * Computes the complete Emergency Cash cumulative 3-stage liquidity ladder (gross EGP).
 */
function computeEmergencyLiquidity({ netWorth = {}, holdings = [], now = new Date() } = {}) {
  const asOfDate = getCairoDateKey(now);
  const todayUtc = parseDateKey(asOfDate);
  const asOfWeekday = WEEKDAY_NAMES[todayUtc.getUTCDay()];

  const classified = [];

  // 1. Liquid Bank/Cash/Prepaid/E-Wallet (excluding brokerCash) -> Instant (0d)
  const immediateLiquidCash = round2(
    Math.max(0, Number(netWorth.liquidBank || 0) + Number(netWorth.liquidCash || 0) + Number(netWorth.liquidPrepaid || 0))
  );
  if (immediateLiquidCash > 0) {
    classified.push({
      id: 'liquid_cash_accounts',
      name: 'Liquid Cash (Bank, Cash, Prepaid & E-Wallet)',
      assetType: 'Liquid Cash',
      amount: immediateLiquidCash,
      isLiquidatable: true,
      calendarDays: 0,
      earliestArrivalDate: asOfDate,
      ruleLabel: 'Liquid Cash — Immediate',
      lockUntilDate: null,
    });
  }

  // 2. Uninvested Broker Cash -> Weekday + 2 business days
  const brokerCash = round2(Math.max(0, Number(netWorth.brokerCash || 0)));
  if (brokerCash > 0) {
    const arrival = addEgyptBusinessDays(nextEgyptWeekday(todayUtc), 2);
    classified.push({
      id: 'broker_uninvested_cash',
      name: 'Uninvested Broker Cash',
      assetType: 'Broker Cash',
      amount: brokerCash,
      isLiquidatable: true,
      calendarDays: calendarDaysDiff(todayUtc, arrival),
      earliestArrivalDate: formatDateKey(arrival),
      ruleLabel: 'Broker Cash — Weekday + 2 business days',
      lockUntilDate: null,
    });
  }

  // 3. All non-Cash portfolio holdings
  for (const h of Array.isArray(holdings) ? holdings : []) {
    if (!h || h.assetType === 'Cash') continue;
    const val = Number(h.currentValue || 0);
    if (!Number.isFinite(val) || val <= 0) continue;
    const item = classifyHoldingLiquidity(h, todayUtc);
    if (item) classified.push(item);
  }

  // 4. Lending Receivables -> Non-liquidatable
  const lendingReceivables = round2(Math.max(0, Number(netWorth.lendingReceivables || 0)));
  if (lendingReceivables > 0) {
    classified.push({
      id: 'lending_receivables',
      name: 'Lending Receivables',
      assetType: 'Receivables',
      amount: lendingReceivables,
      isLiquidatable: false,
      calendarDays: null,
      earliestArrivalDate: null,
      ruleLabel: 'Lending Receivables — Non-liquidatable',
      lockUntilDate: null,
    });
  }

  const todayItems = [];
  const days1To3Items = [];
  const days4To7Items = [];
  const beyond7DaysItems = [];
  const illiquidItems = [];

  for (const item of classified) {
    if (!item.isLiquidatable) {
      illiquidItems.push(item);
    } else if (item.calendarDays === 0) {
      todayItems.push(item);
    } else if (item.calendarDays <= 3) {
      days1To3Items.push(item);
    } else if (item.calendarDays <= 7) {
      days4To7Items.push(item);
    } else {
      beyond7DaysItems.push(item);
    }
  }

  const sumAmt = (arr) => round2(arr.reduce((acc, x) => acc + x.amount, 0));
  const sortByAmt = (arr) => arr.sort((a, b) => b.amount - a.amount);

  sortByAmt(todayItems);
  sortByAmt(days1To3Items);
  sortByAmt(days4To7Items);
  sortByAmt(beyond7DaysItems);
  sortByAmt(illiquidItems);

  const todayTotal = sumAmt(todayItems);
  const d1To3Total = sumAmt(days1To3Items);
  const d4To7Total = sumAmt(days4To7Items);
  const beyond7Total = sumAmt(beyond7DaysItems);
  const illiquidTotal = sumAmt(illiquidItems);

  const within3Cumulative = round2(todayTotal + d1To3Total);
  const within7Cumulative = round2(within3Cumulative + d4To7Total);

  return {
    asOfDate,
    asOfWeekday,
    totalLiquidatable7d: within7Cumulative,
    stages: {
      today: {
        label: 'Today (Instant)',
        maxDays: 0,
        incrementalAmount: todayTotal,
        cumulativeAmount: todayTotal,
        items: todayItems,
      },
      within3Days: {
        label: 'Within 3 Days',
        maxDays: 3,
        incrementalAmount: d1To3Total,
        cumulativeAmount: within3Cumulative,
        items: days1To3Items,
      },
      within7Days: {
        label: 'Within 7 Days',
        maxDays: 7,
        incrementalAmount: d4To7Total,
        cumulativeAmount: within7Cumulative,
        items: days4To7Items,
      },
    },
    beyond7Days: {
      label: 'Beyond 7 Days',
      amount: beyond7Total,
      items: beyond7DaysItems,
    },
    illiquid: {
      label: 'Illiquid / Locked',
      amount: illiquidTotal,
      items: illiquidItems,
    },
  };
}

module.exports = {
  getCairoDateKey,
  isEgyptWeekday,
  nextEgyptWeekday,
  addEgyptBusinessDays,
  computeMf5ArrivalDate,
  classifyHoldingLiquidity,
  computeEmergencyLiquidity,
};
