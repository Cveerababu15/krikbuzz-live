import { Link } from 'react-router';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { ChevronRightIcon } from '../../components/icons/index.jsx';
import { inningsForTeam } from '../match-centre/cricket.js';
import { formatDecimal, teamCode } from '../../lib/format.js';

function TeamCell({ team, summary }) {
  const innings = inningsForTeam(summary, team);
  const batting = summary.status === 'live' && summary.innings[summary.currentInnings - 1]?.battingTeam === team;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span
        aria-hidden="true"
        className={`grid h-7 w-9 shrink-0 place-items-center rounded-sm font-display text-sm font-bold ${batting ? 'bg-saffron text-on-saffron' : 'bg-surface-3 text-ink-2'}`}
      >
        {teamCode(team)}
      </span>
      <span className="min-w-0 flex-1 truncate font-semibold text-ink">{team}</span>
      <span className="shrink-0 font-display text-lg font-bold tabular-nums text-ink">
        {innings ? (
          <>
            {innings.runs}/{innings.wickets} <span className="text-sm font-semibold text-muted">({innings.overs})</span>
          </>
        ) : (
          <span className="text-sm font-semibold text-muted">–</span>
        )}
      </span>
    </div>
  );
}

function statusLine(match) {
  if (match.status === 'completed') return match.result ?? 'Match completed';
  if (match.status === 'scheduled') return 'Starts soon';
  const current = match.innings[match.currentInnings - 1];
  if (match.target && current) {
    const need = Math.max(match.target - current.runs, 0);
    return `${current.battingTeam} need ${need} · RRR ${formatDecimal(match.requiredRunRate)}`;
  }
  return current ? `Innings ${match.currentInnings} · RR ${formatDecimal(current.runRate)}` : 'In progress';
}

export function MatchRow({ match }) {
  return (
    <li>
      <Link
        to={`/matches/${encodeURIComponent(match.id)}`}
        viewTransition
        className="group grid gap-2.5 rounded-lg border border-line bg-surface px-4 py-3.5 shadow-panel transition-colors hover:border-brand/50 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6"
      >
        <div className="grid min-w-0 gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <StatusBadge status={match.status} />
            <span className="truncate text-sm text-muted">{match.oversPerInnings} overs</span>
          </div>
          <TeamCell team={match.teamA} summary={match} />
          <TeamCell team={match.teamB} summary={match} />
        </div>
        <div className="flex min-w-0 items-center justify-between gap-3 border-t border-line pt-2.5 sm:w-56 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
          <span className="min-w-0 text-sm font-semibold text-ink-2 sm:text-right">{statusLine(match)}</span>
          <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-brand">
            Match centre <ChevronRightIcon size={16} className="transition-transform group-hover:translate-x-0.5" />
          </span>
        </div>
      </Link>
    </li>
  );
}
