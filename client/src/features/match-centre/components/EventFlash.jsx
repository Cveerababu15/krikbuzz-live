import { useEffect, useState } from 'react';
import { cx } from '../../../lib/cx.js';
import { describeBall } from '../cricket.js';

const EVENTS = {
  four: { label: 'Four', className: 'bg-brand-fill text-white' },
  six: { label: 'Six', className: 'bg-saffron text-on-saffron' },
  wicket: { label: 'Wicket', className: 'bg-wicket text-on-wicket' },
};
const VISIBLE_MS = 3200;

// A short broadcast-style ribbon for a live boundary or wicket. Mount it with
// key={ball.seq}; it hides itself after a few seconds. The announcement for
// screen readers comes from the live region in the scorebug.
export function EventFlash({ ball }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, []);

  const event = EVENTS[describeBall(ball).kind];
  if (!event || !visible) return null;
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-flex animate-fade-up items-center rounded-sm px-2.5 py-1 font-display text-sm font-bold uppercase tracking-[0.16em]',
        event.className,
      )}
    >
      {event.label}
    </span>
  );
}
