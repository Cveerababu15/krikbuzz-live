import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';

const api = vi.hoisted(() => ({ getMatch: vi.fn(), loadCycleBalls: vi.fn() }));
vi.mock('../../api/matches.js', () => api);

const { useMatchCentre } = await import('./useMatchCentre.js');

// Captures the options the hook gives the socket, so tests can play the server.
function fakeSocketFactory() {
  const created = [];
  const factory = (options) => {
    const socket = { options, start: vi.fn(), stop: vi.fn(), reconnectNow: vi.fn() };
    created.push(socket);
    return socket;
  };
  return { factory, created };
}

let bowl;
let history;

beforeEach(() => {
  bowl = createInningsBuilder();
  history = [bowl({ runs: 1 }), bowl({ runs: 4 }), bowl({ runs: 0 })];
  api.getMatch.mockResolvedValue(makeSummary({ balls: history }));
  api.loadCycleBalls.mockResolvedValue({ balls: history, cycle: 1, lastSeq: 3 });
  // Background tabs never run animation frames.
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

async function renderLoaded() {
  const sockets = fakeSocketFactory();
  const hook = renderHook(() => useMatchCentre('demo', { createSocket: sockets.factory }));
  await waitFor(() => expect(hook.result.current.state.status).toBe('ready'));
  await waitFor(() => expect(sockets.created).toHaveLength(1));
  return { hook, sockets, socket: sockets.created[0] };
}

describe('useMatchCentre', () => {
  it('loads the snapshot and opens the socket from the newest seq', async () => {
    const { hook, socket } = await renderLoaded();
    expect(hook.result.current.state.balls).toHaveLength(3);
    expect(socket.start).toHaveBeenCalled();
    expect(socket.options.matchId).toBe('demo');
    expect(socket.options.getSince()).toBe(3);
  });

  it('applies live balls even when animation frames never run, and advances since', async () => {
    const { hook, socket } = await renderLoaded();
    act(() => {
      socket.options.onMessage({ type: 'ball', ...bowl({ runs: 6 }) });
      socket.options.onMessage({ type: 'ball', ...bowl({ runs: 1 }) });
    });
    await waitFor(() => expect(hook.result.current.state.lastSeq).toBe(5));
    expect(hook.result.current.state.summary.innings[0].runs).toBe(12);
    await waitFor(() => expect(socket.options.getSince()).toBe(5));
  });

  it('ignores messages for other matches and non-ball messages', async () => {
    const { hook, socket } = await renderLoaded();
    act(() => {
      socket.options.onMessage({ type: 'ball', ...bowl(), matchId: 'other' });
      socket.options.onMessage({ type: 'chat', matchId: 'demo', text: 'hi' });
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(hook.result.current.state.lastSeq).toBe(3);
  });

  it('asks the socket to reconnect when a seq gap is detected', async () => {
    const { socket } = await renderLoaded();
    bowl(); // seq 4 never arrives
    act(() => socket.options.onMessage({ type: 'ball', ...bowl() }));
    await waitFor(() => expect(socket.reconnectNow).toHaveBeenCalledTimes(1));
  });

  it('refreshes the summary over REST after a reconnect', async () => {
    const { socket } = await renderLoaded();
    api.getMatch.mockClear();
    act(() => socket.options.onReconnected());
    await waitFor(() => expect(api.getMatch).toHaveBeenCalledTimes(1));
  });

  it('refreshes the summary when the next innings starts', async () => {
    const { socket } = await renderLoaded();
    api.getMatch.mockClear();
    const secondInnings = createInningsBuilder({ innings: 2, startSeq: 4 })({ runs: 1 });
    act(() => socket.options.onMessage({ type: 'ball', ...secondInnings }));
    await waitFor(() => expect(api.getMatch).toHaveBeenCalled(), { timeout: 3000 });
  });

  it('reloads from REST when the server rejects the since (4400)', async () => {
    const { hook, socket } = await renderLoaded();
    const fresh = createInningsBuilder({ startSeq: 1 });
    const reset = [fresh({ runs: 2 })];
    api.getMatch.mockResolvedValue(makeSummary({ balls: reset }));
    api.loadCycleBalls.mockResolvedValue({ balls: reset, cycle: 1, lastSeq: 1 });
    await act(() => socket.options.onInvalidSince());
    expect(hook.result.current.state.lastSeq).toBe(1);
    expect(socket.options.getSince()).toBe(1);
  });

  // Found in the Batch 2 browser checks: the socket reconnects as soon as
  // onInvalidSince resolves, before React has rendered the reload. getSince
  // must already give the reloaded seq, or the server rejects it again and
  // the page stops at "Live updates paused".
  it('gives the reloaded since straight after the 4400 reload, before any render', async () => {
    const { socket } = await renderLoaded();
    const fresh = createInningsBuilder({ startSeq: 1 });
    const reset = [fresh({ runs: 2 })];
    api.getMatch.mockResolvedValue(makeSummary({ balls: reset }));
    api.loadCycleBalls.mockResolvedValue({ balls: reset, cycle: 1, lastSeq: 1 });
    let sinceAtReconnect;
    await act(async () => {
      await socket.options.onInvalidSince();
      sinceAtReconnect = socket.options.getSince(); // what MatchSocket.connect() reads next
    });
    expect(sinceAtReconnect).toBe(1);
  });

  it('reports a missing match as notFound and never opens a socket', async () => {
    api.getMatch.mockRejectedValue({ kind: 'http', status: 404, message: 'Match not found' });
    const sockets = fakeSocketFactory();
    const { result } = renderHook(() => useMatchCentre('nope', { createSocket: sockets.factory }));
    await waitFor(() => expect(result.current.state.status).toBe('notFound'));
    expect(sockets.created).toHaveLength(0);
  });

  it('stops the socket on unmount', async () => {
    const { hook, socket } = await renderLoaded();
    hook.unmount();
    expect(socket.stop).toHaveBeenCalled();
  });

  // Regression test from the PR #8 review: balls queued from the old
  // connection must not be applied after the 4400 reload.
  it('drops balls still queued from the old connection when the server rejects since', async () => {
    const { hook, socket } = await renderLoaded();
    const fresh = createInningsBuilder({ startSeq: 1 });
    const reset = [fresh({ runs: 2 })];
    api.getMatch.mockResolvedValue(makeSummary({ balls: reset }));
    api.loadCycleBalls.mockResolvedValue({ balls: reset, cycle: 1, lastSeq: 1 });
    act(() => socket.options.onMessage({ type: 'ball', ...bowl({ runs: 4 }) })); // seq 4, queued
    await act(() => socket.options.onInvalidSince());
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(hook.result.current.state.lastSeq).toBe(1);
    expect(socket.reconnectNow).not.toHaveBeenCalled();
  });

  // Batch 2 foundation: chat and commentary events and the reconnect counter.
  it('delivers chat and commentary messages to their subscribers, once each, without touching balls', async () => {
    const { hook, socket } = await renderLoaded();
    const onCommentary = vi.fn();
    const onCommentaryToo = vi.fn();
    const onChat = vi.fn();
    act(() => {
      hook.result.current.subscribe('commentary', onCommentary);
      hook.result.current.subscribe('commentary', onCommentaryToo);
      hook.result.current.subscribe('chat', onChat);
    });
    const line = { type: 'commentary', matchId: 'demo', seq: 3, text: 'Dot ball.', source: 'template' };
    const message = { type: 'chat', matchId: 'DEMO', id: 'c1', user: { id: 'u', name: 'Asha' }, text: 'hi', createdAt: 'x' };
    act(() => {
      socket.options.onMessage(line);
      socket.options.onMessage(message);
    });
    expect(onCommentary).toHaveBeenCalledTimes(1);
    expect(onCommentary).toHaveBeenCalledWith(line);
    expect(onCommentaryToo).toHaveBeenCalledTimes(1);
    expect(onChat).toHaveBeenCalledTimes(1);
    expect(onChat).toHaveBeenCalledWith(message);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(hook.result.current.state.lastSeq).toBe(3);
    expect(hook.result.current.state.balls).toHaveLength(3);
  });

  it('does not deliver events for another match, or after unsubscribing', async () => {
    const { hook, socket } = await renderLoaded();
    const handler = vi.fn();
    let unsubscribe;
    act(() => {
      unsubscribe = hook.result.current.subscribe('commentary', handler);
    });
    act(() => socket.options.onMessage({ type: 'commentary', matchId: 'other', seq: 9, text: 'x', source: 'ai' }));
    expect(handler).not.toHaveBeenCalled();
    act(() => unsubscribe());
    act(() => socket.options.onMessage({ type: 'commentary', matchId: 'demo', seq: 4, text: 'x', source: 'ai' }));
    expect(handler).not.toHaveBeenCalled();
  });

  it('keeps processing balls in sequence alongside subscribed events', async () => {
    const { hook, socket } = await renderLoaded();
    act(() => hook.result.current.subscribe('commentary', () => {}));
    act(() => {
      socket.options.onMessage({ type: 'commentary', matchId: 'demo', seq: 4, text: 'early line', source: 'ai' });
      socket.options.onMessage({ type: 'ball', ...bowl({ runs: 4 }) });
      socket.options.onMessage({ type: 'ball', ...bowl({ runs: 1 }) });
    });
    await waitFor(() => expect(hook.result.current.state.lastSeq).toBe(5));
    expect(hook.result.current.state.summary.innings[0].runs).toBe(10);
  });

  it('counts successful reconnections, starting at zero', async () => {
    const { hook, socket } = await renderLoaded();
    expect(hook.result.current.reconnectCount).toBe(0);
    act(() => socket.options.onReconnected());
    expect(hook.result.current.reconnectCount).toBe(1);
    act(() => socket.options.onReconnected());
    expect(hook.result.current.reconnectCount).toBe(2);
  });

  it('keeps the same subscribe function across renders', async () => {
    const { hook, socket } = await renderLoaded();
    const first = hook.result.current.subscribe;
    act(() => socket.options.onMessage({ type: 'ball', ...bowl() }));
    await waitFor(() => expect(hook.result.current.state.lastSeq).toBe(4));
    expect(hook.result.current.subscribe).toBe(first);
  });
});
