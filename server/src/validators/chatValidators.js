import { ApiError } from '../utils/ApiError.js';

export const MAX_CHAT_LENGTH = 280;
const DIGITS_ONLY = /^\d+$/;
const DEFAULT_HISTORY_LIMIT = 50;
const MAX_HISTORY_LIMIT = 100;
// Control characters (including newlines) are removed; chat is one line.
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]/g;

// Only `text` is read. Any user, userId or name in the body is ignored: the
// sender is always the logged-in user.
export function validateChatBody(body = {}) {
  if (typeof body.text !== 'string') {
    throw new ApiError(400, 'Validation failed', ['text must be a string']);
  }
  const text = body.text.replace(CONTROL_CHARACTERS, ' ').replace(/\s+/g, ' ').trim();
  const length = [...text].length;
  if (length === 0 || length > MAX_CHAT_LENGTH) {
    throw new ApiError(400, 'Validation failed', [`text must be 1 to ${MAX_CHAT_LENGTH} characters`]);
  }
  return { text };
}

export function validateChatHistoryQuery(query) {
  const rawLimit = query.limit;
  if (rawLimit === undefined) {
    return { limit: DEFAULT_HISTORY_LIMIT };
  }
  const limit = typeof rawLimit === 'string' && DIGITS_ONLY.test(rawLimit) ? Number(rawLimit) : NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_HISTORY_LIMIT) {
    throw new ApiError(400, 'Validation failed', [`limit must be a whole number from 1 to ${MAX_HISTORY_LIMIT}`]);
  }
  return { limit };
}
