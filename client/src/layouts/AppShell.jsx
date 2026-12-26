import { NavLink, Outlet, useLocation } from 'react-router';
import { Logo } from '../components/Logo.jsx';
import { ThemeToggle } from '../components/ThemeToggle.jsx';
import { ButtonLink } from '../components/Button.jsx';
import { useAuth } from '../features/auth/useAuth.js';
import { cx } from '../lib/cx.js';
import { ShieldIcon, UserIcon } from '../components/icons/index.jsx';

const NAV_LINK =
  'relative flex h-14 items-center px-1 font-display text-[0.9375rem] font-semibold uppercase tracking-[0.08em] text-muted hover:text-ink';
const NAV_ACTIVE = 'text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:bg-brand';

function SessionNotice() {
  const { notice, clearNotice } = useAuth();
  const { pathname } = useLocation();
  if (!notice || pathname === '/login') return null;
  return (
    <div role="status" className="border-b border-saffron/40 bg-saffron-soft">
      <div className="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm text-ink sm:px-6">
        <span>{notice}</span>
        <span className="flex gap-3">
          <NavLink to="/login" className="font-semibold text-brand underline-offset-2 hover:underline">
            Log in
          </NavLink>
          <button type="button" onClick={clearNotice} className="text-muted hover:text-ink">
            Dismiss
          </button>
        </span>
      </div>
    </div>
  );
}

function AccountArea() {
  const { user, isAdmin } = useAuth();
  if (!user) {
    return (
      <div className="flex items-center gap-1.5">
        <ButtonLink to="/login" variant="ghost" size="sm" viewTransition>
          Log in
        </ButtonLink>
        {/* The wrapper hides it below 400px: on the button itself, inline-flex would win over hidden. */}
        <span className="hidden xs:block">
          <ButtonLink to="/signup" variant="primary" size="sm" viewTransition>
            Sign up
          </ButtonLink>
        </span>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      {isAdmin ? (
        <NavLink
          to="/admin"
          viewTransition
          className={({ isActive }) =>
            cx('hidden items-center gap-1.5 rounded-md px-2.5 py-2 text-sm font-semibold sm:flex', isActive ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2')
          }
        >
          <ShieldIcon size={16} />
          Admin
        </NavLink>
      ) : null}
      <NavLink
        to="/account"
        viewTransition
        className={({ isActive }) =>
          cx('flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-semibold', isActive ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:bg-surface-2')
        }
        aria-label={`Account: ${user.name}`}
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-brand">
          <UserIcon size={15} />
        </span>
        <span className="hidden max-w-[10rem] truncate sm:inline">{user.name}</span>
      </NavLink>
    </div>
  );
}

export function AppShell() {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:font-semibold focus:text-ink focus:shadow-panel"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-line bg-surface">
        <div className="tricolour-rule" aria-hidden="true" />
        <div className="mx-auto flex h-14 max-w-[90rem] items-center gap-3 px-4 sm:gap-6 sm:px-6">
          <Logo />
          <nav aria-label="Main" className="hidden md:block">
            <ul className="flex items-center gap-5">
              <li>
                <NavLink to="/" end viewTransition className={({ isActive }) => cx(NAV_LINK, isActive && NAV_ACTIVE)}>
                  Matches
                </NavLink>
              </li>
            </ul>
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-1">
            <ThemeToggle />
            <AccountArea />
          </div>
        </div>
      </header>
      <SessionNotice />
      <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
        <Outlet />
      </main>
      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-[90rem] flex-col gap-1 px-4 py-5 text-sm text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span className="font-display font-semibold uppercase tracking-[0.08em] text-ink-2">Krikbuzz Live</span>
          <span>Ball-by-ball data from a simulated demo match. Scores update live.</span>
        </div>
      </footer>
    </>
  );
}
