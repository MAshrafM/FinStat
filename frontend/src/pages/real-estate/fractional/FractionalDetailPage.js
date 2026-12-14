// frontend/src/pages/real-estate/fractional/FractionalDetailPage.js
import React, { useState, useEffect, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Trash2, CheckCircle2 } from 'lucide-react';
import fractionalService from '../../../services/fractionalRealEstateService';
import ProtectedAction from '../../../components/common/ProtectedAction';
import ConfirmModal from '../../../components/common/ConfirmModal';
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
  const [isDeleting, setIsDeleting] = useState(false);

  // Rental form state (SAFE only)
  const [rentalDate, setRentalDate] = useState(todayIso());
  const [rentalGross, setRentalGross] = useState('');
  const [rentalFees, setRentalFees] = useState('0');
  const [rentalTax, setRentalTax] = useState('0');
  const [rentalSync, setRentalSync] = useState(false);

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

  const handleRecordExit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await actionGuard.runWithGuard(async ({ idempotencyKey }) => {
        await fractionalService.recordExit(
          id,
          {
            exitType,
            date: exitDate,
            sharesSold: Number(exitShares),
            salePrice: Number(exitPrice),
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
          <button
            type="button"
            className="fractional-secondary-btn negative"
            onClick={() => setShowDeleteConfirm(true)}
            data-testid="delete-fractional-btn"
          >
            <Trash2 size={14} aria-hidden="true" /> Delete Position
          </button>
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

      {(m.remainingShares ?? property.totalShares) > 0 && (
        <section className="fractional-section-card" aria-label="Record Share Exit or Early Resale">
          <h2 className="fractional-section-title">Record Exit / Early Resale</h2>
          <ProtectedAction hide={true}>
            <form className="fractional-inline-form" onSubmit={handleRecordExit}>
              <div className="fractional-field">
                <label htmlFor="exit-type">Exit Type</label>
                <select
                  id="exit-type"
                  value={exitType}
                  onChange={(e) => setExitType(e.target.value)}
                >
                  <option value="share_sale">Share Sale</option>
                  {property.provider === 'Nawy_Shares' && property.fundingType === 'installment' && (
                    <option value="early_resale">Early Resale (Cancel Unpaid Installments)</option>
                  )}
                </select>
              </div>
              <div className="fractional-field">
                <label htmlFor="exit-date">Exit Date</label>
                <input
                  id="exit-date"
                  type="date"
                  required
                  value={exitDate}
                  onChange={(e) => setExitDate(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="exit-shares">Shares Sold</label>
                <input
                  id="exit-shares"
                  type="number"
                  step="any"
                  min="0.0001"
                  required
                  value={exitShares}
                  onChange={(e) => setExitShares(e.target.value)}
                />
              </div>
              <div className="fractional-field">
                <label htmlFor="exit-price">Sale Price (EGP)</label>
                <input
                  id="exit-price"
                  type="number"
                  step="0.01"
                  min="1"
                  required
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
                Record Exit
              </button>
            </form>
          </ProtectedAction>
        </section>
      )}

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
    </main>
  );
};

export default FractionalDetailPage;
