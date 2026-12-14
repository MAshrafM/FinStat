// frontend/src/pages/portfolio/PortfolioDashboard.js
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  getPortfolioSummary,
  getPortfolioHoldings,
} from '../../services/portfolioService';
import { updateUserProfile } from '../../services/userService';
import { useToast } from '../../context/ToastContext';
import SummaryCards from '../../components/portfolio/SummaryCards';
import AllocationChart from '../../components/portfolio/AllocationChart';
import HoldingsTable from '../../components/portfolio/HoldingsTable';
import { FaSyncAlt, FaBalanceScale, FaCheck } from 'react-icons/fa';
import { Button } from '../../components/ui';
import './Portfolio.css';

function readStoredUserPrefs() {
  try {
    const userStr = localStorage.getItem('user');
    if (userStr) {
      const parsed = JSON.parse(userStr);
      return {
        role: parsed.role || 'viewer',
        parentUsername: parsed.parentUsername || null,
        costBasisMethod: parsed.costBasisMethod || 'average',
      };
    }
  } catch (e) {
    // Fallback to defaults
  }
  return { role: 'viewer', parentUsername: null, costBasisMethod: 'average' };
}

const PortfolioDashboard = () => {
  const { addToast } = useToast();
  const [summary, setSummary] = useState(null);
  const [holdings, setHoldings] = useState([]);
  const [allocations, setAllocations] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState(null);

  // Lazy-initialize from localStorage to prevent mount double-fetch (AUDIT-V3 W1a U3)
  const initialPrefs = useRef(readStoredUserPrefs()).current;
  const [userRole] = useState(initialPrefs.role);
  const [parentUsername] = useState(initialPrefs.parentUsername);
  const [costBasisMethod, setCostBasisMethod] = useState(initialPrefs.costBasisMethod);
  const nextFetchIsRefreshRef = useRef(false);

  const loadData = useCallback(async (isRefresh = false, methodOverride = null) => {
    try {
      if (isRefresh) setIsRefreshing(true);
      else setIsLoading(true);
      setError(null);

      const activeMethod = methodOverride || costBasisMethod;

      // Allocations are already returned by GET /api/portfolio/summary (drops redundant /allocation call)
      const [summaryData, holdingsData] = await Promise.all([
        getPortfolioSummary(isRefresh, {}, activeMethod),
        getPortfolioHoldings({ refresh: isRefresh, costBasisMethod: activeMethod }),
      ]);

      setSummary(summaryData);
      setHoldings(holdingsData.data || []);
      setAllocations(summaryData?.allocations || []);
    } catch (err) {
      console.error('Failed to load portfolio analytics:', err);
      setError(err.message || 'Unable to retrieve portfolio data.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [costBasisMethod]);

  useEffect(() => {
    const isRefresh = nextFetchIsRefreshRef.current;
    nextFetchIsRefreshRef.current = false;
    loadData(isRefresh);
  }, [loadData]);

  const handleRefresh = () => {
    loadData(true);
  };

  const handleMethodChange = async (newMethod) => {
    if (newMethod === costBasisMethod || isRefreshing) return;

    // Update local storage
    const userStr = localStorage.getItem('user');
    if (userStr) {
      try {
        const parsed = JSON.parse(userStr);
        parsed.costBasisMethod = newMethod;
        localStorage.setItem('user', JSON.stringify(parsed));
      } catch (e) {}
    }

    // Persist to user profile
    try {
      await updateUserProfile({ costBasisMethod: newMethod });
      addToast(`Accounting method switched to ${newMethod.toUpperCase()}`, 'success');
    } catch (err) {
      console.warn('Could not persist costBasisMethod to profile:', err);
    }

    // Setting state triggers useEffect -> loadData(true) exactly once (no double-fetch)
    nextFetchIsRefreshRef.current = true;
    setCostBasisMethod(newMethod);
  };

  if (error) {
    return (
      <div className="fs-page portfolio-page-wrapper">
        <div className="portfolio-container">
          <div className="empty-holdings-box portfolio-error-box">
            <h2 className="portfolio-error-title">Failed to Load Portfolio</h2>
            <p>{error}</p>
            <button
              type="button"
              className="fs-btn fs-btn-secondary portfolio-retry-btn"
              onClick={() => loadData(false)}
            >
              Try Again
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fs-page portfolio-page-wrapper" data-testid="portfolio-dashboard-page">
      <div className="portfolio-container">
        {/* Viewer Mode Banner */}
        {userRole === 'viewer' && (
          <div className="view-only-banner portfolio-view-banner" role="status" aria-live="polite">
            <span className="view-only-icon" aria-hidden="true">👁️</span>
            <div>
              <strong>View-Only Mode:</strong> You are currently viewing portfolio data belonging to{' '}
              <strong className="viewer-parent-user">
                {parentUsername ? `@${parentUsername}` : 'your workspace administrator'}
              </strong>
              .
            </div>
          </div>
        )}

        {/* Header */}
        <div className="portfolio-header">
          <div className="portfolio-header-left">
            <h1>Portfolio Analytics &amp; Performance</h1>
            <p>Real-time valuation, multi-asset allocation, and annualized yield across all your investments.</p>
          </div>

          <div className="portfolio-header-actions">
            {/* Cost-Basis Check Switcher */}
            <div className="cost-basis-switcher" title="Select stock cost-basis accounting method">
              <span className="cost-basis-label">Cost Basis:</span>
              <div className="method-toggle-group" role="group" aria-label="Cost basis accounting method">
                {[
                  { key: 'average', label: 'Average' },
                  { key: 'fifo', label: 'FIFO' },
                  { key: 'lifo', label: 'LIFO' },
                ].map((opt) => {
                  const active = costBasisMethod === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      className={`method-check-btn ${active ? 'active' : ''}`}
                      onClick={() => handleMethodChange(opt.key)}
                      title={`Calculate stock holdings using ${opt.label}`}
                      aria-pressed={active}
                    >
                      {active && <FaCheck className="method-check-icon" aria-hidden="true" />}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Rebalancing Navigation Button */}
            <Link
              to="/portfolio/rebalancing"
              className="fs-btn fs-btn-secondary rebalance-nav-btn"
              title="View Portfolio Rebalancing & Allocation Advisory"
            >
              <FaBalanceScale aria-hidden="true" />
              <span>Rebalancing</span>
            </Link>

            {/* Refresh Prices */}
            <Button
              variant="primary"
              className="refresh-btn"
              onClick={handleRefresh}
              isLoading={isRefreshing}
              icon={<FaSyncAlt aria-hidden="true" />}
            >
              <span>{isRefreshing ? 'Refreshing...' : 'Refresh Prices'}</span>
            </Button>
          </div>
        </div>

        {/* 1. Summary KPI Cards */}
        <SummaryCards summary={summary || {}} isLoading={isLoading} />

        {/* 2. Asset Allocation Breakdown (AD15 Ranked Horizontal Bars + Data Table) */}
        <AllocationChart
          allocations={allocations}
          totalInvested={summary?.totalInvested || 0}
          totalCurrentValue={summary?.totalCurrentValue || 0}
          isLoading={isLoading}
        />

        {/* 3. Multi-Asset Holdings Table */}
        <HoldingsTable holdings={holdings} isLoading={isLoading} />
      </div>
    </div>
  );
};

export default PortfolioDashboard;
