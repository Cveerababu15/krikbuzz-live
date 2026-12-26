import { apiClient } from './client.js';
import { ApiError } from './errors.js';
import { isFirstBallOfInnings } from '../features/match-centre/cricket.js';

export const BALL_PAGE_LIMIT = 500;
// One 20-over cycle is at most about 320 deliveries (240 legal balls plus
// extras), so 600 seqs back from the latest ball normally covers the whole
// current cycle in one or two requests.
export const CYCLE_WINDOW = 600;
const MAX_WINDOW_EXTENSIONS = 3;
const MAX_PAGES_PER_RANGE = 12;

// GET /api/matches -> { matches: [...] } (live first, at most 100)
export async function listMatches(client = apiClient, options = {}) {
  const { data } = await client.get('/matches', { signal: options.signal });
  return data.matches;
}

// There is no single-match endpoint, so one match is read from the list.
export async function getMatch(matchId, client = apiClient, options = {}) {
  const matches = await listMatches(client, options);
  const wanted = String(matchId).toLowerCase();
  const match = matches.find((item) => item.id.toLowerCase() === wanted);
  if (!match) throw new ApiError({ kind: 'http', status: 404, message: 'Match not found' });
  return match;
}

// GET /api/matches/:id/balls?since=&limit= -> { balls, nextSince, hasMore }
export async function getBallPage(matchId, { since = 0, limit = BALL_PAGE_LIMIT } = {}, client = apiClient, options = {}) {
  const { data } = await client.get(`/matches/${encodeURIComponent(matchId)}/balls`, {
    params: { since, limit },
    signal: options.signal,
  });
  return data;
}

// Reads every ball with seq > since, page by page, following nextSince while
// hasMore is true. Stops early once a ball with seq >= stopAtSeq is read.
export async function fetchBallsAfter(matchId, since, { stopAtSeq = Infinity, client = apiClient, signal } = {}) {
  const balls = [];
  let cursor = since;
  for (let page = 0; page < MAX_PAGES_PER_RANGE; page += 1) {
    const result = await getBallPage(matchId, { since: cursor, limit: BALL_PAGE_LIMIT }, client, { signal });
    balls.push(...result.balls);
    cursor = result.nextSince;
    const last = result.balls[result.balls.length - 1];
    if (!result.hasMore || (last && last.seq >= stopAtSeq)) return balls;
  }
  return balls;
}

// Loads the balls of the match's current cycle without ever paging from seq 0
// (a long-running demo has tens of thousands of balls). Starts CYCLE_WINDOW
// seqs before the latest ball; if the oldest ball read is still in the current
// cycle and is not the first ball of the match, the window moves further back.
// Returns { balls (ascending, current cycle only), cycle, lastSeq }.
export async function loadCycleBalls(matchId, { lastSeq, cycle }, { client = apiClient, signal } = {}) {
  let windowStart = Math.max(0, lastSeq - CYCLE_WINDOW);
  let balls = await fetchBallsAfter(matchId, windowStart, { client, signal });

  for (let extension = 0; extension < MAX_WINDOW_EXTENSIONS; extension += 1) {
    const oldest = balls[0];
    const reachedStart =
      windowStart === 0 || !oldest || oldest.cycle < cycle || (oldest.innings === 1 && isFirstBallOfInnings(oldest));
    if (reachedStart) break;
    const earlierStart = Math.max(0, windowStart - CYCLE_WINDOW);
    const earlier = await fetchBallsAfter(matchId, earlierStart, { stopAtSeq: windowStart, client, signal });
    balls = [...earlier.filter((ball) => ball.seq <= windowStart), ...balls];
    windowStart = earlierStart;
  }

  // A new cycle may have started between the summary and the ball requests.
  const newestCycle = balls.reduce((highest, ball) => Math.max(highest, ball.cycle), cycle);
  const newestSeq = balls.length > 0 ? balls[balls.length - 1].seq : lastSeq;
  return {
    balls: balls.filter((ball) => ball.cycle === newestCycle),
    cycle: newestCycle,
    lastSeq: Math.max(lastSeq, newestSeq),
  };
}

// POST /api/matches/:id/simulate (admin only) -> { matchId, simulating, started }
export async function startSimulation(matchId, client = apiClient) {
  const { data } = await client.post(`/matches/${encodeURIComponent(matchId)}/simulate`);
  return data;
}
