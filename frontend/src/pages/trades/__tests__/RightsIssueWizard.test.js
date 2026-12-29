// frontend/src/pages/trades/__tests__/RightsIssueWizard.test.js
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe, toHaveNoViolations } from 'jest-axe';
import RightsIssuePanel from '../RightsIssuePanel';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { createMockApiServer } from '../../../test-utils/mockApiServer';
import { clearApiCache } from '../../../services/apiClient';

expect.extend(toHaveNoViolations);

const SAMPLE_POSITIONS = [
  {
    broker: 'Thndr',
    underlyingStockCode: 'COMI',
    rightsTicker: 'COMI_R1',
    underlyingCurrentShares: 160,
    underlyingRemainingCostBasis: 5420,
    grantRatio: 0.35,
    subscriptionPrice: 10,
    subscriptionFees: 25,
    grantedRights: 56,
    purchasedRights: 14,
    soldRights: 20,
    exercisedRights: 0,
    expiredRights: 0,
    remainingRights: 50,
    remainingGrantedRights: 36,
    remainingPurchasedRights: 14,
    returnOfCapitalReduction: 195,
    rightsRealizedPL: 0,
  },
];

const HELD_POSITIONS = [
  { _id: { stockCode: 'COMI', broker: 'Thndr' }, currentShares: 160 },
  { _id: { stockCode: 'EAST', broker: 'EFG' }, currentShares: 250 },
];

