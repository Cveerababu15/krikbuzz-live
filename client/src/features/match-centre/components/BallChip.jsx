import { cx } from '../../../lib/cx.js';
import { ballLabel, describeBall } from '../cricket.js';

const ON_LIGHT = {
  dot: 'bg-surface-3 text-muted',
  runs: 'bg-surface text-ink border border-line-strong',
  four: 'bg-brand-fill text-on-brand',
  six: 'bg-saffron text-on-saffron',
  wicket: 'bg-wicket text-on-wicket',
  extra: 'border border-dashed border-saffron-ink text-saffron-ink bg-transparent',
};

const ON_DARK = {
  dot: 'bg-bug-2 text-bug-muted',
  runs: 'bg-white/10 text-bug-ink',
  four: 'bg-brand-fill text-white ring-1 ring-white/30',
  six: 'bg-saffron text-on-saffron',
  wicket: 'bg-wicket text-on-wicket',
  extra: 'border border-dashed border-bug-accent text-bug-accent bg-transparent',
};

const SIZES = {
  sm: 'h-7 min-w-7 text-[0.8125rem]',
  md: 'h-8 min-w-8 text-sm',
  lg: 'h-10 min-w-10 text-base',
};

// One delivery as a broadcast-style chip: a solid dot for a dot ball, runs, 4 (blue), 6 (saffron),
// W (red), extras outlined (1wd, nb, 2lb). Screen readers get the full text.
export function BallChip({ ball, size = 'md', onDark = false, isNew = false }) {
  const { kind, short, text } = describeBall(ball);
  const palette = onDark ? ON_DARK : ON_LIGHT;
  const description = `${ballLabel(ball)}: ${text}`;
  return (
    <span
      className={cx(
        'inline-grid shrink-0 place-items-center rounded-full px-1.5 font-display font-bold leading-none tabular-nums',
        SIZES[size],
        kind === 'extra' && size !== 'lg' && 'text-[0.75rem]',
        palette[kind],
        isNew && 'animate-ball-in',
      )}
      title={description}
    >
      {kind === 'dot' ? (
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      ) : (
        <span aria-hidden="true">{short}</span>
      )}
      <span className="sr-only">{description}</span>
    </span>
  );
}
