// frontend/src/pages/__tests__/LandingPage.2fa.test.js
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import LandingPage from '../LandingPage';
import { loginUser, login2FA } from '../../services/authService';
import { AuthProvider } from '../../context/AuthContext';

expect.extend(toHaveNoViolations);

const mockNavigate = jest.fn();

jest.mock(
  'react-router-dom',
  () => ({
    useNavigate: () => mockNavigate,
  }),
  { virtual: true }
);

jest.mock('../../services/authService', () => ({
  loginUser: jest.fn(),
  login2FA: jest.fn(),
  logoutUser: jest.fn(),
}));

describe('Phase 11A: LandingPage login, 2FA, theme gate & accessibility', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    delete document.documentElement.dataset.fsTheme;
  });

  it('applies data-fs-theme="dark" on mount and clears it on unmount', () => {
    const { unmount } = render(
      <AuthProvider>
        <LandingPage />
      </AuthProvider>
    );

    expect(document.documentElement.dataset.fsTheme).toBe('dark');
    unmount();
    expect(document.documentElement.dataset.fsTheme).toBeUndefined();
  });

  it('completes standard login, updates AuthContext, and navigates to /dashboard', async () => {
    loginUser.mockResolvedValueOnce({
      token: 'jwt-standard-token',
      user: { _id: 'u-1', username: 'admin_user', role: 'admin' },
    });

    render(
      <AuthProvider>
        <LandingPage />
      </AuthProvider>
    );

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'admin_user' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true });
    });
    expect(localStorage.getItem('token')).toBe('jwt-standard-token');
  });

  it('shows accessible error alert on invalid credentials and toggles password visibility', async () => {
    loginUser.mockRejectedValueOnce(new Error('Invalid username or password'));

    render(
      <AuthProvider>
        <LandingPage />
      </AuthProvider>
    );

    const passwordInput = screen.getByLabelText('Password');
    expect(passwordInput).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: /Toggle password visibility/i }));
    expect(passwordInput).toHaveAttribute('type', 'text');

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'wrong' } });
    fireEvent.change(passwordInput, { target: { value: 'wrongpass' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Invalid username or password/i);
  });

  it('syncs AuthContext state and navigates to /dashboard without redirect loop after 2FA', async () => {
    loginUser.mockResolvedValueOnce({
      require2FA: true,
      tempToken: 'temp-2fa-token',
    });
    login2FA
      .mockRejectedValueOnce(new Error('Invalid 2FA code'))
      .mockResolvedValueOnce({
        token: 'jwt-2fa-token',
        user: { _id: 'u-1', username: 'admin_user', role: 'admin' },
      });

    const { container } = render(
      <AuthProvider>
        <LandingPage />
      </AuthProvider>
    );

    expect(await axe(container)).toHaveNoViolations();

    fireEvent.change(screen.getByPlaceholderText('Username'), {
      target: { value: 'admin_user' },
    });
    fireEvent.change(screen.getByPlaceholderText('Password'), {
      target: { value: 'secret123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(screen.getByPlaceholderText('000000')).toBeInTheDocument();
    });

    expect(await axe(container)).toHaveNoViolations();

    // Invalid 2FA code error
    fireEvent.change(screen.getByPlaceholderText('000000'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Invalid 2FA code/i);

    // Valid 2FA code success
    fireEvent.change(screen.getByPlaceholderText('000000'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true });
    });

    expect(localStorage.getItem('token')).toBe('jwt-2fa-token');
    expect(JSON.parse(localStorage.getItem('user'))).toEqual({
      _id: 'u-1',
      username: 'admin_user',
      role: 'admin',
    });
  });

  it('supports switching to backup code mode and navigating back to login', async () => {
    loginUser.mockResolvedValueOnce({
      require2FA: true,
      tempToken: 'temp-2fa-token',
    });

    render(
      <AuthProvider>
        <LandingPage />
      </AuthProvider>
    );

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'admin_user' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(screen.getByPlaceholderText('000000')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Use Backup Code/i }));
    expect(screen.getByPlaceholderText('XXXXXXXX')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Back/i }));
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
  });
});
