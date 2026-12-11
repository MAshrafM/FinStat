// frontend/src/utils/__tests__/formattersAndHelper.test.js
import { formatCurrency } from '../formatters';
import * as helper from '../helper';

describe('Phase A2-5b: formatCurrency (EGP default) & helper.js normDiv Parity (T5)', () => {
  test('formatCurrency defaults to EGP (never hardcoding $) and supports explicit currency override', () => {
    const egpFormatted = formatCurrency(1234.56);
    expect(egpFormatted).toContain('EGP');
    expect(egpFormatted).toContain('1,234.56');
    expect(egpFormatted).not.toContain('$');

    const usdFormatted = formatCurrency(100, 'USD');
    expect(usdFormatted).toBe('$100.00');

    // Safely handles null/undefined/NaN
    expect(formatCurrency(null)).toContain('0.00');
    expect(formatCurrency(Number.NaN)).toContain('0.00');
  });

  test('normDiv returns numeric 0 on zero/invalid denominator and removes typo safePercet', () => {
    expect(helper.normDiv(100, 0)).toBe(0);
    expect(typeof helper.normDiv(100, 0)).toBe('number');
    expect(helper.normDiv(100, 25)).toBe(4);
    expect(helper.safePercet).toBeUndefined();
    expect(helper.safePercentage(150, 100)).toBe('50.00');
  });
});
