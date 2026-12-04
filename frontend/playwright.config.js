// frontend/playwright.config.js
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests/visual',
  snapshotDir: './tests/visual/baseline',
  snapshotPathTemplate: '{testDir}/baseline/{arg}{ext}',
  timeout: 30000,
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
      animations: 'disabled',
    },
  },
  fullyParallel: false, // Governance §15: Prevent workstation memory exhaustion
  workers: 1,           // Single-worker execution locally
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    storageState: './tests/visual/fixtures/.auth.json',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: 'setup',
      testMatch: /auth\.setup\.js/,
    },
    {
      name: 'visual',
      dependencies: ['setup'],
      testMatch: /visual\.spec\.js/,
    },
    {
      name: 'reference',
      dependencies: ['setup'],
      testMatch: /(reference-frames|dashboard-reference-match|expenditure-reference-match|expenditure-form-reference-match|paycheck-form-reference-match|payroll-history-reference-match|portfolio-reference-match|rebalancing-reports-reference-match|trades-reference-match|corporate-actions-reference-match|mutual-funds-reference-match|gold-reference-match|certificates-reference-match|certificates-detail-forms-reference-match|currency-reference-match|real-estate-reference-match|credit-cards-reference-match|credit-cards-9b-reference-match|lending-reference-match|profile-settings-reference-match|security-reference-match|admin-reference-match|landing-reference-match)\.spec\.js/,
    },
    {
      name: 'shared',
      testMatch: /shared-components\.spec\.js/,
    },
    {
      name: 'primitives',
      testMatch: /primitives\.spec\.js/,
    },
    {
      name: 'shell',
      dependencies: ['setup'],
      testMatch: /shell\.spec\.js/,
    },
    {
      name: 'overlays',
      dependencies: ['setup'],
      testMatch: /overlays\.spec\.js/,
    },
    {
      name: 'pr-subset',
      dependencies: ['setup'],
      testMatch: /visual\.spec\.js/,
    },
    {
      name: 'a11y',
      dependencies: ['setup'],
      testMatch: /a11y\.spec\.js/,
    },
    {
      name: 'canary',
      dependencies: ['setup'],
      testMatch: /canary-themes\.spec\.js/,
    },
    {
      name: 'qa-matrix',
      dependencies: ['setup'],
      testMatch: /qa-matrix\.spec\.js/,
    },
  ],
  webServer: [
    {
      command: process.env.CI
        ? 'npx serve -s build -l 3000'
        : 'npm start',
      port: 3000,
      reuseExistingServer: !process.env.CI,
      timeout: 120000,
    },
    {
      command: 'npx http-server .. -p 3001 --cors -c-1',
      port: 3001,
      reuseExistingServer: !process.env.CI,
      timeout: 30000,
    },
  ],
});

