// frontend/src/context/__tests__/ConnectionContext.test.js
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ConnectionProvider } from '../ConnectionContext';
import ConnectionStatusBanner from '../../components/common/ConnectionStatusBanner';

describe('Phase A2-5a: ConnectionContext & ConnectionStatusBanner (T4)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    global.fetch = jest.fn();
    window.fetch = global.fetch;
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('renders null while online, shows offline banner on app:connection-degraded, probes /api/health, and shows restored notice for outages >= 2s', async () => {
    render(
      <ConnectionProvider>
        <ConnectionStatusBanner />
      </ConnectionProvider>
    );

    // Hidden while online
    expect(screen.queryByTestId('connection-status-banner')).not.toBeInTheDocument();

    // Trigger degraded state
    act(() => {
      window.dispatchEvent(new CustomEvent('app:connection-degraded', { detail: { reason: 'network' } }));
    });

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText(/Unable to reach FinStat server/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry Now/i })).toBeInTheDocument();

    // Advance 3s to trigger first automatic /api/health probe (resolves 200)
    global.fetch.mockResolvedValueOnce({ ok: true, status: 200 });
    await act(async () => {
      jest.advanceTimersByTime(3000);
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/health$/),
      expect.objectContaining({ method: 'GET', cache: 'no-store' })
    );

    // Outage lasted >= 2s, so "Connection restored" banner appears for 3s then auto-dismisses
    expect(screen.getByText(/Connection restored/i)).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(screen.queryByTestId('connection-status-banner')).not.toBeInTheDocument();
  });

  test('suppresses Connection restored flash when blip lasts < 2s and supports manual Retry Now', async () => {
    render(
      <ConnectionProvider>
        <ConnectionStatusBanner />
      </ConnectionProvider>
    );

    act(() => {
      window.dispatchEvent(new CustomEvent('app:connection-degraded'));
    });
    expect(screen.getByTestId('connection-status-banner')).toBeInTheDocument();

    // Manual Retry Now succeeds after only 500ms (< 2s)
    global.fetch.mockResolvedValueOnce({ ok: true, status: 200 });
    act(() => {
      jest.advanceTimersByTime(500);
    });
    fireEvent.click(screen.getByRole('button', { name: /Retry Now/i }));
    await act(async () => {
      await Promise.resolve();
    });

    // Banner disappears silently without "Connection restored" flash
    expect(screen.queryByTestId('connection-status-banner')).not.toBeInTheDocument();
  });
});
