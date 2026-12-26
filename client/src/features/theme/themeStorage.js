import { readStorage, writeStorage } from '../../lib/storage.js';

// Same key and rules as public/theme-init.js, which applies the theme before
// the first paint.
export const THEME_KEY = 'krikbuzz-theme';

export function readSavedTheme() {
  const saved = readStorage(THEME_KEY);
  return saved === 'light' || saved === 'dark' ? saved : null;
}

export function systemTheme() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function saveTheme(theme) {
  writeStorage(THEME_KEY, theme);
}

export function applyTheme(theme, root = document.documentElement) {
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#060d1a' : '#0b1f4d');
}
