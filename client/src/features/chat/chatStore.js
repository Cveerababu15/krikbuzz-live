// Fan chat for one match: approved messages (from GET /chat and live `chat`
// WebSocket messages), the composer draft and the send state. Kept at page
// level, so switching tabs never loses the draft.
//
// Messages are keyed by id: the same message from the POST response, the
// live event and a history refetch is stored once. They are ordered by
// createdAt (then id) and only the newest CHAT_CAP are kept.
export const CHAT_CAP = 200;

export const initialChatState = {
  status: 'idle', // 'idle' | 'loading' | 'ready' | 'error'
  error: null,
  syncError: null,
  messages: [],
  draft: '',
  sending: false,
  sendError: null, // { kind, message }
  cooldownUntil: null, // Date.now() timestamp after a 429
};

function isMessage(message) {
  return message && typeof message.id === 'string' && typeof message.text === 'string' && message.user && typeof message.user.name === 'string';
}

function compareMessages(a, b) {
  const byTime = String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
  return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
}

export function mergeMessages(existing, incoming) {
  const byId = new Map(existing.map((message) => [message.id, message]));
  let changed = false;
  for (const message of incoming) {
    if (!isMessage(message) || byId.has(message.id)) continue;
    const { type: _type, ...clean } = message; // live messages carry type: 'chat'
    byId.set(message.id, clean);
    changed = true;
  }
  if (!changed) return existing;
  return [...byId.values()].sort(compareMessages).slice(-CHAT_CAP);
}

export function chatReducer(state, action) {
  switch (action.type) {
    case 'load/start':
      return { ...initialChatState, status: 'loading', draft: action.keepDraft ? state.draft : '' };
    case 'history/received':
      return { ...state, status: 'ready', error: null, syncError: null, messages: mergeMessages(state.messages, action.messages) };
    case 'history/failed':
      if (state.status === 'loading' || state.status === 'idle') return { ...state, status: 'error', error: action.error };
      return { ...state, syncError: action.error };
    case 'live/received': {
      const messages = mergeMessages(state.messages, [action.message]);
      return messages === state.messages ? state : { ...state, messages };
    }
    case 'draft/changed':
      return { ...state, draft: action.draft };
    case 'send/start':
      return { ...state, sending: true, sendError: null };
    case 'send/succeeded':
      return { ...state, sending: false, draft: '', sendError: null, messages: mergeMessages(state.messages, [action.message]) };
    case 'send/failed':
      // The draft is kept so the fan can edit and try again.
      return { ...state, sending: false, sendError: action.error, cooldownUntil: action.cooldownUntil ?? state.cooldownUntil };
    case 'sendError/dismissed':
      return { ...state, sendError: null };
    default:
      return state;
  }
}

const DEFAULT_RATE_LIMIT_SECONDS = 10;

// Turns an ApiError from POST /chat into what the composer shows.
export function describeSendError(error, now = Date.now()) {
  switch (error?.status) {
    case 422:
      return { error: { kind: 'rejected', message: "Your message wasn't posted because it didn't pass moderation. Edit it and try again." } };
    case 429: {
      const seconds = Number.isFinite(error.retryAfterSeconds) && error.retryAfterSeconds > 0 ? error.retryAfterSeconds : DEFAULT_RATE_LIMIT_SECONDS;
      return { error: { kind: 'rateLimited', message: "You're sending messages too quickly." }, cooldownUntil: now + seconds * 1000 };
    }
    case 503:
      return { error: { kind: 'unavailable', message: "Chat moderation is unavailable right now, so messages can't be posted. Your message is kept; try again shortly." } };
    case 400:
      return { error: { kind: 'invalid', message: error.details?.[0] ? `${error.details[0].charAt(0).toUpperCase()}${error.details[0].slice(1)}.` : 'Messages must be 1 to 280 characters.' } };
    case 401:
      return { error: { kind: 'auth', message: 'Your session has ended. Log in again to post.' } };
    case 403:
      return { error: { kind: 'forbidden', message: 'Only fan accounts can post in chat.' } };
    case 404:
      return { error: { kind: 'notFound', message: 'This match no longer exists.' } };
    default:
      return { error: { kind: error?.kind ?? 'unknown', message: error?.message ?? 'Your message could not be sent. Try again.' } };
  }
}
