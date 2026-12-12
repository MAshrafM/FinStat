import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { THEME_MAP } from '../styles/themeManifest.generated';

const PRIVACY_STORAGE_KEY = 'fs-privacy-mode';

const ThemeContext = createContext({
  theme: 'dark',
  setTheme: () => {},
  availableThemes: Object.keys(THEME_MAP),
  privacyMode: false,
  setPrivacyMode: () => {},
  togglePrivacyMode: () => {},
});

function applyPrivacyToDom(enabled) {
  if (typeof document === 'undefined') return;
  if (enabled) {
    document.documentElement.dataset.fsPrivacy = 'true';
  } else {
    delete document.documentElement.dataset.fsPrivacy;
  }
}

function resolveInitialPrivacyMode() {
  let fromStorage = null;
  try {
    fromStorage =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(PRIVACY_STORAGE_KEY)
        : null;
  } catch (e) {
    fromStorage = null;
  }
  const enabled = fromStorage === 'true';
  applyPrivacyToDom(enabled);
  return enabled;
}

function isValidTheme(id, map) {
  return Boolean(id) && Object.prototype.hasOwnProperty.call(map, id);
}

function applyThemeToDom(next, map) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.fsTheme = next;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && map[next]) {
    meta.setAttribute('content', map[next]);
  }
}

function resolveInitialTheme(map) {
  const fromDom =
    typeof document !== 'undefined'
      ? document.documentElement.dataset.fsTheme
      : undefined;
  if (isValidTheme(fromDom, map)) {
    applyThemeToDom(fromDom, map);
    return fromDom;
  }

  let fromStorage = null;
  try {
    fromStorage =
      typeof window !== 'undefined'
        ? window.localStorage.getItem('fs-theme')
        : null;
  } catch (e) {
    fromStorage = null;
  }

  const resolved = isValidTheme(fromStorage, map) ? fromStorage : 'dark';
  applyThemeToDom(resolved, map);
  return resolved;
}

export function ThemeProvider({ children }) {
  const themeMap = useMemo(
    () => (typeof window !== 'undefined' && window.__FS_THEME_MAP__) || THEME_MAP,
    []
  );

  const [theme, setThemeState] = useState(() => resolveInitialTheme(themeMap));
  const [privacyMode, setPrivacyModeState] = useState(() => resolveInitialPrivacyMode());

  const availableThemes = useMemo(() => Object.keys(themeMap), [themeMap]);

  const setPrivacyMode = useCallback((next) => {
    const enabled = Boolean(next);
    applyPrivacyToDom(enabled);
    try {
      window.localStorage.setItem(PRIVACY_STORAGE_KEY, String(enabled));
    } catch (e) {
      // Fall through to update React state even if storage is blocked
    }
    setPrivacyModeState(enabled);
  }, []);

  const togglePrivacyMode = useCallback(() => {
    setPrivacyModeState((prev) => {
      const enabled = !prev;
      applyPrivacyToDom(enabled);
      try {
        window.localStorage.setItem(PRIVACY_STORAGE_KEY, String(enabled));
      } catch (e) {
        // Fall through to update React state even if storage is blocked
      }
      return enabled;
    });
  }, []);

  const setTheme = useCallback(
    (next) => {
      if (!isValidTheme(next, themeMap)) return;
      applyThemeToDom(next, themeMap);
      try {
        window.localStorage.setItem('fs-theme', next);
      } catch (e) {
        // Fall through to update React state even if storage is blocked
      }
      setThemeState(next);
    },
    [themeMap]
  );

  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key === null) {
        applyThemeToDom('dark', themeMap);
        setThemeState('dark');
        applyPrivacyToDom(false);
        setPrivacyModeState(false);
        return;
      }
      if (event.key === PRIVACY_STORAGE_KEY) {
        const enabled = event.newValue === 'true';
        applyPrivacyToDom(enabled);
        setPrivacyModeState(enabled);
        return;
      }
      if (event.key !== 'fs-theme') return;
      if (event.newValue === null) {
        applyThemeToDom('dark', themeMap);
        setThemeState('dark');
        return;
      }
      if (isValidTheme(event.newValue, themeMap)) {
        applyThemeToDom(event.newValue, themeMap);
        setThemeState(event.newValue);
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [themeMap]);

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      availableThemes,
      privacyMode,
      setPrivacyMode,
      togglePrivacyMode,
    }),
    [theme, setTheme, availableThemes, privacyMode, setPrivacyMode, togglePrivacyMode]
  );

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
