import { ApiError } from '../utils/ApiError.js';
import { PUBLIC_ID_PATTERN } from '../models/Match.js';

const DIGITS_ONLY = /^\d+$/;

// since is optional and defaults to 0, which returns the whole ball history.
// Only a single string of digits is accepted, so arrays (?since=1&since=2),
// signs, decimals and exponents are rejected before they reach a query.
export function validateBallHistoryQuery(query) {
  const rawSince = query.since;
  if (rawSince === undefined) {
    return { since: 0 };
  }

  const since = typeof rawSince === 'string' && DIGITS_ONLY.test(rawSince) ? Number(rawSince) : NaN;
  if (!Number.isSafeInteger(since)) {
    throw new ApiError(400, 'Validation failed', ['since must be a whole number of 0 or more']);
  }

  return { since };
}

// Query of a WebSocket connection: /ws?matchId=<id>&since=<seq>. searchParams
// is a URLSearchParams; a repeated parameter is rejected.
export function validateSubscriptionQuery(searchParams) {
  const matchIds = searchParams.getAll('matchId');
  const matchId = matchIds.length === 1 ? matchIds[0].trim().toLowerCase() : '';
  if (matchId.length < 2 || matchId.length > 40 || !PUBLIC_ID_PATTERN.test(matchId)) {
    throw new ApiError(400, 'Validation failed', ['matchId must be a valid match ID']);
  }

  const sinceValues = searchParams.getAll('since');
  if (sinceValues.length > 1) {
    throw new ApiError(400, 'Validation failed', ['since must be a whole number of 0 or more']);
  }
  const { since } = validateBallHistoryQuery({ since: sinceValues[0] });

  return { matchId, since };
}
