// frontend/src/pages/real-estate/fractional/FractionalTabView.js
import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Building2, ArrowRight, Pencil } from 'lucide-react';
import fractionalService from '../../../services/fractionalRealEstateService';
import ProtectedAction from '../../../components/common/ProtectedAction';
import FractionalFormModal from './FractionalFormModal';
import { formatCurrency } from '../../../utils/formatters';
import './Fractional.css';

const PROVIDER_LABELS = {
  SAFE_Madinet_Masr: 'SAFE by Madinet Masr',
  Nawy_Shares: 'Nawy Shares',
};

const FractionalTabView = () => {
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({
    totalNetWorthEquity: 0,
    totalPaidCapital: 0,
    totalCumulativeRent: 0,
    totalRealizedPnL: 0,
  });
  const [providerFilter, setProviderFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingItem, setEditingItem] = useState(null);

  const loadPositions = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fractionalService.getFractionalProperties({ provider: providerFilter });
      setItems(Array.isArray(data.items) ? data.items : []);
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      setError(err?.message || 'Failed to load fractional real estate positions');
    } finally {
      setLoading(false);
    }
  }, [providerFilter]);

  useEffect(() => {
    loadPositions();
  }, [loadPositions]);

  const handleCreate = async (payload, { idempotencyKey }) => {
    await fractionalService.createFractionalProperty(payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    });
    await loadPositions();
  };

  const handleUpdate = async (payload) => {
    if (!editingItem) return;
    await fractionalService.updateFractionalProperty(editingItem._id, payload);
    setEditingItem(null);
    await loadPositions();
  };

  return (
    <section className="fractional-view" data-testid="fractional-tab-view">
      <div className="fractional-toolbar">
        <div className="fractional-filter-pills" role="group" aria-label="Filter by provider">
          {[
            { id: 'all', label: 'All Providers' },
            { id: 'SAFE_Madinet_Masr', label: 'SAFE by Madinet Masr' },
            { id: 'Nawy_Shares', label: 'Nawy Shares' },
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              className={`fractional-pill ${providerFilter === pill.id ? 'active' : ''}`}
              onClick={() => setProviderFilter(pill.id)}
              data-testid={`provider-filter-${pill.id}`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <ProtectedAction hide={true}>
          <button
            type="button"
            className="fs-btn fs-btn-primary"
            onClick={() => setShowCreateModal(true)}
            data-testid="add-fractional-btn"
          >
            <Plus size={16} aria-hidden="true" />
            <span>Add Fractional Position</span>
          </button>
        </ProtectedAction>
      </div>

      {error && (
        <p className="negative" role="alert">
          {error}
        </p>
      )}

      <div className="fractional-kpi-grid" aria-label="Fractional real estate summary">
        <div className="fractional-kpi-card">
          <span className="fractional-kpi-label">Net Worth Equity</span>
          <strong className="fractional-kpi-val fs-privacy-mask" data-testid="frac-kpi-equity">
            {formatCurrency(summary.totalNetWorthEquity || 0)}
          </strong>
        </div>
        <div className="fractional-kpi-card">
          <span className="fractional-kpi-label">Paid Capital</span>
          <strong className="fractional-kpi-val fs-privacy-mask" data-testid="frac-kpi-paid">
            {formatCurrency(summary.totalPaidCapital || 0)}
          </strong>
        </div>
        <div className="fractional-kpi-card">
          <span className="fractional-kpi-label">Cumulative Rent (SAFE)</span>
          <strong className="fractional-kpi-val fs-privacy-mask positive">
            {formatCurrency(summary.totalCumulativeRent || 0)}
          </strong>
        </div>
        <div className="fractional-kpi-card">
          <span className="fractional-kpi-label">Realized P&amp;L</span>
          <strong
            className={`fractional-kpi-val fs-privacy-mask ${
              (summary.totalRealizedPnL || 0) >= 0 ? 'positive' : 'negative'
            }`}
          >
            {formatCurrency(summary.totalRealizedPnL || 0)}
          </strong>
        </div>
      </div>

      {loading ? (
        <p>Loading fractional real estate positions…</p>
      ) : items.length === 0 ? (
        <div className="fractional-section-card" data-testid="fractional-empty-state">
          <Building2 size={24} aria-hidden="true" />
          <p>No fractional real estate positions recorded yet.</p>
        </div>
      ) : (
        <div className="fractional-cards-grid">
          {items.map((item) => {
            const m = item.metrics || {};
            return (
              <article
                key={item._id}
                className="fractional-card"
                data-testid={`fractional-card-${item._id}`}
              >
                <div className="fractional-card-head">
                  <div>
                    <h2 className="fractional-card-title">{item.propertyName}</h2>
                    <div className="fractional-badges">
                      <span className="fractional-chip">
                        {PROVIDER_LABELS[item.provider] || item.provider}
                      </span>
                      <span className="fractional-chip">
                        {item.provider === 'Nawy_Shares'
                          ? 'Installment Plan'
                          : item.investmentOption === 'off_plan'
                            ? 'Off-Plan'
                            : 'Rented Property'}
                      </span>
                      <span className="fractional-chip">{item.status}</span>
                    </div>
                  </div>
                </div>

                <div className="fractional-metrics-row">
                  <div>
                    <span className="fractional-metric-label">Net Worth Equity</span>
                    <strong className="fractional-metric-value fs-privacy-mask">
                      {formatCurrency(m.netWorthEquity || 0)}
                    </strong>
                  </div>
                  <div>
                    <span className="fractional-metric-label">Shares Remaining</span>
                    <strong className="fractional-metric-value">
                      {m.remainingShares ?? item.totalShares} / {item.totalShares}
                    </strong>
                  </div>
                  {item.provider === 'SAFE_Madinet_Masr' && item.investmentOption !== 'off_plan' ? (
                    <div>
                      <span className="fractional-metric-label">Cumulative Rent</span>
                      <strong className="fractional-metric-value fs-privacy-mask positive">
                        {formatCurrency(m.cumulativeNetRent || 0)}
                      </strong>
                    </div>
                  ) : item.provider === 'SAFE_Madinet_Masr' ? (
                    <div>
                      <span className="fractional-metric-label">Cost Basis</span>
                      <strong className="fractional-metric-value fs-privacy-mask">
                        {formatCurrency(m.activeCostBasis || 0)}
                      </strong>
                    </div>
                  ) : (
                    <div>
                      <span className="fractional-metric-label">Remaining Commitment</span>
                      <strong className="fractional-metric-value fs-privacy-mask">
                        {formatCurrency(m.remainingCommitment || 0)}
                      </strong>
                    </div>
                  )}
                  <div>
                    <span className="fractional-metric-label">
                      {item.fundingType === 'installment' ? 'Est. Market Value (Info)' : 'Total Return'}
                    </span>
                    <strong className="fractional-metric-value fs-privacy-mask">
                      {item.fundingType === 'installment'
                        ? formatCurrency(m.estimatedMarketValue || 0)
                        : formatCurrency(m.totalReturn || 0)}
                    </strong>
                  </div>
                </div>

                <div className="fractional-card-footer">
                  <span className="fractional-metric-label">{item.location || item.developer || 'Egypt'}</span>
                  <div className="fractional-toolbar-actions">
                    <ProtectedAction hide={true}>
                      <button
                        type="button"
                        className="fs-btn fs-btn-secondary"
                        onClick={() => setEditingItem(item)}
                        data-testid={`edit-fractional-${item._id}`}
                      >
                        <Pencil size={13} aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                    </ProtectedAction>
                    <Link
                      to={`/real-estate/fractional/${item._id}`}
                      className="fractional-link-btn"
                      data-testid={`view-fractional-${item._id}`}
                    >
                      <span>Manage</span>
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <p className="fractional-disclaimer">
        User-entered tracking for SAFE by Madinet Masr and Nawy Shares. FinStat does not connect to
        brokerage APIs or provide tax/legal advice. Nawy installment positions contribute paid capital
        only to Net Worth until delivery or resale.
      </p>

      {showCreateModal && (
        <FractionalFormModal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSubmit={handleCreate}
        />
      )}

      {editingItem && (
        <FractionalFormModal
          isOpen={Boolean(editingItem)}
          onClose={() => setEditingItem(null)}
          onSubmit={handleUpdate}
          initialData={editingItem}
        />
      )}
    </section>
  );
};

export default FractionalTabView;