describe('RightsIssuePanel (Phase 5a W5a U5 — T10b-UI Real-apiClient RTL + Privacy + jest-axe)', () => {
  let apiServer;

  beforeEach(() => {
    clearApiCache();
    apiServer = createMockApiServer();
    apiServer.get('/api/corporate-actions/rights/positions', () => ({
      status: 200,
      body: { data: SAMPLE_POSITIONS },
    }));
  });

  afterEach(() => {
    apiServer.restore();
    document.documentElement.removeAttribute('data-fs-privacy');
  });

  test('renders rights positions, switches across Exercise & Sell (Return of Capital), submits via real apiClient, masks values in Privacy Mode, and passes jest-axe', async () => {
    let submittedPayload = null;
    apiServer.post('/api/corporate-actions/rights/sell', ({ body }) => {
      submittedPayload = body;
      return { status: 201, body: { _id: 'r1', type: 'RightsSell', ...body } };
    });

    const { container } = renderWithProviders(
      <RightsIssuePanel availablePositions={HELD_POSITIONS} />,
      {
        route: '/corporate-actions/wizard',
        user: { id: 'u1', username: 'owner', role: 'manager', canModify: true },
      }
    );

    await waitFor(() => {
      expect(screen.getByTestId('rights-positions-list')).toBeInTheDocument();
    });
    expect(screen.getByTestId('rights-positions-list')).toHaveTextContent('COMI_R1');

    // Consolidated Exercise Rights summary shows remaining rights (50), total wallet deduction (525.00), and 160 -> 210 shares
    const consolidation = screen.getByTestId('rights-exercise-consolidation');
    expect(consolidation).toHaveTextContent('50');
    expect(consolidation).toHaveTextContent('525.00');
    expect(consolidation).toHaveTextContent('160 → 210');

    // Switch to Sell Rights (Return of Capital)
    await userEvent.click(screen.getByRole('button', { name: /3\. Sell Rights/i }));
    expect(screen.getByTestId('rights-preview-box')).toHaveTextContent(/Return of Capital/i);

    // Privacy Mode mask check on cash impact preview (50 * 5 - 25 fees = 225.00)
    const previewCash = screen.getByText(/225\.00/);
    expect(previewCash).toHaveClass('fs-privacy-mask');

    // Submit Sell Rights via real apiClient
    await userEvent.click(screen.getByRole('button', { name: /Record Rights Event/i }));
    await waitFor(() => {
      expect(submittedPayload).not.toBeNull();
    });
    expect(submittedPayload.underlyingStockCode).toBe('COMI');
    expect(submittedPayload.rightsTicker).toBe('COMI_R1');
    expect(submittedPayload.rightsSource).toBe('granted');

    // Accessibility gate (0 violations)
    const axeResults = await axe(container);
    expect(axeResults).toHaveNoViolations();
  });

  test('Grant Rights selects held stock, computes ceil(heldShares * ratio), and submits subscriptionPrice + total subscriptionFees', async () => {
    let grantPayload = null;
    apiServer.post('/api/corporate-actions/rights/grant', ({ body }) => {
      grantPayload = body;
      return { status: 201, body: { corporateAction: { _id: 'ca1' }, trade: { _id: 't1' } } };
    });

    renderWithProviders(<RightsIssuePanel availablePositions={HELD_POSITIONS} />, {
      route: '/corporate-actions/wizard',
      user: { id: 'u1', username: 'owner', role: 'manager', canModify: true },
    });

    await waitFor(() => {
      expect(screen.getByTestId('rights-issue-panel')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: /1\. Grant Rights/i }));

    // Select EAST (EFG) holding 250 shares
    const stockSelect = screen.getByLabelText(/Held Stock Position/i);
    await userEvent.selectOptions(stockSelect, 'EAST__EFG');

    // Enter ratio 0.33 -> ceil(250 * 0.33) = ceil(82.5) = 83
    const ratioInput = screen.getByLabelText(/Rights Ratio/i);
    await userEvent.clear(ratioInput);
    await userEvent.type(ratioInput, '0.33');

    expect(screen.getByTestId('rights-grant-calculated')).toHaveValue('83 (ceil(250 × 0.33))');

    const subPriceInput = screen.getByLabelText(/Subscription Price per Right/i);
    await userEvent.clear(subPriceInput);
    await userEvent.type(subPriceInput, '12');

    const subFeesInput = screen.getByLabelText(/Total Subscription Broker Fees/i);
    await userEvent.clear(subFeesInput);
    await userEvent.type(subFeesInput, '30');

    await userEvent.click(screen.getByRole('button', { name: /Record Rights Event/i }));
    await waitFor(() => {
      expect(grantPayload).not.toBeNull();
    });
    expect(grantPayload).toMatchObject({
      broker: 'EFG',
      underlyingStockCode: 'EAST',
      rightsTicker: 'EAST_R1',
      ratio: 0.33,
      rightsUnits: 83,
      subscriptionPrice: 12,
      subscriptionFees: 30,
    });
  });

  test('Exercise Rights submits consolidated remaining rights, subscription price, and total broker fees', async () => {
    let exercisePayload = null;
    apiServer.post('/api/corporate-actions/rights/exercise', ({ body }) => {
      exercisePayload = body;
      return { status: 201, body: { _id: 'ex1', type: 'RightsExercise', ...body } };
    });

    renderWithProviders(<RightsIssuePanel availablePositions={HELD_POSITIONS} />, {
      route: '/corporate-actions/wizard',
      user: { id: 'u1', username: 'owner', role: 'manager', canModify: true },
    });

    await waitFor(() => {
      expect(screen.getByTestId('rights-exercise-consolidation')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: /Record Rights Event/i }));
    await waitFor(() => {
      expect(exercisePayload).not.toBeNull();
    });
    expect(exercisePayload).toMatchObject({
      broker: 'Thndr',
      underlyingStockCode: 'COMI',
      rightsTicker: 'COMI_R1',
      rightsUnits: 50,
      newShares: 50,
      subscriptionPrice: 10,
      fees: 25,
    });
  });

  test('hides submit button for Viewer users (canModify: false)', async () => {
    renderWithProviders(<RightsIssuePanel availablePositions={HELD_POSITIONS} />, {
      route: '/corporate-actions/wizard',
      user: { id: 'v1', username: 'viewer', role: 'viewer', canModify: false },
    });

    await waitFor(() => {
      expect(screen.getByTestId('rights-issue-panel')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Record Rights Event/i })).not.toBeInTheDocument();
  });
});
