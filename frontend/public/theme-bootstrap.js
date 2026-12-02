/* eslint-disable no-restricted-syntax */
(function applyInitialTheme() {
  /* fs-theme-map:start */
  window.__FS_THEME_MAP__ = {"dark":"#0c0d0f","light":"#ffffff","blue-glass":"#071124","green-glass":"#ccfbf1"};
  /* fs-theme-map:end */

  const map = window.__FS_THEME_MAP__ || {};
  let stored = null;
  try {
    stored = window.localStorage.getItem('fs-theme');
  } catch (e) {
    stored = null;
  }

  const theme =
    stored && Object.prototype.hasOwnProperty.call(map, stored)
      ? stored
      : 'dark';

  document.documentElement.dataset.fsTheme = theme;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && map[theme]) {
    meta.setAttribute('content', map[theme]);
  }
}());
