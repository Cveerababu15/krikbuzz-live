import { cx } from '../../lib/cx.js';
import { isTied, rankText } from './leaderboardRules.js';

const TH = 'px-3 py-2 text-right font-display text-[0.75rem] font-semibold uppercase tracking-[0.12em] text-muted';
const TD = 'px-3 py-2.5 text-right tabular-nums';

export function LeaderboardTable({ entries, currentUserId, caption = 'Leaderboard' }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface shadow-panel">
      <table className="w-full min-w-[30rem] border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface-2">
          <tr>
            <th scope="col" className={cx(TH, 'w-14 text-left')}>Rank</th>
            <th scope="col" className={cx(TH, 'text-left')}>Fan</th>
            <th scope="col" className={TH}>Points</th>
            <th scope="col" className={TH}>
              <abbr title="Settled predictions" className="no-underline">Preds</abbr>
            </th>
            <th scope="col" className={TH}>Exact</th>
            <th scope="col" className={TH}>
              <abbr title="Neighbouring bucket" className="no-underline">Close</abbr>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {entries.map((entry, index) => {
            const you = currentUserId && entry.userId === currentUserId;
            return (
              <tr key={entry.userId} className={you ? 'bg-brand-soft' : undefined} aria-current={you ? 'true' : undefined}>
                <td className={cx(TD, 'text-left font-display text-base font-bold text-ink')}>
                  {rankText(entries, index)}
                  {isTied(entries, index) ? <span className="sr-only"> (tied)</span> : null}
                </td>
                <th scope="row" className={cx(TD, 'max-w-[12rem] text-left font-semibold text-ink')}>
                  <span className="block truncate">
                    {entry.name}
                    {you ? <span className="ml-2 font-semibold text-brand">You</span> : null}
                  </span>
                </th>
                <td className={cx(TD, 'font-display text-base font-bold text-ink')}>{entry.points}</td>
                <td className={TD}>{entry.predictions}</td>
                <td className={TD}>{entry.exact}</td>
                <td className={TD}>{entry.adjacent}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// Compact top-10 list for the Predict tab and the admin dashboard.
export function LeaderboardCompact({ entries, currentUserId, max = 10 }) {
  const top = entries.slice(0, max);
  return (
    <ol className="overflow-hidden rounded-lg border border-line bg-surface shadow-panel" aria-label={`Top ${max} fans`}>
      {top.map((entry, index) => {
        const you = currentUserId && entry.userId === currentUserId;
        return (
          <li key={entry.userId} className={cx('flex min-w-0 items-center gap-3 border-b border-line px-3 py-2 last:border-b-0', you && 'bg-brand-soft')}>
            <span className="w-8 shrink-0 font-display text-base font-bold tabular-nums text-muted">{rankText(top, index)}</span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
              {entry.name}
              {you ? <span className="ml-2 text-brand">You</span> : null}
            </span>
            <span className="shrink-0 font-display text-base font-bold tabular-nums text-ink">{entry.points}</span>
          </li>
        );
      })}
    </ol>
  );
}
