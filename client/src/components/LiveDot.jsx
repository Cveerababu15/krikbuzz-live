import { cx } from '../lib/cx.js';

// A small pulsing dot for "live" (the pulse stops under reduced motion).
export function LiveDot({ tone = 'live', pulse = true, className }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-block size-2 shrink-0 rounded-full',
        tone === 'onLive' && 'bg-white',
        tone === 'live' && 'bg-live',
        tone === 'green' && 'bg-green',
        tone === 'muted' && 'bg-muted',
        tone === 'saffron' && 'bg-saffron',
        pulse && tone !== 'muted' && 'animate-live-pulse',
        className,
      )}
    />
  );
}
