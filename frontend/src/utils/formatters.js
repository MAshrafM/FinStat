// frontend/src/utils/formatters.js

/**
 * Formats a numeric amount as a currency string (defaults to EGP for FinStat).
 * Example: formatCurrency(1234.56) -> "EGP 1,234.56"
 * @param {number|string} amount The number to format.
 * @param {string} [currency='EGP'] ISO 4217 currency code.
 * @returns {string} The formatted currency string.
 */
export const formatCurrency = (amount, currency = 'EGP') => {
  const parsed = Number(amount);
  const number = Number.isFinite(parsed) ? parsed : 0;

  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency || 'EGP',
  })
    .format(number)
    .replace(/\u00a0/g, ' ');
};

/**
 * Formats a date string or Date object into DD/MM/YYYY format.
 * @param {string | Date} dateInput - The date to format.
 * @returns {string} The formatted date string.
 */
export const formatDate = (dateInput) => {
  if (!dateInput) return '';
  const date = new Date(dateInput);
  // Get UTC parts to avoid timezone issues
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0'); // Month is 0-indexed
  const year = date.getUTCFullYear();
  return `${day}/${month}/${year}`;
};

/**
 * Formats a date for use in an HTML date input (YYYY-MM-DD).
 * @param {string | Date} dateInput - The date to format.
 * @returns {string} The formatted date string.
 */
export const formatDateForInput = (dateInput) => {
  if (!dateInput) return '';
  const date = new Date(dateInput);
  return date.toISOString().split('T')[0];
};