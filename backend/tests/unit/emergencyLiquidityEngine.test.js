// backend/tests/unit/emergencyLiquidityEngine.test.js
const {
  computeEmergencyLiquidity,
  isEgyptWeekday,
  computeMf5ArrivalDate,
} = require('../../utils/emergencyLiquidityEngine');

describe('Egypt Emergency Cash / Liquidity Ladder Engine (Golden Calendar Tests)', () => {
  const BASE_HOLDINGS = [
    { id: 'curr_1', name: 'USD Cash', assetType: 'Currency', currentValue: 10000 },
    { id: 'gold_1', name: '24K Bar', assetType: 'Gold', currentValue: 15000 },
    { id: 'mf_4', name: 'NBE MF 4', symbol: 'NBE4', assetType: 'Mutual Fund', currentValue: 5000 },
    { id: 'mf_fawry', name: 'Fawry Yawmy', symbol: 'FAWRY', assetType: 'Mutual Fund', currentValue: 6000 },
    { id: 'mf_tamayoz', name: 'Tamayoz Fund', symbol: 'TAMAYOZ', assetType: 'Mutual Fund', currentValue: 7000 },
    { id: 'mf_5', name: 'NBE MF 5', symbol: 'NBE5', assetType: 'Mutual Fund', currentValue: 8000 },
    { id: 'stock_thndr', name: 'COMI (Thndr)', symbol: 'COMI', broker: 'Thndr', assetType: 'Stock', currentValue: 20000 },
    { id: 'stock_telda', name: 'TMGH (Telda)', symbol: 'TMGH', broker: 'Telda', assetType: 'Stock', currentValue: 9000 },
    {
      id: 'frac_unlocked',
      name: 'SAFE Unlocked Unit',
      assetType: 'Real Estate',
      currentValue: 12000,
      purchaseDate: '2026-01-01T00:00:00Z', // > 6 months before Dec 2026
    },
    {
      id: 'frac_locked',
      name: 'SAFE Locked Unit',
      assetType: 'Real Estate',
      currentValue: 11000,
      purchaseDate: '2026-10-01T00:00:00Z', // < 6 months before Dec 2026 (unlocks 2027-04-01)
    },
    { id: 'cert_1', name: 'NBE 27% Cert', assetType: 'Certificate', currentValue: 50000 },
    { id: 're_1', name: 'Owned Apartment', assetType: 'Real Estate', currentValue: 500000 },
  ];

  test('Egypt Sunday–Thursday weekday calendar check', () => {
    // 2026-12-20 = Sunday, 2026-12-24 = Thursday, 2026-12-25 = Friday, 2026-12-26 = Saturday
    expect(isEgyptWeekday(new Date('2026-12-20T00:00:00Z'))).toBe(true);
    expect(isEgyptWeekday(new Date('2026-12-24T00:00:00Z'))).toBe(true);
    expect(isEgyptWeekday(new Date('2026-12-25T00:00:00Z'))).toBe(false);
    expect(isEgyptWeekday(new Date('2026-12-26T00:00:00Z'))).toBe(false);
  });

  test('Monday (2026-12-21 Cairo): Fawry=0d, Thndr/Telda/Tamayoz=2d, MF 5=6d (Sun Dec 27), Unlocked Fractional=7d', () => {
    const res = computeEmergencyLiquidity({
      netWorth: { liquidBank: 30000, liquidCash: 0, liquidPrepaid: 0, brokerCash: 0, lendingReceivables: 4000 },
      holdings: BASE_HOLDINGS,
      now: new Date('2026-12-21T10:00:00+02:00'), // Monday
    });

    expect(res.asOfDate).toBe('2026-12-21');
    expect(res.asOfWeekday).toBe('Monday');

    // Today (0d): Liquid 30k + USD 10k + Gold 15k + MF4 5k + Fawry 6k = 66,000
    expect(res.stages.today.cumulativeAmount).toBe(66000);

    // Within 3 Days (<=3d): + Thndr 20k (Wed Dec 23, 2d) + Telda 9k (Wed Dec 23, 2d) + Tamayoz 7k (Wed Dec 23, 2d) = +36k -> 102,000
    expect(res.stages.within3Days.incrementalAmount).toBe(36000);
    expect(res.stages.within3Days.cumulativeAmount).toBe(102000);

    // Within 7 Days (<=7d): + MF5 8k (Sun Dec 27, 6d) + Unlocked Fractional 12k (Mon Dec 28, 7d) = +20k -> 122,000
    expect(res.stages.within7Days.incrementalAmount).toBe(20000);
    expect(res.stages.within7Days.cumulativeAmount).toBe(122000);
    expect(res.totalLiquidatable7d).toBe(122000);

    // Beyond 7 Days: 0 on Monday
    expect(res.beyond7Days.amount).toBe(0);

    // Illiquid / Locked: Cert 50k + Owned RE 500k + Locked Fractional 11k + Receivables 4k = 565,000
    expect(res.illiquid.amount).toBe(565000);
    const lockedFrac = res.illiquid.items.find((i) => i.id === 'frac_locked');
    expect(lockedFrac.lockUntilDate).toBe('2027-04-01');
  });

  test('Thursday (2026-12-24 Cairo): Thndr/Tamayoz cross Fri–Sat weekend (4d -> Mon Dec 28), Telda is 2d (Sat Dec 26), MF 5 misses Sun–Wed window (10d -> Sun Jan 3)', () => {
    const res = computeEmergencyLiquidity({
      netWorth: { liquidBank: 10000, liquidCash: 0, liquidPrepaid: 0, brokerCash: 0, lendingReceivables: 0 },
      holdings: BASE_HOLDINGS,
      now: new Date('2026-12-24T12:00:00+02:00'), // Thursday
    });

    expect(res.asOfWeekday).toBe('Thursday');

    // Today (0d): Liquid 10k + USD 10k + Gold 15k + MF4 5k + Fawry 6k = 46,000
    expect(res.stages.today.cumulativeAmount).toBe(46000);

    // Within 3 Days: Telda (Thu + 2 cal days = Sat Dec 26 = 2d) -> 9,000
    expect(res.stages.within3Days.incrementalAmount).toBe(9000);
    expect(res.stages.within3Days.items[0].earliestArrivalDate).toBe('2026-12-26');

    // Within 7 Days: Thndr (20k, Mon Dec 28 = 4d) + Tamayoz (7k, Mon Dec 28 = 4d) + Unlocked Frac (12k, 7d) = 39,000
    expect(res.stages.within7Days.incrementalAmount).toBe(39000);
    expect(res.totalLiquidatable7d).toBe(94000);

    // MF 5 on Thursday -> next sell window Sun Dec 27 -> settles Sun Jan 3 (10 days -> beyond7Days!)
    expect(res.beyond7Days.amount).toBe(8000);
    expect(res.beyond7Days.items[0].earliestArrivalDate).toBe('2027-01-03');
    expect(res.beyond7Days.items[0].calendarDays).toBe(10);
  });

  test('Friday (2026-12-25 Cairo): MF 4 stays 0d, Fawry moves to Sunday (2d), Thndr/Tamayoz move to Tuesday (4d), Telda moves to Tuesday (4d)', () => {
    const res = computeEmergencyLiquidity({
      netWorth: { liquidBank: 5000, liquidCash: 0, liquidPrepaid: 0, brokerCash: 0, lendingReceivables: 0 },
      holdings: BASE_HOLDINGS,
      now: new Date('2026-12-25T15:00:00+02:00'), // Friday
    });

    expect(res.asOfWeekday).toBe('Friday');
    // Today (0d): Liquid 5k + USD 10k + Gold 15k + MF4 5k = 35,000 (Fawry NOT today on Friday!)
    expect(res.stages.today.cumulativeAmount).toBe(35000);

    // Within 3 Days: Fawry (Sun Dec 27 = 2d) = 6,000
    expect(res.stages.within3Days.incrementalAmount).toBe(6000);
    expect(res.stages.within3Days.items[0].earliestArrivalDate).toBe('2026-12-27');

    // MF 5 on Friday -> Sun Jan 3 (9d)
    const mf5Arrival = computeMf5ArrivalDate(new Date('2026-12-25T00:00:00Z'));
    expect(mf5Arrival.toISOString().slice(0, 10)).toBe('2027-01-03');
  });
});
