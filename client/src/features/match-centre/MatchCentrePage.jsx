import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useOutletContext, useParams } from 'react-router';
import { useMatchCentre } from './useMatchCentre.js';
import { deriveScorecard } from './scorecard.js';
import { currentOverBalls, deriveScoreView } from './cricket.js';
import { Scorebug } from './components/Scorebug.jsx';
import { ConnectionStatus } from './components/ConnectionStatus.jsx';
import { OverTimeline } from './components/OverTimeline.jsx';
import { InningsSummary } from './components/InningsSummary.jsx';
import { ScorecardView } from './components/ScorecardView.jsx';
import { MatchInfo } from './components/MatchInfo.jsx';
import { SectionHeading } from '../../components/SectionHeading.jsx';
import { EmptyState, ErrorState } from '../../components/StateMessages.jsx';
import { Skeleton } from '../../components/Skeleton.jsx';
import { NotFoundPage } from '../../app/NotFoundPage.jsx';
import { ArrowLeftIcon } from '../../components/icons/index.jsx';
import { teamCode } from '../../lib/format.js';
import { cx } from '../../lib/cx.js';
import { usePageTitle } from '../../hooks/usePageTitle.js';
import { useCommentary } from '../commentary/useCommentary.js';
import { CommentaryFeed } from '../commentary/CommentaryFeed.jsx';
import { useChat } from '../chat/useChat.js';
import { ChatPanel } from '../chat/ChatPanel.jsx';
import { LARGE_SCREEN_QUERY, useMediaQuery } from '../../hooks/useMediaQuery.js';
import { useAuth } from '../auth/useAuth.js';
import { overCompletionKey } from './overCompletion.js';
import { usePredictions } from '../predictions/usePredictions.js';
import { isOverdue } from '../predictions/predictionRules.js';
import { PredictionPanel } from '../predictions/PredictionPanel.jsx';
import { MyPredictions } from '../predictions/MyPredictions.jsx';
import { RoleNotice, SignInPrompt } from '../../components/SignInPrompt.jsx';
import { useLeaderboard } from '../leaderboard/useLeaderboard.js';
import { LeaderboardSection, LeaderboardTopTen } from '../leaderboard/LeaderboardView.jsx';
import { useAsk } from '../ask/useAsk.js';
import { AskPanel } from '../ask/AskPanel.jsx';

// On large screens chat lives in the side column, so its tab is hidden there.
const TABS = [
  { to: '', label: 'Live', end: true },
  { to: 'predict', label: 'Predict' },
  { to: 'leaderboard', label: 'Leaderboard' },
  { to: 'scorecard', label: 'Scorecard' },
  { to: 'chat', label: 'Chat', smallScreensOnly: true },
  { to: 'ask', label: 'Ask' },
  { to: 'info', label: 'Match info' },
];

function MiniScore({ summary }) {
  const view = deriveScoreView(summary);
  if (!view.current || summary.status === 'completed') return null;
  return (
    <p className="flex shrink-0 items-baseline gap-1.5 font-display font-bold tabular-nums text-ink lg:hidden" aria-hidden="true">
      <span className="text-muted">{teamCode(view.current.battingTeam)}</span>
      <span key={`${view.current.runs}-${view.current.wickets}`} className="animate-score-pop text-lg">
        {view.current.runs}/{view.current.wickets}
      </span>
      <span className="text-sm font-semibold text-muted">({view.current.overs})</span>
    </p>
  );
}

function MatchCentreSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 py-6 sm:px-6" role="status" aria-label="Loading match">
      <Skeleton className="h-5 w-40" />
      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid gap-4">
          <div className="rounded-lg bg-bug p-5">
            <div className="grid gap-4">
              <span className="block h-9 w-2/3 rounded-sm bg-bug-2" />
              <span className="block h-9 w-1/2 rounded-sm bg-bug-2" />
              <span className="block h-12 rounded-sm bg-bug-2" />
            </div>
          </div>
          <Skeleton className="h-11" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <div className="hidden gap-3 lg:grid lg:content-start">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      </div>
    </div>
  );
}

