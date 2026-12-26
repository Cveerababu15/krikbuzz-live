import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';
import { fanUser, tokenExpiringIn } from '../../test/jwt.js';

// The assembled match centre on the real routes: API modules mocked, socket faked.
const matchesApi = vi.hoisted(() => ({ getMatch: vi.fn(), loadCycleBalls: vi.fn(), listMatches: vi.fn(), getBallPage: vi.fn(), startSimulation: vi.fn() }));
const commentaryApi = vi.hoisted(() => ({ getCommentaryPage: vi.fn() }));
const chatApi = vi.hoisted(() => ({ getChatHistory: vi.fn(), sendChatMessage: vi.fn(), MAX_CHAT_LENGTH: 280 }));
const predictionsApi = vi.hoisted(() => ({ getMyPredictions: vi.fn(), submitPrediction: vi.fn(), getLeaderboard: vi.fn(), LEADERBOARD_LIMIT: 50 }));
const askApi = vi.hoisted(() => ({ askMatchQuestion: vi.fn(), MAX_QUESTION_LENGTH: 300 }));
const sockets = vi.hoisted(() => []);
vi.mock('../../api/matches.js', () => matchesApi);
vi.mock('../../api/commentary.js', () => commentaryApi);
vi.mock('../../api/chat.js', () => chatApi);
vi.mock('../../api/predictions.js', () => predictionsApi);
vi.mock('../../api/ask.js', () => askApi);
vi.mock('../../live/matchSocket.js', async (importOriginal) => {
  const original = await importOriginal();
  class FakeMatchSocket {
    constructor(options) {
      this.options = options;
      sockets.push(this);
    }
    start() {
      this.options.onStatusChange({ status: 'live', retryAt: null, error: null });
    }
    stop() {}
    reconnectNow() {}
  }
  return { ...original, MatchSocket: FakeMatchSocket };
});

const { routes } = await import('../../app/router.jsx');
const { AuthProvider } = await import('../auth/AuthProvider.jsx');
const { ThemeProvider } = await import('../theme/ThemeProvider.jsx');
const { saveSession } = await import('../auth/tokenStorage.js');

function setScreen(large) {
  window.matchMedia = vi.fn(() => ({ matches: large, addEventListener() {}, removeEventListener() {} }));
}

function renderAt(path) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <ThemeProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ThemeProvider>,
  );
  return router;
}

beforeEach(() => {
  sockets.length = 0;
  const bowl = createInningsBuilder();
  const balls = [bowl({ runs: 4 }), bowl({ runs: 1 })];
  matchesApi.getMatch.mockResolvedValue({ ...makeSummary({ balls }), id: 'demo' });
  matchesApi.loadCycleBalls.mockResolvedValue({ balls, cycle: 1, lastSeq: 2 });
  commentaryApi.getCommentaryPage.mockResolvedValue({ matchId: 'demo', cycle: 1, commentary: [], nextSince: 2, pendingSeq: null, latestSeq: 2, hasMore: false });
  chatApi.getChatHistory.mockResolvedValue({ matchId: 'demo', messages: [{ id: 'm1', user: { id: 'u2', name: 'Ravi' }, text: 'Great start', createdAt: '2026-12-26T10:00:00Z' }] });
  predictionsApi.getMyPredictions.mockResolvedValue({ matchId: 'demo', cycle: 1, predictions: [] });
  predictionsApi.getLeaderboard.mockResolvedValue({ matchId: 'demo', leaderboard: [] });
  saveSession({ token: tokenExpiringIn(3600), user: fanUser });
});

afterEach(() => {
  delete window.matchMedia;
});

describe('match centre with Batch 2 features', () => {
  it('on smaller screens shows every tab, including Chat', async () => {
    setScreen(false);
    renderAt('/matches/demo');
    const nav = await screen.findByRole('navigation', { name: 'Match sections' });
    expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual(['Live', 'Predict', 'Leaderboard', 'Scorecard', 'Chat', 'Ask', 'Match info']);
    expect(screen.queryByRole('complementary', { name: 'Fan chat' })).not.toBeInTheDocument();
  });

  it('keeps the chat draft when switching tabs (state lives at page level)', async () => {
    setScreen(false);
    renderAt('/matches/demo/chat');
    const box = await screen.findByRole('textbox', { name: 'Message' });
    await userEvent.type(box, 'Half-typed thought');
    await userEvent.click(screen.getByRole('link', { name: 'Predict' }));
    expect(await screen.findByRole('heading', { name: 'Predict an over' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Chat' }));
    expect(await screen.findByRole('textbox', { name: 'Message' })).toHaveValue('Half-typed thought');
    expect(chatApi.getChatHistory).toHaveBeenCalledTimes(2); // initial load + the socket coming up; not per tab switch
  });

  it('on large screens puts chat in the side column and hides the Chat tab', async () => {
    setScreen(true);
    renderAt('/matches/demo');
    const aside = await screen.findByRole('complementary', { name: 'Fan chat' });
    expect(await within(aside).findByText('Great start')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Match sections' });
    expect(within(nav).queryByRole('link', { name: 'Chat' })).not.toBeInTheDocument();
  });

  it('on large screens /chat returns to Live', async () => {
    setScreen(true);
    const router = renderAt('/matches/demo/chat');
    await waitFor(() => expect(router.state.location.pathname).toBe('/matches/demo'));
    expect(await screen.findByRole('heading', { name: 'Commentary' })).toBeInTheDocument();
  });

  it('opens a single WebSocket for the whole page', async () => {
    setScreen(true);
    renderAt('/matches/demo/predict');
    await screen.findByRole('heading', { name: 'Predict an over' });
    await waitFor(() => expect(sockets).toHaveLength(1));
  });
});

describe('tab strip on narrow screens', () => {
  it('scrolls the strip so the active tab is visible on a deep link', async () => {
    setScreen(false);
    // jsdom has no layout: give the strip and its links sizes to work with.
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function offsetLeft() {
        return this.tagName === 'NAV' ? 0 : [...this.parentNode.children].indexOf(this) * 100;
      }),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100),
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(250),
    ];
    try {
      renderAt('/matches/demo/ask');
      const nav = await screen.findByRole('navigation', { name: 'Match sections' });
      // Ask is the sixth link (500-600px), so the strip scrolls to 600 - 250.
      await waitFor(() => expect(nav.scrollLeft).toBe(350));
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});
