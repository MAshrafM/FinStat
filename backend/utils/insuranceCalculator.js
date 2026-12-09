// backend/utils/insuranceCalculator.js

/**
 * Calculates social insurance contributions for employee and employer.
 * 
 * @param {number} monthlyInsurableIncome - The insurable monthly income in EGP
 * @param {Object} insuranceConfig - Config object containing { employeeShare, employerShare, minInsurableIncome, maxInsurableIncome }
 * @returns {Object} { insurableIncome, cappedInsurableIncome, employeeContribution, employerContribution, employeeShareRate, employerShareRate }
 */
/**
 * Parses a share rate, falling back when null/undefined/empty/non-finite
 * while preserving explicit 0 (AUD2-FUNC-021).
 */
function parseShareRate(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function calculateInsurance(monthlyInsurableIncome = 0, insuranceConfig = {}) {
  const rawIncome = Math.max(0, Number(monthlyInsurableIncome) || 0);
  const rawEmpShare = parseShareRate(insuranceConfig.employeeShare, 11);
  const rawEmprShare = parseShareRate(insuranceConfig.employerShare, 18.75);

  if (rawIncome === 0) {
    return {
      insurableIncome: 0,
      cappedInsurableIncome: 0,
      employeeContribution: 0,
      employerContribution: 0,
      employeeShareRate: rawEmpShare,
      employerShareRate: rawEmprShare,
    };
  }

  const minCap = insuranceConfig.minInsurableIncome !== undefined && insuranceConfig.minInsurableIncome !== null
    ? Math.max(0, Number(insuranceConfig.minInsurableIncome) || 0)
    : 2000;
  const maxCap = insuranceConfig.maxInsurableIncome !== undefined && insuranceConfig.maxInsurableIncome !== null
    ? Number(insuranceConfig.maxInsurableIncome)
    : Infinity;

  // Apply floor and ceiling
  let capped = rawIncome;
  if (minCap > 0 && capped < minCap) {
    capped = minCap;
  }
  if (maxCap > 0 && capped > maxCap) {
    capped = maxCap;
  }

  const empFraction = rawEmpShare > 1 ? rawEmpShare / 100 : rawEmpShare;
  const emprFraction = rawEmprShare > 1 ? rawEmprShare / 100 : rawEmprShare;

  const employeeContribution = Math.round(capped * empFraction * 100) / 100;
  const employerContribution = Math.round(capped * emprFraction * 100) / 100;

  return {
    insurableIncome: Math.round(rawIncome * 100) / 100,
    cappedInsurableIncome: Math.round(capped * 100) / 100,
    employeeContribution,
    employerContribution,
    employeeShareRate: rawEmpShare,
    employerShareRate: rawEmprShare,
  };
}

module.exports = {
  calculateInsurance,
};
