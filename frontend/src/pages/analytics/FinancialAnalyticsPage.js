// frontend/src/pages/analytics/FinancialAnalyticsPage.js
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Line, Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import analyticsService from '../../services/analyticsService';
import {
  getChartPalette,
  baseChartOptions,
  createPrivacyTooltipCallbacks,
  isPrivacyModeEnabled,
} from '../../styles/chartTheme';
import { formatCurrency } from '../../utils/formatters';
import { Loading } from '../../components/ui';
import './FinancialAnalyticsPage.css';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Tooltip,
  Legend,
  Filler
);

const RANGES = ['30d', '90d', '1y', 'all'];

const BUCKET_LABELS = [
  { key: 'liquidCash', label: 'Liquid Cash' },
  { key: 'equities', label: 'Equities' },
  { key: 'mutualFunds', label: 'Mutual Funds' },
  { key: 'certificates', label: 'Certificates' },
  // eslint-disable-next-line no-restricted-syntax -- Domain asset class (precious metal), not a CSS color
  { key: 'gold', label: 'Gold' },
  { key: 'realEstate', label: 'Real Estate' },
  { key: 'forex', label: 'Forex' },
  { key: 'receivables', label: 'Receivables' },
];

const fromPiastres = (p) => Math.round(Number(p) || 0) / 100;

const formatPct = (val) => {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  const num = Number(val);
  return `${num > 0 ? '+' : ''}${num.toFixed(2)}%`;
};

