import { useSyncExternalStore } from 'react';

function subscribe(callback) {
  document.addEventListener('visibilitychange', callback);
  return () => document.removeEventListener('visibilitychange', callback);
}

export function useDocumentVisible() {
  return useSyncExternalStore(subscribe, () => document.visibilityState !== 'hidden', () => true);
}
