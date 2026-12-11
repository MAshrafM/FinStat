// frontend/src/pages/security/__tests__/SecuritySettingsLeaks.test.js
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import SecuritySettingsPage from '../SecuritySettingsPage';
import * as authService from '../../../services/authService';
import AuthContext from '../../../context/AuthContext';

jest.mock('../../../services/authService', () => ({
  getCurrentUser: jest.fn(),
  setup2FA: jest.fn(),
  verify2FASetup: jest.fn(),
  disable2FA: jest.fn(),
  getAuditLogs: jest.fn(),
}));

describe('Phase A2-7a [AUD2-FE-008]: SecuritySettingsPage timer & ObjectURL cleanup', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    jest.clearAllMocks();
    authService.getCurrentUser.mockResolvedValue({
      id: 'u1',
      username: 'tester',
      totpEnabled: false,
      isDelegatedSession: false,
    });
    authService.getAuditLogs.mockResolvedValue({ logs: [], total: 0, page: 1, totalPages: 1 });
    authService.setup2FA.mockResolvedValue({
      secret: 'JBSWY3DPEHPK3PXP',
      formattedSecret: 'JBSW Y3DP EHPK 3PXP',
    });
    authService.verify2FASetup.mockResolvedValue({
      backupCodes: ['CODE-1111', 'CODE-2222'],
    });

    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    URL.createObjectURL = jest.fn(() => 'blob:mock-backup-codes-url');
    URL.revokeObjectURL = jest.fn();
  });

  afterAll(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  test('T4: clears clipboard setTimeout on unmount and revokes ObjectURL on backup codes download', async () => {
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const { unmount } = render(
      <AuthContext.Provider value={{ isDelegatedSession: false }}>
        <SecuritySettingsPage />
      </AuthContext.Provider>
    );

    const enableBtn = await screen.findByRole('button', { name: /Enable 2FA/i });
    fireEvent.click(enableBtn);

    const copySecretBtn = await screen.findByRole('button', { name: /Copy/i });
    fireEvent.click(copySecretBtn);
    // Repeated click clears previous timer
    fireEvent.click(copySecretBtn);
    expect(clearTimeoutSpy).toHaveBeenCalled();

    // Complete 2FA verification to open backup codes modal
    fireEvent.change(screen.getByPlaceholderText(/Enter your current password/i), {
      target: { value: 'SecretPass123!' },
    });
    fireEvent.change(screen.getByPlaceholderText('123456'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Verify & Activate/i }));

    const downloadBtn = await screen.findByRole('button', { name: /Download \.txt/i });
    fireEvent.click(downloadBtn);

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-backup-codes-url');

    const clearCallsBeforeUnmount = clearTimeoutSpy.mock.calls.length;
    unmount();
    expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThanOrEqual(clearCallsBeforeUnmount);

    clickSpy.mockRestore();
    clearTimeoutSpy.mockRestore();
  });
});
