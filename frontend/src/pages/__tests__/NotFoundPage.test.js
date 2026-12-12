// frontend/src/pages/__tests__/NotFoundPage.test.js
jest.mock('react-router-dom', () => {
  return require('../../../node_modules/react-router/dist/development/index.js');
}, { virtual: true });

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expectNoA11yViolations } from '../../../tests/a11y/expectNoA11yViolations';
import NotFoundPage from '../NotFoundPage';
import { useAuth } from '../../context/AuthContext';

jest.mock('../../context/AuthContext', () => ({
  useAuth: jest.fn(),
}));

describe('FEAT2-004: Themed NotFoundPage (404)', () => {
  test('renders Return to Dashboard CTA for authenticated users and passes a11y', async () => {
    useAuth.mockReturnValue({ token: 'valid-jwt' });

    const { container } = render(
      <MemoryRouter initialEntries={['/unknown/path']}>
        <NotFoundPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId('not-found-page')).toBeInTheDocument();
    expect(screen.getByText('/unknown/path')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /return to dashboard/i })).toHaveAttribute(
      'href',
      '/dashboard'
    );
    expect(screen.getByRole('button', { name: /go back/i })).toBeInTheDocument();

    await expectNoA11yViolations(container);
  });

  test('renders Go to Home CTA for unauthenticated visitors', () => {
    useAuth.mockReturnValue({ token: null });

    render(
      <MemoryRouter initialEntries={['/missing-page']}>
        <NotFoundPage />
      </MemoryRouter>
    );

    expect(screen.getByRole('link', { name: /go to home/i })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('link', { name: /return to dashboard/i })).not.toBeInTheDocument();
  });
});
