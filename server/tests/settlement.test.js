// Prediction settlement through the delivery events: when an over counts as
// complete, how its runs are counted, scoring, void overs and idempotency.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { User } from '../src/models/User.js';
import { Prediction } from '../src/models/Prediction.js';
import { createMatch, startMatch, recordDelivery, findMatchByPublicId } from '../src/services/matchService.js';
import { createPrediction, settlePendingPredictions, startPredictionSettlement } from '../src/services/predictionService.js';
import { createDeliveryEvents } from '../src/events/deliveryEvents.js';

const MATCH_ID = 'settle-match';
let events;
let fans;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), User.init(), Prediction.init()]);
});

after(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({}), User.deleteMany({}), Prediction.deleteMany({})]);
  events = createDeliveryEvents({ logger: { error() {} } });
  startPredictionSettlement(events);
  fans = await Promise.all(
    ['Asha', 'Ravi', 'Zoya'].map((name) =>
      User.create({ name, email: `${name.toLowerCase()}@example.com`, passwordHash: 'not-used' })
    )
  );
});

async function createLiveMatch(oversPerInnings) {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings });
  await startMatch(MATCH_ID);
}

// Commits a delivery and publishes it, as the simulator does, then waits for
// the settlement listener to finish.
async function bowl(delivery) {
  const result = await recordDelivery(MATCH_ID, delivery);
  events.publishDelivery(result);
  await events.drain(5000);
  return result;
}

async function bowlTimes(count, delivery) {
  for (let index = 0; index < count; index += 1) {
    await bowl(delivery);
  }
}

// Asha, Ravi and Zoya predict the three buckets for one over.
async function predictAllBuckets(innings, over) {
  await createPrediction(fans[0]._id, MATCH_ID, { innings, over, bucket: '0-5' });
  await createPrediction(fans[1]._id, MATCH_ID, { innings, over, bucket: '6-10' });
  await createPrediction(fans[2]._id, MATCH_ID, { innings, over, bucket: '11+' });
}

async function predictionsOf(over, innings = 1) {
  const predictions = await Prediction.find({ innings, over }).lean();
  return Object.fromEntries(predictions.map((prediction) => [prediction.bucket, prediction]));
}

test('an over is settled by its sixth legal ball: exact 10, neighbouring 3, far 0', async () => {
  await createLiveMatch(20);
  await predictAllBuckets(1, 0);

  await bowlTimes(5, { batterRuns: 2 });
  assert.equal(await Prediction.countDocuments({ status: 'pending' }), 3, 'still pending after five balls');
  await bowl({ batterRuns: 2 }); // 12 runs: "11+"

  const byBucket = await predictionsOf(0);
  assert.deepEqual(
    Object.values(byBucket).map(({ status, actualRuns, actualBucket }) => ({ status, actualRuns, actualBucket })),
    Array(3).fill({ status: 'scored', actualRuns: 12, actualBucket: '11+' })
  );
  assert.equal(byBucket['11+'].points, 10);
  assert.equal(byBucket['6-10'].points, 3);
  assert.equal(byBucket['0-5'].points, 0);
  assert.ok(byBucket['11+'].scoredAt instanceof Date);
});

test('wides and no-balls count towards the over, and do not complete it', async () => {
  await createLiveMatch(20);
  await predictAllBuckets(1, 0);

  await bowl({ extraType: 'wide', extraRuns: 1 }); // 1
  await bowl({ extraType: 'noBall', extraRuns: 1, batterRuns: 4 }); // 5
  await bowlTimes(5, { batterRuns: 0 });
  assert.equal(await Prediction.countDocuments({ status: 'pending' }), 3, 'five legal balls: not complete');
  await bowl({ batterRuns: 1 }); // sixth legal ball

  const byBucket = await predictionsOf(0);
  assert.equal(byBucket['6-10'].actualRuns, 7);
  assert.equal(byBucket['6-10'].points, 10);
  assert.equal(byBucket['0-5'].points, 3);
  assert.equal(byBucket['11+'].points, 3);
});

