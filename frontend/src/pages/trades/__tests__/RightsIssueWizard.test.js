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
    remainingRights: 50,
    remainingGrantedRights: 50,
    remainingPurchasedRights: 0,
    returnOfCapitalReduction: 195,
    rightsRealizedPL: 0,
  },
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
      <RightsIssuePanel availablePositions={[{ _id: { stockCode: 'COMI', broker: 'Thndr' } }]} />,
      {
        route: '/corporate-actions/wizard',
        user: { id: 'u1', username: 'owner', role: 'manager', canModify: true },
      }
    );

    await waitFor(() => {
      expect(screen.getByTestId('rights-positions-list')).toBeInTheDocument();
    });
    expect(screen.getByTestId('rights-positions-list')).toHaveTextContent('COMI_R1');

    // Switch to Sell Rights (Return of Capital)
    await userEvent.click(screen.getByRole('button', { name: /3\. Sell Rights/i }));
    expect(screen.getByTestId('rights-preview-box')).toHaveTextContent(/Return of Capital/i);

    // Privacy Mode mask check on cash impact preview
    const previewCash = screen.getByText(/500\.00/);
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

  test('hides submit button for Viewer users (canModify: false)', async () => {
    renderWithProviders(
      <RightsIssuePanel availablePositions={[{ _id: { stockCode: 'COMI', broker: 'Thndr' } }]} />,
      {
        route: '/corporate-actions/wizard',
        user: { id: 'v1', username: 'viewer', role: 'viewer', canModify: false },
      }
    );

    await waitFor(() => {
      expect(screen.getByTestId('rights-issue-panel')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Record Rights Event/i })).not.toBeInTheDocument();
  });
});
