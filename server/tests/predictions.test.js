// POST /api/matches/:id/predictions: validation, roles, the prediction window,
// duplicate prevention, locking against deliveries, and the 50-fan workloads.
// The staged over-gate races are in overGate.test.js.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';

// env.js reads process.env when it is first imported.
process.env.JWT_SECRET = 'test-secret-only-used-in-tests';
process.env.JWT_EXPIRES_IN = '1h';

const { createApp } = await import('../src/app.js');
const { Match } = await import('../src/models/Match.js');
const { Ball } = await import('../src/models/Ball.js');
const { User } = await import('../src/models/User.js');
const { Prediction } = await import('../src/models/Prediction.js');
const { SimulatorLease } = await import('../src/models/SimulatorLease.js');
const { createMatch, startMatch, recordDelivery, findMatchByPublicId } = await import('../src/services/matchService.js');
const { createAuthToken } = await import('../src/services/authService.js');
const { createSimulationManager } = await import('../src/simulator/simulationManager.js');
const { createSeededRandom } = await import('../src/simulator/deliveryGenerator.js');

const MATCH_ID = 'pred-match';
let httpServer;
let baseUrl;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), User.init(), Prediction.init(), SimulatorLease.init()]);
  await new Promise((resolve) => {
    httpServer = createApp({ clientOrigins: [] }).listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer.close(resolve));
  await stopTestDatabase();
});

beforeEach(async () => {
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    User.deleteMany({}),
    Prediction.deleteMany({}),
    SimulatorLease.deleteMany({}),
  ]);
});

// Users are inserted directly (the hash is never checked here) to keep the tests fast.
async function createUser(name, role = 'fan') {
  const user = await User.create({ name, email: `${name.toLowerCase()}@example.com`, passwordHash: 'not-used', role });
  return { user, token: createAuthToken(user) };
}

async function predict(token, body, matchId = MATCH_ID) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function createLiveMatch(oversPerInnings = 20) {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings });
  await startMatch(MATCH_ID);
}

function bowl(delivery = { batterRuns: 1 }) {
  return recordDelivery(MATCH_ID, delivery);
}

async function bowlLegalBalls(count) {
  for (let index = 0; index < count; index += 1) {
    await bowl();
  }
}

test('a fan predicts an over that has not started; the prediction is stored for that fan', async () => {
  await createLiveMatch();
  const { user, token } = await createUser('Asha');

  const response = await predict(token, { innings: 1, over: 0, bucket: '6-10' });

  assert.equal(response.status, 201);
  const { prediction } = response.body;
  assert.equal(prediction.matchId, MATCH_ID);
  assert.equal(prediction.cycle, 1);
  assert.equal(prediction.innings, 1);
  assert.equal(prediction.over, 0);
  assert.equal(prediction.bucket, '6-10');
  assert.equal(prediction.status, 'pending');
  assert.equal(prediction.points, 0);
  assert.equal('user' in prediction, false);
  const stored = await Prediction.findById(prediction.id);
  assert.equal(stored.user.toString(), user.id);
});

test('a user ID in the body is ignored: the prediction belongs to the logged-in fan', async () => {
  await createLiveMatch();
  const asha = await createUser('Asha');
  const ravi = await createUser('Ravi');

  const response = await predict(asha.token, { innings: 1, over: 0, bucket: '0-5', user: ravi.user.id, userId: ravi.user.id });

  assert.equal(response.status, 201);
  const stored = await Prediction.findById(response.body.prediction.id);
  assert.equal(stored.user.toString(), asha.user.id);
});

test('authentication and the fan role are required', async () => {
  await createLiveMatch();
  const admin = await createUser('Admin', 'admin');

  assert.equal((await predict(null, { innings: 1, over: 0, bucket: '0-5' })).status, 401);
  assert.equal((await predict('not-a-token', { innings: 1, over: 0, bucket: '0-5' })).status, 401);
  const asAdmin = await predict(admin.token, { innings: 1, over: 0, bucket: '0-5' });
  assert.equal(asAdmin.status, 403);
  assert.equal(asAdmin.body.error, 'Fan access required');
  assert.equal(await Prediction.countDocuments(), 0);
});

