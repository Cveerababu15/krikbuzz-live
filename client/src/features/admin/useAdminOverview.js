import { useCallback, useEffect, useRef, useState } from 'react';
import { getBallPage, listMatches, startSimulation } from '../../api/matches.js';
import { getCommentaryPage } from '../../api/commentary.js';
import { getChatHistory } from '../../api/chat.js';
import { getLeaderboard } from '../../api/predictions.js';
import { getServerHealth } from '../../api/system.js';
import { useDocumentVisible } from '../../hooks/useDocumentVisible.js';
import { pickFeaturedMatch } from '../matches/matchOrdering.js';

export const ADMIN_POLL_MS = 10000;
const RECENT_BALLS = 40;

function settled(result) {
  return result.status === 'fulfilled' ? { data: result.value, error: null } : { data: null, error: result.reason };
}

// Everything the admin dashboard shows, read from existing endpoints and
// refreshed every 10 s while the tab is visible. Each section loads on its
// own, so one failing endpoint never hides the others. No WebSocket is opened.
export function useAdminOverview({ pollMs = ADMIN_POLL_MS } = {}) {
  const [overview, setOverview] = useState({ status: 'loading', matches: null, matchesError: null, health: null, healthError: null, latestBallAt: {}, featuredId: null, recent: null, chat: null, leaderboard: null, checkedAt: null });
  const [actions, setActions] = useState({ pending: null, results: {} });
  const visible = useDocumentVisible();
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    const [matchesResult, healthResult] = await Promise.allSettled([listMatches(), getServerHealth()]);
    const matches = settled(matchesResult);
    const health = settled(healthResult);
    const list = matches.data ?? [];
    const live = list.filter((match) => match.status === 'live' && match.lastSeq > 0).slice(0, 5);
    const featured = pickFeaturedMatch(list);
    const since = featured ? Math.max(0, featured.lastSeq - RECENT_BALLS) : 0;

    const [latestResults, ballsResult, commentaryResult, chatResult, boardResult] = await Promise.all([
      Promise.allSettled(live.map((match) => getBallPage(match.id, { since: match.lastSeq - 1, limit: 1 }))),
      featured ? Promise.allSettled([getBallPage(featured.id, { since, limit: RECENT_BALLS })]).then(([result]) => result) : null,
      featured ? Promise.allSettled([getCommentaryPage(featured.id, { since, limit: RECENT_BALLS })]).then(([result]) => result) : null,
      featured ? Promise.allSettled([getChatHistory(featured.id, { limit: 20 })]).then(([result]) => result) : null,
      featured ? Promise.allSettled([getLeaderboard(featured.id, { limit: 10 })]).then(([result]) => result) : null,
    ]);
    if (id !== request.current) return;

    const latestBallAt = {};
    live.forEach((match, index) => {
      const result = latestResults[index];
      if (result.status === 'fulfilled') latestBallAt[match.id] = result.value.balls.at(-1)?.createdAt ?? null;
    });
    const balls = ballsResult ? settled(ballsResult) : null;
    const commentary = commentaryResult ? settled(commentaryResult) : null;
    setOverview({
      status: matches.error && !matches.data ? 'error' : 'ready',
      matches: matches.data,
      matchesError: matches.error,
      health: health.data,
      healthError: health.error,
      latestBallAt,
      featuredId: featured?.id ?? null,
      featuredCycle: featured?.cycle ?? null,
      recent: balls && commentary ? { balls: balls.data?.balls ?? null, commentary: commentary.data?.commentary ?? null, error: balls.error ?? commentary.error } : null,
      chat: chatResult ? settled(chatResult) : null,
      leaderboard: boardResult ? settled(boardResult) : null,
      checkedAt: Date.now(),
    });
  }, []);

  useEffect(() => {
    if (!visible) return undefined;
    const first = setTimeout(load, 0);
    const timer = setInterval(load, pollMs);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [visible, pollMs, load]);

  const simulate = useCallback(
    async (matchId) => {
      setActions((current) => ({ ...current, pending: matchId }));
      try {
        const result = await startSimulation(matchId);
        setActions((current) => ({
          pending: null,
          results: {
            ...current.results,
            [matchId]: {
              tone: 'success',
              text: result.started
                ? 'Simulation started on this server. Balls follow about every 2.5 s once it holds the simulator lease.'
                : 'This server was already simulating the match.',
            },
          },
        }));
        load();
      } catch (error) {
        setActions((current) => ({ pending: null, results: { ...current.results, [matchId]: { tone: 'error', text: error.message } } }));
      }
    },
    [load],
  );

  return { overview, actions, simulate, refresh: load };
}
