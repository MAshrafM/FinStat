// backend/utils/stockTechnicalMath.js
/**
 * Pure, deterministic EGX Stock Technical Indicators, Signal Precedence, and
 * Completed-Iteration Win-Rate Engine (Phase 5b — R10-1 / ADR-04).
 * Zero DB calls, single consistent `adjclose` basis, mandatory pre-UI golden gate.
 */
const { calculateCostBasis } = require('./costBasisEngine');

const TECHNICAL_SIGNALS_DISCLAIMER =
  'Deterministic technical signals computed from historical price data — informational only and not regulated investment advice.';

function round2(val) {
  return Math.round(Number(val) * 100) / 100;
}

/**
 * Symmetric half-away-from-zero conversion from EGP decimal to canonical integer piastres.
 * Ensures +0.005 -> +1p and -0.005 -> -1p symmetrically (avoiding JS Math.round asymmetry on -0.5).
 */
function toCanonicalPiastresSymmetric(egpAmount) {
  const num = Number(egpAmount);
  if (!Number.isFinite(num) || num === 0) return 0;
  // Scale with 1e-9 epsilon guard against IEEE-754 representation artifacts on exact .005 boundaries
  const scaled = Math.abs(num) * 100;
  const rounded = Math.floor(scaled + 0.5 + 1e-9);
  return rounded === 0 ? 0 : Math.sign(num) * rounded;
}

/**
 * Computes simple moving average of the last `period` finite values.
 */
function computeSma(values, period) {
  if (!Array.isArray(values) || values.length < period || period <= 0) return null;
  const slice = values.slice(values.length - period);
  let sum = 0;
  for (const v of slice) {
    if (!Number.isFinite(v)) return null;
    sum += v;
  }
  return round2(sum / period);
}

/**
 * Computes a rolling SMA series (same length as `values`, `null` before `period - 1`).
 */
function computeSmaSeries(values, period) {
  if (!Array.isArray(values) || period <= 0) return [];
  const out = new Array(values.length).fill(null);
  let rollingSum = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = Number(values[i]);
    if (!Number.isFinite(v)) return out;
    rollingSum += v;
    if (i >= period) {
      rollingSum -= Number(values[i - period]);
    }
    if (i >= period - 1) {
      out[i] = round2(rollingSum / period);
    }
  }
  return out;
}

/**
 * Computes SMA-seeded Wilder RSI-14 on `adjclose` values.
 * Requires at least 15 finite values (14 daily changes).
 */
function computeWilderRsi14(values) {
  if (!Array.isArray(values) || values.length < 15) return null;
  for (const v of values) {
    if (!Number.isFinite(v)) return null;
  }

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= 14; i += 1) {
    const delta = values[i] - values[i - 1];
    if (delta > 0) gainSum += delta;
    else if (delta < 0) lossSum += Math.abs(delta);
  }

  let avgGain = gainSum / 14;
  let avgLoss = lossSum / 14;

  for (let i = 15; i < values.length; i += 1) {
    const delta = values[i] - values[i - 1];
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? Math.abs(delta) : 0;
    avgGain = (avgGain * 13 + gain) / 14;
    avgLoss = (avgLoss * 13 + loss) / 14;
  }

  if (avgLoss === 0) {
    return avgGain === 0 ? 50 : 100;
  }
  const rs = avgGain / avgLoss;
  return round2(100 - 100 / (1 + rs));
}

/**
 * Computes 52-week high & low over the trailing <= 252 `adjclose` bars.
 */
function compute52WeekRange(values) {
  if (!Array.isArray(values) || values.length === 0) {
    return { high52w: null, low52w: null };
  }
  const window = values.slice(-252).filter((v) => Number.isFinite(v) && v > 0);
  if (window.length === 0) return { high52w: null, low52w: null };
  return {
    high52w: round2(Math.max(...window)),
    low52w: round2(Math.min(...window)),
  };
}

/**
 * Transforms raw Buy/Sell/RightsExercise trade execution prices onto the consistent `adjclose` chart scale,
 * preserving raw execution price for tooltip display.
 */
