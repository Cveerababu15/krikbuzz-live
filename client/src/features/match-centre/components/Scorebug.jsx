import { cx } from '../../../lib/cx.js';
import { formatDecimal, pluralize, teamCode } from '../../../lib/format.js';
import { StatusBadge } from '../../../components/StatusBadge.jsx';
import { deriveScoreView, describeBall, inningsForTeam, totalExtras } from '../cricket.js';
import { BallChip } from './BallChip.jsx';
import { EventFlash } from './EventFlash.jsx';

function TeamLine({ team, innings, batting, completed, emphasised }) {
  return (
    <div className={cx('flex min-w-0 items-center gap-3 py-2', !emphasised && 'opacity-90')}>
      <span
        aria-hidden="true"
        className={cx(
          'grid h-9 w-11 shrink-0 place-items-center rounded-sm font-display text-base font-bold tracking-wide',
          batting ? 'bg-bug-accent text-on-saffron' : 'bg-bug-2 text-bug-ink',
        )}
      >
        {teamCode(team)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-bug-ink">{team}</p>
        {batting && !completed ? <p className="text-xs font-semibold uppercase tracking-[0.12em] text-bug-accent">Batting</p> : null}
      </div>
      {innings ? (
        <p className="flex shrink-0 items-baseline gap-1.5 font-display tabular-nums text-bug-ink">
          <span
            key={`${innings.runs}-${innings.wickets}`}
            className={cx('inline-block font-bold leading-none', emphasised ? 'animate-score-pop text-[2.5rem] sm:text-5xl' : 'text-2xl sm:text-3xl')}
          >
            {innings.runs}/{innings.wickets}
          </span>
          <span className={cx('text-bug-muted', emphasised ? 'text-lg' : 'text-base')}>({innings.overs})</span>
        </p>
      ) : (
        <p className="shrink-0 font-display text-lg text-bug-muted">Yet to bat</p>
      )}
    </div>
  );
}

function Stat({ label, value, accent = false }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-bug-muted">{label}</dt>
      <dd className={cx('truncate font-display text-xl font-semibold tabular-nums', accent ? 'text-bug-accent' : 'text-bug-ink')}>{value}</dd>
    </div>
  );
}

// The broadcast scorebug: both teams, the batting side emphasised, rates and
// the chase equation, overs progress and this over. All values come from the
// server summary (updated live from ball.scoreAfter); nothing is projected.
export function Scorebug({ summary, thisOver = [], latestLiveBall = null, liveFromSeq = Infinity, connectionSlot = null, headingLevel = 'h2', title }) {
  const view = deriveScoreView(summary);
  const completed = summary.status === 'completed';
  const current = view.current;
  const battingTeam = !completed ? current?.battingTeam : null;
  const extrasTotal = current ? totalExtras(current.extras) : 0;
  const Heading = headingLevel;
  const latestDescription = latestLiveBall ? describeBall(latestLiveBall).text : null;

  return (
    <section aria-label="Scoreboard" className="overflow-hidden rounded-lg bg-bug text-bug-ink shadow-panel">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-bug-line px-4 py-2.5 sm:px-5">
        <StatusBadge status={summary.status} />
        <Heading className="min-w-0 flex-1 truncate text-sm font-semibold text-bug-muted">
          {title ?? `${summary.oversPerInnings}-over match · Innings ${summary.currentInnings ?? 1} of 2`}
        </Heading>
        {connectionSlot}
      </div>

      <div className="px-4 py-2 sm:px-5">
        {[summary.teamA, summary.teamB].map((team) => (
          <TeamLine
            key={team}
            team={team}
            innings={inningsForTeam(summary, team)}
            batting={team === battingTeam}
            completed={completed}
            emphasised={completed ? false : team === battingTeam}
          />
        ))}
      </div>

      {completed && summary.result ? (
        <p className="border-t border-bug-line px-4 py-3 font-display text-xl font-semibold uppercase tracking-wide text-bug-accent sm:px-5">{summary.result}</p>
      ) : null}

      {!completed && current ? (
        <div className="border-t border-bug-line px-4 py-3 sm:px-5">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 xs:grid-cols-4">
            <Stat label="Run rate" value={formatDecimal(current.runRate)} />
            {view.chase ? (
              <>
                <Stat label="Target" value={view.chase.target} />
                <Stat label="Req. rate" value={view.chase.requiredRunRate === null ? '–' : formatDecimal(view.chase.requiredRunRate)} accent />
                <Stat label="Extras" value={extrasTotal} />
              </>
            ) : (
              <>
                <Stat label="Overs" value={`${current.overs}/${summary.oversPerInnings}`} />
                <Stat label="Extras" value={extrasTotal} />
                <Stat label="Wkts left" value={Math.max(10 - current.wickets, 0)} />
              </>
            )}
          </dl>
          {/* Hidden once the target is reached: the result arrives with the next summary refresh. */}
          {view.chase && view.chase.runsNeeded > 0 ? (
            <p className="mt-3 rounded-sm bg-bug-2 px-3 py-2 text-[0.9375rem] font-semibold text-bug-ink">
              {current.battingTeam} need{' '}
              <span className="text-bug-accent">{pluralize(view.chase.runsNeeded, 'run')}</span> from{' '}
              <span className="text-bug-accent">{pluralize(view.chase.ballsLeft, 'ball')}</span>
            </p>
          ) : null}
          <div className="mt-3 h-1 overflow-hidden rounded-full bg-bug-2" aria-hidden="true">
            <div className="h-full rounded-full bg-bug-accent transition-[width] duration-500" style={{ width: `${view.oversProgress * 100}%` }} />
          </div>
        </div>
      ) : null}

      {!completed && thisOver.length > 0 ? (
        <div className="flex min-w-0 items-center gap-3 border-t border-bug-line px-4 py-3 sm:px-5">
          <span className="shrink-0 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-bug-muted">
            Over {thisOver[0].over + 1}
          </span>
          <ol className="scroll-x-hidden flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto" aria-label="This over">
            {thisOver.map((ball) => (
              <li key={ball.seq}>
                <BallChip ball={ball} onDark isNew={ball.seq > liveFromSeq} />
              </li>
            ))}
          </ol>
          {latestLiveBall ? <EventFlash key={latestLiveBall.seq} ball={latestLiveBall} /> : null}
        </div>
      ) : null}

      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {latestDescription && current ? `${latestDescription}. ${current.battingTeam} ${current.runs} for ${current.wickets} after ${current.overs} overs.` : ''}
      </p>
    </section>
  );
}
