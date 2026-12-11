// frontend/src/pages/salary/PaycheckDeductionToggles.js
import React from 'react';
import { RefreshCw, Calculator } from 'lucide-react';

const PaycheckDeductionToggles = ({
  formData,
  setFormData,
  calculating,
  triggerCalculation,
}) => {
  return (
    <div className="calculate-action-row paycheck-deductions-row">
      <div className="paycheck-deductions-group">
        <label className="paycheck-deduction-label">
          <input
            type="checkbox"
            checked={formData.includeTax !== false}
            onChange={(e) => {
              const val = e.target.checked;
              setFormData({ ...formData, includeTax: val });
              triggerCalculation(formData.period, formData.components, false, { includeTax: val });
            }}
            className="paycheck-calc-check"
          />
          Apply Income Tax Bracket
        </label>

        <label className="paycheck-deduction-label">
          <input
            type="checkbox"
            checked={formData.includeInsurance !== false}
            onChange={(e) => {
              const val = e.target.checked;
              setFormData({ ...formData, includeInsurance: val });
              triggerCalculation(formData.period, formData.components, false, { includeInsurance: val });
            }}
            className="paycheck-calc-check"
          />
          Social Insurance (11%)
        </label>

        <label className="paycheck-deduction-label">
          <input
            type="checkbox"
            checked={formData.includeMartyrsFund !== false}
            onChange={(e) => {
              const val = e.target.checked;
              setFormData({ ...formData, includeMartyrsFund: val });
              triggerCalculation(formData.period, formData.components, false, { includeMartyrsFund: val });
            }}
            className="paycheck-calc-check"
          />
          Martyrs Fund (0.05%)
        </label>
      </div>

      <button
        type="button"
        className="btn-calculate-preview paycheck-recalc-btn"
        onClick={() => triggerCalculation(formData.period, formData.components, false)}
        disabled={calculating}
      >
        {calculating ? (
          <>
            <RefreshCw className="spinning-icon" size={16} />
            <span>Calculating...</span>
          </>
        ) : (
          <>
            <Calculator size={16} />
            <span>Recalculate Estimate</span>
          </>
        )}
      </button>
    </div>
  );
};

export default PaycheckDeductionToggles;
