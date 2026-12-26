import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { getMatch, loadCycleBalls } from '../../api/matches.js';
import { env } from '../../config/env.js';
import { MatchSocket, SOCKET_STATUS } from '../../live/matchSocket.js';
import { createLiveEventBus } from '../../live/liveEvents.js';
import { initialMatchState, matchReducer } from './matchStore.js';

const SUMMARY_REFRESH_MIN_INTERVAL_MS = 2000;

// Loads one match (summary + current-cycle balls over REST) and keeps it live:
//  1. GET /api/matches -> summary; balls of the current cycle (bounded window)
//  2. WebSocket from since=<newest seq loaded>; the server replays anything
//     newer and then streams live balls
//  3. a detected seq gap reconnects from the last seq (the server fills it)
//  4. after any reconnect, and whenever an innings or cycle changes, the
//     summary is fetched again for the authoritative target/result/status
//  5. chat and commentary messages are handed to subscribers (subscribe), and
//     reconnectCount goes up after every successful reconnect so feature hooks
//     can reload what the WebSocket does not replay. Nothing is fetched for
//     them here: a screen that doesn't subscribe (the dashboard) pays nothing.
export async function loadMatchSnapshot(matchId, { signal } = {}) {
  const summary = await getMatch(matchId, undefined, { signal });
  const { balls, cycle, lastSeq } = await loadCycleBalls(matchId, summary, { signal });
  return { summary, balls, cycle, lastSeq };
}

export function useMatchCentre(matchId, { createSocket = (options) => new MatchSocket(options) } = {}) {
  const [state, dispatch] = useReducer(matchReducer, initialMatchState);
  const [connection, setConnection] = useState({ status: SOCKET_STATUS.IDLE, retryAt: null, error: null });
  const [loadToken, setLoadToken] = useState(0);
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);
  const socketRef = useRef(null);
  const lastSummaryRefreshRef = useRef(0);
  const summaryRequestRef = useRef(null);
  const [liveEvents] = useState(() => createLiveEventBus());
  const [reconnectCount, setReconnectCount] = useState(0);

  // 1. REST snapshot.
  useEffect(() => {
    const controller = new AbortController();
    dispatch({ type: 'load/start' });
    loadMatchSnapshot(matchId, { signal: controller.signal })
      .then((snapshot) => dispatch({ type: 'load/success', ...snapshot }))
      .catch((error) => {
        if (error?.kind !== 'cancelled') dispatch({ type: 'load/failure', error });
      });
    return () => controller.abort();
  }, [matchId, loadToken]);

  const refreshSummary = useCallback(() => {
    if (summaryRequestRef.current) return summaryRequestRef.current;
    lastSummaryRefreshRef.current = Date.now();
    summaryRequestRef.current = getMatch(matchId)
      .then((summary) => dispatch({ type: 'summary/refreshed', summary }))
      .catch(() => dispatch({ type: 'summary/refreshFailed' }))
      .finally(() => {
        summaryRequestRef.current = null;
      });
    return summaryRequestRef.current;
  }, [matchId]);

  const isReady = state.status === 'ready';

  // 2. WebSocket, opened once the snapshot is in. Messages are batched into
  //    one dispatch per frame, so a replay burst of hundreds of balls renders once.
  useEffect(() => {
    if (!isReady) return undefined;

    // Flushed on the next animation frame or after 150 ms, whichever comes
    // first: frames do not run in background tabs, and the store (and so the
    // since used for reconnecting) must not fall behind there.
    let queue = [];
    let flushHandle = null;
    const cancelFlush = () => {
      if (!flushHandle) return;
      if (flushHandle.frame !== null) cancelAnimationFrame(flushHandle.frame);
      clearTimeout(flushHandle.timeout);
      flushHandle = null;
    };
    const flush = () => {
      cancelFlush();
      const balls = queue;
      queue = [];
      if (balls.length > 0) dispatch({ type: 'balls/received', balls });
    };
    const scheduleFlush = () => {
      if (flushHandle) return;
      flushHandle = {
        frame: typeof requestAnimationFrame === 'function' ? requestAnimationFrame(flush) : null,
        timeout: setTimeout(flush, 150),
      };
    };

    const socket = createSocket({
      wsBaseUrl: env.wsBaseUrl,
      matchId,
      getSince: () => stateRef.current.lastSeq,
      onMessage: (message) => {
        if (String(message?.matchId).toLowerCase() !== String(matchId).toLowerCase()) return;
        if (message.type === 'ball') {
          queue.push(message);
          scheduleFlush();
        } else if (message.type === 'chat' || message.type === 'commentary') {
          // Rare compared with balls, and not part of the ball sequence:
          // delivered to subscribers at once, each message exactly once.
          liveEvents.emit(message);
        }
      },
      onStatusChange: (status) => setConnection(status),
      onReconnected: () => {
        refreshSummary();
        setReconnectCount((count) => count + 1);
      },
      onInvalidSince: async () => {
        // The server rejected our since (it is ahead of the server's latest
        // seq, e.g. after a database reset): start again from REST. Balls
        // still queued from the old connection belong to the old history.
        queue = [];
        cancelFlush();
        const snapshot = await loadMatchSnapshot(matchId);
        const action = { type: 'load/success', ...snapshot };
        dispatch(action);
        // The socket reconnects as soon as this resolves, before React renders:
        // update the ref now so getSince gives the reloaded seq, not the
        // rejected one (which would be refused again).
        stateRef.current = matchReducer(stateRef.current, action);
      },
    });
    socketRef.current = socket;
    socket.start();

    return () => {
      socket.stop();
      socketRef.current = null;
      cancelFlush();
    };
    // createSocket is a factory used by tests; it is not expected to change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, matchId, refreshSummary, liveEvents]);

  // 3. A seq gap: reconnect from lastSeq so the server replays the missing balls.
  useEffect(() => {
    if (!state.gapDetected) return;
    dispatch({ type: 'gap/handled' });
    socketRef.current?.reconnectNow();
  }, [state.gapDetected]);

  // 4. Innings or cycle changed: fetch the summary again (at most every 2 s).
  useEffect(() => {
    if (!state.summaryStale) return undefined;
    const wait = Math.max(0, lastSummaryRefreshRef.current + SUMMARY_REFRESH_MIN_INTERVAL_MS - Date.now());
    const timer = setTimeout(refreshSummary, wait);
    return () => clearTimeout(timer);
  }, [state.summaryStale, refreshSummary]);

  const reload = useCallback(() => setLoadToken((token) => token + 1), []);
  const reconnectNow = useCallback(() => socketRef.current?.reconnectNow(), []);

  return { state, connection, reload, reconnectNow, subscribe: liveEvents.subscribe, reconnectCount };
}
