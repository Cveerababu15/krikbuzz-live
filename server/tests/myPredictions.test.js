// GET /api/matches/:id/predictions/me: the logged-in fan's own predictions
// for one cycle of a match. Roles, validation, ownership, cycle selection,
// ordering, statuses after real settlement, and the exposed fields.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';

// env.js reads process.env when it is first imported.
process.env.JWT_SECRET = 'test-secret-only-used-in-tests';
process.env.JWT_EXPIRES_IN = '1h';

const { createApp } = await import('../src/app.js');
const { Match } = await import('../src/models/Match.js');
const { Ball } = await import('../src/models/Ball.js');
const { User } = await import('../src/models/User.js');
const { Prediction } = await import('../src/models/Prediction.js');
const { OverGate } = await import('../src/models/OverGate.js');
const { createMatch, startMatch, recordDelivery, findMatchByPublicId } = await import('../src/services/matchService.js');
const { settlePendingPredictions } = await import('../src/services/predictionService.js');
const { createAuthToken } = await import('../src/services/authService.js');
const { validateMyPredictionsQuery } = await import('../src/validators/predictionValidators.js');

const MATCH_ID = 'my-pred-match';
const PREDICTION_KEYS = ['actualBucket', 'actualRuns', 'bucket', 'createdAt', 'cycle', 'id', 'innings', 'matchId', 'over', 'points', 'scoredAt', 'status'];
let httpServer;
let baseUrl;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), User.init(), Prediction.init(), OverGate.init()]);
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
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({}), User.deleteMany({}), Prediction.deleteMany({}), OverGate.deleteMany({})]);
});

// Users are inserted directly (the hash is never checked here) to keep the tests fast.
async function createUser(name, role = 'fan') {
  const user = await User.create({ name, email: `${name.toLowerCase()}@example.com`, passwordHash: 'not-used', role });
  return { user, token: createAuthToken(user) };
}

async function createLiveMatch() {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 20 });
  await startMatch(MATCH_ID);
  return findMatchByPublicId(MATCH_ID);
}

async function getMine(token, query = '', matchId = MATCH_ID) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const response = await fetch(`${baseUrl}/api/matches/${matchId}/predictions/me${query}`, { headers });
  return { status: response.status, body: await response.json() };
}

