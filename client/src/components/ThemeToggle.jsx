import { useTheme } from '../features/theme/useTheme.js';
import { MoonIcon, SunIcon } from './icons/index.jsx';

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const nextLabel = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={nextLabel}
      title={nextLabel}
      className="grid size-10 shrink-0 place-items-center rounded-md text-ink-2 hover:bg-surface-2 hover:text-ink"
    >
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}
