// frontend/src/test-utils/mockApiServer.js
/**
 * Zero-dependency fetch interceptor for frontend integration tests (AUDIT-V3 W2c R4b).
 * Exercises real `apiClient.js` (JSON parsing, 401 refresh, generation-keyed cache,
 * abort signals, and `app:toast` error taxonomy) without mocking `services/*`.
 */

function normalizePath(rawUrl) {
  try {
    const u = new URL(String(rawUrl), 'http://localhost');
    return { pathname: u.pathname, searchParams: u.searchParams, fullUrl: u.toString() };
  } catch {
    return { pathname: String(rawUrl), searchParams: new URLSearchParams(), fullUrl: String(rawUrl) };
  }
}

function buildFetchResponse({ status = 200, body = {}, headers = {} } = {}) {
  const headerMap = new Map(
    Object.entries({ 'content-type': 'application/json', ...headers }).map(([k, v]) => [
      k.toLowerCase(),
      String(v),
    ])
  );
  const serialized = typeof body === 'string' ? body : JSON.stringify(body);
  const res = {
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 200 && status < 300 ? 'OK' : 'Error',
    headers: {
      get: (name) => headerMap.get(String(name).toLowerCase()) || null,
    },
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => serialized,
    clone: () => buildFetchResponse({ status, body, headers }),
  };
  return res;
}

export function createMockApiServer() {
  const originalFetch = global.fetch;
  let handlers = [];
  let requests = [];
  let fallbackHandler = () => ({ status: 200, body: { success: true, data: [] } });

  const matches = (pattern, pathname, fullUrl) => {
    if (pattern instanceof RegExp) return pattern.test(pathname) || pattern.test(fullUrl);
    return pathname === pattern || pathname.endsWith(pattern);
  };

  const mockFetch = jest.fn(async (rawUrl, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase();
    const { pathname, searchParams, fullUrl } = normalizePath(rawUrl);
    let parsedBody = null;
    if (options.body) {
      try {
        parsedBody = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
      } catch {
        parsedBody = options.body;
      }
    }

    const reqRecord = {
      method,
      url: String(rawUrl),
      pathname,
      searchParams,
      headers: options.headers || {},
      body: parsedBody,
    };
    requests.push(reqRecord);

    // Match handlers in registration order (FIFO) so sequential `once` responses work naturally
    for (let i = 0; i < handlers.length; i += 1) {
      const h = handlers[i];
      if ((h.method === '*' || h.method === method) && matches(h.pattern, pathname, fullUrl)) {
        if (h.once) handlers.splice(i, 1);
        const result = typeof h.resolver === 'function' ? await h.resolver(reqRecord) : h.resolver;
        if (result instanceof Error) throw result;
        return buildFetchResponse(result);
      }
    }

    const fallback = await fallbackHandler(reqRecord);
    if (fallback instanceof Error) throw fallback;
    return buildFetchResponse(fallback);
  });

  global.fetch = mockFetch;

  const register = (method, pattern, resolver, { once = false } = {}) => {
    handlers.push({ method: method.toUpperCase(), pattern, resolver, once });
  };

  return {
    get: (pattern, resolver, opts) => register('GET', pattern, resolver, opts),
    post: (pattern, resolver, opts) => register('POST', pattern, resolver, opts),
    put: (pattern, resolver, opts) => register('PUT', pattern, resolver, opts),
    patch: (pattern, resolver, opts) => register('PATCH', pattern, resolver, opts),
    delete: (pattern, resolver, opts) => register('DELETE', pattern, resolver, opts),
    any: (pattern, resolver, opts) => register('*', pattern, resolver, opts),
    setFallback: (fn) => {
      fallbackHandler = fn;
    },
    getRequests: () => [...requests],
    getFetchMock: () => mockFetch,
    reset: () => {
      handlers = [];
      requests = [];
      mockFetch.mockClear();
    },
    restore: () => {
      handlers = [];
      requests = [];
      global.fetch = originalFetch;
    },
  };
}

export default createMockApiServer;
