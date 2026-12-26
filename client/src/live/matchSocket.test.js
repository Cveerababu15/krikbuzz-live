import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchSocket, SOCKET_STATUS, backoffDelay, buildSocketUrl, MAX_RETRY_DELAY_MS } from './matchSocket.js';

class FakeWebSocket {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.closeCalls = [];
    FakeWebSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(message) {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) });
  }
  serverClose(code) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  close(code, reason) {
    this.closeCalls.push({ code, reason });
    this.readyState = 3;
    // Browsers fire close asynchronously; tests trigger it with flushClose().
  }
  flushClose() {
    const last = this.closeCalls.at(-1);
    this.onclose?.({ code: last?.code ?? 1000 });
  }
}

function setup(overrides = {}) {
  FakeWebSocket.instances = [];
  const target = new EventTarget();
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  let since = overrides.since ?? 10;
  let online = true;
  let clock = 1000;
  const statuses = [];
  const messages = [];
  const socket = new MatchSocket({
    wsBaseUrl: 'wss://example.test/ws',
    matchId: 'demo',
    getSince: () => since,
    onMessage: (message) => messages.push(message),
    onStatusChange: (status) => statuses.push(status),
    onReconnected: overrides.onReconnected ?? vi.fn(),
    onInvalidSince: overrides.onInvalidSince ?? vi.fn(async () => {}),
    WebSocketImpl: FakeWebSocket,
    random: () => 0.5, // no jitter
    now: () => clock,
    windowTarget: target,
    documentTarget: doc,
    isOnline: () => online,
  });
  return {
    socket,
    statuses,
    messages,
    target,
    doc,
    sockets: FakeWebSocket.instances,
    setSince: (value) => {
      since = value;
    },
    setOnline: (value) => {
      online = value;
    },
    advanceClock: (ms) => {
      clock += ms;
    },
    lastStatus: () => statuses.at(-1),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  return () => vi.useRealTimers();
});

describe('helpers', () => {
  it('builds the socket URL with matchId and since', () => {
    expect(buildSocketUrl('wss://host/ws', 'demo', 42)).toBe('wss://host/ws?matchId=demo&since=42');
    expect(buildSocketUrl('wss://host/ws', 'demo', -3)).toBe('wss://host/ws?matchId=demo&since=0');
  });

  it('backs off exponentially up to 15 s', () => {
    const noJitter = () => 0.5;
    expect([0, 1, 2, 3, 4, 5, 10].map((attempt) => backoffDelay(attempt, noJitter))).toEqual([1000, 2000, 4000, 8000, 15000, 15000, 15000]);
    expect(backoffDelay(0, () => 0)).toBe(800);
    expect(backoffDelay(0, () => 0.9999)).toBe(1200);
    expect(backoffDelay(6, () => 0.9999)).toBe(MAX_RETRY_DELAY_MS);
  });
});

