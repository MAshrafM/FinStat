// frontend/src/pages/salary/PaycheckLivePreviewCard.js
import React from 'react';
import { RefreshCw } from 'lucide-react';
import { formatCurrency } from './paycheckFormHelpers';

const PaycheckLivePreviewCard = ({
  calculating,
  previewError,
  activeResult,
  effectiveGross,
  formData,
}) => {
  return (
    <div className="form-step-card smart-preview-card" id="step-3-preview-section">
      <div className="step-card-header">
        <span className="step-number-badge preview-badge">3</span>
        <div className="step-card-header-content">
          <h2 className="step-card-title">Live Cumulative YTD Tracker & Statutory Rates</h2>
          <p className="step-card-desc">Tracks year-to-date gross progression and suggests calculated statutory brackets</p>
        </div>
        {calculating && (
          <span className="paycheck-calculating-badge">
            <RefreshCw size={14} className="spinning-icon" /> Calculating...
          </span>
        )}
      </div>

      {previewError && (
        <div
          id="preview-error-banner"
          role="alert"
          className="paycheck-warning-banner"
        >
          <span className="paycheck-warning-icon">⚠</span>
          <div>
            <strong>Statutory Preview Calculation Warning:</strong> {previewError}. Please review salary components or input exact payslip amounts in Step 4.
          </div>
        </div>
      )}

      <div className="paycheck-ytd-banner">
        <div>
          <span className="paycheck-ytd-label">Prior YTD Gross in Year</span>
          <div className="paycheck-ytd-val-prior">
            {formatCurrency(activeResult.priorYtdGross || 0)}
          </div>
        </div>

        <div className="paycheck-ytd-operator">+</div>

        <div>
          <span className="paycheck-ytd-label">Current Payout Gross</span>
          <div className="paycheck-ytd-val-current">
            {formatCurrency(effectiveGross)}
          </div>
        </div>

        <div className="paycheck-ytd-operator">=</div>

        <div className="paycheck-ytd-result-box">
          <span className="paycheck-ytd-result-label">New Cumulative YTD Gross</span>
          <div className="paycheck-ytd-result-val">
            {formatCurrency((activeResult.priorYtdGross || 0) + effectiveGross)}
          </div>
          <span className="paycheck-ytd-result-note">
            {formData.includeTax !== false
              ? (activeResult.appliedTaxRate ? `Matched Bracket: ${activeResult.appliedTaxRate}% Tax Rate` : 'Statutory Progressive Tax (Law 175/2023)')
              : 'Tax Exempt for this Payout'}
          </span>
        </div>
      </div>

      <div className="preview-summary-figures">
        <div className="preview-stat-card">
          <div className="stat-header-row">
            <span className="stat-title">Suggested Gross</span>
          </div>
          <div className="stat-amount gross-color">{formatCurrency(activeResult.grossSalary)}</div>
          <div className="stat-subtext">{formData.disbursementType}</div>
        </div>

        <div className="preview-stat-card">
          <div className="stat-header-row">
            <span className="stat-title">Suggested Tax ({activeResult.appliedTaxRate}%)</span>
          </div>
          <div className="stat-amount deduction-color">{formatCurrency(activeResult.expectedTax)}</div>
          <div className="stat-subtext">
            {activeResult.isLocalFallback
              ? 'Awaiting calculation'
              : (activeResult.appliedTaxRate ? `Law 175/2023 progressive (${activeResult.appliedTaxRate}%)` : 'Tax exempt')}
          </div>
        </div>

        <div className="preview-stat-card">
          <div className="stat-header-row">
            <span className="stat-title">Social Insurance</span>
          </div>
          <div className="stat-amount deduction-color">{formatCurrency(activeResult.expectedInsurance)}</div>
          <div className="stat-subtext">
            {formData.includeInsurance
              ? (activeResult.isLocalFallback ? '11% Insurable Base' : `11% of ${formatCurrency(activeResult.insurableIncome || activeResult.cappedInsurableIncome || 0)}`)
              : '0.00 EGP (Off)'}
          </div>
        </div>

        <div className="preview-stat-card highlight-card">
          <div className="stat-header-row">
            <span className="stat-title">Suggested Net Pay</span>
          </div>
          <div className="stat-amount net-color">{formatCurrency(activeResult.netPay)}</div>
          <div className="stat-subtext">Total Ded: {formatCurrency(activeResult.totalDeductions)}</div>
        </div>
      </div>
    </div>
  );
};

export default PaycheckLivePreviewCard;
