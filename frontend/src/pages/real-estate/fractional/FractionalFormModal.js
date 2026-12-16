// frontend/src/pages/real-estate/fractional/FractionalFormModal.js
import React, { useState } from 'react';
import { useSubmitGuard } from '../../../hooks/useSubmitGuard';
import { formatCurrency } from '../../../utils/formatters';
import './Fractional.css';

const todayIso = () => new Date().toISOString().split('T')[0];

const FractionalFormModal = ({ isOpen, onClose, onSubmit, initialData = null }) => {
  const isEditing = Boolean(initialData);
  const { isSubmitting, runWithGuard } = useSubmitGuard();

  const [provider, setProvider] = useState(initialData?.provider || 'SAFE_Madinet_Masr');
  const [investmentOption, setInvestmentOption] = useState(
    initialData?.investmentOption || 'rented'
  );
  const [propertyName, setPropertyName] = useState(initialData?.propertyName || '');
  const [developer, setDeveloper] = useState(initialData?.developer || '');
  const [location, setLocation] = useState(initialData?.location || '');
  const [totalShares, setTotalShares] = useState(initialData ? String(initialData.totalShares) : '1');
  const [unitPurchasePrice, setUnitPurchasePrice] = useState(
    initialData ? String(initialData.unitPurchasePrice) : ''
  );
  const [currentUnitPrice, setCurrentUnitPrice] = useState(
    initialData ? String(initialData.currentUnitPrice) : ''
  );
  const [propertyTotalPrice, setPropertyTotalPrice] = useState(
    initialData?.propertyTotalPrice != null ? String(initialData.propertyTotalPrice) : ''
  );
  const [propertyTotalShares, setPropertyTotalShares] = useState(
    initialData?.propertyTotalShares != null ? String(initialData.propertyTotalShares) : ''
  );
  const [estAnnualCapitalIncreasePct, setEstAnnualCapitalIncreasePct] = useState(
    initialData?.estAnnualCapitalIncreasePct != null ? String(initialData.estAnnualCapitalIncreasePct) : ''
  );
  const [avgAnnualRentalReturnPct, setAvgAnnualRentalReturnPct] = useState(
    initialData?.avgAnnualRentalReturnPct != null ? String(initialData.avgAnnualRentalReturnPct) : ''
  );
  const [purchaseDate, setPurchaseDate] = useState(
    initialData?.purchaseDate ? new Date(initialData.purchaseDate).toISOString().split('T')[0] : todayIso()
  );
  const [downPayment, setDownPayment] = useState('');
  const [installmentCount, setInstallmentCount] = useState('12');
  const [installmentAmount, setInstallmentAmount] = useState('');
  const [firstInstallmentDate, setFirstInstallmentDate] = useState(todayIso());
  const [cadence, setCadence] = useState('monthly');
  const [notes, setNotes] = useState(initialData?.notes || '');
  const [syncToLedger, setSyncToLedger] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('Bank');
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const isNawy = provider === 'Nawy_Shares';
  const effectiveFunding = isNawy ? 'installment' : 'fully_funded';
  const effectiveInvestmentOption = isNawy ? 'off_plan' : investmentOption;

  const parsedShares = Number(totalShares) || 0;
  const parsedSharePrice = Number(unitPurchasePrice) || 0;
  const previewInvestment = parsedShares > 0 && parsedSharePrice > 0 ? parsedShares * parsedSharePrice : 0;
  const parsedPropShares = Number(propertyTotalShares) || 0;
  const previewOwnershipPct =
    parsedShares > 0 && parsedPropShares > 0 ? ((parsedShares / parsedPropShares) * 100).toFixed(4) : null;
  const parsedCapPct = estAnnualCapitalIncreasePct !== '' ? Number(estAnnualCapitalIncreasePct) : null;
  const parsedRentPct =
    !isNawy && effectiveInvestmentOption !== 'off_plan' && avgAnnualRentalReturnPct !== ''
      ? Number(avgAnnualRentalReturnPct)
      : null;
  const previewTotalReturnPct =
    parsedCapPct !== null || parsedRentPct !== null
      ? Number(((parsedCapPct || 0) + (parsedRentPct || 0)).toFixed(2))
      : null;

  const optionalPropertyFields = {
    propertyTotalPrice: propertyTotalPrice !== '' ? Number(propertyTotalPrice) : null,
    propertyTotalShares: propertyTotalShares !== '' ? Number(propertyTotalShares) : null,
    estAnnualCapitalIncreasePct:
      estAnnualCapitalIncreasePct !== '' ? Number(estAnnualCapitalIncreasePct) : null,
    avgAnnualRentalReturnPct:
      !isNawy && effectiveInvestmentOption !== 'off_plan' && avgAnnualRentalReturnPct !== ''
        ? Number(avgAnnualRentalReturnPct)
        : null,
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!propertyName.trim()) {
      setError('Property name is required.');
      return;
    }

    try {
      await runWithGuard(async ({ idempotencyKey }) => {
        if (isEditing) {
          await onSubmit(
            {
              ...(provider === 'SAFE_Madinet_Masr' ? { investmentOption: effectiveInvestmentOption } : {}),
              propertyName: propertyName.trim(),
              developer: developer.trim(),
              location: location.trim(),
              totalShares: Number(totalShares),
              unitPurchasePrice: Number(unitPurchasePrice),
              currentUnitPrice: currentUnitPrice ? Number(currentUnitPrice) : Number(unitPurchasePrice),
              purchaseDate,
              ...optionalPropertyFields,
              notes: notes.trim(),
            },
            { idempotencyKey }
          );
          return;
        }

        const payload = {
          provider,
          fundingType: effectiveFunding,
          investmentOption: effectiveInvestmentOption,
          propertyName: propertyName.trim(),
          developer: developer.trim(),
          location: location.trim(),
          totalShares: Number(totalShares),
          unitPurchasePrice: Number(unitPurchasePrice),
          currentUnitPrice: currentUnitPrice ? Number(currentUnitPrice) : Number(unitPurchasePrice),
          ...optionalPropertyFields,
          purchaseDate,
          notes: notes.trim(),
          ...(effectiveFunding === 'installment'
            ? {
                downPayment: Number(downPayment || 0),
                installmentCount: Number(installmentCount),
                installmentAmount: Number(installmentAmount),
                firstInstallmentDate,
                cadence,
              }
            : {}),
          ...(syncToLedger ? { syncToLedger: true, paymentMethod } : {}),
        };

        await onSubmit(payload, { idempotencyKey });
      });
      onClose();
    } catch (err) {
      setError(err?.message || 'Failed to save fractional position');
    }
  };

  return (
    <div className="fractional-modal-backdrop" role="presentation">
      <div
        className="fractional-modal"
        role="dialog"
        aria-modal="true"
        aria-label={isEditing ? 'Edit fractional position' : 'Add fractional position'}
        data-testid="fractional-form-modal"
      >
        <h2 className="fractional-section-title">
          {isEditing ? 'Edit Fractional Position' : 'Add Fractional Real Estate Position'}
        </h2>
        {error && (
          <p className="negative" role="alert">
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit}>
          <div className="fractional-form-grid">
            {!isEditing && (
              <>
                <div className="fractional-field">
                  <label htmlFor="frac-provider">Provider</label>
                  <select
                    id="frac-provider"
                    value={provider}
                    onChange={(e) => {
                      const val = e.target.value;
                      setProvider(val);
                      if (val === 'Nawy_Shares') {
                        setInvestmentOption('off_plan');
                      }
                    }}
                    data-testid="frac-provider-select"
                  >
                    <option value="SAFE_Madinet_Masr">SAFE by Madinet Masr</option>
                    <option value="Nawy_Shares">Nawy Shares (Down Payment + Installments)</option>
                  </select>
                </div>
              </>
            )}

            {provider === 'SAFE_Madinet_Masr' ? (
              <div className="fractional-field">
                <label htmlFor="frac-investment-option">Investment Option</label>
                <select
                  id="frac-investment-option"
                  value={investmentOption}
                  onChange={(e) => setInvestmentOption(e.target.value)}
                  data-testid="frac-investment-option-select"
                >
                  <option value="rented">Rented Property (Manual Rent Distributions)</option>
                  <option value="off_plan">Off-Plan (Wait for Sale)</option>
                </select>
              </div>
            ) : !isEditing ? (
              <div className="fractional-field">
                <label htmlFor="frac-funding-readonly">Funding Structure</label>
                <input
                  id="frac-funding-readonly"
                  type="text"
                  value="Down Payment + Monthly Installments (Off-Plan)"
                  readOnly
                  data-testid="frac-funding-select"
                />
              </div>
            ) : null}

            <div className="fractional-field">
              <label htmlFor="frac-name">Property Name *</label>
              <input
                id="frac-name"
                type="text"
                required
                value={propertyName}
                onChange={(e) => setPropertyName(e.target.value)}
                placeholder="e.g. Sarai Commercial Unit"
              />
            </div>

            <div className="fractional-field">
              <label htmlFor="frac-developer">Developer</label>
              <input
                id="frac-developer"
                type="text"
                value={developer}
                onChange={(e) => setDeveloper(e.target.value)}
                placeholder="e.g. Madinet Masr / Emaar"
              />
            </div>

            <div className="fractional-field">
              <label htmlFor="frac-location">Location</label>
              <input
                id="frac-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. New Cairo"
              />
            </div>

            <div className="fractional-field">
              <label htmlFor="frac-shares">Number of Shares Bought *</label>
              <input
                id="frac-shares"
                type="number"
                step="any"
                min="0.0001"
                required
                placeholder="e.g. 5"
                value={totalShares}
                onChange={(e) => setTotalShares(e.target.value)}
              />
            </div>

            <div className="fractional-field">
              <label htmlFor="frac-unit-price">Purchase Price / Share (EGP) *</label>
              <input
                id="frac-unit-price"
                type="number"
                step="0.01"
                min="1"
                required
                placeholder="Price of 1 share (e.g. 5000)"
                value={unitPurchasePrice}
                onChange={(e) => setUnitPurchasePrice(e.target.value)}
              />
            </div>

            <div className="fractional-field">
              <label htmlFor="frac-purchase-date">Purchase Date *</label>
              <input
                id="frac-purchase-date"
                type="date"
                required
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
              />
            </div>

            <div className="fractional-field">
              <label htmlFor="frac-current-price">Current Price per Share (EGP)</label>
              <input
                id="frac-current-price"
                type="number"
                step="0.01"
                min="1"
                placeholder={isEditing ? '' : 'Leave blank to use Purchase Price / Share'}
                value={currentUnitPrice}
                onChange={(e) => setCurrentUnitPrice(e.target.value)}
              />
              <small className="fractional-field-hint">
                Price of 1 share only — Total Paid is calculated automatically as Shares × Price / Share.
              </small>
            </div>

            <div className="fractional-field full-span">
              <span className="fractional-subsection-label">
                Property Info &amp; Return Estimates (Optional — informational only)
              </span>
            </div>

            <div className="fractional-field">
              <label htmlFor="frac-prop-total-price">Whole Property Price (EGP)</label>
              <input
                id="frac-prop-total-price"
                type="number"
                step="0.01"
                min="1"
                placeholder="e.g. 45030000"
                value={propertyTotalPrice}
                onChange={(e) => setPropertyTotalPrice(e.target.value)}
              />
            </div>

            <div className="fractional-field">
              <label htmlFor="frac-prop-total-shares">Property Total Shares</label>
              <input
                id="frac-prop-total-shares"
                type="number"
                step="1"
                min="1"
                placeholder="e.g. 9006"
                value={propertyTotalShares}
                onChange={(e) => setPropertyTotalShares(e.target.value)}
              />
            </div>

            <div className="fractional-field">
              <label htmlFor="frac-est-cap-inc">Est. Annual Capital Increase (%)</label>
              <input
                id="frac-est-cap-inc"
                type="number"
                step="0.1"
                min="0"
                max="200"
                placeholder="e.g. 20"
                value={estAnnualCapitalIncreasePct}
                onChange={(e) => setEstAnnualCapitalIncreasePct(e.target.value)}
              />
            </div>

            {!isNawy && effectiveInvestmentOption !== 'off_plan' && (
              <div className="fractional-field">
                <label htmlFor="frac-avg-rent-ret">Avg. Annual Rental Return (%)</label>
                <input
                  id="frac-avg-rent-ret"
                  type="number"
                  step="0.1"
                  min="0"
                  max="200"
                  placeholder="e.g. 9"
                  value={avgAnnualRentalReturnPct}
                  onChange={(e) => setAvgAnnualRentalReturnPct(e.target.value)}
                />
              </div>
            )}

            {(previewInvestment > 0 || previewTotalReturnPct !== null) && (
              <div className="fractional-field full-span">
                <div className="fractional-preview-banner" data-testid="fractional-investment-preview">
                  {previewInvestment > 0 && (
                    <span>
                      Total Paid (Auto-calculated):{' '}
                      <strong className="fs-num">{formatCurrency(previewInvestment)}</strong>
                    </span>
                  )}
                  {previewOwnershipPct && (
                    <span>
                      Ownership: <strong className="fs-num">{previewOwnershipPct}%</strong>
                    </span>
                  )}
                  {previewTotalReturnPct !== null && (
                    <span>
                      Est. Annual Total Return:{' '}
                      <strong className="fs-num positive">{previewTotalReturnPct}%</strong>
                    </span>
                  )}
                </div>
              </div>
            )}

            {!isEditing && effectiveFunding === 'installment' && (
              <>
                <div className="fractional-field">
                  <label htmlFor="frac-down-payment">Down Payment (EGP)</label>
                  <input
                    id="frac-down-payment"
                    type="number"
                    step="0.01"
                    min="0"
                    value={downPayment}
                    onChange={(e) => setDownPayment(e.target.value)}
                  />
                </div>
                <div className="fractional-field">
                  <label htmlFor="frac-inst-count">Installment Count *</label>
                  <input
                    id="frac-inst-count"
                    type="number"
                    min="1"
                    max="120"
                    required
                    value={installmentCount}
                    onChange={(e) => setInstallmentCount(e.target.value)}
                  />
                </div>
                <div className="fractional-field">
                  <label htmlFor="frac-inst-amount">Installment Amount (EGP) *</label>
                  <input
                    id="frac-inst-amount"
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={installmentAmount}
                    onChange={(e) => setInstallmentAmount(e.target.value)}
                  />
                </div>
                <div className="fractional-field">
                  <label htmlFor="frac-first-due">First Installment Date *</label>
                  <input
                    id="frac-first-due"
                    type="date"
                    required
                    value={firstInstallmentDate}
                    onChange={(e) => setFirstInstallmentDate(e.target.value)}
                  />
                </div>
                <div className="fractional-field">
                  <label htmlFor="frac-cadence">Cadence</label>
                  <select
                    id="frac-cadence"
                    value={cadence}
                    onChange={(e) => setCadence(e.target.value)}
                  >
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="semi_annual">Semi-Annual</option>
                    <option value="annual">Annual</option>
                  </select>
                </div>
              </>
            )}

            <div className="fractional-field full-span">
              <label htmlFor="frac-notes">Notes</label>
              <input
                id="frac-notes"
                type="text"
                maxLength={1000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            {!isEditing && (
              <>
                <div className="fractional-field full-span">
                  <label htmlFor="frac-sync-ledger">
                    <input
                      id="frac-sync-ledger"
                      type="checkbox"
                      checked={syncToLedger}
                      onChange={(e) => setSyncToLedger(e.target.checked)}
                      data-testid="frac-sync-ledger-checkbox"
                    />{' '}
                    Record {effectiveFunding === 'installment' ? 'Down Payment' : 'Purchase'} in Cash Ledger
                  </label>
                </div>
                {syncToLedger && (
                  <div className="fractional-field">
                    <label htmlFor="frac-payment-method">Payment Method</label>
                    <select
                      id="frac-payment-method"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                    >
                      <option value="Bank">Bank</option>
                      <option value="Cash">Cash</option>
                      <option value="Prepaid">Prepaid</option>
                    </select>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="fractional-modal-actions">
            <button type="button" className="fs-btn fs-btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="fs-btn fs-btn-primary"
              disabled={isSubmitting}
              data-testid="submit-fractional-btn"
            >
              {isSubmitting ? 'Saving…' : isEditing ? 'Update Position' : 'Save Position'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default FractionalFormModal;
