// frontend/src/pages/DashboardSummary.js
import React from 'react';
import useDashboardData from './dashboard/useDashboardData';
import NetWorthHero from './dashboard/NetWorthHero';
import DashboardKpiStrip from './dashboard/DashboardKpiStrip';
import EmergencyCashCard from './dashboard/EmergencyCashCard';
import AssetAllocationDonut from './dashboard/AssetAllocationDonut';
import HoldingsGrid from './dashboard/HoldingsGrid';
import BudgetPulseCard from './dashboard/BudgetPulseCard';
import SavingsForexCard from './dashboard/SavingsForexCard';
import NetWorthTrendCard from './dashboard/NetWorthTrendCard';
import CashFlowRunwayCard from './dashboard/CashFlowRunwayCard';
import ReportsGrid from './dashboard/ReportsGrid';
import Loading from '../components/ui/Loading';
import './Dashboard.css';

const DashboardSummary = ({ onOpenLauncher = () => { } }) => {
  const {
    isLoading,
    error,
    user,
    canModify,
    calculations,
    assetMix,
    holdings,
    budgetTotals,
    budgetProgressList,
    savingsForexSummary,
    emergencyLiquidity,
    activeAssetCount,
    monthLabel,
    dateLabel,
    refetch,
  } = useDashboardData();

  if (isLoading) {
    return <Loading variant="route" text="Building your financial overview…" aria-label="Loading dashboard" />;
  }

  if (error) {
    return (
      <div className="dash-error">
        <h2>Unable to load your dashboard</h2>
        <p>{error}</p>
        <button type="button" className="fs-btn fs-btn-primary" onClick={refetch}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="dash-content">
      <NetWorthHero
        calculations={calculations}
        assetMix={assetMix}
        user={user}
        canModify={canModify}
        dateLabel={dateLabel}
        onOpenLauncher={onOpenLauncher}
      />

      <DashboardKpiStrip
        calculations={calculations}
        budgetTotals={budgetTotals}
        activeAssetCount={activeAssetCount}
      />

      <EmergencyCashCard emergencyLiquidity={emergencyLiquidity} />

      <AssetAllocationDonut
        holdings={holdings}
        canModify={canModify}
        onOpenLauncher={onOpenLauncher}
      />

      <HoldingsGrid
        holdings={holdings}
        totalCurrent={calculations?.totalCurrent || 0}
        canModify={canModify}
      />

      <div className="dash-two-col">
        <BudgetPulseCard
          budgetProgressList={budgetProgressList}
          monthLabel={monthLabel}
        />
        <SavingsForexCard
          savingsForexSummary={savingsForexSummary}
          realEstates={calculations?.realEstates || []}
          realEstateTotalCurrent={calculations?.realEstateTotalCurrent || 0}
        />
      </div>

      <div className="dash-two-col">
        <NetWorthTrendCard />
        <CashFlowRunwayCard />
      </div>

      <ReportsGrid
        canModify={canModify}
        onOpenLauncher={onOpenLauncher}
      />
    </div>
  );
};

export default DashboardSummary;