async function predict(token, body) {
  const response = await fetch(`${baseUrl}/api/matches/${MATCH_ID}/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 201, 'setup prediction should be accepted');
  return (await response.json()).prediction;
}

// Inserted directly for cycles and statuses that would take a whole match to
// reach through the API. Fields match what createPrediction and settlement write.
function insertPrediction(user, match, fields) {
  return Prediction.create({ user: user._id, match: match._id, cycle: match.cycle, innings: 1, over: 0, bucket: '0-5', ...fields });
}

test('401 without a token or with an invalid token', async () => {
  await createLiveMatch();
  const missing = await getMine(null);
  assert.equal(missing.status, 401);
  assert.deepEqual(missing.body, { error: 'Authentication required' });

  const invalid = await getMine('not-a-real-token');
  assert.equal(invalid.status, 401);
  assert.equal(invalid.body.error, 'Invalid or expired token');
});

test('403 for an admin account', async () => {
  await createLiveMatch();
  const { token } = await createUser('Admin', 'admin');
  const response = await getMine(token);
  assert.equal(response.status, 403);
  assert.deepEqual(response.body, { error: 'Fan access required' });
});

test('404 for an unknown match', async () => {
  const { token } = await createUser('Asha');
  const response = await getMine(token, '', 'no-such-match');
  assert.equal(response.status, 404);
  assert.deepEqual(response.body, { error: 'Match not found' });
});

test('an empty list when the fan has no predictions', async () => {
  await createLiveMatch();
  const { token } = await createUser('Asha');
  const response = await getMine(token);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { matchId: MATCH_ID, cycle: 1, predictions: [] });
});

test('returns only the logged-in fan\'s predictions', async () => {
  await createLiveMatch();
  const asha = await createUser('Asha');
  const ravi = await createUser('Ravi');
  await predict(asha.token, { innings: 1, over: 0, bucket: '6-10' });
  await predict(asha.token, { innings: 1, over: 2, bucket: '11+' });
  await predict(ravi.token, { innings: 1, over: 0, bucket: '0-5' });
  await predict(ravi.token, { innings: 1, over: 1, bucket: '6-10' });

  const forAsha = await getMine(asha.token);
  assert.equal(forAsha.status, 200);
  assert.deepEqual(forAsha.body.predictions.map((p) => [p.over, p.bucket]), [[0, '6-10'], [2, '11+']]);

  const forRavi = await getMine(ravi.token);
  assert.deepEqual(forRavi.body.predictions.map((p) => [p.over, p.bucket]), [[0, '0-5'], [1, '6-10']]);

  const ashaIds = new Set((await Prediction.find({ user: asha.user._id }).lean()).map((p) => p._id.toString()));
  assert.ok(forAsha.body.predictions.every((p) => ashaIds.has(p.id)));
});

test('a user ID in the query string is ignored', async () => {
  await createLiveMatch();
  const asha = await createUser('Asha');
  const ravi = await createUser('Ravi');
  await predict(ravi.token, { innings: 1, over: 0, bucket: '0-5' });
  const response = await getMine(asha.token, `?user=${ravi.user._id}&userId=${ravi.user._id}`);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.predictions, []);
});

test('defaults to the current cycle and accepts an explicit cycle', async () => {
  const match = await createLiveMatch();
  const { user, token } = await createUser('Asha');
  await insertPrediction(user, match, { cycle: 1, over: 3, bucket: '0-5' });
  // The demo moves to a new cycle after each result; set it directly here.
  await Match.updateOne({ _id: match._id }, { $set: { cycle: 2 } });
  const current = await findMatchByPublicId(MATCH_ID);
  await insertPrediction(user, current, { cycle: 2, over: 7, bucket: '11+' });

  const byDefault = await getMine(token);
  assert.equal(byDefault.status, 200);
  assert.equal(byDefault.body.cycle, 2);
  assert.deepEqual(byDefault.body.predictions.map((p) => [p.cycle, p.over]), [[2, 7]]);

  const cycleOne = await getMine(token, '?cycle=1');
  assert.equal(cycleOne.status, 200);
  assert.equal(cycleOne.body.cycle, 1);
  assert.deepEqual(cycleOne.body.predictions.map((p) => [p.cycle, p.over, p.bucket]), [[1, 3, '0-5']]);

  const future = await getMine(token, '?cycle=9');
  assert.equal(future.status, 200);
  assert.deepEqual(future.body, { matchId: MATCH_ID, cycle: 9, predictions: [] });
});

test('400 for an invalid cycle, before the match is looked up', async () => {
  await createLiveMatch();
  const { token } = await createUser('Asha');
  for (const query of ['?cycle=0', '?cycle=-1', '?cycle=1.5', '?cycle=abc', '?cycle=', '?cycle=1e3', '?cycle=%201', '?cycle=1&cycle=2', '?cycle=9007199254740992']) {
    const response = await getMine(token, query);
    assert.equal(response.status, 400, query);
    assert.deepEqual(response.body, { error: 'Validation failed', details: ['cycle must be a whole number of 1 or more'] }, query);
  }
  const unknownMatch = await getMine(token, '?cycle=0', 'no-such-match');
  assert.equal(unknownMatch.status, 400);
});

test('orders predictions by innings, then over', async () => {
  const match = await createLiveMatch();
  const { user, token } = await createUser('Asha');
  await insertPrediction(user, match, { innings: 2, over: 0 });
  await insertPrediction(user, match, { innings: 1, over: 15 });
  await insertPrediction(user, match, { innings: 1, over: 2 });
  await insertPrediction(user, match, { innings: 2, over: 11 });
  await insertPrediction(user, match, { innings: 1, over: 9 });

  const response = await getMine(token);
  assert.deepEqual(response.body.predictions.map((p) => [p.innings, p.over]), [[1, 2], [1, 9], [1, 15], [2, 0], [2, 11]]);
});

test('shows pending and settled predictions with their stored results', async () => {
  const match = await createLiveMatch();
  const { user, token } = await createUser('Asha');
  await predict(token, { innings: 1, over: 0, bucket: '6-10' });
  await predict(token, { innings: 1, over: 1, bucket: '0-5' });

  // Over 0: six legal balls of 1 run, then real settlement scores it (6 runs).
  for (let ball = 0; ball < 6; ball += 1) {
    await recordDelivery(MATCH_ID, { batterRuns: 1 });
  }
  assert.deepEqual(await settlePendingPredictions(match._id), { scored: 1, voided: 0 });

  // A void prediction, as settlement writes it for an over that was never bowled.
  await insertPrediction(user, match, { innings: 2, over: 19, bucket: '11+', status: 'void', points: 0, actualRuns: null, actualBucket: null, scoredAt: new Date() });

  const response = await getMine(token);
  assert.equal(response.status, 200);
  const [scored, pending, voided] = response.body.predictions;

  assert.equal(scored.status, 'scored');
  assert.equal(scored.over, 0);
  assert.equal(scored.bucket, '6-10');
  assert.equal(scored.actualRuns, 6);
  assert.equal(scored.actualBucket, '6-10');
  assert.equal(scored.points, 10);
  assert.ok(!Number.isNaN(Date.parse(scored.scoredAt)));

  assert.equal(pending.status, 'pending');
  assert.equal(pending.over, 1);
  assert.equal(pending.points, 0);
  assert.equal(pending.actualRuns, null);
  assert.equal(pending.actualBucket, null);
  assert.equal(pending.scoredAt, null);

  assert.equal(voided.status, 'void');
  assert.equal(voided.points, 0);
  assert.equal(voided.actualRuns, null);
  assert.equal(voided.actualBucket, null);
});

test('exposes only the prediction allowlist: no user ID, email or password data', async () => {
  await createLiveMatch();
  const { user, token } = await createUser('Asha');
  await predict(token, { innings: 1, over: 4, bucket: '6-10' });

  const response = await fetch(`${baseUrl}/api/matches/${MATCH_ID}/predictions/me`, { headers: { Authorization: `Bearer ${token}` } });
  const raw = await response.text();
  const body = JSON.parse(raw);

  assert.deepEqual(Object.keys(body).sort(), ['cycle', 'matchId', 'predictions']);
  assert.deepEqual(Object.keys(body.predictions[0]).sort(), PREDICTION_KEYS);
  assert.equal(body.predictions[0].matchId, MATCH_ID);
  for (const secret of [user.email, user._id.toString(), 'passwordHash', 'not-used', '__v']) {
    assert.ok(!raw.includes(secret), `response must not contain ${secret}`);
  }
});

test('the match ID is case-insensitive and echoed in its stored form', async () => {
  await createLiveMatch();
  const { token } = await createUser('Asha');
  const response = await getMine(token, '', MATCH_ID.toUpperCase());
  assert.equal(response.status, 200);
  assert.equal(response.body.matchId, MATCH_ID);
});

test('the query uses the unique prediction index for both the filter and the order (no in-memory sort)', async () => {
  const match = await createLiveMatch();
  const { user } = await createUser('Asha');
  const other = await createUser('Ravi');
  for (let over = 0; over < 10; over += 1) {
    await insertPrediction(user, match, { over });
    await insertPrediction(other.user, match, { over });
  }

  const explained = await Prediction.find({ match: match._id, cycle: match.cycle, user: user._id })
    .sort({ innings: 1, over: 1 })
    .explain('executionStats');
  const stages = [];
  for (let stage = explained.queryPlanner.winningPlan; stage; stage = stage.inputStage) stages.push(stage);
  const scan = stages.find((stage) => stage.stage === 'IXSCAN');

  assert.ok(scan, 'expected an index scan');
  assert.equal(scan.indexName, 'match_1_cycle_1_innings_1_over_1_user_1');
  assert.ok(!stages.some((stage) => stage.stage === 'SORT'), 'expected no SORT stage');
  assert.equal(explained.executionStats.nReturned, 10);
  assert.equal(explained.executionStats.totalDocsExamined, 10, 'only the fan\'s own documents are fetched');
});

// Regression tests added after the PR #9 review.

test('returns only the requested match\'s predictions when the fan has predictions in two matches', async () => {
  await createLiveMatch();
  const OTHER_ID = 'my-pred-other';
  await createMatch({ publicId: OTHER_ID, teamA: 'Delhi Daredevils', teamB: 'Kolkata Knights', oversPerInnings: 20 });
  await startMatch(OTHER_ID);
  const { token } = await createUser('Asha');
  await predict(token, { innings: 1, over: 1, bucket: '0-5' });
  const other = await fetch(`${baseUrl}/api/matches/${OTHER_ID}/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ innings: 1, over: 2, bucket: '11+' }),
  });
  assert.equal(other.status, 201);

  const first = await getMine(token);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.predictions.map((p) => [p.matchId, p.over, p.bucket]), [[MATCH_ID, 1, '0-5']]);

  const second = await getMine(token, '', OTHER_ID);
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.predictions.map((p) => [p.matchId, p.over, p.bucket]), [[OTHER_ID, 2, '11+']]);
});

