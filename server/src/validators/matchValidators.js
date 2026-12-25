import { ApiError } from '../utils/ApiError.js';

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
