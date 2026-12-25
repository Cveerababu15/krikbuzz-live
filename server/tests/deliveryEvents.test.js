// The delivery event layer: listener isolation, error handling, draining, and
// the simulator publishing only committed deliveries through it.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { SimulatorLease } from '../src/models/SimulatorLease.js';
import { createMatch } from '../src/services/matchService.js';
import { createDeliveryEvents } from '../src/events/deliveryEvents.js';
import { createSimulationManager } from '../src/simulator/simulationManager.js';
import { createSeededRandom } from '../src/simulator/deliveryGenerator.js';

function createLogger() {
  const lines = [];
  return { lines, error: (...parts) => lines.push(parts.join(' ')) };
}

function fakeResult(seq = 1) {
  return {
    match: { publicId: 'demo', _id: 'match-object-id' },
    ball: {
      seq, cycle: 1, innings: 1, over: 0, ballInOver: seq, batterRuns: 1, extraType: 'none', extraRuns: 0,
      totalRuns: 1, isLegal: true, wicket: null, batter: 'A', bowler: 'B',
      scoreAfter: { runs: seq, wickets: 0, legalBalls: seq }, createdAt: new Date(),
    },
    overCompleted: false,
    inningsCompleted: false,
    matchCompleted: false,
  };
}

async function waitFor(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(10);
  }
  throw new Error('timed out waiting for condition');
}

test('every listener receives the event with the serialized ball', async () => {
  const events = createDeliveryEvents({ logger: createLogger() });
  const received = { a: [], b: [] };
  events.onDelivery('a', (event) => received.a.push(event));
  events.onDelivery('b', (event) => received.b.push(event));

  events.publishDelivery(fakeResult(7));
  await events.drain(1000);

  assert.equal(received.a.length, 1);
  assert.equal(received.b.length, 1);
  const [event] = received.a;
  assert.equal(event.matchId, 'demo');
  assert.equal(event.matchObjectId, 'match-object-id');
  assert.equal(event.ball.seq, 7);
  assert.equal(event.ball.matchId, 'demo');
  assert.equal(event.overCompleted, false);
});

test('a throwing listener and a rejecting listener do not affect the others or cause unhandled rejections', async (t) => {
  const logger = createLogger();
  const events = createDeliveryEvents({ logger });
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  const delivered = [];
  events.onDelivery('throws', () => {
    throw new Error('sync failure');
  });
  events.onDelivery('rejects', async () => {
    throw new Error('async failure');
  });
  events.onDelivery('broadcast', (event) => delivered.push(event.ball.seq));

  assert.doesNotThrow(() => events.publishDelivery(fakeResult(1)));
  events.publishDelivery(fakeResult(2));
  await events.drain(1000);
  await delay(20);

  assert.deepEqual(delivered, [1, 2]);
  assert.equal(unhandled.length, 0);
  assert.equal(logger.lines.filter((line) => line.includes('"throws" failed: sync failure')).length, 2);
  assert.equal(logger.lines.filter((line) => line.includes('"rejects" failed: async failure')).length, 2);
});

test('a malformed result is logged and nothing is thrown', async () => {
  const logger = createLogger();
  const events = createDeliveryEvents({ logger });
  let called = false;
  events.onDelivery('a', () => {
    called = true;
  });

  assert.doesNotThrow(() => events.publishDelivery({}));
  await events.drain(100);

  assert.equal(called, false);
  assert.ok(logger.lines.some((line) => line.includes('could not build the event')));
});

test('drain waits for a slow listener, but never longer than its timeout', async () => {
  const events = createDeliveryEvents({ logger: createLogger() });
  let finished = false;
  events.onDelivery('slow', async () => {
    await delay(100);
    finished = true;
  });
  events.publishDelivery(fakeResult());
  await events.drain(1000);
  assert.equal(finished, true);

  events.onDelivery('stuck', () => new Promise(() => {}));
  const startedAt = Date.now();
  events.publishDelivery(fakeResult());
  await events.drain(50);
  assert.ok(Date.now() - startedAt < 500);
});

test('a removed listener receives nothing', async () => {
  const events = createDeliveryEvents({ logger: createLogger() });
  let calls = 0;
  const remove = events.onDelivery('a', () => {
    calls += 1;
  });
  remove();
  events.publishDelivery(fakeResult());
  await events.drain(100);
  assert.equal(calls, 0);
});

test.describe('with the simulator', () => {
  before(async () => {
    await startTestDatabase();
    await Promise.all([Match.init(), Ball.init(), SimulatorLease.init()]);
  });
  after(stopTestDatabase);
  beforeEach(async () => {
    await Promise.all([Match.deleteMany({}), Ball.deleteMany({}), SimulatorLease.deleteMany({})]);
  });

  test('only committed deliveries are published, in seq order, and a failing listener does not stop the simulator', async () => {
    await createMatch({ publicId: 'm-events', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
    const events = createDeliveryEvents({ logger: createLogger() });
    const seen = [];
    events.onDelivery('failing', async () => {
      throw new Error('settlement failed');
    });
    events.onDelivery('record', async (event) => {
      seen.push(event.ball.seq);
      assert.ok(await Ball.exists({ seq: event.ball.seq }), 'the ball was committed before the event');
    });
    const manager = createSimulationManager({
      ownerId: 'events-test',
      intervalMs: 20,
      random: createSeededRandom(4),
      logger: { info() {}, warn() {}, error() {} },
      onDelivery: events.publishDelivery,
    });

    manager.startSimulation('m-events');
    await waitFor(() => seen.length >= 10);
    await manager.shutdown();
    await events.drain(1000);

    const storedSeqs = (await Ball.find().sort({ seq: 1 }).lean()).map((ball) => ball.seq);
    assert.deepEqual(seen, storedSeqs);
    assert.deepEqual(storedSeqs, Array.from({ length: storedSeqs.length }, (_, index) => index + 1));
  });
});
