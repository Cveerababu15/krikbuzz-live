// Over gates: the document a prediction and the first delivery of its over
// both write, which serializes them. Concurrency is staged with mocks that
// hold one transaction open at a chosen point.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { User } from '../src/models/User.js';
import { Prediction } from '../src/models/Prediction.js';
import { OverGate } from '../src/models/OverGate.js';
import { createMatch, startMatch, recordDelivery, findMatchByPublicId } from '../src/services/matchService.js';
import { createPrediction, settlePendingPredictions } from '../src/services/predictionService.js';
import { isGateDuplicateKey } from '../src/services/overGateService.js';

const MATCH_ID = 'gate-match';
let fans;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), User.init(), Prediction.init(), OverGate.init()]);
});

after(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    User.deleteMany({}),
    Prediction.deleteMany({}),
    OverGate.deleteMany({}),
  ]);
  fans = await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      User.create({ name: `Fan${index}`, email: `fan${index}@example.com`, passwordHash: 'not-used' })
    )
  );
});

async function createLiveMatch(oversPerInnings = 20) {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings });
  await startMatch(MATCH_ID);
}

async function bowlTimes(count, delivery = { batterRuns: 1 }) {
  let result;
  for (let index = 0; index < count; index += 1) {
    result = await recordDelivery(MATCH_ID, delivery);
  }
  return result;
}

function predict(fanIndex, innings, over, bucket = '6-10') {
  return createPrediction(fans[fanIndex]._id, MATCH_ID, { innings, over, bucket });
}

async function gateOf(over, { innings = 1, cycle = 1 } = {}) {
  return OverGate.findOne({ cycle, innings, over }).lean();
}

function storedSeqs() {
  return Ball.find().sort({ seq: 1 }).lean().then((balls) => balls.map((ball) => ball.seq));
}

