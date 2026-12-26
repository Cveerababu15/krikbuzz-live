import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Match, DEMO_MATCH_PUBLIC_ID } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { ApiError } from '../utils/ApiError.js';
import { validateDelivery } from '../validators/deliveryValidators.js';
import { toMatchResponse, toBallResponse } from '../serializers/matchSerializers.js';
import { assertLeaseInTransaction } from './simulatorLeaseService.js';
import { markOverStarted, closeRemainingOvers, retryOnGateConflict } from './overGateService.js';
import {
  createInningsState,
  applyDelivery,
  getDeliveryPosition,
  calculateTarget,
  isInningsComplete,
  determineResult,
} from './scoringEngine.js';

const DEFAULT_DEMO_MATCH = {
  teamA: 'Mumbai Mavericks',
  teamB: 'Chennai Chargers',
  oversPerInnings: 20,
};

// Caps the match list. Ball history is read in pages (getBallPage).
const MATCH_LIST_LIMIT = 100;
const STATUS_ORDER = { live: 0, scheduled: 1, completed: 2 };

// Transaction callbacks may run more than once (MongoDB retries them after a
// write conflict), so they must only read and write the database. Broadcasts,
// AI calls and other side effects belong to the caller, after this resolves.
function runInTransaction(work) {
  return mongoose.connection.transaction(work);
}

function normalizePublicId(publicId) {
  // A non-string (for example { $ne: null }) must never reach a query filter.
  return typeof publicId === 'string' ? publicId.trim().toLowerCase() : null;
}

function generatePublicId() {
  return `m-${crypto.randomBytes(4).toString('hex')}`;
}

export async function createMatch({ publicId, teamA, teamB, oversPerInnings } = {}) {
  try {
    return await Match.create({ publicId: publicId ?? generatePublicId(), teamA, teamB, oversPerInnings });
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(409, 'Match ID already exists');
    }
    throw error;
  }
}

export async function findMatchByPublicId(publicId, session = null) {
  const normalizedPublicId = normalizePublicId(publicId);
  const match = normalizedPublicId ? await Match.findOne({ publicId: normalizedPublicId }).session(session) : null;
  if (!match) {
    throw new ApiError(404, 'Match not found');
  }
  return match;
}

// Live matches first, then scheduled, then completed; newest first within each
// status. Array.prototype.sort is stable, so the createdAt order is kept.
export async function listMatches() {
  const matches = await Match.find().sort({ createdAt: -1 }).limit(MATCH_LIST_LIMIT).lean();
  matches.sort((first, second) => STATUS_ORDER[first.status] - STATUS_ORDER[second.status]);
  return matches.map(toMatchResponse);
}

// Public IDs of live matches, so simulations can resume after a restart.
export async function listLiveMatchIds() {
  const matches = await Match.find({ status: 'live' }, { publicId: 1 }).lean();
  return matches.map((match) => match.publicId);
}

// Balls of the innings now being played, oldest first. The simulator replays
// them to work out who is on strike after it (re)acquires a match's lease.
export async function findBallsOfCurrentInnings(publicId) {
  const match = await findMatchByPublicId(publicId);
  if (match.innings.length === 0) {
    return [];
  }
  return Ball.find({ match: match._id, cycle: match.cycle, innings: match.currentInnings })
    .sort({ seq: 1 })
    .lean();
}

// One page of balls after `since`, oldest first, for GET /balls and the
// WebSocket replay. The { match: 1, seq: 1 } index returns them already in
// order, so MongoDB reads only `limit` documents and never the whole history.
export async function getBallsAfter(match, since, limit) {
  const balls = await Ball.find({ match: match._id, seq: { $gt: since } })
    .sort({ seq: 1 })
    .limit(limit)
    .lean();
  return balls.map((ball) => toBallResponse(ball, match.publicId));
}

// GET /api/matches/:id/balls. One ball more than `limit` is read only to tell
// whether another page exists. seq is the cursor: a page always starts after
// the last seq the client has, so balls committed meanwhile are neither
// skipped nor repeated (seqs of one match commit in order, without gaps).
export async function getBallPage(publicId, since, limit) {
  const match = await findMatchByPublicId(publicId);
  const fetched = await getBallsAfter(match, since, limit + 1);
  const balls = fetched.slice(0, limit);
  return {
    balls,
    nextSince: balls.length > 0 ? balls.at(-1).seq : since,
    hasMore: fetched.length > limit,
  };
}

