// backend/tests/unit/stockTechnicalMath.test.js
const {
  TECHNICAL_SIGNALS_DISCLAIMER,
  toCanonicalPiastresSymmetric,
  computeSma,
  computeWilderRsi14,
  compute52WeekRange,
  transformTradeMarkersToAdjClose,
  computeConcentration,
  computeIterationWinRate,
  evaluateTechnicalSignal,
  analyzeStockBars,
} = require('../../utils/stockTechnicalMath');

describe('Phase 5b (W5b U2 — Mandatory Pre-UI Golden Gate T10-Golden): Stock Technical Signals & Iteration Win Rate', () => {
  test('Golden 1: SMA-seeded Wilder RSI-14 matches independent textbook golden vector (Welles Wilder 1978)', () => {
    // Classic 15-bar Wilder golden series (14 changes -> SMA-seeded RSI-14 = 70.46)
    // Source: StockCharts / Wilder textbook example
    const wilderSeries = [
      44.34, 44.09, 44.15, 43.61, 44.33,
      44.83, 45.10, 45.42, 45.84, 46.08,
      45.89, 46.03, 45.61, 46.28, 46.28,
    ];
    expect(computeWilderRsi14(wilderSeries)).toBeCloseTo(70.46, 1);

    // 16th bar (46.00, -0.28 loss) -> Wilder smoothed RSI = 66.25
    const extended = [...wilderSeries, 46.0];
    expect(computeWilderRsi14(extended)).toBeCloseTo(66.25, 1);

    // Fewer than 15 bars -> null
    expect(computeWilderRsi14(wilderSeries.slice(0, 14))).toBeNull();
  });

  test('Golden 2: SMA 20/50/200 and 52W range on 250-day bars (and SMA200 = null when < 200 bars)', () => {
    const bars250 = Array.from({ length: 250 }, (_, i) => 100 + i);
    expect(computeSma(bars250, 20)).toBe(339.5);
    expect(computeSma(bars250, 50)).toBe(324.5);
    expect(computeSma(bars250, 200)).toBe(249.5);
    expect(compute52WeekRange(bars250)).toEqual({ high52w: 349, low52w: 100 });

    const bars60 = bars250.slice(0, 60);
    expect(computeSma(bars60, 200)).toBeNull();
  });

  test('Golden 3: Corporate-action split marker transform maps raw trade price onto adjclose scale', () => {
    // Before 2:1 split: raw close = 100, adjclose = 50 (ratio 0.5). Raw Buy @ 102 -> adjusted marker = 51!
    const bars = [
      { date: '2026-01-10', close: 100, adjclose: 50 },
      { date: '2026-06-10', close: 60, adjclose: 60 },
    ];
    const trades = [
      { date: '2026-01-10', type: 'Buy', shares: 100, price: 102 },
      { date: '2026-06-10', type: 'Sell', shares: 100, price: 62 },
    ];

    const markers = transformTradeMarkersToAdjClose(trades, bars);
    expect(markers).toEqual([
      { date: '2026-01-10', type: 'Buy', shares: 100, rawPrice: 102, adjustedPrice: 51 },
      { date: '2026-06-10', type: 'Sell', shares: 100, rawPrice: 62, adjustedPrice: 62 },
    ]);
  });

  test('Golden 4: Completed Trade.iteration Win Rate counts 3 partial exits as 1 cycle and classifies Break-Even & half-piastre boundaries symmetrically', () => {
    // Half-piastre symmetric boundary rounding: ±0.0049 -> 0, ±0.005 -> ±1, ±0.0051 -> ±1
    expect(toCanonicalPiastresSymmetric(0.0049)).toBe(0);
    expect(toCanonicalPiastresSymmetric(-0.0049)).toBe(0);
    expect(toCanonicalPiastresSymmetric(0.005)).toBe(1);
    expect(toCanonicalPiastresSymmetric(-0.005)).toBe(-1);
    expect(toCanonicalPiastresSymmetric(0.0051)).toBe(1);
    expect(toCanonicalPiastresSymmetric(-0.0051)).toBe(-1);

    const trades = [
      // Iteration 1: 1 Buy + 3 partial exits -> net Win (must count as 1 Win, NOT 3!)
      { _id: '1', date: '2026-01-01', broker: 'Thndr', stockCode: 'COMI', iteration: 1, type: 'Buy', shares: 300, price: 10, totalValue: 3000 },
      { _id: '2', date: '2026-01-05', broker: 'Thndr', stockCode: 'COMI', iteration: 1, type: 'Sell', shares: 100, price: 12, totalValue: 1200 },
      { _id: '3', date: '2026-01-06', broker: 'Thndr', stockCode: 'COMI', iteration: 1, type: 'Sell', shares: 100, price: 12, totalValue: 1200 },
      { _id: '4', date: '2026-01-07', broker: 'Thndr', stockCode: 'COMI', iteration: 1, type: 'Sell', shares: 100, price: 12, totalValue: 1200 },
      // Iteration 2: Exact Break-Even (0 P&L)
      { _id: '5', date: '2026-02-01', broker: 'Thndr', stockCode: 'COMI', iteration: 2, type: 'Buy', shares: 100, price: 10, totalValue: 1000 },
      { _id: '6', date: '2026-02-05', broker: 'Thndr', stockCode: 'COMI', iteration: 2, type: 'Sell', shares: 100, price: 10, totalValue: 1000 },
      // Iteration 3: Loss (-100 EGP)
      { _id: '7', date: '2026-03-01', broker: 'Thndr', stockCode: 'COMI', iteration: 3, type: 'Buy', shares: 100, price: 10, totalValue: 1000 },
      { _id: '8', date: '2026-03-05', broker: 'Thndr', stockCode: 'COMI', iteration: 3, type: 'Sell', shares: 100, price: 9, totalValue: 900 },
      // Iteration 4: Still open (excluded from completed win rate)
      { _id: '9', date: '2026-04-01', broker: 'Thndr', stockCode: 'COMI', iteration: 4, type: 'Buy', shares: 50, price: 10, totalValue: 500 },
    ];

    const res = computeIterationWinRate(trades, 'average');
    expect(res.wins).toBe(1);
    expect(res.breakEven).toBe(1);
    expect(res.losses).toBe(1);
    expect(res.completedCount).toBe(3);
    expect(res.openIterations).toBe(1);
    expect(res.winRatePct).toBe(50); // 1 / (1 + 1) = 50%
  });

  test('Golden 5: Rule 0 invalid-price guard blocks null/undefined/NaN/0/-10 from ever triggering Accumulate/Trim/Bullish', () => {
    const invalidPrices = [null, undefined, NaN, 0, -10];
    for (const badPrice of invalidPrices) {
      const res = evaluateTechnicalSignal({
        price: badPrice,
        barsCount: 100,
        sma20: 50,
        sma50: 55,
        rsi14: 25, // would falsely satisfy RSI < 35 && null < 55 without Rule 0!
        concentration: 10,
      });
      expect(res.signal).toBe('Watch');
      expect(res.reason).toBe('Invalid or unavailable price data');
      expect(res.rule).toBe(0);
    }
  });

  test('Golden 6: Strict Ordered Signal Precedence (Rules 1-5) including exact 25% boundary, concentration=30% + bullish, watchlist concentration=0, and <50 bars', () => {
    // Rule 1: < 50 bars -> Watch
    expect(
      evaluateTechnicalSignal({ price: 50, barsCount: 49, sma20: 48, sma50: 45, rsi14: 60, concentration: 10 }).signal
    ).toBe('Watch');

    // Rule 2: concentration = 30% overrides bullish trend -> Trim Alert
    expect(
      evaluateTechnicalSignal({ price: 60, barsCount: 100, sma20: 55, sma50: 50, rsi14: 55, concentration: 30 }).signal
    ).toBe('Trim Alert');

    // Rule 3 exact boundary: concentration === 25% (NOT > 25%) + RSI < 35 & price < SMA50 -> Accumulate Zone
    expect(
      evaluateTechnicalSignal({ price: 45, barsCount: 100, sma20: 48, sma50: 50, rsi14: 30, concentration: 25 }).signal
    ).toBe('Accumulate Zone');

    // Watchlist (concentration = 0) + RSI < 35 & price < SMA50 -> Accumulate Zone
    expect(
      computeConcentration({ isHeld: false, positionMarketValue: 0, totalEquitiesMarketValue: 100000, price: 45 })
    ).toBe(0);
    expect(
      computeConcentration({ isHeld: true, positionMarketValue: 10000, totalEquitiesMarketValue: 0, price: 45 })
    ).toBeNull();

    // Rule 4: price >= SMA50 && RSI <= 70 -> Bullish Trend / Hold
    expect(
      evaluateTechnicalSignal({ price: 52, barsCount: 100, sma20: 51, sma50: 50, rsi14: 55, concentration: 15 }).signal
    ).toBe('Bullish Trend / Hold');

    // Rule 5: unmatched (price < SMA50, RSI 50) -> Watch
    expect(
      evaluateTechnicalSignal({ price: 45, barsCount: 100, sma20: 48, sma50: 50, rsi14: 50, concentration: 10 }).signal
    ).toBe('Watch');
  });

  test('analyzeStockBars attaches FRA-safe non-advisory disclaimer', () => {
    const res = analyzeStockBars({ bars: [], trades: [] });
    expect(res.signal).toBe('Watch');
    expect(res.disclaimer).toBe(TECHNICAL_SIGNALS_DISCLAIMER);
  });
});
