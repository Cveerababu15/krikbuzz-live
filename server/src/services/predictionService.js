import mongoose from 'mongoose';
import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { User } from '../models/User.js';
import { Prediction } from '../models/Prediction.js';
import { ApiError } from '../utils/ApiError.js';
import { findMatchByPublicId } from './matchService.js';
import { assertOverOpen, registerPrediction, retryOnGateConflict, isGateDuplicateKey } from './overGateService.js';
import { BALLS_PER_OVER } from './scoringEngine.js';
import { PREDICTION_BUCKETS, POINTS, bucketForRuns, pointsFor } from './predictionScoring.js';
import { toPredictionResponse, toLeaderboardEntry } from '../serializers/predictionSerializers.js';

// The last stored ball of the match: the ball at seq = lastSeq.
function findLastBall(match, session = null) {
  if (match.lastSeq === 0) {
    return null;
  }
  return Ball.findOne({ match: match._id, seq: match.lastSeq }).session(session).lean();
}

// An over has started once a delivery carrying its number exists in this
// cycle. A wide or no-ball counts: it carries the number of the over it is in.
function hasOverStarted(match, lastBall, innings, over) {
  if (!lastBall || lastBall.cycle !== match.cycle) {
    return false;
  }
  return lastBall.innings > innings || (lastBall.innings === innings && lastBall.over >= over);
}

// Accepts a prediction only if its over has not started. The transaction reads
// the match, its last ball and the over's gate, inserts the prediction (a
// duplicate fails here, before the gate is touched), and finally writes the
// gate. The first delivery of the over writes the same gate, so if both run at
// once one gets a write conflict: either the delivery waits and retries after
// this commits, or this transaction is retried, sees the over has started and
// returns 409. A prediction can therefore never commit after the first ball of
// its over. The last-ball check also covers overs started before gates existed.
export async function createPrediction(userId, publicId, { innings, over, bucket }) {
  try {
    const { prediction, match } = await retryOnGateConflict(() => mongoose.connection.transaction(async (session) => {
      const match = await findMatchByPublicId(publicId, session);
      if (match.status !== 'live') {
        throw new ApiError(409, 'Match is not live');
      }
      if (over >= match.oversPerInnings) {
        throw new ApiError(400, 'Validation failed', [`over must be less than ${match.oversPerInnings}`]);
      }
      if (innings !== match.currentInnings) {
        throw new ApiError(409, 'Predictions are only open for the current innings');
      }
      if (hasOverStarted(match, await findLastBall(match, session), innings, over)) {
        throw new ApiError(409, 'Predictions for this over are closed');
      }
      const gateKey = { match: match._id, cycle: match.cycle, innings, over };
      await assertOverOpen(gateKey, session);

      const [created] = await Prediction.create(
        [{ user: userId, match: match._id, cycle: match.cycle, innings, over, bucket }],
        { session }
      );
      await registerPrediction(gateKey, session);
      return { prediction: created, match };
    }));
    return toPredictionResponse(prediction, match.publicId);
  } catch (error) {
    if (error.code === 11000 && !isGateDuplicateKey(error)) {
      throw new ApiError(409, 'Prediction already submitted for this over');
    }
    throw error;
  }
}

// Whether an over can no longer change, decided from committed state only:
// its cycle or innings is over, or a later delivery exists, or its last legal
// ball has been bowled. Anything else (in progress, future) stays pending.
function isOverFinished(match, lastBall, { cycle, innings, over }) {
  if (cycle < match.cycle || (cycle === match.cycle && match.status === 'completed')) {
    return true;
  }
  if (cycle !== match.cycle || match.status !== 'live' || innings > match.currentInnings) {
    return false;
  }
  if (innings < match.currentInnings) {
    return true;
  }
  if (!lastBall || lastBall.cycle !== cycle || lastBall.innings !== innings) {
    return false;
  }
  if (lastBall.over > over) {
    return true;
  }
  return lastBall.over === over && lastBall.isLegal && lastBall.scoreAfter.legalBalls % BALLS_PER_OVER === 0;
}

// Scores one finished over. A partly bowled over (the innings ended during it)
// is scored on the runs it produced; an over that was never bowled is void.
// Every update matches status "pending" only, so settling twice, or from two
// places at once, changes nothing the second time.
async function settleOver(match, group) {
  const filter = { match: match._id, cycle: group.cycle, innings: group.innings, over: group.over, status: 'pending' };
  const balls = await Ball.find(
    { match: match._id, cycle: group.cycle, innings: group.innings, over: group.over },
    { totalRuns: 1 }
  ).lean();
  const scoredAt = new Date();

  if (balls.length === 0) {
    const result = await Prediction.updateMany(filter, {
      $set: { status: 'void', points: POINTS.miss, actualRuns: null, actualBucket: null, scoredAt },
    });
    return { scored: 0, voided: result.modifiedCount };
  }

  const actualRuns = balls.reduce((sum, ball) => sum + ball.totalRuns, 0);
  const actualBucket = bucketForRuns(actualRuns);
  let scored = 0;
  for (const bucket of PREDICTION_BUCKETS) {
    const result = await Prediction.updateMany(
      { ...filter, bucket },
      { $set: { status: 'scored', actualRuns, actualBucket, points: pointsFor(bucket, actualBucket), scoredAt } }
    );
    scored += result.modifiedCount;
  }
  return { scored, voided: 0 };
}

