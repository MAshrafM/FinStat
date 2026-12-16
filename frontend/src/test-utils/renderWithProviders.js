// frontend/src/test-utils/renderWithProviders.js
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ThemeProvider } from '../context/ThemeContext';
import { clearApiCache } from '../services/apiClient';

/**
 * Renders a component wrapped in real MemoryRouter, ThemeProvider, and AuthProvider
 * with an `app:toast` capture array for asserting real `apiClient.js` toast dispatches
 * (AUDIT-V3 W2c R4b).
 */
export function renderWithProviders(
  ui,
  {
    route = '/dashboard',
    user = { id: 'u-test-1', username: 'test_manager', role: 'manager', canModify: true },
    token = 'test-jwt-token-w2c',
    authenticated = true,
    ...renderOptions
  } = {}
) {
  clearApiCache();
  localStorage.clear();

  if (authenticated) {
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(user));
  }

  const toasts = [];
  const toastListener = (event) => {
    if (event?.detail) {
      toasts.push(event.detail);
    }
  };
  window.addEventListener('app:toast', toastListener);

  const Wrapper = ({ children }) => (
    <MemoryRouter initialEntries={[route]}>
      <ThemeProvider>
        <AuthProvider>{children}</AuthProvider>
      </ThemeProvider>
    </MemoryRouter>
  );

  const result = render(ui, { wrapper: Wrapper, ...renderOptions });

  const originalUnmount = result.unmount;
  result.unmount = () => {
    window.removeEventListener('app:toast', toastListener);
    return originalUnmount();
  };

  return {
    ...result,
    toasts,
    cleanupToasts: () => window.removeEventListener('app:toast', toastListener),
  };
}

export default renderWithProviders;
