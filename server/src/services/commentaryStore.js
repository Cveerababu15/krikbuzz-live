import { Commentary } from '../models/Commentary.js';
import { templateLine } from './commentaryTemplates.js';

// Database steps shared by the live path and every recovery path. Each one is
// safe to repeat and safe to race: the unique { match, seq } index allows one
// row per ball, and finish() only changes a row that is still pending. A line
// is published only by the call whose write actually changed the database,
// so every ball is published at most once by the live path and recovery
// together.

export function toCommentaryMessage(matchId, row) {
  return { type: 'commentary', matchId, seq: row.seq, text: row.text, source: row.source };
}

// Inserts the pending claim. Returns false if the ball was already claimed.
export async function claimBall({ matchObjectId, ball, notable }) {
  try {
    await Commentary.create({
      match: matchObjectId,
      seq: ball.seq,
      cycle: ball.cycle,
      status: 'pending',
      notable,
      claimedAt: new Date(),
    });
    return true;
  } catch (error) {
    if (error.code === 11000) {
      return false;
    }
    throw error;
  }
}

// Turns a pending row into a ready one. Returns true only if this call did it.
export async function finishBall({ matchObjectId, seq, text, source, reconciled = false }) {
  const { modifiedCount } = await Commentary.updateOne(
    { match: matchObjectId, seq, status: 'pending' },
    { $set: { status: 'ready', text, source, reconciled } }
  );
  return modifiedCount === 1;
}

// Gives a ball a template line whatever state it is in: no row (insert it
// ready), pending (finish it), ready (nothing to do). Returns true if this
// call wrote the line.
export async function resolveWithTemplate({ matchObjectId, ball, match, inningsCompleted, matchCompleted, notable }) {
  const text = templateLine({ ball, match, inningsCompleted, matchCompleted });
  try {
    await Commentary.create({
      match: matchObjectId,
      seq: ball.seq,
      cycle: ball.cycle,
      status: 'ready',
      notable: Boolean(notable),
      text,
      source: 'template',
      reconciled: true,
      claimedAt: new Date(),
    });
    return { written: true, text };
  } catch (error) {
    if (error.code !== 11000) {
      throw error;
    }
  }
  const written = await finishBall({ matchObjectId, seq: ball.seq, text, source: 'template', reconciled: true });
  return { written, text };
}
