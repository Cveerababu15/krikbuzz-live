import { toBallResponse } from '../serializers/matchSerializers.js';

// Hands every committed delivery to the registered listeners (WebSocket
// broadcast, prediction settlement). Each listener runs in its own promise
// chain, so a listener that throws or rejects is logged and never affects the
// other listeners, the caller or the simulator.
export function createDeliveryEvents({ logger = console } = {}) {
  const listeners = new Map();
  const inFlight = new Set();

  function onDelivery(name, listener) {
    listeners.set(name, listener);
    return () => listeners.delete(name);
  }

  // result is what recordDelivery returned, after its transaction committed.
  function publishDelivery(result) {
    let event;
    try {
      event = {
        matchId: result.match.publicId,
        matchObjectId: result.match._id,
        ball: toBallResponse(result.ball, result.match.publicId),
        overCompleted: result.overCompleted,
        inningsCompleted: result.inningsCompleted,
        matchCompleted: result.matchCompleted,
      };
    } catch (error) {
      logger.error('[delivery events] could not build the event:', error.message);
      return;
    }

    for (const [name, listener] of listeners) {
      const run = Promise.resolve()
        .then(() => listener(event))
        .catch((error) => logger.error(`[delivery events] listener "${name}" failed:`, error.message))
        .finally(() => inFlight.delete(run));
      inFlight.add(run);
    }
  }

  // Waits for listeners that are still running (for example a settlement),
  // but never longer than timeoutMs. Used during shutdown.
  async function drain(timeoutMs) {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      timer.unref();
    });
    await Promise.race([Promise.allSettled([...inFlight]), timeout]);
    clearTimeout(timer);
  }

  return { onDelivery, publishDelivery, drain };
}

// The instance used by the server.
export const deliveryEvents = createDeliveryEvents();