describe('MatchSocket', () => {
  it('connects with since=<last seq> and reports connecting, then live', () => {
    const { socket, sockets, lastStatus } = setup({ since: 33 });
    socket.start();
    expect(sockets[0].url).toBe('wss://example.test/ws?matchId=demo&since=33');
    expect(lastStatus().status).toBe(SOCKET_STATUS.CONNECTING);
    sockets[0].open();
    expect(lastStatus().status).toBe(SOCKET_STATUS.LIVE);
  });

  it('passes parsed messages on and ignores malformed ones and server error notes', () => {
    const { socket, sockets, messages } = setup();
    socket.start();
    sockets[0].open();
    sockets[0].receive({ type: 'ball', seq: 11 });
    sockets[0].receive('not json');
    sockets[0].receive({ type: 'error', error: 'Validation failed' });
    expect(messages).toEqual([{ type: 'ball', seq: 11 }]);
  });

  it('reconnects with exponential backoff, using the latest since each time', () => {
    const { socket, sockets, setSince, lastStatus } = setup({ since: 10 });
    socket.start();
    sockets[0].serverClose(1006);
    expect(lastStatus()).toMatchObject({ status: SOCKET_STATUS.RECONNECTING, retryAt: 2000 });
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(1);
    setSince(15);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    expect(sockets[1].url).toContain('since=15');

    sockets[1].serverClose(1006);
    vi.advanceTimersByTime(1999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    sockets[2].serverClose(1006);
    vi.advanceTimersByTime(4000);
    expect(sockets).toHaveLength(4);
  });

  it('resets the backoff once a message arrives after reconnecting', () => {
    const { socket, sockets } = setup();
    socket.start();
    sockets[0].serverClose(1006);
    vi.advanceTimersByTime(1000);
    sockets[1].serverClose(1006);
    vi.advanceTimersByTime(2000);
    sockets[2].open();
    sockets[2].receive({ type: 'ball', seq: 11 });
    sockets[2].serverClose(1006);
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(4);
  });

  it('calls onReconnected after a reconnect, not after the first connection', () => {
    const onReconnected = vi.fn();
    const { socket, sockets } = setup({ onReconnected });
    socket.start();
    sockets[0].open();
    expect(onReconnected).not.toHaveBeenCalled();
    sockets[0].serverClose(1006);
    vi.advanceTimersByTime(1000);
    sockets[1].open();
    expect(onReconnected).toHaveBeenCalledTimes(1);
  });

  it('reconnects quickly after a server restart (1001)', () => {
    const { socket, sockets, lastStatus } = setup();
    socket.start();
    sockets[0].open();
    sockets[0].serverClose(1001);
    expect(lastStatus().retryAt).toBe(1500);
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(2);
  });

  it('stops for good when the match does not exist (4404)', () => {
    const { socket, sockets, lastStatus } = setup();
    socket.start();
    sockets[0].receive({ type: 'error', error: 'Match not found' });
    sockets[0].serverClose(4404);
    expect(lastStatus()).toMatchObject({ status: SOCKET_STATUS.ERROR, reason: 'notFound', error: 'Match not found' });
    vi.advanceTimersByTime(60000);
    socket.reconnectNow();
    expect(sockets).toHaveLength(1);
  });

  it('reloads from REST on 4400 and reconnects once, then gives up', async () => {
    const onInvalidSince = vi.fn(async () => {});
    const { socket, sockets, lastStatus } = setup({ onInvalidSince });
    socket.start();
    sockets[0].serverClose(4400);
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    expect(onInvalidSince).toHaveBeenCalledTimes(1);
    sockets[1].serverClose(4400);
    await Promise.resolve();
    expect(lastStatus()).toMatchObject({ status: SOCKET_STATUS.ERROR, reason: 'invalid' });
    expect(sockets).toHaveLength(2);
  });

  it('waits for the browser to come back online instead of retrying', () => {
    const { socket, sockets, target, setOnline, lastStatus } = setup();
    socket.start();
    sockets[0].open();
    setOnline(false);
    target.dispatchEvent(new Event('offline'));
    expect(lastStatus().status).toBe(SOCKET_STATUS.OFFLINE);
    sockets[0].serverClose(1006);
    expect(lastStatus().status).toBe(SOCKET_STATUS.OFFLINE);
    vi.advanceTimersByTime(60000);
    expect(sockets).toHaveLength(1);
    setOnline(true);
    target.dispatchEvent(new Event('online'));
    expect(sockets).toHaveLength(2);
  });

  it('does not open a socket while offline at start', () => {
    const { socket, sockets, setOnline, lastStatus } = setup();
    setOnline(false);
    socket.start();
    expect(sockets).toHaveLength(0);
    expect(lastStatus().status).toBe(SOCKET_STATUS.OFFLINE);
  });

  it('reconnects at once when the tab becomes visible during a backoff wait', () => {
    const { socket, sockets, doc } = setup();
    socket.start();
    sockets[0].serverClose(1006);
    sockets.length; // waiting 1 s
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(5000);
    expect(sockets).toHaveLength(2); // the pending retry was cancelled
  });

  it('does nothing on visibility when the connection is healthy', () => {
    const { socket, sockets, doc } = setup();
    socket.start();
    sockets[0].open();
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(sockets).toHaveLength(1);
  });

  it('reconnectNow closes an open socket and reconnects from the current since', () => {
    const { socket, sockets, setSince } = setup({ since: 10 });
    socket.start();
    sockets[0].open();
    setSince(20);
    socket.reconnectNow();
    expect(sockets[0].closeCalls[0]).toEqual({ code: 4000, reason: 'resync' });
    sockets[0].flushClose();
    expect(sockets).toHaveLength(2);
    expect(sockets[1].url).toContain('since=20');
  });

  it('stop() closes the socket and ignores its late events', () => {
    const { socket, sockets, messages, lastStatus, target } = setup();
    socket.start();
    sockets[0].open();
    socket.stop();
    expect(sockets[0].closeCalls[0].code).toBe(1000);
    expect(lastStatus().status).toBe(SOCKET_STATUS.STOPPED);
    sockets[0].receive({ type: 'ball', seq: 11 });
    sockets[0].serverClose(1006);
    target.dispatchEvent(new Event('online'));
    vi.advanceTimersByTime(60000);
    expect(messages).toEqual([]);
    expect(sockets).toHaveLength(1);
  });

  // Regression tests from the PR #8 review. The server sends
  // { type: 'error' } just before closing with 4400, 4404 or 1011.
  it('does not treat the server error message before a 4400 as a healthy connection (no reload loop)', async () => {
    const onInvalidSince = vi.fn(async () => {});
    const { socket, sockets, lastStatus } = setup({ onInvalidSince });
    socket.start();
    sockets[0].open();
    sockets[0].receive({ type: 'error', error: 'Validation failed' });
    sockets[0].serverClose(4400);
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1].open();
    sockets[1].receive({ type: 'error', error: 'Validation failed' });
    sockets[1].serverClose(4400);
    await Promise.resolve();
    await Promise.resolve();
    expect(onInvalidSince).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(2);
    expect(lastStatus()).toMatchObject({ status: SOCKET_STATUS.ERROR, reason: 'invalid' });
  });

  it('keeps backing off while the server keeps failing with 1011', () => {
    const { socket, sockets, lastStatus } = setup();
    socket.start();
    sockets[0].open();
    sockets[0].receive({ type: 'error', error: 'Internal server error' });
    sockets[0].serverClose(1011);
    expect(lastStatus().retryAt).toBe(1000 + 1000);
    vi.advanceTimersByTime(1000);
    sockets[1].open();
    sockets[1].receive({ type: 'error', error: 'Internal server error' });
    sockets[1].serverClose(1011);
    expect(lastStatus().retryAt).toBe(1000 + 2000);
    vi.advanceTimersByTime(2000);
    sockets[2].open();
    sockets[2].receive({ type: 'error', error: 'Internal server error' });
    sockets[2].serverClose(1011);
    expect(lastStatus().retryAt).toBe(1000 + 4000);
  });

  it('resets the backoff after a long-lived connection drops, even on an idle match with no balls', () => {
    const { socket, sockets, lastStatus, advanceClock } = setup();
    socket.start();
    sockets[0].serverClose(1006);
    vi.advanceTimersByTime(1000);
    sockets[1].serverClose(1006);
    vi.advanceTimersByTime(2000);
    sockets[2].open(); // no ball arrives: the match is idle
    advanceClock(60000);
    sockets[2].serverClose(1006);
    expect(lastStatus().retryAt).toBe(61000 + 1000);
  });

  it('a short-lived connection does not reset the backoff', () => {
    const { socket, sockets, lastStatus, advanceClock } = setup();
    socket.start();
    sockets[0].serverClose(1006);
    vi.advanceTimersByTime(1000);
    sockets[1].open();
    advanceClock(2000);
    sockets[1].serverClose(1006);
    expect(lastStatus().retryAt).toBe(3000 + 2000);
  });

  it('waits for the 4400 reload before reconnecting, then opens exactly one socket with the new since', async () => {
    let finishReload;
    const onInvalidSince = vi.fn(() => new Promise((resolve) => (finishReload = resolve)));
    const { socket, sockets, target, doc, setSince } = setup({ onInvalidSince, since: 900 });
    socket.start();
    sockets[0].serverClose(4400);
    target.dispatchEvent(new Event('online')); // reconnect requested while the reload runs
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(sockets).toHaveLength(1); // no socket with the rejected since
    setSince(5); // the reload brought a fresh history
    finishReload();
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    expect(sockets[1].url).toContain('since=5');
    const open = sockets.filter((item) => item.readyState === 0 || item.readyState === 1);
    expect(open).toHaveLength(1);
  });

  it('a replaced socket is closed and its pending resync does not skip the next backoff', () => {
    const { socket, sockets, doc, lastStatus } = setup();
    socket.start();
    sockets[0].open();
    socket.reconnectNow(); // closes socket 0 with 4000; its close event is still pending
    doc.dispatchEvent(new Event('visibilitychange')); // socket 0 is CLOSING: a new socket opens at once
    expect(sockets).toHaveLength(2);
    sockets[0].flushClose(); // late close of the old socket: ignored
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    sockets[1].serverClose(1006);
    expect(lastStatus()).toMatchObject({ status: SOCKET_STATUS.RECONNECTING, retryAt: 2000 });
    expect(sockets).toHaveLength(2);
  });
});
