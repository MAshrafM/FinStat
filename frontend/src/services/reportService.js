// frontend/src/services/reportService.js
import apiClient from './apiClient';

/**
 * Fetches the annual statutory Egyptian tax summary report for a given calendar year.
 * Passes `suppressToast: true` by default so 404 (no brackets configured for that year)
 * renders an inline empty state instead of an error toast.
 *
 * @param {number|string} year - 4-digit calendar year (e.g., 2026)
 * @param {object} [options] - Optional apiClient options (e.g., `{ signal }`)
 * @returns {Promise<object>} Tax summary report payload
 */
export const getTaxSummaryReport = async (year, options = {}) => {
  const query = encodeURIComponent(year);
  return apiClient.get(`/reports/tax-summary?year=${query}`, {
    suppressToast: true,
    ...options,
  });
};

const reportService = {
  getTaxSummaryReport,
};

export default reportService;
