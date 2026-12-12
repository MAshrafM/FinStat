// frontend/src/components/common/__tests__/CommandPalette.test.js
jest.mock('react-router-dom', () => {
  return require('../../../../node_modules/react-router/dist/development/index.js');
}, { virtual: true });

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expectNoA11yViolations } from '../../../../tests/a11y/expectNoA11yViolations';
import CommandPalette from '../CommandPalette';
import { useAuth, useCanModify } from '../../../context/AuthContext';
import { getExpenditures } from '../../../services/expenditureService';

jest.mock('../../../context/AuthContext', () => ({
  useAuth: jest.fn(),
  useCanModify: jest.fn(),
}));

jest.mock('../../../services/expenditureService', () => ({
  getExpenditures: jest.fn(),
}));

const LocationDisplay = () => {
  const loc = useLocation();
  return <div data-testid="current-path">{loc.pathname}</div>;
};

describe('Phase A2-8c-1 (FEAT2-010): Global CommandPalette', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuth.mockReturnValue({ role: 'manager' });
    useCanModify.mockReturnValue({ canModify: true, isViewer: false });
    getExpenditures.mockResolvedValue({
      data: [
        {
          _id: 'exp1',
          description: 'Carrefour Maadi',
          date: '2026-03-01T12:00:00Z',
          transactionValue: 420,
        },
      ],
    });
  });

  test('filters routes, searches live expenditures with fs-privacy-mask, navigates via Enter, closes on Escape, and passes a11y', async () => {
    const onClose = jest.fn();

    const { container } = render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <LocationDisplay />
        <CommandPalette isOpen={true} onClose={onClose} />
      </MemoryRouter>
    );

    const input = screen.getByTestId('command-palette-input');
    expect(input).toBeInTheDocument();

    // Live expenditure search
    fireEvent.change(input, { target: { value: 'Carrefour' } });
    await waitFor(() => {
      expect(getExpenditures).toHaveBeenCalledWith(
        1,
        5,
        { search: 'Carrefour' },
        expect.objectContaining({ suppressToast: true })
      );
    });
    await waitFor(() => {
      expect(screen.getByText('Carrefour Maadi')).toBeInTheDocument();
    });
    expect(screen.getByText('EGP 420.00')).toHaveClass('fs-privacy-mask');

    await expectNoA11yViolations(container);

    // Filter to Tax Summary and press Enter to navigate
    fireEvent.change(input, { target: { value: 'Tax Year-End' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('current-path')).toHaveTextContent('/reports/tax-summary');

    // Escape closes
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('hides write Quick Actions and Admin routes for viewer role', () => {
    useAuth.mockReturnValue({ role: 'viewer' });
    useCanModify.mockReturnValue({ canModify: false, isViewer: true });

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <CommandPalette isOpen={true} onClose={jest.fn()} />
      </MemoryRouter>
    );

    const input = screen.getByTestId('command-palette-input');
    fireEvent.change(input, { target: { value: 'Log New' } });
    expect(screen.queryByText('Log New Expenditure')).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Database Backup' } });
    expect(screen.queryByText('Database Backup')).not.toBeInTheDocument();
  });
});
