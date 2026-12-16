// backend/tests/helpers/jestAfterEnv.js
const http = require('http');
const https = require('https');
const mongoose = require('mongoose');

/**
 * Node 19+ enables `keepAlive: true` (5s idle timeout) on http/https globalAgent by default.
 * Supertest and axios requests can leave idle keep-alive sockets open past Jest's 1-second
 * exit grace window, triggering "Jest did not exit one second after the test run has completed".
 * Destroy idle agent sockets and ensure any lingering mongoose connection is closed after each suite.
 */
afterAll(async () => {
  if (http.globalAgent && typeof http.globalAgent.destroy === 'function') {
    http.globalAgent.destroy();
  }
  if (https.globalAgent && typeof https.globalAgent.destroy === 'function') {
    https.globalAgent.destroy();
  }
  if (mongoose.connection && mongoose.connection.readyState !== 0) {
    await mongoose.disconnect().catch(() => {});
  }
});
