// frontend/src/components/common/__tests__/ErrorBoundary.test.js
import React from 'react';
import { render, screen } from '@testing-library/react';
import ErrorBoundary, { isChunkLoadError } from '../ErrorBoundary';

const Thrower = ({ errorToThrow }) => {
  if (errorToThrow) {
    throw errorToThrow;
  }
  return <div data-testid="healthy-child">Healthy Page</div>;
};

describe('Phase A2-5a: Route-Level ErrorBoundary & ChunkLoadError Recovery (T5)', () => {
  let consoleErrorSpy;

  beforeEach(() => {
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  test('detects ChunkLoadError and renders update-available recovery copy', () => {
    const chunkErr = Object.assign(new Error('Loading chunk 42 failed.'), {
      name: 'ChunkLoadError',
    });
    expect(isChunkLoadError(chunkErr)).toBe(true);

    render(
      <ErrorBoundary resetKey="/trades" variant="route">
        <Thrower errorToThrow={chunkErr} />
      </ErrorBoundary>
    );

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(/App update available/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reload Page/i })).toBeInTheDocument();
  });

  test('resets error state automatically when resetKey changes (route navigation)', () => {
    const runtimeErr = new Error('Widget render crash');
    const { rerender } = render(
      <ErrorBoundary resetKey="/portfolio" variant="route">
        <Thrower errorToThrow={runtimeErr} />
      </ErrorBoundary>
    );

    expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try Again/i })).toBeInTheDocument();

    // Simulate navigating to a new pathname
    rerender(
      <ErrorBoundary resetKey="/dashboard" variant="route">
        <Thrower errorToThrow={null} />
      </ErrorBoundary>
    );

    expect(screen.getByTestId('healthy-child')).toBeInTheDocument();
  });
});
