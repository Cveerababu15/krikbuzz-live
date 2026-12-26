import { cx } from '../lib/cx.js';
import { Button } from './Button.jsx';
import { AlertIcon, WifiOffIcon } from './icons/index.jsx';

// Shared empty and error states, so every screen fails and empties the same way.

export function EmptyState({ title, children, action, className, icon }) {
  return (
    <div className={cx('flex flex-col items-start gap-2 rounded-lg border border-dashed border-line-strong px-5 py-6', className)}>
      {icon ? <span className="text-muted">{icon}</span> : null}
      <p className="font-display text-lg font-semibold uppercase tracking-wide text-ink">{title}</p>
      {children ? <div className="max-w-prose text-sm text-muted">{children}</div> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', error, onRetry, retryLabel = 'Try again', className }) {
  const offline = error?.kind === 'network' || error?.kind === 'timeout';
  return (
    <div role="alert" className={cx('flex flex-col items-start gap-3 rounded-lg border border-wicket/40 bg-wicket-soft px-5 py-5', className)}>
      <div className="flex items-center gap-2 text-wicket-ink">
        {offline ? <WifiOffIcon /> : <AlertIcon />}
        <p className="font-display text-lg font-semibold uppercase tracking-wide">{title}</p>
      </div>
      {error?.message ? <p className="max-w-prose text-sm text-ink-2">{error.message}</p> : null}
      {onRetry ? (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}

export function Notice({ tone = 'info', children, className, role }) {
  const tones = {
    info: 'border-brand/30 bg-brand-soft text-ink',
    warning: 'border-saffron/50 bg-saffron-soft text-ink',
    success: 'border-green/40 bg-green-soft text-ink',
    error: 'border-wicket/40 bg-wicket-soft text-ink',
  };
  return (
    <div role={role} className={cx('rounded-md border px-3.5 py-2.5 text-sm', tones[tone], className)}>
      {children}
    </div>
  );
}