test('invalid bodies give 400 with every problem listed', async () => {
  await createLiveMatch(20);
  const { token } = await createUser('Asha');

  const empty = await predict(token, {});
  assert.equal(empty.status, 400);
  assert.equal(empty.body.details.length, 3);

  for (const body of [
    { innings: 3, over: 0, bucket: '0-5' },
    { innings: '1', over: 0, bucket: '0-5' },
    { innings: 1, over: -1, bucket: '0-5' },
    { innings: 1, over: 1.5, bucket: '0-5' },
    { innings: 1, over: '2', bucket: '0-5' },
    { innings: 1, over: 0, bucket: '5-10' },
    { innings: 1, over: 20, bucket: '0-5' }, // the match has 20 overs: 0 to 19
  ]) {
    const response = await predict(token, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.body.error, 'Validation failed');
  }
  assert.equal(await Prediction.countDocuments(), 0);
});

test('an unknown match gives 404 and a match that is not live gives 409', async () => {
  const { token } = await createUser('Asha');
  assert.equal((await predict(token, { innings: 1, over: 0, bucket: '0-5' }, 'no-such-match')).status, 404);

  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const scheduled = await predict(token, { innings: 1, over: 0, bucket: '0-5' });
  assert.equal(scheduled.status, 409);
  assert.equal(scheduled.body.error, 'Match is not live');
});

test('a second prediction for the same over gives 409', async () => {
  await createLiveMatch();
  const { token } = await createUser('Asha');

  assert.equal((await predict(token, { innings: 1, over: 2, bucket: '0-5' })).status, 201);
  const duplicate = await predict(token, { innings: 1, over: 2, bucket: '11+' });

  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error, 'Prediction already submitted for this over');
  assert.equal(await Prediction.countDocuments(), 1);
});

test('ten simultaneous identical requests store exactly one prediction', async () => {
  await createLiveMatch();
  const { token } = await createUser('Asha');

  const responses = await Promise.all(
    Array.from({ length: 10 }, () => predict(token, { innings: 1, over: 3, bucket: '6-10' }))
  );

  assert.equal(responses.filter((response) => response.status === 201).length, 1);
  assert.equal(responses.filter((response) => response.status === 409).length, 9);
  assert.equal(await Prediction.countDocuments(), 1);
});

test('the window closes with the first delivery of the over, even when it is a wide', async () => {
  await createLiveMatch();
  const { token } = await createUser('Asha');
  await bowlLegalBalls(6); // over 0 complete

  assert.equal((await predict(token, { innings: 1, over: 1, bucket: '0-5' })).status, 201, 'before over 1 starts');
  await bowl({ extraType: 'wide', extraRuns: 1 }); // first delivery of over 1
  const other = await createUser('Ravi');
  const afterWide = await predict(other.token, { innings: 1, over: 1, bucket: '0-5' });

  assert.equal(afterWide.status, 409);
  assert.equal(afterWide.body.error, 'Predictions for this over are closed');
  assert.equal((await predict(other.token, { innings: 1, over: 0, bucket: '0-5' })).status, 409, 'a finished over');
  assert.equal((await predict(other.token, { innings: 1, over: 2, bucket: '0-5' })).status, 201, 'a future over');
});

test('only the current innings is open, and the next innings opens with its first over', async () => {
  await createLiveMatch(1);
  const { token } = await createUser('Asha');

  const nextInnings = await predict(token, { innings: 2, over: 0, bucket: '0-5' });
  assert.equal(nextInnings.status, 409);
  assert.equal(nextInnings.body.error, 'Predictions are only open for the current innings');

  await bowlLegalBalls(6); // innings 1 (one over) complete; innings 2 is now current
  assert.equal((await predict(token, { innings: 1, over: 0, bucket: '0-5' })).status, 409);
  assert.equal((await predict(token, { innings: 2, over: 0, bucket: '0-5' })).status, 201);
});

test('a completed match accepts no predictions', async () => {
  await createLiveMatch(1);
  const { token } = await createUser('Asha');
  await bowlLegalBalls(12);
  assert.equal((await findMatchByPublicId(MATCH_ID)).status, 'completed');

  const response = await predict(token, { innings: 2, over: 0, bucket: '0-5' });
  assert.equal(response.status, 409);
  assert.equal(response.body.error, 'Match is not live');
});

