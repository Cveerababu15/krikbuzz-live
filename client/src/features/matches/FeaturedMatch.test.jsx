import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';

// The dashboard's featured match uses useMatchCentre but no Batch 2 feature:
// it must not subscribe to chat or commentary events.
const matches = vi.hoisted(() => ({ getMatch: vi.fn(), loadCycleBalls: vi.fn() }));
const commentaryApi = vi.hoisted(() => ({ getCommentaryPage: vi.fn() }));
const sockets = vi.hoisted(() => []);
const buses = vi.hoisted(() => []);

vi.mock('../../api/matches.js', () => matches);
vi.mock('../../api/commentary.js', () => commentaryApi);
vi.mock('../../live/liveEvents.js', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    createLiveEventBus: (...args) => {
      const bus = original.createLiveEventBus(...args);
      buses.push(bus);
      return bus;
    },
  };
});
vi.mock('../../live/matchSocket.js', async (importOriginal) => {
  const original = await importOriginal();
  class FakeMatchSocket {
    constructor(options) {
      this.options = options;
      sockets.push(this);
    }
    start() {}
    stop() {}
    reconnectNow() {}
  }
  return { ...original, MatchSocket: FakeMatchSocket };
});

const { FeaturedMatch } = await import('./FeaturedMatch.jsx');

describe('FeaturedMatch (dashboard)', () => {
  it('shows the live match without subscribing to events or fetching commentary', async () => {
    const bowl = createInningsBuilder();
    const balls = [bowl({ runs: 4 }), bowl({ runs: 1 })];
    matches.getMatch.mockResolvedValue(makeSummary({ balls }));
    matches.loadCycleBalls.mockResolvedValue({ balls, cycle: 1, lastSeq: 2 });

    render(
      <MemoryRouter>
        <FeaturedMatch matchId="demo" />
      </MemoryRouter>,
    );

    // A generous ceiling: the full suite starts many jsdom environments at once.
    expect(await screen.findByText('5/0', {}, { timeout: 5000 })).toBeInTheDocument();
    // The socket is created in an effect that can run just after the score renders.
    await waitFor(() => expect(sockets).toHaveLength(1));
    expect(buses.length).toBeGreaterThan(0);
    expect(buses.every((bus) => bus.subscriberCount() === 0)).toBe(true);
    // A commentary message on the socket has nobody to go to and changes nothing.
    sockets[0].options.onMessage({ type: 'commentary', matchId: 'demo', seq: 2, text: 'x', source: 'ai' });
    expect(screen.getByText('5/0')).toBeInTheDocument();
    expect(commentaryApi.getCommentaryPage).not.toHaveBeenCalled();
  });
});
