// frontend/playwright.e2e.config.js
// Dedicated local full-stack E2E configuration (isolated from visual baselines in playwright.config.js).
// Run locally against a running backend + frontend: npm run test:e2e
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests/e2e',
  testMatch: /\.e2e\.spec\.js$/,
  timeout: 45000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
});
