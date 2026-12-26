import { ApiError } from '../utils/ApiError.js';
import { PUBLIC_ID_PATTERN } from '../models/Match.js';

const DIGITS_ONLY = /^\d+$/;
const SINCE_ERROR = 'since must be a whole number of 0 or more';
const DEFAULT_BALL_PAGE_LIMIT = 500;
const MAX_BALL_PAGE_LIMIT = 500;
const LIMIT_ERROR = `limit must be a whole number from 1 to ${MAX_BALL_PAGE_LIMIT}`;

// A single string of digits only, so arrays (?x=1&x=2), signs, decimals,
// exponents and empty values are rejected before they reach a query. Returns
// null when the value is invalid.
function parseWholeNumber(rawValue) {
  const value = typeof rawValue === 'string' && DIGITS_ONLY.test(rawValue) ? Number(rawValue) : NaN;
  return Number.isSafeInteger(value) ? value : null;
}

function parseSince(rawSince) {
  return rawSince === undefined ? 0 : parseWholeNumber(rawSince);
}

// since is optional and defaults to 0 (the start of the history).
export function validateBallHistoryQuery(query) {
  const since = parseSince(query.since);
  if (since === null) {
    throw new ApiError(400, 'Validation failed', [SINCE_ERROR]);
  }
  return { since };
}

// GET /api/matches/:id/balls?since=&limit=. Both problems are reported at
// once, before the match is looked up.
export function validateBallPageQuery(query) {
  const errors = [];
  const since = parseSince(query.since);
  if (since === null) {
    errors.push(SINCE_ERROR);
  }
  const limit = query.limit === undefined ? DEFAULT_BALL_PAGE_LIMIT : parseWholeNumber(query.limit);
  if (limit === null || limit < 1 || limit > MAX_BALL_PAGE_LIMIT) {
    errors.push(LIMIT_ERROR);
  }
  if (errors.length > 0) {
    throw new ApiError(400, 'Validation failed', errors);
  }
  return { since, limit };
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