test('a prediction whose check ran before the first ball committed is retried and rejected', async (t) => {
  await createLiveMatch();
  const { token } = await createUser('Asha');
  await bowlLegalBalls(6); // over 0 complete; over 1 not started

  // Ball.findOne is only used by the prediction's "last ball" read.
  const originalFindOne = Ball.findOne.bind(Ball);
  let reads = 0;
  let releaseFirstRead;
  const firstReadStarted = new Promise((resolve) => {
    t.mock.method(Ball, 'findOne', (...args) => {
      reads += 1;
      const query = originalFindOne(...args);
      if (reads === 1) {
        resolve();
        const originalExec = query.exec.bind(query);
        query.exec = async () => {
          const result = await originalExec();
          await new Promise((release) => {
            releaseFirstRead = release;
          });
          return result;
        };
      }
      return query;
    });
  });

  const pending = predict(token, { innings: 1, over: 1, bucket: '0-5' });
  await firstReadStarted;
  await delay(20);
  await bowl(); // the first ball of over 1 commits while the prediction is between its check and its write
  releaseFirstRead();
  const response = await pending;

  assert.equal(response.status, 409);
  assert.equal(response.body.error, 'Predictions for this over are closed');
  assert.ok(reads >= 2, 'the transaction was retried and read the last ball again');
  assert.equal(await Prediction.countDocuments(), 0);
});

// 50 fans send predictions at once while the simulator bowls every 20 ms.
// Returns the largest gap between two saved balls, after checking that every
// request ended cleanly and the ball sequence has no holes.
async function runFiftyFanBurst(t, { waitUntilReady, bodyFor }) {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 20 });
  const fans = await Promise.all(Array.from({ length: 50 }, (_, index) => createUser(`Fan${index}`)));
  const manager = createSimulationManager({
    ownerId: 'load-test',
    intervalMs: 20,
    random: createSeededRandom(9),
    logger: { info() {}, warn() {}, error() {} },
  });
  manager.startSimulation(MATCH_ID, { loop: false });
  const ready = await waitUntilReady();

  const responses = await Promise.all(fans.map(({ token }, index) => predict(token, bodyFor(index, ready))));
  await delay(100);
  await manager.shutdown();

  assert.ok(responses.every((response) => response.status === 201 || response.status === 409));
  const accepted = responses.filter((response) => response.status === 201).length;
  assert.equal(await Prediction.countDocuments(), accepted);
  const balls = await Ball.find().sort({ seq: 1 }).lean();
  assert.deepEqual(balls.map((ball) => ball.seq), Array.from({ length: balls.length }, (_, index) => index + 1));
  const largestGap = Math.max(...balls.slice(1).map((ball, index) => ball.createdAt - balls[index].createdAt));
  t.diagnostic(`largest gap between balls: ${largestGap} ms; accepted ${accepted}/50`);
  return largestGap;
}

// Workload A: the fans spread over ten future overs during play.
test('workload A: 50 fans predicting ten different future overs while the simulator runs', async (t) => {
  const largestGap = await runFiftyFanBurst(t, {
    waitUntilReady: async () => {
      const deadline = Date.now() + 5000;
      while ((await Ball.countDocuments()) < 6 && Date.now() < deadline) await delay(10);
    },
    bodyFor: (index) => ({ innings: 1, over: 3 + (index % 10), bucket: '6-10' }),
  });
  assert.ok(largestGap < 1000, `largest gap between balls ${largestGap} ms`);
});

// Workload B: every fan predicts the next over, released when the current over
// has one legal ball left, so the burst overlaps the next over's first delivery.
test('workload B: 50 fans predicting the next over just before it starts', async (t) => {
  const largestGap = await runFiftyFanBurst(t, {
    waitUntilReady: async () => {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const legalBalls = (await findMatchByPublicId(MATCH_ID)).innings[0]?.legalBalls ?? 0;
        if (legalBalls >= 6 && legalBalls % 6 === 5) return Math.floor(legalBalls / 6) + 1;
        await delay(1);
      }
      throw new Error('the simulator did not reach the end of an over');
    },
    bodyFor: (index, nextOver) => ({ innings: 1, over: nextOver, bucket: '6-10' }),
  });
  assert.ok(largestGap < 3000, `largest gap between balls ${largestGap} ms`);
});
