import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from './AuthProvider.jsx';
import { GuestOnly, RequireAuth, RequireRole } from './RouteGuards.jsx';
import { LoginPage } from './LoginPage.jsx';
import { SignupPage } from './SignupPage.jsx';
import { AccountPage } from '../account/AccountPage.jsx';
import { LogoutRoute } from './LogoutRoute.jsx';
import { useAuth } from './useAuth.js';
import { saveSession, readSession } from './tokenStorage.js';
import { ApiError } from '../../api/errors.js';
import { adminUser, fanUser, tokenExpiringIn } from '../../test/jwt.js';

function fakeClient() {
  let handler = null;
  return {
    setUnauthorizedHandler: (next) => {
      handler = next;
      return () => {
        if (handler === next) handler = null;
      };
    },
    triggerUnauthorized: () => handler?.(new ApiError({ kind: 'http', status: 401, message: 'Invalid or expired token' })),
  };
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}</p>;
}

function Home() {
  const { user, notice } = useAuth();
  return (
    <div>
      <h1>Home</h1>
      <p>{user ? `Signed in as ${user.name}` : 'Signed out'}</p>
      {notice ? <p>{notice}</p> : null}
    </div>
  );
}

function renderAt(path, { api, client = fakeClient() } = {}) {
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: (
          <>
            <Where />
            <Outlet />
          </>
        ),
        children: [
          { index: true, element: <Home /> },
          { path: 'matches/demo', element: <h1>Match centre</h1> },
          { path: 'logout', element: <LogoutRoute /> },
          {
            element: <GuestOnly />,
            children: [
              { path: 'login', element: <LoginPage /> },
              { path: 'signup', element: <SignupPage /> },
            ],
          },
          {
            element: <RequireAuth />,
            children: [
              { path: 'account', element: <h1>Account page</h1> },
              { path: 'profile', element: <AccountPage /> },
              { element: <RequireRole role="admin" />, children: [{ path: 'admin', element: <h1>Admin page</h1> }] },
            ],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const view = render(
    <AuthProvider client={client} api={api ?? { loginRequest: vi.fn(), signupRequest: vi.fn() }}>
      <RouterProvider router={router} />
    </AuthProvider>,
  );
  return { ...view, router, client };
}


describe('route protection', () => {
  it('sends signed-out visitors from a protected page to login, then back after logging in', async () => {
    const token = tokenExpiringIn(3600);
    const api = { loginRequest: vi.fn().mockResolvedValue({ token, user: fanUser }), signupRequest: vi.fn() };
    renderAt('/account', { api });
    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByText('Log in to continue.')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByRole('heading', { name: 'Account page' })).toBeInTheDocument();
    expect(api.loginRequest).toHaveBeenCalledWith({ email: 'asha@example.com', password: 'secret123' }, expect.anything());
    expect(readSession()).toEqual({ token, user: fanUser });
  });

  it('shows a 403 page to a fan on an admin page', () => {
    saveSession({ token: tokenExpiringIn(3600), user: fanUser });
    renderAt('/admin');
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(screen.getByText(/needs an admin account/)).toBeInTheDocument();
  });

  it('lets an admin open the admin page', () => {
    saveSession({ token: tokenExpiringIn(3600, { role: 'admin' }), user: adminUser });
    renderAt('/admin');
    expect(screen.getByRole('heading', { name: 'Admin page' })).toBeInTheDocument();
  });

  it('sends a signed-out admin from /admin to login, then into the admin page after logging in', async () => {
    const token = tokenExpiringIn(3600, { role: 'admin' });
    const api = { loginRequest: vi.fn().mockResolvedValue({ token, user: adminUser }), signupRequest: vi.fn() };
    renderAt('/admin', { api });
    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Email'), 'admin@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'admin-pass-1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByRole('heading', { name: 'Admin page' })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/admin');
    expect(readSession()).toEqual({ token, user: adminUser });
  });

  it('shows access denied when a fan logs in from /admin', async () => {
    const api = { loginRequest: vi.fn().mockResolvedValue({ token: tokenExpiringIn(3600), user: fanUser }), signupRequest: vi.fn() };
    renderAt('/admin', { api });
    await userEvent.type(await screen.findByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Admin page' })).not.toBeInTheDocument();
  });

  it('redirects a signed-in user away from login', () => {
    saveSession({ token: tokenExpiringIn(3600), user: fanUser });
    renderAt('/login');
    expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument();
  });

  it('treats an expired stored session as signed out', () => {
    saveSession({ token: tokenExpiringIn(-10), user: fanUser });
    renderAt('/account');
    expect(screen.getByRole('heading', { name: 'Log in' })).toBeInTheDocument();
  });
});

describe('login', () => {
  it('checks the fields before sending anything', async () => {
    const api = { loginRequest: vi.fn(), signupRequest: vi.fn() };
    renderAt('/login', { api });
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Email')).toHaveFocus();
    expect(api.loginRequest).not.toHaveBeenCalled();
  });

  it('shows the server message for wrong credentials and stays signed out', async () => {
    const api = {
      loginRequest: vi.fn().mockRejectedValue(new ApiError({ kind: 'http', status: 401, message: 'Invalid email or password' })),
      signupRequest: vi.fn(),
    };
    renderAt('/login', { api });
    await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(readSession()).toBeNull();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeEnabled();
  });

  it('shows a network failure message', async () => {
    const api = {
      loginRequest: vi.fn().mockRejectedValue(new ApiError({ kind: 'network', message: "Can't reach the Krikbuzz server." })),
      signupRequest: vi.fn(),
    };
    renderAt('/login', { api });
    await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the Krikbuzz server.");
  });

  it('toggles password visibility', async () => {
    renderAt('/login');
    const password = screen.getByLabelText('Password');
    expect(password).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
  });
});

describe('signup', () => {
  it('creates an account with trimmed values and signs in', async () => {
    const token = tokenExpiringIn(3600);
    const api = { loginRequest: vi.fn(), signupRequest: vi.fn().mockResolvedValue({ token, user: fanUser }) };
    renderAt('/signup', { api });
    await userEvent.type(screen.getByLabelText('Display name'), '  Asha Fan ');
    await userEvent.type(screen.getByLabelText('Email'), ' asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Signed in as Asha Fan')).toBeInTheDocument();
    expect(api.signupRequest).toHaveBeenCalledWith({ name: 'Asha Fan', email: 'asha@example.com', password: 'secret123' }, expect.anything());
  });

  it('puts a 409 on the email field', async () => {
    const api = {
      loginRequest: vi.fn(),
      signupRequest: vi.fn().mockRejectedValue(new ApiError({ kind: 'http', status: 409, message: 'Email is already registered' })),
    };
    renderAt('/signup', { api });
    await userEvent.type(screen.getByLabelText('Display name'), 'Asha');
    await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('This email is already registered. Log in instead.')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveFocus();
  });

  it('maps server validation details to their fields', async () => {
    const api = {
      loginRequest: vi.fn(),
      signupRequest: vi.fn().mockRejectedValue(
        new ApiError({ kind: 'http', status: 400, message: 'Validation failed', details: ['email must be a valid email address'] }),
      ),
    };
    renderAt('/signup', { api });
    await userEvent.type(screen.getByLabelText('Display name'), 'Asha');
    await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Email must be a valid email address')).toBeInTheDocument();
  });
});

