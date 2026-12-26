import { Ball } from '../models/Ball.js';
import { Commentary } from '../models/Commentary.js';
import { ApiError } from '../utils/ApiError.js';
import { findMatchByPublicId } from './matchService.js';

// GET /api/matches/:id/commentary?since=&limit=
//
// Pages through the balls of the current cycle (not through commentary rows),
// so the cursor can never jump over a ball whose line is not ready yet:
//
//   ball with a ready line          -> included, the cursor moves past it
//   ball with a pending row         -> the page stops; pendingSeq = its seq
//   ball with no row yet            -> the page stops too (for example a ball
//                                      committed a moment ago whose listener
//                                      has not claimed it yet). It is never
//                                      treated as permanently missing: the
//                                      live path, the retry and the sweeper
//                                      guarantee every ball gets a line.
//
// Ready lines after the first unresolved ball are not returned, so a client
// that follows nextSince ends up with every line exactly once and in order.
// Balls are read before commentary rows, so a ball and its line written
// between the two reads can only make the page stop early, never skip.
export async function getCommentaryPage(publicId, { since, limit }) {
  const match = await findMatchByPublicId(publicId);
  if (since > match.lastSeq) {
    throw new ApiError(400, 'Validation failed', [`since must not be greater than the latest seq (${match.lastSeq})`]);
  }

  // Earlier cycles are out of scope: their balls may never get a line, so the
  // cursor starts at the current cycle.
  const firstBall = await Ball.findOne({ match: match._id, cycle: match.cycle }, { seq: 1 }).sort({ seq: 1 }).lean();
  const floor = firstBall ? firstBall.seq - 1 : match.lastSeq;
  const effectiveSince = Math.max(since, floor);

  const balls = await Ball.find({ match: match._id, cycle: match.cycle, seq: { $gt: effectiveSince } }, { seq: 1 })
    .sort({ seq: 1 })
    .limit(limit)
    .lean();
  const rows = balls.length
    ? await Commentary.find({ match: match._id, seq: { $gte: balls[0].seq, $lte: balls.at(-1).seq }, status: 'ready' }).lean()
    : [];
  const readyBySeq = new Map(rows.map((row) => [row.seq, row]));

  const commentary = [];
  let nextSince = effectiveSince;
  let pendingSeq = null;
  for (const ball of balls) {
    const row = readyBySeq.get(ball.seq);
    if (!row) {
      pendingSeq = ball.seq;
      break;
    }
    commentary.push({ seq: row.seq, text: row.text, source: row.source, createdAt: row.updatedAt });
    nextSince = row.seq;
  }

  return {
    matchId: match.publicId,
    cycle: match.cycle,
    commentary,
    nextSince,
    pendingSeq,
    latestSeq: Math.max(match.lastSeq, balls.at(-1)?.seq ?? 0),
    hasMore: pendingSeq !== null || balls.length === limit,
  };
}
