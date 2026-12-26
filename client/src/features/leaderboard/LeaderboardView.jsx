import { Link } from 'react-router';
import { useAuth } from '../auth/useAuth.js';
import { SectionHeading } from '../../components/SectionHeading.jsx';
import { EmptyState, ErrorState } from '../../components/StateMessages.jsx';
import { Skeleton } from '../../components/Skeleton.jsx';
import { Button } from '../../components/Button.jsx';
import { formatTime } from '../../lib/format.js';
import { LEADERBOARD_LIMIT } from '../../api/predictions.js';
import { LeaderboardCompact, LeaderboardTable } from './LeaderboardTable.jsx';
import { yourPositionText } from './leaderboardRules.js';

const EMPTY_TEXT = 'No scored predictions yet. Rankings appear once the first predicted over is scored.';

function Body({ leaderboard, onRetry, children }) {
  if (leaderboard.status === 'idle' || leaderboard.status === 'loading') {
    return (
      <div className="grid gap-2" role="status" aria-label="Loading leaderboard">
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    );
  }
  if (leaderboard.status === 'error') return <ErrorState title="Couldn't load the leaderboard" error={leaderboard.error} onRetry={onRetry} />;
  if (leaderboard.entries.length === 0) return <EmptyState title="No rankings yet">{EMPTY_TEXT}</EmptyState>;
  return children;
}

// Full leaderboard (its own tab).
export function LeaderboardSection({ leaderboard, refresh, myPredictions }) {
  const { user } = useAuth();
  const position = leaderboard.status === 'ready' ? yourPositionText({ entries: leaderboard.entries, user, myPredictions, limit: LEADERBOARD_LIMIT }) : null;
  return (
    <section aria-labelledby="leaderboard-heading" className="grid gap-3">
      <SectionHeading id="leaderboard-heading" aside={leaderboard.updatedAt ? `Updated ${formatTime(leaderboard.updatedAt)}` : null}>
        Leaderboard
      </SectionHeading>
      <p className="text-sm text-muted">Top {LEADERBOARD_LIMIT} fans by points from scored predictions across every playthrough of this match. Equal points share a rank.</p>
      {leaderboard.status === 'ready' && leaderboard.error ? <p className="text-sm text-muted">Couldn't refresh just now; showing the last update.</p> : null}
      <Body leaderboard={leaderboard} onRetry={refresh}>
        <LeaderboardTable entries={leaderboard.entries} currentUserId={user?.id} caption={`Top ${LEADERBOARD_LIMIT} fans`} />
      </Body>
      {position ? <p className="text-sm font-semibold text-ink-2">{position}</p> : null}
      <Button variant="secondary" size="sm" className="justify-self-start" onClick={refresh}>
        Refresh
      </Button>
    </section>
  );
}

// Top 10 (Predict tab).
export function LeaderboardTopTen({ leaderboard, refresh }) {
  const { user } = useAuth();
  return (
    <section aria-labelledby="top-ten-heading" className="grid gap-3">
      <SectionHeading id="top-ten-heading" aside={<Link to="../leaderboard" relative="path" className="font-semibold text-brand hover:underline">Full leaderboard</Link>}>
        Top 10
      </SectionHeading>
      <Body leaderboard={leaderboard} onRetry={refresh}>
        <LeaderboardCompact entries={leaderboard.entries} currentUserId={user?.id} />
      </Body>
    </section>
  );
}
