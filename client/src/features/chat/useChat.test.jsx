import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveEventBus } from '../../live/liveEvents.js';
import { ApiError } from '../../api/errors.js';

const api = vi.hoisted(() => ({ getChatHistory: vi.fn(), sendChatMessage: vi.fn(), MAX_CHAT_LENGTH: 280 }));
vi.mock('../../api/chat.js', () => api);
const { useChat } = await import('./useChat.js');

const message = (id, createdAt) => ({ id, matchId: 'demo', user: { id: `u-${id}`, name: `Fan ${id}` }, text: `text ${id}`, createdAt });
let bus;
const renderChat = (props = {}) =>
  renderHook((overrides) => useChat({ matchId: 'demo', enabled: true, subscribe: bus.subscribe, connectionStatus: 'connecting', ...props, ...overrides }), { initialProps: {} });

beforeEach(() => {
  bus = createLiveEventBus();
  api.getChatHistory.mockReset();
  api.sendChatMessage.mockReset();
});

describe('useChat', () => {
  it('loads history and merges live messages without duplicates', async () => {
    api.getChatHistory.mockResolvedValue({ matchId: 'demo', messages: [message('a', '1'), message('b', '2')] });
    const { result } = renderChat();
    await waitFor(() => expect(result.current.chat.status).toBe('ready'));
    act(() => {
      bus.emit({ type: 'chat', ...message('c', '3') });
      bus.emit({ type: 'chat', ...message('c', '3') });
      bus.emit({ type: 'chat', ...message('b', '2') });
    });
    expect(result.current.chat.messages.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('refetches history whenever the connection comes up, and merges it', async () => {
    api.getChatHistory
      .mockResolvedValueOnce({ messages: [message('a', '1')] })
      .mockResolvedValueOnce({ messages: [message('a', '1'), message('b', '2')] })
      .mockResolvedValueOnce({ messages: [message('b', '2'), message('c', '3')] });
    const { result, rerender } = renderChat();
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(1));
    rerender({ connectionStatus: 'live' });
    await waitFor(() => expect(result.current.chat.messages).toHaveLength(2));
    rerender({ connectionStatus: 'reconnecting' });
    rerender({ connectionStatus: 'live' });
    await waitFor(() => expect(result.current.chat.messages.map((item) => item.id)).toEqual(['a', 'b', 'c']));
    expect(api.getChatHistory).toHaveBeenCalledTimes(3);
  });

  it('sends the cleaned draft, clears it, and the echo from the socket is not duplicated', async () => {
    api.getChatHistory.mockResolvedValue({ messages: [] });
    api.sendChatMessage.mockResolvedValue(message('m1', '5'));
    const { result } = renderChat();
    await waitFor(() => expect(result.current.chat.status).toBe('ready'));
    act(() => result.current.setDraft('  What   a\nshot  '));
    await act(() => result.current.send());
    expect(api.sendChatMessage).toHaveBeenCalledWith('demo', 'What a shot');
    expect(result.current.chat.draft).toBe('');
    act(() => bus.emit({ type: 'chat', ...message('m1', '5') }));
    expect(result.current.chat.messages).toHaveLength(1);
  });

  it('does not send an empty or too-long draft', async () => {
    api.getChatHistory.mockResolvedValue({ messages: [] });
    const { result } = renderChat();
    await waitFor(() => expect(result.current.chat.status).toBe('ready'));
    act(() => result.current.setDraft('   \n  '));
    await act(() => result.current.send());
    act(() => result.current.setDraft('x'.repeat(281)));
    await act(() => result.current.send());
    expect(api.sendChatMessage).not.toHaveBeenCalled();
  });

  it.each([
    [422, 'rejected'],
    [503, 'unavailable'],
  ])('keeps the draft after a %i and explains why', async (status, kind) => {
    api.getChatHistory.mockResolvedValue({ messages: [] });
    api.sendChatMessage.mockRejectedValue(new ApiError({ kind: 'http', status, message: 'x' }));
    const { result } = renderChat();
    await waitFor(() => expect(result.current.chat.status).toBe('ready'));
    act(() => result.current.setDraft('Hello fans'));
    await act(() => result.current.send());
    expect(result.current.chat).toMatchObject({ draft: 'Hello fans', sending: false, sendError: { kind } });
  });

  it('after a 429 keeps the draft and blocks sending until the wait is over', async () => {
    api.getChatHistory.mockResolvedValue({ messages: [] });
    api.sendChatMessage.mockRejectedValueOnce(new ApiError({ kind: 'http', status: 429, message: 'Too many', retryAfterSeconds: 4 }));
    const { result } = renderChat();
    await waitFor(() => expect(result.current.chat.status).toBe('ready'));
    act(() => result.current.setDraft('Again'));
    await act(() => result.current.send());
    expect(result.current.chat.cooldownUntil).toBeGreaterThan(Date.now() + 3000);
    expect(result.current.chat.draft).toBe('Again');
    await act(() => result.current.send());
    expect(api.sendChatMessage).toHaveBeenCalledTimes(1);
  });

  it('shows an error when history fails, and Retry keeps the draft', async () => {
    api.getChatHistory.mockRejectedValueOnce(new ApiError({ kind: 'network', message: 'offline' })).mockResolvedValueOnce({ messages: [message('a', '1')] });
    const { result } = renderChat();
    await waitFor(() => expect(result.current.chat.status).toBe('error'));
    act(() => result.current.setDraft('kept'));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.chat.status).toBe('ready'));
    expect(result.current.chat.draft).toBe('kept');
  });

  it('does nothing until enabled and unsubscribes on unmount', async () => {
    api.getChatHistory.mockResolvedValue({ messages: [] });
    const { rerender, unmount } = renderChat({ enabled: false });
    expect(api.getChatHistory).not.toHaveBeenCalled();
    expect(bus.subscriberCount('chat')).toBe(0);
    rerender({ enabled: true });
    await waitFor(() => expect(bus.subscriberCount('chat')).toBe(1));
    unmount();
    expect(bus.subscriberCount('chat')).toBe(0);
  });
});
