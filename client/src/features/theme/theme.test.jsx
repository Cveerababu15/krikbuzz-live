import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ThemeProvider } from './ThemeProvider.jsx';
import { ThemeToggle } from '../../components/ThemeToggle.jsx';
import { THEME_KEY } from './themeStorage.js';

describe('theme', () => {
  it('starts from the theme set before paint and toggles, saving the choice', async () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>,
    );
    const toggle = screen.getByRole('button', { name: 'Switch to light theme' });
    await userEvent.click(toggle);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');
    expect(document.documentElement.classList.contains('theme-switching')).toBe(true);
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeInTheDocument();
  });
});
