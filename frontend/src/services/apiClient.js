// frontend/src/services/apiClient.js
import { extractApiError, clearStaleToken } from '../utils/errorHelpers';
import { BASE_API_URL } from '../config/api';

/**
 * Classifies an API failure into FinStat's canonical error taxonomy (Phase A2-5a).
 *
 * @param {number} status
 * @param {any} data
 * @param {{ isNetworkError?: boolean, isTimeout?: boolean, isAborted?: boolean }} [flags]
 * @returns {'validation'|'business'|'auth'|'server'|'network'|'timeout'|'aborted'}
 */
export const classifyErrorCategory = (
  status,
  data,
  { isNetworkError = false, isTimeout = false, isAborted = false } = {}
) => {
  if (isAborted) return 'aborted';
  if (isTimeout || status === 408) return 'timeout';
  if (isNetworkError || status === 0) return 'network';
  if (status === 401 || status === 403) return 'auth';
  if ((status === 400 || status === 422) && Array.isArray(data?.errors) && data.errors.length > 0) {
    return 'validation';
  }
  if (status >= 400 && status < 500) return 'business';
  return 'server';
};

/**
 * Custom error class representing structured API failures.
 */
export class ApiError extends Error {
  constructor(message, status = 500, data = null, isNetworkError = false, meta = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    this.response = { status, data };
    this.isNetworkError = isNetworkError;
    this.isAborted = Boolean(meta.isAborted);
    this.isTimeout = Boolean(meta.isTimeout || status === 408);
    this.category =
      meta.category ||
      classifyErrorCategory(status, data, {
        isNetworkError,
        isTimeout: this.isTimeout,
        isAborted: this.isAborted,
      });
    this.requestId = meta.requestId || data?.requestId || null;
    this.toastShown = Boolean(meta.toastShown);
  }
}

/**
 * Dispatches a global toast notification event.
 *
 * @param {string} message - Toast text
 * @param {'error'|'success'|'warning'|'info'} type - Toast type
 */
export const dispatchToast = (message, type = 'error') => {
  if (typeof window !== 'undefined') {
    if (window.dispatchEvent) {
      window.dispatchEvent(
        new CustomEvent('app:toast', {
          detail: { message, type },
        })
      );
      return;
    }
    if (typeof window.__showToast === 'function') {
      try {
        window.__showToast(message, type);
      } catch (_e) {
        // Ignore fallback errors
      }
    }
  }
};

let isConnectionDegraded = false;

const dispatchConnectionEvent = (eventName, detail = {}) => {
  if (eventName === 'app:connection-degraded') {
    isConnectionDegraded = true;
  } else if (eventName === 'app:connection-restored') {
    if (!isConnectionDegraded) return;
    isConnectionDegraded = false;
  }
  if (typeof window !== 'undefined' && window.dispatchEvent) {
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  }
};

const AUTH_ENDPOINT_REGEX =
  /\/auth\/(login|register|refresh|logout|verify-2fa|forgot-password|reset-password)(\/|\?|$)/i;

