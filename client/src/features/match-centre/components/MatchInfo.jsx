import { formatDateTime } from '../../../lib/format.js';

const STATUS_TEXT = { live: 'In progress', scheduled: 'Not started', completed: 'Completed' };

export function MatchInfo({ summary, compact = false }) {
  const rows = [
    ['Teams', `${summary.teamA} vs ${summary.teamB}`],
    ['Format', `${summary.oversPerInnings} overs per side`],
    ['Status', STATUS_TEXT[summary.status] ?? summary.status],
    ['Result', summary.result ?? (summary.status === 'completed' ? '–' : 'Not decided yet')],
    ['Started', formatDateTime(summary.startedAt) ?? 'Not started'],
    ['Finished', formatDateTime(summary.completedAt) ?? '–'],
  ];
  if (!compact) {
    rows.push(['Playthrough', `Cycle ${summary.cycle} (the demo match restarts after each result)`]);
    rows.push(['Match ID', summary.id]);
  }
  return (
    <dl className="divide-y divide-line rounded-lg border border-line bg-surface shadow-panel">
      {rows.map(([label, value]) => (
        <div key={label} className={compact ? 'grid gap-0.5 px-4 py-2.5' : 'grid gap-1 px-4 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4'}>
          <dt className="text-[0.8125rem] font-semibold text-muted">{label}</dt>
          <dd className="min-w-0 break-words text-sm text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
