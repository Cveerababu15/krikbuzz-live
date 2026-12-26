import { useCallback, useEffect, useRef, useState } from 'react';
import { getMyPredictions, submitPrediction } from '../../api/predictions.js';
import { useOnConnectionLive } from '../../hooks/useOnConnectionLive.js';
import { describePredictionError } from './predictionRules.js';

export const SETTLEMENT_REFRESH_MS = 1500;
export const SETTLEMENT_RETRY_MS = 5000;

function upsert(list, prediction) {
  const others = list.filter((item) => !(item.cycle === prediction.cycle && item.innings === prediction.innings && item.over === prediction.over));
  return [...others, prediction].sort((a, b) => a.innings - b.innings || a.over - b.over);
}

// The fan's predictions for the match's current cycle and the submit action.
// Predictions are settled on the server just after an over's last ball and
// nothing is pushed over the WebSocket, so the list is fetched again:
//  - when completionKey changes (an over or innings ended), after ~1.5 s,
//    and once more after ~5 s if an overdue prediction is still pending
//  - every time the live connection comes up, and when the cycle changes
//  - after a successful or duplicate submit
export function usePredictions({
  matchId,
  enabled,
  connectionStatus,
  completionKey,
  cycle,
  hasOverduePending = () => false,
  refreshMs = SETTLEMENT_REFRESH_MS,
  retryMs = SETTLEMENT_RETRY_MS,
}) {
  const [mine, setMine] = useState({ status: 'idle', error: null, cycle: null, predictions: [] });
  const [submitState, setSubmitState] = useState({ submitting: false, error: null, lastSubmitted: null });
  const request = useRef(0);
  const overdueRef = useRef(hasOverduePending);
  useEffect(() => {
    overdueRef.current = hasOverduePending;
  }, [hasOverduePending]);

  const fetchMine = useCallback(async () => {
    const id = ++request.current;
    try {
      const data = await getMyPredictions(matchId);
      if (id !== request.current) return null;
      setMine({ status: 'ready', error: null, cycle: data.cycle, predictions: data.predictions });
      return data.predictions;
    } catch (error) {
      if (id !== request.current || error?.kind === 'cancelled') return null;
      setMine((current) => (current.status === 'ready' ? { ...current, error } : { ...current, status: 'error', error }));
      return null;
    }
  }, [matchId]);

  // Initial load, and again for a new cycle.
  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setTimeout(() => {
      setMine((current) => (current.status === 'ready' && current.cycle === cycle ? current : { status: 'loading', error: null, cycle: null, predictions: [] }));
      fetchMine();
    }, 0);
    return () => {
      clearTimeout(timer);
      request.current += 1;
    };
  }, [enabled, matchId, cycle, fetchMine]);

  useOnConnectionLive(connectionStatus, fetchMine, enabled);

  // An over or innings ended: settlement runs on the server just after it.
  const seenKey = useRef(completionKey);
  useEffect(() => {
    if (completionKey === seenKey.current) return undefined;
    seenKey.current = completionKey;
    if (!enabled) return undefined;
    let retryTimer = null;
    const first = setTimeout(async () => {
      const predictions = await fetchMine();
      if (predictions && predictions.some((prediction) => overdueRef.current(prediction))) {
        retryTimer = setTimeout(fetchMine, retryMs - refreshMs);
      }
    }, refreshMs);
    return () => {
      clearTimeout(first);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [completionKey, enabled, fetchMine, refreshMs, retryMs]);

  const submit = useCallback(
    async ({ innings, over, bucket }) => {
      setSubmitState({ submitting: true, error: null, lastSubmitted: null });
      try {
        const prediction = await submitPrediction(matchId, { innings, over, bucket });
        setMine((current) => ({ ...current, status: 'ready', predictions: upsert(current.predictions, prediction) }));
        setSubmitState({ submitting: false, error: null, lastSubmitted: prediction });
        return true;
      } catch (error) {
        const described = describePredictionError(error);
        setSubmitState({ submitting: false, error: { ...described, innings, over }, lastSubmitted: null });
        if (described.kind === 'duplicate' || described.kind === 'closed') fetchMine(); // show the real state
        return false;
      }
    },
    [matchId, fetchMine],
  );

  const clearSubmitError = useCallback(() => setSubmitState((current) => ({ ...current, error: null })), []);

  return { mine, submitState, submit, refresh: fetchMine, clearSubmitError };
}
