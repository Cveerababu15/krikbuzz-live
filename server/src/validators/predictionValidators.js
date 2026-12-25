import { ApiError } from '../utils/ApiError.js';
import { PREDICTION_BUCKETS } from '../services/predictionScoring.js';

const DIGITS_ONLY = /^\d+$/;
const DEFAULT_LEADERBOARD_LIMIT = 50;
const MAX_LEADERBOARD_LIMIT = 100;

// The upper bound of `over` depends on the match, so the service checks it.
// Only these three fields are passed on: any user ID in the body is ignored,
// because the prediction always belongs to the logged-in user.
export function validatePredictionBody(body = {}) {
  const errors = [];

  if (body.innings !== 1 && body.innings !== 2) {
    errors.push('innings must be 1 or 2');
  }
  if (!Number.isInteger(body.over) || body.over < 0) {
    errors.push('over must be a whole number of 0 or more');
  }
  if (!PREDICTION_BUCKETS.includes(body.bucket)) {
    errors.push(`bucket must be one of ${PREDICTION_BUCKETS.join(', ')}`);
  }

  if (errors.length > 0) {
    throw new ApiError(400, 'Validation failed', errors);
  }
  return { innings: body.innings, over: body.over, bucket: body.bucket };
}

export function validateLeaderboardQuery(query) {
  const rawLimit = query.limit;
  if (rawLimit === undefined) {
    return { limit: DEFAULT_LEADERBOARD_LIMIT };
  }
  const limit = typeof rawLimit === 'string' && DIGITS_ONLY.test(rawLimit) ? Number(rawLimit) : NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LEADERBOARD_LIMIT) {
    throw new ApiError(400, 'Validation failed', [`limit must be a whole number from 1 to ${MAX_LEADERBOARD_LIMIT}`]);
  }
  return { limit };
}