test('an innings that ends during an over: that partly bowled over is scored on the runs it produced', async () => {
  await createLiveMatch(3);
  await bowlTimes(6, { batterRuns: 1 }); // over 0
  await predictAllBuckets(1, 1);
  await createPrediction(fans[0]._id, MATCH_ID, { innings: 1, over: 2, bucket: '0-5' });

  await bowl({ batterRuns: 4 }); // over 1, ball 1
  await bowlTimes(10, { wicket: { kind: 'bowled' } }); // all out partway through over 2

  const match = await findMatchByPublicId(MATCH_ID);
  assert.equal(match.currentInnings, 2);
  const over1 = await predictionsOf(1);
  assert.equal(over1['0-5'].status, 'scored');
  assert.equal(over1['0-5'].actualRuns, 4);
  assert.equal(over1['0-5'].points, 10);
  // Over 2 was started (balls 7-11 of the innings) and ended by the tenth wicket.
  const [over2] = await Prediction.find({ over: 2 }).lean();
  assert.equal(over2.status, 'scored');
  assert.equal(over2.actualRuns, 0);
});

test('a target over that is never bowled because the innings ended is void with 0 points', async () => {
  await createLiveMatch(3);
  await createPrediction(fans[0]._id, MATCH_ID, { innings: 1, over: 2, bucket: '0-5' });

  await bowlTimes(10, { wicket: { kind: 'bowled' } }); // all out in over 1

  const [prediction] = await Prediction.find().lean();
  assert.equal(prediction.status, 'void');
  assert.equal(prediction.points, 0);
  assert.equal(prediction.actualRuns, null);
  assert.equal(prediction.actualBucket, null);
});

test('overs in progress and future overs stay pending', async () => {
  await createLiveMatch(20);
  await bowlTimes(6, { batterRuns: 1 });
  await createPrediction(fans[0]._id, MATCH_ID, { innings: 1, over: 1, bucket: '0-5' });
  await createPrediction(fans[0]._id, MATCH_ID, { innings: 1, over: 4, bucket: '0-5' });
  await bowlTimes(3, { batterRuns: 1 }); // over 1 in progress

  const match = await findMatchByPublicId(MATCH_ID);
  assert.deepEqual(await settlePendingPredictions(match._id), { scored: 0, voided: 0 });
  assert.equal(await Prediction.countDocuments({ status: 'pending' }), 2);
});

test('settling again, or several times at once, changes nothing', async () => {
  await createLiveMatch(20);
  await predictAllBuckets(1, 0);
  await bowlTimes(6, { batterRuns: 1 });
  const match = await findMatchByPublicId(MATCH_ID);
  const before = await Prediction.find().sort({ bucket: 1 }).lean();

  const results = await Promise.all([1, 2, 3].map(() => settlePendingPredictions(match._id)));

  assert.deepEqual(results, Array(3).fill({ scored: 0, voided: 0 }));
  const afterwards = await Prediction.find().sort({ bucket: 1 }).lean();
  assert.deepEqual(afterwards, before, 'statuses, points and scoredAt are unchanged');
});

test('a failing settlement is logged and does not affect other listeners', async (t) => {
  await createLiveMatch(20);
  const errors = [];
  events = createDeliveryEvents({ logger: { error: (...parts) => errors.push(parts.join(' ')) } });
  startPredictionSettlement(events);
  const broadcast = [];
  events.onDelivery('websocket', (event) => broadcast.push(event.ball.seq));
  t.mock.method(Prediction, 'aggregate', () => {
    throw new Error('settlement query failed');
  });

  await bowlTimes(6, { batterRuns: 1 });

  assert.deepEqual(broadcast, [1, 2, 3, 4, 5, 6]);
  assert.equal(errors.filter((line) => line.includes('"predictions" failed: settlement query failed')).length, 1);
});