const FinancialAnalyticsPage = () => {
  const [range, setRange] = useState('90d');
  const [period, setPeriod] = useState('mom');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [breakdown, setBreakdown] = useState(null);
  const [comparisons, setComparisons] = useState(null);
  const [benchmarksData, setBenchmarksData] = useState(null);
  const [incomeMix, setIncomeMix] = useState(null);
  const [anomalies, setAnomalies] = useState(null);
  const [fireResult, setFireResult] = useState(null);
  const [fireRunning, setFireRunning] = useState(false);

  const [fireInputs, setFireInputs] = useState({
    annualLivingSpending: '',
    projectedNetRentalIncome: '',
    monthlySavings: '15000',
    nominalReturnPct: '18',
    inflationPct: '12',
    swrPct: '4',
    liquidityHaircutPct: '0',
    horizonYears: '30',
  });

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

  const loadAnalytics = useCallback(async (activeRange, activePeriod) => {
    setLoading(true);
    setError(null);
    try {
      const [bd, comp, bm, inc, anom, fire] = await Promise.all([
        analyticsService.getNetWorthBreakdown(activeRange),
        analyticsService.getComparisons(activePeriod),
        analyticsService.getBenchmarks(activeRange),
        analyticsService.getIncomeMix(12),
        analyticsService.getAnomalies(12),
        analyticsService.simulateFire({}),
      ]);
      setBreakdown(bd);
      setComparisons(comp);
      setBenchmarksData(bm);
      setIncomeMix(inc);
      setAnomalies(anom);
      setFireResult(fire);
      if (fire?.derivedDefaults) {
        setFireInputs((prev) => ({
          ...prev,
          annualLivingSpending:
            prev.annualLivingSpending === ''
              ? String(Math.round(fire.derivedDefaults.annualLivingSpending || 0))
              : prev.annualLivingSpending,
          projectedNetRentalIncome:
            prev.projectedNetRentalIncome === ''
              ? String(Math.round(fire.derivedDefaults.projectedNetRentalIncome || 0))
              : prev.projectedNetRentalIncome,
        }));
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Failed to load financial analytics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAnalytics(range, period);
  }, [loadAnalytics, range, period]);

  const handleRunFire = async (e) => {
    e.preventDefault();
    setFireRunning(true);
    try {
      const payload = {
        annualLivingSpending: Number(fireInputs.annualLivingSpending) || 0,
        projectedNetRentalIncome: Number(fireInputs.projectedNetRentalIncome) || 0,
        monthlySavings: Number(fireInputs.monthlySavings) || 0,
        nominalReturnPct: Number(fireInputs.nominalReturnPct),
        inflationPct: Number(fireInputs.inflationPct),
        swrPct: Number(fireInputs.swrPct) || 4,
        liquidityHaircutPct: Number(fireInputs.liquidityHaircutPct) || 0,
        horizonYears: Number(fireInputs.horizonYears) || 30,
      };
      const res = await analyticsService.simulateFire(payload);
      setFireResult(res);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'FIRE simulation failed.');
    } finally {
      setFireRunning(false);
    }
  };

  const palette = useMemo(() => getChartPalette(), []);

  // 1. Net Worth 3-Bucket Continuous History Chart
  const netWorthChartData = useMemo(() => {
    const snaps = breakdown?.snapshots || [];
    return {
      labels: snaps.map((s) => s.snapshotDate),
      datasets: [
        {
          label: 'Liquid Assets',
          data: snaps.map((s) => fromPiastres(s.coarseInPiastres?.liquidAssetsInPiastres || 0)),
          backgroundColor: palette.grey1,
        },
        {
          label: 'Invested Assets',
          data: snaps.map((s) => fromPiastres(s.coarseInPiastres?.investedAssetsInPiastres || 0)),
          backgroundColor: palette.grey2,
        },
        {
          label: 'Receivables',
          data: snaps.map((s) => fromPiastres(s.coarseInPiastres?.lendingReceivablesInPiastres || 0)),
          backgroundColor: palette.grey3,
        },
      ],
    };
  }, [breakdown, palette]);

  const netWorthChartOptions = useMemo(
    () =>
      baseChartOptions({
        scales: {
          x: { stacked: true },
          y: { stacked: true },
        },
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

  // 2. Household Net Worth TWR vs. Benchmarks Chart
  const twrChartData = useMemo(() => {
    const twrSeries = benchmarksData?.householdTwr?.series || [];
    const goldSeries = benchmarksData?.benchmarks?.gold24kEgp?.series || [];
    const usdSeries = benchmarksData?.benchmarks?.usdEgp?.series || [];

    const dateSet = new Set([
      ...twrSeries.map((p) => p.date),
      ...goldSeries.map((p) => p.date),
      ...usdSeries.map((p) => p.date),
    ]);
    const labels = Array.from(dateSet).sort();
    const twrMap = new Map(twrSeries.map((p) => [p.date, p.cumulativeReturnPct]));
    const goldMap = new Map(goldSeries.map((p) => [p.date, p.cumulativeReturnPct]));
    const usdMap = new Map(usdSeries.map((p) => [p.date, p.cumulativeReturnPct]));

    return {
      labels,
      datasets: [
        {
          label: 'Household Net Worth TWR (%)',
          data: labels.map((d) => (twrMap.has(d) ? twrMap.get(d) : null)),
          borderColor: palette.positive,
          backgroundColor: palette.positive,
          spanGaps: true,
          tension: 0.2,
        },
        {
          label: 'COMEX Gold Futures–Derived 24K EGP (%)',
          data: labels.map((d) => (goldMap.has(d) ? goldMap.get(d) : null)),
          borderColor: palette.warning,
          backgroundColor: palette.warning,
          spanGaps: true,
          tension: 0.2,
        },
        {
          label: 'USD/EGP (%)',
          data: labels.map((d) => (usdMap.has(d) ? usdMap.get(d) : null)),
          borderColor: palette.grey2,
          backgroundColor: palette.grey2,
          spanGaps: true,
          tension: 0.2,
        },
      ],
    };
  }, [benchmarksData, palette]);

  const twrChartOptions = useMemo(
    () =>
      baseChartOptions({
        plugins: {
          tooltip: {
            callbacks: createPrivacyTooltipCallbacks({
              label: (ctx) => `${ctx.dataset.label}: ${formatPct(ctx.parsed?.y)}`,
            }),
          },
        },
      }),
    []
  );

  // 3. FIRE 3-Scenario Curve Chart
  const fireChartData = useMemo(() => {
    const baseCurve = fireResult?.scenarios?.base?.curve || [];
    const consCurve = fireResult?.scenarios?.conservative?.curve || [];
    const optCurve = fireResult?.scenarios?.optimistic?.curve || [];
    return {
      labels: baseCurve.map((pt) => `Yr ${pt.year}`),
      datasets: [
        {
          label: 'Conservative (-3pp)',
          data: consCurve.map((pt) => pt.projectedWealth),
          borderColor: palette.grey3,
          backgroundColor: palette.grey3,
          tension: 0.2,
        },
        {
          label: 'Base Real Return',
          data: baseCurve.map((pt) => pt.projectedWealth),
          borderColor: palette.grey2,
          backgroundColor: palette.grey2,
          tension: 0.2,
        },
        {
          label: 'Optimistic (+3pp)',
          data: optCurve.map((pt) => pt.projectedWealth),
          borderColor: palette.positive,
          backgroundColor: palette.positive,
          tension: 0.2,
        },
      ],
    };
  }, [fireResult, palette]);

  const fireChartOptions = useMemo(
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

  if (loading && !breakdown) {
    return <Loading variant="page" text="Loading Financial Analytics..." />;
  }

  const latestAlloc = breakdown?.latestAllocation?.allocationInPiastres || null;
  const goldBench = benchmarksData?.benchmarks?.gold24kEgp;
  const usdBench = benchmarksData?.benchmarks?.usdEgp;
  const egx30Bench = benchmarksData?.benchmarks?.egx30;
  const twr = benchmarksData?.householdTwr;

  return (
    <main className="fs-analytics-page" data-testid="financial-analytics-page">
      <header className="fs-analytics-header">
        <div>
          <h1 className="fs-analytics-title">Financial Analytics</h1>
          <p className="fs-analytics-subtitle">
            8-bucket net worth breakdown, MoM/YoY comparisons, Household TWR vs. benchmarks, FIRE simulator, income mix, and spending anomalies.
          </p>
        </div>
        <div className="fs-analytics-controls" role="group" aria-label="Time range selector">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              className={`fs-btn ${range === r ? 'fs-btn-primary' : 'fs-btn-secondary'}`}
              onClick={() => setRange(r)}
              aria-pressed={range === r}
            >
              {r.toUpperCase()}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <div className="fs-analytics-notice" role="alert">
          {error}
        </div>
      )}

      {/* Section 1: Net Worth 8-Bucket / 3-Bucket Breakdown */}
      <section className="fs-analytics-card" aria-labelledby="analytics-nw-heading">
        <div className="fs-analytics-card-header">
          <h2 id="analytics-nw-heading" className="fs-analytics-card-title">
            Net Worth Allocation Breakdown
          </h2>
          {breakdown?.granularStartDate && (
            <span className="fs-analytics-chip" data-testid="granular-start-date-badge">
              8-Bucket Granular History Since: {breakdown.granularStartDate}
            </span>
          )}
        </div>

        {latestAlloc && (
          <div className="fs-analytics-kpi-grid" data-testid="granular-allocation-grid">
            {BUCKET_LABELS.map((b) => (
              <div key={b.key} className="fs-analytics-kpi">
                <span className="fs-analytics-kpi-label">{b.label}</span>
                <span className="fs-analytics-kpi-value fs-privacy-mask">
                  {formatCurrency(fromPiastres(latestAlloc[b.key]))}
                </span>
              </div>
            ))}
          </div>
        )}

        <div
          className="fs-analytics-chart-wrap"
          role="img"
          aria-label={
            privacyActive
              ? 'Net worth allocation history chart (values hidden in Privacy Mode)'
              : `Net worth allocation history chart across ${breakdown?.snapshots?.length || 0} snapshots`
          }
        >
          <Bar data={netWorthChartData} options={netWorthChartOptions} />
        </div>
      </section>

      {/* Section 2: MoM / YoY Spending & Savings Comparison */}
      <section className="fs-analytics-card" aria-labelledby="analytics-comp-heading">
        <div className="fs-analytics-card-header">
          <h2 id="analytics-comp-heading" className="fs-analytics-card-title">
            Period Comparisons ({period.toUpperCase()})
          </h2>
          <div className="fs-analytics-controls" role="group" aria-label="Comparison period toggle">
            <button
              type="button"
              className={`fs-btn ${period === 'mom' ? 'fs-btn-primary' : 'fs-btn-secondary'}`}
              onClick={() => setPeriod('mom')}
              aria-pressed={period === 'mom'}
            >
              MoM
            </button>
            <button
              type="button"
              className={`fs-btn ${period === 'yoy' ? 'fs-btn-primary' : 'fs-btn-secondary'}`}
              onClick={() => setPeriod('yoy')}
              aria-pressed={period === 'yoy'}
            >
              YoY
            </button>
          </div>
        </div>

        {comparisons?.summary && (
          <div className="fs-analytics-kpi-grid">
            <div className="fs-analytics-kpi">
              <span className="fs-analytics-kpi-label">Current Spending</span>
              <span className="fs-analytics-kpi-value fs-privacy-mask">
                {formatCurrency(fromPiastres(comparisons.summary.currentSpendingInPiastres))}
              </span>
              <span className="fs-analytics-kpi-meta">
                vs. prior: {formatPct(comparisons.summary.spendingDeltaPct)}
              </span>
            </div>
            <div className="fs-analytics-kpi">
              <span className="fs-analytics-kpi-label">Current Income</span>
              <span className="fs-analytics-kpi-value fs-privacy-mask">
                {formatCurrency(fromPiastres(comparisons.summary.currentIncomeInPiastres))}
              </span>
              <span className="fs-analytics-kpi-meta">
                vs. prior: {formatPct(comparisons.summary.incomeDeltaPct)}
              </span>
            </div>
            <div className="fs-analytics-kpi">
              <span className="fs-analytics-kpi-label">Net Savings</span>
              <span className="fs-analytics-kpi-value fs-privacy-mask">
                {formatCurrency(fromPiastres(comparisons.summary.currentNetSavingsInPiastres))}
              </span>
              <span className="fs-analytics-kpi-meta">
                Savings Rate: {comparisons.summary.currentSavingsRatePct}%
              </span>
            </div>
          </div>
        )}

        {comparisons?.categories?.length > 0 ? (
          <>
            <table className="fs-analytics-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="fs-analytics-num">Current</th>
                  <th className="fs-analytics-num">Prior</th>
                  <th className="fs-analytics-num">Change</th>
                </tr>
              </thead>
              <tbody>
                {comparisons.categories.slice(0, 10).map((cat) => (
                  <tr key={cat.category}>
                    <td>{cat.category}</td>
                    <td className="fs-analytics-num fs-privacy-mask">
                      {formatCurrency(fromPiastres(cat.currentInPiastres))}
                    </td>
                    <td className="fs-analytics-num fs-privacy-mask">
                      {formatCurrency(fromPiastres(cat.priorInPiastres))}
                    </td>
                    <td className="fs-analytics-num">{formatPct(cat.deltaPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="fs-analytics-mobile-cards">
              {comparisons.categories.slice(0, 10).map((cat) => (
                <div key={cat.category} className="fs-analytics-mobile-card">
                  <strong>{cat.category}</strong>
                  <div className="fs-analytics-mobile-row">
                    <span>Current</span>
                    <span className="fs-privacy-mask">
                      {formatCurrency(fromPiastres(cat.currentInPiastres))}
                    </span>
                  </div>
                  <div className="fs-analytics-mobile-row">
                    <span>Prior</span>
                    <span className="fs-privacy-mask">
                      {formatCurrency(fromPiastres(cat.priorInPiastres))}
                    </span>
                  </div>
                  <div className="fs-analytics-mobile-row">
                    <span>Change</span>
                    <span>{formatPct(cat.deltaPct)}</span>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="fs-analytics-empty">No spending records found for this comparison period.</div>
        )}
      </section>

      {/* Section 3: Household Net Worth TWR vs. Benchmarks */}
      <section className="fs-analytics-card" aria-labelledby="analytics-twr-heading">
        <div className="fs-analytics-card-header">
          <h2 id="analytics-twr-heading" className="fs-analytics-card-title">
            Household Net Worth TWR vs. Benchmarks
          </h2>
          {goldBench?.status === 'stale' && (
            <span className="fs-analytics-chip">Stale benchmark cache</span>
          )}
        </div>

        <div className="fs-analytics-kpi-grid">
          <div className="fs-analytics-kpi">
            <span className="fs-analytics-kpi-label">Household Net Worth TWR</span>
            <span className="fs-analytics-kpi-value">{formatPct(twr?.cumulativeReturnPct)}</span>
            <span className="fs-analytics-kpi-meta">Status: {twr?.twrStatus || 'unavailable'}</span>
          </div>
          <div className="fs-analytics-kpi">
            <span className="fs-analytics-kpi-label">
              {goldBench?.label || 'COMEX Gold Futures–Derived EGP per Gram (24K Equivalent)'}
            </span>
            <span className="fs-analytics-kpi-value">{formatPct(goldBench?.cumulativeReturnPct)}</span>
            <span className="fs-analytics-kpi-meta">Status: {goldBench?.status || 'unavailable'}</span>
          </div>
          <div className="fs-analytics-kpi">
            <span className="fs-analytics-kpi-label">{usdBench?.label || 'USD/EGP Exchange Rate'}</span>
            <span className="fs-analytics-kpi-value">{formatPct(usdBench?.cumulativeReturnPct)}</span>
            <span className="fs-analytics-kpi-meta">Status: {usdBench?.status || 'unavailable'}</span>
          </div>
        </div>

        <div
          className="fs-analytics-chart-wrap"
          role="img"
          aria-label={
            privacyActive
              ? 'Household Net Worth TWR versus benchmarks chart (values hidden in Privacy Mode)'
              : 'Household Net Worth TWR versus COMEX Gold 24K EGP and USD/EGP cumulative return chart'
          }
        >
          <Line data={twrChartData} options={twrChartOptions} />
        </div>

        <div className="fs-analytics-notice" data-testid="benchmark-disclaimers">
          <div>
            <strong>International Gold Benchmark:</strong>{' '}
            {goldBench?.disclaimer ||
              'COMEX Gold Futures–Derived EGP per Gram (24K Equivalent) excludes local Egyptian retail premiums and making charges.'}
          </div>
          <div data-testid="egx30-deferred-notice">
            <strong>EGX30 Benchmark Deferred:</strong>{' '}
            {egx30Bench?.reason ||
              'Deferred pending verification of a reliable free daily EGX30 historical source.'}
          </div>
        </div>
      </section>

      {/* Section 4: Interactive FIRE Simulator */}
      <section className="fs-analytics-card" aria-labelledby="analytics-fire-heading">
        <div className="fs-analytics-card-header">
          <h2 id="analytics-fire-heading" className="fs-analytics-card-title">
            FIRE Simulator (Ex-Distribution Real Return)
          </h2>
        </div>

        <form className="fs-analytics-fire-form" onSubmit={handleRunFire}>
          <div className="fs-analytics-field">
            <label htmlFor="fire-spending">Annual Living Spending (EGP)</label>
            <input
              id="fire-spending"
              type="number"
              min="0"
              value={fireInputs.annualLivingSpending}
              onChange={(e) =>
                setFireInputs((p) => ({ ...p, annualLivingSpending: e.target.value }))
              }
            />
          </div>
          <div className="fs-analytics-field">
            <label htmlFor="fire-rent">Projected Net Rental Income (EGP/yr)</label>
            <input
              id="fire-rent"
              type="number"
              min="0"
              value={fireInputs.projectedNetRentalIncome}
              onChange={(e) =>
                setFireInputs((p) => ({ ...p, projectedNetRentalIncome: e.target.value }))
              }
            />
          </div>
          <div className="fs-analytics-field">
            <label htmlFor="fire-savings">Monthly Savings (EGP)</label>
            <input
              id="fire-savings"
              type="number"
              value={fireInputs.monthlySavings}
              onChange={(e) => setFireInputs((p) => ({ ...p, monthlySavings: e.target.value }))}
            />
          </div>
          <div className="fs-analytics-field">
            <label htmlFor="fire-nom">Nominal Return (%)</label>
            <input
              id="fire-nom"
              type="number"
              step="0.5"
              value={fireInputs.nominalReturnPct}
              onChange={(e) => setFireInputs((p) => ({ ...p, nominalReturnPct: e.target.value }))}
            />
          </div>
          <div className="fs-analytics-field">
            <label htmlFor="fire-inf">Inflation (%)</label>
            <input
              id="fire-inf"
              type="number"
              step="0.5"
              value={fireInputs.inflationPct}
              onChange={(e) => setFireInputs((p) => ({ ...p, inflationPct: e.target.value }))}
            />
          </div>
          <div className="fs-analytics-field">
            <label htmlFor="fire-swr">Safe Withdrawal Rate (%)</label>
            <input
              id="fire-swr"
              type="number"
              step="0.25"
              min="0.5"
              max="20"
              value={fireInputs.swrPct}
              onChange={(e) => setFireInputs((p) => ({ ...p, swrPct: e.target.value }))}
            />
          </div>
          <div className="fs-analytics-field">
            <label htmlFor="fire-haircut">Liquidity Haircut (%)</label>
            <input
              id="fire-haircut"
              type="number"
              min="0"
              max="50"
              value={fireInputs.liquidityHaircutPct}
              onChange={(e) =>
                setFireInputs((p) => ({ ...p, liquidityHaircutPct: e.target.value }))
              }
            />
          </div>
          <div className="fs-analytics-field">
            <label htmlFor="fire-horizon">Horizon (Years, max 50)</label>
            <input
              id="fire-horizon"
              type="number"
              min="1"
              max="50"
              value={fireInputs.horizonYears}
              onChange={(e) => setFireInputs((p) => ({ ...p, horizonYears: e.target.value }))}
            />
          </div>
          <div className="fs-analytics-field">
            <button type="submit" className="fs-btn fs-btn-primary" disabled={fireRunning}>
              {fireRunning ? 'Simulating...' : 'Run Simulation'}
            </button>
          </div>
        </form>

        {fireResult && (
          <>
            <div className="fs-analytics-kpi-grid">
              <div className="fs-analytics-kpi">
                <span className="fs-analytics-kpi-label">Estimated Investable Starting Capital</span>
                <span className="fs-analytics-kpi-value fs-privacy-mask">
                  {formatCurrency(fireResult.startingCapital)}
                </span>
              </div>
              <div className="fs-analytics-kpi">
                <span className="fs-analytics-kpi-label">FIRE Target (Net Spending / SWR)</span>
                <span className="fs-analytics-kpi-value fs-privacy-mask">
                  {formatCurrency(fireResult.fireTarget)}
                </span>
              </div>
              <div className="fs-analytics-kpi">
                <span className="fs-analytics-kpi-label">Base Years to FIRE</span>
                <span className="fs-analytics-kpi-value">
                  {fireResult.scenarios?.base?.yearsToFire !== null
                    ? `${fireResult.scenarios.base.yearsToFire} yrs`
                    : `>${fireResult.horizonYears} yrs`}
                </span>
                <span className="fs-analytics-kpi-meta">
                  Real return: {formatPct(fireResult.realReturnPct)}
                </span>
              </div>
            </div>

            <div
              className="fs-analytics-chart-wrap"
              role="img"
              aria-label={
                privacyActive
                  ? 'FIRE projection curves chart (values hidden in Privacy Mode)'
                  : 'FIRE projection chart comparing conservative, base, and optimistic real-return scenarios'
              }
            >
              <Line data={fireChartData} options={fireChartOptions} />
            </div>

            <div className="fs-analytics-notice" data-testid="fire-disclaimer">
              {fireResult.disclaimer}
            </div>
          </>
        )}
      </section>

      {/* Sections 5 & 6: 4-Way Income Mix & Spending Anomalies */}
      <div className="fs-analytics-two-col">
        <section className="fs-analytics-card" aria-labelledby="analytics-income-heading">
          <h2 id="analytics-income-heading" className="fs-analytics-card-title">
            4-Way Income Mix (Trailing 12 Months)
          </h2>
          {incomeMix ? (
            <>
              <div className="fs-analytics-kpi-grid">
                <div className="fs-analytics-kpi">
                  <span className="fs-analytics-kpi-label">Active (Salary)</span>
                  <span className="fs-analytics-kpi-value fs-privacy-mask">
                    {formatCurrency(fromPiastres(incomeMix.activeInPiastres))}
                  </span>
                  <span className="fs-analytics-kpi-meta">{incomeMix.percentages?.active || 0}%</span>
                </div>
                <div className="fs-analytics-kpi">
                  <span className="fs-analytics-kpi-label">Passive (Rent / Interest)</span>
                  <span className="fs-analytics-kpi-value fs-privacy-mask">
                    {formatCurrency(fromPiastres(incomeMix.passiveInPiastres))}
                  </span>
                  <span className="fs-analytics-kpi-meta">{incomeMix.percentages?.passive || 0}%</span>
                </div>
                <div className="fs-analytics-kpi">
                  <span className="fs-analytics-kpi-label">Realized Capital Gains</span>
                  <span className="fs-analytics-kpi-value fs-privacy-mask">
                    {formatCurrency(fromPiastres(incomeMix.capitalGainsInPiastres))}
                  </span>
                  <span className="fs-analytics-kpi-meta">
                    {incomeMix.percentages?.capitalGains || 0}%
                  </span>
                </div>
              </div>
              <div className="fs-analytics-notice">
                Transfers, principal redemptions, and loan repayments (
                <span className="fs-privacy-mask">
                  {formatCurrency(fromPiastres(incomeMix.excludedInPiastres))}
                </span>
                ) are strictly classified as <strong>Excluded</strong> and never inflate recognized income.
              </div>
            </>
          ) : (
            <div className="fs-analytics-empty">No income mix data available.</div>
          )}
        </section>

        <section className="fs-analytics-card" aria-labelledby="analytics-anomalies-heading">
          <h2 id="analytics-anomalies-heading" className="fs-analytics-card-title">
            Spending Anomalies (Modified Z-Score MAD)
          </h2>
          {anomalies?.accountStatus === 'insufficient_history' ? (
            <div className="fs-analytics-empty" data-testid="anomalies-insufficient-history">
              Insufficient history for anomaly detection. At least {anomalies.minMonthsRequired || 6}{' '}
              completed months of spending history are required.
            </div>
          ) : anomalies?.anomalies?.length > 0 ? (
            <div className="fs-analytics-kpi-grid">
              {anomalies.anomalies.map((item) => (
                <div key={item.category} className="fs-analytics-kpi">
                  <span className="fs-analytics-kpi-label">{item.category}</span>
                  <span className="fs-analytics-kpi-value fs-privacy-mask">
                    {formatCurrency(fromPiastres(item.currentMonthInPiastres))}
                  </span>
                  <span className="fs-analytics-kpi-meta">
                    Median:{' '}
                    <span className="fs-privacy-mask">
                      {formatCurrency(fromPiastres(item.medianInPiastres))}
                    </span>{' '}
                    ({item.modifiedZScore !== null ? `M=${item.modifiedZScore}` : item.ruleTriggered})
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="fs-analytics-empty" data-testid="anomalies-none">
              No statistically significant spending anomalies detected this month.
            </div>
          )}
        </section>
      </div>
    </main>
  );
};

export default FinancialAnalyticsPage;
