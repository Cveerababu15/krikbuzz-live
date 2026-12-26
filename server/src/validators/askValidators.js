import { ApiError } from '../utils/ApiError.js';

export const MAX_QUESTION_LENGTH = 300;
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]/g;

// Only `question` is read from the body.
export function validateAskBody(body = {}) {
  if (typeof body.question !== 'string') {
    throw new ApiError(400, 'Validation failed', ['question must be a string']);
  }
  const question = body.question.replace(CONTROL_CHARACTERS, ' ').replace(/\s+/g, ' ').trim();
  const length = [...question].length;
  if (length === 0 || length > MAX_QUESTION_LENGTH) {
    throw new ApiError(400, 'Validation failed', [`question must be 1 to ${MAX_QUESTION_LENGTH} characters`]);
  }
  return { question };
}