function range(from, to) {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

// Holds the prediction's gate write open (written, not committed) until released.
function holdPredictionAfterGateWrite(t) {
  const originalUpdateOne = OverGate.updateOne.bind(OverGate);
  let release;
  let markWritten;
  const written = new Promise((resolve) => {
    markWritten = resolve;
  });
  t.mock.method(OverGate, 'updateOne', async (...args) => {
    const result = await originalUpdateOne(...args);
    markWritten();
    await new Promise((resolve) => {
      release = resolve;
    });
    return result;
  });
  return { written, release: () => release() };
}

// Stalls the prediction after its snapshot (its "last ball" read) until released.
function stallPredictionAfterSnapshot(t) {
  const originalFindOne = Ball.findOne.bind(Ball);
  let reads = 0;
  let release;
  let markStalled;
  const stalled = new Promise((resolve) => {
    markStalled = resolve;
  });
  t.mock.method(Ball, 'findOne', (...args) => {
    reads += 1;
    const query = originalFindOne(...args);
    if (reads === 1) {
      const originalExec = query.exec.bind(query);
      query.exec = async () => {
        const result = await originalExec();
        markStalled();
        await new Promise((resolve) => {
          release = resolve;
        });
        return result;
      };
    }
    return query;
  });
  return { stalled, release: () => release(), reads: () => reads };
}

test('a prediction committed before the first delivery is accepted; the delivery waits and retries', async (t) => {
  await createLiveMatch();
  await bowlTimes(6); // over 0 complete
  const hold = holdPredictionAfterGateWrite(t);

  const order = [];
  const prediction = predict(0, 1, 1).then((result) => {
    order.push('prediction');
    return result;
  });
  await hold.written; // the prediction has created the gate of over 1, uncommitted
  const delivery = recordDelivery(MATCH_ID, { batterRuns: 1 }).then((result) => {
    order.push('delivery');
    return result;
  });
  await delay(150);
  assert.deepEqual(order, [], 'the first delivery of over 1 cannot commit while the prediction holds the gate');
  hold.release();
  const [created, firstBall] = await Promise.all([prediction, delivery]);

  assert.deepEqual(order, ['prediction', 'delivery']);
  assert.equal(created.status, 'pending');
  assert.equal(firstBall.ball.over, 1);
  assert.deepEqual(await storedSeqs(), range(1, 7));
  const gate = await gateOf(1);
  assert.equal(gate.status, 'started');
  assert.equal(gate.startedAtSeq, 7);
  assert.equal(gate.predictions, 1);
});

test('a first delivery committed before the prediction makes the prediction retry and return 409', async (t) => {
  await createLiveMatch();
  await bowlTimes(6);
  const stall = stallPredictionAfterSnapshot(t);

  const prediction = predict(0, 1, 1);
  await stall.stalled;
  await recordDelivery(MATCH_ID, { batterRuns: 1 }); // the first ball of over 1 commits
  stall.release();

  await assert.rejects(prediction, { statusCode: 409, message: 'Predictions for this over are closed' });
  assert.ok(stall.reads() >= 2, 'the prediction transaction was retried');
  assert.equal(await Prediction.countDocuments(), 0);
});

test('a gate created by a prediction after the delivery\'s snapshot does not fail the delivery', async (t) => {
  await createLiveMatch();
  await bowlTimes(6);
  // Hold the delivery just after it reserved its seq (its snapshot is fixed).
  const originalFindOneAndUpdate = Match.findOneAndUpdate.bind(Match);
  let releaseDelivery;
  let markReserved;
  const reserved = new Promise((resolve) => {
    markReserved = resolve;
  });
  let held = false;
  t.mock.method(Match, 'findOneAndUpdate', (...args) => {
    const query = originalFindOneAndUpdate(...args);
    if (!held) {
      held = true;
      const originalExec = query.exec.bind(query);
      query.exec = async () => {
        const result = await originalExec();
        markReserved();
        await new Promise((resolve) => {
          releaseDelivery = resolve;
        });
        return result;
      };
    }
    return query;
  });

  const delivery = recordDelivery(MATCH_ID, { batterRuns: 1 });
  await reserved;
  const created = await predict(0, 1, 1); // creates and commits the gate of over 1
  releaseDelivery();
  const firstBall = await delivery;

  assert.equal(created.status, 'pending');
  assert.equal(firstBall.ball.seq, 7);
  assert.equal(firstBall.ball.over, 1);
  assert.deepEqual(await storedSeqs(), range(1, 7));
  const gate = await gateOf(1);
  assert.equal(gate.status, 'started');
  assert.equal(gate.startedAtSeq, 7);
});

test('a wide as the first delivery starts the over; later slot-1 deliveries keep the first seq', async () => {
  await createLiveMatch();
  await bowlTimes(6);
  await predict(0, 1, 1); // the gate of over 1 exists and is open
  assert.deepEqual(
    (({ status, startedAtSeq, predictions }) => ({ status, startedAtSeq, predictions }))(await gateOf(1)),
    { status: 'open', startedAtSeq: null, predictions: 1 }
  );

  await recordDelivery(MATCH_ID, { extraType: 'wide', extraRuns: 1 }); // seq 7: first delivery of over 1
  await recordDelivery(MATCH_ID, { extraType: 'noBall', extraRuns: 1 }); // seq 8: still slot 1
  await recordDelivery(MATCH_ID, { batterRuns: 1 }); // seq 9: first legal ball, slot 1

  const gate = await gateOf(1);
  assert.equal(gate.status, 'started');
  assert.equal(gate.startedAtSeq, 7, 'the original first-delivery seq is kept');
  assert.equal(gate.predictions, 1);
  await assert.rejects(predict(1, 1, 1), { statusCode: 409 });
});

test('deliveries that do not start an over write no gate', async () => {
  await createLiveMatch();
  await recordDelivery(MATCH_ID, { batterRuns: 1 });
  const afterFirst = await gateOf(0);
  await bowlTimes(5);

  assert.equal(await OverGate.countDocuments(), 1);
  const afterSixth = await gateOf(0);
  assert.equal(afterSixth.startedAtSeq, 1);
  assert.equal(afterSixth.updatedAt.getTime(), afterFirst.updatedAt.getTime(), 'balls 2-6 did not touch the gate');
  await recordDelivery(MATCH_ID, { batterRuns: 1 });
  assert.equal(await OverGate.countDocuments(), 2);
});

test('twenty fans predicting the same over at once are all accepted on one gate', async () => {
  await createLiveMatch();
  const results = await Promise.all(fans.map((_, index) => predict(index, 1, 2)));

  assert.equal(results.length, 20);
  assert.equal(await Prediction.countDocuments({ over: 2 }), 20);
  assert.equal(await OverGate.countDocuments(), 1);
  assert.equal((await gateOf(2)).predictions, 20);
});

test('predictions for different future overs use separate gates that stay open until their own over starts', async () => {
  await createLiveMatch();
  await predict(0, 1, 2);
  await predict(1, 1, 3);
  await predict(2, 1, 4);
  await bowlTimes(13); // overs 0 and 1, and the first ball of over 2

  assert.equal((await gateOf(2)).status, 'started');
  assert.equal((await gateOf(3)).status, 'open');
  assert.equal((await gateOf(4)).status, 'open');
  assert.equal((await predict(3, 1, 3)).status, 'pending');
});

test('a duplicate prediction returns 409 without retrying or touching the gate', async () => {
  await createLiveMatch();
  await predict(0, 1, 2);
  await assert.rejects(predict(0, 1, 2, '11+'), { statusCode: 409, message: 'Prediction already submitted for this over' });
  assert.equal((await gateOf(2)).predictions, 1);
});

test('an innings that ends early closes the overs it never reached', async () => {
  await createLiveMatch(5);
  await predict(0, 1, 3);
  await bowlTimes(10, { wicket: { kind: 'bowled' } }); // all out on the fourth ball of over 1

  for (const over of [2, 3, 4]) {
    assert.equal((await gateOf(over)).status, 'closed', `over ${over}`);
  }
  assert.equal((await gateOf(1)).status, 'started');
  await assert.rejects(predict(1, 1, 3), { statusCode: 409 });
  const match = await findMatchByPublicId(MATCH_ID);
  await settlePendingPredictions(match._id);
  assert.equal((await Prediction.findOne({ over: 3 }).lean()).status, 'void');
});

test('an innings that ends with its overs finished closes nothing', async () => {
  await createLiveMatch(1);
  await bowlTimes(6);
  assert.equal(await OverGate.countDocuments({ status: 'closed' }), 0);
});

test('reaching the target early completes the match and closes the remaining overs of the chase', async () => {
  await createLiveMatch(3);
  await bowlTimes(18); // innings 1: 18 runs, target 19
  await bowlTimes(5, { batterRuns: 4 }); // 20 runs in over 0 of innings 2

  assert.equal((await findMatchByPublicId(MATCH_ID)).status, 'completed');
  assert.equal((await gateOf(1, { innings: 2 })).status, 'closed');
  assert.equal((await gateOf(2, { innings: 2 })).status, 'closed');
});

test('a prediction in flight when the innings ends early is retried and rejected', async (t) => {
  await createLiveMatch(5);
  await bowlTimes(9, { wicket: { kind: 'bowled' } }); // 9 wickets, over 1 in progress
  const stall = stallPredictionAfterSnapshot(t);

  const prediction = predict(0, 1, 3);
  await stall.stalled;
  await recordDelivery(MATCH_ID, { wicket: { kind: 'bowled' } }); // all out: over 3 closed
  stall.release();

  await assert.rejects(prediction, { statusCode: 409 });
  assert.equal(await Prediction.countDocuments(), 0);
});

test('a prediction holding its gate when the innings ends early commits first, then becomes void', async (t) => {
  await createLiveMatch(5);
  await bowlTimes(9, { wicket: { kind: 'bowled' } });
  const hold = holdPredictionAfterGateWrite(t);

  const prediction = predict(0, 1, 3);
  await hold.written;
  const ending = recordDelivery(MATCH_ID, { wicket: { kind: 'bowled' } });
  await delay(100);
  hold.release();
  const [created, result] = await Promise.all([prediction, ending]);

  assert.equal(created.status, 'pending');
  assert.equal(result.inningsCompleted, true);
  assert.equal((await gateOf(3)).status, 'closed');
  await settlePendingPredictions((await findMatchByPublicId(MATCH_ID))._id);
  assert.equal((await Prediction.findOne({ over: 3 }).lean()).status, 'void');
});

test('after the match completes and restarts, an old-cycle prediction in flight is rejected and the new cycle has fresh gates', async (t) => {
  await createLiveMatch(2);
  await bowlTimes(12); // innings 1: 12 runs, target 13
  await bowlTimes(1); // innings 2, over 0 started
  const stall = stallPredictionAfterSnapshot(t);

  const prediction = predict(0, 2, 1); // cycle 1, innings 2, over 1
  await stall.stalled;
  await bowlTimes(3, { batterRuns: 4 }); // target reached in over 0: over 1 closed, match completed
  await startMatch(MATCH_ID); // cycle 2
  stall.release();

  await assert.rejects(prediction, { statusCode: 409 });
  assert.equal(await Prediction.countDocuments({ cycle: 1 }), 0);
  assert.equal((await gateOf(1, { innings: 2, cycle: 1 })).status, 'closed');
  t.mock.restoreAll();
  const fresh = await predict(1, 1, 0);
  assert.equal(fresh.cycle, 2);
  assert.equal((await gateOf(0, { cycle: 2 })).status, 'open');
  assert.equal((await gateOf(0, { cycle: 1 })).status, 'started', 'the old cycle\'s gates are untouched');
});

test('gate duplicate-key errors are told apart from duplicate predictions', () => {
  assert.equal(isGateDuplicateKey({ code: 11000, keyPattern: { match: 1, cycle: 1, innings: 1, over: 1 } }), true);
  assert.equal(isGateDuplicateKey({ code: 11000, keyPattern: { match: 1, cycle: 1, innings: 1, over: 1, user: 1 } }), false);
  assert.equal(isGateDuplicateKey({ code: 11000, keyPattern: { match: 1, seq: 1 } }), false);
  assert.equal(
    isGateDuplicateKey({ code: 11000, message: 'E11000 duplicate key error collection: test.overgates index: match_1_cycle_1_innings_1_over_1 dup key' }),
    true
  );
  assert.equal(
    isGateDuplicateKey({ code: 11000, message: 'E11000 duplicate key error collection: test.predictions index: match_1_cycle_1_innings_1_over_1_user_1 dup key' }),
    false
  );
  assert.equal(isGateDuplicateKey({ code: 112, keyPattern: { match: 1, cycle: 1, innings: 1, over: 1 } }), false);
});
