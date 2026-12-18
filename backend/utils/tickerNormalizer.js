// backend/utils/tickerNormalizer.js
/**
 * Canonical EGX Ticker Normalizer & SSRF-Safe Yahoo v8 URL Builder (Phase 5b — R9-1 / ADR-04).
 * Separates canonical EGX `stockCode` (e.g., `COMI`) from `providerSymbols.yahoo` (e.g., `COMI.CA`)
 * and strictly validates against an allowlist regex before ever touching the fixed Yahoo v8 host.
 */
const { BadRequestError } = require('./errors');

const YAHOO_V8_BASE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const TICKER_ALLOWLIST_REGEX = /^[A-Z0-9.-]{1,20}$/;
const YAHOO_SYMBOL_ALLOWLIST_REGEX = /^[A-Z0-9.^=-]{1,20}$/;
const ALLOWED_RANGES = new Set(['1mo', '3mo', '6mo', '1y', '2y']);

/**
 * Normalizes a raw EGX ticker input into separate canonical `stockCode` and `providerSymbols.yahoo`.
 * Rejects SSRF / path-traversal payloads (`..`, `/`, `\`, `?`, `#`, whitespace, etc.) with 400 BadRequestError.
 *
 * @param {string} rawTicker
 * @returns {{ stockCode: string, providerSymbols: { yahoo: string } }}
 */
function normalizeEgxTicker(rawTicker) {
  if (typeof rawTicker !== 'string') {
    throw new BadRequestError('Ticker symbol must be a non-empty string');
  }

  const trimmed = rawTicker.trim().toUpperCase();
  if (!trimmed || trimmed.includes('..') || !TICKER_ALLOWLIST_REGEX.test(trimmed)) {
    throw new BadRequestError(`Invalid ticker symbol: "${rawTicker}"`);
  }

  // Strip trailing .CA suffix if provided so canonical stockCode is always bare EGX code (e.g., COMI)
  const stockCode = trimmed.endsWith('.CA') ? trimmed.slice(0, -3) : trimmed;
  if (!stockCode || stockCode.includes('.') || !/^[A-Z0-9-]{1,16}$/.test(stockCode)) {
    throw new BadRequestError(`Invalid EGX stock code: "${rawTicker}"`);
  }

  return {
    stockCode,
    providerSymbols: {
      yahoo: `${stockCode}.CA`,
    },
  };
}

/**
 * Builds a strictly validated Yahoo Finance v8 chart URL against the fixed hardcoded host.
 */
function buildYahooV8ChartUrl(yahooSymbol, range = '1y') {
  if (
    typeof yahooSymbol !== 'string' ||
    yahooSymbol.includes('..') ||
    !YAHOO_SYMBOL_ALLOWLIST_REGEX.test(yahooSymbol)
  ) {
    throw new BadRequestError(`Invalid Yahoo provider symbol: "${yahooSymbol}"`);
  }
  const safeRange = ALLOWED_RANGES.has(range) ? range : '1y';
  return `${YAHOO_V8_BASE_URL}${encodeURIComponent(yahooSymbol)}?range=${encodeURIComponent(safeRange)}&interval=1d`;
}

module.exports = {
  YAHOO_V8_BASE_URL,
  TICKER_ALLOWLIST_REGEX,
  normalizeEgxTicker,
  buildYahooV8ChartUrl,
};
