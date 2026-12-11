// frontend/tests/e2e/critical-flows.e2e.spec.js
// Real full-stack E2E smoke tests (zero page.route API stubs).
// Prerequisites: local backend (E2E_API_URL, default http://localhost:5000/api) + frontend (E2E_BASE_URL, default http://localhost:3000).
const { test, expect } = require('@playwright/test');

const API_URL = process.env.E2E_API_URL || 'http://localhost:5000/api';

test.describe('Phase A2-6b [AUD2-QA-001]: Local Full-Stack E2E Critical Flows', () => {
  const uniqueSuffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const testUser = {
    username: `e2e_user_${uniqueSuffix}`,
    email: `e2e_${uniqueSuffix}@finstat.local`,
    password: `E2ePass!${uniqueSuffix}`,
    fullName: 'E2E Test User',
  };

  let authToken = null;

  test('1. backend /api/health responds OK with live DB status', async ({ request }) => {
    const res = await request.get(`${API_URL}/health`);
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    expect(body.status).toBe('UP');
  });

  test('2. registers a fresh E2E user, logs in via UI, and renders Dashboard without errors', async ({
    page,
    request,
  }) => {
    const regRes = await request.post(`${API_URL}/auth/register`, {
      data: testUser,
    });
    expect([200, 201]).toContain(regRes.status());
    const regBody = await regRes.json();
    authToken = regBody.token || null;

    await page.goto('/login');
    await page.fill('input[name="username"], input[type="text"]', testUser.username);
    await page.fill('input[name="password"], input[type="password"]', testUser.password);
    await page.click('button[type="submit"]');

    await page.waitForURL(/\/dashboard/, { timeout: 15000 });
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });

  test('3. creates a real expenditure via API/UI and verifies persistence across reload', async ({
    page,
    request,
  }) => {
    test.skip(!authToken, 'Requires auth token from test 2');

    const desc = `E2E Coffee ${uniqueSuffix}`;
    const createRes = await request.post(`${API_URL}/expenditures`, {
      headers: { 'x-auth-token': authToken },
      data: {
        date: new Date().toISOString().slice(0, 10),
        description: desc,
        category: 'Food & Dining',
        account: 'Cash',
        transactionType: 'W',
        transactionValue: 75,
      },
    });
    expect([200, 201]).toContain(createRes.status());

    // Authenticate browser session and verify expenditure persists on /expenditures after reload
    await page.goto('/login');
    await page.fill('input[name="username"], input[type="text"]', testUser.username);
    await page.fill('input[name="password"], input[type="password"]', testUser.password);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/dashboard/, { timeout: 15000 });

    await page.goto('/expenditures');
    await expect(page.locator('body')).toContainText(desc, { timeout: 15000 });
    await page.reload();
    await expect(page.locator('body')).toContainText(desc, { timeout: 15000 });
  });
});
