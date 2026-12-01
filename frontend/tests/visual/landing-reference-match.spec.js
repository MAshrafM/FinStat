// frontend/tests/visual/landing-reference-match.spec.js
const path = require('path');
const { test, expect } = require('@playwright/test');

const AXE_SOURCE_PATH = require.resolve('axe-core/axe.min.js');
const ARTIFACT_DIR =
  'C:/Users/User/.gemini/antigravity/brain/6a81524b-5770-4a5a-a050-161c44267e14';

// Unauthenticated context so LandingPage renders instead of redirecting to /dashboard
test.use({ storageState: { cookies: [], origins: [] } });

test.describe('Phase 11A Landing / Login + 2FA (Taste Checkpoint #9)', () => {
  for (const width of [1440, 390]) {
    test(`landing @ ${width}px: dark theme, zero overflow, no light bottom band, axe-core clean`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#login-username', { timeout: 10000 });
      await page.evaluate(() => document.fonts.ready).catch(() => {});
      await page.waitForTimeout(300);

      // 1. D22 theme attribute
      const themeAttr = await page.evaluate(() => document.documentElement.getAttribute('data-fs-theme'));
      expect(themeAttr).toBe('dark');

      // 2. Zero horizontal overflow
      const layout = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        bodyBg: window.getComputedStyle(document.body).backgroundColor,
        containerHeight: document.querySelector('.landing-container')?.getBoundingClientRect().height || 0,
      }));
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth);
      expect(layout.containerHeight).toBeGreaterThanOrEqual(900);
      expect(layout.bodyBg).toBe('rgb(16, 17, 20)');

      // 3. Axe-core WCAG 2.1 AA
      await page.addScriptTag({ path: AXE_SOURCE_PATH });
      const axeResults = await page.evaluate(async () => {
        return await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
        });
      });
      const serious = axeResults.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious'
      );
      expect(serious).toEqual([]);

      // 4. Capture Checkpoint #9 screenshot
      await page.screenshot({
        path: path.join(ARTIFACT_DIR, `landing-${width}.png`),
        fullPage: true,
      });
    });
  }

  test('2FA step renders cleanly, focuses code input, and passes axe-core at 1440px', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route('**/api/auth/login', (route) => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': 'http://localhost:3000',
            'Access-Control-Allow-Credentials': 'true',
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          },
        });
      }
      return route.fulfill({
        status: 200,
        headers: {
          'Access-Control-Allow-Origin': 'http://localhost:3000',
          'Access-Control-Allow-Credentials': 'true',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ require2FA: true, tempToken: 'mock-temp-token' }),
      });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.fill('#login-username', 'admin_user');
    await page.fill('#login-password', 'secret123');
    await page.click('button[type="submit"]');

    await page.waitForSelector('#login-totp-code', { timeout: 5000 });
    const activeId = await page.evaluate(() => document.activeElement?.id);
    expect(activeId).toBe('login-totp-code');

    await page.addScriptTag({ path: AXE_SOURCE_PATH });
    const axeResults = await page.evaluate(async () => {
      return await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
      });
    });
    const serious = axeResults.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(serious).toEqual([]);

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, 'landing-2fa-1440.png'),
      fullPage: true,
    });
  });
});
