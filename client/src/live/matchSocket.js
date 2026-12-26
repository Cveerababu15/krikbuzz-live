// Native WebSocket client for /ws?matchId=<id>&since=<seq> (see docs/WEBSOCKET_FLOW.md).
//
// The server is the authority on ordering: after (re)connecting with
// since=<last seq the client has>, it replays every missed ball from MongoDB
// and then streams live balls, each exactly once and in order. This class only
// has to keep a connection open, reconnect sensibly and report its status:
//
//   close 4404           match not found: stop, no retry
//   close 4400           invalid query (usually a since ahead of the server,
//                        e.g. after a database reset): ask the owner to reload
//                        from REST (onInvalidSince), then reconnect once
//   close 1001           server restarting or deploying: reconnect after 500 ms
//   any other close      exponential backoff 1 s, 2 s, 4 s, 8 s, 15 s (cap), ±20% jitter;
//                        the attempt count resets once a message arrives
//   browser offline      wait for the "online" event instead of retrying
//   tab visible again    reconnect at once instead of waiting for the backoff
//
// It has no React dependency; useMatchCentre wires it to the match store.

export const SOCKET_STATUS = Object.freeze({
  IDLE: 'idle',
  CONNECTING: 'connecting',
  LIVE: 'live',
  RECONNECTING: 'reconnecting',
  OFFLINE: 'offline',
  ERROR: 'error',
  STOPPED: 'stopped',
});

export const BASE_RETRY_DELAY_MS = 1000;
export const MAX_RETRY_DELAY_MS = 15000;
export const RESTART_RETRY_DELAY_MS = 500;

const CLOSE_NOT_FOUND = 4404;
const CLOSE_INVALID = 4400;
const CLOSE_GOING_AWAY = 1001;
const CLIENT_RESYNC_CODE = 4000;

export function backoffDelay(attempt, random = Math.random) {
  const base = Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** attempt);
  const jittered = base * (0.8 + random() * 0.4);
  return Math.round(Math.min(MAX_RETRY_DELAY_MS, jittered));
}

export function buildSocketUrl(wsBaseUrl, matchId, since) {
  const params = new URLSearchParams({ matchId: String(matchId), since: String(Math.max(0, since)) });
  return `${wsBaseUrl}?${params.toString()}`;
}

export class MatchSocket {
  constructor({
    wsBaseUrl,
    matchId,
    getSince,
    onMessage,
    onStatusChange = () => {},
    onReconnected = () => {},
    onInvalidSince = async () => {},
    WebSocketImpl = globalThis.WebSocket,
    setTimer = (callback, delay) => setTimeout(callback, delay),
    clearTimer = (id) => clearTimeout(id),
    random = Math.random,
    now = () => Date.now(),
    windowTarget = typeof window === 'undefined' ? null : window,
    documentTarget = typeof document === 'undefined' ? null : document,
    isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  }) {
    Object.assign(this, {
      wsBaseUrl,
      matchId,
      getSince,
      onMessage,
      onStatusChange,
      onReconnected,
      onInvalidSince,
      WebSocketImpl,
      setTimer,
      clearTimer,
      random,
      now,
      windowTarget,
      documentTarget,
      isOnline,
    });

    this.socket = null;
    this.generation = 0;
    this.attempt = 0;
    this.retryTimer = null;
    this.started = false;
    this.stopped = false;
    this.hasOpenedBefore = false;
    this.invalidSinceRetried = false;
    this.notFound = false;
    this.forceImmediateReconnect = false;
    this.status = { status: SOCKET_STATUS.IDLE, retryAt: null, attempt: 0, error: null };

    this.handleOnline = () => this.reconnectNow();
    this.handleOffline = () => {
      this.cancelRetry();
      this.setStatus(SOCKET_STATUS.OFFLINE);
    };
    this.handleVisibility = () => {
      if (this.documentTarget?.visibilityState === 'visible' && !this.isSocketActive()) this.reconnectNow();
    };
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.windowTarget?.addEventListener('online', this.handleOnline);
    this.windowTarget?.addEventListener('offline', this.handleOffline);
    this.documentTarget?.addEventListener('visibilitychange', this.handleVisibility);
    this.connect();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.cancelRetry();
    this.windowTarget?.removeEventListener('online', this.handleOnline);
    this.windowTarget?.removeEventListener('offline', this.handleOffline);
    this.documentTarget?.removeEventListener('visibilitychange', this.handleVisibility);
    this.generation += 1; // events from the current socket are ignored from now on
    if (this.socket) {
      try {
        this.socket.close(1000, 'client stopped');
      } catch {
        // already closing
      }
      this.socket = null;
    }
    this.setStatus(SOCKET_STATUS.STOPPED);
  }