export function MatchCentrePage() {
  const { matchId } = useParams();
  const { state, connection, reload, reconnectNow, subscribe } = useMatchCentre(matchId);
  const { summary, balls, liveFromSeq } = state;
  // Batch 2 feature hooks live here, once per page, so switching tabs keeps their state.
  const { commentary, retry: retryCommentary } = useCommentary({
    matchId,
    enabled: state.status === 'ready',
    subscribe,
    connectionStatus: connection.status,
    matchCycle: state.cycle,
  });
  const chatFeature = useChat({ matchId, enabled: state.status === 'ready', subscribe, connectionStatus: connection.status });
  const isLargeScreen = useMediaQuery(LARGE_SCREEN_QUERY);
  const tabsRef = useRef(null);
  const { pathname } = useLocation();
  // Seven tabs overflow narrow screens: keep the active one in view (on a deep
  // link to Ask, say) by scrolling the strip only, never the page.
  useEffect(() => {
    const strip = tabsRef.current;
    const active = strip?.querySelector('[aria-current="page"]');
    if (!active) return;
    const start = active.offsetLeft - strip.offsetLeft;
    const end = start + active.offsetWidth;
    if (start < strip.scrollLeft) strip.scrollLeft = start;
    else if (end > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = end - strip.clientWidth;
  }, [pathname, isLargeScreen, state.status]);
  const { isFan } = useAuth();
  const completionKey = useMemo(() => overCompletionKey(summary, balls), [summary, balls]);
  const hasOverduePending = useCallback((prediction) => isOverdue(prediction, summary, balls), [summary, balls]);
  const predictions = usePredictions({
    matchId,
    enabled: state.status === 'ready' && isFan,
    connectionStatus: connection.status,
    completionKey,
    cycle: state.cycle,
    hasOverduePending,
  });
  const askFeature = useAsk({ matchId });
  const leaderboardFeature = useLeaderboard({ matchId, enabled: state.status === 'ready', connectionStatus: connection.status, completionKey });

  const scorecard = useMemo(() => deriveScorecard(summary, balls), [summary, balls]);
  const thisOver = useMemo(() => currentOverBalls(balls), [balls]);
  const lastBall = balls[balls.length - 1] ?? null;
  const latestLiveBall = lastBall && lastBall.seq > liveFromSeq ? lastBall : null;

  usePageTitle(summary ? `${summary.teamA} vs ${summary.teamB}` : 'Match centre');

  if (state.status === 'loading') return <MatchCentreSkeleton />;
  if (state.status === 'notFound') {
    return <NotFoundPage title="Match not found" message={`There is no match with the ID "${matchId}". It may have been removed.`} />;
  }
  if (state.status === 'error') {
    return (
      <div className="mx-auto w-full max-w-[90rem] px-4 py-10 sm:px-6">
        <ErrorState title="Couldn't load this match" error={state.error} onRetry={reload} />
      </div>
    );
  }

  const outletContext = { state, summary, balls, liveFromSeq, scorecard, reload, commentary, retryCommentary, chatFeature, isLargeScreen, predictions, completionKey, leaderboardFeature, askFeature };

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 pb-12 pt-4 sm:px-6 sm:pt-6">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
        <Link to="/" viewTransition className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-muted hover:text-ink">
          <ArrowLeftIcon size={16} />
          Matches
        </Link>
        <span aria-hidden="true" className="text-line-strong">
          /
        </span>
        <span className="truncate text-ink-2" aria-current="page">
          {summary.teamA} vs {summary.teamB}
        </span>
      </nav>

      <h1 className="mt-3 font-display text-3xl font-bold uppercase leading-tight tracking-wide text-ink sm:text-4xl">
        {summary.teamA} <span className="text-muted">vs</span> {summary.teamB}
      </h1>

      <div className="mt-5 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0">
          <Scorebug
            summary={summary}
            thisOver={thisOver}
            latestLiveBall={latestLiveBall}
            liveFromSeq={liveFromSeq}
            connectionSlot={<ConnectionStatus connection={connection} onRetry={reconnectNow} onDark />}
          />

          <div className="sticky top-[3.6875rem] z-30 -mx-4 mt-5 border-b border-line bg-canvas px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
            <div className="flex items-center justify-between gap-3">
              <nav ref={tabsRef} aria-label="Match sections" className="scroll-x-hidden -mb-px flex min-w-0 overflow-x-auto">
                {TABS.filter((tab) => !(tab.smallScreensOnly && isLargeScreen)).map((tab) => (
                  <NavLink
                    key={tab.label}
                    to={tab.to}
                    end={tab.end}
                    viewTransition
                    className={({ isActive }) =>
                      cx(
                        'shrink-0 border-b-[3px] px-3 py-3 font-display text-[0.9375rem] font-semibold uppercase tracking-[0.08em] first:pl-0 sm:px-4 sm:first:pl-0',
                        isActive ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink',
                      )
                    }
                  >
                    {tab.label}
                  </NavLink>
                ))}
              </nav>
              <MiniScore summary={summary} />
            </div>
          </div>

          <div className="mt-5">
            <Outlet context={outletContext} />
          </div>
        </div>

        {isLargeScreen ? (
          <aside className="min-w-0 lg:sticky lg:top-20" aria-label="Fan chat">
            <ChatPanel {...chatFeature} variant="rail" />
          </aside>
        ) : null}
      </div>
    </div>
  );
}

