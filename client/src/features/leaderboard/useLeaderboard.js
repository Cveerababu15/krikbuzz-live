import { useCallback, useEffect, useRef, useState } from 'react';
import { getLeaderboard, LEADERBOARD_LIMIT } from '../../api/predictions.js';
import { useOnConnectionLive } from '../../hooks/useOnConnectionLive.js';
import { useDocumentVisible } from '../../hooks/useDocumentVisible.js';

export const LEADERBOARD_REFRESH_MS = 1500;

// The match leaderboard (public, top 50). Points change only when an over is
// settled on the server, which isn't pushed over the WebSocket, so it is
// fetched again ~1.5 s after an over or innings completes, whenever the live
// connection comes up, when the tab becomes visible again, and on request.
export function useLeaderboard({ matchId, enabled, connectionStatus, completionKey, limit = LEADERBOARD_LIMIT, refreshMs = LEADERBOARD_REFRESH_MS }) {
  const [state, setState] = useState({ status: 'idle', error: null, entries: [], updatedAt: null });
  const request = useRef(0);

  const fetchBoard = useCallback(async () => {
    const id = ++request.current;
    try {
      const data = await getLeaderboard(matchId, { limit });
      if (id !== request.current) return;
      setState({ status: 'ready', error: null, entries: data.leaderboard, updatedAt: Date.now() });
    } catch (error) {
      if (id !== request.current || error?.kind === 'cancelled') return;
      setState((current) => (current.status === 'ready' ? { ...current, error } : { ...current, status: 'error', error }));
    }
  }, [matchId, limit]);

  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setTimeout(() => {
      setState((current) => (current.status === 'ready' ? current : { ...current, status: 'loading', error: null }));
      fetchBoard();
    }, 0);
    return () => {
      clearTimeout(timer);
      request.current += 1;
    };
  }, [enabled, matchId, fetchBoard]);

  useOnConnectionLive(connectionStatus, fetchBoard, enabled);

  const seenKey = useRef(completionKey);
  useEffect(() => {
    if (completionKey === seenKey.current) return undefined;
    seenKey.current = completionKey;
    if (!enabled) return undefined;
    const timer = setTimeout(fetchBoard, refreshMs);
    return () => clearTimeout(timer);
  }, [completionKey, enabled, fetchBoard, refreshMs]);

  const visible = useDocumentVisible();
  const wasVisible = useRef(visible);
  useEffect(() => {
    const cameBack = visible && !wasVisible.current;
    wasVisible.current = visible;
    if (enabled && cameBack) fetchBoard();
  }, [visible, enabled, fetchBoard]);

  return { leaderboard: state, refresh: fetchBoard };
}
