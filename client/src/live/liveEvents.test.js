import { describe, expect, it, vi } from 'vitest';
import { LIVE_EVENT_TYPES, createLiveEventBus } from './liveEvents.js';

const commentary = { type: 'commentary', matchId: 'demo', seq: 5, text: 'FOUR', source: 'ai' };
const chat = { type: 'chat', matchId: 'demo', id: 'm1', text: 'hi' };

describe('createLiveEventBus', () => {
  it('only knows chat and commentary', () => {
    expect(LIVE_EVENT_TYPES).toEqual(['chat', 'commentary']);
    const bus = createLiveEventBus();
    expect(() => bus.subscribe('ball', () => {})).toThrow(/Unknown live event type/);
    expect(() => bus.subscribe('chat', 'not a function')).toThrow(TypeError);
  });

  it('delivers each message once to every subscriber of its type, and only its type', () => {
    const bus = createLiveEventBus();
    const first = vi.fn();
    const second = vi.fn();
    const chatHandler = vi.fn();
    bus.subscribe('commentary', first);
    bus.subscribe('commentary', second);
    bus.subscribe('chat', chatHandler);
    bus.emit(commentary);
    expect(first).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledWith(commentary);
    expect(second).toHaveBeenCalledTimes(1);
    expect(chatHandler).not.toHaveBeenCalled();
    bus.emit(chat);
    expect(chatHandler).toHaveBeenCalledWith(chat);
    expect(first).toHaveBeenCalledTimes(1);
  });

  it('ignores messages of other types', () => {
    const bus = createLiveEventBus();
    const handler = vi.fn();
    bus.subscribe('chat', handler);
    bus.emit({ type: 'ball', seq: 1 });
    bus.emit(null);
    expect(handler).not.toHaveBeenCalled();
  });

  it('stops delivering after unsubscribe, which is safe to call twice', () => {
    const bus = createLiveEventBus();
    const handler = vi.fn();
    const unsubscribe = bus.subscribe('commentary', handler);
    unsubscribe();
    unsubscribe();
    bus.emit(commentary);
    expect(handler).not.toHaveBeenCalled();
    expect(bus.subscriberCount('commentary')).toBe(0);
  });

  it('never calls a handler that was unsubscribed during the same emit', () => {
    const bus = createLiveEventBus();
    const later = vi.fn();
    let unsubscribeLater;
    bus.subscribe('commentary', () => unsubscribeLater());
    unsubscribeLater = bus.subscribe('commentary', later);
    bus.emit(commentary);
    expect(later).not.toHaveBeenCalled();
  });

  it('keeps delivering to other handlers when one throws', () => {
    const onHandlerError = vi.fn();
    const bus = createLiveEventBus({ onHandlerError });
    const healthy = vi.fn();
    bus.subscribe('chat', () => {
      throw new Error('boom');
    });
    bus.subscribe('chat', healthy);
    bus.emit(chat);
    expect(healthy).toHaveBeenCalledTimes(1);
    expect(onHandlerError).toHaveBeenCalledTimes(1);
  });

  it('counts subscribers per type and in total', () => {
    const bus = createLiveEventBus();
    const off = bus.subscribe('chat', () => {});
    bus.subscribe('commentary', () => {});
    expect(bus.subscriberCount()).toBe(2);
    expect(bus.subscriberCount('chat')).toBe(1);
    off();
    expect(bus.subscriberCount()).toBe(1);
  });
});
