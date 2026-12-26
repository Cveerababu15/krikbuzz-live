import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ThemeContext } from './ThemeContext.js';
import { THEME_KEY, applyTheme, readSavedTheme, saveTheme, systemTheme } from './themeStorage.js';

const SWITCH_CLASS = 'theme-switching';
const SWITCH_MS = 260;

function initialTheme() {
  const fromDocument = document.documentElement.getAttribute('data-theme');
  if (fromDocument === 'light' || fromDocument === 'dark') return fromDocument;
  return readSavedTheme() ?? systemTheme();
}

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(initialTheme);
  const [hasExplicitChoice, setHasExplicitChoice] = useState(() => readSavedTheme() !== null);
  const switchTimer = useRef(null);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  // Follow the OS setting until the user picks a theme themselves.
  useEffect(() => {
    if (hasExplicitChoice || !window.matchMedia) return undefined;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event) => setThemeState(event.matches ? 'dark' : 'light');
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, [hasExplicitChoice]);

  // Another tab changed the theme.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== THEME_KEY) return;
      const saved = readSavedTheme();
      if (saved) {
        setHasExplicitChoice(true);
        setThemeState(saved);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => () => clearTimeout(switchTimer.current), []);

  const setTheme = useCallback((next) => {
    // Colours cross-fade only during the switch (see .theme-switching in index.css).
    const root = document.documentElement;
    root.classList.add(SWITCH_CLASS);
    clearTimeout(switchTimer.current);
    switchTimer.current = setTimeout(() => root.classList.remove(SWITCH_CLASS), SWITCH_MS);
    saveTheme(next);
    setHasExplicitChoice(true);
    setThemeState(next);
  }, []);

  const value = useMemo(
    () => ({ theme, setTheme, toggleTheme: () => setTheme(theme === 'dark' ? 'light' : 'dark') }),
    [theme, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
