// frontend/src/components/__tests__/ProtectedRoute.test.js
jest.mock('react-router-dom', () => {
  return require('../../../node_modules/react-router/dist/development/index.js');
}, { virtual: true });

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ProtectedRoute from '../ProtectedRoute';
import { AuthProvider } from '../../context/AuthContext';

// Mock heavy sub-components to test ProtectedRoute in isolation
jest.mock('../Navbar', () => () => <nav data-testid="mock-navbar">Navbar</nav>);
jest.mock('../Sidebar', () => () => <aside data-testid="mock-sidebar">Sidebar</aside>);
jest.mock('../common/ViewOnlyBanner', () => () => <div data-testid="mock-view-only-banner">Banner</div>);
jest.mock('../../services/authService', () => ({
  logoutUser: jest.fn().mockResolvedValue({ success: true }),
}));

describe('Phase 12A: ProtectedRoute & Unconditional .fs-page Shell', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  const renderProtectedRoute = (initialRoute = '/dashboard') => {
    localStorage.setItem('token', 'mock-token');
    localStorage.setItem('user', JSON.stringify({ id: 'u1', username: 'testuser', role: 'admin' }));

    return render(
      <MemoryRouter initialEntries={[initialRoute]}>
        <AuthProvider>
          <Routes>
            <Route element={<ProtectedRoute />}>
              <Route path="/dashboard" element={<div data-testid="dashboard-content">Dashboard View</div>} />
              <Route path="/portfolio" element={<div data-testid="portfolio-content">Portfolio View</div>} />
              <Route path="/test-themed" element={<div data-testid="themed-content">Themed View</div>} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );
  };

  test('1. renders accessible skip link matching WCAG 2.4.1 targeting #main-content with tabIndex={-1}', () => {
    renderProtectedRoute('/dashboard');

    const skipLink = screen.getByText('Skip to main content');
    expect(skipLink).toBeInTheDocument();
    expect(skipLink).toHaveAttribute('href', '#main-content');
    expect(skipLink).toHaveClass('fs-skip-link');

    const mainContent = document.getElementById('main-content');
    expect(mainContent).toBeInTheDocument();
    expect(mainContent).toHaveAttribute('tabIndex', '-1');
    expect(mainContent).toHaveClass('main-content');
    expect(mainContent).toHaveClass('fs-page');
  });

  test('2. applies fs-page unconditionally across all protected routes after Phase 12A', () => {
    renderProtectedRoute('/test-themed');

    const mainContent = document.getElementById('main-content');
    expect(mainContent).toHaveClass('fs-page');
  });

  test('3. sets full-bleed class alongside fs-page on /portfolio route', () => {
    renderProtectedRoute('/portfolio');

    const mainContent = document.getElementById('main-content');
    expect(mainContent).toHaveClass('full-bleed');
    expect(mainContent).toHaveClass('fs-page');
  });
});
