// Integration tests for the simulation manager (one loop per match per
// process, automatic start and shutdown), plus the SIMULATOR_ENABLED setting.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { SimulatorLease } from '../src/models/SimulatorLease.js';
import { createMatch, ensureDemoMatch, startMatch, findMatchByPublicId } from '../src/services/matchService.js';
import { createSimulationManager } from '../src/simulator/simulationManager.js';
import { createSeededRandom } from '../src/simulator/deliveryGenerator.js';

const silentLogger = { info() {}, warn() {}, error() {} };
let manager;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), SimulatorLease.init()]);
});

after(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({}), SimulatorLease.deleteMany({})]);
  manager = createSimulationManager({
    ownerId: 'test-process',
    intervalMs: 20,
    random: createSeededRandom(3),
    logger: silentLogger,
  });
});

afterEach(() => manager.stopAllSimulations());

async function waitFor(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(10);
  }
  throw new Error('timed out waiting for condition');
}

async function seqsOf(publicId) {
  const match = await findMatchByPublicId(publicId);
  return (await Ball.find({ match: match._id }).sort({ seq: 1 }).lean()).map((ball) => ball.seq);
}

test('starting the same match twice keeps a single loop', async () => {
  await createMatch({ publicId: 'm-one', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });

  assert.deepEqual(manager.startSimulation('m-one'), { started: true });
  assert.deepEqual(manager.startSimulation('m-one'), { started: false });
  assert.equal(manager.isSimulating('m-one'), true);
});

test('simultaneous start calls create one loop and seq stays contiguous', async () => {
  await createMatch({ publicId: 'm-one', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });

  const results = await Promise.all(Array.from({ length: 5 }, async () => manager.startSimulation('m-one')));
  assert.equal(results.filter((result) => result.started).length, 1);

  await waitFor(async () => (await Ball.countDocuments()) >= 15);
  await manager.stopAllSimulations();
  const seqs = await seqsOf('m-one');
  assert.deepEqual(seqs, Array.from({ length: seqs.length }, (_, index) => index + 1));
});

test('automatic start runs the demo and resumes other live matches', async () => {
  await ensureDemoMatch();
  await createMatch({ publicId: 'left-live', teamA: 'Delhi', teamB: 'Kolkata' });
  await startMatch('left-live');
  await createMatch({ publicId: 'not-started', teamA: 'Delhi', teamB: 'Kolkata' });

  await manager.startAutoSimulations();

  assert.equal(manager.isSimulating('demo'), true);
  assert.equal(manager.isSimulating('left-live'), true);
  assert.equal(manager.isSimulating('not-started'), false);
  await waitFor(async () => (await seqsOf('demo')).length >= 3 && (await seqsOf('left-live')).length >= 3);
  assert.equal((await findMatchByPublicId('demo')).status, 'live');
});

test('automatic start returns before the first delivery is saved', async (t) => {
  await ensureDemoMatch();
  const originalCreate = Ball.create.bind(Ball);
  t.mock.method(Ball, 'create', async (...args) => {
    await delay(500);
    return originalCreate(...args);
  });

  const startedAt = Date.now();
  await manager.startAutoSimulations();
  const elapsed = Date.now() - startedAt;

  assert.ok(elapsed < 300, `startAutoSimulations took ${elapsed} ms`);
  assert.equal(await Ball.countDocuments(), 0);
  await manager.stopAllSimulations();
  t.mock.restoreAll();
});

test('stopping all simulations stops every loop and releases every lease', async () => {
  await createMatch({ publicId: 'm-one', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  await createMatch({ publicId: 'm-two', teamA: 'Delhi', teamB: 'Kolkata' });
  manager.startSimulation('m-one');
  manager.startSimulation('m-two');
  await waitFor(async () => (await Ball.countDocuments()) >= 6);

  await manager.stopAllSimulations();
  const count = await Ball.countDocuments();
  await delay(100);

  assert.equal(await Ball.countDocuments(), count);
  assert.equal(manager.isSimulating('m-one'), false);
  const activeLeases = await SimulatorLease.collection.countDocuments({ $expr: { $gt: ['$expiresAt', '$$NOW'] } });
  assert.equal(activeLeases, 0);
  assert.deepEqual(manager.startSimulation('m-one'), { started: true }, 'the manager is reusable after stopAllSimulations');
});

test('no new loop can start while shutdown is waiting for a save to finish', async (t) => {
  await ensureDemoMatch();
  await createMatch({ publicId: 'm-one', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  await createMatch({ publicId: 'late', teamA: 'Delhi', teamB: 'Kolkata' });
  const originalCreate = Ball.create.bind(Ball);
  let saveStarted = false;
  t.mock.method(Ball, 'create', async (...args) => {
    saveStarted = true;
    await delay(300);
    return originalCreate(...args);
  });
  manager.startSimulation('m-one');
  await waitFor(() => saveStarted);

  const stopping = manager.shutdown(); // waits for m-one's save
  // An admin request that finished its lookup after shutdown began, and a late automatic start.
  assert.deepEqual(manager.startSimulation('late'), { started: false });
  await manager.startAutoSimulations();
  assert.equal(manager.isSimulating('late'), false);
  assert.equal(manager.isSimulating('demo'), false);
  await stopping;
  t.mock.restoreAll();
  assert.deepEqual(manager.startSimulation('late'), { started: false }, 'shutdown is permanent');
  await delay(100);

  assert.equal(manager.isSimulating('m-one'), false);
  assert.deepEqual(await seqsOf('m-one'), [1], 'the in-flight save finished');
  assert.deepEqual(await seqsOf('late'), []);
  assert.deepEqual(await seqsOf('demo'), []);
  assert.equal((await findMatchByPublicId('late')).status, 'scheduled');
  const activeLeases = await SimulatorLease.collection.countDocuments({ $expr: { $gt: ['$expiresAt', '$$NOW'] } });
  assert.equal(activeLeases, 0);
});

test('a non-looping match leaves the registry when it completes, so it can be started again', async () => {
  await createMatch({ publicId: 'short', teamA: 'Delhi', teamB: 'Kolkata', oversPerInnings: 1 });
  manager.startSimulation('short', { loop: false });

  await waitFor(() => !manager.isSimulating('short'));
  assert.equal((await findMatchByPublicId('short')).status, 'completed');
  assert.deepEqual(manager.startSimulation('short', { loop: false }), { started: true });
  await waitFor(async () => (await findMatchByPublicId('short')).cycle === 2);
});

test('SIMULATOR_ENABLED is on only for the exact value "true"', async () => {
  const original = process.env.SIMULATOR_ENABLED;
  const readSetting = async (value, caseName) => {
    if (value === undefined) delete process.env.SIMULATOR_ENABLED;
    else process.env.SIMULATOR_ENABLED = value;
    // A query string loads a fresh copy of env.js, which reads process.env again.
    const { config } = await import(`../src/config/env.js?case=${caseName}`);
    return config.simulatorEnabled;
  };

  try {
    assert.equal(await readSetting(undefined, 'unset'), false);
    assert.equal(await readSetting('false', 'false'), false);
    assert.equal(await readSetting('TRUE', 'upper'), false);
    assert.equal(await readSetting('true', 'true'), true);
  } finally {
    if (original === undefined) delete process.env.SIMULATOR_ENABLED;
    else process.env.SIMULATOR_ENABLED = original;
  }
});
