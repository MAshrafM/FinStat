// backend/utils/currencyUtils.js

/**
 * Converts an EGP amount to integer piastres (1 EGP = 100 piastres) to avoid floating-point errors.
 * Uses sign-preserving magnitude-scaled epsilon rounding and rejects non-finite numbers (AUD2-FUNC-020).
 * @param {number|string|null|undefined} egpAmount
 * @returns {number} Integer amount in piastres
 */
const toPiastres = (egpAmount) => {
  if (egpAmount === undefined || egpAmount === null || egpAmount === '') {
    return 0;
  }
  const num = Number(egpAmount);
  if (!Number.isFinite(num)) return 0;
  const absScaled = Math.abs(num) * 100;
  const rounded = Math.sign(num) * Math.round(absScaled + Number.EPSILON * Math.max(100, absScaled));
  return rounded === 0 ? 0 : rounded;
};

/**
 * Converts an integer piastres amount back to an EGP decimal number.
 * @param {number|string|null|undefined} piastres
 * @returns {number} EGP amount as decimal number
 */
const fromPiastres = (piastres) => {
  if (piastres === undefined || piastres === null || piastres === '') {
    return 0;
  }
  const num = Number(piastres);
  if (!Number.isFinite(num)) return 0;
  return Number((num / 100).toFixed(2));
};

module.exports = {
  toPiastres,
  fromPiastres,
};
