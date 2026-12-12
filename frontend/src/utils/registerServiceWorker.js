// frontend/src/utils/registerServiceWorker.js
import { getNodeEnv } from '../config/env';

/**
 * Registers the FinStat PWA Phase 1 Service Worker (/sw.js) in production builds only.
 * Attaches an `updatefound` listener emitting a passive `app:sw-updated` event without
 * interfering with ConnectionContext's `online`/`offline` listeners.
 *
 * @param {{ onUpdate?: Function, envOverride?: string }} [options]
 * @returns {Promise<ServiceWorkerRegistration|null>}
 */
export function registerServiceWorker({ onUpdate, envOverride } = {}) {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return Promise.resolve(null);
  }
  if (!('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }

  const currentEnv = envOverride !== undefined ? envOverride : getNodeEnv();
  if (currentEnv !== 'production') {
    return Promise.resolve(null);
  }

  const performRegistration = () =>
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        if (registration && typeof registration.addEventListener === 'function') {
          registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing || typeof installing.addEventListener !== 'function') return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                if (typeof onUpdate === 'function') {
                  onUpdate(registration);
                }
                if (typeof window.dispatchEvent === 'function') {
                  window.dispatchEvent(
                    new CustomEvent('app:sw-updated', { detail: { registration } })
                  );
                }
              }
            });
          });
        }
        return registration;
      })
      .catch(() => null);

  if (document.readyState === 'complete') {
    return performRegistration();
  }

  return new Promise((resolve) => {
    window.addEventListener(
      'load',
      () => {
        performRegistration().then(resolve);
      },
      { once: true }
    );
  });
}

export default registerServiceWorker;