describe('session handling', () => {
  it('logging out on a protected page goes home, not to the login page', async () => {
    saveSession({ token: tokenExpiringIn(3600), user: fanUser });
    renderAt('/profile');
    expect(screen.getByRole('heading', { name: 'Your account' })).toBeInTheDocument();
    expect(screen.getByText('asha@example.com')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    expect(screen.getByText('Signed out')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/');
    expect(readSession()).toBeNull();
  });

  it('logs out with a notice when an authenticated request gets a 401', async () => {
    saveSession({ token: tokenExpiringIn(3600), user: fanUser });
    const { client } = renderAt('/');
    expect(screen.getByText('Signed in as Asha Fan')).toBeInTheDocument();
    client.triggerUnauthorized();
    expect(await screen.findByText('Signed out')).toBeInTheDocument();
    expect(screen.getByText(/Your session has expired/)).toBeInTheDocument();
    expect(readSession()).toBeNull();
  });

  it('follows a login or logout made in another tab', async () => {
    renderAt('/');
    expect(screen.getByText('Signed out')).toBeInTheDocument();
    saveSession({ token: tokenExpiringIn(3600), user: fanUser });
    window.dispatchEvent(new StorageEvent('storage', { key: 'krikbuzz-session' }));
    await waitFor(() => expect(screen.getByText('Signed in as Asha Fan')).toBeInTheDocument());
  });

  it('ends the session when the token expires while the page is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      saveSession({ token: tokenExpiringIn(90), user: fanUser });
      renderAt('/');
      expect(screen.getByText('Signed in as Asha Fan')).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(61000);
      expect(screen.getByText('Signed out')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