  // Reconnect immediately (used after a detected gap, on "online", and when
  // the tab becomes visible). The server replays from the client's since.
  reconnectNow() {
    if (this.stopped || !this.started || this.notFound) return;
    this.cancelRetry();
    if (this.isSocketActive()) {
      this.forceImmediateReconnect = true;
      try {
        this.socket.close(CLIENT_RESYNC_CODE, 'resync');
      } catch {
        this.forceImmediateReconnect = false;
        this.connect();
      }
      return;
    }
    this.connect();
  }

  isSocketActive() {
    const ready = this.socket?.readyState;
    return ready === 0 || ready === 1; // CONNECTING or OPEN
  }

  cancelRetry() {
    if (this.retryTimer !== null) {
      this.clearTimer(this.retryTimer);
      this.retryTimer = null;
    }
  }

  setStatus(status, extra = {}) {
    this.status = { status, retryAt: null, attempt: this.attempt, error: null, ...extra };
    this.onStatusChange(this.status);
  }

  connect() {
    if (this.stopped) return;
    if (!this.isOnline()) {
      this.setStatus(SOCKET_STATUS.OFFLINE);
      return;
    }

    const generation = ++this.generation;
    const url = buildSocketUrl(this.wsBaseUrl, this.matchId, this.getSince());
    this.setStatus(this.hasOpenedBefore ? SOCKET_STATUS.RECONNECTING : SOCKET_STATUS.CONNECTING);

    let socket;
    try {
      socket = new this.WebSocketImpl(url);
    } catch (error) {
      this.setStatus(SOCKET_STATUS.ERROR, { error: error?.message ?? 'Could not open the live connection' });
      return;
    }
    this.socket = socket;
    let receivedSinceOpen = false;

    socket.onopen = () => {
      if (generation !== this.generation) return;
      const reconnected = this.hasOpenedBefore;
      this.hasOpenedBefore = true;
      this.setStatus(SOCKET_STATUS.LIVE);
      if (reconnected) this.onReconnected();
    };

    socket.onmessage = (event) => {
      if (generation !== this.generation) return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return; // not JSON: ignore
      }
      if (!receivedSinceOpen) {
        receivedSinceOpen = true;
        this.attempt = 0;
        this.invalidSinceRetried = false;
      }
      if (message?.type === 'error') {
        this.lastServerError = message;
        return;
      }
      this.onMessage(message);
    };

    socket.onerror = () => {
      // A close event always follows; reconnection is handled there.
    };

    socket.onclose = (event) => {
      if (generation !== this.generation) return;
      this.socket = null;
      this.handleClose(event);
    };
  }

  async handleClose(event) {
    if (this.stopped) return;
    const serverMessage = this.lastServerError?.error ?? null;
    this.lastServerError = null;

    if (this.forceImmediateReconnect) {
      this.forceImmediateReconnect = false;
      this.connect();
      return;
    }

    if (event.code === CLOSE_NOT_FOUND) {
      this.notFound = true;
      this.setStatus(SOCKET_STATUS.ERROR, { error: serverMessage ?? 'Match not found', reason: 'notFound' });
      return;
    }

    if (event.code === CLOSE_INVALID) {
      if (this.invalidSinceRetried) {
        this.setStatus(SOCKET_STATUS.ERROR, { error: serverMessage ?? 'Live connection was refused', reason: 'invalid' });
        return;
      }
      this.invalidSinceRetried = true;
      this.setStatus(SOCKET_STATUS.RECONNECTING);
      try {
        await this.onInvalidSince();
      } catch {
        // The reload failed; the reconnect below still tries with what we have.
      }
      if (!this.stopped) this.connect();
      return;
    }

    if (!this.isOnline()) {
      this.setStatus(SOCKET_STATUS.OFFLINE);
      return;
    }

    const delay = event.code === CLOSE_GOING_AWAY ? RESTART_RETRY_DELAY_MS : backoffDelay(this.attempt, this.random);
    if (event.code !== CLOSE_GOING_AWAY) this.attempt += 1;
    this.setStatus(SOCKET_STATUS.RECONNECTING, { retryAt: this.now() + delay, error: serverMessage });
    this.retryTimer = this.setTimer(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }
}