function useMatchOutlet() {
  return useOutletContext();
}

export function LiveTab() {
  const { summary, balls, liveFromSeq, commentary, retryCommentary } = useMatchOutlet();
  if (balls.length === 0) {
    return (
      <EmptyState title={summary.status === 'scheduled' ? 'Match not started' : 'No balls yet this cycle'}>
        The ball-by-ball timeline fills in as deliveries are bowled. This page updates live, so there's no need to refresh.
      </EmptyState>
    );
  }
  return (
    <div className="grid gap-8">
      <CommentaryFeed commentary={commentary} balls={balls} liveFromSeq={liveFromSeq} onRetry={retryCommentary} />
      <section aria-labelledby="timeline-heading" className="grid gap-3">
        <SectionHeading id="timeline-heading" aside={`${balls.length} deliveries`}>
          Ball by ball
        </SectionHeading>
        <OverTimeline balls={balls} summary={summary} liveFromSeq={liveFromSeq} commentaryBySeq={commentary.lines} />
      </section>
    </div>
  );
}

export function ScorecardTab() {
  const { summary, scorecard, reload } = useMatchOutlet();
  return (
    <section aria-labelledby="scorecard-heading" className="grid gap-4">
      <SectionHeading id="scorecard-heading">Scorecard</SectionHeading>
      <InningsSummary summary={summary} />
      <ScorecardView scorecard={scorecard} currentInnings={summary.currentInnings} onReload={reload} />
    </section>
  );
}

// Predict tab: the form and the fan's own predictions (fans only; anyone
// can see why they can't predict).
export function PredictTab() {
  const { summary, balls, predictions, leaderboardFeature } = useMatchOutlet();
  const { user, isFan } = useAuth();
  return (
    <div className="grid gap-6">
      {isFan ? (
        <>
          <PredictionPanel summary={summary} balls={balls} predictions={predictions} />
          <MyPredictions mine={predictions.mine} onRetry={predictions.refresh} />
        </>
      ) : user ? (
        <RoleNotice>Admin accounts can't make predictions. Fans predict how many runs each over will produce.</RoleNotice>
      ) : (
        <SignInPrompt action="predict how many runs an over will produce" />
      )}
      <LeaderboardTopTen {...leaderboardFeature} />
    </div>
  );
}

export function LeaderboardTab() {
  const { leaderboardFeature, predictions } = useMatchOutlet();
  return <LeaderboardSection {...leaderboardFeature} myPredictions={predictions.mine.predictions} />;
}

// Chat tab (smaller screens). On large screens chat is already in the side
// column, so this route goes back to Live.
export function ChatTab() {
  const { chatFeature, isLargeScreen } = useMatchOutlet();
  if (isLargeScreen) return <Navigate to=".." relative="path" replace />;
  return <ChatPanel {...chatFeature} variant="tab" />;
}

export function AskTab() {
  const { askFeature } = useMatchOutlet();
  return <AskPanel {...askFeature} />;
}

export function InfoTab() {
  const { summary } = useMatchOutlet();
  return (
    <section aria-labelledby="info-heading" className="grid gap-4">
      <SectionHeading id="info-heading">Match information</SectionHeading>
      <MatchInfo summary={summary} />
      <div>
        <SectionHeading as="h3" className="mb-3">
          Innings
        </SectionHeading>
        <InningsSummary summary={summary} />
      </div>
      <p className="max-w-prose text-sm text-muted">
        Scores come from the Krikbuzz server and update live over a WebSocket. Batting and bowling figures are worked out from the ball-by-ball log
        and are shown only when they match the official totals. The data doesn't record who is on strike, so the striker isn't shown.
      </p>
    </section>
  );
}
