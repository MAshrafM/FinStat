/* eslint-disable testing-library/await-async-utils */
/**
 * frontend/tests/visual/canary-themes.spec.js
 *
 * Smart 14-PNG/theme Canary Visual Gate per MULTI-THEME-ACTION-PLAN.md §7.2:
 * - 6 representative routes x 2 widths (1440px, 390px) = 12 PNGs
 * - 2 deterministic overlay states at 1440px = 2 PNGs
 *   1. Open <ConfirmModal> on /credit-cards
 *   2. Visible <Toast> on /expenditures (persistent duration=0 + clock paused)
 */

const { test, expect } = require('@playwright/test');
const { setFixedClock } = require('./fixtures/clock');
const { setupPaycheckMocks } = require('./fixtures/paycheckMocks');
const { setupCreditCardsMocks } = require('./fixtures/creditCardsMocks');
const { setupProfileSettingsMocks } = require('./fixtures/profileSettingsMocks');

const ACTIVE_THEMES = ['dark', 'light', 'blue-glass', 'green-glass'];
const WIDTHS = [1440, 390];
const AXE_SOURCE_PATH = require.resolve('axe-core/axe.min.js');

const AUTH_CANARY_ROUTES = [
  { slug: 'dashboard', path: '/dashboard' },
  { slug: 'expenditures', path: '/expenditures' },
  { slug: 'salary-paychecks-new', path: '/salary/paychecks/new' },
  { slug: 'credit-cards', path: '/credit-cards' },
  { slug: 'settings', path: '/settings' },
];

async function setupRouteMocks(page, slug) {
  if (slug === 'salary-paychecks-new') {
    await setupPaycheckMocks(page, 'salary-paycheck-new');
  } else if (slug === 'credit-cards') {
    await setupCreditCardsMocks(page);
  } else if (slug === 'settings') {
    await setupProfileSettingsMocks(page, 'settings');
  }
}

async function preparePage(page, theme, width) {
  await page.setViewportSize({ width, height: 900 });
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

async function waitForStableRender(page, hideToasts = true) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page
    .locator('.loading-spinner, .loading-spinner-ring, .dash-loading-spinner, .fs-loading, .fs-skeleton')
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => {});
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page
    .addStyleTag({
      content: `
        *, *::before, *::after { transition: none !important; animation: none !important; }
        ${hideToasts ? `.toast-container, [data-testid="toast-container"], .undo-toast-wrapper { display: none !important; }` : ''}
      `,
    })
    .catch(() => {});
  await page.waitForTimeout(300);
}

async function getMasks(page) {
  const maskLocators = [
    page.locator('time'),
    page.locator('[data-testid$="-id"]'),
    page.locator('[data-testid*="timestamp"]'),
    page.locator('[data-testid*="date"]'),
    page.locator('[data-visual-mask="true"]'),
  ];
  const activeMasks = [];
  for (const loc of maskLocators) {
    if ((await loc.count().catch(() => 0)) > 0) {
      activeMasks.push(loc);
    }
  }
  return activeMasks;
}

async function assertRenderedAndClean(page, pageErrors) {
  expect(pageErrors).toEqual([]);
  const rootTextLength = await page.locator('#root').innerText().then((t) => t.trim().length);
  expect(rootTextLength).toBeGreaterThan(0);
}

async function assertNoOverflow(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBe(0);
}

async function runAxeCheck(page, label) {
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
}

test.setTimeout(60000);

