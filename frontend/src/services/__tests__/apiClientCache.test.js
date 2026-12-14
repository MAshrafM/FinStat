// frontend/src/services/__tests__/apiClientCache.test.js
import apiClient, { clearApiCache, getApiCachePolicy } from '../apiClient';

const makeJsonResponse = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: {
    get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
  },
  json: async () => payload,
  text: async () => JSON.stringify(payload),
});

describe('Phase A3-1a (U5 / R1b-4 / T1b-3): apiClient Endpoint-Scoped Cache & Race Guards', () => {
  const origFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('token', 'tok-user-a-12345678');
    localStorage.setItem('user', JSON.stringify({ id: 'userA', role: 'manager' }));
    clearApiCache();
    global.fetch = jest.fn();
  });

  afterAll(() => {
    global.fetch = origFetch;
  });

  test('1. enforces allowlist-only 30s TTL for summary/analytics and 0s for transactional & unlisted routes', async () => {
    expect(getApiCachePolicy('/api/dashboard/summary').ttlMs).toBe(30000);
    expect(getApiCachePolicy('/api/portfolio/summary').ttlMs).toBe(30000);
    expect(getApiCachePolicy('/api/dashboard/summary?refresh=true').ttlMs).toBe(0);
    expect(getApiCachePolicy('/api/expenditures').ttlMs).toBe(0);
    expect(getApiCachePolicy('/api/bank-accounts').ttlMs).toBe(0);
    expect(getApiCachePolicy('/api/goals').ttlMs).toBe(0);

    // Transactional GET never serves from TTL cache
    global.fetch
      .mockResolvedValueOnce(makeJsonResponse({ balance: 1000 }))
      .mockResolvedValueOnce(makeJsonResponse({ balance: 1500 }));

    const r1 = await apiClient.get('/expenditures');
    const r2 = await apiClient.get('/expenditures');
    expect(r1.balance).toBe(1000);
    expect(r2.balance).toBe(1500);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test('2. isolates cached summary responses by tenant/user context', async () => {
    global.fetch
      .mockResolvedValueOnce(makeJsonResponse({ netWorth: 100000 }))
      .mockResolvedValueOnce(makeJsonResponse({ netWorth: 999999 }));

    const a1 = await apiClient.get('/dashboard/summary');
    const a2 = await apiClient.get('/dashboard/summary');
    expect(a1.netWorth).toBe(100000);
    expect(a2.netWorth).toBe(100000);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // Switch tenant/user -> must NOT hit userA's cache
    localStorage.setItem('token', 'tok-user-b-87654321');
    localStorage.setItem('user', JSON.stringify({ id: 'userB', role: 'manager' }));
    const b1 = await apiClient.get('/dashboard/summary');
    expect(b1.netWorth).toBe(999999);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test('3. closes post-mutation in-flight GET join race via mutationGeneration in dedupe key', async () => {
    let resolveFirstGet;
    global.fetch
      .mockImplementationOnce(
        () => new Promise((resolve) => { resolveFirstGet = resolve; })
      )
      .mockResolvedValueOnce(makeJsonResponse({ ok: true }))
      .mockResolvedValueOnce(makeJsonResponse({ balance: 2500 }));

    // Step 1: start balance GET at gen N
    const firstGet = apiClient.get('/expenditures');

    // Step 2: complete mutation (advances gen to N+1)
    await apiClient.post('/expenditures', { amount: 500 });

    // Step 3: start 2nd balance GET while 1st is still unresolved -> must hit network, NOT join 1st
    const secondGet = await apiClient.get('/expenditures');
    expect(secondGet.balance).toBe(2500);
    expect(global.fetch).toHaveBeenCalledTimes(3);

    // Resolve stale 1st GET cleanly
    resolveFirstGet(makeJsonResponse({ balance: 1000 }));
    const firstRes = await firstGet;
    expect(firstRes.balance).toBe(1000);
  });

  test('4. blocks late pre-mutation summary GET from poisoning post-mutation TTL cache', async () => {
    let resolvePreMutationSummary;
    global.fetch
      .mockImplementationOnce(
        () => new Promise((resolve) => { resolvePreMutationSummary = resolve; })
      )
      .mockResolvedValueOnce(makeJsonResponse({ ok: true }))
      .mockResolvedValueOnce(makeJsonResponse({ netWorth: 550000 }));

    // Start summary GET at gen N
    const staleSummaryPromise = apiClient.get('/dashboard/summary');

    // Mutation completes -> advances generation & invalidates cache
    await apiClient.post('/expenditures', { amount: 100 });

    // Pre-mutation summary arrives late -> must NOT populate TTL cache
    resolvePreMutationSummary(makeJsonResponse({ netWorth: 500000 }));
    await staleSummaryPromise;

    // Subsequent summary GET must fetch fresh post-mutation data from network
    const fresh = await apiClient.get('/dashboard/summary');
    expect(fresh.netWorth).toBe(550000);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  test('5. decouples caller AbortSignals so aborting 1 subscriber does not cancel sibling', async () => {
    let resolveShared;
    global.fetch.mockImplementationOnce(
      () => new Promise((resolve) => { resolveShared = resolve; })
    );

    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = apiClient.get('/dashboard/summary', { signal: c1.signal });
    const p2 = apiClient.get('/dashboard/summary', { signal: c2.signal });

    expect(global.fetch).toHaveBeenCalledTimes(1);

    c1.abort();
    await expect(p1).rejects.toMatchObject({ isAborted: true });

    resolveShared(makeJsonResponse({ netWorth: 777000 }));
    const r2 = await p2;
    expect(r2.netWorth).toBe(777000);
  });
});
