// frontend/src/components/__tests__/SidebarNavbar.test.js
jest.mock('react-router-dom', () => {
  return require('../../../node_modules/react-router/dist/development/index.js');
}, { virtual: true });

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Sidebar from '../Sidebar';
import Navbar from '../Navbar';
import { ThemeProvider } from '../../context/ThemeContext';

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    role: 'manager',
    user: { id: 'u1', username: 'ashraf', role: 'manager' },
    logout: jest.fn(),
    switchableAccounts: [],
    activeAccount: null,
  }),
  useCanModify: () => ({ canModify: true, isViewer: false }),
}));

jest.mock('../layout/AccountSwitcher', () => () => <div data-testid="account-switcher" />);

describe('FEAT2-002: Sidebar Navigation & FinStat Brand Fix', () => {
  test('renders FinStat brand (no FinanceHub or Finance Dashboard) and all 4 required routes', () => {
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Navbar />
          <Sidebar />
        </MemoryRouter>
      </ThemeProvider>
    );

    // Navbar brand is FinStat
    expect(screen.getByRole('link', { name: 'FinStat' })).toHaveAttribute('href', '/dashboard');
    expect(screen.queryByText(/FinanceHub/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Finance Dashboard/i)).not.toBeInTheDocument();

    // Expand all hubs in Sidebar to verify links
    fireEvent.click(screen.getByTitle('Income & Payroll'));
    fireEvent.click(screen.getByTitle('Daily Spending'));
    fireEvent.click(screen.getByTitle('Investments & Wealth'));

    expect(screen.getByRole('link', { name: /tax simulator/i })).toHaveAttribute('href', '/salary/simulator');
    expect(screen.getByRole('link', { name: /recurring bills/i })).toHaveAttribute('href', '/expenditures/bills');
    expect(screen.getByRole('link', { name: /purchasing power/i })).toHaveAttribute(
      'href',
      '/analytics/purchasing-power'
    );
    expect(screen.getByRole('link', { name: /tax year-end summary/i })).toHaveAttribute(
      'href',
      '/reports/tax-summary'
    );
  });
});
