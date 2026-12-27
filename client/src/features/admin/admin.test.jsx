import { render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../auth/AuthContext.js';
import { authValue } from '../../test/authValue.js';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';
import { aiActivity, formatUptime, heartbeat, isNotableBall } from './adminRules.js';

const matchesApi = vi.hoisted(() => ({ listMatches: vi.fn(), getBallPage: vi.fn(), startSimulation: vi.fn() }));
const commentaryApi = vi.hoisted(() => ({ getCommentaryPage: vi.fn() }));
const chatApi = vi.hoisted(() => ({ getChatHistory: vi.fn() }));
const predictionsApi = vi.hoisted(() => ({ getLeaderboard: vi.fn() }));
const systemApi = vi.hoisted(() => ({ getServerHealth: vi.fn() }));
vi.mock('../../api/matches.js', () => matchesApi);
vi.mock('../../api/commentary.js', () => commentaryApi);
vi.mock('../../api/chat.js', () => chatApi);
vi.mock('../../api/predictions.js', () => predictionsApi);
vi.mock('../../api/system.js', () => systemApi);
const { useAdminOverview } = await import('./useAdminOverview.js');
const { AdminPage } = await import('./AdminPage.jsx');
const { routes } = await import('../../app/router.jsx');
const { AuthProvider } = await import('../auth/AuthProvider.jsx');
const { ThemeProvider } = await import('../theme/ThemeProvider.jsx');
const { saveSession } = await import('../auth/tokenStorage.js');
const { tokenExpiringIn } = await import('../../test/jwt.js');

const NOW = Date.parse('2026-12-26T12:00:00Z');
const liveMatch = { ...makeSummary({ lastSeq: 40 }), id: 'demo' };

describe('adminRules', () => {
  it('classifies the simulator heartbeat', () => {
    expect(heartbeat(liveMatch, new Date(NOW - 3000).toISOString(), NOW)).toMatchObject({ state: 'bowling', label: 'Bowling: last ball 3s ago' });
    expect(heartbeat(liveMatch, new Date(NOW - 125000).toISOString(), NOW)).toMatchObject({ state: 'idle', label: 'Idle: last ball 2m 5s ago' });
    expect(heartbeat(liveMatch, null, NOW).state).toBe('waiting');
    expect(heartbeat({ ...liveMatch, status: 'completed' }, null, NOW).label).toBe('Match completed');
  });

  it('formats uptime', () => {
    expect(formatUptime(42)).toBe('0m 42s');
    expect(formatUptime(3720)).toBe('1h 2m');
    expect(formatUptime(90061)).toBe('1d 1h 1m');
    expect(formatUptime(undefined)).toBe('–');
  });

  it('counts notable balls the way the server does (wickets, fours and sixes off the bat)', () => {
    const bowl = createInningsBuilder();
    expect(isNotableBall(bowl({ runs: 4 }))).toBe(true);
    expect(isNotableBall(bowl({ extra: 'noBall', runs: 6 }))).toBe(true);
    expect(isNotableBall(bowl({ extra: 'bye', extraRuns: 4 }))).toBe(false);
    expect(isNotableBall(bowl({ wicket: { kind: 'bowled', playerOut: null } }))).toBe(true);
    expect(isNotableBall(bowl({ runs: 1 }))).toBe(false);
  });

  it('measures AI activity on notable balls only', () => {
    const bowl = createInningsBuilder();
    const balls = [bowl({ runs: 4 }), bowl({ runs: 1 }), bowl({ runs: 6 }), bowl({ wicket: { kind: 'lbw', playerOut: null } })];
    const line = (seq, source) => ({ seq, text: 'x', source });
    expect(aiActivity(balls, [line(1, 'ai'), line(2, 'template'), line(3, 'ai'), line(4, 'ai')])).toEqual({ notable: 3, ai: 3, state: 'active' });
    expect(aiActivity(balls, [line(1, 'template'), line(2, 'template'), line(3, 'template')])).toMatchObject({ ai: 0, state: 'none' });
    expect(aiActivity(balls, [line(1, 'ai'), line(3, 'template')])).toMatchObject({ notable: 2, state: 'partial' });
    expect(aiActivity([bowl({ runs: 1 })], [line(5, 'template')]).state).toBe('noData');
  });
});

function mockEverything() {
  const bowl = createInningsBuilder({ startSeq: 1 });
  const balls = [bowl({ runs: 4 }), bowl({ runs: 1 })];
  matchesApi.listMatches.mockResolvedValue([liveMatch]);
  matchesApi.getBallPage.mockResolvedValue({ balls, nextSince: 2, hasMore: false });
  systemApi.getServerHealth.mockResolvedValue({ status: 'ok', database: 'connected', uptimeSeconds: 3720 });
  commentaryApi.getCommentaryPage.mockResolvedValue({ commentary: [{ seq: 1, text: 'FOUR', source: 'template' }, { seq: 2, text: 'one', source: 'template' }] });
  chatApi.getChatHistory.mockResolvedValue({ messages: [{ id: 'm1', user: { id: 'u', name: 'Asha' }, text: 'Hello', createdAt: '2026-12-26T11:59:00Z' }] });
  predictionsApi.getLeaderboard.mockResolvedValue({ leaderboard: [{ rank: 1, userId: 'u', name: 'Asha', points: 10, predictions: 1, exact: 1, adjacent: 0 }] });
}

beforeEach(() => {
  for (const mod of [matchesApi, commentaryApi, chatApi, predictionsApi, systemApi]) Object.values(mod).forEach((fn) => fn.mockReset());
});

describe('useAdminOverview', () => {
  it('loads every section from the existing endpoints', async () => {
    mockEverything();
    const { result } = renderHook(() => useAdminOverview({ pollMs: 60000 }));
    await waitFor(() => expect(result.current.overview.status).toBe('ready'));
    const { overview } = result.current;
    expect(overview.featuredId).toBe('demo');
    expect(overview.health.status).toBe('ok');
    expect(overview.latestBallAt.demo).toBeDefined();
    expect(overview.chat.data.messages).toHaveLength(1);
    expect(overview.leaderboard.data.leaderboard).toHaveLength(1);
    expect(matchesApi.getBallPage).toHaveBeenCalledWith('demo', { since: 39, limit: 1 });
    expect(commentaryApi.getCommentaryPage).toHaveBeenCalledWith('demo', { since: 0, limit: 40 });
  });

  it('keeps the other sections when one endpoint fails', async () => {
    mockEverything();
    systemApi.getServerHealth.mockRejectedValue({ kind: 'network', message: 'offline' });
    chatApi.getChatHistory.mockRejectedValue({ kind: 'http', status: 500, message: 'Internal server error' });
    const { result } = renderHook(() => useAdminOverview({ pollMs: 60000 }));
    await waitFor(() => expect(result.current.overview.status).toBe('ready'));
    expect(result.current.overview.healthError).toMatchObject({ kind: 'network' });
    expect(result.current.overview.chat.error).toMatchObject({ status: 500 });
    expect(result.current.overview.leaderboard.data.leaderboard).toHaveLength(1);
  });

  it('starts or resumes a simulation and reports the result', async () => {
    mockEverything();
    matchesApi.startSimulation.mockResolvedValue({ matchId: 'demo', simulating: true, started: false });
    const { result } = renderHook(() => useAdminOverview({ pollMs: 60000 }));
    await waitFor(() => expect(result.current.overview.status).toBe('ready'));
    await result.current.simulate('demo');
    await waitFor(() => expect(result.current.actions.results.demo).toMatchObject({ tone: 'success', text: 'This server was already simulating the match.' }));
  });
});

describe('AdminPage', () => {
  it('shows matches with heartbeat, health, AI activity, read-only chat and the leaderboard', async () => {
    mockEverything();
    render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue({ id: 'a', name: 'Admin', role: 'admin' })}>
          <AdminPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Mumbai Mavericks vs Chennai Chargers')).toBeInTheDocument();
    expect(screen.getByText(/Bowling: last ball|Idle: last ball/)).toBeInTheDocument();
    expect(screen.getByText('OK')).toBeInTheDocument();
    expect(screen.getByText('1h 2m')).toBeInTheDocument();
    expect(screen.getByText(/0 of 1/)).toBeInTheDocument(); // one notable ball, template line
    expect(within(screen.getByRole('log', { name: 'Fan chat messages' })).getByText('Hello')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument(); // read only
    expect(within(screen.getByRole('list', { name: 'Top 10 fans' })).getByText('Asha')).toBeInTheDocument();
    expect(screen.getByText(/no endpoints to stop a simulation/)).toBeInTheDocument();
  });

  it('starts a simulation from the matches card', async () => {
    mockEverything();
    matchesApi.startSimulation.mockResolvedValue({ matchId: 'demo', simulating: true, started: true });
    render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue({ id: 'a', name: 'Admin', role: 'admin' })}>
          <AdminPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Start \/ resume/ }));
    expect(matchesApi.startSimulation).toHaveBeenCalledWith('demo');
    expect(await screen.findByText(/Simulation started on this server/)).toBeInTheDocument();
  });

  it('shows a refused start (for example 403) as an alert and lets the admin try again', async () => {
    mockEverything();
    matchesApi.startSimulation.mockRejectedValue({ kind: 'http', status: 403, message: 'Admin access required' });
    render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue({ id: 'a', name: 'Admin', role: 'admin' })}>
          <AdminPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    const button = await screen.findByRole('button', { name: /Start \/ resume/ });
    await userEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Admin access required');
    expect(screen.getByRole('button', { name: /Start \/ resume/ })).toBeEnabled();
    expect(screen.queryByRole('status', { name: /Admin access required/ })).not.toBeInTheDocument();
  });

  it('shows an error with Retry when the match list fails, and recovers', async () => {
    mockEverything();
    matchesApi.listMatches.mockRejectedValueOnce({ kind: 'network', message: "Can't reach the Krikbuzz server." });
    render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue({ id: 'a', name: 'Admin', role: 'admin' })}>
          <AdminPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Couldn't load matches")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(await screen.findByText('Mumbai Mavericks vs Chennai Chargers')).toBeInTheDocument();
  });

  it('shows a degraded server', async () => {
    mockEverything();
    systemApi.getServerHealth.mockResolvedValue({ status: 'degraded', database: 'disconnected', uptimeSeconds: 10 });
    render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue({ id: 'a', name: 'Admin', role: 'admin' })}>
          <AdminPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Degraded')).toBeInTheDocument();
    expect(screen.getByText('disconnected')).toBeInTheDocument();
  });
});

describe('admin access on the real routes', () => {
  function renderApp(path) {
    const router = createMemoryRouter(routes, { initialEntries: [path] });
    render(
      <ThemeProvider>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </ThemeProvider>,
    );
  }

  it('shows a fan the access-denied page and no admin link', () => {
    mockEverything();
    saveSession({ token: tokenExpiringIn(3600), user: { id: 'f1', name: 'Fan', email: 'f@example.com', role: 'fan' } });
    renderApp('/admin');
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
  });

  it('shows an admin the dashboard and the admin link', async () => {
    mockEverything();
    saveSession({ token: tokenExpiringIn(3600, { role: 'admin' }), user: { id: 'a1', name: 'Admin One', email: 'a@example.com', role: 'admin' } });
    renderApp('/admin');
    expect(await screen.findByRole('heading', { name: 'Admin dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin');
  });

  it('sends a signed-out visitor to log in', () => {
    renderApp('/admin');
    expect(screen.getByRole('heading', { name: 'Log in' })).toBeInTheDocument();
  });
});