function transformTradeMarkersToAdjClose(trades = [], bars = []) {
  if (!Array.isArray(trades) || trades.length === 0) return [];
  const barMap = new Map();
  const sortedDates = [];
  for (const b of Array.isArray(bars) ? bars : []) {
    if (b && typeof b.date === 'string' && Number.isFinite(b.close) && Number.isFinite(b.adjclose)) {
      barMap.set(b.date, b);
      sortedDates.push(b.date);
    }
  }
  sortedDates.sort();

  const findBar = (dateStr) => {
    if (barMap.has(dateStr)) return barMap.get(dateStr);
    const targetMs = Date.parse(`${dateStr}T00:00:00Z`);
    for (let i = sortedDates.length - 1; i >= 0; i -= 1) {
      const candidate = sortedDates[i];
      if (candidate <= dateStr) {
        const diffDays = (targetMs - Date.parse(`${candidate}T00:00:00Z`)) / (24 * 60 * 60 * 1000);
        if (diffDays <= 7) return barMap.get(candidate);
        break;
      }
    }
    return null;
  };

  const markers = [];
  for (const t of trades) {
    if (!t || !['Buy', 'Sell', 'RightsExercise'].includes(t.type)) continue;
    const d = new Date(t.date);
    if (Number.isNaN(d.getTime())) continue;
    const dateKey = d.toISOString().slice(0, 10);
    const rawPrice = Number(t.price || 0);
    if (!Number.isFinite(rawPrice) || rawPrice <= 0) continue;

    const bar = findBar(dateKey);
    const adjRatio = bar && bar.close > 0 ? bar.adjclose / bar.close : 1;
    markers.push({
      date: dateKey,
      type: t.type,
      shares: Number(t.shares || 0),
      rawPrice: round2(rawPrice),
      adjustedPrice: round2(rawPrice * adjRatio),
    });
  }

  return markers.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Computes position concentration against total equities market value.
 * Returns 0 for non-held watchlist tickers, or null when price or totalEquitiesMarketValue is invalid/<=0.
 */
function computeConcentration({ isHeld, positionMarketValue, totalEquitiesMarketValue, price }) {
  if (!isHeld) return 0;
  if (
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(totalEquitiesMarketValue) ||
    totalEquitiesMarketValue <= 0 ||
    !Number.isFinite(positionMarketValue) ||
    positionMarketValue < 0
  ) {
    return null;
  }
  return round2((positionMarketValue / totalEquitiesMarketValue) * 100);
}

/**
 * Computes completed-iteration Stock Win Rate (1 completed Trade.iteration = 1 result).
 * Coalesces `trade.underlyingStockCode || trade.stockCode` so both standard equity trades and rights trades
 * group cleanly under their canonical ticker (W5b MAJOR-2).
 */
function computeIterationWinRate(trades = [], costBasisMethod = 'average') {
  const groups = new Map();
  for (const t of Array.isArray(trades) ? trades : []) {
    if (!t) continue;
    const canonicalCode = (t.underlyingStockCode || t.stockCode || '').toUpperCase().trim();
    if (!canonicalCode) continue;
    const broker = t.broker || 'Default';
    const iter = t.iteration !== undefined && t.iteration !== null ? t.iteration : 0;
    const key = `${broker}::${canonicalCode}::${iter}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  let wins = 0;
  let breakEven = 0;
  let losses = 0;
  let openIterations = 0;
  const iterations = [];

  for (const [key, iterTrades] of groups.entries()) {
    const costRes = calculateCostBasis(iterTrades, costBasisMethod);
    const hasRealizedActivity =
      costRes.totalSharesSold > 0 || (costRes.rightsSummary && costRes.rightsSummary.rightsRealizedPL !== 0);

    if (costRes.currentShares > 0) {
      openIterations += 1;
      continue;
    }

    if (!hasRealizedActivity) continue;

    // Aggregate fill-boundary canonical integer piastres symmetrically
    const pnlInPiastres = toCanonicalPiastresSymmetric(costRes.tradingPL);
    let outcome = 'Break-Even';
    if (pnlInPiastres > 0) {
      wins += 1;
      outcome = 'Win';
    } else if (pnlInPiastres < 0) {
      losses += 1;
      outcome = 'Loss';
    } else {
      breakEven += 1;
    }

    iterations.push({
      key,
      outcome,
      realizedPnLInPiastres: pnlInPiastres,
      realizedPnL: pnlInPiastres / 100,
    });
  }

  const decidedCount = wins + losses;
  const winRatePct = decidedCount > 0 ? round2((wins / decidedCount) * 100) : null;

  return {
    wins,
    breakEven,
    losses,
    completedCount: wins + breakEven + losses,
    openIterations,
    winRatePct,
    iterations,
  };
}

/**
 * Strict Ordered Signal Precedence Table (Rules 0-5; first match wins — ADR-04):
 * Rule 0: Invalid/non-positive price or non-finite required SMAs -> Watch ("Invalid or unavailable price data")
 * Rule 1: < 50 bars or non-finite RSI-14 -> Watch ("Insufficient history (< 50 sessions)")
 * Rule 2: (concentration !== null && concentration > 25) || (rsi14 > 70 && price > sma20 * 1.15) -> Trim Alert
 * Rule 3: rsi14 < 35 && price < sma50 -> Accumulate Zone
 * Rule 4: price >= sma50 && rsi14 <= 70 -> Bullish Trend / Hold
 * Rule 5: Default fallback -> Watch
 */
function evaluateTechnicalSignal({ price, barsCount, sma20, sma50, rsi14, concentration }) {
  // Rule 0: Market-data validity guard (prevents JS null < positiveNumber coercion)
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return {
      signal: 'Watch',
      reason: 'Invalid or unavailable price data',
      rule: 0,
    };
  }

  // Rule 1: Minimum history guard
  if (!Number.isFinite(barsCount) || barsCount < 50 || rsi14 === null || !Number.isFinite(rsi14)) {
    return {
      signal: 'Watch',
      reason: 'Insufficient history (< 50 sessions)',
      rule: 1,
    };
  }

  // Rule 0b: Required SMAs must be finite when evaluating Rules 2-4
  if (typeof sma20 !== 'number' || !Number.isFinite(sma20) || typeof sma50 !== 'number' || !Number.isFinite(sma50)) {
    return {
      signal: 'Watch',
      reason: 'Invalid or unavailable price data',
      rule: 0,
    };
  }

  // Rule 2: Concentration or overbought extension -> Trim Alert
  if (
    (typeof concentration === 'number' && Number.isFinite(concentration) && concentration > 25) ||
    (rsi14 > 70 && price > sma20 * 1.15)
  ) {
    return {
      signal: 'Trim Alert',
      reason:
        typeof concentration === 'number' && concentration > 25
          ? `Position concentration (${concentration}%) exceeds 25% threshold`
          : 'Overbought RSI (> 70) with price extended > 15% above SMA20',
      rule: 2,
    };
  }

  // Rule 3: Oversold pullback below SMA50 (Rule 2 already guarantees concentration <= 25%)
  if (rsi14 < 35 && price < sma50) {
    return {
      signal: 'Accumulate Zone',
      reason: 'Oversold RSI (< 35) below SMA50 within concentration limit',
      rule: 3,
    };
  }

  // Rule 4: Healthy uptrend
  if (price >= sma50 && rsi14 <= 70) {
    return {
      signal: 'Bullish Trend / Hold',
      reason: 'Price at or above SMA50 with non-overbought RSI (<= 70)',
      rule: 4,
    };
  }

  // Rule 5: Default fallback
  return {
    signal: 'Watch',
    reason: 'Neutral technical posture',
    rule: 5,
  };
}

/**
 * Full single-ticker technical analysis on the consistent `adjclose` basis.
 */
function analyzeStockBars({
  bars = [],
  trades = [],
  isHeld = false,
  positionMarketValue = 0,
  totalEquitiesMarketValue = 0,
  costBasisMethod = 'average',
}) {
  const validBars = (Array.isArray(bars) ? bars : [])
    .filter((b) => b && typeof b.date === 'string' && Number.isFinite(b.adjclose) && b.adjclose > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const adjCloses = validBars.map((b) => b.adjclose);
  const latestBar = validBars.length > 0 ? validBars[validBars.length - 1] : null;
  const price = latestBar ? latestBar.adjclose : null;

  const sma20 = computeSma(adjCloses, 20);
  const sma50 = computeSma(adjCloses, 50);
  const sma200 = computeSma(adjCloses, 200);
  const rsi14 = computeWilderRsi14(adjCloses);
  const { high52w, low52w } = compute52WeekRange(adjCloses);

  const concentration = computeConcentration({
    isHeld,
    positionMarketValue,
    totalEquitiesMarketValue,
    price,
  });

  const signalResult = evaluateTechnicalSignal({
    price,
    barsCount: validBars.length,
    sma20,
    sma50,
    rsi14,
    concentration,
  });

  const markers = transformTradeMarkersToAdjClose(trades, validBars);
  const winRate = computeIterationWinRate(trades, costBasisMethod);

  return {
    barsCount: validBars.length,
    latestAdjClose: price,
    latestRawClose: latestBar ? latestBar.close : null,
    indicators: {
      sma20,
      sma50,
      sma200,
      rsi14,
      high52w,
      low52w,
    },
    concentration,
    ...signalResult,
    markers,
    winRate,
    disclaimer: TECHNICAL_SIGNALS_DISCLAIMER,
  };
}

module.exports = {
  TECHNICAL_SIGNALS_DISCLAIMER,
  toCanonicalPiastresSymmetric,
  computeSma,
  computeSmaSeries,
  computeWilderRsi14,
  compute52WeekRange,
  transformTradeMarkersToAdjClose,
  computeConcentration,
  computeIterationWinRate,
  evaluateTechnicalSignal,
  analyzeStockBars,
};
