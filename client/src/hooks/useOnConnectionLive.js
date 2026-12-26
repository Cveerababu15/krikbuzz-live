import { useEffect, useRef } from 'react';

// Calls onLive each time the live connection status turns 'live' (the first
// open and every reconnect). Chat, commentary and prediction data are not
// replayed over the WebSocket, so features re-sync over REST at that moment.
export function useOnConnectionLive(connectionStatus, onLive, enabled = true) {
  const previous = useRef(connectionStatus);
  const callback = useRef(onLive);
  useEffect(() => {
    callback.current = onLive;
  }, [onLive]);
  useEffect(() => {
    const wasLive = previous.current === 'live';
    previous.current = connectionStatus;
    if (enabled && connectionStatus === 'live' && !wasLive) callback.current();
  }, [connectionStatus, enabled]);
}
