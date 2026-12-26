import { useEffect, useState } from 'react';

// Current time, refreshed every intervalMs while active (for countdowns).
// The first refresh is scheduled at once, so a countdown that becomes active
// later never starts from a stale time.
export function useNow(intervalMs = 1000, active = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [intervalMs, active]);
  return now;
}
