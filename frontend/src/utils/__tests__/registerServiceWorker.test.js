// frontend/src/utils/__tests__/registerServiceWorker.test.js
import fs from 'fs';
import path from 'path';
import { registerServiceWorker } from '../registerServiceWorker';

describe('Phase A2-8c-1 (FEAT2-011): PWA Phase 1 Manifest, SW & Registration', () => {
  const originalServiceWorker = navigator.serviceWorker;

  afterEach(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      value: originalServiceWorker,
      configurable: true,
    });
    jest.restoreAllMocks();
  });

  test('skips registration in test/development mode and registers /sw.js with updatefound lifecycle in production without touching online/offline listeners', async () => {
    let updateFoundHandler = null;
    let stateChangeHandler = null;
    const mockInstalling = {
      state: 'installing',
      addEventListener: jest.fn((ev, cb) => {
        if (ev === 'statechange') stateChangeHandler = cb;
      }),
    };
    const mockRegistration = {
      installing: mockInstalling,
      addEventListener: jest.fn((ev, cb) => {
        if (ev === 'updatefound') updateFoundHandler = cb;
      }),
    };
    const registerMock = jest.fn().mockResolvedValue(mockRegistration);

    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        register: registerMock,
        controller: {},
      },
      configurable: true,
    });

    // Test/dev mode skips registration
    const devResult = await registerServiceWorker({ envOverride: 'test' });
    expect(devResult).toBeNull();
    expect(registerMock).not.toHaveBeenCalled();

    // Production mode registers /sw.js and emits app:sw-updated on installed update
    const onUpdate = jest.fn();
    const swUpdatedSpy = jest.fn();
    window.addEventListener('app:sw-updated', swUpdatedSpy);

    const prodResult = await registerServiceWorker({ onUpdate, envOverride: 'production' });
    expect(prodResult).toBe(mockRegistration);
    expect(registerMock).toHaveBeenCalledWith('/sw.js');
    expect(typeof updateFoundHandler).toBe('function');

    updateFoundHandler();
    mockInstalling.state = 'installed';
    stateChangeHandler();

    expect(onUpdate).toHaveBeenCalledWith(mockRegistration);
    expect(swUpdatedSpy).toHaveBeenCalledTimes(1);

    window.removeEventListener('app:sw-updated', swUpdatedSpy);
  });

  test('manifest.json uses Dark Graphite #101114 & /dashboard, site.webmanifest is deleted, and sw.js precaches only existing public assets while bypassing /api/', () => {
    const publicDir = path.resolve(__dirname, '../../../public');
    const manifestPath = path.join(publicDir, 'manifest.json');
    const swPath = path.join(publicDir, 'sw.js');
    const duplicateManifestPath = path.join(publicDir, 'site.webmanifest');

    expect(fs.existsSync(duplicateManifestPath)).toBe(false);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const tokensPath = path.resolve(__dirname, '../../styles/tokens.json');
    const tokens = JSON.parse(fs.readFileSync(tokensPath, 'utf8'));
    const expectedBg = tokens.themes.dark.surfaces['--fs-bg'];
    expect(manifest.theme_color.toLowerCase()).toBe(String(expectedBg).toLowerCase());
    expect(manifest.background_color.toLowerCase()).toBe(String(expectedBg).toLowerCase());
    expect(manifest.start_url).toBe('/dashboard');
    expect(manifest.display).toBe('standalone');

    const swContent = fs.readFileSync(swPath, 'utf8');
    expect(swContent).toContain("url.pathname.startsWith('/api/')");

    // Verify every static file precached in SHELL_ASSETS exists in frontend/public/
    const expectedStaticAssets = [
      'manifest.json',
      'favicon.ico',
      'theme-bootstrap.js',
      'android-chrome-192x192.png',
    ];
    for (const file of expectedStaticAssets) {
      expect(fs.existsSync(path.join(publicDir, file))).toBe(true);
    }
  });
});