// Safe to call any number of times, including concurrently: the unique
// publicId index guarantees a single demo match.
export async function ensureDemoMatch(settings = DEFAULT_DEMO_MATCH) {
  const filter = { publicId: DEMO_MATCH_PUBLIC_ID };
  try {
    return await Match.findOneAndUpdate(
      filter,
      { $setOnInsert: settings },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    // Two simultaneous upserts can both try to insert; the loser reads the winner's document.
    if (error.code === 11000) {
      return Match.findOne(filter);
    }
    throw error;
  }
}

// With a fence (the simulator always passes one), the transaction first proves
// that this process still holds the match's lease. If it does not, the
// transaction aborts with LeaseLostError and nothing is written.
async function verifyFence(publicId, fence, session) {
  if (fence) {
    await assertLeaseInTransaction(normalizePublicId(publicId), fence, session);
  }
}

// Starts a scheduled match, or starts the next cycle of a completed one.
// lastSeq is deliberately left unchanged so sequence numbers keep increasing.
export async function startMatch(publicId, { fence } = {}) {
  return runInTransaction(async (session) => {
    await verifyFence(publicId, fence, session);
    const match = await findMatchByPublicId(publicId, session);

    if (match.status === 'live') {
      throw new ApiError(409, 'Match is already live');
    }

    if (match.status === 'completed') {
      match.cycle += 1;
      match.result = null;
      match.completedAt = null;
    }

    match.status = 'live';
    match.currentInnings = 1;
    match.innings = [createInningsState(match.teamA, match.teamB)];
    match.startedAt = new Date();

    await match.save({ session });
    return match;
  });
}

async function reserveNextSeq(publicId, session) {
  const match = await Match.findOneAndUpdate(
    { publicId: normalizePublicId(publicId), status: 'live' },
    { $inc: { lastSeq: 1 } },
    { session, returnDocument: 'after' }
  );

  if (!match) {
    await findMatchByPublicId(publicId, session); // throws 404 if the match does not exist
    throw new ApiError(409, 'Match is not live');
  }
  return match;
}

function updateMatchAfterDelivery(match, inningsAfter) {
  const inningsIndex = match.currentInnings - 1;
  const target = match.currentInnings === 2 ? calculateTarget(match.innings[0]) : null;
  const inningsCompleted = isInningsComplete(inningsAfter, match.oversPerInnings, target);

  match.set(`innings.${inningsIndex}`, { ...inningsAfter, isComplete: inningsCompleted });

  let matchCompleted = false;
  if (inningsCompleted && match.currentInnings === 1) {
    match.innings.push(createInningsState(inningsAfter.bowlingTeam, inningsAfter.battingTeam));
    match.currentInnings = 2;
  } else if (inningsCompleted) {
    match.status = 'completed';
    match.result = determineResult(match.innings[0], inningsAfter);
    match.completedAt = new Date();
    matchCompleted = true;
  }

  return { inningsCompleted, matchCompleted };
}

// Records one delivery. The seq increment, the Ball insert and the scoreboard
// update happen in one transaction: either all are saved or none are.
// Everything except the delivery itself is derived from the database.
//
// Over gates (for predictions): a delivery in the first legal-ball slot of an
// over marks that over started, and a delivery that ends an innings early
// closes the overs that will never be bowled. Other deliveries write no gate.
export async function recordDelivery(publicId, deliveryInput, { fence } = {}) {
  const delivery = validateDelivery(deliveryInput);

  return retryOnGateConflict(() => runInTransaction(async (session) => {
    await verifyFence(publicId, fence, session);

    // The $inc is the first write, so concurrent deliveries for the same match
    // conflict here; MongoDB aborts all but one and the driver retries them.
    const match = await reserveNextSeq(publicId, session);

    const inningsBefore = match.innings[match.currentInnings - 1].toObject();
    const { innings: inningsAfter, totalRuns, isLegal, overCompleted } = applyDelivery(inningsBefore, delivery);
    const position = getDeliveryPosition(inningsBefore.legalBalls);
    const gateKey = { match: match._id, cycle: match.cycle, innings: match.currentInnings };
    if (position.ballInOver === 1) {
      await markOverStarted({ ...gateKey, over: position.over }, match.lastSeq, session);
    }

    const [ball] = await Ball.create(
      [
        {
          match: match._id,
          seq: match.lastSeq,
          cycle: match.cycle,
          innings: match.currentInnings,
          ...position,
          ...delivery,
          totalRuns,
          isLegal,
          scoreAfter: {
            runs: inningsAfter.runs,
            wickets: inningsAfter.wickets,
            legalBalls: inningsAfter.legalBalls,
          },
        },
      ],
      { session }
    );

    const { inningsCompleted, matchCompleted } = updateMatchAfterDelivery(match, inningsAfter);
    if (inningsCompleted) {
      await closeRemainingOvers(gateKey, position.over + 1, match.oversPerInnings, session);
    }
    await match.save({ session });

    return { ball, match, overCompleted, inningsCompleted, matchCompleted };
  }));
}
