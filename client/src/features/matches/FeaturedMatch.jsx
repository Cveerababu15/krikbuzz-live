import { useMemo } from 'react';
import { useMatchCentre } from '../match-centre/useMatchCentre.js';
import { currentOverBalls } from '../match-centre/cricket.js';
import { Scorebug } from '../match-centre/components/Scorebug.jsx';
import { ConnectionStatus } from '../match-centre/components/ConnectionStatus.jsx';
import { ButtonLink } from '../../components/Button.jsx';
import { ErrorState } from '../../components/StateMessages.jsx';
import { ChevronRightIcon } from '../../components/icons/index.jsx';

// The featured match is fully live on the dashboard: same REST snapshot,
// WebSocket and store as the match centre.
export function FeaturedMatch({ matchId }) {
  const { state, connection, reload, reconnectNow } = useMatchCentre(matchId);
  const thisOver = useMemo(() => currentOverBalls(state.balls), [state.balls]);
  const lastBall = state.balls[state.balls.length - 1] ?? null;
  const latestLiveBall = lastBall && lastBall.seq > state.liveFromSeq ? lastBall : null;
  const href = `/matches/${encodeURIComponent(matchId)}`;

  if (state.status === 'loading') {
    return (
      <div className="rounded-lg bg-bug p-5" role="status" aria-label="Loading featured match">
        <div className="grid gap-4">
          <span className="block h-6 w-32 rounded-sm bg-bug-2" />
          <span className="block h-10 w-3/4 rounded-sm bg-bug-2" />
          <span className="block h-10 w-2/3 rounded-sm bg-bug-2" />
          <span className="block h-12 rounded-sm bg-bug-2" />
        </div>
      </div>
    );
  }
  if (state.status !== 'ready') {
    return <ErrorState title="Couldn't load the featured match" error={state.error} onRetry={reload} />;
  }

  return (
    <div className="grid gap-3">
      <Scorebug
        summary={state.summary}
        thisOver={thisOver}
        latestLiveBall={latestLiveBall}
        liveFromSeq={state.liveFromSeq}
        headingLevel="h3"
        connectionSlot={<ConnectionStatus connection={connection} onRetry={reconnectNow} onDark />}
      />
      <div className="flex flex-wrap items-center gap-2">
        <ButtonLink to={href} viewTransition>
          <span>Open match centre</span>
          <ChevronRightIcon size={16} />
        </ButtonLink>
        <ButtonLink to={`${href}/scorecard`} variant="secondary" viewTransition>
          Scorecard
        </ButtonLink>
      </div>
    </div>
  );
}
