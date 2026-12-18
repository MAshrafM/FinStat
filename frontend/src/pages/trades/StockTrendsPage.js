// frontend/src/pages/trades/StockTrendsPage.js
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
} from 'chart.js';
import stockTrendsService from '../../services/stockTrendsService';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Loading } from '../../components/ui';
import {
  getChartPalette,
  baseChartOptions,
  createPrivacyTooltipCallbacks,
  isPrivacyModeEnabled,
} from '../../styles/chartTheme';
import { formatCurrency } from '../../utils/formatters';
import './StockTrendsPage.css';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend);

const fmtNum = (val) => (val !== null && val !== undefined && Number.isFinite(Number(val)) ? Number(val).toFixed(2) : '—');

const StockTrendsPage = () => {
  const { canModify } = useAuth();
  const { showToast, addToast } = useToast();
  const notify = showToast || addToast;

  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState(null);
  const [selectedTicker, setSelectedTicker] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [newTicker, setNewTicker] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [privacyActive, setPrivacyActive] = useState(() => isPrivacyModeEnabled());

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return undefined;
    const observer = new MutationObserver(() => {
      setPrivacyActive(isPrivacyModeEnabled());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-fs-privacy'],
    });
    return () => observer.disconnect();
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await stockTrendsService.getStockTrends();
      setOverview(data);
    } catch (err) {
      if (notify) notify(err?.data?.message || err?.message || 'Failed to load stock signals.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleInspectTicker = useCallback(
    async (ticker) => {
      setSelectedTicker(ticker);
      setDetailLoading(true);
      try {
        const res = await stockTrendsService.getStockHistory(ticker);
        setDetail(res);
      } catch (err) {
        if (notify) notify(err?.data?.message || err?.message || `Failed to load ${ticker} history.`, 'error');
      } finally {
        setDetailLoading(false);
      }
    },
    [notify]
  );

  const handleAddWatchlist = async (e) => {
    e.preventDefault();
    if (!canModify || !newTicker.trim()) return;
    setSubmitting(true);
    try {
      await stockTrendsService.addWatchlistTicker({
        ticker: newTicker.trim(),
        notes: newNotes.trim(),
      });
      setNewTicker('');
      setNewNotes('');
      if (notify) notify('Added ticker to watchlist.', 'success');
      // Immediate synchronous refetch of trends (W5b MINOR-1)
      await loadOverview();
    } catch (err) {
      if (notify) notify(err?.data?.message || err?.message || 'Failed to add watchlist ticker.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveWatchlist = async (stockCode) => {
    if (!canModify) return;
    try {
      await stockTrendsService.removeWatchlistTicker(stockCode);
      if (notify) notify(`Removed ${stockCode} from watchlist.`, 'success');
      await loadOverview();
    } catch (err) {
      if (notify) notify(err?.data?.message || err?.message || 'Failed to remove watchlist ticker.', 'error');
    }
  };

  const palette = useMemo(() => getChartPalette(), []);

  const chartData = useMemo(() => {
    const bars = detail?.bars || [];
    const labels = bars.map((b) => b.date);
    return {
      labels,
      datasets: [
        {
          label: 'Adjusted Close (EGP)',
          data: bars.map((b) => b.adjclose),
          borderColor: palette.positive,
          backgroundColor: palette.positive,
          tension: 0.15,
          pointRadius: 0,
        },
        {
          label: 'SMA 20',
          data: detail?.smaSeries?.sma20 || [],
          borderColor: palette.warning,
          backgroundColor: palette.warning,
          tension: 0.15,
          pointRadius: 0,
        },
        {
          label: 'SMA 50',
          data: detail?.smaSeries?.sma50 || [],
          borderColor: palette.grey2,
          backgroundColor: palette.grey2,
          tension: 0.15,
          pointRadius: 0,
        },
        {
          label: 'SMA 200',
          data: detail?.smaSeries?.sma200 || [],
          borderColor: palette.grey3,
          backgroundColor: palette.grey3,
          tension: 0.15,
          pointRadius: 0,
        },
      ],
    };
  }, [detail, palette]);

  const chartOptions = useMemo(
    () =>
      baseChartOptions({
        plugins: {
          tooltip: {
            callbacks: createPrivacyTooltipCallbacks({
              label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed?.y || 0)}`,
            }),
          },
        },
      }),
    []
  );

  if (loading && !overview) {
    return <Loading variant="page" text="Loading Stock Technical Signals..." />;
  }

  const items = overview?.items || [];

  return (
    <main className="fs-trends-page" data-testid="stock-trends-page">
      <header className="fs-trends-header">
        <div>
          <h1 className="fs-trends-title">Technical Signals &amp; Trade Analytics</h1>
          <p className="fs-trends-subtitle">
            Deterministic EGX technical signals (consistent split-adjusted basis), completed-iteration win rate, and custom watchlist.
          </p>
        </div>
        <span className="fs-trends-chip">
          Watchlist: {overview?.watchlistCount || 0} / {overview?.watchlistLimit || 50}
        </span>
      </header>

      <div className="fs-trends-notice" data-testid="stock-trends-disclaimer">
        <strong>Technical Signals — Not Investment Advice:</strong>{' '}
        {overview?.disclaimer ||
          'Deterministic technical signals computed from historical price data — informational only and not regulated investment advice.'}
      </div>

      {canModify && (
        <section className="fs-trends-card" aria-labelledby="watchlist-add-heading">
          <h2 id="watchlist-add-heading" className="fs-trends-card-title">
            Add EGX Ticker to Watchlist
          </h2>
          <form className="fs-trends-watch-form" onSubmit={handleAddWatchlist}>
            <div className="fs-trends-field">
              <label htmlFor="watch-ticker">EGX Ticker (e.g. COMI or COMI.CA)</label>
              <input
                id="watch-ticker"
                type="text"
                value={newTicker}
                onChange={(e) => setNewTicker(e.target.value)}
                placeholder="COMI"
                required
              />
            </div>
            <div className="fs-trends-field">
              <label htmlFor="watch-notes">Notes (optional)</label>
              <input
                id="watch-notes"
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Support zone watch"
              />
            </div>
            <button type="submit" className="fs-btn fs-btn-primary" disabled={submitting}>
              {submitting ? 'Adding...' : 'Add to Watchlist'}
            </button>
          </form>
        </section>
      )}

      <section className="fs-trends-card" aria-labelledby="signals-overview-heading">
        <h2 id="signals-overview-heading" className="fs-trends-card-title">
          Held Stocks &amp; Watchlist Signals
        </h2>

        {items.length === 0 ? (
          <div className="fs-trends-notice">
            No held stocks or watchlisted tickers yet. Add an EGX ticker above to start tracking signals.
          </div>
        ) : (
          <>
            <table className="fs-trends-table">
              <thead>
                <tr>
                  <th>Ticker</th>
                  <th>Status</th>
                  <th>Signal</th>
                  <th className="fs-trends-num">Adj Close</th>
                  <th className="fs-trends-num">RSI-14</th>
                  <th className="fs-trends-num">SMA 50</th>
                  <th className="fs-trends-num">Concentration</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.stockCode}>
                    <td>
                      <strong>{item.stockCode}</strong>
                    </td>
                    <td>
                      <span className="fs-trends-chip">{item.isHeld ? 'Held' : 'Watchlist'}</span>
                    </td>
                    <td>
                      <span className="fs-trends-chip">{item.signal}</span>
                    </td>
                    <td className="fs-trends-num fs-privacy-mask">
                      {item.latestAdjClose !== null ? formatCurrency(item.latestAdjClose) : '—'}
                    </td>
                    <td className="fs-trends-num">{fmtNum(item.indicators?.rsi14)}</td>
                    <td className="fs-trends-num fs-privacy-mask">
                      {item.indicators?.sma50 !== null ? formatCurrency(item.indicators.sma50) : '—'}
                    </td>
                    <td className="fs-trends-num">
                      {item.concentration !== null ? `${item.concentration}%` : '—'}
                    </td>
                    <td>
                      <div className="fs-trends-actions">
                        <button
                          type="button"
                          className="fs-btn fs-btn-secondary"
                          onClick={() => handleInspectTicker(item.stockCode)}
                        >
                          Inspect
                        </button>
                        {canModify && item.isWatchlisted && (
                          <button
                            type="button"
                            className="fs-btn fs-btn-secondary"
                            onClick={() => handleRemoveWatchlist(item.stockCode)}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="fs-trends-mobile-cards">
              {items.map((item) => (
                <div key={item.stockCode} className="fs-trends-mobile-card">
                  <div className="fs-trends-mobile-row">
                    <strong>{item.stockCode}</strong>
                    <span className="fs-trends-chip">{item.signal}</span>
                  </div>
                  <div className="fs-trends-mobile-row">
                    <span>Adj Close</span>
                    <span className="fs-privacy-mask">
                      {item.latestAdjClose !== null ? formatCurrency(item.latestAdjClose) : '—'}
                    </span>
                  </div>
                  <div className="fs-trends-mobile-row">
                    <span>RSI-14 / Concentration</span>
                    <span>
                      {fmtNum(item.indicators?.rsi14)} /{' '}
                      {item.concentration !== null ? `${item.concentration}%` : '—'}
                    </span>
                  </div>
                  <div className="fs-trends-actions">
                    <button
                      type="button"
                      className="fs-btn fs-btn-secondary"
                      onClick={() => handleInspectTicker(item.stockCode)}
                    >
                      Inspect
                    </button>
                    {canModify && item.isWatchlisted && (
                      <button
                        type="button"
                        className="fs-btn fs-btn-secondary"
                        onClick={() => handleRemoveWatchlist(item.stockCode)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {selectedTicker && (
        <section className="fs-trends-card" aria-labelledby="ticker-detail-heading" data-testid="ticker-detail-panel">
          <h2 id="ticker-detail-heading" className="fs-trends-card-title">
            {selectedTicker} — Price Trend, SMAs &amp; Iteration Win Rate
          </h2>
          {detailLoading ? (
            <Loading variant="form-field" text={`Loading ${selectedTicker} history...`} />
          ) : detail ? (
            <>
              <div className="fs-trends-kpi-grid">
                <div className="fs-trends-kpi">
                  <span className="fs-trends-kpi-label">Signal</span>
                  <span className="fs-trends-kpi-val">{detail.signal}</span>
                </div>
                <div className="fs-trends-kpi">
                  <span className="fs-trends-kpi-label">Completed-Iteration Win Rate</span>
                  <span className="fs-trends-kpi-val">
                    {detail.winRate?.winRatePct !== null ? `${detail.winRate.winRatePct}%` : '—'}
                  </span>
                  <span>
                    W: {detail.winRate?.wins || 0} / BE: {detail.winRate?.breakEven || 0} / L:{' '}
                    {detail.winRate?.losses || 0}
                  </span>
                </div>
                <div className="fs-trends-kpi">
                  <span className="fs-trends-kpi-label">52W Range (Adj)</span>
                  <span className="fs-trends-kpi-val fs-privacy-mask">
                    {detail.indicators?.low52w !== null
                      ? `${formatCurrency(detail.indicators.low52w)} – ${formatCurrency(detail.indicators.high52w)}`
                      : '—'}
                  </span>
                </div>
                <div className="fs-trends-kpi">
                  <span className="fs-trends-kpi-label">Personal Avg Cost</span>
                  <span className="fs-trends-kpi-val fs-privacy-mask">
                    {detail.avgCost !== null ? formatCurrency(detail.avgCost) : '—'}
                  </span>
                </div>
              </div>

              <div
                className="fs-trends-chart-wrap"
                role="img"
                aria-label={
                  privacyActive
                    ? `${selectedTicker} price and moving averages chart (values hidden in Privacy Mode)`
                    : `${selectedTicker} adjusted close price and SMA 20/50/200 chart across ${detail.barsCount || 0} sessions`
                }
              >
                <Line data={chartData} options={chartOptions} />
              </div>

              {detail.markers?.length > 0 && (
                <div className="fs-trends-notice">
                  <strong>Trade Markers ({detail.markers.length}):</strong> plotted on split-adjusted basis; raw
                  execution prices preserved for audit.
                </div>
              )}
            </>
          ) : null}
        </section>
      )}
    </main>
  );
};

export default StockTrendsPage;
