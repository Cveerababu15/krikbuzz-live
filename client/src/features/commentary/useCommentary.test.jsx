import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveEventBus } from '../../live/liveEvents.js';

const api = vi.hoisted(() => ({ getCommentaryPage: vi.fn() }));
vi.mock('../../api/commentary.js', () => api);
const { useCommentary } = await import('./useCommentary.js');

const line = (seq, source = 'template') => ({ seq, text: `line ${seq}`, source, createdAt: 'x' });
const page = (overrides) => ({ matchId: 'demo', cycle: 1, commentary: [], nextSince: 0, pendingSeq: null, latestSeq: 0, hasMore: false, ...overrides });
const sinceOf = (call) => call[1].since;

let bus;
function renderCommentary(props = {}) {
  return renderHook((overrides) => useCommentary({ matchId: 'demo', enabled: true, subscribe: bus.subscribe, connectionStatus: 'connecting', matchCycle: 1, retryDelayMs: 40, slowRetryDelayMs: 80, ...props, ...overrides }), {
    initialProps: {},
  });
}

beforeEach(() => {
  bus = createLiveEventBus();
  api.getCommentaryPage.mockReset();
});

describe('useCommentary', () => {
  it('loads the history from since=0 and follows nextSince while pages are full', async () => {
    api.getCommentaryPage
      .mockResolvedValueOnce(page({ commentary: [line(1), line(2), line(3)], nextSince: 3, latestSeq: 5, hasMore: true }))
      .mockResolvedValueOnce(page({ commentary: [line(4), line(5)], nextSince: 5, latestSeq: 5, hasMore: false }));
    const { result } = renderCommentary();
    await waitFor(() => expect(result.current.commentary.status).toBe('ready'));
    await waitFor(() => expect(Object.keys(result.current.commentary.lines)).toHaveLength(5));
    expect(api.getCommentaryPage.mock.calls.map(sinceOf)).toEqual([0, 3]);
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(2);
  });

  it('does nothing until enabled', async () => {
    api.getCommentaryPage.mockResolvedValue(page({}));
    const { result, rerender } = renderCommentary({ enabled: false });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(api.getCommentaryPage).not.toHaveBeenCalled();
    expect(result.current.commentary.status).toBe('idle');
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.commentary.status).toBe('ready'));
  });

  it('retries a pending ball after the delay, from the cursor, and stops once it resolves', async () => {
    api.getCommentaryPage
      .mockResolvedValueOnce(page({ commentary: [line(1), line(2)], nextSince: 2, pendingSeq: 3, latestSeq: 4, hasMore: true }))
      .mockResolvedValueOnce(page({ commentary: [line(3), line(4)], nextSince: 4, pendingSeq: null, latestSeq: 4, hasMore: false }));
    const { result } = renderCommentary({ retryDelayMs: 300 });
    await waitFor(() => expect(result.current.commentary.pendingSeq).toBe(3));
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(1); // waiting for the retry delay
    await waitFor(() => expect(result.current.commentary.pendingSeq).toBeNull());
    expect(api.getCommentaryPage.mock.calls.map(sinceOf)).toEqual([0, 2]);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(2); // no further polling
  });

  it('keeps retrying while the ball stays pending, then slows down', async () => {
    api.getCommentaryPage.mockResolvedValue(page({ commentary: [], nextSince: 2, pendingSeq: 3, latestSeq: 3, hasMore: true }));
    renderCommentary();
    await waitFor(() => expect(api.getCommentaryPage.mock.calls.length).toBeGreaterThanOrEqual(4));
    expect(api.getCommentaryPage.mock.calls.slice(1).every((call) => sinceOf(call) === 2)).toBe(true);
  });

  it('fetches at once when a live line resolves the pending ball', async () => {
    api.getCommentaryPage
      .mockResolvedValueOnce(page({ commentary: [line(1)], nextSince: 1, pendingSeq: 2, latestSeq: 2, hasMore: true }))
      .mockResolvedValueOnce(page({ commentary: [line(2)], nextSince: 2, pendingSeq: null, latestSeq: 2 }));
    const { result } = renderCommentary({ retryDelayMs: 60000, slowRetryDelayMs: 60000 });
    await waitFor(() => expect(result.current.commentary.pendingSeq).toBe(2));
    act(() => bus.emit({ type: 'commentary', matchId: 'demo', seq: 2, text: 'line 2', source: 'ai' }));
    expect(result.current.commentary.lines[2]).toMatchObject({ text: 'line 2', source: 'ai' });
    await waitFor(() => expect(api.getCommentaryPage).toHaveBeenCalledTimes(2));
    expect(sinceOf(api.getCommentaryPage.mock.calls[1])).toBe(1);
    await waitFor(() => expect(result.current.commentary.pendingSeq).toBeNull());
  });

  it('merges live lines without duplicates, including lines for balls not received yet', async () => {
    api.getCommentaryPage.mockResolvedValue(page({ commentary: [line(1)], nextSince: 1, latestSeq: 1 }));
    const { result } = renderCommentary();
    await waitFor(() => expect(result.current.commentary.status).toBe('ready'));
    act(() => {
      bus.emit({ type: 'commentary', matchId: 'demo', seq: 3, text: 'line 3', source: 'template' });
      bus.emit({ type: 'commentary', matchId: 'demo', seq: 2, text: 'line 2', source: 'ai' });
      bus.emit({ type: 'commentary', matchId: 'demo', seq: 3, text: 'line 3', source: 'template' });
    });
    expect(Object.keys(result.current.commentary.lines)).toEqual(['1', '2', '3']);
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(1);
  });

  it('fetches missed lines from the cursor after a reconnect', async () => {
    api.getCommentaryPage
      .mockResolvedValueOnce(page({ commentary: [line(1), line(2)], nextSince: 2, latestSeq: 2 }))
      .mockResolvedValueOnce(page({ commentary: [line(3)], nextSince: 3, latestSeq: 3 }))
      .mockResolvedValueOnce(page({ commentary: [line(4), line(5)], nextSince: 5, latestSeq: 5 }));
    const { result, rerender } = renderCommentary();
    await waitFor(() => expect(result.current.commentary.nextSince).toBe(2));
    rerender({ connectionStatus: 'live' }); // first open
    await waitFor(() => expect(result.current.commentary.nextSince).toBe(3));
    rerender({ connectionStatus: 'reconnecting' }); // drop
    rerender({ connectionStatus: 'live' }); // back
    await waitFor(() => expect(Object.keys(result.current.commentary.lines)).toEqual(['1', '2', '3', '4', '5']));
    expect(api.getCommentaryPage.mock.calls.map(sinceOf)).toEqual([0, 2, 3]);
  });

  // Regression (found in a browser test): the socket's first open came long
  // after the history request; lines written in between were never fetched.
  it('fetches from the cursor when the socket first opens after the history loaded', async () => {
    api.getCommentaryPage
      .mockResolvedValueOnce(page({ commentary: [line(1)], nextSince: 1, latestSeq: 1 }))
      .mockResolvedValueOnce(page({ commentary: [line(2), line(3)], nextSince: 3, latestSeq: 3 }));
    const { result, rerender } = renderCommentary({ connectionStatus: 'connecting' });
    await waitFor(() => expect(result.current.commentary.nextSince).toBe(1));
    rerender({ connectionStatus: 'reconnecting' }); // still not connected
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(1);
    rerender({ connectionStatus: 'live' }); // first successful open, much later
    await waitFor(() => expect(Object.keys(result.current.commentary.lines)).toEqual(['1', '2', '3']));
    expect(api.getCommentaryPage.mock.calls.map(sinceOf)).toEqual([0, 1]);
  });

  it('a socket that opens during the history request gets exactly one follow-up', async () => {
    let release;
    api.getCommentaryPage
      .mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(page({ commentary: [line(1)], nextSince: 1, latestSeq: 1 })))))
      .mockResolvedValueOnce(page({ commentary: [line(2)], nextSince: 2, latestSeq: 2 }));
    const { result, rerender } = renderCommentary();
    await waitFor(() => expect(api.getCommentaryPage).toHaveBeenCalledTimes(1));
    rerender({ connectionStatus: 'live' });
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(1);
    await act(async () => release());
    await waitFor(() => expect(result.current.commentary.nextSince).toBe(2));
    expect(api.getCommentaryPage.mock.calls.map(sinceOf)).toEqual([0, 1]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(2);
  });

  it('does not refetch while the connection stays live', async () => {
    api.getCommentaryPage.mockResolvedValue(page({ commentary: [line(1)], nextSince: 1, latestSeq: 1 }));
    const { result, rerender } = renderCommentary({ connectionStatus: 'live' });
    await waitFor(() => expect(result.current.commentary.status).toBe('ready'));
    rerender({ connectionStatus: 'live', matchCycle: 1 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(1);
  });

  it('resets for a new cycle and never keeps the old cycle\'s lines', async () => {
    api.getCommentaryPage
      .mockResolvedValueOnce(page({ cycle: 1, commentary: [line(1), line(2)], nextSince: 2, latestSeq: 2 }))
      .mockResolvedValueOnce(page({ cycle: 2, commentary: [line(3)], nextSince: 3, latestSeq: 3 }));
    const { result, rerender } = renderCommentary();
    await waitFor(() => expect(result.current.commentary.cycle).toBe(1));
    rerender({ matchCycle: 2 });
    await waitFor(() => expect(result.current.commentary.cycle).toBe(2));
    expect(Object.keys(result.current.commentary.lines)).toEqual(['3']);
  });

  it('shows an error when the first load fails, and Retry loads again', async () => {
    api.getCommentaryPage.mockRejectedValueOnce({ kind: 'network', message: "Can't reach the server" }).mockResolvedValueOnce(page({ commentary: [line(1)], nextSince: 1 }));
    const { result } = renderCommentary();
    await waitFor(() => expect(result.current.commentary.status).toBe('error'));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.commentary.status).toBe('ready'));
    expect(result.current.commentary.lines[1]).toBeDefined();
  });

  it('runs one request at a time and queues a single follow-up', async () => {
    let release;
    api.getCommentaryPage
      .mockResolvedValueOnce(page({ commentary: [line(1)], nextSince: 1, latestSeq: 1 }))
      .mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(page({ commentary: [line(2)], nextSince: 2, latestSeq: 2 })))))
      .mockResolvedValueOnce(page({ commentary: [line(3)], nextSince: 3, latestSeq: 3 }));
    const { result, rerender } = renderCommentary();
    await waitFor(() => expect(result.current.commentary.nextSince).toBe(1));
    rerender({ connectionStatus: 'live' });
    await waitFor(() => expect(api.getCommentaryPage).toHaveBeenCalledTimes(2));
    rerender({ connectionStatus: 'reconnecting' });
    rerender({ connectionStatus: 'live' });
    rerender({ connectionStatus: 'reconnecting' });
    rerender({ connectionStatus: 'live' });
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(2); // still in flight
    await act(async () => release());
    await waitFor(() => expect(result.current.commentary.nextSince).toBe(3));
    expect(api.getCommentaryPage).toHaveBeenCalledTimes(3);
    expect(api.getCommentaryPage.mock.calls.map(sinceOf)).toEqual([0, 1, 2]);
  });

  it('stops subscribing and ignores responses after unmount', async () => {
    api.getCommentaryPage.mockResolvedValue(page({ commentary: [line(1)], nextSince: 1 }));
    const { unmount } = renderCommentary();
    await waitFor(() => expect(bus.subscriberCount('commentary')).toBe(1));
    unmount();
    expect(bus.subscriberCount('commentary')).toBe(0);
  });
});
