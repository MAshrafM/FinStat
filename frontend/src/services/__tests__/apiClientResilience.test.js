// frontend/src/services/__tests__/apiClientResilience.test.js
import apiClient, { apiRequest, ApiError } from '../apiClient';
import { shouldShowErrorToast, isAbortedError } from '../../utils/errorHelpers';

describe('Phase A2-5a: apiClient Resilience, AbortController, Taxonomy & Toast Policy', () => {
  let toastEvents;
  let degradedEvents;
  let restoredEvents;
  const onToast = (e) => toastEvents.push(e.detail);
  const onDegraded = (e) => degradedEvents.push(e.detail);
  const onRestored = (e) => restoredEvents.push(e.detail);

  beforeEach(() => {
    toastEvents = [];
    degradedEvents = [];
    restoredEvents = [];
    window.addEventListener('app:toast', onToast);
    window.addEventListener('app:connection-degraded', onDegraded);
    window.addEventListener('app:connection-restored', onRestored);
    global.fetch = jest.fn();
  });

  afterEach(() => {
    window.removeEventListener('app:toast', onToast);
    window.removeEventListener('app:connection-degraded', onDegraded);
    window.removeEventListener('app:connection-restored', onRestored);
    jest.restoreAllMocks();
  });

  test('T2a: pre-aborted caller signal rejects immediately without calling fetch or emitting toasts', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(apiClient.get('/trades', { signal: controller.signal })).rejects.toMatchObject({
      isAborted: true,
      category: 'aborted',
      toastShown: false,
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(toastEvents).toHaveLength(0);
  });

  test('T2b: mid-flight caller abort throws silent aborted ApiError; non-aborted signal still enforces timeout (408)', async () => {
    const callerController = new AbortController();
    global.fetch.mockImplementation((_url, { signal }) => {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const err = new Error('The user aborted a request.');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });

    const p1 = apiClient.get('/trades', { signal: callerController.signal, timeout: 5000 });
    callerController.abort();

    let caught1;
    try {
      await p1;
    } catch (e) {
      caught1 = e;
    }
    expect(caught1).toBeInstanceOf(ApiError);
    expect(isAbortedError(caught1)).toBe(true);
    expect(shouldShowErrorToast(caught1)).toBe(false);
    expect(toastEvents).toHaveLength(0);

    // Non-aborted caller signal must NOT disable internal timeout
    const liveCallerController = new AbortController();
    let caught2;
    try {
      await apiClient.get('/trades', { signal: liveCallerController.signal, timeout: 30 });
    } catch (e) {
      caught2 = e;
    }
    expect(caught2).toBeInstanceOf(ApiError);
    expect(caught2.status).toBe(408);
    expect(caught2.category).toBe('timeout');
    expect(caught2.isTimeout).toBe(true);
  });

  test('T3: 5 concurrent network failures emit 0 toasts & dispatch connection-degraded; validation errors emit 0 auto-toasts; write timeout warns to check log; server 500 sets toastShown=true', async () => {
    // (a) 5 concurrent network failures
    global.fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    const networkPromises = Array.from({ length: 5 }, () =>
      apiClient.get('/dashboard/summary').catch((e) => e)
    );
    const networkErrors = await Promise.all(networkPromises);
    expect(networkErrors.every((e) => e.category === 'network' && e.status === 0)).toBe(true);
    expect(toastEvents).toHaveLength(0);
    expect(degradedEvents.length).toBeGreaterThanOrEqual(1);

    // (b) 400 validation error with errors[] emits 0 auto-toasts
    global.fetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      headers: { get: (k) => (k === 'content-type' ? 'application/json' : null) },
      json: async () => ({
        success: false,
        message: 'Validation failed',
        errors: [{ field: 'amount', message: 'Amount must be positive' }],
      }),
    });
    let valErr;
    try {
      await apiClient.post('/trades', { amount: -1 });
    } catch (e) {
      valErr = e;
    }
    expect(valErr.category).toBe('validation');
    expect(valErr.toastShown).toBe(false);
    expect(toastEvents).toHaveLength(0);

    // (c) POST timeout warns user to check log before retrying
    global.fetch.mockImplementationOnce((_url, { signal }) => {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });
    let writeTimeoutErr;
    try {
      await apiClient.post('/trades', { stockCode: 'COMI' }, { timeout: 25 });
    } catch (e) {
      writeTimeoutErr = e;
    }
    expect(writeTimeoutErr.category).toBe('timeout');
    expect(writeTimeoutErr.message).toMatch(/check your log before retrying/i);

    // (d) 500 server error captures requestId & sets toastShown=true so callers don't double-toast
    toastEvents = [];
    global.fetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      headers: {
        get: (k) => {
          if (k === 'content-type') return 'application/json';
          if (k === 'x-request-id') return 'req-abc-123';
          return null;
        },
      },
      json: async () => ({ success: false, message: 'Internal Server Error' }),
    });
    let serverErr;
    try {
      await apiRequest('/api/trades', { method: 'POST', body: {} });
    } catch (e) {
      serverErr = e;
    }
    expect(serverErr.category).toBe('server');
    expect(serverErr.requestId).toBe('req-abc-123');
    expect(serverErr.toastShown).toBe(true);
    expect(toastEvents).toHaveLength(1);
    expect(shouldShowErrorToast(serverErr)).toBe(false);
  });

  test('T6: GET retries once on 503 and succeeds; POST never auto-retries on 503', async () => {
    // GET: 503 -> 200
    global.fetch
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: false, message: 'Temporarily unavailable' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ items: [1, 2, 3] }),
      });

    const getRes = await apiClient.get('/items');
    expect(getRes).toEqual({ items: [1, 2, 3] });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(restoredEvents.length).toBeGreaterThanOrEqual(1);

    // POST: 503 -> fails immediately with 1 call (zero auto-retry)
    global.fetch.mockClear();
    global.fetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      headers: { get: () => 'application/json' },
      json: async () => ({ success: false, message: 'Temporarily unavailable' }),
    });

    await expect(apiClient.post('/trades', { stockCode: 'COMI' })).rejects.toMatchObject({
      status: 503,
      category: 'server',
    });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
