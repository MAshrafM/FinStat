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
];

module.exports = { NEW_ENDPOINTS };
