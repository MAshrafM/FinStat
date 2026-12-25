// frontend/src/pages/dashboard/EmergencyCashCard.js
import React, { useState } from 'react';
import { formatCurrency } from '../../utils/formatters';
import './EmergencyCashCard.css';

const sumItems = (items = []) =>
  items.reduce((acc, item) => acc + (Number(item?.amount) || 0), 0);

const formatEta = (item) => {
  if (!item.isLiquidatable) {
    return item.lockUntilDate ? `Unlocks ${item.lockUntilDate}` : 'Non-liquidatable';
  }
  if (item.calendarDays === 0) return 'Today (0d)';
  return `${item.earliestArrivalDate} (${item.calendarDays}d)`;
};

const EmergencyCashCard = ({ emergencyLiquidity }) => {
  const [expanded, setExpanded] = useState(false);

  if (!emergencyLiquidity || !emergencyLiquidity.stages) {
    return null;
  }

  const { asOfDate, asOfWeekday, totalLiquidatable7d, stages, beyond7Days, illiquid } = emergencyLiquidity;
  const stageGroups = [
    { key: 'today', title: 'Today (0 Days)', items: stages.today?.items || [] },
    { key: 'within3Days', title: '1–3 Calendar Days', items: stages.within3Days?.items || [] },
    { key: 'within7Days', title: '4–7 Calendar Days', items: stages.within7Days?.items || [] },
  ];

  return (
    <section
      className="fs-ec-card"
      aria-labelledby="emergency-cash-heading"
      data-testid="emergency-cash-card"
    >
      <div className="fs-ec-header">
        <div>
          <h2 id="emergency-cash-heading" className="fs-ec-title">
            Emergency Cash Ladder
          </h2>
          <p className="fs-ec-subtitle">
            Live Egypt calendar ({asOfWeekday}, {asOfDate} · Sun–Thu business days)
          </p>
        </div>
        <div className="fs-ec-headline">
          <span className="fs-ec-headline-label">Total Liquidatable ≤ 7 Days</span>
          <span className="fs-ec-headline-value fs-privacy-mask" data-testid="emergency-cash-total-7d">
            {formatCurrency(totalLiquidatable7d || 0)}
          </span>
        </div>
      </div>

      <div className="fs-ec-ladder">
        <div className="fs-ec-stage" data-testid="ec-stage-today">
          <span className="fs-ec-stage-label">Today (0d)</span>
          <span className="fs-ec-stage-value fs-privacy-mask">
            {formatCurrency(stages.today?.cumulativeAmount || 0)}
          </span>
          <span className="fs-ec-stage-meta">
            {stages.today?.items?.length || 0} immediate source(s)
          </span>
        </div>

        <div className="fs-ec-stage" data-testid="ec-stage-3d">
          <span className="fs-ec-stage-label">Within 3 Days (≤3d)</span>
          <span className="fs-ec-stage-value fs-privacy-mask">
            {formatCurrency(stages.within3Days?.cumulativeAmount || 0)}
          </span>
          <span className="fs-ec-stage-meta">
            +<span className="fs-privacy-mask">{formatCurrency(stages.within3Days?.incrementalAmount || 0)}</span> in 1–3d
          </span>
        </div>

        <div className="fs-ec-stage" data-testid="ec-stage-7d">
          <span className="fs-ec-stage-label">Within 7 Days (≤7d)</span>
          <span className="fs-ec-stage-value fs-privacy-mask">
            {formatCurrency(stages.within7Days?.cumulativeAmount || 0)}
          </span>
          <span className="fs-ec-stage-meta">
            +<span className="fs-privacy-mask">{formatCurrency(stages.within7Days?.incrementalAmount || 0)}</span> in 4–7d
          </span>
        </div>
      </div>

      <div className="fs-ec-footer-actions">
        <div className="fs-ec-chip">
          Illiquid / Locked:{' '}
          <span className="fs-privacy-mask">{formatCurrency(illiquid?.amount || 0)}</span>
        </div>
        <button
          type="button"
          className="fs-btn fs-btn-secondary"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? 'Hide Liquidity Breakdown' : 'Show Liquidity Breakdown'}
        </button>
      </div>

      {expanded && (
        <div className="fs-ec-breakdown" data-testid="emergency-cash-breakdown">
          {stageGroups.map((grp) => {
            if (grp.items.length === 0) return null;
            const groupTotal = sumItems(grp.items);
            return (
              <div key={grp.key} data-testid={`ec-group-${grp.key}`}>
                <h3 className="fs-ec-group-title">
                  <span>{grp.title}</span>
                  <span className="fs-ec-group-total">
                    Total: <span className="fs-privacy-mask">{formatCurrency(groupTotal)}</span>
                  </span>
                </h3>
                <div className="fs-ec-list">
                  {grp.items.map((item) => (
                    <div key={item.id || item.name} className="fs-ec-row">
                      <div className="fs-ec-row-main">
                        <span className="fs-ec-row-name">{item.name}</span>
                        <span className="fs-ec-row-rule">{item.ruleLabel}</span>
                      </div>
                      <div className="fs-ec-row-right">
                        <span className="fs-ec-row-amount fs-privacy-mask">
                          {formatCurrency(item.amount)}
                        </span>
                        <span className="fs-ec-row-eta">{formatEta(item)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          {beyond7Days?.items?.length > 0 && (
            <div data-testid="ec-group-beyond7Days">
              <h3 className="fs-ec-group-title">
                <span>Beyond 7 Days</span>
                <span className="fs-ec-group-total">
                  Total: <span className="fs-privacy-mask">{formatCurrency(sumItems(beyond7Days.items))}</span>
                </span>
              </h3>
              <div className="fs-ec-list">
                {beyond7Days.items.map((item) => (
                  <div key={item.id || item.name} className="fs-ec-row">
                    <div className="fs-ec-row-main">
                      <span className="fs-ec-row-name">{item.name}</span>
                      <span className="fs-ec-row-rule">{item.ruleLabel}</span>
                    </div>
                    <div className="fs-ec-row-right">
                      <span className="fs-ec-row-amount fs-privacy-mask">
                        {formatCurrency(item.amount)}
                      </span>
                      <span className="fs-ec-row-eta">{formatEta(item)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {illiquid?.items?.length > 0 && (
            <div data-testid="ec-group-illiquid">
              <h3 className="fs-ec-group-title">
                <span>Illiquid / Locked (Excluded)</span>
                <span className="fs-ec-group-total">
                  Total: <span className="fs-privacy-mask">{formatCurrency(sumItems(illiquid.items))}</span>
                </span>
              </h3>
              <div className="fs-ec-list">
                {illiquid.items.map((item) => (
                  <div key={item.id || item.name} className="fs-ec-row">
                    <div className="fs-ec-row-main">
                      <span className="fs-ec-row-name">{item.name}</span>
                      <span className="fs-ec-row-rule">{item.ruleLabel}</span>
                    </div>
                    <div className="fs-ec-row-right">
                      <span className="fs-ec-row-amount fs-privacy-mask">
                        {formatCurrency(item.amount)}
                      </span>
                      <span className="fs-ec-row-eta">{formatEta(item)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default EmergencyCashCard;
