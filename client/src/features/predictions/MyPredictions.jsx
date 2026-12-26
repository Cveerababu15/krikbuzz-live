import { SectionHeading } from '../../components/SectionHeading.jsx';
import { EmptyState, ErrorState } from '../../components/StateMessages.jsx';
import { Skeleton } from '../../components/Skeleton.jsx';
import { cx } from '../../lib/cx.js';
import { bucketLabel } from './predictionRules.js';

const STATUS_STYLE = {
  pending: 'bg-surface-3 text-ink-2',
  scored: 'bg-green-soft text-green-ink',
  void: 'bg-surface-3 text-muted',
};
const STATUS_LABEL = { pending: 'Pending', scored: 'Scored', void: 'Void' };

function resultText(prediction) {
  if (prediction.status === 'pending') return 'Waiting for the over to finish';
  if (prediction.status === 'void') return 'Over not bowled (innings ended)';
  return `${prediction.actualRuns} ${prediction.actualRuns === 1 ? 'run' : 'runs'} (${bucketLabel(prediction.actualBucket)})`;
}

// The fan's predictions for this playthrough, from GET /predictions/me.
export function MyPredictions({ mine, onRetry }) {
  let body;
  if (mine.status === 'idle' || mine.status === 'loading') {
    body = (
      <div className="grid gap-2" role="status" aria-label="Loading your predictions">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
    );
  } else if (mine.status === 'error') {
    body = <ErrorState title="Couldn't load your predictions" error={mine.error} onRetry={onRetry} />;
  } else if (mine.predictions.length === 0) {
    body = <EmptyState title="No predictions yet">Your predictions for this playthrough will appear here, with points once each over is scored.</EmptyState>;
  } else {
    body = (
      <ol className="overflow-hidden rounded-lg border border-line bg-surface shadow-panel">
        {mine.predictions.map((prediction) => (
          <li key={prediction.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0 sm:px-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">
                Innings {prediction.innings} · Over {prediction.over + 1}: <span className="font-display text-base">{bucketLabel(prediction.bucket)}</span>
              </p>
              <p className="text-[0.8125rem] text-muted">{resultText(prediction)}</p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className={cx('rounded-sm px-2 py-0.5 font-display text-[0.75rem] font-semibold uppercase tracking-[0.08em]', STATUS_STYLE[prediction.status])}>
                {STATUS_LABEL[prediction.status] ?? prediction.status}
              </span>
              {prediction.status === 'scored' ? (
                <span className="font-display text-lg font-bold tabular-nums text-ink">+{prediction.points}</span>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    );
  }

  const total = mine.predictions.filter((prediction) => prediction.status === 'scored').reduce((sum, prediction) => sum + prediction.points, 0);
  return (
    <section aria-labelledby="my-predictions-heading" className="grid gap-3">
      <SectionHeading id="my-predictions-heading" aside={mine.status === 'ready' && mine.predictions.length > 0 ? `${total} pts this playthrough` : null}>
        My predictions
      </SectionHeading>
      {mine.status === 'ready' && mine.error ? <p className="text-sm text-muted">Couldn't refresh just now; showing the last update.</p> : null}
      {body}
    </section>
  );
}
