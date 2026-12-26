import { ApiError } from '../utils/ApiError.js';
import { validateBallHistoryQuery } from './matchValidators.js';

const DIGITS_ONLY = /^\d+$/;
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

// since follows the same rules as GET /balls and the WebSocket; limit counts balls.
export function validateCommentaryQuery(query) {
  const { since } = validateBallHistoryQuery(query);
  const rawLimit = query.limit;
  if (rawLimit === undefined) {
    return { since, limit: DEFAULT_LIMIT };
  }
  const limit = typeof rawLimit === 'string' && DIGITS_ONLY.test(rawLimit) ? Number(rawLimit) : NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new ApiError(400, 'Validation failed', [`limit must be a whole number from 1 to ${MAX_LIMIT}`]);
  }
  return { since, limit };
}
