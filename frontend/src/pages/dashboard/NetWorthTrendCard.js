// frontend/src/pages/dashboard/NetWorthTrendCard.js
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { TrendingUp } from 'lucide-react';
import * as dashboardService from '../../services/dashboardService';
import { formatCurrency } from '../../utils/formatters';
import { Loading } from '../../components/ui';
import { useChartPalette, useChartTheme, withAlpha, createPrivacyTooltipCallbacks } from '../../styles/chartTheme';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip);

const RANGES = [
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: '1y', label: '1Y' },
  { id: 'all', label: 'All' },
];

const NetWorthTrendCard = () => {
  const palette = useChartPalette();
  const chartRef = useRef(null);
  const [range, setRange] = useState('90d');
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (typeof dashboardService.getNetWorthHistory !== 'function') {
      setLoading(false);
      return undefined;
    }

    let isMounted = true;
    const controller = new AbortController();
    setLoading(true);

    Promise.resolve(dashboardService.getNetWorthHistory(range, { signal: controller.signal }))
      .then((res) => {
        if (!isMounted) return;
        setHistory(res?.data || res || null);
      })
      .catch(() => {
        if (!isMounted) return;
        setHistory(null);
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [range]);

  const snapshots = useMemo(
    () => (Array.isArray(history?.snapshots) ? history.snapshots : []),
    [history]
  );
  const summary = history?.summary || { changeEgp: 0, changePct: 0 };
  const isPositive = (summary.changeEgp || 0) >= 0;

  const chartData = useMemo(() => {
    const stroke = isPositive ? palette.positive : palette.negative;
    return {
      labels: snapshots.map((s) => s.snapshotDate),
      datasets: [
        {
          label: 'Net Worth (EGP)',
          data: snapshots.map((s) => Number(s.netWorth) || 0),
          borderColor: stroke,
          backgroundColor: withAlpha(stroke, 0.14),
          fill: true,
          tension: 0.25,
          pointRadius: snapshots.length <= 2 ? 4 : 2,
          borderWidth: 2,
        },
      ],
    };
  }, [snapshots, isPositive, palette]);

  const chartOptions = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: createPrivacyTooltipCallbacks({
            label: (ctx) => formatCurrency(ctx.parsed?.y || 0),
          }),
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { maxTicksLimit: 6, color: palette.textMuted },
        },
        y: {
          grid: { color: palette.grid },
          ticks: { maxTicksLimit: 5, color: palette.textMuted },
        },
      },
    }),
    [palette]
  );

  useChartTheme([chartRef], (chart, pal) => {
    const stroke = isPositive ? pal.positive : pal.negative;
    if (chart.data?.datasets?.[0]) {
      chart.data.datasets[0].borderColor = stroke;
      chart.data.datasets[0].backgroundColor = withAlpha(stroke, 0.14);
    }
  });

  return (
    <section className="dash-panel" data-testid="net-worth-trend-card" aria-label="Net worth history">
      <div className="dash-panel-head">
        <div className="dash-panel-title">
          <span className="dash-panel-icon">
            <TrendingUp size={18} aria-hidden="true" />
          </span>
          <div>
            <h2>Net Worth Trend</h2>
            <p>Daily canonical wealth snapshots.</p>
          </div>
        </div>
        <div className="dash-pill-group" role="group" aria-label="Net worth history range">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`dash-range-btn ${range === r.id ? 'active' : ''}`}
              aria-pressed={range === r.id}
              onClick={() => setRange(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {!loading && snapshots.length > 0 && (
        <div className="dash-trend-meta">
          <span className={`dash-trend-delta fs-num fs-privacy-mask ${isPositive ? 'positive' : 'negative'}`}>
            {isPositive ? '+' : ''}
            {formatCurrency(summary.changeEgp || 0)}
          </span>
          <span className={`dash-trend-pct fs-num ${isPositive ? 'positive' : 'negative'}`}>
            ({isPositive ? '+' : ''}
            {(Number(summary.changePct) || 0).toFixed(2)}%)
          </span>
          <span className="dash-trend-count">{snapshots.length} snapshot(s)</span>
        </div>
      )}

      <div className="dash-trend-chart-wrap">
        {loading ? (
          <Loading variant="card" text="Loading net worth trend…" />
        ) : snapshots.length === 0 ? (
          <p className="dash-card-empty">Snapshots accumulate daily as you track your finances.</p>
        ) : (
          <Line ref={chartRef} data={chartData} options={chartOptions} />
        )}
      </div>
    </section>
  );
};

export default React.memo(NetWorthTrendCard);
