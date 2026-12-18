// backend/tests/unit/rightsAccountingEngine.test.js
const { calculateCostBasis } = require('../../utils/costBasisEngine');
const { applyReturnOfCapitalReduction } = require('../../utils/rightsAccountingEngine');

describe('Phase 5a (W5a U2 — Mandatory Pre-UI Golden Gate T10b-Golden): EGX Subscription Rights Accounting', () => {
  const METHODS = ['average', 'fifo', 'lifo'];

  test('Scenario 1: Exercising granted rights adds new shares at (subscriptionCash + fees) across all cost basis methods', () => {
    // Buy 100 COMI @ 50 EGP = 5,000 EGP; granted 100 COMI_R1; exercise 100 rights -> 100 shares @ 10 EGP + 20 EGP fees = 1,020 EGP
    // Total shares = 200, total cost basis = 6,020 EGP (avg = 30.10 EGP)
    const trades = [
      { _id: '1', date: '2026-01-01', type: 'Buy', stockCode: 'COMI', shares: 100, price: 50, totalValue: 5000, totalValueInPiastres: 500000 },
      { _id: '2', date: '2026-02-01', type: 'RightsGrant', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 100, shares: 100, totalValue: 0, totalValueInPiastres: 0 },
      { _id: '3', date: '2026-02-10', type: 'RightsExercise', stockCode: 'COMI', underlyingStockCode: 'COMI', rightsUnits: 100, shares: 100, price: 10, fees: 20, totalValue: 1020, totalValueInPiastres: 102000 },
    ];

    for (const method of METHODS) {
      const res = calculateCostBasis(trades, method);
      expect(res.currentShares).toBe(200);
      expect(res.remainingCostBasis).toBe(6020);
      expect(res.tradingPL).toBe(0);
      expect(res.rightsSummary.remainingRights).toBe(0);
    }
  });

  test('Scenario 2a: Selling granted rights (Return of Capital) reduces underlying cost basis proportionally with 0-piastre remainder conservation', () => {
    // 3 open lots: 100 @ 10 (1000 EGP), 100 @ 10 (1000 EGP), 100 @ 10 (1000 EGP) -> total = 3,000 EGP
    // Sell granted rights for 100.00 EGP (10,000 piastres) -> 10000 / 3 = 3333p each + 1p remainder to largest/first lot!
    const lots = [
      { remainingShares: 100, price: 10, totalValue: 1000 },
      { remainingShares: 100, price: 10, totalValue: 1000 },
      { remainingShares: 100, price: 10, totalValue: 1000 },
    ];
    const roc = applyReturnOfCapitalReduction(lots, 10000);
    expect(roc.costBasisReductionInPiastres).toBe(10000);
    expect(roc.excessRealizedGainInPiastres).toBe(0);

    const remainingPiastres = lots.reduce((sum, l) => sum + Math.round(l.remainingShares * l.price * 100), 0);
    expect(remainingPiastres).toBe(290000); // Exactly 300,000 - 10,000 = 290,000 piastres (0 drift!)
    for (const lot of lots) {
      expect(lot.price).toBeGreaterThanOrEqual(0);
    }
  });

  test('Scenario 2b: Selling granted rights exceeding open cost basis floors cost basis at 0 and books excess as realized gain', () => {
    // Buy 100 @ 10 EGP = 1,000 EGP; granted 100 rights; sell granted rights for 1,500 EGP net
    // -> Cost basis reduced by 1,000 EGP to 0; excess 500 EGP booked as realized gain!
    const trades = [
      { _id: '1', date: '2026-01-01', type: 'Buy', stockCode: 'COMI', shares: 100, price: 10, totalValue: 1000, totalValueInPiastres: 100000 },
      { _id: '2', date: '2026-02-01', type: 'RightsGrant', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 100, shares: 100, totalValue: 0, totalValueInPiastres: 0 },
      { _id: '3', date: '2026-02-05', type: 'RightsSell', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 100, shares: 100, totalValue: 1500, totalValueInPiastres: 150000, rightsSource: 'granted' },
    ];

    for (const method of METHODS) {
      const res = calculateCostBasis(trades, method);
      expect(res.currentShares).toBe(100);
      expect(res.remainingCostBasis).toBe(0);
      expect(res.tradingPL).toBe(500);
      expect(res.rightsSummary.returnOfCapitalReduction).toBe(1000);
      expect(res.rightsSummary.rightsRealizedPL).toBe(500);
      expect(res.costBasisLots[0].price).toBe(0);
    }
  });

  test('Scenario 3a: Buying tradable rights on EGX and selling them books standard realized P&L', () => {
    // Buy 200 COMI_R1 @ 2 EGP + 10 fees = 410 EGP; sell 200 COMI_R1 @ 3 EGP - 10 fees = 590 EGP -> +180 EGP P&L
    const trades = [
      { _id: '1', date: '2026-02-01', type: 'RightsBuy', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 200, shares: 200, price: 2, fees: 10, totalValue: 410, totalValueInPiastres: 41000 },
      { _id: '2', date: '2026-02-05', type: 'RightsSell', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 200, shares: 200, price: 3, fees: 10, totalValue: 590, totalValueInPiastres: 59000 },
    ];

    const res = calculateCostBasis(trades, 'fifo');
    expect(res.currentShares).toBe(0);
    expect(res.tradingPL).toBe(180);
    expect(res.rightsSummary.remainingRights).toBe(0);
  });

  test('Scenario 3b: Exercising mixed granted + purchased rights rolls purchased-rights cost basis into new underlying shares', () => {
    // Granted 50 rights (0 cost) + Bought 50 rights (250 EGP cost) = 100 rights
    // Exercise all 100 rights into 100 shares @ 10 EGP + 15 fees = 1,015 EGP cash
    // Rolled cost basis of new 100 shares = 1,015 + 250 = 1,265 EGP (12.65 EGP/share)
    const trades = [
      { _id: '1', date: '2026-02-01', type: 'RightsGrant', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 50, shares: 50, totalValue: 0, totalValueInPiastres: 0 },
      { _id: '2', date: '2026-02-02', type: 'RightsBuy', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 50, shares: 50, price: 5, totalValue: 250, totalValueInPiastres: 25000 },
      { _id: '3', date: '2026-02-10', type: 'RightsExercise', stockCode: 'COMI', underlyingStockCode: 'COMI', rightsUnits: 100, shares: 100, price: 10, fees: 15, totalValue: 1015, totalValueInPiastres: 101500 },
    ];

    for (const method of METHODS) {
      const res = calculateCostBasis(trades, method);
      expect(res.currentShares).toBe(100);
      expect(res.remainingCostBasis).toBe(1265);
      expect(res.tradingPL).toBe(0);
      expect(res.rightsSummary.remainingRights).toBe(0);
    }
  });

  test('Scenario 4: Expiring unexercised rights worthless books 0 P&L for granted rights and realized loss for purchased rights', () => {
    // Granted 50 rights (0 cost) + Bought 100 rights (300 EGP cost); expire all 150 worthless -> -300 EGP realized loss
    const trades = [
      { _id: '1', date: '2026-02-01', type: 'RightsGrant', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 50, shares: 50, totalValue: 0, totalValueInPiastres: 0 },
      { _id: '2', date: '2026-02-02', type: 'RightsBuy', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 100, shares: 100, price: 3, totalValue: 300, totalValueInPiastres: 30000 },
      { _id: '3', date: '2026-02-20', type: 'RightsExpire', stockCode: 'COMI_R1', underlyingStockCode: 'COMI', rightsUnits: 150, shares: 150, totalValue: 0, totalValueInPiastres: 0 },
    ];

    const res = calculateCostBasis(trades, 'fifo');
    expect(res.currentShares).toBe(0);
    expect(res.tradingPL).toBe(-300);
    expect(res.rightsSummary.remainingRights).toBe(0);
    expect(res.rightsSummary.rightsRealizedPL).toBe(-300);
  });
});
