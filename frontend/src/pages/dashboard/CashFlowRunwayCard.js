// frontend/src/pages/dashboard/CashFlowRunwayCard.js
import React, { useState, useEffect } from 'react';
import { CalendarClock, ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import * as dashboardService from '../../services/dashboardService';
import { formatCurrency } from '../../utils/formatters';

const HORIZONS = [
  { days: 30, label: '30 Days' },
  { days: 90, label: '90 Days' },
];

const CashFlowRunwayCard = () => {
  const [days, setDays] = useState(30);
  const [runway, setRunway] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (typeof dashboardService.getCashFlowRunway !== 'function') {
      setLoading(false);
      return undefined;
    }

    let isMounted = true;
    const controller = new AbortController();
    setLoading(true);

    Promise.resolve(dashboardService.getCashFlowRunway(days, { signal: controller.signal }))
      .then((res) => {
        if (!isMounted) return;
        setRunway(res?.data || res || null);
      })
      .catch(() => {
        if (!isMounted) return;
        setRunway(null);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [days]);

  const events = Array.isArray(runway?.events) ? runway.events.slice(0, 5) : [];
  const statusTone =
    runway?.status === 'Deficit' ? 'negative' : runway?.status === 'Healthy' ? 'positive' : '';

  return (
    <section className="dash-panel" data-testid="cash-flow-runway-card" aria-label="Cash flow runway">
      <div className="dash-panel-head">
        <div className="dash-panel-title">
          <span className="dash-panel-icon">
            <CalendarClock size={18} aria-hidden="true" />
          </span>
          <div>
            <h2>Cash Flow Runway</h2>
            <p>Projected inflows, bills, and card dues.</p>
          </div>
        </div>
        <div className="dash-pill-group" role="group" aria-label="Cash flow forecast horizon">
          {HORIZONS.map((h) => (
            <button
              key={h.days}
              type="button"
              className={`dash-range-btn ${days === h.days ? 'active' : ''}`}
              aria-pressed={days === h.days}
              onClick={() => setDays(h.days)}
            >
              {h.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="dash-card-empty">Calculating {days}-day cash flow forecast…</p>
      ) : !runway ? (
        <p className="dash-card-empty">Forecast unavailable right now.</p>
      ) : (
        <>
          <div className="dash-runway-status-row">
            <span className="dash-runway-label">Projected Status</span>
            <span
              className={`dash-runway-badge ${statusTone}`.trim()}
              data-testid="runway-status-badge"
            >
              {runway.status || 'Healthy'}
            </span>
          </div>

          <div className="dash-runway-metrics">
            <div className="dash-runway-metric">
              <span>Projected Inflows</span>
              <strong className="fs-num fs-privacy-mask positive">
                +{formatCurrency(runway.projectedInflows || 0)}
              </strong>
            </div>
            <div className="dash-runway-metric">
              <span>Projected Outflows</span>
              <strong className="fs-num fs-privacy-mask negative">
                -{formatCurrency(runway.projectedOutflows || 0)}
              </strong>
            </div>
            <div className="dash-runway-metric">
              <span>Projected Ending Cash</span>
              <strong
                className={`fs-num fs-privacy-mask ${
                  (runway.projectedEndingCash || 0) >= 0 ? 'positive' : 'negative'
                }`}
              >
                {formatCurrency(runway.projectedEndingCash || 0)}
              </strong>
            </div>
          </div>

          {events.length > 0 ? (
            <ul className="dash-runway-events" aria-label="Upcoming cash flow events">
              {events.map((ev, idx) => (
                <li key={`${ev.date}-${ev.label}-${idx}`} className="dash-runway-event">
                  <span className="dash-runway-event-main">
                    {ev.type === 'inflow' ? (
                      <ArrowDownLeft size={14} className="positive" aria-hidden="true" />
                    ) : (
                      <ArrowUpRight size={14} className="negative" aria-hidden="true" />
                    )}
                    <span className="dash-runway-event-label">{ev.label}</span>
                  </span>
                  <span className="dash-runway-event-right">
                    <span className="dash-runway-event-date fs-num">{ev.date}</span>
                    <strong
                      className={`fs-num fs-privacy-mask ${
                        ev.type === 'inflow' ? 'positive' : 'negative'
                      }`}
                    >
                      {ev.type === 'inflow' ? '+' : '-'}
                      {formatCurrency(ev.amount || 0)}
                    </strong>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dash-card-empty">No scheduled bills, dues, or payouts in the next {days} days.</p>
          )}
        </>
      )}
    </section>
  );
};

export default React.memo(CashFlowRunwayCard);
