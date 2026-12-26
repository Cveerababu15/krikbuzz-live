import { RateLimit } from '../models/RateLimit.js';
import { ApiError } from '../utils/ApiError.js';

export const CHAT_RATE_LIMIT = { scope: 'chat', limit: 5, windowMs: 10000 };
export const ASK_RATE_LIMIT = { scope: 'ask', limit: 3, windowMs: 30000 };

// Sliding-window limiter in one atomic findOneAndUpdate. MongoDB applies
// updates to a single document one at a time, so of N simultaneous attempts
// exactly `limit` are allowed, in this process or any other. The pipeline uses
// the database clock ($$NOW), so server clocks never matter.
//
// 1. keep only the hits inside the window
// 2. allowed = fewer than `limit` hits remain
// 3. if allowed, add $$NOW as a new hit
function buildUpdate(limit, windowMs) {
  const windowStart = { $subtract: ['$$NOW', windowMs] };
  const recentHits = {
    $filter: { input: { $ifNull: ['$hits', []] }, as: 'hit', cond: { $gt: ['$$hit', windowStart] } },
  };
  return [
    { $set: { hits: recentHits } },
    { $set: { lastAllowed: { $lt: [{ $size: '$hits' }, limit] }, checkedAt: '$$NOW' } },
    {
      $set: {
        hits: { $cond: ['$lastAllowed', { $concatArrays: ['$hits', ['$$NOW']] }, '$hits'] },
        expiresAt: { $add: ['$$NOW', windowMs] },
      },
    },
  ];
}

async function updateAtomically(id, update) {
  const options = { upsert: true, returnDocument: 'after' };
  try {
    return await RateLimit.collection.findOneAndUpdate({ _id: id }, update, options);
  } catch (error) {
    // Two first attempts can race to insert the document; the loser retries
    // as an ordinary update.
    if (error.code === 11000) {
      return RateLimit.collection.findOneAndUpdate({ _id: id }, update, options);
    }
    throw error;
  }
}

// Returns { allowed, retryAfterSeconds }. Every call counts as an attempt.
export async function consumeRateLimit({ scope, limit, windowMs }, userId) {
  const document = await updateAtomically(`${scope}:${userId}`, buildUpdate(limit, windowMs));
  if (document.lastAllowed) {
    return { allowed: true, retryAfterSeconds: 0 };
  }
  // The oldest hit leaves the window first.
  const oldestHit = document.hits[0];
  const waitMs = oldestHit.getTime() + windowMs - document.checkedAt.getTime();
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) };
}

// Throws 429 with retryAfterSeconds (also sent as a Retry-After header).
export async function assertWithinRateLimit(rule, userId, message) {
  const { allowed, retryAfterSeconds } = await consumeRateLimit(rule, userId);
  if (!allowed) {
    const error = new ApiError(429, message);
    error.retryAfterSeconds = retryAfterSeconds;
    throw error;
  }
}
