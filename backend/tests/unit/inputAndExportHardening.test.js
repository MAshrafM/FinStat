// backend/tests/unit/inputAndExportHardening.test.js
const exportRouter = require('../../routes/export');
const {
  exportExpendituresQuerySchema,
  exportTradesQuerySchema,
  exportFinancialLedgerQuerySchema,
} = require('../../validationSchemas/exportSchemas');
const { getClientIp } = require('../../utils/requestHelpers');
const { matchesRule, evaluateRules } = require('../../utils/ruleEngine');

const { escapeCsvValue } = exportRouter;

describe('Phase A2-1b Input & Export Hardening Unit Tests', () => {
  describe('escapeCsvValue — CWE-1236 CSV Formula Injection Neutralization', () => {
    it('prefixes formula-triggering string values with a single quote', () => {
      expect(escapeCsvValue('=1+1')).toBe("'=1+1");
      expect(escapeCsvValue('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
      expect(escapeCsvValue('-100+20')).toBe("'-100+20");
      expect(escapeCsvValue('@SUM(1,2)')).toBe('"\'@SUM(1,2)"');
      expect(escapeCsvValue('\tcmd')).toBe("'\tcmd");
      expect(escapeCsvValue('  =cmd|"/C calc"!A0')).toBe('"\'  =cmd|""/C calc""!A0"');
    });

    it('preserves numeric primitives (including negative balances) unprefixed', () => {
      expect(escapeCsvValue(-150.5)).toBe('-150.5');
      expect(escapeCsvValue(0)).toBe('0');
      expect(escapeCsvValue(4200)).toBe('4200');
    });

    it('formats Dates as ISO strings and escapes quotes/commas/newlines', () => {
      const dt = new Date('2026-05-01T12:00:00.000Z');
      expect(escapeCsvValue(dt)).toBe('2026-05-01T12:00:00.000Z');
      expect(escapeCsvValue('Hello, "World"')).toBe('"Hello, ""World"""');
      expect(escapeCsvValue(null)).toBe('');
      expect(escapeCsvValue(undefined)).toBe('');
    });
  });

  describe('exportSchemas — strict ISO-8601 & range validation', () => {
    it('accepts valid single-ended and bounded date/year filters', () => {
      expect(
        exportExpendituresQuerySchema.safeParse({ format: 'csv', startDate: '2026-01-01' }).success
      ).toBe(true);
      expect(
        exportTradesQuerySchema.safeParse({
          format: 'json',
          startDate: '2026-01-01',
          endDate: '2026-12-31',
          ticker: 'COMI',
        }).success
      ).toBe(true);
      expect(
        exportFinancialLedgerQuerySchema.safeParse({ startYear: '2024', endYear: '2026' }).success
      ).toBe(true);
    });

    it('rejects calendar rollovers, malformed dates, inverted ranges, and invalid formats', () => {
      expect(
        exportExpendituresQuerySchema.safeParse({ startDate: '2025-02-31' }).success
      ).toBe(false);
      expect(
        exportExpendituresQuerySchema.safeParse({ startDate: 'test 1' }).success
      ).toBe(false);
      expect(
        exportExpendituresQuerySchema.safeParse({
          startDate: '2026-12-31',
          endDate: '2026-01-01',
        }).success
      ).toBe(false);
      expect(
        exportFinancialLedgerQuerySchema.safeParse({ startYear: '2026', endYear: '2024' }).success
      ).toBe(false);
      expect(
        exportExpendituresQuerySchema.safeParse({ format: 'xlsx' }).success
      ).toBe(false);
    });
  });

  describe('getClientIp — honors req.ip and ignores spoofed x-forwarded-for', () => {
    it('returns req.ip even when x-forwarded-for is spoofed', () => {
      const req = {
        ip: '198.51.100.10',
        headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' },
        socket: { remoteAddress: '10.0.0.1' },
      };
      expect(getClientIp(req)).toBe('198.51.100.10');
    });

    it('falls back to socket.remoteAddress or unknown when req.ip is absent', () => {
      expect(getClientIp({ headers: {}, socket: { remoteAddress: '127.0.0.1' } })).toBe('127.0.0.1');
      expect(getClientIp({})).toBe('unknown');
    });
  });

  describe('ruleEngine — vm timeout ReDoS guard inside matchesRule & evaluateRules', () => {
    it('preserves case-insensitive regex matching in matchesRule and evaluateRules', () => {
      expect(matchesRule('Carrefour Maadi', 'regex', '^carrefour')).toBe(true);
      const matched = evaluateRules(
        { description: 'UBER TRIP CAIRO' },
        [{ operator: 'regex', value: 'uber', field: 'description', category: 'Transport', priority: 10 }]
      );
      expect(matched).not.toBeNull();
      expect(matched.category).toBe('Transport');
    });

    it('aborts catastrophic backtracking ReDoS patterns safely without hanging', () => {
      const start = Date.now();
      const result = matchesRule('aaaaaaaaaaaaaaaaaaaaaaaaaaaa!', 'regex', '^(a+)+$');
      const elapsed = Date.now() - start;
      expect(result).toBe(false);
      expect(elapsed).toBeLessThan(1000);
    });
  });
});
