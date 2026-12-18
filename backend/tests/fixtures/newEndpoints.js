// backend/tests/fixtures/newEndpoints.js
/**
 * Declared Audit v3 endpoint manifest (Master Action Plan R11 / T11).
 * Parameterized `observabilityTelemetry.test.js` iterates this list to assert
 * every declared route emits structured `pino` request-id & latency telemetry
 * with query-string / PII stripping.
 *
 * Phases 3–5 append `/api/bank-accounts`, `/api/analytics/*`, and `/api/stocks/*` here.
 */
const NEW_ENDPOINTS = [
  { method: 'GET', path: '/api/dashboard/summary', phase: 'W1a' },
  { method: 'GET', path: '/api/portfolio/summary', phase: 'W1a' },
  { method: 'GET', path: '/api/fractional-real-estate', phase: 'F1' },
  { method: 'GET', path: '/api/goals', phase: 'A2-8c-2' },
  { method: 'GET', path: '/api/notifications/upcoming', phase: 'A2-8c-2' },
  { method: 'GET', path: '/api/bank-accounts', phase: 'W3a' },
  { method: 'POST', path: '/api/bank-accounts', phase: 'W3a' },
  { method: 'GET', path: '/api/bank-accounts/507f1f77bcf86cd799439011', phase: 'W3a' },
  { method: 'PUT', path: '/api/bank-accounts/507f1f77bcf86cd799439011', phase: 'W3a' },
  { method: 'DELETE', path: '/api/bank-accounts/507f1f77bcf86cd799439011', phase: 'W3a' },
  { method: 'PUT', path: '/api/admin/users/507f1f77bcf86cd799439011/feature-flags', phase: 'W3a' },
  { method: 'GET', path: '/api/analytics/net-worth-breakdown', phase: 'W4' },
  { method: 'GET', path: '/api/analytics/comparisons', phase: 'W4' },
  { method: 'GET', path: '/api/analytics/benchmarks', phase: 'W4' },
  { method: 'POST', path: '/api/analytics/fire-simulate', phase: 'W4' },
  { method: 'GET', path: '/api/analytics/income-mix', phase: 'W4' },
  { method: 'GET', path: '/api/analytics/anomalies', phase: 'W4' },
  { method: 'GET', path: '/api/corporate-actions/rights/positions', phase: 'W5a' },
  { method: 'POST', path: '/api/corporate-actions/rights/grant', phase: 'W5a' },
  { method: 'POST', path: '/api/corporate-actions/rights/buy', phase: 'W5a' },
  { method: 'POST', path: '/api/corporate-actions/rights/sell', phase: 'W5a' },
  { method: 'POST', path: '/api/corporate-actions/rights/exercise', phase: 'W5a' },
  { method: 'POST', path: '/api/corporate-actions/rights/expire', phase: 'W5a' },
  { method: 'GET', path: '/api/stocks/trends', phase: 'W5b' },
  { method: 'GET', path: '/api/stocks/watchlist', phase: 'W5b' },
  { method: 'POST', path: '/api/stocks/watchlist', phase: 'W5b' },
  { method: 'DELETE', path: '/api/stocks/watchlist/COMI', phase: 'W5b' },
  { method: 'GET', path: '/api/stocks/COMI/history', phase: 'W5b' },
];

module.exports = { NEW_ENDPOINTS };
