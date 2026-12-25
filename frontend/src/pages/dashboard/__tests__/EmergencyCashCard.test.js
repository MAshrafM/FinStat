// frontend/src/pages/dashboard/__tests__/EmergencyCashCard.test.js
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe, toHaveNoViolations } from 'jest-axe';
import EmergencyCashCard from '../EmergencyCashCard';

expect.extend(toHaveNoViolations);

const SAMPLE_LIQUIDITY = {
  asOfDate: '2026-12-24',
  asOfWeekday: 'Thursday',
  totalLiquidatable7d: 94000,
  stages: {
    today: {
      label: 'Today (Instant)',
      maxDays: 0,
      incrementalAmount: 46000,
      cumulativeAmount: 46000,
      items: [
        {
          id: 'liquid_cash_accounts',
          name: 'Liquid Cash (Bank, Cash, Prepaid & E-Wallet)',
          amount: 10000,
          isLiquidatable: true,
          calendarDays: 0,
          earliestArrivalDate: '2026-12-24',
          ruleLabel: 'Liquid Cash — Immediate',
          lockUntilDate: null,
        },
      ],
    },
    within3Days: {
      label: 'Within 3 Days',
      maxDays: 3,
      incrementalAmount: 9000,
      cumulativeAmount: 55000,
      items: [
        {
          id: 'stock_telda',
          name: 'TMGH (Telda)',
          amount: 9000,
          isLiquidatable: true,
          calendarDays: 2,
          earliestArrivalDate: '2026-12-26',
          ruleLabel: 'Telda — 2 days from any weekday',
          lockUntilDate: null,
        },
      ],
    },
    within7Days: {
      label: 'Within 7 Days',
      maxDays: 7,
      incrementalAmount: 39000,
      cumulativeAmount: 94000,
      items: [
        {
          id: 'stock_thndr',
          name: 'COMI (Thndr)',
          amount: 20000,
          isLiquidatable: true,
          calendarDays: 4,
          earliestArrivalDate: '2026-12-28',
          ruleLabel: 'Thndr — Weekday + 2 business days',
          lockUntilDate: null,
        },
      ],
    },
  },
  beyond7Days: {
    label: 'Beyond 7 Days',
    amount: 8000,
    items: [
      {
        id: 'mf_5',
        name: 'NBE MF 5',
        amount: 8000,
        isLiquidatable: true,
        calendarDays: 10,
        earliestArrivalDate: '2027-01-03',
        ruleLabel: 'MF 5 — Sell Sun–Wed, settles Sunday',
        lockUntilDate: null,
      },
    ],
  },
  illiquid: {
    label: 'Illiquid / Locked',
    amount: 561000,
    items: [
      {
        id: 'frac_locked',
        name: 'SAFE Locked Unit',
        amount: 11000,
        isLiquidatable: false,
        calendarDays: null,
        earliestArrivalDate: null,
        ruleLabel: 'Fractional Real Estate — Locked (< 6 months)',
        lockUntilDate: '2027-04-01',
      },
    ],
  },
};

describe('EmergencyCashCard (Dashboard Liquidity Ladder)', () => {
  test('renders cumulative 3-stage ladder, expands full breakdown with arrival/unlock dates, masks values in Privacy Mode, and passes jest-axe', async () => {
    const { container } = render(<EmergencyCashCard emergencyLiquidity={SAMPLE_LIQUIDITY} />);

    expect(screen.getByTestId('emergency-cash-card')).toBeInTheDocument();
    expect(screen.getByTestId('emergency-cash-total-7d')).toHaveTextContent('94,000.00');
    expect(screen.getByTestId('emergency-cash-total-7d')).toHaveClass('fs-privacy-mask');
    expect(screen.getByTestId('ec-stage-today')).toHaveTextContent('46,000.00');
    expect(screen.getByTestId('ec-stage-3d')).toHaveTextContent('55,000.00');
    expect(screen.getByTestId('ec-stage-7d')).toHaveTextContent('94,000.00');

    // Expand full breakdown
    await userEvent.click(screen.getByRole('button', { name: /Show Liquidity Breakdown/i }));
    const breakdown = screen.getByTestId('emergency-cash-breakdown');
    expect(breakdown).toHaveTextContent('TMGH (Telda)');
    expect(breakdown).toHaveTextContent('2026-12-26 (2d)');
    expect(breakdown).toHaveTextContent('NBE MF 5');
    expect(breakdown).toHaveTextContent('2027-01-03 (10d)');
    expect(breakdown).toHaveTextContent('Unlocks 2027-04-01');
    expect(screen.getByTestId('ec-group-today')).toHaveTextContent('10,000.00');
    expect(screen.getByTestId('ec-group-within3Days')).toHaveTextContent('9,000.00');
    expect(screen.getByTestId('ec-group-within7Days')).toHaveTextContent('20,000.00');
    expect(screen.getByTestId('ec-group-beyond7Days')).toHaveTextContent('8,000.00');
    expect(screen.getByTestId('ec-group-illiquid')).toHaveTextContent('11,000.00');

    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });
});
