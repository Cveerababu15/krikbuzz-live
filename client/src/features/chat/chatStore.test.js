import { describe, expect, it } from 'vitest';
import { CHAT_CAP, chatReducer, describeSendError, initialChatState, mergeMessages } from './chatStore.js';

const message = (id, createdAt, overrides = {}) => ({ id, matchId: 'demo', user: { id: `u-${id}`, name: `Fan ${id}` }, text: `text ${id}`, createdAt, ...overrides });

describe('mergeMessages', () => {
  it('keeps one copy per id and orders by time, then id', () => {
    const merged = mergeMessages([message('b', '2026-12-26T10:00:02Z')], [message('a', '2026-12-26T10:00:01Z'), message('b', '2026-12-26T10:00:02Z'), message('c', '2026-12-26T10:00:02Z')]);
    expect(merged.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('strips the live message type and ignores malformed messages', () => {
    const merged = mergeMessages([], [{ type: 'chat', ...message('a', 'x') }, { id: 'bad' }, null]);
    expect(merged).toEqual([message('a', 'x')]);
  });

  it('returns the same array when nothing is new', () => {
    const existing = [message('a', 'x')];
    expect(mergeMessages(existing, [message('a', 'x')])).toBe(existing);
  });

  it(`keeps only the newest ${CHAT_CAP}`, () => {
    const many = Array.from({ length: CHAT_CAP + 15 }, (_, index) => message(`m${String(index).padStart(4, '0')}`, `2026-12-26T10:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}Z`));
    const merged = mergeMessages([], many);
    expect(merged).toHaveLength(CHAT_CAP);
    expect(merged[0].id).toBe('m0015');
  });
});

describe('chatReducer', () => {
  const ready = chatReducer({ ...initialChatState, status: 'loading' }, { type: 'history/received', messages: [message('a', '1')] });

  it('merges a live message once, even when it arrives again', () => {
    const once = chatReducer(ready, { type: 'live/received', message: { type: 'chat', ...message('b', '2') } });
    expect(chatReducer(once, { type: 'live/received', message: message('b', '2') })).toBe(once);
    expect(once.messages.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('keeps the draft when sending fails and clears it when sending succeeds', () => {
    const drafted = chatReducer(ready, { type: 'draft/changed', draft: 'What a shot' });
    const failed = chatReducer(chatReducer(drafted, { type: 'send/start' }), { type: 'send/failed', error: { kind: 'unavailable', message: 'x' } });
    expect(failed).toMatchObject({ draft: 'What a shot', sending: false, sendError: { kind: 'unavailable' } });
    const sent = chatReducer(chatReducer(drafted, { type: 'send/start' }), { type: 'send/succeeded', message: message('c', '3') });
    expect(sent).toMatchObject({ draft: '', sending: false, sendError: null });
    expect(sent.messages.map((item) => item.id)).toEqual(['a', 'c']);
  });

  it('separates a failed first load from a failed refresh', () => {
    expect(chatReducer({ ...initialChatState, status: 'loading' }, { type: 'history/failed', error: { message: 'down' } })).toMatchObject({ status: 'error' });
    expect(chatReducer(ready, { type: 'history/failed', error: { message: 'down' } })).toMatchObject({ status: 'ready', syncError: { message: 'down' } });
  });

  it('a retry keeps the draft, a new match does not', () => {
    const drafted = chatReducer(ready, { type: 'draft/changed', draft: 'hello' });
    expect(chatReducer(drafted, { type: 'load/start', keepDraft: true }).draft).toBe('hello');
    expect(chatReducer(drafted, { type: 'load/start' }).draft).toBe('');
  });
});

describe('describeSendError', () => {
  it('maps every documented status to a message', () => {
    expect(describeSendError({ status: 422 }).error.kind).toBe('rejected');
    expect(describeSendError({ status: 503 }).error.kind).toBe('unavailable');
    expect(describeSendError({ status: 403 }).error.kind).toBe('forbidden');
    expect(describeSendError({ status: 401 }).error.kind).toBe('auth');
    expect(describeSendError({ status: 400, details: ['text must be 1 to 280 characters'] }).error.message).toBe('Text must be 1 to 280 characters.');
    expect(describeSendError({ kind: 'network', message: "Can't reach the server." }).error).toEqual({ kind: 'network', message: "Can't reach the server." });
  });

  it('sets a cooldown from retryAfterSeconds on 429, with a fallback', () => {
    expect(describeSendError({ status: 429, retryAfterSeconds: 4 }, 1000)).toMatchObject({ error: { kind: 'rateLimited' }, cooldownUntil: 5000 });
    expect(describeSendError({ status: 429 }, 1000).cooldownUntil).toBe(11000);
  });
});
