import { cx } from '../../../lib/cx.js';
import { formatDecimal } from '../../../lib/format.js';
import { totalExtras } from '../cricket.js';

// Team totals for each innings, straight from the server summary.
export function InningsSummary({ summary, className }) {
  if (summary.innings.length === 0) {
    return <p className={cx('text-sm text-muted', className)}>The first innings hasn't started yet.</p>;
  }
  return (
    <ol className={cx('grid gap-3', className)}>
      {summary.innings.map((innings, index) => {
        const extras = innings.extras;
        const extrasTotal = totalExtras(extras);
        const isCurrent = summary.status === 'live' && summary.currentInnings === index + 1;
        return (
          <li key={innings.battingTeam} className={cx('rounded-md border px-3.5 py-3', isCurrent ? 'border-brand/50 bg-brand-soft' : 'border-line bg-surface')}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate text-sm font-semibold text-ink-2">
                <span className="text-muted">Inns {index + 1} · </span>
                {innings.battingTeam}
              </p>
              <p className="shrink-0 font-display text-2xl font-bold tabular-nums text-ink">
                {innings.runs}/{innings.wickets}
              </p>
            </div>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.8125rem] text-muted">
              <span>{innings.overs} ov</span>
              <span>RR {formatDecimal(innings.runRate)}</span>
              <span>
                Extras {extrasTotal} (wd {extras.wides}, nb {extras.noBalls}, b {extras.byes}, lb {extras.legByes})
              </span>
              {innings.isComplete ? <span className="font-semibold text-ink-2">Complete</span> : null}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
