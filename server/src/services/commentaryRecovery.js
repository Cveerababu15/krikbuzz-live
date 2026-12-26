import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { Commentary } from '../models/Commentary.js';
import { toBallResponse, toMatchSummary } from '../serializers/matchSerializers.js';
import { isNotableDelivery } from './commentaryTemplates.js';
import { resolveWithTemplate, toCommentaryMessage } from './commentaryStore.js';

export const SWEEP_INTERVAL_MS = 10000;
// Longer than the slowest normal path: a notable ball waiting behind three AI
// jobs (3 x 4 s) plus its own 4 s call. A ball younger than this is still in
// progress and is left alone.
export const RECOVERY_GRACE_MS = 20000;
export const SWEEP_BATCH_SIZE = 100;

// Writes the template line for every ball of the match's current cycle after
// fromSeq that has no line yet and is older than graceMs: a ball with no row
// (its event was lost) or a row still pending (its processing died). Template
// lines are used even for notable balls: the moment has passed.
//
// Returns:
//   resolvedThrough  last seq of the leading run of balls that now have a line
//   lastScannedSeq   last seq looked at (to continue from)
//   done             no more balls after lastScannedSeq
export async function reconcileMatchCommentary(
  match,
  { liveMessages, graceMs = RECOVERY_GRACE_MS, fromSeq = 0, maxBalls = SWEEP_BATCH_SIZE, now = Date.now }
) {
  // One ball more than the batch, to tell whether the last one ended an innings.
  const balls = await Ball.find({ match: match._id, cycle: match.cycle, seq: { $gt: fromSeq } })
    .sort({ seq: 1 })
    .limit(maxBalls + 1)
    .lean();
  const batch = balls.slice(0, maxBalls);
  if (batch.length === 0) {
    return { resolved: 0, resolvedThrough: fromSeq, lastScannedSeq: fromSeq, done: true };
  }

  const rows = await Commentary.find(
    { match: match._id, seq: { $gte: batch[0].seq, $lte: batch.at(-1).seq } },
    { seq: 1, status: 1, claimedAt: 1 }
  ).lean();
  const rowsBySeq = new Map(rows.map((row) => [row.seq, row]));
  const cutoff = now() - graceMs;

  let resolved = 0;
  let resolvedThrough = fromSeq;
  let leadingRun = true;
  for (const [index, storedBall] of batch.entries()) {
    const row = rowsBySeq.get(storedBall.seq);
    if (row?.status === 'ready') {
      if (leadingRun) resolvedThrough = storedBall.seq;
      continue;
    }
    const startedAt = row ? row.claimedAt : storedBall.createdAt;
    if (startedAt.getTime() > cutoff) {
      leadingRun = false;
      continue;
    }

    const nextBall = balls[index + 1];
    const matchCompleted = match.status === 'completed' && storedBall.seq === match.lastSeq;
    const event = {
      matchId: match.publicId,
      matchObjectId: match._id,
      ball: toBallResponse(storedBall, match.publicId),
      match: toMatchSummary(match, storedBall.innings),
      inningsCompleted: matchCompleted || Boolean(nextBall && nextBall.innings !== storedBall.innings),
      matchCompleted,
    };
    const { written, text } = await resolveWithTemplate({ ...event, notable: isNotableDelivery(event) });
    if (written) {
      resolved += 1;
      liveMessages?.publish({
        matchId: match.publicId,
        message: toCommentaryMessage(match.publicId, { seq: storedBall.seq, text, source: 'template' }),
      });
    }
    if (leadingRun) resolvedThrough = storedBall.seq;
  }

  return { resolved, resolvedThrough, lastScannedSeq: batch.at(-1).seq, done: balls.length <= maxBalls };
}

// Startup: every match's current cycle, page by page. A failing match is
// counted and logged; the others are still reconciled.
export async function reconcileAllCommentary({ liveMessages, graceMs = RECOVERY_GRACE_MS, logger = console, now } = {}) {
  const matches = await Match.find();
  let failures = 0;
  let resolved = 0;
  for (const match of matches) {
    try {
      let fromSeq = 0;
      for (;;) {
        const result = await reconcileMatchCommentary(match, { liveMessages, graceMs, fromSeq, now });
        resolved += result.resolved;
        if (result.done) break;
        fromSeq = result.lastScannedSeq;
      }
    } catch (error) {
      failures += 1;
      logger.error(`[commentary] reconciliation failed for match ${match.publicId}:`, error.message);
    }
  }
  if (resolved > 0) {
    logger.info(`[commentary] reconciled ${resolved} missing commentary lines`);
  }
  return { matchesChecked: matches.length, failures, resolved };
}

// Runtime recovery while the process keeps running. Every intervalMs it looks
// at the matches whose simulator lease this process holds (listMatchIds) and
// writes template lines for balls whose commentary is missing or stuck for
// longer than graceMs. It only reads balls and only writes commentaries,
// outside any delivery transaction, so it can never slow down or conflict
// with a ball commit. A lease taken over from another process is covered too:
// the new holder's first sweep starts from the beginning of the cycle.
export function createCommentarySweeper({
  listMatchIds,
  liveMessages,
  intervalMs = SWEEP_INTERVAL_MS,
  graceMs = RECOVERY_GRACE_MS,
  maxBalls = SWEEP_BATCH_SIZE,
  logger = console,
  now = Date.now,
}) {
  // publicId -> { cycle, resolvedThrough }: where the next sweep starts.
  const progress = new Map();
  let timer = null;
  let currentSweep = null;
  let stopped = true;

  async function sweepOnce() {
    const matchIds = listMatchIds();
    if (matchIds.length === 0) {
      return;
    }
    const matches = await Match.find({ publicId: { $in: matchIds } });
    for (const match of matches) {
      const known = progress.get(match.publicId);
      const fromSeq = known && known.cycle === match.cycle ? known.resolvedThrough : 0;
      try {
        const result = await reconcileMatchCommentary(match, { liveMessages, graceMs, fromSeq, maxBalls, now });
        progress.set(match.publicId, { cycle: match.cycle, resolvedThrough: result.resolvedThrough });
      } catch (error) {
        logger.error(`[commentary] sweep failed for match ${match.publicId}:`, error.message);
      }
    }
  }

  // Ticks are chained, so a slow sweep is never overlapped by the next one.
  function scheduleNext() {
    if (stopped) return;
    timer = setTimeout(async () => {
      timer = null;
      currentSweep = sweepOnce().catch((error) => logger.error('[commentary] sweep failed:', error.message));
      await currentSweep;
      currentSweep = null;
      scheduleNext();
    }, intervalMs);
    timer.unref();
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    scheduleNext();
  }

  async function stop() {
    stopped = true;
    clearTimeout(timer);
    timer = null;
    await currentSweep;
  }

  return { start, stop, sweepOnce, progressFor: (publicId) => progress.get(publicId) ?? null };
}
