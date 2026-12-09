// frontend/src/utils/payrollAnalyticsHelpers.js

const MONTH_NAME_MAP = {
  january: '01', jan: '01',
  february: '02', feb: '02',
  march: '03', mar: '03',
  april: '04', apr: '04',
  may: '05',
  june: '06', jun: '06',
  july: '07', jul: '07',
  august: '08', aug: '08',
  september: '09', sep: '09', sept: '09',
  october: '10', oct: '10',
  november: '11', nov: '11',
  december: '12', dec: '12',
};

/**
 * Extracts a canonical 'YYYY-MM' string from a paycheck record, supporting:
 * - Modern `period` ('2026-11', 'November 2026', 'Nov 2026')
 * - Legacy `month` ('2024-03')
 * - UTC date fallback (`payDate` or `date`)
 *
 * Returns null only if no valid period or date exists on the record.
 */
export function getPaycheckYearMonth(paycheck) {
  if (!paycheck || typeof paycheck !== 'object') return null;

  const candidates = [paycheck.period, paycheck.month];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // 1. ISO year-month prefix: '2026-11', '2026/11', or '2026-11-Bonus'
    const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})\b/);
    if (isoMatch) {
      const y = isoMatch[1];
      const m = Number(isoMatch[2]);
      if (m >= 1 && m <= 12) {
        return `${y}-${String(m).padStart(2, '0')}`;
      }
    }

    // 2. Named month + year: 'November 2026', 'Nov 2026', or 'Nov-2026'
    const namedMatch = trimmed.match(/^([A-Za-z]+)[\s-]+(\d{4})$/);
    if (namedMatch) {
      const m = MONTH_NAME_MAP[namedMatch[1].toLowerCase()];
      if (m) {
        return `${namedMatch[2]}-${m}`;
      }
    }
  }

  // 3. Fallback to payDate / date in UTC
  const rawDate = paycheck.payDate || paycheck.date;
  if (rawDate) {
    const d = new Date(rawDate);
    if (!Number.isNaN(d.getTime())) {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      return `${y}-${m}`;
    }
  }

  return null;
}

/**
 * Extracts the paycheck's net payout amount in EGP, supporting both modern
 * (`netPay` / `netPayInPiastres`) and legacy (`amount`) records.
 */
export function getPaycheckNetAmount(paycheck) {
  if (!paycheck || typeof paycheck !== 'object') return 0;

  const netPay = Number(paycheck.netPay);
  if (paycheck.netPay !== undefined && paycheck.netPay !== null && Number.isFinite(netPay) && netPay !== 0) {
    return netPay;
  }

  const amount = Number(paycheck.amount);
  if (paycheck.amount !== undefined && paycheck.amount !== null && Number.isFinite(amount) && amount !== 0) {
    return amount;
  }

  const netPiastres = Number(paycheck.netPayInPiastres);
  if (
    paycheck.netPayInPiastres !== undefined &&
    paycheck.netPayInPiastres !== null &&
    Number.isFinite(netPiastres) &&
    netPiastres !== 0
  ) {
    return netPiastres / 100;
  }

  return 0;
}

/**
 * Computes the Fiscal Year label ('FY YYYY-(YYYY+1)', July–June) from a canonical 'YYYY-MM' string
 * using pure integer math (timezone-safe).
 */
export function getFiscalYearLabel(yearMonth) {
  if (!yearMonth || !/^\d{4}-\d{2}$/.test(yearMonth)) return null;
  const [yearNum, monthNum] = yearMonth.split('-').map(Number);
  const startYear = monthNum < 7 ? yearNum - 1 : yearNum;
  return `FY ${startYear}-${startYear + 1}`;
}
