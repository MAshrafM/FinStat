// frontend/src/pages/real-estate/fractional/FractionalDetailPage.js
import React, { useState, useEffect, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Trash2, CheckCircle2, Pencil } from 'lucide-react';
import fractionalService from '../../../services/fractionalRealEstateService';
import ProtectedAction from '../../../components/common/ProtectedAction';
import ConfirmModal from '../../../components/common/ConfirmModal';
import FractionalFormModal from './FractionalFormModal';
import { Loading } from '../../../components/ui';
import { useSubmitGuard } from '../../../hooks/useSubmitGuard';
import { formatCurrency } from '../../../utils/formatters';
import './Fractional.css';

const todayIso = () => new Date().toISOString().split('T')[0];

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function emitToast(message, type = 'success') {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('app:toast', { detail: { message, type } }));
  }
}

const FractionalDetailPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [property, setProperty] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Rental form state (SAFE only)
  const [rentalDate, setRentalDate] = useState(todayIso());
  const [rentalGross, setRentalGross] = useState('');
  const [rentalFees, setRentalFees] = useState('0');
  const [rentalTax, setRentalTax] = useState('0');
  const [rentalSync, setRentalSync] = useState(false);

  // Buy more shares form state (SAFE only)
  const [buyDate, setBuyDate] = useState(todayIso());
  const [buyShares, setBuyShares] = useState('');
  const [buyPricePerShare, setBuyPricePerShare] = useState('');
  const [buyFees, setBuyFees] = useState('0');
  const [buyUpdateCurrentPrice, setBuyUpdateCurrentPrice] = useState(true);
  const [buySync, setBuySync] = useState(false);
  const [buyPaymentMethod, setBuyPaymentMethod] = useState('Bank');
  const [pendingDeleteEvent, setPendingDeleteEvent] = useState(null);

  // Exit form state
  const [exitType, setExitType] = useState('share_sale');
  const [exitDate, setExitDate] = useState(todayIso());
  const [exitShares, setExitShares] = useState('');
  const [exitPrice, setExitPrice] = useState('');
  const [exitFees, setExitFees] = useState('0');
  const [exitSync, setExitSync] = useState(false);

  const actionGuard = useSubmitGuard();

  const loadProperty = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fractionalService.getFractionalPropertyById(id);
      setProperty(data);
      if (data?.fundingType === 'installment' && data?.installments?.some((i) => i.status === 'pending')) {
        setExitType('early_resale');
      } else {
        setExitType('share_sale');
      }
    } catch (err) {
      setError(err?.message || 'Failed to load fractional property');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadProperty();
  }, [loadProperty]);

  const handleAddRental = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await actionGuard.runWithGuard(async ({ idempotencyKey }) => {
        await fractionalService.addRentalPayout(
          id,
          {
            date: rentalDate,
            grossAmount: Number(rentalGross),
            fees: Number(rentalFees || 0),
            tax: Number(rentalTax || 0),
            ...(rentalSync ? { syncToLedger: true, paymentMethod: 'Bank' } : {}),
          },
          { headers: { 'Idempotency-Key': idempotencyKey } }
        );
      });
      setRentalGross('');
      setRentalFees('0');
      setRentalTax('0');
      await loadProperty();
    } catch (err) {
      setError(err?.message || 'Failed to add rental payout');
    }
  };

  const handlePayInstallment = async (installmentId) => {
    setError('');
    try {
      await actionGuard.runWithGuard(async ({ idempotencyKey }) => {
        await fractionalService.payInstallment(
          id,
          installmentId,
          { paidDate: todayIso() },
          { headers: { 'Idempotency-Key': idempotencyKey } }
        );
      });
      await loadProperty();
    } catch (err) {
      setError(err?.message || 'Failed to mark installment as paid');
    }
  };

  const handleAddPurchase = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await actionGuard.runWithGuard(async ({ idempotencyKey }) => {
        await fractionalService.addPurchaseTranche(
          id,
          {
            date: buyDate,
            shares: Number(buyShares),
            pricePerShare: Number(buyPricePerShare),
            fees: Number(buyFees || 0),
            updateCurrentPrice: buyUpdateCurrentPrice,
            ...(buySync ? { syncToLedger: true, paymentMethod: buyPaymentMethod } : {}),
          },
          { headers: { 'Idempotency-Key': idempotencyKey } }
        );
      });
      setBuyShares('');
      setBuyPricePerShare('');
      setBuyFees('0');
      emitToast('Additional shares purchased');
      await loadProperty();
    } catch (err) {
      setError(err?.message || 'Failed to record share purchase');
    }
  };

  const handleConfirmDeleteEvent = async () => {
    if (!pendingDeleteEvent) return;
    setError('');
    setIsDeleting(true);
    try {
      if (pendingDeleteEvent.kind === 'purchase') {
        await fractionalService.deletePurchaseTranche(id, pendingDeleteEvent.eventId);
        emitToast('Purchase tranche reversed');
      } else if (pendingDeleteEvent.kind === 'exit') {
        await fractionalService.deleteExit(id, pendingDeleteEvent.eventId);
        emitToast('Share sale reversed');
      }
      setPendingDeleteEvent(null);
      await loadProperty();
    } catch (err) {
      setError(err?.message || 'Failed to delete event');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRecordExit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const isPerShareSale = exitType === 'share_sale';
      await actionGuard.runWithGuard(async ({ idempotencyKey }) => {
        await fractionalService.recordExit(
          id,
          {
            exitType,
            date: exitDate,
            sharesSold: Number(exitShares),
            ...(isPerShareSale
              ? { salePricePerShare: Number(exitPrice) }
              : { salePrice: Number(exitPrice) }),
            fees: Number(exitFees || 0),
            ...(exitSync ? { syncToLedger: true, paymentMethod: 'Bank' } : {}),
          },
          { headers: { 'Idempotency-Key': idempotencyKey } }
        );
      });
      setExitShares('');
      setExitPrice('');
      setExitFees('0');
      emitToast('Fractional exit recorded');
      await loadProperty();
    } catch (err) {
      setError(err?.message || 'Failed to record exit');
    }
  };

  const handleUpdatePosition = async (payload) => {
    setError('');
    await fractionalService.updateFractionalProperty(id, payload);
    emitToast('Fractional position updated');
    await loadProperty();
  };

  const handleDeletePosition = async () => {
    setError('');
    setIsDeleting(true);
    try {
      await fractionalService.deleteFractionalProperty(id);
      setShowDeleteConfirm(false);
      emitToast('Fractional position deleted');
      navigate('/real-estate?tab=fractional');
    } catch (err) {
      setError(err?.message || 'Failed to delete fractional position');
    } finally {
      setIsDeleting(false);
    }
  };

  if (loading) {
    return (
      <main className="fractional-detail-page">
        <Loading variant="card" text="Loading fractional position…" />
      </main>
    );
  }

  if (!property) {
    return (
      <main className="fractional-detail-page">
        <p className="negative" role="alert">
          {error || 'Fractional position not found.'}
        </p>
        <Link to="/real-estate?tab=fractional" className="fractional-link-btn">
          <ArrowLeft size={14} aria-hidden="true" /> Back to Fractional Real Estate
        </Link>
      </main>
    );
  }

  const m = property.metrics || {};

  return (
    <main className="fractional-detail-page" data-testid="fractional-detail-page">
      <div className="fractional-toolbar">
        <Link to="/real-estate?tab=fractional" className="fractional-link-btn">
          <ArrowLeft size={14} aria-hidden="true" /> Back to Real Estate Hub
        </Link>
        <ProtectedAction hide={true}>
          <div className="fractional-toolbar-actions">
            <button
              type="button"
              className="fs-btn fs-btn-secondary"
              onClick={() => setShowEditModal(true)}
              data-testid="edit-fractional-btn"
            >
              <Pencil size={14} aria-hidden="true" /> Edit Position
            </button>
            <button
              type="button"
              className="fs-btn fs-btn-secondary negative"
              onClick={() => setShowDeleteConfirm(true)}
              data-testid="delete-fractional-btn"
            >
              <Trash2 size={14} aria-hidden="true" /> Delete Position
            </button>
          </div>
        </ProtectedAction>
      </div>

      <header>
        <h1 className="fractional-card-title">{property.propertyName}</h1>
        <div className="fractional-badges">
          <span className="fractional-chip">
            {property.provider === 'SAFE_Madinet_Masr' ? 'SAFE by Madinet Masr' : 'Nawy Shares'}
          </span>
          <span className="fractional-chip">
            {property.provider === 'Nawy_Shares'
              ? 'Installment Plan'
              : property.investmentOption === 'off_plan'
                ? 'Off-Plan'
                : 'Rented Property'}
          </span>
          <span className="fractional-chip">{property.status}</span>
        </div>
      </header>

      {error && (
        <p className="negative" role="alert">
          {error}
        </p>
      )}

      <section className="fractional-kpi-grid" aria-label="Position metrics">
        <div className="fractional-kpi-card">
          <span className="fractional-kpi-label">Net Worth Equity</span>
          <strong className="fractional-kpi-val fs-privacy-mask">
            {formatCurrency(m.netWorthEquity || 0)}
          </strong>
        </div>
        <div className="fractional-kpi-card">
          <span className="fractional-kpi-label">Paid Capital</span>
          <strong className="fractional-kpi-val fs-privacy-mask">
            {formatCurrency(m.paidToDate || 0)}
          </strong>
        </div>
        <div className="fractional-kpi-card">
          <span className="fractional-kpi-label">Shares Remaining</span>
          <strong className="fractional-kpi-val">
            {m.remainingShares ?? property.totalShares} / {property.totalShares}
          </strong>
        </div>
        <div className="fractional-kpi-card">
          <span className="fractional-kpi-label">Realized P&amp;L</span>
          <strong
            className={`fractional-kpi-val fs-privacy-mask ${
              (m.realizedPnL || 0) >= 0 ? 'positive' : 'negative'
            }`}
          >
            {formatCurrency(m.realizedPnL || 0)}
          </strong>
        </div>
      </section>

      <section className="fractional-section-card" aria-label="Investment Info and Estimates" data-testid="fractional-investment-info">
        <h2 className="fractional-section-title">Investment Info &amp; Return Estimates</h2>
        <div className="fractional-info-list">
          {m.propertyTotalPrice != null && (
            <div className="fractional-info-row">
              <span>Whole Property Price</span>
              <strong className="fs-num fs-privacy-mask">{formatCurrency(m.propertyTotalPrice)}</strong>
            </div>
          )}
          <div className="fractional-info-row">
            <span>Share Purchase Price</span>
            <strong className="fs-num fs-privacy-mask">{formatCurrency(property.unitPurchasePrice || 0)}</strong>
          </div>
          <div className="fractional-info-row">
            <span>Current Share Price</span>
            <strong className="fs-num fs-privacy-mask">{formatCurrency(property.currentUnitPrice || 0)}</strong>
          </div>
          {m.propertyTotalShares != null && (
            <div className="fractional-info-row">
              <span>Property Total Shares</span>
              <strong className="fs-num">{m.propertyTotalShares.toLocaleString()}</strong>
            </div>
          )}
          {m.ownershipPct != null && (
            <div className="fractional-info-row">
              <span>Your Ownership Share</span>
              <strong className="fs-num">{m.ownershipPct}%</strong>
            </div>
          )}
          {m.estAnnualCapitalIncreasePct != null && (
            <div className="fractional-info-row">
              <span>Est. Annual Capital Increase</span>
              <strong className="fs-num">{m.estAnnualCapitalIncreasePct}%</strong>
            </div>
          )}
          {m.avgAnnualRentalReturnPct != null && (
            <div className="fractional-info-row">
              <span>Average Annual Rental Return</span>
              <strong className="fs-num">{m.avgAnnualRentalReturnPct}%</strong>
            </div>
          )}
          {m.estAnnualTotalReturnPct != null && (
            <div className="fractional-info-row fractional-info-highlight">
              <span>Estimated Annual Total Return</span>
              <strong className="fs-num positive">{m.estAnnualTotalReturnPct}%</strong>
            </div>
          )}
          {m.estAnnualCapitalGain != null && (
            <div className="fractional-info-row">
              <span>Est. 1-Year Capital Gain (Your Shares)</span>
              <strong className="fs-num fs-privacy-mask positive">
                +{formatCurrency(m.estAnnualCapitalGain)}
              </strong>
            </div>
          )}
          {m.estAnnualRent != null && (
            <div className="fractional-info-row">
              <span>Est. Annual Rental Income (Your Shares)</span>
              <strong className="fs-num fs-privacy-mask positive">
                +{formatCurrency(m.estAnnualRent)}
              </strong>
            </div>
          )}
          {m.projected1YearValue != null && (
            <div className="fractional-info-row">
              <span>Projected 1-Year Position Value</span>
              <strong className="fs-num fs-privacy-mask">
                {formatCurrency(m.projected1YearValue)}
              </strong>
            </div>
          )}
        </div>
      </section>

      {property.provider === 'SAFE_Madinet_Masr' && property.investmentOption !== 'off_plan' && (
        <section className="fractional-section-card" aria-label="SAFE Rental Distributions">
          <h2 className="fractional-section-title">SAFE Rental Distributions</h2>
          <ProtectedAction hide={true}>
            <form className="fractional-inline-form" onSubmit={handleAddRental}>
              <div className="fractional-field">
                <label htmlFor="rental-date">Payout Date</label>
                <input
                  id="rental-date"
                  type="date"
                  required
                  value={rentalDate}
                  onChange={(e) => setRentalDate(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="rental-gross">Gross (EGP)</label>
                <input
                  id="rental-gross"
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={rentalGross}
                  onChange={(e) => setRentalGross(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="rental-fees">Fees (EGP)</label>
                <input
                  id="rental-fees"
                  type="number"
                  step="0.01"
                  min="0"
                  value={rentalFees}
                  onChange={(e) => setRentalFees(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="rental-tax">Tax (EGP)</label>
                <input
                  id="rental-tax"
                  type="number"
                  step="0.01"
                  min="0"
                  value={rentalTax}
                  onChange={(e) => setRentalTax(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="rental-sync">
                  <input
                    id="rental-sync"
                    type="checkbox"
                    checked={rentalSync}
                    onChange={(e) => setRentalSync(e.target.checked)}
                  />{' '}
                  Sync to Bank Ledger
                </label>
              </div>
              <button
                type="submit"
                className="fs-btn fs-btn-primary"
                disabled={actionGuard.isSubmitting}
                data-testid="add-rental-btn"
              >
                Log Rental Payout
              </button>
            </form>
          </ProtectedAction>

          {(property.rentalPayouts || []).length === 0 ? (
            <p className="fractional-metric-label">No rental payouts logged yet.</p>
          ) : (
            <ul className="fractional-event-list">
              {property.rentalPayouts.map((r) => (
                <li key={r._id} className="fractional-event-row">
                  <span>{formatShortDate(r.date)}</span>
                  <strong className="fs-privacy-mask positive">
                    Net: {formatCurrency(r.netPayout)}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {property.fundingType === 'installment' && (
        <section className="fractional-section-card" aria-label="Nawy Installment Schedule">
          <h2 className="fractional-section-title">Installment Schedule</h2>
          <ul className="fractional-event-list">
            {(property.installments || []).map((inst) => (
              <li
                key={inst._id}
                className="fractional-event-row"
                data-testid={`installment-row-${inst._id}`}
              >
                <div>
                  <strong>{formatShortDate(inst.dueDate)}</strong> ·{' '}
                  <span className="fs-privacy-mask">{formatCurrency(inst.amount)}</span>
                </div>
                <div className="fractional-badges">
                  <span className={`fractional-chip ${inst.status === 'paid' ? 'positive' : ''}`}>
                    {inst.status}
                  </span>
                  {inst.status === 'pending' && (
                    <ProtectedAction hide={true}>
                      <button
                        type="button"
                        className="fs-btn fs-btn-primary"
                        disabled={actionGuard.isSubmitting}
                        onClick={() => handlePayInstallment(inst._id)}
                        data-testid={`pay-installment-${inst._id}`}
                      >
                        <CheckCircle2 size={14} aria-hidden="true" /> Mark Paid
                      </button>
                    </ProtectedAction>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {property.provider === 'SAFE_Madinet_Masr' && property.fundingType === 'fully_funded' && (
        <section className="fractional-section-card" aria-label="Buy More Shares and Purchase History" data-testid="fractional-purchases-section">
          <h2 className="fractional-section-title">Buy More Shares &amp; Purchase History</h2>
          <ProtectedAction hide={true}>
            <form className="fractional-inline-form" onSubmit={handleAddPurchase}>
              <div className="fractional-field">
                <label htmlFor="buy-date">Purchase Date</label>
                <input
                  id="buy-date"
                  type="date"
                  required
                  value={buyDate}
                  onChange={(e) => setBuyDate(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="buy-shares">Number of Shares Bought</label>
                <input
                  id="buy-shares"
                  type="number"
                  step="any"
                  min="0.0001"
                  required
                  placeholder="e.g. 3"
                  value={buyShares}
                  onChange={(e) => setBuyShares(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="buy-price">Price per Share (EGP)</label>
                <input
                  id="buy-price"
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  placeholder="e.g. 5500"
                  value={buyPricePerShare}
                  onChange={(e) => setBuyPricePerShare(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="buy-fees">Fees (EGP)</label>
                <input
                  id="buy-fees"
                  type="number"
                  step="0.01"
                  min="0"
                  value={buyFees}
                  onChange={(e) => setBuyFees(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="buy-update-current">
                  <input
                    id="buy-update-current"
                    type="checkbox"
                    checked={buyUpdateCurrentPrice}
                    onChange={(e) => setBuyUpdateCurrentPrice(e.target.checked)}
                  />{' '}
                  Update Current Price / Share
                </label>
              </div>
              <div className="fractional-field">
                <label htmlFor="buy-sync">
                  <input
                    id="buy-sync"
                    type="checkbox"
                    checked={buySync}
                    onChange={(e) => setBuySync(e.target.checked)}
                  />{' '}
                  Sync to Cash Ledger
                </label>
              </div>
              {buySync && (
                <div className="fractional-field">
                  <label htmlFor="buy-method">Payment Method</label>
                  <select
                    id="buy-method"
                    value={buyPaymentMethod}
                    onChange={(e) => setBuyPaymentMethod(e.target.value)}
                  >
                    <option value="Bank">Bank</option>
                    <option value="Cash">Cash</option>
                    <option value="Prepaid">Prepaid</option>
                  </select>
                </div>
              )}
              <button
                type="submit"
                className="fs-btn fs-btn-primary"
                disabled={actionGuard.isSubmitting}
                data-testid="add-purchase-btn"
              >
                Buy Shares
              </button>
            </form>
            {Number(buyShares) > 0 && Number(buyPricePerShare) > 0 && (
              <div className="fractional-preview-banner" data-testid="buy-shares-preview">
                <span>
                  Total Paid (Auto-calculated):{' '}
                  <strong className="fs-num fs-privacy-mask">
                    {formatCurrency(
                      Number(buyShares) * Number(buyPricePerShare) + (Number(buyFees) || 0)
                    )}
                  </strong>
                </span>
              </div>
            )}
          </ProtectedAction>

          <ul className="fractional-event-list">
            {(property.purchases || []).length === 0 ? (
              <li className="fractional-event-row">
                <div>
                  <strong>{formatShortDate(property.purchaseDate)}</strong> · Initial Purchase (
                  {property.totalShares} shares @{' '}
                  <span className="fs-privacy-mask">{formatCurrency(property.unitPurchasePrice || 0)}</span>)
                </div>
                <strong className="fs-num fs-privacy-mask">
                  {formatCurrency(property.totalContractPrice || 0)}
                </strong>
              </li>
            ) : (
              <>
                {(() => {
                  const tranchesShares = (property.purchases || []).reduce(
                    (s, p) => s + Number(p.shares || 0),
                    0
                  );
                  const tranchesCost = (property.purchases || []).reduce(
                    (s, p) => s + Number(p.totalCost || 0),
                    0
                  );
                  const initShares = Number((Number(property.totalShares || 0) - tranchesShares).toFixed(6));
                  const initCost = Math.max(0, Number((Number(property.totalContractPrice || 0) - tranchesCost).toFixed(2)));
                  return initShares > 0 ? (
                    <li className="fractional-event-row">
                      <div>
                        <strong>{formatShortDate(property.purchaseDate)}</strong> · Initial Purchase (
                        {initShares} shares)
                      </div>
                      <strong className="fs-num fs-privacy-mask">{formatCurrency(initCost)}</strong>
                    </li>
                  ) : null;
                })()}
                {(property.purchases || []).map((p) => (
                  <li key={p._id} className="fractional-event-row" data-testid={`purchase-row-${p._id}`}>
                    <div>
                      <strong>{formatShortDate(p.date)}</strong> · +{p.shares} shares @{' '}
                      <span className="fs-privacy-mask">{formatCurrency(p.pricePerShare)}</span>
                      {Number(p.fees) > 0 && (
                        <>
                          {' '}· Fees <span className="fs-privacy-mask">{formatCurrency(p.fees)}</span>
                        </>
                      )}
                    </div>
                    <div className="fractional-toolbar-actions">
                      <strong className="fs-num fs-privacy-mask">{formatCurrency(p.totalCost)}</strong>
                      <ProtectedAction hide={true}>
                        <button
                          type="button"
                          className="fs-btn fs-btn-secondary negative"
                          onClick={() =>
                            setPendingDeleteEvent({
                              kind: 'purchase',
                              eventId: p._id,
                              label: `purchase of ${p.shares} shares on ${formatShortDate(p.date)}`,
                            })
                          }
                          data-testid={`delete-purchase-${p._id}`}
                        >
                          <Trash2 size={13} aria-hidden="true" /> Delete
                        </button>
                      </ProtectedAction>
                    </div>
                  </li>
                ))}
              </>
            )}
          </ul>
        </section>
      )}

      {((m.remainingShares ?? property.totalShares) > 0 || (property.exits || []).length > 0) && (
        <section className="fractional-section-card" aria-label="Record Share Exit or Early Resale" data-testid="fractional-exits-section">
          <h2 className="fractional-section-title">Sell Shares / Record Exit</h2>
          {(m.remainingShares ?? property.totalShares) > 0 && (
            <ProtectedAction hide={true}>
              <form className="fractional-inline-form" onSubmit={handleRecordExit}>
                <div className="fractional-field">
                  <label htmlFor="exit-type">Exit Type</label>
                  <select
                    id="exit-type"
                    value={exitType}
                    onChange={(e) => setExitType(e.target.value)}
                  >
                    <option value="share_sale">Partial / Full Share Sale</option>
                    {property.provider === 'Nawy_Shares' && property.fundingType === 'installment' && (
                      <option value="early_resale">Early Resale (Cancel Unpaid Installments)</option>
                    )}
                  </select>
                </div>
                <div className="fractional-field">
                  <label htmlFor="exit-date">Sale Date</label>
                  <input
                    id="exit-date"
                    type="date"
                    required
                    value={exitDate}
                    onChange={(e) => setExitDate(e.target.value)}
                  />
                </div>
                <div className="fractional-field">
                  <label htmlFor="exit-shares">Number of Shares Sold</label>
                  <input
                    id="exit-shares"
                    type="number"
                    step="any"
                    min="0.0001"
                    max={m.remainingShares ?? property.totalShares}
                    required
                    placeholder={`Max ${m.remainingShares ?? property.totalShares}`}
                    value={exitShares}
                    onChange={(e) => setExitShares(e.target.value)}
                  />
                </div>
                <div className="fractional-field">
                  <label htmlFor="exit-price">
                    {exitType === 'share_sale' ? 'Sale Price per Share (EGP)' : 'Total Resale Price (EGP)'}
                  </label>
                  <input
                    id="exit-price"
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    placeholder={exitType === 'share_sale' ? 'Price of 1 share' : 'Total resale amount'}
                    value={exitPrice}
                    onChange={(e) => setExitPrice(e.target.value)}
                  />
                </div>
                <div className="fractional-field">
                  <label htmlFor="exit-fees">Fees (EGP)</label>
                  <input
                    id="exit-fees"
                    type="number"
                    step="0.01"
                    min="0"
                    value={exitFees}
                    onChange={(e) => setExitFees(e.target.value)}
                  />
                </div>
                <div className="fractional-field">
                  <label htmlFor="exit-sync">
                    <input
                      id="exit-sync"
                      type="checkbox"
                      checked={exitSync}
                      onChange={(e) => setExitSync(e.target.checked)}
                    />{' '}
                    Sync to Bank Ledger
                  </label>
                </div>
                <button
                  type="submit"
                  className="fs-btn fs-btn-primary"
                  disabled={actionGuard.isSubmitting}
                  data-testid="record-exit-btn"
                >
                  Record Sale
                </button>
              </form>
              {Number(exitShares) > 0 && Number(exitPrice) > 0 && (() => {
                const gross =
                  exitType === 'share_sale'
                    ? Number(exitShares) * Number(exitPrice)
                    : Number(exitPrice);
                const net = Math.max(0, gross - (Number(exitFees) || 0));
                return (
                  <div className="fractional-preview-banner" data-testid="sell-shares-preview">
                    <span>
                      Gross Sale (Auto-calculated):{' '}
                      <strong className="fs-num fs-privacy-mask">{formatCurrency(gross)}</strong>
                    </span>
                    <span>
                      Net Proceeds:{' '}
                      <strong className="fs-num fs-privacy-mask positive">{formatCurrency(net)}</strong>
                    </span>
                  </div>
                );
              })()}
            </ProtectedAction>
          )}

          {(property.exits || []).length > 0 && (
            <ul className="fractional-event-list">
              {(property.exits || []).map((ex) => (
                <li key={ex._id} className="fractional-event-row" data-testid={`exit-row-${ex._id}`}>
                  <div>
                    <strong>{formatShortDate(ex.date)}</strong> · Sold {ex.sharesSold} shares
                    {ex.pricePerShare != null && (
                      <>
                        {' '}@ <span className="fs-privacy-mask">{formatCurrency(ex.pricePerShare)}</span>
                      </>
                    )}
                    {' '}· Net{' '}
                    <span className="fs-privacy-mask">{formatCurrency(ex.netProceeds)}</span>
                  </div>
                  <div className="fractional-toolbar-actions">
                    <strong
                      className={`fs-num fs-privacy-mask ${
                        Number(ex.realizedPnL || 0) >= 0 ? 'positive' : 'negative'
                      }`}
                    >
                      P&amp;L: {Number(ex.realizedPnL || 0) >= 0 ? '+' : ''}
                      {formatCurrency(ex.realizedPnL || 0)}
                    </strong>
                    <ProtectedAction hide={true}>
                      <button
                        type="button"
                        className="fs-btn fs-btn-secondary negative"
                        onClick={() =>
                          setPendingDeleteEvent({
                            kind: 'exit',
                            eventId: ex._id,
                            label: `sale of ${ex.sharesSold} shares on ${formatShortDate(ex.date)}`,
                          })
                        }
                        data-testid={`delete-exit-${ex._id}`}
                      >
                        <Trash2 size={13} aria-hidden="true" /> Delete
                      </button>
                    </ProtectedAction>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ConfirmModal
        isOpen={Boolean(pendingDeleteEvent)}
        title={pendingDeleteEvent?.kind === 'purchase' ? 'Reverse Purchase Tranche' : 'Reverse Share Sale'}
        message={
          pendingDeleteEvent
            ? `Are you sure you want to delete the ${pendingDeleteEvent.label}? Any linked cash-ledger entry will also be reversed.`
            : ''
        }
        confirmText="Reverse & Delete"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={handleConfirmDeleteEvent}
        onCancel={() => setPendingDeleteEvent(null)}
      />

      <ConfirmModal
        isOpen={showDeleteConfirm}
        title="Delete Fractional Position"
        message={`Are you sure you want to delete "${property.propertyName}"? Any linked cash-ledger entries will also be reversed.`}
        confirmText="Delete Position"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={handleDeletePosition}
        onCancel={() => setShowDeleteConfirm(false)}
      />

      {showEditModal && (
        <FractionalFormModal
          isOpen={showEditModal}
          onClose={() => setShowEditModal(false)}
          onSubmit={handleUpdatePosition}
          initialData={property}
        />
      )}
    </main>
  );
};

export default FractionalDetailPage;
