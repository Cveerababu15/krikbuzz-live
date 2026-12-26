import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../auth/AuthContext.js';
import { authValue } from '../../test/authValue.js';
import { isTied, rankText, yourPositionText } from './leaderboardRules.js';
import { LeaderboardCompact, LeaderboardTable } from './LeaderboardTable.jsx';

const api = vi.hoisted(() => ({ getLeaderboard: vi.fn(), LEADERBOARD_LIMIT: 50 }));
vi.mock('../../api/predictions.js', () => api);
const { useLeaderboard } = await import('./useLeaderboard.js');
const { LeaderboardSection } = await import('./LeaderboardView.jsx');

const entries = [
  { rank: 1, userId: 'u1', name: 'Asha', points: 23, predictions: 4, exact: 2, adjacent: 1 },
  { rank: 2, userId: 'u2', name: 'Ravi', points: 13, predictions: 3, exact: 1, adjacent: 1 },
  { rank: 2, userId: 'u3', name: 'Zoya', points: 13, predictions: 2, exact: 1, adjacent: 1 },
  { rank: 4, userId: 'u4', name: 'Kiran', points: 3, predictions: 1, exact: 0, adjacent: 1 },
];

// A block body: returning the mock would make Vitest call it as a cleanup function.
beforeEach(() => {
  api.getLeaderboard.mockReset();
});

describe('ranks and ties', () => {
  it('shows a rank shared with a neighbour as "=n"', () => {
    expect(entries.map((_, index) => rankText(entries, index))).toEqual(['1', '=2', '=2', '4']);
    expect(isTied(entries, 0)).toBe(false);
  });
});

describe('yourPositionText', () => {
  const fan = { id: 'u9', role: 'fan' };
  it('says nothing for fans in the list, visitors and admins', () => {
    expect(yourPositionText({ entries, user: { id: 'u2', role: 'fan' }, myPredictions: [], limit: 50 })).toBeNull();
    expect(yourPositionText({ entries, user: null, myPredictions: [], limit: 50 })).toBeNull();
    expect(yourPositionText({ entries, user: { id: 'a', role: 'admin' }, myPredictions: [], limit: 50 })).toBeNull();
  });

  it('never invents a rank for a fan outside the list', () => {
    expect(yourPositionText({ entries, user: fan, myPredictions: [{ status: 'pending' }], limit: 50 })).toBe('You join the leaderboard once one of your predicted overs is scored.');
    expect(yourPositionText({ entries, user: fan, myPredictions: [{ status: 'scored' }], limit: 50 })).toBe("You're outside the top 50 right now.");
  });
});

describe('LeaderboardTable', () => {
  it('shows ranks, points and statistics, and highlights the current user', () => {
    render(<LeaderboardTable entries={entries} currentUserId="u3" />);
    const rows = within(screen.getByRole('table', { name: 'Leaderboard' })).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    expect(rows[2]).toHaveTextContent('=2');
    expect(rows[2]).toHaveTextContent('ZoyaYou');
    expect(rows[2]).toHaveAttribute('aria-current', 'true');
    expect(rows[0]).not.toHaveAttribute('aria-current');
    expect(within(rows[0]).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['1', '23', '4', '2', '1']);
  });

  it('compact view lists at most the top 10', () => {
    const many = Array.from({ length: 14 }, (_, index) => ({ rank: index + 1, userId: `u${index}`, name: `Fan ${index}`, points: 50 - index, predictions: 1, exact: 0, adjacent: 0 }));
    render(<LeaderboardCompact entries={many} />);
    expect(within(screen.getByRole('list', { name: 'Top 10 fans' })).getAllByRole('listitem')).toHaveLength(10);
  });
});

describe('LeaderboardSection', () => {
  function renderSection(leaderboard, user = null, myPredictions = []) {
    const refresh = vi.fn();
    render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue(user)}>
          <LeaderboardSection leaderboard={leaderboard} refresh={refresh} myPredictions={myPredictions} />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    return refresh;
  }

  it('shows loading, empty and error states', async () => {
    renderSection({ status: 'loading', entries: [] });
    expect(screen.getByRole('status', { name: 'Loading leaderboard' })).toBeInTheDocument();
  });

  it('shows an empty state before anything is scored', () => {
    renderSection({ status: 'ready', entries: [] });
    expect(screen.getByText('No rankings yet')).toBeInTheDocument();
  });

  it('shows an error with retry', async () => {
    const refresh = renderSection({ status: 'error', error: { message: 'offline' }, entries: [] });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refresh).toHaveBeenCalled();
  });

  it('tells a fan outside the list where they stand', () => {
    renderSection({ status: 'ready', entries }, { id: 'u9', role: 'fan', name: 'Me' }, [{ status: 'scored' }]);
    expect(screen.getByText("You're outside the top 50 right now.")).toBeInTheDocument();
  });
});

describe('useLeaderboard', () => {
  const renderBoard = (props = {}) =>
    renderHook((overrides) => useLeaderboard({ matchId: 'demo', enabled: true, connectionStatus: 'connecting', completionKey: 'k0', refreshMs: 30, ...props, ...overrides }), { initialProps: {} });

  it('loads the top 50', async () => {
    api.getLeaderboard.mockResolvedValue({ matchId: 'demo', leaderboard: entries });
    const { result } = renderBoard();
    await waitFor(() => expect(result.current.leaderboard.status).toBe('ready'));
    expect(api.getLeaderboard).toHaveBeenCalledWith('demo', { limit: 50 });
    expect(result.current.leaderboard.entries).toHaveLength(4);
  });

  it('refreshes after an over completes and when the connection comes up', async () => {
    api.getLeaderboard.mockResolvedValue({ matchId: 'demo', leaderboard: entries });
    const { result, rerender } = renderBoard();
    await waitFor(() => expect(result.current.leaderboard.status).toBe('ready'));
    rerender({ completionKey: 'k1' });
    await waitFor(() => expect(api.getLeaderboard).toHaveBeenCalledTimes(2));
    rerender({ completionKey: 'k1', connectionStatus: 'live' });
    await waitFor(() => expect(api.getLeaderboard).toHaveBeenCalledTimes(3));
  });

  it('refreshes when the tab becomes visible again', async () => {
    api.getLeaderboard.mockResolvedValue({ matchId: 'demo', leaderboard: [] });
    const { result } = renderBoard();
    await waitFor(() => expect(result.current.leaderboard.status).toBe('ready'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(api.getLeaderboard).toHaveBeenCalledTimes(2));
    delete document.visibilityState;
  });

  it('keeps the last list when a refresh fails', async () => {
    api.getLeaderboard.mockResolvedValueOnce({ matchId: 'demo', leaderboard: entries }).mockRejectedValueOnce({ kind: 'network', message: 'offline' });
    const { result } = renderBoard();
    await waitFor(() => expect(result.current.leaderboard.status).toBe('ready'));
    await act(() => result.current.refresh());
    expect(result.current.leaderboard).toMatchObject({ status: 'ready', error: { kind: 'network' } });
    expect(result.current.leaderboard.entries).toHaveLength(4);
  });
});
