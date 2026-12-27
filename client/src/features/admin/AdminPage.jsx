import { Link } from 'react-router';
import { useAuth } from '../auth/useAuth.js';
import { useAdminOverview } from './useAdminOverview.js';
import { AI_ACTIVITY_TEXT, aiActivity, formatUptime, heartbeat } from './adminRules.js';
import { Button } from '../../components/Button.jsx';
import { SectionHeading } from '../../components/SectionHeading.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { ErrorState, Notice } from '../../components/StateMessages.jsx';
import { Skeleton } from '../../components/Skeleton.jsx';
import { LiveDot } from '../../components/LiveDot.jsx';
import { PlayIcon } from '../../components/icons/index.jsx';
import { ChatMessageList } from '../chat/ChatMessageList.jsx';
import { LeaderboardCompact } from '../leaderboard/LeaderboardTable.jsx';
import { useNow } from '../../hooks/useNow.js';
import { formatTime } from '../../lib/format.js';
import { cx } from '../../lib/cx.js';
import { usePageTitle } from '../../hooks/usePageTitle.js';

const HEARTBEAT_TONE = { bowling: 'green', idle: 'live', waiting: 'saffron', notLive: 'muted' };

function Card({ title, aside, children, className }) {
  return (
    <section className={cx('grid content-start gap-3 rounded-lg border border-line bg-surface p-4 shadow-panel', className)}>
      <SectionHeading aside={aside}>{title}</SectionHeading>
      {children}
    </section>
  );
}

function HealthCard({ health, error }) {
  if (error) return <ErrorState title="Server unreachable" error={error} />;
  if (!health) return <Skeleton className="h-16" />;
  const ok = health.status === 'ok';
  return (
    <dl className="grid grid-cols-3 gap-3">
      <div>
        <dt className="text-[0.75rem] font-semibold uppercase tracking-[0.12em] text-muted">API</dt>
        <dd className={cx('flex items-center gap-2 font-display text-lg font-bold', ok ? 'text-green-ink' : 'text-wicket-ink')}>
          <LiveDot tone={ok ? 'green' : 'live'} pulse={false} />
          {ok ? 'OK' : 'Degraded'}
        </dd>
      </div>
      <div>
        <dt className="text-[0.75rem] font-semibold uppercase tracking-[0.12em] text-muted">Database</dt>
        <dd className="font-display text-lg font-bold capitalize text-ink">{health.database}</dd>
      </div>
      <div>
        <dt className="text-[0.75rem] font-semibold uppercase tracking-[0.12em] text-muted">Uptime</dt>
        <dd className="font-display text-lg font-bold tabular-nums text-ink">{formatUptime(health.uptimeSeconds)}</dd>
      </div>
    </dl>
  );
}

