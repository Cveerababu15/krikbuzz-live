// The same cleaning the server applies to chat messages and Ask questions
// (server/src/validators/chatValidators.js and askValidators.js): control and
// invisible formatting characters become spaces, whitespace collapses, and
// the result is trimmed. Length is counted in Unicode code points, as the
// server does with [...text].length, so the counter never disagrees with it.

// eslint-disable-next-line no-control-regex -- intentionally matches control characters, exactly like the server
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]/g;

export function cleanText(value) {
  return String(value ?? '')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function characterCount(value) {
  return [...cleanText(value)].length;
}

// { length, tooLong, empty } for a draft against a maximum.
export function measureDraft(value, max) {
  const length = characterCount(value);
  return { length, empty: length === 0, tooLong: length > max };
}
