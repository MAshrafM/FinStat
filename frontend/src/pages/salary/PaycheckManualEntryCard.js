// frontend/src/pages/salary/PaycheckManualEntryCard.js
import React from 'react';
import { RefreshCw, Save } from 'lucide-react';
import { formatCurrency } from './paycheckFormHelpers';

const PaycheckManualEntryCard = ({
  formData,
  setFormData,
  activeResult,
  effectiveGross,
  effectiveNet,
  effectiveTotalDeductions,
  calculatedNet,
  saving,
  isEditMode,
  handleSyncFromCalculator,
  onCancel,
}) => {
  return (
    <div className="form-step-card paycheck-manual-step-card">
      <div className="step-card-header">
        <span className="step-number-badge step-manual-badge">4</span>
        <div className="step-card-header-content">
          <div className="paycheck-step4-header-top">
            <h2 className="step-card-title">Manual Entries & Exact Payslip Numbers</h2>
            <button
              type="button"
              onClick={handleSyncFromCalculator}
              className="paycheck-sync-btn"
            >
              <RefreshCw size={13} /> Sync from Calculator
            </button>
          </div>
          <p className="step-card-desc">
            Type the exact numbers from your payslip if they differ from statutory suggestions.
          </p>
        </div>
      </div>

      <div className="paycheck-manual-grid">
        <div className="form-group">
          <label htmlFor="manual-gross" className="form-label paycheck-manual-label">
            Gross Payout (EGP) *
          </label>
          <input
            id="manual-gross"
            type="number"
            step="any"
            className="form-control paycheck-manual-input input-gross"
            placeholder={String(activeResult.grossSalary)}
            value={formData.manualGross}
            onChange={(e) => setFormData({ ...formData, manualGross: e.target.value })}
          />
          <span className="paycheck-manual-subtext">Suggested: {formatCurrency(activeResult.grossSalary)}</span>
        </div>

        <div className="form-group">
          <label htmlFor="manual-tax" className="form-label paycheck-manual-label">
            Tax Deducted (EGP)
          </label>
          <input
            id="manual-tax"
            type="number"
            step="any"
            className="form-control paycheck-manual-input input-deduction"
            placeholder={String(activeResult.expectedTax)}
            value={formData.manualTax}
            onChange={(e) => setFormData({ ...formData, manualTax: e.target.value })}
          />
          <span className="paycheck-manual-subtext">Suggested: {formatCurrency(activeResult.expectedTax)}</span>
        </div>

        <div className="form-group">
          <label htmlFor="manual-insurance" className="form-label paycheck-manual-label">
            Social Insurance Deducted (EGP)
          </label>
          <input
            id="manual-insurance"
            type="number"
            step="any"
            className="form-control paycheck-manual-input input-deduction"
            placeholder={String(activeResult.expectedInsurance)}
            value={formData.manualInsurance}
            onChange={(e) => setFormData({ ...formData, manualInsurance: e.target.value })}
          />
          <span className="paycheck-manual-subtext">Suggested: {formatCurrency(activeResult.expectedInsurance)}</span>
        </div>

        <div className="form-group">
          <label htmlFor="manual-other-deductions" className="form-label paycheck-manual-label">
            Other Deductions / Fund (EGP)
          </label>
          <input
            id="manual-other-deductions"
            type="number"
            step="any"
            className="form-control paycheck-manual-input input-deduction"
            placeholder={String(activeResult.martyrsFund + activeResult.customDeductions)}
            value={formData.manualOtherDeductions}
            onChange={(e) => setFormData({ ...formData, manualOtherDeductions: e.target.value })}
          />
          <span className="paycheck-manual-subtext">
            Fund/Misc: {formatCurrency(activeResult.martyrsFund + activeResult.customDeductions)}
          </span>
        </div>

        <div className="form-group">
          <label htmlFor="manual-net-pay" className="form-label paycheck-manual-label-strong">
            Final Net Disbursed (EGP) *
          </label>
          <input
            id="manual-net-pay"
            type="number"
            step="any"
            className="form-control paycheck-manual-input input-net"
            placeholder={String(effectiveNet)}
            value={formData.manualNetPay}
            onChange={(e) => setFormData({ ...formData, manualNetPay: e.target.value })}
          />
          <span className="paycheck-manual-subtext-net">Calculated Net: {formatCurrency(calculatedNet)}</span>
        </div>
      </div>

      <div className="form-group paycheck-memo-group">
        <label htmlFor="disbursement-notes" className="form-label">Disbursement Notes / Audit Memo</label>
        <textarea
          id="disbursement-notes"
          className="form-control"
          rows={2}
          placeholder={`e.g. ${formData.disbursementType} payout for ${formData.period}`}
          value={formData.notes}
          onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
        />
      </div>

      <div className="paycheck-submit-bar">
        <div className="paycheck-submit-summary">
          <div className="paycheck-submit-ready-label">
            Ready to record in ledger:
          </div>
          <div className="paycheck-preview-val highlight-color">
            {formData.disbursementType} {formData.multiplier > 1 ? `(${formData.multiplier}x)` : ''} — <span className="paycheck-preview-net-highlight">{formatCurrency(effectiveNet)} Net</span>
          </div>
          <div className="paycheck-submit-meta">
            Gross: {formatCurrency(effectiveGross)} | Total Deductions: {formatCurrency(effectiveTotalDeductions)}
          </div>
        </div>

        <div className="paycheck-submit-actions">
          <button
            type="button"
            className="paycheck-cancel-btn"
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={saving}
            className="paycheck-submit-btn"
          >
            {saving ? (
              <>
                <RefreshCw className="spinning-icon" size={20} />
                <span>Saving to Ledger...</span>
              </>
            ) : (
              <>
                <Save size={20} />
                <span>{isEditMode ? 'Update Paycheck Record' : `Save & Log ${formData.disbursementType}`}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default PaycheckManualEntryCard;
