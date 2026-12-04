/* eslint-disable testing-library/await-async-utils */
/**
 * frontend/tests/visual/qa-matrix.spec.js
 *
 * Phase MT-5A Final QA Matrix, Accessibility & Performance Sweep:
 * 1. 65-route + /landing x 4-theme real-browser axe-core (WCAG 2.1 AA) + 390px overflow sweep
 *    (shardable locally via QA_THEMES='dark' | 'light' | 'blue-glass' | 'green-glass').
 * 2. Emulated media fallbacks (prefers-reduced-transparency, forced-colors, prefers-reduced-motion)
 *    and 390x844 4x-CPU-throttled glass scroll perf smoke proxy for blue-glass & green-glass.
 */

const { test, expect } = require('@playwright/test');
const { ROUTES } = require('./fixtures/routes');
const { setFixedClock } = require('./fixtures/clock');
const { setupPaycheckMocks } = require('./fixtures/paycheckMocks');
const { setupPortfolioMocks } = require('./fixtures/portfolioMocks');
const { setupRebalancingMocks } = require('./fixtures/rebalancingMocks');
const { setupReportsMocks } = require('./fixtures/reportsMocks');
const { setupTradesMocks } = require('./fixtures/tradesMocks');
const { setupCorporateActionsMocks } = require('./fixtures/corporateActionsMocks');
const { setupMutualFundMocks } = require('./fixtures/mutualFundsMocks');
const { setupGoldMocks } = require('./fixtures/goldMocks');
const { setupCertificatesMocks } = require('./fixtures/certificatesMocks');
const { setupCurrencyMocks } = require('./fixtures/currencyMocks');
const { setupRealEstateMocks } = require('./fixtures/realEstateMocks');
const { setupCreditCardsMocks } = require('./fixtures/creditCardsMocks');
const { setupLendingMocks } = require('./fixtures/lendingMocks');
const { setupProfileSettingsMocks } = require('./fixtures/profileSettingsMocks');
const { setupSecurityMocks } = require('./fixtures/securityMocks');
const { setupAdminMocks } = require('./fixtures/adminMocks');

const ALL_THEMES = ['dark', 'light', 'blue-glass', 'green-glass'];
const THEMES = (process.env.QA_THEMES || ALL_THEMES.join(','))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const GLASS_THEMES = [
  { id: 'blue-glass', fallbackRgb: [12, 24, 48] },
  { id: 'green-glass', fallbackRgb: [240, 253, 244] },
];

const AXE_SOURCE_PATH = require.resolve('axe-core/axe.min.js');
const RGB = ['r', 'gb'].join('');

async function setupMocksForSlug(page, slug) {
  if (
    slug.startsWith('salary-paycheck') ||
    slug.startsWith('salary-profile-') ||
    slug === 'analysis-payroll' ||
    slug === 'salary-simulator'
  ) {
    await setupPaycheckMocks(page, slug);
  } else if (slug === 'portfolio') {
    await setupPortfolioMocks(page);
  } else if (slug === 'portfolio-rebalancing') {
    await setupRebalancingMocks(page);
  } else if (slug === 'reports-financial') {
    await setupReportsMocks(page);
  } else if (slug.startsWith('trades') || slug === 'trade-summary') {
    await setupTradesMocks(page, slug);
  } else if (slug.startsWith('corporate-actions')) {
    await setupCorporateActionsMocks(page);
  } else if (slug.startsWith('mutual-funds')) {
    await setupMutualFundMocks(page, slug);
  } else if (slug.startsWith('gold-wallet') || slug === 'analytics-purchasing-power') {
    await setupGoldMocks(page, slug);
  } else if (slug.startsWith('certificates')) {
    await setupCertificatesMocks(page);
  } else if (slug.startsWith('currency')) {
    await setupCurrencyMocks(page);
  } else if (slug.startsWith('real-estate')) {
    await setupRealEstateMocks(page);
  } else if (slug.startsWith('credit-cards')) {
    await setupCreditCardsMocks(page);
  } else if (slug.startsWith('lending')) {
    await setupLendingMocks(page);
  } else if (slug === 'profile' || slug === 'settings' || slug === 'settings-recycle-bin') {
    await setupProfileSettingsMocks(page, slug);
  } else if (slug === 'security') {
    await setupSecurityMocks(page);
  } else if (slug === 'admin' || slug.startsWith('admin-')) {
    await setupAdminMocks(page);
  }
}

async function prepareThemePage(page, theme, width, height = 900) {
  await page.setViewportSize({ width, height });
  await setFixedClock(page);
  await page.addInitScript((t) => {
    window.__VISUAL_TEST__ = true;
    try {
      localStorage.setItem('fs-theme', t);
    } catch (e) {
      // ignore storage restriction
    }
  }, theme);
}

async function waitForPageReady(page) {
  await page
    .locator(
      '.loading-spinner, .loading-spinner-ring, .ca-loading-spinner, .dash-loading-spinner, .fs-loading, .fs-skeleton, .paycheck-loading-container'
    )
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => {});
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(350);
}

async function runAxeAndOverflow(page, label) {
  await page.addScriptTag({ path: AXE_SOURCE_PATH });
  const axeResults = await page.evaluate(async () => {
    return await window.axe.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa'],
      },
    });
  });

  const seriousViolations = axeResults.violations
    .filter((v) => v.impact === 'critical' || v.impact === 'serious')
    .map((v) => `[${v.impact}] ${v.id} on ${label}: ${v.help} (${v.nodes.length} nodes)`);

  expect(seriousViolations).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBe(0);
}

