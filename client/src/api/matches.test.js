import { describe, expect, it } from 'vitest';
import { CYCLE_WINDOW, fetchBallsAfter, getMatch, loadCycleBalls } from './matches.js';
import { createInningsBuilder } from '../test/ballFactory.js';

// A fake server that implements GET /balls with the B1 contract over a list.
function fakeServer(allBalls, matches = [{ id: 'demo' }]) {
  const calls = [];
  const client = {
    async get(url, { params } = {}) {
      calls.push({ url, params });
      if (url === '/matches') return { data: { matches } };
      const since = params?.since ?? 0;
      const limit = params?.limit ?? 500;
      const after = allBalls.filter((ball) => ball.seq > since);
      const page = after.slice(0, limit);
      return { data: { balls: page, nextSince: page.length ? page.at(-1).seq : since, hasMore: after.length > limit } };
    },
  };
  return { client, calls };
}

function buildHistory({ previousCycleBalls, currentCycleBalls }) {
  const old = createInningsBuilder({ cycle: 1 });
  const previous = Array.from({ length: previousCycleBalls }, () => old({ runs: 1 }));
  const current = createInningsBuilder({ cycle: 2, startSeq: previousCycleBalls + 1 });
  return [...previous, ...Array.from({ length: currentCycleBalls }, () => current({ runs: 1 }))];
}

describe('match API helpers', () => {
  it('finds one match in the list, case-insensitively, or throws a 404 ApiError', async () => {
    const { client } = fakeServer([], [{ id: 'demo', status: 'live' }]);
    await expect(getMatch('DEMO', client)).resolves.toMatchObject({ id: 'demo' });
    await expect(getMatch('missing', client)).rejects.toMatchObject({ name: 'ApiError', status: 404 });
  });

  it('follows nextSince while hasMore is true', async () => {
    const history = buildHistory({ previousCycleBalls: 0, currentCycleBalls: 1234 });
    const { client, calls } = fakeServer(history);
    const balls = await fetchBallsAfter('demo', 0, { client });
    expect(balls).toHaveLength(1234);
    expect(calls.map((call) => call.params.since)).toEqual([0, 500, 1000]);
  });

  it('loads only the current cycle from a window, never paging from 0', async () => {
    const history = buildHistory({ previousCycleBalls: 5000, currentCycleBalls: 150 });
    const { client, calls } = fakeServer(history);
    const result = await loadCycleBalls('demo', { lastSeq: 5150, cycle: 2 }, { client });
    expect(calls[0].params.since).toBe(5150 - CYCLE_WINDOW);
    expect(calls).toHaveLength(2); // 600 balls: two pages of 500
    expect(result.balls).toHaveLength(150);
    expect(result.balls[0].seq).toBe(5001);
    expect(result).toMatchObject({ cycle: 2, lastSeq: 5150 });
  });

  it('moves the window back when the cycle started before it', async () => {
    const history = buildHistory({ previousCycleBalls: 100, currentCycleBalls: 900 });
    const { client } = fakeServer(history);
    const result = await loadCycleBalls('demo', { lastSeq: 1000, cycle: 2 }, { client });
    expect(result.balls).toHaveLength(900);
    expect(result.balls.map((ball) => ball.seq)).toEqual(Array.from({ length: 900 }, (_, index) => 101 + index));
  });

  it('starts at 0 for a short history', async () => {
    const history = buildHistory({ previousCycleBalls: 0, currentCycleBalls: 40 });
    const { client, calls } = fakeServer(history);
    const result = await loadCycleBalls('demo', { lastSeq: 40, cycle: 2 }, { client });
    expect(calls[0].params.since).toBe(0);
    expect(result.balls).toHaveLength(40);
  });

  it('switches to a newer cycle that started after the summary was read', async () => {
    const history = buildHistory({ previousCycleBalls: 30, currentCycleBalls: 2 });
    const { client } = fakeServer(history);
    const result = await loadCycleBalls('demo', { lastSeq: 30, cycle: 1 }, { client });
    expect(result.cycle).toBe(2);
    expect(result.balls.map((ball) => ball.seq)).toEqual([31, 32]);
    expect(result.lastSeq).toBe(32);
  });

  it('returns no balls for a match that has not started', async () => {
    const { client } = fakeServer([]);
    await expect(loadCycleBalls('demo', { lastSeq: 0, cycle: 1 }, { client })).resolves.toEqual({ balls: [], cycle: 1, lastSeq: 0 });
  });
});
