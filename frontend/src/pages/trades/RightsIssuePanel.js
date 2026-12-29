// frontend/src/pages/trades/RightsIssuePanel.js
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getRightsPositions,
  grantRights,
  buyRights,
  sellRights,
  exerciseRights,
  expireRights,
} from '../../services/corporateActionService';
import { clearApiCache } from '../../services/apiClient';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency } from '../../utils/formatters';
import './RightsIssuePanel.css';

const SCENARIOS = [
  { id: 'grant', label: '1. Grant Rights' },
  { id: 'buy', label: '2. Buy Rights' },
  { id: 'sell', label: '3. Sell Rights' },
  { id: 'exercise', label: '4. Exercise Rights' },
  { id: 'expire', label: '5. Expire Worthless' },
];

const positionKey = (stockCode, broker) => `${stockCode}__${broker}`;

const RightsIssuePanel = ({ availablePositions = [], onSuccess = null }) => {
  const { addToast, showToast } = useToast();
  const notify = showToast || addToast;
  const { canModify } = useAuth();

  const [scenario, setScenario] = useState('exercise');
  const [positions, setPositions] = useState([]);
  const [selectedRightsKey, setSelectedRightsKey] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const defaultStock = availablePositions[0]?._id?.stockCode || 'COMI';
  const defaultBroker = availablePositions[0]?._id?.broker || 'Thndr';

  const [form, setForm] = useState({
    date: new Date().toISOString().split('T')[0],
    broker: defaultBroker,
    underlyingStockCode: defaultStock,
    rightsTicker: `${defaultStock}_R1`,
    ratio: '1',
    rightsUnits: '100',
    price: '5',
    subscriptionPrice: '10',
    subscriptionFees: '0',
    fees: '0',
    rightsSource: 'granted',
    notes: '',
  });

  // Held position matching current Grant selection
  const selectedHeldPosition = useMemo(() => {
    if (!Array.isArray(availablePositions) || availablePositions.length === 0) return null;
    return (
      availablePositions.find(
        (p) =>
          p?._id?.stockCode === form.underlyingStockCode &&
          p?._id?.broker === form.broker
      ) || availablePositions[0]
    );
  }, [availablePositions, form.underlyingStockCode, form.broker]);

  const heldSharesForGrant = Number(selectedHeldPosition?.currentShares || 0);
  const grantRatioNum = Number(form.ratio) || 0;
  const calculatedGrantUnits =
    heldSharesForGrant > 0 && grantRatioNum > 0
      ? Math.ceil(heldSharesForGrant * grantRatioNum)
      : Number(form.rightsUnits) || 0;

  // Consolidated rights position for Exercise Rights
  const selectedRightsPosition = useMemo(() => {
    if (!Array.isArray(positions) || positions.length === 0) return null;
    if (selectedRightsKey) {
      const found = positions.find(
        (p) => positionKey(p.underlyingStockCode, p.broker) === selectedRightsKey
      );
      if (found) return found;
    }
    return positions.find((p) => Number(p.remainingRights || 0) > 0) || positions[0];
  }, [positions, selectedRightsKey]);

  const applyConsolidatedRightsToForm = useCallback((pos) => {
    if (!pos) return;
    setForm((prev) => ({
      ...prev,
      broker: pos.broker || prev.broker,
      underlyingStockCode: pos.underlyingStockCode || prev.underlyingStockCode,
      rightsTicker: pos.rightsTicker || `${pos.underlyingStockCode}_R1`,
      rightsUnits: String(pos.remainingRights ?? prev.rightsUnits),
      subscriptionPrice:
        pos.subscriptionPrice !== undefined && pos.subscriptionPrice !== null
          ? String(pos.subscriptionPrice)
          : prev.subscriptionPrice,
      fees:
        pos.subscriptionFees !== undefined && pos.subscriptionFees !== null
          ? String(pos.subscriptionFees)
          : prev.fees,
    }));
  }, []);

  const loadPositions = useCallback(async () => {
    try {
      const res = await getRightsPositions();
      const list = Array.isArray(res?.data) ? res.data : [];
      setPositions(list);
      if (list.length > 0) {
        const preferred = list.find((p) => Number(p.remainingRights || 0) > 0) || list[0];
        const key = positionKey(preferred.underlyingStockCode, preferred.broker);
        setSelectedRightsKey((prevKey) => {
          const exists = list.some((p) => positionKey(p.underlyingStockCode, p.broker) === prevKey);
          return exists ? prevKey : key;
        });
        applyConsolidatedRightsToForm(preferred);
      }
    } catch {
      setPositions([]);
    }
  }, [applyConsolidatedRightsToForm]);

  useEffect(() => {
    loadPositions();
  }, [loadPositions]);

  // Keep Exercise Rights form synced with selected consolidated position when switching to Exercise or changing selection
  useEffect(() => {
    if (scenario === 'exercise' && selectedRightsPosition) {
      applyConsolidatedRightsToForm(selectedRightsPosition);
    }
  }, [scenario, selectedRightsPosition, applyConsolidatedRightsToForm]);

  const preview = useMemo(() => {
    const units = scenario === 'grant' ? calculatedGrantUnits : Number(form.rightsUnits) || 0;
    const price = Number(form.price) || 0;
    const subPrice = Number(form.subscriptionPrice) || 0;
    const subFees = Number(form.subscriptionFees) || 0;
    const fees = Number(form.fees) || 0;

    if (scenario === 'grant') {
      const estExerciseTotal = units * subPrice + subFees;
      return {
        cashImpact: 0,
        summary: `Grants ${units.toLocaleString()} rights (${form.rightsTicker}) at 0 immediate cash impact. Estimated exercise cost: ${formatCurrency(estExerciseTotal)} (${formatCurrency(subPrice)}/right + ${formatCurrency(subFees)} total fees).`,
      };
    }
    if (scenario === 'buy') {
      const cost = units * price + fees;
      return {
        cashImpact: -cost,
        summary: `Deducts ${formatCurrency(cost)} from broker cash for ${units.toLocaleString()} purchased rights.`,
      };
    }
    if (scenario === 'sell') {
      const netProceeds = Math.max(0, units * price - fees);
      return {
        cashImpact: netProceeds,
        summary:
          form.rightsSource === 'granted'
            ? 'Return of Capital: reduces underlying stock cost basis (floored at 0, excess booked as realized gain).'
            : 'Tradable Rights Sale: books net proceeds minus purchased rights cost basis as realized P&L.',
      };
    }
    if (scenario === 'exercise') {
      const cashOut = units * subPrice + fees;
      const curShares = Number(selectedRightsPosition?.underlyingCurrentShares || 0);
      const afterShares = curShares + units;
      return {
        cashImpact: -cashOut,
        summary: `Deducts ${formatCurrency(cashOut)} from ${form.broker} wallet and increases ${form.underlyingStockCode} holdings by +${units.toLocaleString()} shares${curShares > 0 ? ` (${curShares.toLocaleString()} → ${afterShares.toLocaleString()})` : ''}.`,
      };
    }
    return {
      cashImpact: 0,
      summary: 'Expires rights at 0 proceeds (0 P&L for granted rights; realized capital loss for purchased rights).',
    };
  }, [scenario, form, calculatedGrantUnits, selectedRightsPosition]);

  const handleFieldChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => {
      const next = { ...prev, [name]: value };
      if (name === 'underlyingStockCode') {
        const clean = value.toUpperCase().trim();
        next.underlyingStockCode = clean;
        if (!prev.rightsTicker || prev.rightsTicker === `${prev.underlyingStockCode}_R1`) {
          next.rightsTicker = clean ? `${clean}_R1` : '';
        }
      }
      return next;
    });
  };

  const handleGrantPositionSelect = (e) => {
    const val = e.target.value;
    const found = availablePositions.find(
      (p) => positionKey(p._id.stockCode, p._id.broker) === val
    );
    if (!found) return;
    const stockCode = found._id.stockCode.toUpperCase().trim();
    const broker = found._id.broker;
    setForm((prev) => ({
      ...prev,
      underlyingStockCode: stockCode,
      broker,
      rightsTicker: `${stockCode}_R1`,
    }));
  };

  const handleExercisePositionSelect = (e) => {
    const key = e.target.value;
    setSelectedRightsKey(key);
    const found = positions.find(
      (p) => positionKey(p.underlyingStockCode, p.broker) === key
    );
    if (found) applyConsolidatedRightsToForm(found);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canModify) return;
    setSubmitting(true);
    try {
      const unitsToSubmit =
        scenario === 'grant' ? calculatedGrantUnits : Number(form.rightsUnits);

      const base = {
        date: form.date,
        broker: form.broker.trim(),
        underlyingStockCode: form.underlyingStockCode.toUpperCase().trim(),
        rightsTicker: form.rightsTicker.toUpperCase().trim(),
        rightsUnits: unitsToSubmit,
        notes: form.notes || undefined,
      };

      if (scenario === 'grant') {
        await grantRights({
          ...base,
          ratio: Number(form.ratio) || 1,
          subscriptionPrice: Number(form.subscriptionPrice) || 0,
          subscriptionFees: Number(form.subscriptionFees) || 0,
        });
      } else if (scenario === 'buy') {
        await buyRights({
          ...base,
          price: Number(form.price),
          fees: Number(form.fees) || 0,
        });
      } else if (scenario === 'sell') {
        await sellRights({
          ...base,
          price: Number(form.price),
          fees: Number(form.fees) || 0,
          rightsSource: form.rightsSource || undefined,
        });
      } else if (scenario === 'exercise') {
        await exerciseRights({
          ...base,
          newShares: unitsToSubmit,
          subscriptionPrice: Number(form.subscriptionPrice),
          fees: Number(form.fees) || 0,
        });
      } else if (scenario === 'expire') {
        await expireRights(base);
      }

      clearApiCache();
      if (notify) notify('Subscription rights event recorded successfully.', 'success');
      await loadPositions();
      if (onSuccess) onSuccess();
    } catch (err) {
      const msg =
        err?.data?.message ||
        err?.response?.data?.message ||
        err?.message ||
        'Failed to record rights action.';
      if (notify) notify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const hasHeldPositions = Array.isArray(availablePositions) && availablePositions.length > 0;
  const hasRightsPositions = Array.isArray(positions) && positions.length > 0;
  const exerciseUnitsNum = Number(form.rightsUnits) || 0;
  const exerciseTotalDeducted =
    exerciseUnitsNum * (Number(form.subscriptionPrice) || 0) + (Number(form.fees) || 0);

  return (
    <div className="fs-rights-panel" data-testid="rights-issue-panel">
      <div className="fs-rights-tabs" role="group" aria-label="Rights issue action type">
        {SCENARIOS.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`fs-btn ${scenario === s.id ? 'fs-btn-primary' : 'fs-btn-secondary'}`}
            aria-pressed={scenario === s.id}
            onClick={() => setScenario(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit}>
        {/* Consolidated Rights Summary Banner for Exercise Rights */}
        {scenario === 'exercise' && selectedRightsPosition && (
          <div className="fs-rights-consolidation" data-testid="rights-exercise-consolidation">
            <div className="fs-rights-stat">
              <span className="fs-rights-stat-label">Remaining Rights Left</span>
              <span className="fs-rights-stat-val">
                {Number(selectedRightsPosition.remainingRights || 0).toLocaleString()}
              </span>
              <span className="fs-rights-subtext">
                Granted: {Number(selectedRightsPosition.grantedRights || 0).toLocaleString()} ·
                Bought: {Number(selectedRightsPosition.purchasedRights || 0).toLocaleString()} ·
                Sold: {Number(selectedRightsPosition.soldRights || 0).toLocaleString()} ·
                Exercised: {Number(selectedRightsPosition.exercisedRights || 0).toLocaleString()}
              </span>
            </div>
            <div className="fs-rights-stat">
              <span className="fs-rights-stat-label">Held Shares ({selectedRightsPosition.underlyingStockCode})</span>
              <span className="fs-rights-stat-val">
                {Number(selectedRightsPosition.underlyingCurrentShares || 0).toLocaleString()} →{' '}
                {(
                  Number(selectedRightsPosition.underlyingCurrentShares || 0) + exerciseUnitsNum
                ).toLocaleString()}
              </span>
              <span className="fs-rights-subtext">+{exerciseUnitsNum.toLocaleString()} shares on exercise</span>
            </div>
            <div className="fs-rights-stat">
              <span className="fs-rights-stat-label">Total Wallet Deduction</span>
              <span className="fs-rights-stat-val fs-privacy-mask">
                {formatCurrency(exerciseTotalDeducted)}
              </span>
              <span className="fs-rights-subtext">
                {exerciseUnitsNum.toLocaleString()} × {formatCurrency(Number(form.subscriptionPrice) || 0)} +{' '}
                {formatCurrency(Number(form.fees) || 0)} fees
              </span>
            </div>
          </div>
        )}

        <div className="fs-rights-form">
          <div className="fs-rights-field">
            <label htmlFor="rights-date">Date</label>
            <input
              id="rights-date"
              name="date"
              type="date"
              value={form.date}
              onChange={handleFieldChange}
              required
            />
          </div>

          {/* 1. GRANT RIGHTS: Selectable Held Stock Code + Ratio -> Math.ceil Total Rights */}
          {scenario === 'grant' && hasHeldPositions ? (
            <>
              <div className="fs-rights-field">
                <label htmlFor="rights-grant-position">Held Stock Position</label>
                <select
                  id="rights-grant-position"
                  value={positionKey(
                    selectedHeldPosition?._id?.stockCode || form.underlyingStockCode,
                    selectedHeldPosition?._id?.broker || form.broker
                  )}
                  onChange={handleGrantPositionSelect}
                >
                  {availablePositions.map((p) => (
                    <option
                      key={positionKey(p._id.stockCode, p._id.broker)}
                      value={positionKey(p._id.stockCode, p._id.broker)}
                    >
                      {p._id.stockCode} ({p._id.broker}) — {Number(p.currentShares || 0).toLocaleString()} shares
                    </option>
                  ))}
                </select>
              </div>
              <div className="fs-rights-field">
                <label htmlFor="rights-ticker">Rights Ticker (e.g. COMI_R1)</label>
                <input
                  id="rights-ticker"
                  name="rightsTicker"
                  type="text"
                  value={form.rightsTicker}
                  onChange={handleFieldChange}
                  required
                />
              </div>
              <div className="fs-rights-field">
                <label htmlFor="rights-grant-ratio">Rights Ratio (per held share)</label>
                <input
                  id="rights-grant-ratio"
                  name="ratio"
                  type="number"
                  step="any"
                  min="0.0001"
                  value={form.ratio}
                  onChange={handleFieldChange}
                  required
                />
              </div>
              <div className="fs-rights-field">
                <label htmlFor="rights-grant-calculated">Total Rights Granted (ceil)</label>
                <input
                  id="rights-grant-calculated"
                  data-testid="rights-grant-calculated"
                  type="text"
                  value={
                    heldSharesForGrant > 0
                      ? `${calculatedGrantUnits.toLocaleString()} (ceil(${heldSharesForGrant} × ${grantRatioNum}))`
                      : String(calculatedGrantUnits)
                  }
                  readOnly
                />
              </div>
            </>
          ) : scenario === 'exercise' && hasRightsPositions ? (
            <>
              <div className="fs-rights-field">
                <label htmlFor="rights-exercise-position">Consolidated Rights Position</label>
                <select
                  id="rights-exercise-position"
                  value={
                    selectedRightsPosition
                      ? positionKey(
                          selectedRightsPosition.underlyingStockCode,
                          selectedRightsPosition.broker
                        )
                      : ''
                  }
                  onChange={handleExercisePositionSelect}
                >
                  {positions.map((p) => (
                    <option
                      key={positionKey(p.underlyingStockCode, p.broker)}
                      value={positionKey(p.underlyingStockCode, p.broker)}
                    >
                      {p.rightsTicker} ({p.underlyingStockCode} · {p.broker}) —{' '}
                      {Number(p.remainingRights || 0).toLocaleString()} left
                    </option>
                  ))}
                </select>
              </div>
              <div className="fs-rights-field">
                <label htmlFor="rights-units">Rights to Exercise (= New Shares)</label>
                <input
                  id="rights-units"
                  name="rightsUnits"
                  type="number"
                  step="any"
                  min="0.0001"
                  max={
                    selectedRightsPosition && Number(selectedRightsPosition.remainingRights) > 0
                      ? selectedRightsPosition.remainingRights
                      : undefined
                  }
                  value={form.rightsUnits}
                  onChange={handleFieldChange}
                  required
                />
              </div>
            </>
          ) : (
            <>
              <div className="fs-rights-field">
                <label htmlFor="rights-broker">Broker</label>
                <input
                  id="rights-broker"
                  name="broker"
                  type="text"
                  value={form.broker}
                  onChange={handleFieldChange}
                  required
                />
              </div>
              <div className="fs-rights-field">
                <label htmlFor="rights-underlying">Underlying Stock Code</label>
                <input
                  id="rights-underlying"
                  name="underlyingStockCode"
                  type="text"
                  value={form.underlyingStockCode}
                  onChange={handleFieldChange}
                  required
                />
              </div>
              <div className="fs-rights-field">
                <label htmlFor="rights-ticker">Rights Ticker (e.g. COMI_R1)</label>
                <input
                  id="rights-ticker"
                  name="rightsTicker"
                  type="text"
                  value={form.rightsTicker}
                  onChange={handleFieldChange}
                  required
                />
              </div>
              <div className="fs-rights-field">
                <label htmlFor="rights-units">Rights Units</label>
                <input
                  id="rights-units"
                  name="rightsUnits"
                  type="number"
                  step="any"
                  min="0.0001"
                  value={form.rightsUnits}
                  onChange={handleFieldChange}
                  required
                />
              </div>
            </>
          )}

          {(scenario === 'grant' || scenario === 'exercise') && (
            <div className="fs-rights-field">
              <label htmlFor="rights-sub-price">Subscription Price per Right (EGP)</label>
              <input
                id="rights-sub-price"
                name="subscriptionPrice"
                type="number"
                step="any"
                min="0"
                value={form.subscriptionPrice}
                onChange={handleFieldChange}
                required
              />
            </div>
          )}

          {scenario === 'grant' && (
            <div className="fs-rights-field">
              <label htmlFor="rights-sub-fees">Total Subscription Broker Fees (EGP)</label>
              <input
                id="rights-sub-fees"
                name="subscriptionFees"
                type="number"
                step="0.01"
                min="0"
                value={form.subscriptionFees}
                onChange={handleFieldChange}
              />
            </div>
          )}

          {(scenario === 'buy' || scenario === 'sell') && (
            <div className="fs-rights-field">
              <label htmlFor="rights-price">Price per Right (EGP)</label>
              <input
                id="rights-price"
                name="price"
                type="number"
                step="any"
                min="0.0001"
                value={form.price}
                onChange={handleFieldChange}
                required
              />
            </div>
          )}

          {scenario === 'sell' && (
            <div className="fs-rights-field">
              <label htmlFor="rights-source">Rights Source</label>
              <select
                id="rights-source"
                name="rightsSource"
                value={form.rightsSource}
                onChange={handleFieldChange}
              >
                <option value="granted">Granted (Return of Capital)</option>
                <option value="purchased">Purchased on EGX (Realized P&amp;L)</option>
              </select>
            </div>
          )}

          {(scenario === 'buy' || scenario === 'sell' || scenario === 'exercise') && (
            <div className="fs-rights-field">
              <label htmlFor="rights-fees">
                {scenario === 'exercise'
                  ? 'Total Subscription Broker Fees (EGP)'
                  : 'Broker / Custody Fees (EGP)'}
              </label>
              <input
                id="rights-fees"
                name="fees"
                type="number"
                step="0.01"
                min="0"
                value={form.fees}
                onChange={handleFieldChange}
              />
            </div>
          )}
        </div>

        <div className="fs-rights-preview" data-testid="rights-preview-box">
          <div className="fs-rights-stat">
            <span className="fs-rights-stat-label">Broker Cash Impact</span>
            <span className="fs-rights-stat-val fs-privacy-mask">
              {formatCurrency(preview.cashImpact)}
            </span>
          </div>
          <div className="fs-rights-stat">
            <span className="fs-rights-stat-label">Accounting Treatment</span>
            <span className="fs-rights-note">{preview.summary}</span>
          </div>
        </div>

        {canModify && (
          <div className="fs-rights-actions">
            <button type="submit" className="fs-btn fs-btn-primary" disabled={submitting}>
              {submitting ? 'Recording...' : 'Record Rights Event'}
            </button>
          </div>
        )}
      </form>

      {positions.length > 0 && (
        <div className="fs-rights-positions" data-testid="rights-positions-list">
          <h3 className="fs-rights-positions-title">Tracked Rights Positions</h3>
          <div className="fs-rights-pos-grid">
            {positions.map((p) => (
              <div key={`${p.broker}_${p.underlyingStockCode}`} className="fs-rights-pos-card">
                <strong>
                  {p.rightsTicker} ({p.underlyingStockCode} · {p.broker})
                </strong>
                <span>
                  Remaining Rights: {p.remainingRights} (Granted: {p.remainingGrantedRights},
                  Purchased: {p.remainingPurchasedRights})
                </span>
                <span>
                  Subscription Terms:{' '}
                  <span className="fs-privacy-mask">
                    {formatCurrency(p.subscriptionPrice || 0)}/right
                  </span>{' '}
                  · Fees:{' '}
                  <span className="fs-privacy-mask">{formatCurrency(p.subscriptionFees || 0)}</span>
                </span>
                <span>
                  Underlying Cost Basis:{' '}
                  <span className="fs-privacy-mask">
                    {formatCurrency(p.underlyingRemainingCostBasis)}
                  </span>
                </span>
                <span>
                  Return of Capital Applied:{' '}
                  <span className="fs-privacy-mask">
                    {formatCurrency(p.returnOfCapitalReduction)}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default RightsIssuePanel;
