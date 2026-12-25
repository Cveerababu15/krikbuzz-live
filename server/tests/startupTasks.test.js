// Startup order and failure handling, with fake reconcile/startSimulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { runStartupTasks } from '../src/startupTasks.js';

function createLogger() {
  const lines = [];
  const record = (level) => (...parts) => lines.push(`${level} ${parts.join(' ')}`);
  return { lines, info: record('info'), error: record('error') };
}

test('automatic simulation starts only after reconciliation has finished', async () => {
  const order = [];
  const tasks = runStartupTasks({
    reconcile: async () => {
      await delay(50);
      order.push('reconciled');
      return { matchesChecked: 2, failures: 0 };
    },
    startSimulation: () => order.push('simulation started'),
    logger: createLogger(),
  });

  assert.deepEqual(order, []);
  await tasks.done;
  assert.deepEqual(order, ['reconciled', 'simulation started']);
});

test('a failed reconciliation is logged, the simulation still starts, and a retry succeeds', async () => {
  const logger = createLogger();
  let attempts = 0;
  let started = 0;
  const tasks = runStartupTasks({
    reconcile: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('database unavailable');
      return { matchesChecked: 1, failures: 0 };
    },
    startSimulation: () => {
      started += 1;
    },
    logger,
    retryDelayMs: 20,
  });

  await tasks.done;
  assert.equal(started, 1);
  assert.ok(logger.lines.some((line) => line.startsWith('error') && line.includes('database unavailable')));
  await delay(150);
  assert.equal(attempts, 2, 'retried once, then stopped after succeeding');
  assert.equal(started, 1);
});

test('a reconciliation with failed matches counts as failed, and retries stop after the limit', async () => {
  let attempts = 0;
  const tasks = runStartupTasks({
    reconcile: async () => {
      attempts += 1;
      return { matchesChecked: 3, failures: 1 };
    },
    startSimulation: () => {},
    logger: createLogger(),
    retryAttempts: 2,
    retryDelayMs: 10,
  });

  await tasks.done;
  await delay(150);
  assert.equal(attempts, 3, 'the first attempt plus two retries');
});

test('cancel stops pending retries', async () => {
  let attempts = 0;
  const tasks = runStartupTasks({
    reconcile: async () => {
      attempts += 1;
      throw new Error('still failing');
    },
    startSimulation: () => {},
    logger: createLogger(),
    retryDelayMs: 30,
  });

  await tasks.done;
  tasks.cancel();
  await delay(150);
  assert.equal(attempts, 1);
});

test('cancelled during reconciliation (shutdown at startup): the simulation is not started', async () => {
  let started = false;
  const tasks = runStartupTasks({
    reconcile: async () => {
      await delay(50);
      return { matchesChecked: 0, failures: 0 };
    },
    startSimulation: () => {
      started = true;
    },
    logger: createLogger(),
  });

  tasks.cancel();
  await tasks.done;
  assert.equal(started, false);
});
