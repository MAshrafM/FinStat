// frontend/src/pages/real-estate/fractional/__tests__/FractionalRealEstate.test.js
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { axe, toHaveNoViolations } from 'jest-axe';
import FractionalTabView from '../FractionalTabView';
import FractionalDetailPage from '../FractionalDetailPage';
import fractionalService from '../../../../services/fractionalRealEstateService';

expect.extend(toHaveNoViolations);

let mockCanModify = true;

jest.mock('../../../../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'manager1', role: mockCanModify ? 'manager' : 'viewer' },
    role: mockCanModify ? 'manager' : 'viewer',
  }),
  useCanModify: () => ({
    canModify: mockCanModify,
    isViewer: !mockCanModify,
  }),
}));

jest.mock('../../../../services/fractionalRealEstateService', () => ({
  __esModule: true,
  default: {
    getFractionalProperties: jest.fn(),
    getFractionalPropertyById: jest.fn(),
    createFractionalProperty: jest.fn(),
    addRentalPayout: jest.fn(),
    payInstallment: jest.fn(),
    recordExit: jest.fn(),
    deleteFractionalProperty: jest.fn(),
  },
}));

describe('Initiative 03 Phase F1: Fractional Real Estate UI & A11y (R5, NFR2, NFR3)', () => {
  beforeEach(() => {
    mockCanModify = true;
    jest.clearAllMocks();
  });

  test('FractionalTabView renders KPIs & cards with privacy mask, creates position with Idempotency-Key, and passes jest-axe', async () => {
    fractionalService.getFractionalProperties.mockResolvedValue({
      items: [
        {
          _id: 'fp1',
          provider: 'SAFE_Madinet_Masr',
          fundingType: 'fully_funded',
          propertyName: 'Sarai Commercial SAFE',
          totalShares: 10,
          status: 'active',
          metrics: {
            netWorthEquity: 550000,
            remainingShares: 10,
            cumulativeNetRent: 9000,
            totalReturn: 59000,
          },
        },
      ],
      summary: {
        totalNetWorthEquity: 550000,
        totalPaidCapital: 500000,
        totalCumulativeRent: 9000,
        totalRealizedPnL: 0,
      },
    });
    fractionalService.createFractionalProperty.mockResolvedValue({ _id: 'fp2' });

    const { container } = render(
      <MemoryRouter>
        <FractionalTabView />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('fractional-card-fp1')).toBeInTheDocument();
    expect(screen.getByTestId('frac-kpi-equity')).toHaveClass('fs-privacy-mask');

    fireEvent.click(screen.getByTestId('add-fractional-btn'));
    expect(screen.getByTestId('fractional-form-modal')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Property Name/i), { target: { value: 'Taj City SAFE' } });
    fireEvent.change(screen.getByLabelText(/Purchase Price \/ Share/i), { target: { value: '50000' } });
    fireEvent.click(screen.getByTestId('submit-fractional-btn'));

    await waitFor(() => {
      expect(fractionalService.createFractionalProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'SAFE_Madinet_Masr',
          propertyName: 'Taj City SAFE',
          unitPurchasePrice: 50000,
        }),
        expect.objectContaining({
          headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
        })
      );
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  test('FractionalDetailPage supports Nawy installment pay with Idempotency-Key, hides actions for viewers, and passes jest-axe', async () => {
    fractionalService.getFractionalPropertyById.mockResolvedValue({
      _id: 'fp2',
      provider: 'Nawy_Shares',
      fundingType: 'installment',
      propertyName: 'Zed East Share',
      totalShares: 1,
      status: 'active',
      installments: [
        { _id: 'i1', dueDate: '2026-04-01T12:00:00.000Z', amount: 37500, status: 'pending' },
      ],
      rentalPayouts: [],
      exits: [],
      metrics: {
        netWorthEquity: 50000,
        paidToDate: 50000,
        remainingShares: 1,
        realizedPnL: 0,
      },
    });
    fractionalService.payInstallment.mockResolvedValue({ _id: 'fp2' });

    const { container } = render(
      <MemoryRouter initialEntries={['/real-estate/fractional/fp2']}>
        <Routes>
          <Route path="/real-estate/fractional/:id" element={<FractionalDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('fractional-detail-page')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pay-installment-i1'));

    await waitFor(() => {
      expect(fractionalService.payInstallment).toHaveBeenCalledWith(
        'fp2',
        'i1',
        expect.any(Object),
        expect.objectContaining({
          headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
        })
      );
    });

    expect(await axe(container)).toHaveNoViolations();

    // Viewer hides write buttons
    mockCanModify = false;
    const { unmount } = render(
      <MemoryRouter>
        <FractionalTabView />
      </MemoryRouter>
    );
    expect(await screen.findByTestId('fractional-tab-view')).toBeInTheDocument();
    expect(screen.queryByTestId('add-fractional-btn')).not.toBeInTheDocument();
    unmount();
  });
});
