import { apiClient } from './client.js';

// One page of a cycle's commentary needs at most one request per 500 balls;
// a 20-over cycle is about 320 deliveries.
export const COMMENTARY_PAGE_LIMIT = 500;

// GET /api/matches/:id/commentary?since=&limit= (public)
// -> { matchId, cycle, commentary: [{ seq, text, source, createdAt }],
//      nextSince, pendingSeq, latestSeq, hasMore }
// The server pages over the balls of the current cycle and stops at the first
// ball whose line isn't ready (pendingSeq); a since from an earlier cycle
// starts at the current one.
export async function getCommentaryPage(matchId, { since = 0, limit = COMMENTARY_PAGE_LIMIT } = {}, client = apiClient, options = {}) {
  const { data } = await client.get(`/matches/${encodeURIComponent(matchId)}/commentary`, {
    params: { since, limit },
    signal: options.signal,
  });
  return data;
}
