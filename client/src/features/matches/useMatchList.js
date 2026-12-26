import { useCallback, useEffect, useRef, useState } from 'react';
import { listMatches } from '../../api/matches.js';
import { useDocumentVisible } from '../../hooks/useDocumentVisible.js';

// GET /api/matches, refreshed every pollMs while the tab is visible. A failed
// refresh keeps the last good list and reports the error alongside it.
export function useMatchList({ pollMs = 20000 } = {}) {
  const [matches, setMatches] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(null);
  const visible = useDocumentVisible();
  const controllerRef = useRef(null);

  const load = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const list = await listMatches(undefined, { signal: controller.signal });
      setMatches(list);
      setError(null);
      setUpdatedAt(Date.now());
    } catch (requestError) {
      if (requestError?.kind !== 'cancelled') setError(requestError);
    } finally {
      if (controllerRef.current === controller) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) return undefined;
    const first = setTimeout(load, 0);
    const timer = setInterval(load, pollMs);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      controllerRef.current?.abort();
    };
  }, [visible, pollMs, load]);

  // A manual retry shows the loading state again; polling refreshes quietly.
  const reload = useCallback(() => {
    setLoading(true);
    return load();
  }, [load]);

  return { matches, error, loading, updatedAt, reload };
}
