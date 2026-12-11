// frontend/src/pages/salary/PaycheckFormPage.js
import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Loading } from '../../components/ui';
import ComponentTable from '../../components/salary/ComponentTable';
import {
  createPaycheck,
  getPaycheckById,
  updatePaycheck,
  calculatePaycheckPreview,
} from '../../services/paycheckService';
import { getSalaryProfiles } from '../../services/salaryProfileService';
import { getProfile as getLegacyProfile } from '../../services/salaryService';
import { getUserProfile } from '../../services/userService';
import { useToast } from '../../context/ToastContext';
import {
  normalizePayDateInput,
  formatCurrency,
  sanitizeComponents,
  extractProfileSalaryValues,
  DISBURSEMENT_TYPES,
  computeLiveEstimate,
} from './paycheckFormHelpers';
import PaycheckDeductionToggles from './PaycheckDeductionToggles';
import PaycheckLivePreviewCard from './PaycheckLivePreviewCard';
import PaycheckManualEntryCard from './PaycheckManualEntryCard';
import './PaycheckFormPage.css';

export { normalizePayDateInput };

const PaycheckFormPage = () => {
  const { id } = useParams();
  const isEditMode = Boolean(id);
  const navigate = useNavigate();
  const { showToast, addToast } = useToast();
  const notify = showToast || addToast;

  const [profiles, setProfiles] = useState([]);
  const [profileBasicSalary, setProfileBasicSalary] = useState(0);
  const [profileProductionValue, setProfileProductionValue] = useState(0);
  const [profileBondsCount, setProfileBondsCount] = useState(0);
  const [profileComponents, setProfileComponents] = useState([]);
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [calculating, setCalculating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [formSubmitted, setFormSubmitted] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    type: 'Cash',
    disbursementType: 'Regular',
    destinationAccount: 'Bank',
    period: new Date().toISOString().slice(0, 7), // "YYYY-MM"
    payDate: new Date().toISOString().split('T')[0],
    salaryProfile: '',
    components: [],
    multiplier: 1,
    unitRate: 0,
    priorYtdGross: 0,
    includeTax: true,
    includeInsurance: true,
    includeMartyrsFund: true,
    // Manual Overrides (allows direct entry of exact payslip numbers)
    manualGross: '',
    manualTax: '',
    manualInsurance: '',
    manualOtherDeductions: '',
    manualNetPay: '',
    notes: '',
  });

  const [previewResult, setPreviewResult] = useState(() => computeLiveEstimate([]));
  const [previewError, setPreviewError] = useState(null);

  // Trigger calculation from backend (with live estimate fallback)
  const triggerCalculation = useCallback(async (periodVal, componentsVal, silent = false, overrideOptions = {}) => {
    const periodToUse = periodVal || formData.period || new Date().toISOString().slice(0, 7);
    const sanitized = sanitizeComponents(componentsVal !== undefined ? componentsVal : formData.components);
    const rawRate = overrideOptions.unitRate !== undefined ? overrideOptions.unitRate : formData.unitRate;
    const sanitizedUnitRate = (rawRate === '' || rawRate === null || rawRate === undefined) ? 0 : (Number(rawRate) || 0);
    const rawMult = overrideOptions.multiplier !== undefined ? overrideOptions.multiplier : formData.multiplier;
    const sanitizedMultiplier = (rawMult === '' || rawMult === null || rawMult === undefined) ? 1 : (Number(rawMult) || 1);

    const opts = {
      disbursementType: formData.disbursementType,
      includeTax: formData.includeTax,
      includeInsurance: formData.includeInsurance,
      includeMartyrsFund: formData.includeMartyrsFund,
      paycheckId: isEditMode ? id : undefined,
      ...overrideOptions,
      multiplier: sanitizedMultiplier,
      unitRate: sanitizedUnitRate,
    };

    setPreviewError(null);
    setCalculating(true);

    try {
      const res = await calculatePaycheckPreview({
        period: periodToUse,
        components: sanitized,
        ...opts,
      });

      if (res && res.preview) {
        setPreviewResult(res.preview);
        setPreviewError(null);
        if (res.preview.priorYtdGross !== undefined) {
          setFormData(prev => ({ ...prev, priorYtdGross: res.preview.priorYtdGross }));
        }
        if (!silent && notify) {
          notify('Live tax and deductions preview updated successfully!', 'success');
        }
      }
    } catch (err) {
      const errorMsg = err.response?.data?.message || err.message || 'Statutory calculation service temporarily unavailable';
      setPreviewError(errorMsg);
      const fallbackEst = computeLiveEstimate(sanitized, { ...opts, priorYtdGross: formData.priorYtdGross });
      setPreviewResult(fallbackEst);
      if (!silent && notify) {
        notify(`Calculation warning: ${errorMsg}`, 'error');
      }
    } finally {
      setCalculating(false);
    }
  }, [formData, isEditMode, id, notify]);

  // Handle Disbursement Type Change with User Profile Auto-Pull
  const handleDisbursementTypeChange = (typeId) => {
    let incTax = true;
    let incIns = true;
    let incMartyrs = true;
    let defaultRate = 0;
    let defaultMult = 1;
    let compsToUse = formData.components;

    if (typeId === 'Bond Distribution' || typeId === 'End of Year Bonus' || typeId === 'Prepaid') {
      incTax = false;
      incIns = false;
      incMartyrs = false;
    } else if (
      typeId === 'Basic Months' ||
      typeId === 'Basic Production' ||
      typeId === 'Sector Bonus' ||
      typeId === 'Individual Bonus' ||
      typeId === 'Surplus'
    ) {
      incTax = true;
      incIns = false;
      incMartyrs = false;
    }

    if (typeId === 'Regular') {
      compsToUse = profileComponents.length > 0 ? profileComponents : formData.components;
      defaultRate = profileBasicSalary;
      defaultMult = 1;
    } else if (typeId === 'Basic Months') {
      defaultRate = profileBasicSalary || 0;
      defaultMult = 1;
    } else if (typeId === 'Basic Production') {
      defaultRate = profileProductionValue || 0;
      defaultMult = 1;
    } else if (typeId === 'Bond Distribution') {
      defaultRate = 10;
      defaultMult = profileBondsCount || 0;
    } else {
      // Sector Bonus, Individual Bonus, Surplus, End of Year Bonus, Prepaid (ad-hoc payouts entered by user)
      defaultRate = '';
      defaultMult = 1;
    }

    const updated = {
      ...formData,
      disbursementType: typeId,
      type: typeId === 'Prepaid' ? 'Prepaid' : 'Cash',
      components: compsToUse,
      includeTax: incTax,
      includeInsurance: incIns,
      includeMartyrsFund: incMartyrs,
      unitRate: defaultRate,
      multiplier: defaultMult,
      manualGross: '',
      manualTax: '',
      manualInsurance: '',
      manualOtherDeductions: '',
      manualNetPay: '',
    };
    setFormData(updated);
    triggerCalculation(formData.period, compsToUse, true, updated);
  };

  // Fetch initial profile and existing paycheck (if edit mode)
  useEffect(() => {
    const initData = async () => {
      try {
        setLoadingInitial(true);
        let initialComps = [];
        let initialPeriod = new Date().toISOString().slice(0, 7);

        let activeProfile = null;
        let loadedProfiles = [];

        // 1. Try getSalaryProfiles()
        try {
          const multiRes = await getSalaryProfiles();
          if (multiRes) {
            if (Array.isArray(multiRes.profiles) && multiRes.profiles.length > 0) {
              loadedProfiles = multiRes.profiles;
              activeProfile = loadedProfiles.find(p => p.isDefault) || loadedProfiles[0];
            } else if (Array.isArray(multiRes) && multiRes.length > 0) {
              loadedProfiles = multiRes;
              activeProfile = loadedProfiles.find(p => p.isDefault) || loadedProfiles[0];
            } else if (multiRes.mainProfile) {
              activeProfile = multiRes.mainProfile;
            }
          }
        } catch (ignored) { }

        // 2. Try legacy getProfile()
        if (!activeProfile) {
          try {
            const legacyRes = await getLegacyProfile();
            if (legacyRes) {
              activeProfile = legacyRes.mainProfile || (legacyRes.profiles && legacyRes.profiles[0]) || legacyRes;
            }
          } catch (ignored) { }
        }

        // 3. Try getUserProfile()
        if (!activeProfile) {
          try {
            const userProf = await getUserProfile();
            const u = userProf?.user || userProf;
            if (u && (u.salaryProfile || u.currentSalary)) {
              activeProfile = u.salaryProfile || u;
            }
          } catch (ignored) { }
        }

        if (loadedProfiles.length > 0) {
          setProfiles(loadedProfiles);
        }

        // Extract values from whichever profile source resolved
        if (activeProfile) {
          const extracted = extractProfileSalaryValues(activeProfile);
          if (extracted.basic > 0) setProfileBasicSalary(extracted.basic);
          if (extracted.production > 0) setProfileProductionValue(extracted.production);
          if (extracted.bonds > 0) setProfileBondsCount(extracted.bonds);
          if (extracted.components.length > 0) {
            initialComps = extracted.components;
            setProfileComponents(extracted.components);
          }

          if (!isEditMode) {
            setSelectedProfileId(activeProfile._id || '');
            const initialUnitRate = extracted.basic > 0 ? extracted.basic : 0;
            setFormData(prev => ({
              ...prev,
              salaryProfile: activeProfile._id || '',
              components: initialComps,
              unitRate: initialUnitRate,
            }));
            triggerCalculation(initialPeriod, initialComps, true, {
              salaryProfile: activeProfile._id || '',
              components: initialComps,
              unitRate: initialUnitRate,
            });
          }
        }

        if (isEditMode) {
          const pc = await getPaycheckById(id);
          if (pc) {
            initialPeriod = pc.period || pc.month || initialPeriod;
            const grossVal = pc.grossSalary !== undefined ? pc.grossSalary : (pc.grossAmount || pc.amount || 0);
            const netVal = pc.netPay !== undefined ? pc.netPay : (pc.amount || 0);
            const taxVal = pc.taxDeduction || pc.taxDetails?.actualTax || pc.taxDetails?.expectedTax || 0;
            const insVal = pc.insuranceDeduction || pc.insuranceDetails?.actualEmployeeShare || pc.insuranceDetails?.expectedEmployeeShare || 0;

            const editFormState = {
              type: pc.type || (pc.disbursementType === 'Prepaid' ? 'Prepaid' : 'Cash'),
              disbursementType: pc.disbursementType || 'Regular',
              period: initialPeriod,
              payDate: pc.payDate ? new Date(pc.payDate).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
              salaryProfile: pc.salaryProfile?._id || pc.salaryProfile || '',
              components: pc.components && pc.components.length > 0 ? pc.components : initialComps,
              multiplier: pc.multiplier || 1,
              unitRate: pc.unitRate || grossVal || 0,
              priorYtdGross: pc.priorYtdGross || 0,
              includeTax: pc.includeTax !== false,
              includeInsurance: pc.includeInsurance !== false,
              includeMartyrsFund: pc.includeMartyrsFund !== false,
              manualGross: grossVal ? String(grossVal) : '',
              manualTax: taxVal ? String(taxVal) : '',
              manualInsurance: insVal ? String(insVal) : '',
              manualOtherDeductions: pc.martyrsFund ? String(pc.martyrsFund) : '',
              manualNetPay: netVal ? String(netVal) : '',
              notes: pc.notes || pc.note || '',
            };
            setFormData(editFormState);
            triggerCalculation(initialPeriod, editFormState.components, true, editFormState);
          }
        }
      } catch (err) {
        console.error('Error initializing paycheck form:', err);
      } finally {
        setLoadingInitial(false);
      }
    };

    initData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isEditMode]);

  const activeResult = previewResult || computeLiveEstimate(formData.components, formData);

  // Compute effective final values (manual inputs take precedence over live calculations)
  const effectiveGross = formData.manualGross !== '' ? Number(formData.manualGross) : activeResult.grossSalary;
  const effectiveTax = formData.manualTax !== '' ? Number(formData.manualTax) : activeResult.expectedTax;
  const effectiveIns = formData.manualInsurance !== '' ? Number(formData.manualInsurance) : activeResult.expectedInsurance;
  const effectiveOtherDeductions = formData.manualOtherDeductions !== '' ? Number(formData.manualOtherDeductions) : (activeResult.martyrsFund + activeResult.customDeductions);
  const calculatedNet = effectiveGross - effectiveTax - effectiveIns - effectiveOtherDeductions;
  const effectiveNet = formData.manualNetPay !== '' ? Number(formData.manualNetPay) : calculatedNet;
  const effectiveTotalDeductions = effectiveGross - effectiveNet;

  // Sync calculator values into manual fields
  const handleSyncFromCalculator = () => {
    setFormData(prev => ({
      ...prev,
      manualGross: String(activeResult.grossSalary),
      manualTax: String(activeResult.expectedTax),
      manualInsurance: String(activeResult.expectedInsurance),
      manualOtherDeductions: String(activeResult.martyrsFund + activeResult.customDeductions),
      manualNetPay: String(activeResult.netPay),
    }));
    if (notify) notify('Synced calculated numbers into manual entries!', 'success');
  };

  // Form Submission
  const handleSavePaycheck = async (e) => {
    e.preventDefault();
    setFormSubmitted(true);

    if (!formData.period) {
      if (notify) notify('Please provide a pay period (e.g. 2026-08)', 'error');
      return;
    }

    const normalizedPayDate = normalizePayDateInput(formData.payDate);
    const payload = {
      type: formData.disbursementType === 'Prepaid' ? 'Prepaid' : 'Cash',
      disbursementType: formData.disbursementType,
      destinationAccount: formData.destinationAccount || 'Bank',
      period: formData.period,
      month: formData.period,
      payDate: normalizedPayDate,
      date: normalizedPayDate,
      salaryProfile: formData.salaryProfile || undefined,
      multiplier: formData.multiplier,
      unitRate: Number(formData.unitRate) || 0,
      priorYtdGross: activeResult.priorYtdGross,
      cumulativeYtdGross: activeResult.cumulativeYtdGross,
      appliedTaxRate: activeResult.appliedTaxRate,
      includeTax: formData.includeTax,
      includeInsurance: formData.includeInsurance,
      includeMartyrsFund: formData.includeMartyrsFund,
      components: sanitizeComponents(formData.components),
      grossSalary: effectiveGross,
      grossAmount: effectiveGross,
      totalDeductions: effectiveTotalDeductions,
      netPay: effectiveNet,
      amount: effectiveNet,
      taxDeduction: effectiveTax,
      insuranceDeduction: effectiveIns,
      martyrsFund: activeResult.martyrsFund,
      taxDetails: {
        taxableIncome: activeResult.taxableIncome,
        expectedTax: activeResult.expectedTax,
        actualTax: effectiveTax,
        actualGross: effectiveGross,
        taxBracketApplied: `${activeResult.appliedTaxRate}% (YTD: ${formatCurrency(activeResult.cumulativeYtdGross)})`,
      },
      insuranceDetails: {
        insurableIncome: activeResult.insurableIncome,
        expectedEmployeeShare: activeResult.expectedInsurance,
        actualEmployeeShare: effectiveIns,
        expectedEmployerShare: activeResult.expectedEmployerInsurance,
        actualEmployerShare: activeResult.expectedEmployerInsurance,
      },
      notes: formData.notes || undefined,
      note: formData.notes || undefined,
    };

    try {
      setSaving(true);
      if (isEditMode) {
        await updatePaycheck(id, payload);
        if (notify) notify('Paycheck record updated successfully!', 'success');
      } else {
        await createPaycheck(payload);
        if (notify) notify(`${formData.disbursementType} logged successfully!`, 'success');
      }
      navigate('/paycheck-log');
    } catch (err) {
      if (notify) notify(err.response?.data?.message || 'Failed to save paycheck', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loadingInitial) {
    return <Loading variant="route" text="Loading profile & paycheck details..." />;
  }

  // Get auto-pulled value text for Section 2
  const getDisbursementProfileRefText = () => {
    switch (formData.disbursementType) {
      case 'Regular':
        return `Profile Components Loaded (${profileComponents.length} items)`;
      case 'Basic Months':
        return `Auto-pulled from Profile Basic Salary: ${formatCurrency(profileBasicSalary)}`;
      case 'Basic Production':
        return `Auto-pulled from Profile Basic Production: ${formatCurrency(profileProductionValue)}`;
      case 'Bond Distribution':
        return `Auto-pulled from Profile Bonds Held: ${profileBondsCount} bonds`;
      default:
        return 'Enter ad-hoc payout amount (EGP)';
    }
  };

  return (
    <div className="page-container">
      <div className="paycheck-form-header">
        <button className="back-btn" onClick={() => navigate('/paycheck-log')}>
          <ArrowLeft size={16} /> Back to Paycheck Log
        </button>
        <h1 className="form-main-title">{isEditMode ? 'Edit Paycheck Record' : 'Paycheck Calculator & Entry'}</h1>
        <p className="form-main-subtitle">
          Log standard monthly salaries, multi-month basic pay, production bonuses, surplus, or tax-free bond dividends
        </p>
      </div>

      {/* DISBURSEMENT TYPE SELECTOR GRID */}
      <div className="paycheck-type-section">
        <div className="paycheck-type-header-row">
          <span className="paycheck-type-label">
            Select Disbursement Type:
          </span>
          <span className="paycheck-profile-ref-summary">
            Profile Basic: <strong>{formatCurrency(profileBasicSalary)}</strong> | Production: <strong>{formatCurrency(profileProductionValue)}</strong> | Bonds: <strong>{profileBondsCount}</strong>
          </span>
        </div>
        <div className="paycheck-type-grid">
          {DISBURSEMENT_TYPES.map((dt) => {
            const IconComp = dt.icon;
            const isSelected = formData.disbursementType === dt.id;
            const typeClass = `type-${dt.id.toLowerCase().replace(/\s+/g, '-')}`;
            return (
              <button
                key={dt.id}
                type="button"
                onClick={() => handleDisbursementTypeChange(dt.id)}
                className={`paycheck-type-btn ${typeClass} ${isSelected ? 'selected' : ''}`}
              >
                <div className="paycheck-type-icon-wrapper">
                  <IconComp size={18} />
                </div>
                <div>
                  <div className="paycheck-type-title">
                    {dt.label}
                  </div>
                  <div className="paycheck-type-desc">
                    {dt.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <form onSubmit={handleSavePaycheck} className="paycheck-flow-layout">
        {/* STEP 1: Basic Period & Pay Date */}
        <div className="form-step-card">
          <div className="step-card-header">
            <span className="step-number-badge">1</span>
            <div>
              <h2 className="step-card-title">Disbursement Period & Date</h2>
              <p className="step-card-desc">Assign the pay period and disbursement date for accurate YTD tax bracket progression</p>
            </div>
          </div>

          <div className="step-fields-grid">
            <div className="form-group">
              <label htmlFor="pay-period" className="form-label">Pay Period (YYYY-MM) *</label>
              <input
                id="pay-period"
                type="text"
                className="form-control"
                placeholder="e.g. 2026-08 or August 2026"
                value={formData.period}
                aria-required="true"
                aria-invalid={formSubmitted && !formData.period ? 'true' : 'false'}
                aria-describedby={formSubmitted && !formData.period ? 'pay-period-error' : undefined}
                onInvalid={(e) => {
                  e.preventDefault();
                  setFormSubmitted(true);
                }}
                onChange={(e) => {
                  const newPeriod = e.target.value;
                  setFormData({ ...formData, period: newPeriod });
                  triggerCalculation(newPeriod, formData.components, true);
                }}
                required
              />
              {formSubmitted && !formData.period && (
                <span id="pay-period-error" className="form-error" role="alert">
                  Please provide a pay period (e.g. 2026-08)
                </span>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="pay-date" className="form-label">Disbursement Date *</label>
              <input
                id="pay-date"
                type="date"
                className="form-control"
                aria-required="true"
                value={formData.payDate}
                onChange={(e) => {
                  const newDate = e.target.value;
                  setFormData(prev => ({
                    ...prev,
                    payDate: newDate,
                    period: newDate ? newDate.slice(0, 7) : prev.period,
                  }));
                }}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="destination-account" className="form-label">Deposit To Account</label>
              <select
                id="destination-account"
                className="form-control"
                value={formData.destinationAccount || 'Bank'}
                onChange={(e) => setFormData({ ...formData, destinationAccount: e.target.value })}
              >
                <option value="Bank">Bank Account</option>
                <option value="Cash">Cash Ledger</option>
                <option value="Prepaid">Prepaid Card</option>
              </select>
            </div>

            {formData.disbursementType === 'Regular' && profiles.length > 0 && (
              <div className="form-group full-span">
                <label htmlFor="salary-profile" className="form-label">Load Template from Salary Profile</label>
                <select
                  id="salary-profile"
                  className="form-control"
                  value={selectedProfileId}
                  onChange={(e) => {
                    const profId = e.target.value;
                    setSelectedProfileId(profId);
                    const chosen = profiles.find(p => p._id === profId);
                    if (chosen) {
                      const extracted = extractProfileSalaryValues(chosen);
                      setFormData(prev => ({ ...prev, salaryProfile: profId, components: extracted.components }));
                      triggerCalculation(formData.period, extracted.components, true);
                    }
                  }}
                >
                  <option value="">-- Choose a Profile Template --</option>
                  {profiles.map(p => (
                    <option key={p._id} value={p._id}>
                      {p.name} {p.isDefault ? '(Default)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* STEP 2: DYNAMIC EARNINGS INPUTS */}
        <div className="form-step-card">
          <div className="step-card-header">
            <span className="step-number-badge">2</span>
            <div>
              <h2 className="step-card-title">{formData.disbursementType} Inputs & Calculation Basis</h2>
              <p className="step-card-desc">
                {formData.disbursementType === 'Regular' || formData.disbursementType === 'Basic Months' || formData.disbursementType === 'Basic Production' || formData.disbursementType === 'Bond Distribution'
                  ? 'Auto-populated directly from your active user profile'
                  : 'Enter the ad-hoc lump sum payout amount'}
              </p>
            </div>
          </div>

          {/* Dedicated Input Flow per Disbursement Type */}
          {formData.disbursementType === 'Basic Months' && (
            <div className="paycheck-input-grid">
              <div className="form-group">
                <label htmlFor="basic-salary" className="form-label">Basic Salary per Month (EGP) *</label>
                <input
                  id="basic-salary"
                  type="number"
                  step="any"
                  className="form-control"
                  value={formData.unitRate}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setFormData({ ...formData, unitRate: val });
                    triggerCalculation(formData.period, formData.components, true, { unitRate: val });
                  }}
                  required
                />
                <span className="paycheck-profile-ref-text">{getDisbursementProfileRefText()}</span>
              </div>

              <div className="form-group">
                <label htmlFor="basic-months-multiplier" className="form-label">Number of Months (Multiplier) *</label>
                <input
                  id="basic-months-multiplier"
                  type="number"
                  step="any"
                  className="form-control"
                  value={formData.multiplier}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 1;
                    setFormData({ ...formData, multiplier: val });
                    triggerCalculation(formData.period, formData.components, true, { multiplier: val });
                  }}
                  placeholder="e.g. 1, 1.5, 2, 3"
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="basic-months-calc-gross" className="form-label">Calculated Base Gross (EGP)</label>
                <input
                  id="basic-months-calc-gross"
                  type="text"
                  className="form-control paycheck-calc-readonly calc-basic-months"
                  value={formatCurrency(activeResult.grossSalary)}
                  readOnly
                />
              </div>
            </div>
          )}

          {formData.disbursementType === 'Basic Production' && (
            <div className="paycheck-input-grid">
              <div className="form-group">
                <label htmlFor="production-base" className="form-label">Basic Production Component Base (EGP) *</label>
                <input
                  id="production-base"
                  type="number"
                  step="any"
                  className="form-control"
                  value={formData.unitRate}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setFormData({ ...formData, unitRate: val });
                    triggerCalculation(formData.period, formData.components, true, { unitRate: val });
                  }}
                  required
                />
                <span className="paycheck-profile-ref-text">{getDisbursementProfileRefText()}</span>
              </div>

              <div className="form-group">
                <label htmlFor="production-multiplier" className="form-label">Production Multiplier (Months) *</label>
                <input
                  id="production-multiplier"
                  type="number"
                  step="any"
                  className="form-control"
                  value={formData.multiplier}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 1;
                    setFormData({ ...formData, multiplier: val });
                    triggerCalculation(formData.period, formData.components, true, { multiplier: val });
                  }}
                  placeholder="e.g. 1, 1.5, 2"
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="production-calc-gross" className="form-label">Calculated Base Gross (EGP)</label>
                <input
                  id="production-calc-gross"
                  type="text"
                  className="form-control paycheck-calc-readonly calc-production"
                  value={formatCurrency(activeResult.grossSalary)}
                  readOnly
                />
              </div>
            </div>
          )}

          {formData.disbursementType === 'Bond Distribution' && (
            <div className="paycheck-input-grid">
              <div className="form-group">
                <label htmlFor="bonds-count" className="form-label">Number of Bonds Held *</label>
                <input
                  id="bonds-count"
                  type="number"
                  step="any"
                  className="form-control"
                  value={formData.multiplier}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setFormData({ ...formData, multiplier: val });
                    triggerCalculation(formData.period, formData.components, true, { multiplier: val });
                  }}
                  placeholder="e.g. 500"
                  required
                />
                <span className="paycheck-profile-ref-text">{getDisbursementProfileRefText()}</span>
              </div>

              <div className="form-group">
                <label htmlFor="bond-rate" className="form-label">Distribution Rate per Bond (EGP) *</label>
                <input
                  id="bond-rate"
                  type="number"
                  step="any"
                  className="form-control"
                  value={formData.unitRate}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setFormData({ ...formData, unitRate: val });
                    triggerCalculation(formData.period, formData.components, true, { unitRate: val });
                  }}
                  placeholder="e.g. 10.00"
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="bonds-calc-payout" className="form-label">Total Distribution Payout (EGP)</label>
                <input
                  id="bonds-calc-payout"
                  type="text"
                  className="form-control paycheck-calc-readonly calc-bonds"
                  value={formatCurrency(activeResult.grossSalary)}
                  readOnly
                />
              </div>
            </div>
          )}

          {(formData.disbursementType === 'Sector Bonus' ||
            formData.disbursementType === 'Individual Bonus' ||
            formData.disbursementType === 'Surplus' ||
            formData.disbursementType === 'End of Year Bonus' ||
            formData.disbursementType === 'Prepaid') && (
              <div className="paycheck-adhoc-group">
                <div className="form-group">
                  <label htmlFor="disbursement-amount" className="form-label">{formData.disbursementType} Amount (EGP) *</label>
                  <input
                    id="disbursement-amount"
                    type="number"
                    step="any"
                    className="form-control paycheck-adhoc-input"
                    value={formData.unitRate}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setFormData({ ...formData, unitRate: val });
                      triggerCalculation(formData.period, formData.components, true, { unitRate: val });
                    }}
                    placeholder="e.g. 25000"
                    required
                  />
                  <span className="paycheck-input-helper-text">
                    Enter ad-hoc {formData.disbursementType} amount for this period
                  </span>
                </div>
              </div>
            )}

          {formData.disbursementType === 'Regular' && (
            <ComponentTable
              components={formData.components}
              onChange={(newComps) => {
                setFormData({ ...formData, components: newComps });
                triggerCalculation(formData.period, newComps, true);
              }}
              readOnly={false}
            />
          )}

          {/* DEDUCTION TOGGLES */}
          <PaycheckDeductionToggles
            formData={formData}
            setFormData={setFormData}
            calculating={calculating}
            triggerCalculation={triggerCalculation}
          />
        </div>

        {/* STEP 3: LIVE YTD CUMULATIVE GROSS TRACKER & ESTIMATE */}
        <PaycheckLivePreviewCard
          calculating={calculating}
          previewError={previewError}
          activeResult={activeResult}
          effectiveGross={effectiveGross}
          formData={formData}
        />

        {/* STEP 4: MANUAL DIRECT ENTRY & DISCREPANCY OVERRIDE */}
        <PaycheckManualEntryCard
          formData={formData}
          setFormData={setFormData}
          activeResult={activeResult}
          effectiveGross={effectiveGross}
          effectiveNet={effectiveNet}
          effectiveTotalDeductions={effectiveTotalDeductions}
          calculatedNet={calculatedNet}
          saving={saving}
          isEditMode={isEditMode}
          handleSyncFromCalculator={handleSyncFromCalculator}
          onCancel={() => navigate('/paycheck-log')}
        />
      </form>
    </div>
  );
};

export default PaycheckFormPage;
