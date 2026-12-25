// Startup reconciliation of pending predictions. Balls are committed with
// recordDelivery and never published, which is exactly what a missed event
// (a crash between the commit and the settlement) looks like.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { User } from '../src/models/User.js';
import { Prediction } from '../src/models/Prediction.js';
import { SimulatorLease } from '../src/models/SimulatorLease.js';
import { createMatch, startMatch, recordDelivery, findMatchByPublicId } from '../src/services/matchService.js';
import {
  createPrediction,
  settlePendingPredictions,
  reconcilePendingPredictions,
  startPredictionSettlement,
  getLeaderboard,
} from '../src/services/predictionService.js';
import { createDeliveryEvents } from '../src/events/deliveryEvents.js';
import { createSimulationManager } from '../src/simulator/simulationManager.js';
import { createSeededRandom } from '../src/simulator/deliveryGenerator.js';
import { runStartupTasks } from '../src/startupTasks.js';

const MATCH_ID = 'recon-match';
const silentLogger = { info() {}, warn() {}, error() {} };
let fans;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), User.init(), Prediction.init(), SimulatorLease.init()]);
});

after(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    User.deleteMany({}),
    Prediction.deleteMany({}),
    SimulatorLease.deleteMany({}),
  ]);
  fans = await Promise.all(
    ['Asha', 'Ravi', 'Zoya'].map((name) =>
      User.create({ name, email: `${name.toLowerCase()}@example.com`, passwordHash: 'not-used' })
    )
  );
});

async function createLiveMatch(publicId, oversPerInnings) {
  await createMatch({ publicId, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings });
  await startMatch(publicId);
}

async function bowlTimes(count, delivery, publicId = MATCH_ID) {
  for (let index = 0; index < count; index += 1) {
    await recordDelivery(publicId, delivery);
  }
}

async function predictAllBuckets(innings, over, publicId = MATCH_ID) {
  await createPrediction(fans[0]._id, publicId, { innings, over, bucket: '0-5' });
  await createPrediction(fans[1]._id, publicId, { innings, over, bucket: '6-10' });
  await createPrediction(fans[2]._id, publicId, { innings, over, bucket: '11+' });
}

async function pointsByBucket(filter = {}) {
  const predictions = await Prediction.find(filter).lean();
  return Object.fromEntries(predictions.map((prediction) => [prediction.bucket, prediction.points]));
}

test('a missed settlement of the final over of a match is scored at startup', async () => {
  await createLiveMatch(MATCH_ID, 1);
  await bowlTimes(6, { batterRuns: 1 }); // innings 1: 6 runs
  await predictAllBuckets(2, 0);
  await bowlTimes(6, { batterRuns: 0 }); // innings 2: the final over, 0 runs
  assert.equal((await findMatchByPublicId(MATCH_ID)).status, 'completed');
  assert.equal(await Prediction.countDocuments({ status: 'pending' }), 3, 'no event settled them');

  const result = await reconcilePendingPredictions({ logger: silentLogger });

  assert.deepEqual(result, { matchesChecked: 1, failures: 0 });
  assert.deepEqual(await pointsByBucket(), { '0-5': 10, '6-10': 3, '11+': 0 });
  assert.equal(await Prediction.countDocuments({ status: 'scored', actualRuns: 0 }), 3);
});

test('an over never bowled because the target was reached is void after reconciliation', async () => {
  await createLiveMatch(MATCH_ID, 2);
  await bowlTimes(12, { batterRuns: 1 }); // innings 1: 12 runs, target 13
  await createPrediction(fans[0]._id, MATCH_ID, { innings: 2, over: 1, bucket: '0-5' });
  await bowlTimes(4, { batterRuns: 4 }); // 16 runs in over 0: won

  await reconcilePendingPredictions({ logger: silentLogger });

  const [prediction] = await Prediction.find().lean();
  assert.equal(prediction.status, 'void');
  assert.equal(prediction.points, 0);
});

test('a missed innings completion: the partly bowled over is scored, the unbowled over is void, the live innings stays pending', async () => {
  await createLiveMatch(MATCH_ID, 3);
  await bowlTimes(6, { wicket: { kind: 'bowled' } }); // over 0: 6 wickets
  await predictAllBuckets(1, 1);
  await createPrediction(fans[0]._id, MATCH_ID, { innings: 1, over: 2, bucket: '0-5' });
  await recordDelivery(MATCH_ID, { batterRuns: 4 });
  await bowlTimes(4, { wicket: { kind: 'caught' } }); // all out on the fifth ball of over 1
  assert.equal((await findMatchByPublicId(MATCH_ID)).currentInnings, 2);
  await createPrediction(fans[0]._id, MATCH_ID, { innings: 2, over: 0, bucket: '0-5' });

  await reconcilePendingPredictions({ logger: silentLogger });

  assert.deepEqual(await pointsByBucket({ innings: 1, over: 1 }), { '0-5': 10, '6-10': 3, '11+': 0 });
  assert.equal((await Prediction.findOne({ innings: 1, over: 1 }).lean()).actualRuns, 4);
  assert.equal((await Prediction.findOne({ innings: 1, over: 2 }).lean()).status, 'void');
  assert.equal((await Prediction.findOne({ innings: 2, over: 0 }).lean()).status, 'pending');
});