test('a valid token for a deleted user gets 401 and no prediction data', async () => {
  await createLiveMatch();
  const { user, token } = await createUser('Ghost');
  await predict(token, { innings: 1, over: 3, bucket: '6-10' });
  await User.deleteOne({ _id: user._id });

  const response = await getMine(token);
  assert.equal(response.status, 401);
  assert.deepEqual(response.body, { error: 'User no longer exists' });
});

test('an operator in the query (cycle[$gt]=0) cannot change the database filter', async () => {
  const match = await createLiveMatch();
  const asha = await createUser('Asha');
  const ravi = await createUser('Ravi');
  await insertPrediction(asha.user, match, { cycle: 1, over: 4 });
  await insertPrediction(ravi.user, match, { cycle: 1, over: 5 });
  // Earlier and later cycles that a { $gt: 0 } filter would also match.
  await insertPrediction(asha.user, match, { cycle: 2, over: 6 });
  await insertPrediction(ravi.user, match, { cycle: 3, over: 7 });

  for (const query of ['?cycle[$gt]=0', '?cycle[%24gt]=0', '?cycle[$ne]=1']) {
    const response = await getMine(asha.token, query);
    // The query parser keeps "cycle[$gt]" as its own key, so cycle is absent
    // and the current cycle is used: a plain number, never an operator.
    assert.equal(response.status, 200, query);
    assert.equal(response.body.cycle, 1, query);
    assert.deepEqual(response.body.predictions.map((p) => [p.cycle, p.over]), [[1, 4]], query);
  }

  // If the parser ever produced an object, the validator would still refuse it.
  for (const cycle of [{ $gt: '0' }, { $ne: '1' }, ['1', '2']]) {
    assert.throws(() => validateMyPredictionsQuery({ cycle }), { statusCode: 400 });
  }
});
