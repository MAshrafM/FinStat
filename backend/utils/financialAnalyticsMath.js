// backend/utils/financialAnalyticsMath.js
/**
 * Pure, deterministic financial analytics math engines (Phase 4 — R8-2 / ADR-03).
 * Zero database calls, zero side effects. Must pass 100% of golden-case unit tests
 * (financialAnalyticsMath.test.js) before UI exposure.
 */

const FIRE_DISCLAIMER =
  'Illustrative mathematical projection only — not financial, tax, or investment advice. Starting capital reflects Estimated Investable Net Assets (excluding primary residence and receivables), not immediately available cash.';

function round2(val) {
  return Math.round(Number(val) * 100) / 100;
}

function round4(val) {
  return Math.round(Number(val) * 10000) / 10000;
}

function calendarDaysBetween(fromDateStr, toDateStr) {
  const fromMs = Date.parse(`${fromDateStr}T00:00:00Z`);
  const toMs = Date.parse(`${toDateStr}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / (24 * 60 * 60 * 1000));
}

/**
 * Classifies a domain cash-flow event into its Household Net Worth TWR category and signed CF_t (in piastres).
 *
 * Five economic categories + performance-neutral manual reconciliations + linked refund reversals:
 * 1. external_contribution (+CF)
 * 2. external_withdrawal (-CF)
 * 3. internal_transfer (CF = 0)
 * 4. retained_investment_income (CF = 0; counts as investment return — incl. SAFE & tracked non-SAFE net rent)
 * 5. valuation_change (CF = 0; counts as investment return)
 * + manual_reconciliation (signed ±CF so manual balance correction yields 0% TWR return)
 * + linked_expense_refund (+CF reversing original external withdrawal)
 * + linked_investment_refund (CF = 0 reversing original internal capital transfer)
 */
function classifyCashFlowForTwr(event) {
  if (!event || typeof event !== 'object') {
    return { category: 'unknown', cfInPiastres: 0 };
  }

  const rawAmt = Math.round(Number(event.amountInPiastres) || 0);
  const absAmt = Math.abs(rawAmt);

  switch (event.kind) {
    case 'external_contribution':
      return { category: 'external_contribution', cfInPiastres: absAmt };
    case 'external_withdrawal':
      return { category: 'external_withdrawal', cfInPiastres: -absAmt };
    case 'internal_transfer':
      return { category: 'internal_transfer', cfInPiastres: 0 };
    case 'retained_investment_income':
      return { category: 'retained_investment_income', cfInPiastres: 0 };
    case 'valuation_change':
      return { category: 'valuation_change', cfInPiastres: 0 };
    case 'manual_reconciliation': {
      let signed = rawAmt;
      if (event.direction === 'inflow') signed = absAmt;
      else if (event.direction === 'outflow') signed = -absAmt;
      return { category: 'manual_reconciliation', cfInPiastres: signed };
    }
    case 'linked_expense_refund':
      return { category: 'external_withdrawal_reversal', cfInPiastres: absAmt };
    case 'linked_investment_refund':
      return { category: 'internal_transfer_reversal', cfInPiastres: 0 };
    default:
      return { category: 'unknown', cfInPiastres: 0 };
  }
}

/**
 * Computes Household Net Worth Time-Weighted Return (TWR) across daily snapshots and dated cash flows.
 * - Daily steps (D === 1): r_t = NW_t / (NW_{t-1} + CF_t) - 1 (start-of-day convention)
 * - Multi-day gaps (D > 1): Modified Dietz R_MD = (EMV - BMV - sum(CF_i)) / (BMV + sum(w_i * CF_i))
 *   where w_i = (D - d_i) / D and isApproximated = true
 * - Non-positive base (denom <= 0): resets chain with twrStatus = 'reset_after_nonpositive_base'
 * - Fewer than 2 snapshots: returns normalized insufficient_history object
 */
function computeHouseholdTwr({ snapshots = [], cashFlows = [] } = {}) {
  if (!Array.isArray(snapshots) || snapshots.length < 2) {
    return {
      series: [],
      cumulativeReturnPct: null,
      twrStatus: 'insufficient_history',
      approximatedIntervals: [],
    };
  }

  // Deduplicate by date (keep last) and sort chronologically
  const snapByDate = new Map();
  for (const s of snapshots) {
    if (!s || typeof s.date !== 'string') continue;
    const nw = Math.round(Number(s.netWorthInPiastres));
    if (!Number.isFinite(nw)) continue;
    snapByDate.set(s.date, { date: s.date, netWorthInPiastres: nw });
  }

  const orderedSnaps = Array.from(snapByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  if (orderedSnaps.length < 2) {
    return {
      series: [],
      cumulativeReturnPct: null,
      twrStatus: 'insufficient_history',
      approximatedIntervals: [],
    };
  }

  const normalizedFlows = (Array.isArray(cashFlows) ? cashFlows : [])
    .filter((f) => f && typeof f.date === 'string')
    .map((f) => {
      const cfInPiastres = Number.isFinite(f.cfInPiastres)
        ? Math.round(f.cfInPiastres)
        : classifyCashFlowForTwr(f).cfInPiastres;
      return { date: f.date, cfInPiastres };
    });

  const series = [
    {
      date: orderedSnaps[0].date,
      periodReturnPct: 0,
      cumulativeReturnPct: 0,
      isApproximated: false,
      reset: false,
    },
  ];

  const approximatedIntervals = [];
  let growthFactor = 1.0;
  let twrStatus = 'ok';

  for (let i = 1; i < orderedSnaps.length; i += 1) {
    const prev = orderedSnaps[i - 1];
    const curr = orderedSnaps[i];
    const bmv = prev.netWorthInPiastres;
    const emv = curr.netWorthInPiastres;
    const gapDays = calendarDaysBetween(prev.date, curr.date);
    if (gapDays <= 0) continue;

    const intervalFlows = normalizedFlows.filter((f) => f.date > prev.date && f.date <= curr.date);

    if (gapDays === 1) {
      const cfTotal = intervalFlows.reduce((acc, f) => acc + f.cfInPiastres, 0);
      const denom = bmv + cfTotal;
      if (denom <= 0) {
        growthFactor = 1.0;
        twrStatus = 'reset_after_nonpositive_base';
        series.push({
          date: curr.date,
          periodReturnPct: null,
          cumulativeReturnPct: 0,
          isApproximated: false,
          reset: true,
        });
      } else {
        const periodReturn = emv / denom - 1;
        growthFactor *= 1 + periodReturn;
        series.push({
          date: curr.date,
          periodReturnPct: round4(periodReturn * 100),
          cumulativeReturnPct: round2((growthFactor - 1) * 100),
          isApproximated: false,
          reset: false,
        });
      }
    } else {
      // Multi-day gap: Modified Dietz R_MD = (EMV - BMV - sum(CF_i)) / (BMV + sum(w_i * CF_i))
      let sumCf = 0;
      let weightedCf = 0;
      for (const flow of intervalFlows) {
        const di = calendarDaysBetween(prev.date, flow.date);
        const wi = (gapDays - di) / gapDays;
        sumCf += flow.cfInPiastres;
        weightedCf += wi * flow.cfInPiastres;
      }

      approximatedIntervals.push({
        fromDate: prev.date,
        toDate: curr.date,
        gapDays,
      });

      const denom = bmv + weightedCf;
      if (denom <= 0) {
        growthFactor = 1.0;
        twrStatus = 'reset_after_nonpositive_base';
        series.push({
          date: curr.date,
          periodReturnPct: null,
          cumulativeReturnPct: 0,
          isApproximated: true,
          reset: true,
        });
      } else {
        const rMd = (emv - bmv - sumCf) / denom;
        growthFactor *= 1 + rMd;
        series.push({
          date: curr.date,
          periodReturnPct: round4(rMd * 100),
          cumulativeReturnPct: round2((growthFactor - 1) * 100),
          isApproximated: true,
          reset: false,
        });
      }
    }
  }

  return {
    series,
    cumulativeReturnPct: round2((growthFactor - 1) * 100),
    twrStatus,
    approximatedIntervals,
  };
}

/**
 * Simulates FIRE accumulation curves using ex-distribution real returns (ADR-03 / R8-2):
 * - W_0 = Estimated Investable Net Assets (excluding primary residence, primary-residence mortgage, receivables)
 * - NetAnnualSpending = max(0, AnnualLivingSpending - ProjectedNetRentalIncome)
 * - FIRE Target = NetAnnualSpending / (swrPct / 100)
 * - r_real = (1 + r_nom) / (1 + inflation) - 1
 * - Scenarios: conservative (r_real - 0.03), base (r_real), optimistic (r_real + 0.03)
 * - Annualized end-of-year contribution approximation: W_y = W_{y-1} * (1 + r_real) + 12 * monthlySavings
 */
function simulateFireProjection({
  investableNetAssets = 0,
  annualLivingSpending = 0,
  projectedNetRentalIncome = 0,
  monthlySavings = 0,
  nominalReturnPct = 18,
  inflationPct = 12,
  swrPct = 4,
  liquidityHaircutPct = 0,
  horizonYears = 30,
} = {}) {
  const safeInvestable = Math.max(0, Number(investableNetAssets) || 0);
  const safeHaircut = Math.min(50, Math.max(0, Number(liquidityHaircutPct) || 0));
  const safeSpending = Math.max(0, Number(annualLivingSpending) || 0);
  const safeRent = Math.max(0, Number(projectedNetRentalIncome) || 0);
  const safeMonthlySavings = Number(monthlySavings) || 0;
  const safeNomPct = Number(nominalReturnPct);
  const safeInfPct = Number(inflationPct);
  const safeSwrPct = Math.max(0.5, Number(swrPct) || 4);
  const safeHorizon = Math.min(50, Math.max(1, Math.round(Number(horizonYears) || 30)));

  const startingCapital = round2(safeInvestable * (1 - safeHaircut / 100));
  const netAnnualSpending = round2(Math.max(0, safeSpending - safeRent));
  const fireTarget = round2(netAnnualSpending / (safeSwrPct / 100));
  const rRealBase = (1 + safeNomPct / 100) / (1 + safeInfPct / 100) - 1;
  const annualContribution = 12 * safeMonthlySavings;

  const projectScenario = (realRate) => {
    const curve = [];
    let wealth = startingCapital;
    let yearsToFire = wealth >= fireTarget ? 0 : null;

    curve.push({ year: 0, projectedWealth: round2(wealth) });

    for (let year = 1; year <= safeHorizon; year += 1) {
      wealth = wealth * (1 + realRate) + annualContribution;
      const roundedWealth = round2(wealth);
      curve.push({ year, projectedWealth: roundedWealth });
      if (yearsToFire === null && roundedWealth >= fireTarget) {
        yearsToFire = year;
      }
    }

    return {
      realReturnPct: round2(realRate * 100),
      yearsToFire,
      finalWealth: curve[curve.length - 1].projectedWealth,
      curve,
    };
  };

  return {
    investableNetAssets: round2(safeInvestable),
    liquidityHaircutPct: safeHaircut,
    startingCapital,
    annualLivingSpending: round2(safeSpending),
    projectedNetRentalIncome: round2(safeRent),
    netAnnualSpending,
    fireTarget,
    swrPct: safeSwrPct,
    nominalReturnPct: safeNomPct,
    inflationPct: safeInfPct,
    realReturnPct: round2(rRealBase * 100),
    horizonYears: safeHorizon,
    contributionConvention: 'annualized_end_of_year_real',
    returnBasis: 'ex_distribution_real_return',
    scenarios: {
      conservative: projectScenario(rRealBase - 0.03),
      base: projectScenario(rRealBase),
      optimistic: projectScenario(rRealBase + 0.03),
    },
    disclaimer: FIRE_DISCLAIMER,
  };
}

/**
 * Aggregates 4-way Income Mix in integer piastres (ADR-03 / R8-2):
 * Active, Passive (SAFE & tracked non-SAFE net rent, interest, dividends, coupons),
 * RealizedCapitalGains, and Excluded (transfers, principal redemptions, loan repayments).
 */
function computeIncomeMix(events = []) {
  let activeInPiastres = 0;
  let passiveInPiastres = 0;
  let capitalGainsInPiastres = 0;
  let excludedInPiastres = 0;

  for (const e of Array.isArray(events) ? events : []) {
    if (!e || typeof e !== 'object') continue;
    const amt = Math.round(Number(e.amountInPiastres) || 0);
    if (e.category === 'Active') activeInPiastres += amt;
    else if (e.category === 'Passive') passiveInPiastres += amt;
    else if (e.category === 'RealizedCapitalGains') capitalGainsInPiastres += amt;
    else if (e.category === 'Excluded') excludedInPiastres += amt;
  }

  const totalRecognizedInPiastres =
    activeInPiastres + passiveInPiastres + capitalGainsInPiastres;

  const pct = (val) =>
    totalRecognizedInPiastres > 0 ? round2((val / totalRecognizedInPiastres) * 100) : 0;

  return {
    activeInPiastres,
    passiveInPiastres,
    capitalGainsInPiastres,
    excludedInPiastres,
    totalRecognizedInPiastres,
    percentages: {
      active: pct(activeInPiastres),
      passive: pct(passiveInPiastres),
      capitalGains: pct(capitalGainsInPiastres),
    },
  };
}

function computeMedian(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Modified Z-Score MAD Spending Anomaly Detector (ADR-03 / R8-2):
 * - M_i = 0.6745 * (x_i - median) / MAD >= 3.5
 * - Requires minMonths (default 6) of prior monthly history per category
 * - Zero-MAD fallback (median > 0): flags when spend > median * 1.5
 * - Zero-median materiality floor (median === 0): flags when spend >= 500 EGP (50,000 piastres) AND spend > mean * 1.5
 */
function detectSpendingAnomalies(
  monthlyByCategory = [],
  { minMonths = 6, zThreshold = 3.5, materialityFloorInPiastres = 50000 } = {}
) {
  const safeList = Array.isArray(monthlyByCategory) ? monthlyByCategory : [];
  const insufficientHistoryCategories = [];
  const anomalies = [];
  let evaluatedCount = 0;

  for (const item of safeList) {
    if (!item || typeof item.category !== 'string') continue;
    const history = Array.isArray(item.historyMonthsInPiastres)
      ? item.historyMonthsInPiastres.map((v) => Math.max(0, Math.round(Number(v) || 0)))
      : [];
    const current = Math.max(0, Math.round(Number(item.currentMonthInPiastres) || 0));

    if (history.length < minMonths) {
      insufficientHistoryCategories.push({
        category: item.category,
        monthsAvailable: history.length,
        minMonthsRequired: minMonths,
      });
      continue;
    }

    evaluatedCount += 1;
    const median = computeMedian(history);
    const absDevs = history.map((v) => Math.abs(v - median));
    const mad = computeMedian(absDevs);
    const mean = history.reduce((acc, v) => acc + v, 0) / history.length;

    let isAnomaly = false;
    let modifiedZScore = null;
    let ruleTriggered = null;

    if (mad > 0) {
      modifiedZScore = round2((0.6745 * (current - median)) / mad);
      if (modifiedZScore >= zThreshold) {
        isAnomaly = true;
        ruleTriggered = 'modified_z_score';
      }
    } else if (median > 0) {
      if (current > median * 1.5) {
        isAnomaly = true;
        ruleTriggered = 'zero_mad_ratio_fallback';
      }
    } else if (current >= materialityFloorInPiastres && current > mean * 1.5) {
      isAnomaly = true;
      ruleTriggered = 'zero_median_materiality_floor';
    }

    if (isAnomaly) {
      const pctAboveMedian = median > 0 ? round2(((current - median) / median) * 100) : null;
      anomalies.push({
        category: item.category,
        currentMonthInPiastres: current,
        medianInPiastres: Math.round(median),
        madInPiastres: Math.round(mad),
        meanInPiastres: Math.round(mean),
        modifiedZScore,
        pctAboveMedian,
        ruleTriggered,
      });
    }
  }

  anomalies.sort((a, b) => {
    const scoreA = a.modifiedZScore ?? Number.POSITIVE_INFINITY;
    const scoreB = b.modifiedZScore ?? Number.POSITIVE_INFINITY;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return b.currentMonthInPiastres - a.currentMonthInPiastres;
  });

  const accountStatus = evaluatedCount === 0 ? 'insufficient_history' : 'ok';

  return {
    accountStatus,
    minMonthsRequired: minMonths,
    zThreshold,
    evaluatedCategoryCount: evaluatedCount,
    insufficientHistoryCategories,
    anomalies,
  };
}

module.exports = {
  FIRE_DISCLAIMER,
  classifyCashFlowForTwr,
  computeHouseholdTwr,
  simulateFireProjection,
  computeIncomeMix,
  detectSpendingAnomalies,
};