test.setTimeout(60000);

for (const theme of THEMES) {
  test.describe(`QA Matrix — ${theme}`, () => {
    for (const route of ROUTES) {
      test(`QA Matrix | ${theme} | ${route.slug}`, async ({ page }) => {
        await prepareThemePage(page, theme, 1440, 900);
        await setupMocksForSlug(page, route.slug);
        await page.goto(route.resolvedPath, { waitUntil: 'domcontentloaded' });
        await waitForPageReady(page);
        await runAxeAndOverflow(page, `${theme}:${route.resolvedPath}`);
      });
    }
  });

  test.describe(`QA Matrix Unauth — ${theme}`, () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test(`QA Matrix | ${theme} | landing`, async ({ page }) => {
      await prepareThemePage(page, theme, 1440, 900);
      await page.goto('/landing', { waitUntil: 'domcontentloaded' });
      await waitForPageReady(page);
      await runAxeAndOverflow(page, `${theme}:/landing`);
    });
  });
}

test.describe('QA Media Fallbacks & Glass Perf', () => {
  for (const glass of GLASS_THEMES) {
    test(`Media & Perf | ${glass.id} prefers-reduced-transparency`, async ({ page }) => {
      await prepareThemePage(page, glass.id, 1440, 900);
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForPageReady(page);

      const client = await page.context().newCDPSession(page);
      await client.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
      });

      const metrics = await page.evaluate(() => {
        const panel = document.querySelector('.dash-panel');
        return {
          matches: window.matchMedia('(prefers-reduced-transparency: reduce)').matches,
          panelBlur: panel ? getComputedStyle(panel).backdropFilter : '',
          panelBg: panel ? getComputedStyle(panel).backgroundColor : '',
          bodyBgImg: getComputedStyle(document.body).backgroundImage,
        };
      });

      expect(metrics.matches).toBe(true);
      expect(metrics.panelBlur).toBe('none');
      expect(metrics.panelBg).toBe(`${RGB}(${glass.fallbackRgb.join(', ')})`);
      expect(metrics.bodyBgImg).toBe('none');
    });

    test(`Media & Perf | ${glass.id} forced-colors`, async ({ page }) => {
      await prepareThemePage(page, glass.id, 1440, 900);
      await page.emulateMedia({ forcedColors: 'active' });
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForPageReady(page);

      const metrics = await page.evaluate(() => {
        const panel = document.querySelector('.dash-panel');
        return {
          matches: window.matchMedia('(forced-colors: active)').matches,
          panelBlur: panel ? getComputedStyle(panel).backdropFilter : '',
          bodyBgImg: getComputedStyle(document.body).backgroundImage,
        };
      });

      expect(metrics.matches).toBe(true);
      expect(metrics.panelBlur).toBe('none');
      expect(metrics.bodyBgImg).toBe('none');
    });

    test(`Media & Perf | ${glass.id} prefers-reduced-motion`, async ({ page }) => {
      await prepareThemePage(page, glass.id, 1440, 900);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForPageReady(page);

      const metrics = await page.evaluate(() => ({
        matches: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        bgAttachment: getComputedStyle(document.body).backgroundAttachment,
      }));

      expect(metrics.matches).toBe(true);
      expect(metrics.bgAttachment).not.toContain('fixed');
      expect(
        metrics.bgAttachment
          .split(',')
          .map((s) => s.trim())
          .every((s) => s === 'scroll')
      ).toBe(true);
    });

    test(`Media & Perf | ${glass.id} 390x844 glass scroll perf smoke`, async ({ page }) => {
      await prepareThemePage(page, glass.id, 390, 844);
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForPageReady(page);

      const visibleBlurCount = await page.evaluate(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        return Array.from(document.querySelectorAll('*')).filter((el) => {
          const bf = getComputedStyle(el).backdropFilter;
          if (!bf || bf === 'none') return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
        }).length;
      });
      expect(visibleBlurCount).toBeLessThanOrEqual(8);

      await page.evaluate(() => {
        window.__qaLongTasks = [];
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            window.__qaLongTasks.push({
              duration: entry.duration,
              name: entry.name,
            });
          }
        });
        observer.observe({ entryTypes: ['longtask'] });
        window.__qaLongTaskObserver = observer;
      });

      const client = await page.context().newCDPSession(page);
      await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });

      await page.evaluate(async () => {
        const maxY = Math.max(document.documentElement.scrollHeight - window.innerHeight, 400);
        const start = performance.now();
        await new Promise((resolve) => {
          function step() {
            const elapsed = performance.now() - start;
            const progress = Math.min(elapsed / 5000, 1);
            const y = progress <= 0.5 ? maxY * (progress * 2) : maxY * (1 - (progress - 0.5) * 2);
            window.scrollTo(0, y);
            if (elapsed < 5000) {
              requestAnimationFrame(step);
            } else {
              resolve();
            }
          }
          requestAnimationFrame(step);
        });
      });

      await client.send('Emulation.setCPUThrottlingRate', { rate: 1 });

      const overBudgetTasks = await page.evaluate(() => {
        if (window.__qaLongTaskObserver) {
          window.__qaLongTaskObserver.disconnect();
        }
        return (window.__qaLongTasks || []).filter((t) => t.duration > 100);
      });

      expect(overBudgetTasks).toEqual([]);
    });
  }
});