const TRANSIENT_GET_RETRY_STATUSES = new Set([502, 503, 504]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let isRefreshing = false;
let refreshSubscribers = [];

const REFRESH_TIMEOUT_MS = 10000;

const subscribeTokenRefresh = (resolve, reject) => {
  refreshSubscribers.push({ resolve, reject });
};

const onTokenRefreshed = (newToken) => {
  const subscribers = refreshSubscribers;
  refreshSubscribers = [];
  subscribers.forEach(({ resolve }) => resolve(newToken));
};

const onTokenRefreshFailed = (error) => {
  const subscribers = refreshSubscribers;
  refreshSubscribers = [];
  subscribers.forEach(({ reject }) => reject(error));
};

/**
 * Calls /api/auth/refresh without Authorization headers to obtain a new access token.
 * Enforces a 10-second AbortController timeout with guaranteed timer cleanup.
 */
const refreshAccessToken = async () => {
  const refreshUrl = `${BASE_API_URL}/auth/refresh`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller
    ? setTimeout(() => {
        controller.abort();
      }, REFRESH_TIMEOUT_MS)
    : null;

  try {
    const response = await fetch(refreshUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include', // sends HTTP-only refreshToken cookie
      signal: controller ? controller.signal : undefined,
    });

    if (!response.ok) {
      throw new Error('Refresh failed');
    }

    const data = await response.json();
    if (data.token) {
      localStorage.setItem('token', data.token);
      if (data.user) {
        localStorage.setItem('user', JSON.stringify(data.user));
        if (typeof window !== 'undefined' && window.dispatchEvent) {
          window.dispatchEvent(new CustomEvent('app:auth-change', { detail: { user: data.user } }));
        }
      }
      return data.token;
    }
    throw new Error('No token returned from refresh');
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
};

/**
 * Core API request handler with caller AbortSignal composition, timeout,
 * auth 401 single-flight refresh, safe GET-only transient retry, error taxonomy,
 * connection status signaling, and single-responsibility toast policy.
 */
export const apiRequest = async (url, options = {}) => {
  const {
    method = 'GET',
    headers = {},
    body,
    timeout = 30000,
    suppressToast = false,
    signal: callerSignal,
    retry = true,
    responseType = 'json',
    _retry = false,
    _getRetryCount = 0,
    ...restOptions
  } = options;

  // Immediate check for already-aborted caller signal (prevents issuing fetch)
  if (callerSignal && callerSignal.aborted) {
    throw new ApiError('Request was cancelled', 0, null, false, {
      category: 'aborted',
      isAborted: true,
      toastShown: false,
    });
  }

  const normalizedMethod = String(method || 'GET').toUpperCase();
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;

  const finalHeaders = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { 'x-auth-token': token } : {}),
    ...headers,
  };

  let targetUrl = url;
  if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
    if (targetUrl.startsWith('/api/')) {
      targetUrl = `${BASE_API_URL}${targetUrl.slice(4)}`;
    } else if (targetUrl.startsWith('/')) {
      targetUrl = `${BASE_API_URL}${targetUrl}`;
    } else {
      targetUrl = `${BASE_API_URL}/${targetUrl}`;
    }
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  let abortedByCaller = false;

  const onCallerAbort = () => {
    abortedByCaller = true;
    if (controller) controller.abort();
  };

  if (callerSignal && typeof callerSignal.addEventListener === 'function') {
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const timeoutId = controller
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeout)
    : null;

  const cleanupSignals = () => {
    if (timeoutId) clearTimeout(timeoutId);
    if (callerSignal && typeof callerSignal.removeEventListener === 'function') {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  };

  try {
    const requestBody =
      body === undefined
        ? undefined
        : isFormData || typeof body === 'string'
        ? body
        : JSON.stringify(body);

    const response = await fetch(targetUrl, {
      ...restOptions,
      method: normalizedMethod,
      headers: finalHeaders,
      body: requestBody,
      credentials: 'include',
      signal: controller ? controller.signal : undefined,
    });

    cleanupSignals();

    // Safe single auto-retry (with jitter) for idempotent GET requests on transient 502/503/504
    if (
      normalizedMethod === 'GET' &&
      retry !== false &&
      _getRetryCount < 1 &&
      TRANSIENT_GET_RETRY_STATUSES.has(response.status)
    ) {
      const jitterMs =
        process.env.NODE_ENV === 'test' ? 10 : 200 + Math.floor(Math.random() * 200);
      await sleep(jitterMs);
      return apiRequest(url, {
        ...options,
        _getRetryCount: _getRetryCount + 1,
      });
    }

    const requestId = response.headers?.get?.('x-request-id') || null;

    // Handle 204 No Content
    if (response.status === 204) {
      dispatchConnectionEvent('app:connection-restored');
      return { success: true };
    }

    // Handle binary blob downloads (e.g., backup export) while keeping 401/error handling intact
    if (response.ok && responseType === 'blob') {
      dispatchConnectionEvent('app:connection-restored');
      const blob = await response.blob();
      return { blob, response };
    }

    let data;
    const contentType = response.headers?.get?.('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await response.json();
    } else {
      const text = await response.text();
      try {
        data = JSON.parse(text);
      } catch {
        data = { message: text };
      }
    }

    // Match against normalized targetUrl so relative/absolute auth paths are handled uniformly
    const isAuthEndpoint = AUTH_ENDPOINT_REGEX.test(targetUrl);

    if (response.status === 401 && !isAuthEndpoint && !_retry) {
      if (!isRefreshing) {
        isRefreshing = true;
        try {
          const newToken = await refreshAccessToken();
          isRefreshing = false;
          onTokenRefreshed(newToken);
          return apiRequest(url, {
            ...options,
            _retry: true,
            headers: {
              ...headers,
              'x-auth-token': newToken,
              Authorization: `Bearer ${newToken}`,
            },
          });
        } catch (_refreshErr) {
          isRefreshing = false;
          const userFriendlyMessage = 'Your session has expired. Please log in again.';
          const emittedToast = !suppressToast;
          const refreshError = Object.assign(
            new ApiError(userFriendlyMessage, 401, data, false, {
              category: 'auth',
              requestId,
              toastShown: emittedToast,
            }),
            { isRefreshFailure: true }
          );
          onTokenRefreshFailed(refreshError);
          clearStaleToken();
          if (typeof window !== 'undefined' && window.dispatchEvent) {
            window.dispatchEvent(new CustomEvent('app:auth-change', { detail: { user: null } }));
          }
          if (emittedToast) {
            dispatchToast(userFriendlyMessage, 'warning');
          }
          if (
            typeof window !== 'undefined' &&
            window.location.pathname !== '/' &&
            window.location.pathname !== '/login'
          ) {
            const currentUrl = window.location.pathname + window.location.search;
            setTimeout(() => {
              window.location.href = `/?redirect=${encodeURIComponent(currentUrl)}`;
            }, 1000);
          }
          throw refreshError;
        } finally {
          isRefreshing = false;
        }
      } else {
        return new Promise((resolve, reject) => {
          subscribeTokenRefresh(
            (newToken) => {
              apiRequest(url, {
                ...options,
                _retry: true,
                headers: {
                  ...headers,
                  'x-auth-token': newToken,
                  Authorization: `Bearer ${newToken}`,
                },
              })
                .then(resolve)
                .catch(reject);
            },
            (refreshError) => {
              reject(refreshError);
            }
          );
        });
      }
    }

    // Check for HTTP error status or explicit success: false payload
    if (!response.ok || (data && data.success === false)) {
      const status = response.status || 400;
      let userFriendlyMessage = extractApiError({ response: { status, data } });

      if (status === 401 && !isAuthEndpoint) {
        clearStaleToken();
        userFriendlyMessage = 'Your session has expired. Please log in again.';
      }

      const category = classifyErrorCategory(status, data);
      // Validation errors are rendered inline by forms — never auto-toasted
      const shouldToast = !suppressToast && category !== 'validation';

      if (shouldToast) {
        dispatchToast(userFriendlyMessage, status === 401 ? 'warning' : 'error');
      }

      throw new ApiError(userFriendlyMessage, status, data, false, {
        category,
        requestId,
        toastShown: shouldToast,
      });
    }

    dispatchConnectionEvent('app:connection-restored');
    return data;
  } catch (error) {
    cleanupSignals();

    if (error instanceof ApiError) {
      throw error;
    }

    // Caller-initiated abort: silent cancellation, zero toast
    if (abortedByCaller || (callerSignal && callerSignal.aborted)) {
      throw new ApiError('Request was cancelled', 0, null, false, {
        category: 'aborted',
        isAborted: true,
        toastShown: false,
      });
    }

    // Internal timeout (or unattributed AbortError when no callerSignal was supplied) vs network outage
    const isTimeout =
      timedOut ||
      error.name === 'TimeoutError' ||
      (error.name === 'AbortError' && !callerSignal);
    if (isTimeout) {
      const isWriteMethod = normalizedMethod !== 'GET' && normalizedMethod !== 'HEAD';
      const timeoutMessage = isWriteMethod
        ? 'The request timed out — please check your log before retrying to avoid duplicate entries.'
        : 'Request timed out – please try again.';
      const shouldToast = !suppressToast;
      if (shouldToast) {
        dispatchToast(timeoutMessage, isWriteMethod ? 'warning' : 'error');
      }
      throw new ApiError(timeoutMessage, 408, null, false, {
        category: 'timeout',
        isTimeout: true,
        toastShown: shouldToast,
      });
    }

    // Network / offline failure: zero per-request toasts; route exclusively to ConnectionContext
    const networkMessage =
      'Unable to connect to the server. Please check your internet connection.';
    dispatchConnectionEvent('app:connection-degraded', { reason: 'network' });
    throw new ApiError(networkMessage, 0, null, true, {
      category: 'network',
      toastShown: false,
    });
  }
};

export const apiClient = {
  get: (url, options) => apiRequest(url, { ...options, method: 'GET' }),
  post: (url, body, options) => apiRequest(url, { ...options, method: 'POST', body }),
  put: (url, body, options) => apiRequest(url, { ...options, method: 'PUT', body }),
  delete: (url, options) => apiRequest(url, { ...options, method: 'DELETE' }),
};

export default apiClient;
