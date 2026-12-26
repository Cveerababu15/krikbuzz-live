import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { getCommentaryPage } from '../../api/commentary.js';
import { commentaryReducer, initialCommentaryState } from './commentaryStore.js';

export const PENDING_RETRY_MS = 2000;
export const SLOW_PENDING_RETRY_MS = 10000;
const FAST_RETRIES_PER_BALL = 15;
const MAX_PAGES_PER_FETCH = 10;

// Keeps the commentary of the current cycle in sync:
//  - initial load: pages from since=0 while hasMore (the server starts at the
//    current cycle), stopping at a pending ball
//  - pending ball: retried every ~2 s (every 10 s after 15 tries on the same
//    ball, and not while the tab is hidden); a live line for that ball
//    triggers the fetch at once
//  - live lines: merged by seq (duplicates ignored)
//  - every time the live connection comes up (the first time too): fetched
//    from the cursor. Lines are never replayed over the WebSocket, so a line
//    written after the history request but before the socket opened (or
//    while it was down) would otherwise be missed. Using the connection
//    status rather than reconnectCount covers the first open as well, with a
//    single trigger per open.
//  - new cycle: fetched from the cursor; the server answers with the new
//    cycle and the store starts afresh
// Only one request runs at a time; a trigger during a request queues exactly
// one follow-up. The request cursor (and the pending ball) are tracked here as
// pages arrive, not read from rendered state, so a follow-up that starts in the
// same tick as a page always uses the newest cursor.
export function useCommentary({ matchId, enabled, subscribe, connectionStatus, matchCycle, retryDelayMs = PENDING_RETRY_MS, slowRetryDelayMs = SLOW_PENDING_RETRY_MS }) {
  const [state, dispatch] = useReducer(commentaryReducer, initialCommentaryState);
  const [loadToken, setLoadToken] = useState(0);

  const controlRef = useRef({
    generation: 0,
    inFlight: false,
    again: false,
    timer: null,
    retrySeq: null,
    retries: 0,
    cursor: 0, // mirrors the store's nextSince for the cycle below
    cycle: null,
    pendingSeq: null,
  });

  const clearRetry = useCallback(() => {
    const control = controlRef.current;
    if (control.timer !== null) clearTimeout(control.timer);
    control.timer = null;
  }, []);

  const fetchFromCursor = useCallback(
    async (fromStart = false) => {
      const control = controlRef.current;
      if (control.inFlight) {
        control.again = true;
        return;
      }
      control.inFlight = true;
      clearRetry();
      const generation = control.generation;
      let since = fromStart ? 0 : control.cursor;
      let lastPage = null;
      try {
        for (let page = 0; page < MAX_PAGES_PER_FETCH; page += 1) {
          const result = await getCommentaryPage(matchId, { since });
          if (generation !== control.generation) return;
          dispatch({ type: 'page/received', page: result });
          // Same rules as the reducer: ignore an older cycle, restart on a newer one.
          if (control.cycle === null || result.cycle >= control.cycle) {
            control.cursor = control.cycle !== null && result.cycle > control.cycle ? result.nextSince : Math.max(control.cursor, result.nextSince);
            control.cycle = result.cycle;
            control.pendingSeq = result.pendingSeq;
          }
          lastPage = result;
          // Keep paging only through full pages; a pending ball stops here.
          if (!result.hasMore || result.pendingSeq !== null || result.nextSince === since) break;
          since = result.nextSince;
        }
      } catch (error) {
        if (generation === control.generation && error?.kind !== 'cancelled') dispatch({ type: 'page/failed', error });
      } finally {
        if (generation === control.generation) {
          control.inFlight = false;
          if (control.again) {
            control.again = false;
            fetchFromCursor();
          } else if (lastPage && lastPage.pendingSeq !== null) {
            scheduleRetry(lastPage.pendingSeq);
          }
        }
      }
    },
    // scheduleRetry is defined below and only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [matchId, clearRetry],
  );

  function scheduleRetry(pendingSeq) {
    const control = controlRef.current;
    if (control.retrySeq !== pendingSeq) {
      control.retrySeq = pendingSeq;
      control.retries = 0;
    }
    control.retries += 1;
    const delay = control.retries > FAST_RETRIES_PER_BALL ? slowRetryDelayMs : retryDelayMs;
    clearRetry();
    control.timer = setTimeout(function retry() {
      control.timer = null;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        control.timer = setTimeout(retry, retryDelayMs); // no request while hidden
        return;
      }
      fetchFromCursor();
    }, delay);
  }

  // Initial load (and Retry after a failed load).
  useEffect(() => {
    if (!enabled) return undefined;
    const control = controlRef.current;
    control.generation += 1;
    control.inFlight = false;
    control.again = false;
    control.retrySeq = null;
    control.cursor = 0;
    control.cycle = null;
    control.pendingSeq = null;
    dispatch({ type: 'load/start' });
    fetchFromCursor(true);
    return () => {
      control.generation += 1; // ignore responses for this load
      control.inFlight = false;
      control.again = false;
      clearRetry();
    };
  }, [enabled, matchId, loadToken, fetchFromCursor, clearRetry]);

  // Live lines.
  useEffect(() => {
    if (!enabled || !subscribe) return undefined;
    return subscribe('commentary', (message) => {
      dispatch({ type: 'live/received', message });
      if (message.seq === controlRef.current.pendingSeq) fetchFromCursor(); // the pending ball resolved early
    });
  }, [enabled, subscribe, fetchFromCursor]);

  // The live connection came up (first open or a reconnect): fetch from the
  // cursor whatever was written while the socket wasn't delivering lines. If
  // the initial load is still running, this queues one follow-up after it.
  const previousStatus = useRef(connectionStatus);
  useEffect(() => {
    const wasLive = previousStatus.current === 'live';
    previousStatus.current = connectionStatus;
    if (enabled && connectionStatus === 'live' && !wasLive) fetchFromCursor();
  }, [connectionStatus, enabled, fetchFromCursor]);

  // A new cycle started: the server answers from the new cycle's first ball.
  useEffect(() => {
    if (!enabled || matchCycle === null || matchCycle === undefined) return;
    const loadedCycle = controlRef.current.cycle;
    if (loadedCycle !== null && matchCycle > loadedCycle) fetchFromCursor();
  }, [matchCycle, enabled, fetchFromCursor]);

  const retry = useCallback(() => setLoadToken((token) => token + 1), []);
  const refresh = useCallback(() => fetchFromCursor(), [fetchFromCursor]);

  return { commentary: state, retry, refresh };
}