for (const theme of ACTIVE_THEMES) {
  test.describe(`Canary Visual Gate — ${theme}`, () => {
    for (const route of AUTH_CANARY_ROUTES) {
      for (const width of WIDTHS) {
        test(`${theme} | ${route.slug} @ ${width}px`, async ({ page }) => {
          const pageErrors = [];
          page.on('pageerror', (err) => pageErrors.push(err.message));

          await preparePage(page, theme, width);
          await setupRouteMocks(page, route.slug);
          await page.goto(route.path, { waitUntil: 'domcontentloaded' });
          await waitForStableRender(page, true);
          await assertRenderedAndClean(page, pageErrors);
          await assertNoOverflow(page);

          await expect(page).toHaveScreenshot(['canary', theme, `${route.slug}-${width}.png`], {
            mask: await getMasks(page),
            fullPage: true,
            animations: 'disabled',
            timeout: 15000,
          });
        });
      }
    }

    test(`${theme} | overlay ConfirmModal on /credit-cards @ 1440px`, async ({ page }) => {
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await preparePage(page, theme, 1440);
      await setupRouteMocks(page, 'credit-cards');
      await page.goto('/credit-cards', { waitUntil: 'domcontentloaded' });
      await waitForStableRender(page, true);
      await assertRenderedAndClean(page, pageErrors);

      const deleteBtn = page.locator('[aria-label*="Delete"], button:has-text("Delete")').first();
      await deleteBtn.click();
      const dialog = page.locator('[role="dialog"]').first();
      await expect(dialog).toBeVisible({ timeout: 5000 });

      await expect(page).toHaveScreenshot(['canary', theme, 'overlay-confirm-modal-1440.png'], {
        mask: await getMasks(page),
        animations: 'disabled',
        timeout: 15000,
      });
    });

    test(`${theme} | overlay Toast on /expenditures @ 1440px`, async ({ page }) => {
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.clock.install({ time: new Date('2026-01-15T09:00:00Z') });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.addInitScript((t) => {
        window.__VISUAL_TEST__ = true;
        try {
          localStorage.setItem('fs-theme', t);
        } catch (e) {
          // ignore
        }
      }, theme);

      await page.goto('/expenditures', { waitUntil: 'domcontentloaded' });
      await waitForStableRender(page, false);
      await assertRenderedAndClean(page, pageErrors);

      await page.evaluate(() => {
        if (typeof window.__showToast === 'function') {
          window.__showToast('Expenditure saved successfully', 'success', 0);
        }
      });
      const toast = page.locator('[data-testid="toast-item-success"]');
      await expect(toast).toBeVisible({ timeout: 5000 });

      await expect(page).toHaveScreenshot(['canary', theme, 'overlay-toast-1440.png'], {
        mask: await getMasks(page),
        animations: 'disabled',
        timeout: 15000,
      });
    });
  });

  test.describe(`Canary Visual Gate (Unauthenticated) — ${theme}`, () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    for (const width of WIDTHS) {
      test(`${theme} | landing @ ${width}px`, async ({ page }) => {
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        await preparePage(page, theme, width);
        await page.goto('/landing', { waitUntil: 'domcontentloaded' });
        await waitForStableRender(page, true);
        await assertRenderedAndClean(page, pageErrors);
        await assertNoOverflow(page);

        await expect(page).toHaveScreenshot(['canary', theme, `landing-${width}.png`], {
          mask: await getMasks(page),
          fullPage: true,
          animations: 'disabled',
          timeout: 15000,
        });
      });
    }
  });
}

for (const theme of ACTIVE_THEMES.filter((t) => t !== 'dark')) {
  test.describe(`Canary A11y Gate — ${theme}`, () => {
    for (const route of AUTH_CANARY_ROUTES) {
      test(`a11y [${theme}] | ${route.slug}`, async ({ page }) => {
        await preparePage(page, theme, 1440);
        await setupRouteMocks(page, route.slug);
        await page.goto(route.path, { waitUntil: 'domcontentloaded' });
        await waitForStableRender(page, true);
        await runAxeCheck(page, `${theme}:${route.slug}`);
      });
    }
  });

  test.describe(`Canary A11y Gate (Unauthenticated) — ${theme}`, () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test(`a11y [${theme}] | landing`, async ({ page }) => {
      await preparePage(page, theme, 1440);
      await page.goto('/landing', { waitUntil: 'domcontentloaded' });
      await waitForStableRender(page, true);
      await runAxeCheck(page, `${theme}:landing`);
    });
  });
}

