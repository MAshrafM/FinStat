// frontend/src/context/__tests__/PrivacyMode.test.js
jest.mock('react-router-dom', () => {
  return require('../../../node_modules/react-router/dist/development/index.js');
}, { virtual: true });

import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expectNoA11yViolations } from '../../../tests/a11y/expectNoA11yViolations';
import { ThemeProvider } from '../ThemeContext';
import Navbar from '../../components/Navbar';
import SettingsPage from '../../pages/profile/SettingsPage';
import { formatCurrency } from '../../utils/formatters';

jest.mock('../AuthContext', () => ({
  useCanModify: () => ({ canModify: true, isViewer: false }),
}));

const mockAddToast = jest.fn();
jest.mock('../ToastContext', () => ({
  useToast: () => ({ addToast: mockAddToast }),
}));

jest.mock('../../services/userService', () => ({
  getUserProfile: jest.fn().mockResolvedValue({ user: { costBasisMethod: 'average' } }),
  updateUserProfile: jest.fn().mockResolvedValue({ message: 'Saved' }),
}));

describe('FEAT2-003: Privacy Mode (ThemeContext + Navbar + SettingsPage)', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.fsPrivacy;
  });

  test('toggles data-fs-privacy & localStorage via Navbar and SettingsPage, syncs across tabs, passes a11y, and keeps formatCurrency pure', async () => {
    const { container } = render(
      <ThemeProvider>
        <MemoryRouter initialEntries={['/settings']}>
          <Navbar />
          <SettingsPage />
        </MemoryRouter>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('settings-privacy-toggle')).toBeInTheDocument();
    });

    const navBtn = screen.getByTestId('privacy-mode-toggle');
    const settingsBtn = screen.getByTestId('settings-privacy-toggle');

    expect(navBtn).toHaveAttribute('aria-pressed', 'false');
    expect(settingsBtn).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement.dataset.fsPrivacy).toBeUndefined();

    // Enable via Navbar eye toggle
    fireEvent.click(navBtn);
    expect(navBtn).toHaveAttribute('aria-pressed', 'true');
    expect(settingsBtn).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.dataset.fsPrivacy).toBe('true');
    expect(localStorage.getItem('fs-privacy-mode')).toBe('true');

    // Pure formatter guarantee (R7 / NFR3)
    expect(formatCurrency(5000)).toBe('EGP 5,000.00');

    // Disable via SettingsPage toggle
    fireEvent.click(screen.getByTestId('settings-privacy-toggle'));
    expect(navBtn).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement.dataset.fsPrivacy).toBeUndefined();
    expect(localStorage.getItem('fs-privacy-mode')).toBe('false');

    // Cross-tab storage sync
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'fs-privacy-mode', newValue: 'true' })
      );
    });
    expect(navBtn).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.dataset.fsPrivacy).toBe('true');

    await expectNoA11yViolations(container);
  });
});
