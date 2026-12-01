// frontend/src/pages/__tests__/LandingPage.2fa.test.js
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import LandingPage from '../LandingPage';
import { loginUser, login2FA } from '../../services/authService';
import { AuthProvider } from '../../context/AuthContext';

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

describe('LandingPage 2FA login transition', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  it('syncs AuthContext state and navigates to /dashboard without redirect loop after 2FA', async () => {
    loginUser.mockResolvedValueOnce({
      require2FA: true,
      tempToken: 'temp-2fa-token',
    });
    login2FA.mockResolvedValueOnce({
      token: 'jwt-2fa-token',
      user: { _id: 'u-1', username: 'admin_user', role: 'admin' },
    });

    render(
      <AuthProvider>
        <LandingPage />
      </AuthProvider>
    );

    fireEvent.change(screen.getByPlaceholderText('Username'), {
      target: { value: 'admin_user' },
    });
    fireEvent.change(screen.getByPlaceholderText('Password'), {
      target: { value: 'secret123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/000000/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText(/000000/i), {
      target: { value: '123456' },
    });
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
});