function MatchesCard({ overview, actions, simulate, now }) {
  if (!overview.matches) return <Skeleton className="h-24" />;
  if (overview.matches.length === 0) return <p className="text-sm text-muted">No matches yet. The demo match is created when the server starts.</p>;
  return (
    <ul className="divide-y divide-line">
      {overview.matches.map((match) => {
        const beat = heartbeat(match, overview.latestBallAt[match.id], now);
        const current = match.innings[(match.currentInnings ?? 1) - 1];
        return (
          <li key={match.id} className="grid min-w-0 gap-2 py-3 first:pt-0 last:pb-0">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 max-w-full">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={match.status} />
                  <span className="text-sm text-muted">
                    {match.id} · cycle {match.cycle} · last seq {match.lastSeq}
                  </span>
                </div>
                <Link to={`/matches/${encodeURIComponent(match.id)}`} className="mt-1 block truncate font-semibold text-ink hover:text-brand">
                  {match.teamA} vs {match.teamB}
                </Link>
                <p className="text-sm text-ink-2">
                  {current ? `${current.battingTeam} ${current.runs}/${current.wickets} (${current.overs})` : 'No innings yet'}
                  {match.result ? ` · ${match.result}` : ''}
                </p>
                <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-ink-2">
                  <LiveDot tone={HEARTBEAT_TONE[beat.state]} pulse={beat.state === 'bowling'} />
                  {beat.label}
                </p>
              </div>
              <Button size="sm" onClick={() => simulate(match.id)} loading={actions.pending === match.id} loadingLabel="Starting…">
                <span className="flex items-center gap-1.5">
                  <PlayIcon size={14} />
                  Start / resume
                </span>
              </Button>
            </div>
            {actions.results[match.id] ? (
              <Notice tone={actions.results[match.id].tone} role={actions.results[match.id].tone === 'error' ? 'alert' : 'status'}>
                {actions.results[match.id].text}
              </Notice>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function AiActivityCard({ recent }) {
  if (!recent) return <p className="text-sm text-muted">No match to check yet.</p>;
  if (recent.error || !recent.balls || !recent.commentary) return <ErrorState title="Couldn't check commentary" error={recent.error} />;
  const activity = aiActivity(recent.balls, recent.commentary);
  return (
    <div className="grid gap-2">
      <p className="font-display text-2xl font-bold tabular-nums text-ink">
        {activity.notable === 0 ? '–' : `${activity.ai} of ${activity.notable}`}
        <span className="ml-2 text-sm font-semibold text-muted">recent notable balls with AI lines</span>
      </p>
      <p className="text-sm text-ink-2">{AI_ACTIVITY_TEXT[activity.state]}</p>
      <p className="text-[0.8125rem] text-muted">An indicator from the last 40 balls of the featured match, not an official AI status.</p>
    </div>
  );
}

// Admin-only (RequireRole). Uses only existing endpoints: no controls are
// offered that the server doesn't support.
export function AdminPage() {
  usePageTitle('Admin');
  const { user } = useAuth();
  const { overview, actions, simulate, refresh } = useAdminOverview();
  const now = useNow(1000);

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex flex-col gap-3 border-b border-line pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-display text-sm font-semibold uppercase tracking-[0.18em] text-saffron-ink">Signed in as {user?.name}</p>
          <h1 className="font-display text-4xl font-bold uppercase tracking-wide text-ink">Admin dashboard</h1>
        </div>
        <div className="flex items-center gap-3 text-sm text-muted">
          {overview.checkedAt ? <span>Checked {formatTime(overview.checkedAt)} · every 10 s</span> : null}
          <Button variant="secondary" size="sm" onClick={refresh}>
            Refresh
          </Button>
        </div>
      </div>

      {overview.status === 'error' ? (
        <div className="mt-6">
          <ErrorState title="Couldn't load matches" error={overview.matchesError} onRetry={refresh} />
        </div>
      ) : null}

      <div className="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid min-w-0 gap-5">
          <Card title="Matches and simulator">
            <MatchesCard overview={overview} actions={actions} simulate={simulate} now={now} />
            <p className="text-[0.8125rem] text-muted">
              Heartbeat compares the latest ball's time with this browser's clock (the simulator bowls every 2.5 s); "Idle" means no ball for 10 s.
            </p>
          </Card>
          <Card title="Fan chat (read only)" aside={overview.featuredId ? `Latest 20 · ${overview.featuredId}` : null}>
            {overview.chat?.error ? (
              <ErrorState title="Couldn't load chat" error={overview.chat.error} />
            ) : overview.chat?.data ? (
              <ChatMessageList className="h-72 rounded-md border border-line" messages={overview.chat.data.messages} emptyText="No chat messages yet." />
            ) : (
              <Skeleton className="h-40" />
            )}
          </Card>
        </div>
        <div className="grid min-w-0 gap-5">
          <Card title="Server health">
            <HealthCard health={overview.health} error={overview.healthError} />
          </Card>
          <Card title="AI commentary activity">
            <AiActivityCard recent={overview.recent} />
          </Card>
          <Card title="Leaderboard" aside={overview.featuredId ? 'Top 10' : null}>
            {overview.leaderboard?.error ? (
              <ErrorState title="Couldn't load the leaderboard" error={overview.leaderboard.error} />
            ) : overview.leaderboard?.data ? (
              overview.leaderboard.data.leaderboard.length > 0 ? (
                <LeaderboardCompact entries={overview.leaderboard.data.leaderboard} />
              ) : (
                <p className="text-sm text-muted">No scored predictions yet.</p>
              )
            ) : (
              <Skeleton className="h-32" />
            )}
          </Card>
          <Card title="Not available from here">
            <p className="text-sm text-ink-2">
              The server has no endpoints to stop a simulation, delete chat messages, manage users or create matches, so this dashboard doesn't offer them.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
