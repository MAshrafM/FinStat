// frontend/src/pages/reports/TaxSummaryReportPage.js
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Printer, RefreshCw, FileText, AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { getTaxSummaryReport } from '../../services/reportService';
import { formatCurrency } from '../../utils/formatters';
import { Loading } from '../../components/ui';
import './TaxSummaryReport.css';

const formatRate = (rate) => {
  const num = Number(rate) || 0;
  const pct = num > 0 && num <= 1 ? num * 100 : num;
  return `${pct.toFixed(pct % 1 === 0 ? 0 : 2)}%`;
};

const getStatusTone = (status) => {
  if (status === 'Overpaid') return 'positive';
  if (status === 'Underpaid') return 'negative';
  return 'neutral';
};

const TaxSummaryReportPage = () => {
  const currentYear = useMemo(() => new Date().getFullYear(), []);
  const availableYears = useMemo(() => {
    const years = [];
    for (let y = currentYear; y >= 2020; y -= 1) {
      years.push(y);
    }
    return years;
  }, [currentYear]);

  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFoundMessage, setNotFoundMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const fetchTaxSummary = useCallback(async (year, signal) => {
    setLoading(true);
    setNotFoundMessage('');
    setErrorMessage('');
    try {
      const data = await getTaxSummaryReport(year, { signal });
      setReport(data);
    } catch (err) {
      if (err?.isAborted || err?.category === 'aborted') return;
      setReport(null);
      if (err?.status === 404) {
        setNotFoundMessage(
          err?.message || `No statutory tax bracket configuration found for ${year}.`
        );
      } else {
        setErrorMessage(
          err?.message || 'Unable to load the annual tax summary report. Please try again.'
        );
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchTaxSummary(selectedYear, controller.signal);
    return () => controller.abort();
  }, [selectedYear, fetchTaxSummary]);

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const payroll = report?.payrollSummary || {};
  const statutory = report?.statutoryTax || {};
  const martyrs = report?.martyrsFund || {};
  const brackets = Array.isArray(report?.bracketsBreakdown) ? report.bracketsBreakdown : [];
  const statusTone = getStatusTone(statutory.status);

  return (
    <div className="tax-summary-page" data-testid="tax-summary-report-page">
      <header className="tax-summary-header">
        <div className="tax-summary-titles">
          <h1>Tax Year-End Summary</h1>
          <p className="tax-summary-subtitle">
            {report?.meta?.statutoryLaw || 'Egyptian Tax Law 175/2023 & Law 200/2020'}
            {report?.meta?.year ? ` — Calendar Year ${report.meta.year}` : ` — Calendar Year ${selectedYear}`}
          </p>
        </div>

        <div className="tax-summary-toolbar">
          <label htmlFor="tax-summary-year" className="sr-only">
            Tax Year
          </label>
          <select
            id="tax-summary-year"
            aria-label="Select Tax Year"
            className="fs-select tax-summary-year-select"
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
          >
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="fs-btn fs-btn-secondary"
            onClick={() => fetchTaxSummary(selectedYear)}
            disabled={loading}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh
          </button>

          <Link to="/reports/financial" className="fs-btn fs-btn-secondary">
            <FileText size={15} aria-hidden="true" />
            Financial Report
          </Link>

          <button
            type="button"
            className="fs-btn fs-btn-primary"
            onClick={handlePrint}
            disabled={loading || !report}
          >
            <Printer size={15} aria-hidden="true" />
            Print / PDF
          </button>
        </div>
      </header>

      {loading && (
        <div className="tax-summary-state-card">
          <Loading variant="card" text={`Loading ${selectedYear} statutory tax summary...`} />
        </div>
      )}

      {!loading && notFoundMessage && (
        <section className="tax-summary-state-card tax-summary-empty" role="status">
          <Info size={24} className="tax-summary-state-icon" aria-hidden="true" />
          <h2>No Tax Configuration for {selectedYear}</h2>
          <p>{notFoundMessage}</p>
          <Link to="/salary/rules" className="fs-btn fs-btn-secondary">
            View Payroll Rules Hub
          </Link>
        </section>
      )}

      {!loading && errorMessage && (
        <section className="tax-summary-state-card tax-summary-error" role="alert">
          <AlertCircle size={24} className="tax-summary-state-icon" aria-hidden="true" />
          <h2>Failed to Load Tax Summary</h2>
          <p>{errorMessage}</p>
          <button
            type="button"
            className="fs-btn fs-btn-primary"
            onClick={() => fetchTaxSummary(selectedYear)}
          >
            Retry
          </button>
        </section>
      )}

      {!loading && report && (
        <>
          <section className="tax-summary-meta-bar" aria-label="Tax summary status">
            <div className="tax-summary-meta-item">
              <span className="tax-summary-meta-label">Paychecks Included</span>
              <strong className="fs-num">{payroll.paycheckCount ?? 0}</strong>
            </div>
            <div className="tax-summary-meta-item">
              <span className="tax-summary-meta-label">Effective Tax Rate</span>
              <strong className="fs-num">{formatRate(statutory.effectiveRate)}</strong>
            </div>
            <div className="tax-summary-meta-item">
              <span className="tax-summary-meta-label">Reconciliation Status</span>
              <span
                className={`tax-status-badge ${statusTone !== 'neutral' ? statusTone : ''}`.trim()}
                data-testid="tax-reconciliation-status"
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                {statutory.status || 'Reconciled'}
              </span>
            </div>
          </section>

          <section className="tax-summary-kpi-grid" aria-label="Annual payroll and tax totals">
            <article className="tax-kpi-card">
              <span className="tax-kpi-label">Annual Gross Salary</span>
              <strong className="tax-kpi-value fs-num fs-privacy-mask">
                {formatCurrency(payroll.totalGrossSalary || 0)}
              </strong>
            </article>
            <article className="tax-kpi-card">
              <span className="tax-kpi-label">Social Insurance (Employee)</span>
              <strong className="tax-kpi-value fs-num fs-privacy-mask">
                {formatCurrency(payroll.totalSocialInsurance || 0)}
              </strong>
            </article>
            <article className="tax-kpi-card">
              <span className="tax-kpi-label">Personal Exemption</span>
              <strong className="tax-kpi-value fs-num fs-privacy-mask">
                {formatCurrency(payroll.personalExemption || 0)}
              </strong>
            </article>
            <article className="tax-kpi-card">
              <span className="tax-kpi-label">Net Taxable Income</span>
              <strong className="tax-kpi-value fs-num fs-privacy-mask">
                {formatCurrency(payroll.netTaxableIncome || 0)}
              </strong>
            </article>
            <article className="tax-kpi-card">
              <span className="tax-kpi-label">Statutory Annual Tax</span>
              <strong className="tax-kpi-value fs-num fs-privacy-mask">
                {formatCurrency(statutory.calculatedAnnualTax || 0)}
              </strong>
            </article>
            <article className="tax-kpi-card">
              <span className="tax-kpi-label">Actual Tax Paid</span>
              <strong className="tax-kpi-value fs-num fs-privacy-mask">
                {formatCurrency(statutory.actualTaxPaid || 0)}
              </strong>
            </article>
            <article className="tax-kpi-card">
              <span className="tax-kpi-label">Tax Reconciliation Delta</span>
              <strong
                className={`tax-kpi-value fs-num fs-privacy-mask ${statusTone !== 'neutral' ? statusTone : ''}`.trim()}
              >
                {formatCurrency(statutory.reconciliationDelta || 0)}
              </strong>
            </article>
            <article className="tax-kpi-card">
              <span className="tax-kpi-label">Martyrs Fund (0.05%)</span>
              <strong className="tax-kpi-value fs-num fs-privacy-mask">
                {formatCurrency(martyrs.actualMartyrsFundPaid || 0)}
              </strong>
              <span className="tax-kpi-sub fs-num fs-privacy-mask">
                Expected: {formatCurrency(martyrs.calculatedAnnualMartyrsFund || 0)}
              </span>
            </article>
          </section>

          <section className="tax-brackets-card" aria-label="Progressive tax bracket breakdown">
            <div className="tax-brackets-head">
              <h2>Progressive Bracket Breakdown</h2>
              <span className="tax-brackets-note">
                Calculated on Net Taxable Income after Social Insurance &amp; Personal Exemption
              </span>
            </div>

            {brackets.length === 0 ? (
              <p className="tax-brackets-empty">
                No progressive tax liability recorded for {selectedYear}.
              </p>
            ) : (
              <>
                <div className="tax-brackets-table-wrap">
                  <table className="tax-brackets-table">
                    <thead>
                      <tr>
                        <th scope="col">Tier</th>
                        <th scope="col">Income Range</th>
                        <th scope="col">Rate</th>
                        <th scope="col">Taxable Amount</th>
                        <th scope="col">Tax Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {brackets.map((b, idx) => (
                        <tr key={b.level || idx}>
                          <td className="fs-num">#{b.level || idx + 1}</td>
                          <td>{b.bracket}</td>
                          <td className="fs-num">{formatRate(b.rate)}</td>
                          <td className="fs-num fs-privacy-mask">
                            {formatCurrency(b.taxableAmount || 0)}
                          </td>
                          <td className="fs-num fs-privacy-mask">
                            {formatCurrency(b.tax || 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="tax-brackets-mobile-list" aria-label="Tax brackets mobile cards">
                  {brackets.map((b, idx) => (
                    <article key={b.level || idx} className="tax-bracket-mobile-card">
                      <div className="tax-bracket-mobile-top">
                        <strong>Tier #{b.level || idx + 1}</strong>
                        <span className="fs-num">{formatRate(b.rate)}</span>
                      </div>
                      <p className="tax-bracket-mobile-range">{b.bracket}</p>
                      <div className="tax-bracket-mobile-metrics">
                        <div>
                          <span>Taxable</span>
                          <strong className="fs-num fs-privacy-mask">
                            {formatCurrency(b.taxableAmount || 0)}
                          </strong>
                        </div>
                        <div>
                          <span>Tax Due</span>
                          <strong className="fs-num fs-privacy-mask">
                            {formatCurrency(b.tax || 0)}
                          </strong>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default TaxSummaryReportPage;
