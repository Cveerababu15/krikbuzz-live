// A tiny in-process publish/subscribe channel. Each listener runs in its own
// promise chain, so a listener that throws or rejects is logged and never
// affects the other listeners or the publisher. Used for committed deliveries
// and for live messages (chat and commentary).
export function createEventChannel({ label, logger = console } = {}) {
  const listeners = new Map();
  const inFlight = new Set();

  // A listener registered again under the same name replaces the old one; the
  // remover only ever removes the listener it registered.
  function on(name, listener) {
    listeners.set(name, listener);
    return () => {
      if (listeners.get(name) === listener) {
        listeners.delete(name);
      }
    };
  }

  function publish(payload) {
    for (const [name, listener] of listeners) {
      const run = Promise.resolve()
        .then(() => listener(payload))
        .catch((error) => logger.error(`[${label}] listener "${name}" failed:`, error.message))
        .finally(() => inFlight.delete(run));
      inFlight.add(run);
    }
  }

  // Waits for listeners that are still running, but never longer than
  // timeoutMs. Used during shutdown.
  async function drain(timeoutMs) {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      timer.unref();
    });
    await Promise.race([Promise.allSettled([...inFlight]), timeout]);
    clearTimeout(timer);
  }

  return { on, publish, drain };
}
