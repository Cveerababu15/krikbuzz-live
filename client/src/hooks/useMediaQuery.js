import { useCallback, useSyncExternalStore } from 'react';

// True while the media query matches, e.g. useMediaQuery('(min-width: 1024px)').
// Without matchMedia (tests, old browsers) it reports false.
export function useMediaQuery(query) {
  const subscribe = useCallback(
    (callback) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {};
      const list = window.matchMedia(query);
      list.addEventListener?.('change', callback);
      return () => list.removeEventListener?.('change', callback);
    },
    [query],
  );
  const getSnapshot = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false);
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export const LARGE_SCREEN_QUERY = '(min-width: 1024px)';
