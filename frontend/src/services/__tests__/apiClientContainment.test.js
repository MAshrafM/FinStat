// frontend/src/services/__tests__/apiClientContainment.test.js
import apiClient from '../apiClient';

describe('Phase A2-1a Frontend 401 Deadlock & Auth Containment', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('token', 'expired-token');
    localStorage.setItem('fs-theme', 'dark');
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('rejects all queued 401 subscribers when /auth/refresh fails and dispatches app:auth-change', async () => {
    const authEvents = [];
    const onAuthChange = (e) => authEvents.push(e.detail);
    window.addEventListener('app:auth-change', onAuthChange);

    let resolveRefresh;
    global.fetch = jest.fn((url) => {
      if (String(url).includes('/auth/refresh')) {
        return new Promise((resolve) => {
          resolveRefresh = () =>
            resolve({
              ok: false,
              status: 401,
              headers: { get: () => 'application/json' },
              json: async () => ({ success: false, message: 'Refresh expired' }),
            });
        });
      }
      return Promise.resolve({
        ok: false,
        status: 401,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: false, message: 'Token expired' }),
      });
    });

    const p1 = apiClient.get('/api/trades', { suppressToast: true });
    const p2 = apiClient.get('/api/golds', { suppressToast: true });
    const p3 = apiClient.get('/api/budgets', { suppressToast: true });

    // Wait a tick so p1 enters refresh and p2/p3 queue as subscribers
    await new Promise((r) => setTimeout(r, 20));
    resolveRefresh();

    const settled = await Promise.allSettled([p1, p2, p3]);
    expect(settled.every((s) => s.status === 'rejected')).toBe(true);
    expect(settled[0].reason.isRefreshFailure).toBe(true);
    expect(settled[1].reason.isRefreshFailure).toBe(true);
    expect(settled[2].reason.isRefreshFailure).toBe(true);
    expect(authEvents.some((d) => d && d.user === null)).toBe(true);
    expect(localStorage.getItem('fs-theme')).toBe('dark');

    window.removeEventListener('app:auth-change', onAuthChange);
  });

  it('retries queued 401 subscribers with updated Authorization header when refresh succeeds', async () => {
    let tradeCalls = 0;
    let goldCalls = 0;
    global.fetch = jest.fn((url, init) => {
      const urlStr = String(url);
      if (urlStr.includes('/auth/refresh')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ success: true, token: 'fresh-token-123' }),
        });
      }
      if (urlStr.includes('/trades')) {
        tradeCalls += 1;
        if (tradeCalls === 1) {
          return Promise.resolve({
            ok: false,
            status: 401,
            headers: { get: () => 'application/json' },
            json: async () => ({ success: false }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ success: true, header: init.headers.Authorization }),
        });
      }
      if (urlStr.includes('/golds')) {
        goldCalls += 1;
        if (goldCalls === 1) {
          return Promise.resolve({
            ok: false,
            status: 401,
            headers: { get: () => 'application/json' },
            json: async () => ({ success: false }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ success: true, header: init.headers.Authorization }),
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${urlStr}`));
    });

    const [r1, r2] = await Promise.all([
      apiClient.get('/api/trades', { suppressToast: true }),
      apiClient.get('/api/golds', { suppressToast: true }),
    ]);

    expect(r1.header).toBe('Bearer fresh-token-123');
    expect(r2.header).toBe('Bearer fresh-token-123');
  });

  it('never triggers /auth/refresh when /auth/logout returns 401', async () => {
    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: false,
        status: 401,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: false, message: 'Unauthorized' }),
      })
    );

    await expect(apiClient.post('/api/auth/logout', {}, { suppressToast: true })).rejects.toThrow();
    const calledUrls = global.fetch.mock.calls.map(([u]) => String(u));
    expect(calledUrls.some((u) => u.includes('/auth/refresh'))).toBe(false);
  });
});
