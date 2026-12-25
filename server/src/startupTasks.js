export const RECONCILIATION_RETRY_ATTEMPTS = 3;
export const RECONCILIATION_RETRY_DELAY_MS = 10000;

// Runs after the HTTP server is listening: first settles predictions whose
// settlement was missed (a crash, or the final over of a match), then starts
// automatic simulation. A failed reconciliation is logged and retried in the
// background, and never stops the simulation from starting.
export function runStartupTasks({
  reconcile,
  startSimulation,
  logger = console,
  retryAttempts = RECONCILIATION_RETRY_ATTEMPTS,
  retryDelayMs = RECONCILIATION_RETRY_DELAY_MS,
}) {
  let retryTimer = null;
  let cancelled = false;

  async function reconcileOnce() {
    try {
      const { matchesChecked, failures } = await reconcile();
      if (failures === 0) {
        logger.info(`[startup] pending predictions reconciled (${matchesChecked} matches checked)`);
        return true;
      }
      logger.error(`[startup] reconciliation failed for ${failures} of ${matchesChecked} matches`);
    } catch (error) {
      logger.error('[startup] reconciliation failed:', error.message);
    }
    return false;
  }

  function scheduleRetry(attemptsLeft) {
    if (cancelled || attemptsLeft === 0) {
      return;
    }
    retryTimer = setTimeout(async () => {
      retryTimer = null;
      if (!(await reconcileOnce())) {
        scheduleRetry(attemptsLeft - 1);
      }
    }, retryDelayMs);
    retryTimer.unref();
  }

  const done = (async () => {
    if (!(await reconcileOnce())) {
      scheduleRetry(retryAttempts);
    }
    if (!cancelled) {
      startSimulation();
    }
  })();

  // Called during shutdown: no retry runs afterwards, and the simulation is
  // not started if reconciliation is still running.
  function cancel() {
    cancelled = true;
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  return { done, cancel };
}