// Settles every pending prediction of the match whose over has finished.
// Used after over and innings completions, and at startup for predictions
// whose settlement was missed (a crash, or the last over of a match).
export async function settlePendingPredictions(matchObjectId) {
  const totals = { scored: 0, voided: 0 };
  const match = await Match.findById(matchObjectId).lean();
  if (!match) {
    return totals;
  }

  const groups = await Prediction.aggregate([
    { $match: { match: match._id, status: 'pending' } },
    { $group: { _id: { cycle: '$cycle', innings: '$innings', over: '$over' } } },
    { $sort: { '_id.cycle': 1, '_id.innings': 1, '_id.over': 1 } },
  ]);
  if (groups.length === 0) {
    return totals;
  }

  const lastBall = await findLastBall(match);
  for (const { _id: group } of groups) {
    if (isOverFinished(match, lastBall, group)) {
      const result = await settleOver(match, group);
      totals.scored += result.scored;
      totals.voided += result.voided;
    }
  }
  return totals;
}

// The logged-in fan's own predictions for one cycle of a match (the current
// cycle unless one is given), ordered by innings and over. The filter always
// includes the user, so another fan's predictions can never be returned. At
// most two innings of overs exist per cycle, so the list needs no paging; the
// unique { match, cycle, innings, over, user } index serves the query and its
// order. A cycle with no predictions (including a future one) gives an empty list.
export async function getUserPredictions(userId, publicId, requestedCycle = null) {
  const match = await findMatchByPublicId(publicId);
  const cycle = requestedCycle ?? match.cycle;
  const predictions = await Prediction.find({ match: match._id, cycle, user: userId })
    .sort({ innings: 1, over: 1 })
    .lean();
  return {
    matchId: match.publicId,
    cycle,
    predictions: predictions.map((prediction) => toPredictionResponse(prediction, match.publicId)),
  };
}

// Startup reconciliation: settles what can be settled for every match that
// has pending predictions. One failing match does not stop the others.
export async function reconcilePendingPredictions({ logger = console } = {}) {
  const matchIds = await Prediction.distinct('match', { status: 'pending' });
  let failures = 0;
  for (const matchId of matchIds) {
    try {
      await settlePendingPredictions(matchId);
    } catch (error) {
      failures += 1;
      logger.error(`[predictions] reconciliation failed for match ${matchId}:`, error.message);
    }
  }
  return { matchesChecked: matchIds.length, failures };
}

// Settles predictions after each delivery that completes an over or an
// innings. A failure is logged by the delivery events and retried by the next
// settlement or the next startup.
export function startPredictionSettlement(deliveryEvents) {
  return deliveryEvents.onDelivery('predictions', async (event) => {
    if (event.overCompleted || event.inningsCompleted) {
      await settlePendingPredictions(event.matchObjectId);
    }
  });
}

// Ranked by points from settled predictions. Users with equal points share a
// rank (1, 2, 2, 4); within a tie, more exact predictions come first, then
// name. Users without settled predictions are not listed.
export async function getLeaderboard(publicId, limit) {
  const match = await findMatchByPublicId(publicId);
  const rows = await Prediction.aggregate([
    { $match: { match: match._id, status: { $in: ['scored', 'void'] } } },
    {
      $group: {
        _id: '$user',
        points: { $sum: '$points' },
        predictions: { $sum: 1 },
        exact: { $sum: { $cond: [{ $eq: ['$points', POINTS.exact] }, 1, 0] } },
        adjacent: { $sum: { $cond: [{ $eq: ['$points', POINTS.adjacent] }, 1, 0] } },
      },
    },
    {
      $lookup: {
        from: User.collection.name,
        localField: '_id',
        foreignField: '_id',
        pipeline: [{ $project: { name: 1 } }],
        as: 'user',
      },
    },
    { $unwind: '$user' },
    { $sort: { points: -1, exact: -1, 'user.name': 1, _id: 1 } },
    { $limit: limit },
  ]);

  let rank = 0;
  const leaderboard = rows.map((row, index) => {
    if (index === 0 || row.points !== rows[index - 1].points) {
      rank = index + 1;
    }
    return toLeaderboardEntry(row, rank);
  });
  return { matchId: match.publicId, leaderboard };
}
