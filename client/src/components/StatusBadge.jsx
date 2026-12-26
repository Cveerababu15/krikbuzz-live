import { cx } from '../lib/cx.js';
import { LiveDot } from './LiveDot.jsx';

const STYLES = {
  live: 'bg-live text-white',
  scheduled: 'bg-brand-soft text-brand border border-brand/30',
  completed: 'bg-surface-3 text-ink-2',
};
const LABELS = { live: 'Live', scheduled: 'Upcoming', completed: 'Result' };

export function StatusBadge({ status, className }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 font-display text-[0.8125rem] font-semibold uppercase tracking-[0.08em]',
        STYLES[status] ?? STYLES.completed,
        className,
      )}
    >
      {status === 'live' ? <LiveDot tone="onLive" /> : null}
      {LABELS[status] ?? status}
    </span>
  );
}
