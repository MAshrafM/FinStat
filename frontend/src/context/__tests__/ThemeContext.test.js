import React, { useLayoutEffect } from 'react';
import { render, screen, act } from '@testing-library/react';
import { ThemeProvider, useTheme } from '../ThemeContext';

const HASH = String.fromCharCode(35);
const THEME_BG_BY_ID = {
  dark: `${HASH}101114`,
  light: `${HASH}f4f6f8`,
  'blue-glass': `${HASH}071124`,
  'green-glass': `${HASH}d1fae5`,
};
const DARK_META = `${HASH}0c0d0f`;
const LIGHT_META = `${HASH}ffffff`;
const BLUE_GLASS_META = `${HASH}071124`;

function spyComputedStyleByDataset() {
  return jest.spyOn(window, 'getComputedStyle').mockImplementation(() => ({
    getPropertyValue: (prop) => {
      if (prop === '--fs-bg') {
        const active = document.documentElement.dataset.fsTheme || 'dark';
        return THEME_BG_BY_ID[active] || '';
      }
      return '';
    },
  }));
}

function ThemeConsumer({ onLayoutRead }) {
  const { theme, setTheme, availableThemes } = useTheme();

  useLayoutEffect(() => {
    if (onLayoutRead) {
      onLayoutRead({
        theme,
        domAttr: document.documentElement.dataset.fsTheme,
        computedBg: window.getComputedStyle(document.documentElement).getPropertyValue('--fs-bg').trim(),
      });
    }
  }, [theme, onLayoutRead]);

  return (
    <div>
      <span data-testid="active-theme">{theme}</span>
      <span data-testid="theme-count">{availableThemes.length}</span>
      <button type="button" onClick={() => setTheme('light')}>
        Switch Light
      </button>
      <button type="button" onClick={() => setTheme('invalid-id')}>
        Switch Invalid
      </button>
    </div>
  );
}

describe('ThemeContext', () => {
  const createdMetas = [];

  const appendThemeMeta = (content) => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', content);
    document.head.appendChild(meta);
    createdMetas.push(meta);
    return meta;
  };

  afterEach(() => {
    delete document.documentElement.dataset.fsTheme;
    while (createdMetas.length > 0) {
      createdMetas.pop().remove();
    }
    window.localStorage.clear();
    delete window.__FS_THEME_MAP__;
    jest.restoreAllMocks();
  });

  it('defaults to dark without writing localStorage on mount', () => {
    const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');
    render(
      <ThemeProvider>
        <ThemeConsumer />
      </ThemeProvider>
    );

    expect(screen.getByTestId('active-theme')).toHaveTextContent('dark');
    expect(document.documentElement.dataset.fsTheme).toBe('dark');
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('updates dataset.fsTheme, meta theme-color, and localStorage on setTheme, and tolerates missing meta', () => {
    render(
      <ThemeProvider>
        <ThemeConsumer />
      </ThemeProvider>
    );

    act(() => {
      screen.getByText('Switch Light').click();
    });

    expect(screen.getByTestId('active-theme')).toHaveTextContent('light');
    expect(document.documentElement.dataset.fsTheme).toBe('light');
    expect(window.localStorage.getItem('fs-theme')).toBe('light');

    const meta = appendThemeMeta(DARK_META);

    act(() => {
      screen.getByText('Switch Light').click();
    });

    expect(meta.getAttribute('content')).toBe(LIGHT_META);
  });

  it('ignores invalid theme IDs with zero DOM and localStorage writes', () => {
    const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');
    render(
      <ThemeProvider>
        <ThemeConsumer />
      </ThemeProvider>
    );

    act(() => {
      screen.getByText('Switch Invalid').click();
    });

    expect(screen.getByTestId('active-theme')).toHaveTextContent('dark');
    expect(document.documentElement.dataset.fsTheme).toBe('dark');
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('writes dataset.fsTheme before child useLayoutEffect runs on setTheme (B7/VB-1)', () => {
    spyComputedStyleByDataset();
    const layoutReads = [];

    render(
      <ThemeProvider>
        <ThemeConsumer onLayoutRead={(snap) => layoutReads.push(snap)} />
      </ThemeProvider>
    );

    act(() => {
      screen.getByText('Switch Light').click();
    });

    const last = layoutReads[layoutReads.length - 1];
    expect(last).toEqual({
      theme: 'light',
      domAttr: 'light',
      computedBg: THEME_BG_BY_ID.light,
    });
  });

  it('resolves from localStorage and syncs DOM before child useLayoutEffect when __FS_THEME_MAP__ is missing (B15/A-1/VB-1)', () => {
    window.__FS_THEME_MAP__ = undefined;
    window.localStorage.setItem('fs-theme', 'blue-glass');
    const meta = appendThemeMeta(DARK_META);

    spyComputedStyleByDataset();
    const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');
    const layoutReads = [];

    render(
      <ThemeProvider>
        <ThemeConsumer onLayoutRead={(snap) => layoutReads.push(snap)} />
      </ThemeProvider>
    );

    expect(screen.getByTestId('theme-count')).toHaveTextContent('4');
    expect(layoutReads[0]).toEqual({
      theme: 'blue-glass',
      domAttr: 'blue-glass',
      computedBg: THEME_BG_BY_ID['blue-glass'],
    });
    expect(meta.getAttribute('content')).toBe(BLUE_GLASS_META);
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('degrades cleanly to in-memory state when localStorage throws', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Blocked');
    });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Blocked');
    });

    render(
      <ThemeProvider>
        <ThemeConsumer />
      </ThemeProvider>
    );

    expect(screen.getByTestId('active-theme')).toHaveTextContent('dark');
    act(() => {
      screen.getByText('Switch Light').click();
    });
    expect(screen.getByTestId('active-theme')).toHaveTextContent('light');
    expect(document.documentElement.dataset.fsTheme).toBe('light');
  });

  it('reverts to dark without writing localStorage on storage clear or removeItem events', () => {
    const meta = appendThemeMeta(DARK_META);

    render(
      <ThemeProvider>
        <ThemeConsumer />
      </ThemeProvider>
    );

    act(() => {
      screen.getByText('Switch Light').click();
    });
    expect(meta.getAttribute('content')).toBe(LIGHT_META);

    const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'fs-theme', newValue: null })
      );
    });
    expect(screen.getByTestId('active-theme')).toHaveTextContent('dark');
    expect(document.documentElement.dataset.fsTheme).toBe('dark');
    expect(meta.getAttribute('content')).toBe(DARK_META);
    expect(setItemSpy).not.toHaveBeenCalled();

    act(() => {
      screen.getByText('Switch Light').click();
    });
    setItemSpy.mockClear();

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    expect(screen.getByTestId('active-theme')).toHaveTextContent('dark');
    expect(document.documentElement.dataset.fsTheme).toBe('dark');
    expect(meta.getAttribute('content')).toBe(DARK_META);
    expect(setItemSpy).not.toHaveBeenCalled();
  });
});
