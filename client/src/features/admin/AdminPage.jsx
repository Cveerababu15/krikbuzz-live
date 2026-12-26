import { useState } from 'react';
import { Link } from 'react-router';
import { startSimulation } from '../../api/matches.js';
import { useMatchList } from '../matches/useMatchList.js';
import { Button } from '../../components/Button.jsx';
import { SectionHeading } from '../../components/SectionHeading.jsx';
import { StatusBadge } from '../../components/StatusBadge.jsx';
import { ErrorState, Notice } from '../../components/StateMessages.jsx';
import { Skeleton } from '../../components/Skeleton.jsx';
import { PlayIcon } from '../../components/icons/index.jsx';
import { usePageTitle } from '../../hooks/usePageTitle.js';

// Admin-only (RequireRole): start or resume a match simulation with
// POST /api/matches/:id/simulate.
export function AdminPage() {
  usePageTitle('Admin');
  const { matches, error, loading, reload } = useMatchList();
  const [pending, setPending] = useState(null);
  const [results, setResults] = useState({});

  const simulate = async (matchId) => {
    setPending(matchId);
    try {
      const result = await startSimulation(matchId);
      setResults((current) => ({
        ...current,
        [matchId]: {
          tone: 'success',
          text: result.started
            ? 'Simulation started on this server. Balls follow about every 2.5 s once it holds the simulator lease.'
            : 'This server was already simulating the match.',
        },
      }));
      reload();
    } catch (requestError) {
      setResults((current) => ({ ...current, [matchId]: { tone: 'error', text: requestError.message } }));
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="font-display text-4xl font-bold uppercase tracking-wide text-ink">Admin</h1>
      <p className="mt-2 max-w-prose text-ink-2">
        Start or resume the simulation of a match. A scheduled match starts, a live one continues, and a completed one starts its next cycle.
      </p>
      <div className="mt-8 max-w-3xl rounded-lg border border-line bg-surface shadow-panel">
        <div className="border-b border-line px-5 py-4">
          <SectionHeading>Simulation</SectionHeading>
        </div>
        {loading && !matches ? (
          <div className="grid gap-3 p-5">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : error && !matches ? (
          <div className="p-5">
            <ErrorState title="Couldn't load matches" error={error} onRetry={reload} />
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {matches.map((match) => (
              <li key={match.id} className="grid gap-3 px-5 py-4">
                {/* min-w-0: as a grid item this row would otherwise grow to the
                    truncated title's full width and overflow a 320px screen. */}
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 max-w-full">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={match.status} />
                      <span className="text-sm text-muted">ID {match.id} · cycle {match.cycle} · last seq {match.lastSeq}</span>
                    </div>
                    <Link to={`/matches/${encodeURIComponent(match.id)}`} className="mt-1 block truncate font-semibold text-ink hover:text-brand">
                      {match.teamA} vs {match.teamB}
                    </Link>
                  </div>
                  <Button size="sm" onClick={() => simulate(match.id)} loading={pending === match.id} loadingLabel="Starting…">
                    <span className="flex items-center gap-1.5">
                      <PlayIcon size={14} />
                      Start / resume
                    </span>
                  </Button>
                </div>
                {results[match.id] ? (
                  <Notice tone={results[match.id].tone} role="status">
                    {results[match.id].text}
                  </Notice>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