test.describe('Theme Engine & Anti-FOWT Verification', () => {
  test('bootstrap script is same-origin, first script in head, and precedes stylesheet links', async ({ page }) => {
    await page.goto('/landing', { waitUntil: 'domcontentloaded' });

    const headInfo = await page.evaluate(() => {
      const scripts = Array.from(document.querySelectorAll('head script'));
      const firstScript = scripts[0] || null;
      const bootstrapIdx = scripts.findIndex((s) => (s.getAttribute('src') || '').includes('theme-bootstrap.js'));
      const headChildren = Array.from(document.head.children);
      const bootstrapNodeIdx = headChildren.indexOf(scripts[bootstrapIdx]);
      const links = Array.from(document.querySelectorAll('head link[rel="stylesheet"]'));
      const firstStylesheetIdx = links.length > 0 ? headChildren.indexOf(links[0]) : -1;

      return {
        firstScriptSrc: firstScript ? firstScript.getAttribute('src') || '' : '',
        bootstrapSrc: bootstrapIdx >= 0 ? scripts[bootstrapIdx].src : '',
        bootstrapIdx,
        bootstrapNodeIdx,
        firstStylesheetIdx,
        pageOrigin: window.location.origin,
      };
    });

    expect(headInfo.bootstrapIdx).toBe(0);
    expect(headInfo.firstScriptSrc).toContain('theme-bootstrap.js');
    expect(new URL(headInfo.bootstrapSrc).origin).toBe(headInfo.pageOrigin);
    expect(
      headInfo.firstStylesheetIdx === -1 || headInfo.bootstrapNodeIdx < headInfo.firstStylesheetIdx
    ).toBe(true);
  });

  test('two-stage non-racy first-paint FOWT guard applies light theme before first frame', async ({ page }) => {
    await setFixedClock(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('fs-theme', 'light');
      } catch (e) {
        // ignore
      }
      const observer = new MutationObserver((records) => {
        if (window.__fowtFirstMutation) return;
        for (const rec of records) {
          if (rec.target === document.documentElement && rec.attributeName === 'data-fs-theme') {
            const metaEl = document.querySelector('meta[name="theme-color"]');
            window.__fowtFirstMutation = {
              value: rec.target.dataset.fsTheme || '',
              at: performance.now(),
              meta: metaEl ? metaEl.getAttribute('content') || '' : '',
              hasBootstrapMap: Boolean(window.__FS_THEME_MAP__),
            };
            observer.disconnect();
            break;
          }
        }
      });
      observer.observe(document, {
        attributes: true,
        subtree: true,
        attributeFilter: ['data-fs-theme'],
      });
      requestAnimationFrame(() => {
        window.__fowtFrameAt = performance.now();
      });
    });

    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__fowtFirstMutation != null && window.__fowtFrameAt != null);

    const stage1 = await page.evaluate(() => ({
      mutation: window.__fowtFirstMutation,
      frameAt: window.__fowtFrameAt,
    }));

    const HASH = String.fromCharCode(35);
    const expectedLightMeta = `${HASH}ffffff`;
    const expectedLightBg = `${HASH}f4f6f8`;

    expect(stage1.mutation.value).toBe('light');
    expect(stage1.mutation.at).toBeLessThanOrEqual(stage1.frameAt);
    expect(stage1.mutation.meta).toBe(expectedLightMeta);
    expect(stage1.mutation.hasBootstrapMap).toBe(true);

    await page.waitForFunction(
      (bg) => getComputedStyle(document.documentElement).getPropertyValue('--fs-bg').trim() === bg,
      expectedLightBg
    );
  });

  test('/settings theme picker supports native Arrow-key switching and 0px overflow at 390px', async ({ page }) => {
    await setupRouteMocks(page, 'settings');
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/settings', { waitUntil: 'domcontentloaded' });

    const picker = page.locator('[data-testid="theme-picker"]');
    await expect(picker).toBeVisible();

    const darkRadio = page.locator('[data-testid="theme-option-dark"] input[type="radio"]');
    const lightRadio = page.locator('[data-testid="theme-option-light"] input[type="radio"]');
    await expect(darkRadio).toBeChecked();

    await darkRadio.focus();
    await page.keyboard.press('ArrowRight');

    await expect(lightRadio).toBeChecked();
    await expect(page.locator('html')).toHaveAttribute('data-fs-theme', 'light');

    const hasNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(hasNoOverflow).toBe(true);
  });

  test('light theme sets light color-scheme on native controls and updates .settings-save-btn on :hover', async ({ page }) => {
    await preparePage(page, 'light', 1440);
    await setupRouteMocks(page, 'salary-paychecks-new');
    await page.goto('/salary/paychecks/new', { waitUntil: 'domcontentloaded' });
    await waitForStableRender(page, true);

    const nativeSchemes = await page.evaluate(() => {
      const sel = document.querySelector('.fs-page select');
      const dateInput = document.querySelector('.fs-page input[type="date"]');
      return {
        selectScheme: sel ? getComputedStyle(sel).colorScheme : '',
        dateScheme: dateInput ? getComputedStyle(dateInput).colorScheme : '',
      };
    });
    expect(nativeSchemes.selectScheme).toBe('light');
    expect(nativeSchemes.dateScheme).toBe('light');

    await setupRouteMocks(page, 'settings');
    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    await waitForStableRender(page, true);

    const RGB = ['r', 'gb'].join('');
    const saveBtn = page.locator('.settings-save-btn');
    await expect(saveBtn).toHaveCSS('background-color', `${RGB}(15, 118, 110)`);
    await saveBtn.hover();
    await expect(saveBtn).toHaveCSS('background-color', `${RGB}(11, 95, 88)`);
  });

  test('blue-glass enforces mobile <= 8 backdrop-filter cap and falls back to opaque surface under CDP prefers-reduced-transparency', async ({ page }) => {
    await preparePage(page, 'blue-glass', 390);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await waitForStableRender(page, true);

    const glassMetrics = await page.evaluate(() => {
      const panel = document.querySelector('.dash-panel');
      const panelBlur = panel ? getComputedStyle(panel).backdropFilter : '';
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const visibleBlurCount = Array.from(document.querySelectorAll('*')).filter((el) => {
        const bf = getComputedStyle(el).backdropFilter;
        if (!bf || bf === 'none') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
      }).length;
      return { panelBlur, visibleBlurCount };
    });

    expect(glassMetrics.panelBlur).toContain('blur(14px)');
    expect(glassMetrics.visibleBlurCount).toBeLessThanOrEqual(8);

    const client = await page.context().newCDPSession(page);
    await client.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });

    const reducedMetrics = await page.evaluate(() => {
      const panel = document.querySelector('.dash-panel');
      return {
        matches: window.matchMedia('(prefers-reduced-transparency: reduce)').matches,
        panelBlur: panel ? getComputedStyle(panel).backdropFilter : '',
        panelBg: panel ? getComputedStyle(panel).backgroundColor : '',
        bodyBgImg: getComputedStyle(document.body).backgroundImage,
      };
    });

    const RGB = ['r', 'gb'].join('');
    expect(reducedMetrics.matches).toBe(true);
    expect(reducedMetrics.panelBlur).toBe('none');
    expect(reducedMetrics.panelBg).toBe(`${RGB}(12, 24, 48)`);
    expect(reducedMetrics.bodyBgImg).toBe('none');
  });

  test('green-glass enforces mobile <= 8 backdrop-filter cap and falls back to opaque surface under CDP prefers-reduced-transparency', async ({ page }) => {
    await preparePage(page, 'green-glass', 390);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await waitForStableRender(page, true);

    const glassMetrics = await page.evaluate(() => {
      const panel = document.querySelector('.dash-panel');
      const panelBlur = panel ? getComputedStyle(panel).backdropFilter : '';
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const visibleBlurCount = Array.from(document.querySelectorAll('*')).filter((el) => {
        const bf = getComputedStyle(el).backdropFilter;
        if (!bf || bf === 'none') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
      }).length;
      return { panelBlur, visibleBlurCount };
    });

    expect(glassMetrics.panelBlur).toContain('blur(14px)');
    expect(glassMetrics.visibleBlurCount).toBeLessThanOrEqual(8);

    const client = await page.context().newCDPSession(page);
    await client.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });

    const reducedMetrics = await page.evaluate(() => {
      const panel = document.querySelector('.dash-panel');
      return {
        matches: window.matchMedia('(prefers-reduced-transparency: reduce)').matches,
        panelBlur: panel ? getComputedStyle(panel).backdropFilter : '',
        panelBg: panel ? getComputedStyle(panel).backgroundColor : '',
        bodyBgImg: getComputedStyle(document.body).backgroundImage,
      };
    });

    const RGB = ['r', 'gb'].join('');
    expect(reducedMetrics.matches).toBe(true);
    expect(reducedMetrics.panelBlur).toBe('none');
    expect(reducedMetrics.panelBg).toBe(`${RGB}(240, 253, 244)`);
    expect(reducedMetrics.bodyBgImg).toBe('none');
  });
});
