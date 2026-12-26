// A small typed event bus for the non-ball messages of a match WebSocket
// (chat and commentary). useMatchCentre owns one bus per match centre and
// emits into it; feature hooks subscribe while they are mounted.
//
//  - Only the known types can be subscribed to or emitted, so a typo fails
//    loudly instead of silently never firing.
//  - subscribe() returns an unsubscribe function that is safe to call twice.
//  - Each subscription has its own "active" flag: a handler that unsubscribes
//    during an emit (or whose component unmounts) is never called afterwards.
//  - A throwing handler is logged and does not stop the other handlers.

export const LIVE_EVENT_TYPES = Object.freeze(['chat', 'commentary']);

export function createLiveEventBus({ onHandlerError = (error) => console.error('[live events] handler failed:', error) } = {}) {
  const subscriptions = new Map(LIVE_EVENT_TYPES.map((type) => [type, new Set()]));

  function assertType(type) {
    if (!subscriptions.has(type)) throw new Error(`Unknown live event type: ${type}`);
  }

  function subscribe(type, handler) {
    assertType(type);
    if (typeof handler !== 'function') throw new TypeError('A live event handler must be a function');
    const subscription = { handler, active: true };
    subscriptions.get(type).add(subscription);
    return () => {
      subscription.active = false;
      subscriptions.get(type).delete(subscription);
    };
  }

  function emit(message) {
    const handlers = subscriptions.get(message?.type);
    if (!handlers) return;
    for (const subscription of [...handlers]) {
      if (!subscription.active) continue;
      try {
        subscription.handler(message);
      } catch (error) {
        onHandlerError(error);
      }
    }
  }

  function subscriberCount(type) {
    if (type === undefined) return [...subscriptions.values()].reduce((total, set) => total + set.size, 0);
    assertType(type);
    return subscriptions.get(type).size;
  }

  return { subscribe, emit, subscriberCount };
}
