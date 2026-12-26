import { SOCKET_STATUS } from '../../../live/matchSocket.js';
import { LiveDot } from '../../../components/LiveDot.jsx';
import { useNow } from '../../../hooks/useNow.js';
import { cx } from '../../../lib/cx.js';

function describe(connection, now) {
  switch (connection.status) {
    case SOCKET_STATUS.LIVE:
      return { label: 'Live updates on', tone: 'green', pulse: true };
    case SOCKET_STATUS.RECONNECTING: {
      if (connection.retryAt) {
        const seconds = Math.max(0, Math.ceil((connection.retryAt - now) / 1000));
        return {
          label: seconds > 0 ? `Reconnecting in ${seconds}s` : 'Reconnecting…',
          announcement: 'Reconnecting',
          tone: 'saffron',
          pulse: false,
          canRetry: seconds > 1,
        };
      }
      return { label: 'Reconnecting…', announcement: 'Reconnecting', tone: 'saffron', pulse: true };
    }
    case SOCKET_STATUS.OFFLINE:
      return { label: 'Offline: waiting for network', tone: 'live', pulse: false };
    case SOCKET_STATUS.ERROR:
      return connection.reason === 'notFound'
        ? { label: 'Live updates unavailable', tone: 'live', pulse: false }
        : { label: 'Live updates paused', tone: 'live', pulse: false, canRetry: true };
    case SOCKET_STATUS.STOPPED:
      return null;
    default:
      return { label: 'Connecting…', tone: 'muted', pulse: false };
  }
}

// The live-connection pill. Screen readers hear each change of state once,
// through a separate live region without the per-second countdown.
export function ConnectionStatus({ connection, onRetry, onDark = false, className }) {
  const counting = connection.status === SOCKET_STATUS.RECONNECTING && Boolean(connection.retryAt);
  const now = useNow(1000, counting);
  const info = describe(connection, now);
  return (
    <div className={cx('flex min-w-0 items-center gap-2', className)}>
      <span className="sr-only" aria-live="polite">
        {info ? (info.announcement ?? info.label) : ''}
      </span>
      {info ? (
        <span
          aria-hidden="true"
          className={cx(
            'inline-flex min-w-0 items-center gap-2 rounded-full border px-2.5 py-1 text-[0.8125rem] font-semibold',
            onDark ? 'border-bug-line bg-bug-2 text-bug-ink' : 'border-line bg-surface text-ink-2',
          )}
        >
          <LiveDot tone={info.tone} pulse={info.pulse} />
          <span className="truncate">{info.label}</span>
        </span>
      ) : null}
      {info?.canRetry && onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className={cx('shrink-0 text-[0.8125rem] font-semibold underline-offset-2 hover:underline', onDark ? 'text-bug-accent' : 'text-brand')}
        >
          Retry now
        </button>
      ) : null}
    </div>
  );
}
