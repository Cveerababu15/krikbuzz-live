import { useMatchList } from './useMatchList.js';
import { FeaturedMatch } from './FeaturedMatch.jsx';
import { MatchRow } from './MatchRow.jsx';
import { STATUS_GROUPS, countByStatus, pickFeaturedMatch } from './matchOrdering.js';
import { SectionHeading } from '../../components/SectionHeading.jsx';
import { EmptyState, ErrorState, Notice } from '../../components/StateMessages.jsx';
import { Skeleton } from '../../components/Skeleton.jsx';
import { LiveDot } from '../../components/LiveDot.jsx';
import { Button } from '../../components/Button.jsx';
import { usePageTitle } from '../../hooks/usePageTitle.js';

function Counts({ matches }) {
  const counts = countByStatus(matches);
  const items = [
    ['Live', counts.live, 'live'],
    ['Upcoming', counts.scheduled, 'muted'],
    ['Results', counts.completed, 'muted'],
  ];
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2">
      {items.map(([label, value, tone]) => (
        <div key={label} className="flex items-center gap-2">
          <LiveDot tone={value > 0 && tone === 'live' ? 'live' : 'muted'} pulse={value > 0 && tone === 'live'} />
          <dt className="text-sm font-semibold text-muted">{label}</dt>
          <dd className="font-display text-lg font-bold tabular-nums text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DashboardSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]" role="status" aria-label="Loading matches">
      <div className="rounded-lg bg-bug p-5">
        <div className="grid gap-4">
          <span className="block h-6 w-32 rounded-sm bg-bug-2" />
          <span className="block h-10 w-3/4 rounded-sm bg-bug-2" />
          <span className="block h-10 w-2/3 rounded-sm bg-bug-2" />
        </div>
      </div>
      <div className="grid content-start gap-3">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-24" />
      </div>
    </div>
  );
}

export function DashboardPage() {
  usePageTitle(null);
  const { matches, error, loading, reload } = useMatchList();
  const featured = pickFeaturedMatch(matches);
  const others = (matches ?? []).filter((match) => match.id !== featured?.id);

  let content;
  if (!matches && loading) content = <DashboardSkeleton />;
  else if (!matches && error) content = <ErrorState title="Couldn't load matches" error={error} onRetry={reload} />;
  else if (matches.length === 0) {
    content = (
      <EmptyState title="No matches yet" action={<Button variant="secondary" size="sm" onClick={reload}>Check again</Button>}>
        Matches appear here as soon as they are scheduled. The demo match is created when the server starts.
      </EmptyState>
    );
  } else {
    content = (
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <section aria-labelledby="featured-heading" className="grid min-w-0 gap-3">
          <SectionHeading id="featured-heading">{featured.status === 'live' ? 'Featured live match' : 'Featured match'}</SectionHeading>
          <FeaturedMatch matchId={featured.id} />
        </section>
        <div className="grid min-w-0 gap-6">
          {STATUS_GROUPS.map(({ status, title }) => {
            const group = others.filter((match) => match.status === status);
            if (group.length === 0) return null;
            return (
              <section key={status} aria-labelledby={`group-${status}`} className="grid gap-3">
                <SectionHeading id={`group-${status}`} aside={group.length}>
                  {title}
                </SectionHeading>
                <ul className="grid gap-3">
                  {group.map((match) => (
                    <MatchRow key={match.id} match={match} />
                  ))}
                </ul>
              </section>
            );
          })}
          {others.length === 0 ? (
            <section aria-labelledby="others-heading" className="grid gap-3">
              <SectionHeading id="others-heading">Other matches</SectionHeading>
              <EmptyState title="Nothing else on">
                The featured match is the only one right now. New matches will be listed here automatically.
              </EmptyState>
            </section>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 pb-12 pt-6 sm:px-6 sm:pt-8">
      <div className="flex flex-col gap-4 border-b border-line pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-display text-sm font-semibold uppercase tracking-[0.18em] text-saffron-ink">Match centre</p>
          <h1 className="font-display text-4xl font-bold uppercase leading-none tracking-wide text-ink sm:text-5xl">Matches</h1>
        </div>
        {matches ? <Counts matches={matches} /> : null}
      </div>
      {error && matches ? (
        <Notice tone="warning" className="mt-4" role="status">
          Couldn't refresh the match list ({error.message}). Showing the last update.
        </Notice>
      ) : null}
      <div className="mt-6">{content}</div>
    </div>
  );
}
