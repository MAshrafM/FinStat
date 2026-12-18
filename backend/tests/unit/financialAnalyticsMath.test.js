// backend/tests/unit/financialAnalyticsMath.test.js
const {
  FIRE_DISCLAIMER,
  classifyCashFlowForTwr,
  computeHouseholdTwr,
  simulateFireProjection,
  computeIncomeMix,
  detectSpendingAnomalies,
} = require('../../utils/financialAnalyticsMath');

describe('financialAnalyticsMath (Phase 4 W4 U3 — Mandatory Pre-UI Golden Gate T8-Golden)', () => {
  describe('classifyCashFlowForTwr', () => {
    test('classifies all 5 economic categories + manual reconciliation + linked refund reversals', () => {
      expect(classifyCashFlowForTwr({ kind: 'external_contribution', amountInPiastres: 1500000 })).toEqual({
        category: 'external_contribution',
        cfInPiastres: 1500000,
      });
      expect(classifyCashFlowForTwr({ kind: 'external_withdrawal', amountInPiastres: 500000 })).toEqual({
        category: 'external_withdrawal',
        cfInPiastres: -500000,
      });
      expect(classifyCashFlowForTwr({ kind: 'internal_transfer', amountInPiastres: 2000000 })).toEqual({
        category: 'internal_transfer',
        cfInPiastres: 0,
      });
      expect(classifyCashFlowForTwr({ kind: 'retained_investment_income', amountInPiastres: 350000 })).toEqual({
        category: 'retained_investment_income',
        cfInPiastres: 0,
      });
      expect(classifyCashFlowForTwr({ kind: 'valuation_change', amountInPiastres: 900000 })).toEqual({
        category: 'valuation_change',
        cfInPiastres: 0,
      });
      expect(
        classifyCashFlowForTwr({ kind: 'manual_reconciliation', amountInPiastres: 2000000, direction: 'inflow' })
      ).toEqual({
        category: 'manual_reconciliation',
        cfInPiastres: 2000000,
      });
      expect(
        classifyCashFlowForTwr({ kind: 'manual_reconciliation', amountInPiastres: 500000, direction: 'outflow' })
      ).toEqual({
        category: 'manual_reconciliation',
        cfInPiastres: -500000,
      });
      expect(classifyCashFlowForTwr({ kind: 'linked_expense_refund', amountInPiastres: 100000 })).toEqual({
        category: 'external_withdrawal_reversal',
        cfInPiastres: 100000,
      });
      expect(classifyCashFlowForTwr({ kind: 'linked_investment_refund', amountInPiastres: 400000 })).toEqual({
        category: 'internal_transfer_reversal',
        cfInPiastres: 0,
      });
    });
  });

  describe('computeHouseholdTwr — Golden Vectors', () => {
    test('returns normalized insufficient_history when fewer than 2 snapshots exist', () => {
      expect(computeHouseholdTwr({ snapshots: [], cashFlows: [] })).toEqual({
        series: [],
        cumulativeReturnPct: null,
        twrStatus: 'insufficient_history',
        approximatedIntervals: [],
      });
      expect(
        computeHouseholdTwr({
          snapshots: [{ date: '2026-12-10', netWorthInPiastres: 10000000 }],
          cashFlows: [],
        })
      ).toEqual({
        series: [],
        cumulativeReturnPct: null,
        twrStatus: 'insufficient_history',
        approximatedIntervals: [],
      });
    });

    test('Golden 1: +20,000 EGP manual balance reconciliation yields exactly 0% TWR return', () => {
      const res = computeHouseholdTwr({
        snapshots: [
          { date: '2026-12-01', netWorthInPiastres: 10000000 }, // 100,000 EGP
          { date: '2026-12-02', netWorthInPiastres: 12000000 }, // 120,000 EGP after +20k reconciliation
        ],
        cashFlows: [
          { date: '2026-12-02', kind: 'manual_reconciliation', amountInPiastres: 2000000, direction: 'inflow' },
        ],
      });

      expect(res.twrStatus).toBe('ok');
      expect(res.cumulativeReturnPct).toBe(0);
      expect(res.series[1].periodReturnPct).toBe(0);
    });

    test('Golden 2: Real estate purchase funded from bank account (internal transfer) causes 0% TWR distortion', () => {
      // Day 1 NW = 500k (bank 500k); Day 2 buys 300k property from bank -> NW still 500k, internal transfer CF=0
      const res = computeHouseholdTwr({
        snapshots: [
          { date: '2026-12-01', netWorthInPiastres: 50000000 },
          { date: '2026-12-02', netWorthInPiastres: 50000000 },
        ],
        cashFlows: [{ date: '2026-12-02', kind: 'internal_transfer', amountInPiastres: 30000000 }],
      });

      expect(res.cumulativeReturnPct).toBe(0);
      expect(res.series[1].periodReturnPct).toBe(0);
    });

    test('Golden 3: Tracked non-SAFE net rental income counts as investment return (CF=0)', () => {
      // Day 1 NW = 100,000 EGP; Day 2 receives 5,000 EGP net rent from tracked property -> NW = 105,000 EGP -> +5% return
      const res = computeHouseholdTwr({
        snapshots: [
          { date: '2026-12-01', netWorthInPiastres: 10000000 },
          { date: '2026-12-02', netWorthInPiastres: 10500000 },
        ],
        cashFlows: [{ date: '2026-12-02', kind: 'retained_investment_income', amountInPiastres: 500000 }],
      });

      expect(res.cumulativeReturnPct).toBe(5);
      expect(res.series[1].periodReturnPct).toBe(5);
    });

    test('Golden 4: Linked expense refund offsets original withdrawal; linked investment refund has CF=0', () => {
      // Day 1 NW = 100k; Day 2 expense -10k + linked expense refund +10k + linked investment refund (CF=0) -> NW = 100k -> 0% return
      const res = computeHouseholdTwr({
        snapshots: [
          { date: '2026-12-01', netWorthInPiastres: 10000000 },
          { date: '2026-12-02', netWorthInPiastres: 10000000 },
        ],
        cashFlows: [
          { date: '2026-12-02', kind: 'external_withdrawal', amountInPiastres: 1000000 },
          { date: '2026-12-02', kind: 'linked_expense_refund', amountInPiastres: 1000000 },
          { date: '2026-12-02', kind: 'linked_investment_refund', amountInPiastres: 2500000 },
        ],
      });

      expect(res.cumulativeReturnPct).toBe(0);
    });

    test('Golden 5: Multi-day snapshot gap uses exact Modified Dietz R_MD and flags isApproximated: true', () => {
      // D = 10 days (Dec 01 -> Dec 11), BMV = 100,000 EGP, EMV = 126,000 EGP
      // Flow on Dec 03 (d_i = 2): +20,000 EGP external contribution -> w_i = (10 - 2)/10 = 0.8
      // R_MD = (126000 - 100000 - 20000) / (100000 + 0.8 * 20000) = 6000 / 116000 = 5.1724%
      const res = computeHouseholdTwr({
        snapshots: [
          { date: '2026-12-01', netWorthInPiastres: 10000000 },
          { date: '2026-12-11', netWorthInPiastres: 12600000 },
        ],
        cashFlows: [{ date: '2026-12-03', kind: 'external_contribution', amountInPiastres: 2000000 }],
      });

      expect(res.approximatedIntervals).toEqual([{ fromDate: '2026-12-01', toDate: '2026-12-11', gapDays: 10 }]);
      expect(res.series[1].isApproximated).toBe(true);
      expect(res.series[1].periodReturnPct).toBeCloseTo(5.1724, 3);
      expect(res.cumulativeReturnPct).toBeCloseTo(5.17, 2);
    });

    test('Golden 6: Non-positive base (NW_{t-1} + CF_t <= 0) triggers clean reset_after_nonpositive_base', () => {
      const res = computeHouseholdTwr({
        snapshots: [
          { date: '2026-12-01', netWorthInPiastres: -500000 }, // -5,000 EGP
          { date: '2026-12-02', netWorthInPiastres: 1000000 }, // +10,000 EGP
          { date: '2026-12-03', netWorthInPiastres: 1100000 }, // +10% after reset
        ],
        cashFlows: [],
      });

      expect(res.twrStatus).toBe('reset_after_nonpositive_base');
      expect(res.series[1].reset).toBe(true);
      expect(res.series[1].periodReturnPct).toBeNull();
      expect(res.series[2].periodReturnPct).toBe(10);
      expect(res.cumulativeReturnPct).toBe(10);
    });
  });

  describe('simulateFireProjection — Golden Vectors', () => {
    test('Golden 7: NetAnnualSpending / SWR, ex-distribution real return, ±3pp scenarios, liquidity haircut, and disclaimer', () => {
      // AnnualLivingSpending = 360,000 EGP, ProjectedNetRentalIncome = 120,000 EGP -> NetAnnualSpending = 240,000
      // SWR = 4% -> FIRE Target = 240,000 / 0.04 = 6,000,000 EGP
      // W_0 = 2,000,000 EGP with 10% liquidity haircut -> startingCapital = 1,800,000 EGP
      // r_nom = 18%, inflation = 12% -> r_real = 1.18 / 1.12 - 1 = 5.357142857% (~5.36%)
      // Year 1 base wealth = 1,800,000 * (1.18 / 1.12) + 12 * 25,000 = 1,896,428.57 + 300,000 = 2,196,428.57
      const res = simulateFireProjection({
        investableNetAssets: 2000000,
        annualLivingSpending: 360000,
        projectedNetRentalIncome: 120000,
        monthlySavings: 25000,
        nominalReturnPct: 18,
        inflationPct: 12,
        swrPct: 4,
        liquidityHaircutPct: 10,
        horizonYears: 30,
      });

      expect(res.startingCapital).toBe(1800000);
      expect(res.netAnnualSpending).toBe(240000);
      expect(res.fireTarget).toBe(6000000);
      expect(res.realReturnPct).toBeCloseTo(5.36, 2);
      expect(res.scenarios.conservative.realReturnPct).toBeCloseTo(2.36, 2);
      expect(res.scenarios.optimistic.realReturnPct).toBeCloseTo(8.36, 2);
      expect(res.scenarios.base.curve[1].projectedWealth).toBeCloseTo(2196428.57, 1);
      expect(res.scenarios.optimistic.yearsToFire).toBeLessThanOrEqual(res.scenarios.base.yearsToFire);
      expect(res.scenarios.base.yearsToFire).toBeLessThanOrEqual(res.scenarios.conservative.yearsToFire);
      expect(res.disclaimer).toBe(FIRE_DISCLAIMER);
    });

    test('caps horizonYears at 50 and handles zero NetAnnualSpending when rent covers expenses', () => {
      const res = simulateFireProjection({
        investableNetAssets: 500000,
        annualLivingSpending: 100000,
        projectedNetRentalIncome: 150000,
        horizonYears: 99,
      });

      expect(res.horizonYears).toBe(50);
      expect(res.netAnnualSpending).toBe(0);
      expect(res.fireTarget).toBe(0);
      expect(res.scenarios.base.yearsToFire).toBe(0);
    });
  });

  describe('computeIncomeMix — Golden Vectors', () => {
    test('Golden 8: 4-way Income Mix keeps Excluded transfers/redemptions/loan repayments out of recognized totals', () => {
      const res = computeIncomeMix([
        { category: 'Active', amountInPiastres: 6000000 }, // 60,000 EGP salary
        { category: 'Passive', amountInPiastres: 2000000 }, // 20,000 EGP SAFE + non-SAFE net rent + CD interest
        { category: 'RealizedCapitalGains', amountInPiastres: 2000000 }, // 20,000 EGP equity gains
        { category: 'Excluded', amountInPiastres: 50000000 }, // 500,000 EGP transfers + principal redemptions + loan repayments
      ]);

      expect(res.activeInPiastres).toBe(6000000);
      expect(res.passiveInPiastres).toBe(2000000);
      expect(res.capitalGainsInPiastres).toBe(2000000);
      expect(res.excludedInPiastres).toBe(50000000);
      expect(res.totalRecognizedInPiastres).toBe(10000000);
      expect(res.percentages).toEqual({ active: 60, passive: 20, capitalGains: 20 });
    });
  });

  describe('detectSpendingAnomalies — Golden Vectors', () => {
    test('Golden 9: Modified Z-Score (0.6745), minMonths=6, zero-MAD fallback, and zero-median 500 EGP materiality floor', () => {
      const res = detectSpendingAnomalies([
        // Case 1: < 6 months -> excluded into insufficientHistoryCategories
        {
          category: 'Travel',
          currentMonthInPiastres: 1000000,
          historyMonthsInPiastres: [100000, 100000, 100000, 100000, 100000],
        },
        // Case 2: Standard MAD > 0, median = 1000 EGP (100000p), MAD = 100 EGP (10000p)
        // Current = 1600 EGP (160000p) -> M = 0.6745 * 60000 / 10000 = 4.05 >= 3.5 -> Anomaly!
        {
          category: 'Groceries',
          currentMonthInPiastres: 160000,
          historyMonthsInPiastres: [90000, 90000, 100000, 100000, 110000, 110000],
        },
        // Case 3: Zero-MAD, median = 2000 EGP (200000p), current = 3500 EGP (> 1.5x) -> Anomaly!
        {
          category: 'Utilities',
          currentMonthInPiastres: 350000,
          historyMonthsInPiastres: [200000, 200000, 200000, 200000, 200000, 200000],
        },
        // Case 4: Zero-median, current = 400 EGP (40000p < 50000p materiality floor) -> NOT flagged
        {
          category: 'Parking',
          currentMonthInPiastres: 40000,
          historyMonthsInPiastres: [0, 0, 0, 0, 0, 10000],
        },
        // Case 5: Zero-median, current = 800 EGP (80000p >= 50000p AND > 1.5 * mean 1666.67p) -> Anomaly!
        {
          category: 'Car Repair',
          currentMonthInPiastres: 80000,
          historyMonthsInPiastres: [0, 0, 0, 0, 0, 10000],
        },
      ]);

      expect(res.accountStatus).toBe('ok');
      expect(res.insufficientHistoryCategories).toEqual([
        { category: 'Travel', monthsAvailable: 5, minMonthsRequired: 6 },
      ]);

      const flaggedNames = res.anomalies.map((a) => a.category);
      expect(flaggedNames).toEqual(expect.arrayContaining(['Groceries', 'Utilities', 'Car Repair']));
      expect(flaggedNames).not.toContain('Parking');
      expect(flaggedNames).not.toContain('Travel');

      const groceries = res.anomalies.find((a) => a.category === 'Groceries');
      expect(groceries.modifiedZScore).toBeCloseTo(4.05, 2);
      expect(groceries.ruleTriggered).toBe('modified_z_score');

      const utilities = res.anomalies.find((a) => a.category === 'Utilities');
      expect(utilities.ruleTriggered).toBe('zero_mad_ratio_fallback');

      const repair = res.anomalies.find((a) => a.category === 'Car Repair');
      expect(repair.ruleTriggered).toBe('zero_median_materiality_floor');
    });

    test('returns accountStatus=insufficient_history when no category has >= 6 months of history', () => {
      const res = detectSpendingAnomalies([
        { category: 'Food', currentMonthInPiastres: 50000, historyMonthsInPiastres: [40000, 45000] },
      ]);
      expect(res.accountStatus).toBe('insufficient_history');
      expect(res.anomalies).toEqual([]);
    });
  });
});
