// frontend/src/pages/salary/__tests__/paycheckFormHelpers.test.js
import {
  normalizePayDateInput,
  sanitizeComponents,
  extractProfileSalaryValues,
  computeLiveEstimate,
} from '../paycheckFormHelpers';

describe('Phase A2-7a [AUD2-FE-007]: paycheckFormHelpers Unit Tests', () => {
  test('normalizePayDateInput normalizes YYYY-MM-DD strings and Date instances to UTC midday', () => {
    expect(normalizePayDateInput('2026-08-15')).toBe('2026-08-15T12:00:00.000Z');
    expect(normalizePayDateInput(new Date(2026, 7, 15))).toBe('2026-08-15T12:00:00.000Z');
    expect(normalizePayDateInput('')).toMatch(/^\d{4}-\d{2}-\d{2}T12:00:00\.000Z$/);
  });

  test('sanitizeComponents filters empty names and coerces numeric defaults', () => {
    expect(sanitizeComponents(null)).toEqual([]);
    const out = sanitizeComponents([
      { name: '  Basic Salary  ', value: '12000' },
      { name: '   ', value: 500 },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(
      expect.objectContaining({
        name: 'Basic Salary',
        value: 12000,
        category: 'basic',
        isTaxable: true,
        isInsurable: true,
      })
    );
  });

  test('extractProfileSalaryValues extracts components and legacy fallback fields', () => {
    const empty = extractProfileSalaryValues(null);
    expect(empty.basic).toBe(0);

    const legacy = extractProfileSalaryValues({
      basicSalaryInPiastres: 1000000,
      basicProduction: 2000,
      meal: 500,
    });
    expect(legacy.basic).toBe(10000);
    expect(legacy.production).toBe(2000);
    expect(legacy.components.length).toBeGreaterThanOrEqual(3);
  });

  test('computeLiveEstimate computes Regular, Basic Months, and Bond Distribution gross & net', () => {
    const comps = [
      { name: 'Basic', category: 'basic', value: 10000 },
      { name: 'Loan Ded', category: 'deduction', value: 500 },
    ];
    const reg = computeLiveEstimate(comps, { disbursementType: 'Regular', priorYtdGross: 20000 });
    expect(reg.grossSalary).toBe(10000);
    expect(reg.netPay).toBe(9500);
    expect(reg.cumulativeYtdGross).toBe(30000);

    const basicMonths = computeLiveEstimate(comps, {
      disbursementType: 'Basic Months',
      multiplier: 2,
      unitRate: 10000,
    });
    expect(basicMonths.grossSalary).toBe(20000);
    expect(basicMonths.includeTax).toBe(true);
    expect(basicMonths.includeInsurance).toBe(false);

    const bonds = computeLiveEstimate(comps, {
      disbursementType: 'Bond Distribution',
      multiplier: 50,
      unitRate: 10,
    });
    expect(bonds.grossSalary).toBe(500);
    expect(bonds.includeTax).toBe(false);
  });
});
