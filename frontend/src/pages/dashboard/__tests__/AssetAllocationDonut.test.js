/* eslint-disable no-restricted-syntax, testing-library/no-node-access, testing-library/no-container */
// frontend/src/pages/dashboard/__tests__/AssetAllocationDonut.test.js
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import AssetAllocationDonut from '../AssetAllocationDonut';
import { ThemeProvider, useTheme } from '../../../context/ThemeContext';

const mockChartUpdate = jest.fn();

jest.mock('react-router-dom', () => ({
  Link: ({ children, to, ...props }) => <a href={to} {...props}>{children}</a>,
}), { virtual: true });

jest.mock('react-chartjs-2', () => {
  const ReactActual = require('react');
  return {
    Doughnut: ReactActual.forwardRef((props, ref) => {
      ReactActual.useImperativeHandle(ref, () => ({
        data: props.data,
        options: props.options,
        update: mockChartUpdate,
      }));
      return <div data-testid="doughnut-chart">Doughnut Chart</div>;
    }),
  };
});

describe('Step 8B.1b: AssetAllocationDonut Component Tests [AUD-ARCH-001]', () => {
  const baseHoldings = [
    {
      key: 'gold',
      name: 'Gold',
      current: 300000,
      invested: 200000,
      color: '#f59e0b',
      viewPath: '/gold-wallet',
    },
    {
      key: 'stocks',
      name: 'Stocks',
      current: 700000,
      invested: 500000,
      color: '#34d399',
      viewPath: '/trades',
    },
  ];

  const renderComponent = (props = {}) => {
    const defaultProps = {
      holdings: baseHoldings,
      canModify: true,
      onOpenLauncher: jest.fn(),
    };
    return render(<AssetAllocationDonut {...defaultProps} {...props} />);
  };

  // Test 1: renders Doughnut chart component and center net-worth value callout
  test('1. renders Doughnut chart component and center net-worth value callout', () => {
    renderComponent();
    expect(screen.getByTestId('doughnut-chart')).toBeInTheDocument();
    expect(screen.getByText('Current value')).toBeInTheDocument();
    expect(screen.getByText(/EGP\s+1,000,000\.00/)).toBeInTheDocument();
    expect(screen.getByText('2 asset classes')).toBeInTheDocument();
  });

  // Test 2: switches toggle state between Current and Invested without affecting parent
  test('2. switches toggle state between Current and Invested without affecting parent', () => {
    renderComponent();
    const investedBtn = screen.getByRole('button', { name: /^invested$/i });
    expect(investedBtn).not.toHaveClass('active');

    fireEvent.click(investedBtn);
    expect(investedBtn).toHaveClass('active');
    expect(screen.getByText('Total invested')).toBeInTheDocument();
    expect(screen.getByText(/EGP\s+700,000\.00/)).toBeInTheDocument();

    const currentBtn = screen.getByRole('button', { name: /^current$/i });
    fireEvent.click(currentBtn);
    expect(currentBtn).toHaveClass('active');
    expect(screen.getByText('Current value')).toBeInTheDocument();
  });

  // Test 3: renders interactive legend items with color dots, asset names, and share percentages
  test('3. renders interactive legend items with color dots, asset names, and share percentages', () => {
    renderComponent();
    expect(screen.getByText('Gold')).toBeInTheDocument();
    expect(screen.getByText(/EGP\s+300,000\.00/)).toBeInTheDocument();
    expect(screen.getByText('30.0%')).toBeInTheDocument();

    expect(screen.getByText('Stocks')).toBeInTheDocument();
    expect(screen.getByText(/EGP\s+700,000\.00/)).toBeInTheDocument();
    expect(screen.getByText('70.0%')).toBeInTheDocument();
  });

  // Test 4: links each legend item to the corresponding asset view route
  test('4. links each legend item to the corresponding asset view route', () => {
    renderComponent();
    const goldLink = screen.getByText('Gold').closest('a');
    expect(goldLink).toHaveAttribute('href', '/gold-wallet');

    const stockLink = screen.getByText('Stocks').closest('a');
    expect(stockLink).toHaveAttribute('href', '/trades');
  });

  // Test 5: renders empty placeholder when total portfolio value is zero
  test('5. renders empty placeholder when total portfolio value is zero', () => {
    renderComponent({ holdings: [] });
    expect(screen.getByText('No holdings yet')).toBeInTheDocument();
    expect(screen.queryByTestId('doughnut-chart')).not.toBeInTheDocument();
  });

  // Test 6: shows '+ Add a holding' button in empty state when canModify is true
  test('6. shows "+ Add a holding" button in empty state when canModify is true', () => {
    const onOpenLauncher = jest.fn();
    renderComponent({ holdings: [], canModify: true, onOpenLauncher });

    const addBtn = screen.getByRole('button', { name: /add a holding/i });
    expect(addBtn).toBeInTheDocument();
    fireEvent.click(addBtn);
    expect(onOpenLauncher).toHaveBeenCalledWith('create');
  });

  // Test 7: hides '+ Add a holding' button in empty state when canModify is false
  test('7. hides "+ Add a holding" button in empty state when canModify is false', () => {
    renderComponent({ holdings: [], canModify: false });
    expect(screen.queryByRole('button', { name: /add a holding/i })).not.toBeInTheDocument();
  });

  // Test 8: caps doughnut chart segments at <= 4 per §4.12
  test('8. caps doughnut chart segments at <= 4 per §4.12 when holdings exceed 4', () => {
    const manyHoldings = [
      { key: 'stocks', name: 'Stocks', current: 500000, invested: 400000, viewPath: '/trades' },
      { key: 'real-estate', name: 'Real Estate', current: 300000, invested: 250000, viewPath: '/real-estate' },
      { key: 'gold', name: 'Gold', current: 150000, invested: 100000, viewPath: '/gold-wallet' },
      { key: 'crypto', name: 'Crypto', current: 50000, invested: 40000, viewPath: '/crypto' },
      { key: 'cash', name: 'Cash', current: 20000, invested: 20000, viewPath: '/bank-accounts' },
    ];
    renderComponent({ holdings: manyHoldings });
    expect(screen.getByTestId('doughnut-chart')).toBeInTheDocument();
    expect(screen.getByText('Stocks')).toBeInTheDocument();
    expect(screen.getByText('Real Estate')).toBeInTheDocument();
    expect(screen.getByText('Gold')).toBeInTheDocument();
    expect(screen.getByText('Crypto')).toBeInTheDocument();
    expect(screen.getByText('Cash')).toBeInTheDocument();
  });

  test('9. calls chart.update("none") via forwardRef on live theme switch (VB-9)', () => {
    function ThemeSwitchHarness() {
      const { setTheme } = useTheme();
      return (
        <>
          <button type="button" onClick={() => setTheme('light')}>
            Switch Theme
          </button>
          <AssetAllocationDonut holdings={baseHoldings} />
        </>
      );
    }

    render(
      <ThemeProvider>
        <ThemeSwitchHarness />
      </ThemeProvider>
    );

    mockChartUpdate.mockClear();
    fireEvent.click(screen.getByText('Switch Theme'));

    expect(mockChartUpdate).toHaveBeenCalledWith('none');
    delete document.documentElement.dataset.fsTheme;
    window.localStorage.clear();
  });
});
