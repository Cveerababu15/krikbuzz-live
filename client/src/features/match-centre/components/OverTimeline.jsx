import { useMemo, useState } from 'react';
import { cx } from '../../../lib/cx.js';
import { pluralize } from '../../../lib/format.js';
import { ChevronDownIcon } from '../../../components/icons/index.jsx';
import { ballLabel, describeBall, groupBallsIntoOvers } from '../cricket.js';
import { BallChip } from './BallChip.jsx';
import { AiBadge } from '../../commentary/AiBadge.jsx';
import { commentaryDisplayText } from '../../commentary/commentaryStore.js';

const INITIAL_OVERS = 8;
const DETAIL_KIND_CLASS = {
  wicket: 'text-wicket-ink font-semibold',
  six: 'text-saffron-ink font-semibold',
  four: 'text-brand font-semibold',
};

function OverGroup({ over, expanded, onToggle, liveFromSeq, inProgress, commentaryBySeq }) {
  const panelId = `over-${over.key.replace(':', '-')}`;
  return (
    <li className="border-b border-line last:border-b-0">
      <div className="grid grid-cols-[3.25rem_minmax(0,1fr)] items-start gap-x-3 px-3 py-3 sm:grid-cols-[4rem_minmax(0,1fr)_auto] sm:px-4">
        <div className="pt-0.5">
          <p className="font-display text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted">Over</p>
          <p className="font-display text-2xl font-bold leading-none tabular-nums text-ink">{over.over + 1}</p>
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
            <span className="truncate font-semibold text-ink">{over.bowlers.join(', ') || 'Unknown bowler'}</span>
            <span className="text-muted">
              {pluralize(over.runs, 'run')}
              {over.wickets > 0 ? ` · ${pluralize(over.wickets, 'wicket')}` : ''}
              {inProgress ? ' · in progress' : ''}
            </span>
          </div>
          <ol className="mt-2 flex flex-wrap gap-1.5" aria-label={`Over ${over.over + 1} deliveries`}>
            {over.balls.map((ball) => (
              <li key={ball.seq}>
                <BallChip ball={ball} isNew={ball.seq > liveFromSeq} />
              </li>
            ))}
          </ol>
        </div>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={expanded ? panelId : undefined}
          className="col-start-2 mt-2 inline-flex w-fit items-center gap-1 text-sm font-semibold text-brand hover:underline sm:col-start-3 sm:row-start-1 sm:mt-0"
        >
          {expanded ? 'Hide' : 'Ball by ball'}
          <ChevronDownIcon size={16} className={cx('transition-transform', expanded && 'rotate-180')} />
        </button>
      </div>
      {expanded ? (
        <ol id={panelId} className="mx-3 mb-3 divide-y divide-line rounded-md border border-line bg-surface-2 sm:mx-4 sm:ml-[5.25rem]">
          {over.balls
            .slice()
            .reverse()
            .map((ball) => {
              const { kind, text } = describeBall(ball);
              const line = commentaryBySeq?.[ball.seq];
              return (
                <li key={ball.seq} className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-baseline gap-2 px-3 py-2 text-sm">
                  <span className="font-display font-semibold tabular-nums text-muted">{ballLabel(ball)}</span>
                  {line ? (
                    // The ball's commentary line, when it has one.
                    <span className="min-w-0 text-ink-2">
                      <span className="break-words">{commentaryDisplayText(line, ball)}</span>
                      {line.source === 'ai' ? (
                        <span className="ml-2 inline-block align-middle">
                          <AiBadge />
                        </span>
                      ) : null}
                    </span>
                  ) : (
                    <span className="min-w-0 text-ink-2">
                      <span className="break-words">
                        {ball.bowler ?? 'Bowler'} to {ball.batter ?? 'batter'},{' '}
                      </span>
                      <span className={DETAIL_KIND_CLASS[kind]}>{text}</span>
                    </span>
                  )}
                  <span className="font-display font-semibold tabular-nums text-ink">
                    {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                  </span>
                </li>
              );
            })}
        </ol>
      ) : null}
    </li>
  );
}

// Ball-by-ball timeline: overs newest first, grouped under their innings.
export function OverTimeline({ balls, summary, liveFromSeq, commentaryBySeq }) {
  const overs = useMemo(() => groupBallsIntoOvers(balls).reverse(), [balls]);
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState(() => new Set());
  const latestKey = overs[0]?.key;

  const visible = showAll ? overs : overs.slice(0, INITIAL_OVERS);
  const groups = [];
  for (const over of visible) {
    const last = groups[groups.length - 1];
    if (last && last.innings === over.innings) last.overs.push(over);
    else groups.push({ innings: over.innings, overs: [over] });
  }

  const toggle = (key) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="grid gap-4">
      {groups.map((group) => {
        const innings = summary.innings[group.innings - 1];
        return (
          <section key={group.innings} aria-label={`Innings ${group.innings}`} className="overflow-hidden rounded-lg border border-line bg-surface shadow-panel">
            <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line bg-surface-2 px-3 py-2.5 sm:px-4">
              <h3 className="font-display text-base font-semibold uppercase tracking-[0.08em] text-ink">
                Innings {group.innings}
                {innings ? <span className="text-muted"> · {innings.battingTeam}</span> : null}
              </h3>
              {innings ? (
                <span className="font-display text-base font-semibold tabular-nums text-ink-2">
                  {innings.runs}/{innings.wickets} ({innings.overs})
                </span>
              ) : null}
            </header>
            <ol>
              {group.overs.map((over) => (
                <OverGroup
                  key={over.key}
                  over={over}
                  expanded={expanded.has(over.key)}
                  onToggle={() => toggle(over.key)}
                  liveFromSeq={liveFromSeq}
                  commentaryBySeq={commentaryBySeq}
                  inProgress={over.key === latestKey && !over.isComplete && summary.status === 'live'}
                />
              ))}
            </ol>
          </section>
        );
      })}
      {overs.length > INITIAL_OVERS ? (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className="justify-self-start rounded-md border border-line-strong bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-surface-2"
        >
          {showAll ? 'Show recent overs only' : `Show all ${overs.length} overs`}
        </button>
      ) : null}
    </div>
  );
}
