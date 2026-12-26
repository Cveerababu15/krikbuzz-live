import { cx } from '../lib/cx.js';

// Broadcast-style section label: condensed uppercase with a saffron tick.
export function SectionHeading({ as: Tag = 'h2', children, aside, className, id }) {
  return (
    <div className={cx('flex items-center justify-between gap-3', className)}>
      <Tag id={id} className="flex min-w-0 items-center gap-2 font-display text-[0.9375rem] font-semibold uppercase tracking-[0.1em] text-ink-2">
        <span aria-hidden="true" className="h-3.5 w-1 shrink-0 rounded-[1px] bg-saffron" />
        <span className="truncate">{children}</span>
      </Tag>
      {aside ? <div className="shrink-0 text-sm text-muted">{aside}</div> : null}
    </div>
  );
}
