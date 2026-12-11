// frontend/src/pages/salary/paycheckFormHelpers.js
import {
  Calendar,
  CreditCard,
  Building,
  Briefcase,
  TrendingUp,
  Award,
  Layers,
  Sparkles,
  Gift,
} from 'lucide-react';

export const normalizePayDateInput = (val) => {
  if (!val) {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}T12:00:00.000Z`;
  }
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(val)) {
      return `${val.slice(0, 10)}T12:00:00.000Z`;
    }
    const parsed = new Date(val);
    if (!isNaN(parsed.getTime())) {
      const year = parsed.getFullYear();
      const month = String(parsed.getMonth() + 1).padStart(2, '0');
      const day = String(parsed.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}T12:00:00.000Z`;
    }
  }
  if (val instanceof Date && !isNaN(val.getTime())) {
    const year = val.getFullYear();
    const month = String(val.getMonth() + 1).padStart(2, '0');
    const day = String(val.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}T12:00:00.000Z`;
  }
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}T12:00:00.000Z`;
};

export const formatCurrency = (amount) => {
  const num = Number(amount) || 0;
  return num.toLocaleString('en-US', {
    style: 'currency',
    currency: 'EGP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

export const sanitizeComponents = (components) => {
  if (!Array.isArray(components)) return [];
  return components
    .filter((c) => c && c.name && c.name.trim() !== '')
    .map((c) => ({
      ...c,
      name: c.name.trim(),
      value: Number(c.value) || 0,
      category: c.category || 'basic',
      type: c.type || 'fixed',
      calculationBasis: c.calculationBasis || 'gross',
      isTaxable: c.isTaxable !== false,
      isInsurable: c.isInsurable !== false,
      isActive: c.isActive !== false,
    }));
};

export const extractProfileSalaryValues = (profileObj) => {
  let basic = 0;
  let production = 0;
  let surplus = 0;
  let sectorBonus = 0;
  let individualBonus = 0;
  let endOfYearBonus = 0;
  let prepaid = 0;
  let bonds = 0;
  let components = [];

  if (!profileObj) {
    return { basic, production, surplus, sectorBonus, individualBonus, endOfYearBonus, prepaid, bonds, components };
  }

  const targetObj = Array.isArray(profileObj)
    ? (profileObj.find((p) => p && p.isDefault) || profileObj[0] || {})
    : profileObj;

  const cur = targetObj.currentSalary || targetObj.salaryHistory?.[0] || targetObj.salaryDetails || targetObj;

  if (cur.basicSalary !== undefined && cur.basicSalary !== null) basic = Number(cur.basicSalary) || 0;
  else if (cur.basicSalaryInPiastres) basic = Number(cur.basicSalaryInPiastres) / 100;

  if (cur.basicProduction !== undefined && cur.basicProduction !== null) production = Number(cur.basicProduction) || 0;
  else if (cur.basicProductionInPiastres) production = Number(cur.basicProductionInPiastres) / 100;

  if (cur.surplus !== undefined && cur.surplus !== null) surplus = Number(cur.surplus) || 0;
  if (cur.sectorBonus !== undefined && cur.sectorBonus !== null) sectorBonus = Number(cur.sectorBonus) || 0;
  if (cur.individualBonus !== undefined && cur.individualBonus !== null) individualBonus = Number(cur.individualBonus) || 0;
  if (cur.endOfYearBonus !== undefined && cur.endOfYearBonus !== null) endOfYearBonus = Number(cur.endOfYearBonus) || 0;
  if (cur.prepaid !== undefined && cur.prepaid !== null) prepaid = Number(cur.prepaid) || 0;
  else if (cur.prepaidInPiastres) prepaid = Number(cur.prepaidInPiastres) / 100;

  if (cur.bonds !== undefined && cur.bonds !== null) bonds = Number(cur.bonds) || 0;
  else if (cur.bondsInPiastres) bonds = Number(cur.bondsInPiastres) / 100;

  if (Array.isArray(targetObj.components) && targetObj.components.length > 0) {
    components = targetObj.components.map((c) => ({
      name: c.name,
      value: Number(c.value) || 0,
      category: c.category || 'basic',
      type: c.type || 'fixed',
      calculationBasis: c.calculationBasis || 'gross',
      isTaxable: c.isTaxable !== false,
      isInsurable: c.isInsurable !== false,
      isActive: c.isActive !== false,
    }));

    const basicComp = components.find((c) => c.category === 'basic' || /basic(\s+salary)?/i.test(c.name));
    if (basicComp && (!basic || basicComp.value > 0)) basic = Number(basicComp.value) || 0;

    const prodComp = components.find((c) => /production/i.test(c.name));
    if (prodComp && (!production || prodComp.value > 0)) production = Number(prodComp.value) || 0;

    const bondsComp = components.find((c) => /bond/i.test(c.name));
    if (bondsComp && (!bonds || bondsComp.value > 0)) bonds = Number(bondsComp.value) || 0;
  }

  if (components.length === 0) {
    if (basic > 0) components.push({ name: 'Basic Salary', category: 'basic', type: 'fixed', value: basic, isTaxable: true, isInsurable: true, isActive: true });
    if (production > 0) components.push({ name: 'Basic Production', category: 'bonus', type: 'fixed', value: production, isTaxable: true, isInsurable: false, isActive: true });
    if (cur.variables) components.push({ name: 'Variable Pay', category: 'allowance', type: 'fixed', value: Number(cur.variables) || 0, isTaxable: true, isInsurable: true, isActive: true });
    if (cur.meal) components.push({ name: 'Meal Allowance', category: 'allowance', type: 'fixed', value: Number(cur.meal) || 0, isTaxable: false, isInsurable: false, isActive: true });
    if (cur.environment) components.push({ name: 'Work Environment', category: 'allowance', type: 'fixed', value: Number(cur.environment) || 0, isTaxable: true, isInsurable: false, isActive: true });
    if (cur.shift) components.push({ name: 'Shift Allowance', category: 'allowance', type: 'fixed', value: Number(cur.shift) || 0, isTaxable: true, isInsurable: false, isActive: true });
    if (cur.supervising) components.push({ name: 'Supervising Allowance', category: 'allowance', type: 'fixed', value: Number(cur.supervising) || 0, isTaxable: true, isInsurable: false, isActive: true });
    if (cur.others) components.push({ name: 'Other Allowances', category: 'allowance', type: 'fixed', value: Number(cur.others) || 0, isTaxable: true, isInsurable: false, isActive: true });
  }

  return { basic, production, surplus, sectorBonus, individualBonus, endOfYearBonus, prepaid, bonds, components };
};

export const DISBURSEMENT_TYPES = [
  { id: 'Regular', label: 'Regular Paycheck', icon: Briefcase, desc: 'Full monthly salary components (Tax, SI, and Martyrs Fund)' },
  { id: 'Basic Months', label: 'Basic Months', icon: Calendar, desc: 'Basic salary multiplied by N months with tax deduction' },
  { id: 'Basic Production', label: 'Basic Production', icon: Layers, desc: 'Basic production component multiplied by N months' },
  { id: 'Sector Bonus', label: 'Sector Bonus', icon: Building, desc: 'Sector performance bonus with tax deduction' },
  { id: 'Individual Bonus', label: 'Individual Bonus', icon: Award, desc: 'Individual achievement bonus with tax deduction' },
  { id: 'Surplus', label: 'Surplus', icon: TrendingUp, desc: 'Company surplus distribution with tax deduction' },
  { id: 'Bond Distribution', label: 'Bond Distribution', icon: Sparkles, desc: 'Bond dividends (Tax-Free & No Insurance)' },
  { id: 'End of Year Bonus', label: 'End of Year Bonus', icon: Gift, desc: 'Year-end bonus (Tax-Free, custom deductions allowed)' },
  { id: 'Prepaid', label: 'Prepaid Advance', icon: CreditCard, desc: 'Mid-month advance (Zero deductions)' },
];

export const computeLiveEstimate = (components, options = {}) => {
  const sanitized = sanitizeComponents(components);
  const disbursementType = options.disbursementType || 'Regular';
  const multiplier = Number(options.multiplier) > 0 ? Number(options.multiplier) : 1;
  const unitRate = Number(options.unitRate) || 0;
  const priorYtdGross = Math.max(0, Number(options.priorYtdGross) || 0);

  let defaultIncludeTax = true;
  let defaultIncludeInsurance = true;
  let defaultIncludeMartyrsFund = true;

  if (disbursementType === 'Bond Distribution' || disbursementType === 'End of Year Bonus' || disbursementType === 'Prepaid') {
    defaultIncludeTax = false;
    defaultIncludeInsurance = false;
    defaultIncludeMartyrsFund = false;
  } else if (
    disbursementType === 'Basic Months' ||
    disbursementType === 'Basic Production' ||
    disbursementType === 'Sector Bonus' ||
    disbursementType === 'Individual Bonus' ||
    disbursementType === 'Surplus'
  ) {
    defaultIncludeTax = true;
    defaultIncludeInsurance = false;
    defaultIncludeMartyrsFund = false;
  }

  const includeTax = options.includeTax !== undefined ? Boolean(options.includeTax) : defaultIncludeTax;
  const includeInsurance = options.includeInsurance !== undefined ? Boolean(options.includeInsurance) : defaultIncludeInsurance;
  const includeMartyrsFund = options.includeMartyrsFund !== undefined ? Boolean(options.includeMartyrsFund) : defaultIncludeMartyrsFund;

  const basicSalarySum = sanitized
    .filter((c) => c.category === 'basic')
    .reduce((sum, c) => sum + (c.value || 0), 0);

  let grossSalary = 0;

  if (disbursementType === 'Basic Months') {
    const base = unitRate > 0 ? unitRate : basicSalarySum;
    grossSalary = Math.round(base * multiplier * 100) / 100;
  } else if (disbursementType === 'Basic Production') {
    const prodBase = unitRate > 0 ? unitRate : basicSalarySum;
    grossSalary = Math.round(prodBase * multiplier * 100) / 100;
  } else if (disbursementType === 'Bond Distribution') {
    grossSalary = Math.round(unitRate * multiplier * 100) / 100;
  } else if (
    disbursementType === 'Sector Bonus' ||
    disbursementType === 'Individual Bonus' ||
    disbursementType === 'Surplus' ||
    disbursementType === 'End of Year Bonus'
  ) {
    grossSalary = unitRate > 0 ? unitRate : sanitized.reduce((s, c) => s + (c.value || 0), 0);
  } else if (disbursementType === 'Prepaid') {
    grossSalary = unitRate > 0 ? unitRate : 0;
  } else {
    grossSalary = sanitized
      .filter((c) => c.category !== 'deduction')
      .reduce((sum, c) => sum + (c.value || 0), 0);
  }

  const manualDeductions = sanitized
    .filter((c) => c.category === 'deduction')
    .reduce((sum, c) => sum + (c.value || 0), 0);

  const cumulativeYtdGross = priorYtdGross + grossSalary;

  return {
    disbursementType,
    multiplier,
    unitRate,
    grossSalary: Math.round(grossSalary * 100) / 100,
    basicSalary: basicSalarySum,
    taxableIncome: Math.round(grossSalary * 100) / 100,
    priorYtdGross,
    cumulativeYtdGross,
    insurableIncome: 0,
    appliedTaxRate: 0,
    matchedBracket: null,
    expectedTax: 0,
    includeTax,
    includeInsurance,
    expectedInsurance: 0,
    expectedEmployerInsurance: 0,
    includeMartyrsFund,
    martyrsFund: 0,
    customDeductions: manualDeductions,
    totalDeductions: manualDeductions,
    netPay: Math.round((grossSalary - manualDeductions) * 100) / 100,
    isLocalFallback: true,
  };
};
