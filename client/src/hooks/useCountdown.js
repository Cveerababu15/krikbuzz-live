import { useEffect, useState } from 'react';

// Whole seconds left until `untilMs` (a Date.now() timestamp). Ticks every
// second only while a deadline is set and not yet reached; 0 afterwards or
// when there is nothing to wait for.
export function useCountdown(untilMs) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!untilMs) return undefined;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      return current;
    };
    const first = setTimeout(tick, 0);
    const timer = setInterval(() => {
      if (tick() >= untilMs) clearInterval(timer);
    }, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [untilMs]);
  if (!untilMs) return 0;
  return Math.max(0, Math.ceil((untilMs - now) / 1000));
}