test('predictions from an earlier cycle are settled on that cycle\'s balls only', async () => {
  await createLiveMatch(MATCH_ID, 1);
  await predictAllBuckets(1, 0);
  await bowlTimes(6, { batterRuns: 1 }); // cycle 1, innings 1, over 0: 6 runs
  await bowlTimes(6, { batterRuns: 0 }); // innings 2: cycle 1 completed
  await startMatch(MATCH_ID); // cycle 2
  await bowlTimes(3, { batterRuns: 6 }); // cycle 2, innings 1, over 0: 18 runs so far

  await reconcilePendingPredictions({ logger: silentLogger });

  assert.equal(await Prediction.countDocuments({ status: 'scored', actualRuns: 6, cycle: 1 }), 3);
  assert.deepEqual(await pointsByBucket(), { '0-5': 3, '6-10': 10, '11+': 3 });
});

test('reconciling repeatedly, and at the same time as live settlement, changes nothing more', async () => {
  await createLiveMatch(MATCH_ID, 1);
  await predictAllBuckets(1, 0);
  await bowlTimes(6, { batterRuns: 2 });
  const match = await findMatchByPublicId(MATCH_ID);

  await reconcilePendingPredictions({ logger: silentLogger });
  const afterFirst = await Prediction.find().sort({ bucket: 1 }).lean();
  await Promise.all([
    reconcilePendingPredictions({ logger: silentLogger }),
    reconcilePendingPredictions({ logger: silentLogger }),
    settlePendingPredictions(match._id),
  ]);

  assert.deepEqual(await Prediction.find().sort({ bucket: 1 }).lean(), afterFirst);
});

test('a match whose settlement fails does not stop the others', async (t) => {
  await createLiveMatch('recon-a', 1);
  await createLiveMatch('recon-b', 1);
  await createPrediction(fans[0]._id, 'recon-a', { innings: 1, over: 0, bucket: '0-5' });
  await createPrediction(fans[0]._id, 'recon-b', { innings: 1, over: 0, bucket: '0-5' });
  await bowlTimes(6, { batterRuns: 0 }, 'recon-a');
  await bowlTimes(6, { batterRuns: 0 }, 'recon-b');
  const failing = await findMatchByPublicId('recon-a');
  const originalFindById = Match.findById.bind(Match);
  t.mock.method(Match, 'findById', (id, ...rest) => {
    if (String(id) === String(failing._id)) throw new Error('read failed');
    return originalFindById(id, ...rest);
  });
  const errors = [];

  const result = await reconcilePendingPredictions({ logger: { error: (...parts) => errors.push(parts.join(' ')) } });

  assert.deepEqual(result, { matchesChecked: 2, failures: 1 });
  assert.equal(errors.length, 1);
  assert.equal(await Prediction.countDocuments({ match: failing._id, status: 'pending' }), 1);
  assert.equal(await Prediction.countDocuments({ match: { $ne: failing._id }, status: 'scored' }), 1);
});

test('after a restart, pending predictions are settled before the simulation bowls again', async () => {
  await createLiveMatch(MATCH_ID, 1);
  await predictAllBuckets(1, 0);

  // First process: it broadcasts but its settlement never runs (the events are lost).
  const firstEvents = createDeliveryEvents({ logger: silentLogger });
  firstEvents.onDelivery('websocket', () => {});
  const firstProcess = createSimulationManager({
    ownerId: 'process-1',
    intervalMs: 20,
    random: createSeededRandom(11),
    logger: silentLogger,
    onDelivery: firstEvents.publishDelivery,
  });
  firstProcess.startSimulation(MATCH_ID, { loop: false });
  const deadline = Date.now() + 10000;
  while ((await findMatchByPublicId(MATCH_ID)).status !== 'completed' && Date.now() < deadline) await delay(10);
  await firstProcess.shutdown();
  assert.equal(await Prediction.countDocuments({ status: 'pending' }), 3);
  const ballsBeforeRestart = await Ball.countDocuments();

  // Second process: listeners first, then reconciliation, then the simulation.
  const secondEvents = createDeliveryEvents({ logger: silentLogger });
  startPredictionSettlement(secondEvents);
  const secondProcess = createSimulationManager({
    ownerId: 'process-2',
    intervalMs: 20,
    random: createSeededRandom(12),
    logger: silentLogger,
    onDelivery: secondEvents.publishDelivery,
  });
  let pendingWhenSimulationStarted = null;
  const tasks = runStartupTasks({
    reconcile: () => reconcilePendingPredictions({ logger: silentLogger }),
    startSimulation: () => {
      pendingWhenSimulationStarted = Prediction.countDocuments({ status: 'pending' });
      secondProcess.startSimulation(MATCH_ID, { loop: true });
    },
    logger: silentLogger,
  });
  await tasks.done;
  while ((await Ball.countDocuments()) < ballsBeforeRestart + 3) await delay(10);
  await secondProcess.shutdown();
  await secondEvents.drain(1000);

  assert.equal(await pendingWhenSimulationStarted, 0);
  const latestScoredAt = Math.max(...(await Prediction.find().lean()).map((prediction) => prediction.scoredAt.getTime()));
  const firstNewBall = await Ball.findOne({ cycle: 2 }).sort({ seq: 1 }).lean();
  assert.ok(firstNewBall.createdAt.getTime() >= latestScoredAt, 'settled before the next ball was bowled');
  const { leaderboard } = await getLeaderboard(MATCH_ID, 10);
  assert.equal(leaderboard.length, 3);
  assert.equal(leaderboard[0].points, 10);
});
