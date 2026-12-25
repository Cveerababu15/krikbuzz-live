// Integration tests for the simulator loop on an in-memory replica set. Short
// intervals and a seeded random generator keep them fast and repeatable.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { SimulatorLease } from '../src/models/SimulatorLease.js';
import { createMatch, findMatchByPublicId, recordDelivery } from '../src/services/matchService.js';
import { acquireLease, LeaseLostError } from '../src/services/simulatorLeaseService.js';
import { createMatchSimulator } from '../src/simulator/matchSimulator.js';
import { createSeededRandom } from '../src/simulator/deliveryGenerator.js';
import { rebuildStrikeState } from '../src/simulator/strikeState.js';
import { getSquad } from '../src/simulator/players.js';

const MATCH_ID = 'sim-match';
const INTERVAL_MS = 20;

let simulators = [];

before(async () => {
  mongoose.set('bufferCommands', false); // as in production: fail fast while disconnected
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), SimulatorLease.init()]);
});

after(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({}), SimulatorLease.deleteMany({})]);
});

afterEach(async () => {
  await Promise.all(simulators.map((simulator) => simulator.stop()));
  simulators = [];
});

function createLogger() {
  const lines = [];
  const record = (level) => (...parts) => lines.push(`${level} ${parts.join(' ')}`);
  return { lines, info: record('info'), warn: record('warn'), error: record('error') };
}

function simulate(options = {}) {
  const simulator = createMatchSimulator({
    publicId: MATCH_ID,
    ownerId: 'owner-a',
    intervalMs: INTERVAL_MS,
    random: createSeededRandom(1),
    logger: createLogger(),
    ...options,
  });
  simulators.push(simulator);
  return simulator;
}

async function waitFor(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(10);
  }
  throw new Error('timed out waiting for condition');
}

function storedBalls(filter = {}) {
  return Ball.find(filter).sort({ seq: 1 }).lean();
}

function seqs(balls) {
  return balls.map((ball) => ball.seq);
}

function range(from, to) {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

async function assertScoreboardMatchesBalls() {
  const match = await findMatchByPublicId(MATCH_ID);
  for (const innings of match.innings) {
    const balls = await storedBalls({ cycle: match.cycle, innings: match.innings.indexOf(innings) + 1 });
    assert.equal(innings.runs, balls.reduce((sum, ball) => sum + ball.totalRuns, 0));
    assert.equal(innings.wickets, balls.filter((ball) => ball.wicket).length);
    assert.equal(innings.legalBalls, balls.filter((ball) => ball.isLegal).length);
  }
}

// For every ball of an innings, the stored batter must be the striker that the
// earlier stored balls imply. This checks live tracking and the rebuild together.
function assertStrikersMatchStoredBalls(balls, battingTeam) {
  const { battingOrder } = getSquad(battingTeam);
  balls.forEach((ball, index) => {
    const expected = battingOrder[rebuildStrikeState(balls.slice(0, index)).strikerIndex];
    assert.equal(ball.batter, expected, `seq ${ball.seq}`);
  });
}

test('a tick on a scheduled match starts it and records seq 1 through recordDelivery', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });

  await simulate().tick();

  const match = await findMatchByPublicId(MATCH_ID);
  assert.equal(match.status, 'live');
  assert.equal(match.lastSeq, 1);
  const [ball] = await storedBalls();
  assert.equal(ball.seq, 1);
  assert.equal(ball.batter, 'Arjun Mehta');
  assert.equal(ball.bowler, getSquad('Chennai Chargers').bowlers[0]);
  assert.equal((await SimulatorLease.collection.findOne({ _id: MATCH_ID })).ownerId, 'owner-a');
});

test('start records balls continuously and stop ends the loop', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const simulator = simulate();

  simulator.start();
  await waitFor(async () => (await Ball.countDocuments()) >= 10);
  await simulator.stop();
  const countAfterStop = await Ball.countDocuments();
  await delay(INTERVAL_MS * 5);

  assert.equal(await Ball.countDocuments(), countAfterStop);
  assert.deepEqual(seqs(await storedBalls()), range(1, countAfterStop));
  await assertScoreboardMatchesBalls();
  assert.ok((await SimulatorLease.collection.countDocuments({ _id: MATCH_ID, $expr: { $lte: ['$expiresAt', '$$NOW'] } })) === 1, 'lease released');
});

test('stop waits for a save that is already in progress', async (t) => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const simulator = simulate();
  await simulator.tick(); // seq 1, lease held

  const originalCreate = Ball.create.bind(Ball);
  let saveStarted = false;
  t.mock.method(Ball, 'create', async (...args) => {
    saveStarted = true;
    await delay(200);
    return originalCreate(...args);
  });

  simulator.start();
  await waitFor(() => saveStarted);
  await simulator.stop();
  t.mock.restoreAll();

  const match = await findMatchByPublicId(MATCH_ID);
  assert.equal(match.lastSeq, 2, 'the in-flight ball was committed before stop resolved');
  assert.deepEqual(seqs(await storedBalls()), [1, 2]);
});

test('a stopped simulator cannot be started again, even while its last save is finishing', async (t) => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const simulator = simulate();
  await simulator.tick(); // seq 1, lease held

  const originalCreate = Ball.create.bind(Ball);
  let saveStarted = false;
  t.mock.method(Ball, 'create', async (...args) => {
    saveStarted = true;
    await delay(200);
    return originalCreate(...args);
  });

  simulator.start();
  await waitFor(() => saveStarted);
  const stopping = simulator.stop();
  simulator.start(); // while the in-flight save is still running
  await stopping;
  t.mock.restoreAll();
  simulator.start(); // after stop() has resolved

  const countAfterStop = await Ball.countDocuments();
  await delay(INTERVAL_MS * 10);

  assert.equal(simulator.isRunning(), false);
  assert.equal(countAfterStop, 2);
  assert.equal(await Ball.countDocuments(), countAfterStop);
  assert.equal((await findMatchByPublicId(MATCH_ID)).lastSeq, 2);
});

test('the simulator plays an innings through to the chase with the openers reset', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 2 });
  const simulator = simulate({ loop: false });

  simulator.start();
  await waitFor(async () => (await findMatchByPublicId(MATCH_ID)).status === 'completed');
  await simulator.stop();

  const match = await findMatchByPublicId(MATCH_ID);
  assert.ok(match.result);
  const firstInnings = await storedBalls({ innings: 1 });
  const secondInnings = await storedBalls({ innings: 2 });
  assert.ok(secondInnings.length > 0);
  assert.equal(secondInnings[0].batter, 'Arvind Subramanian'); // Chennai's opener
  assertStrikersMatchStoredBalls(firstInnings, 'Mumbai Mavericks');
  assertStrikersMatchStoredBalls(secondInnings, 'Chennai Chargers');
  await assertScoreboardMatchesBalls();
});

test('a looping match starts the next cycle straight away and seq keeps increasing', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 1 });
  const simulator = simulate({ loop: true });

  simulator.start();
  await waitFor(async () => (await findMatchByPublicId(MATCH_ID)).cycle >= 3);
  await simulator.stop();

  const balls = await storedBalls();
  assert.deepEqual(seqs(balls), range(1, balls.length));
  assert.deepEqual([...new Set(balls.map((ball) => ball.cycle))].slice(0, 3), [1, 2, 3]);
  const firstBallOfCycle2 = balls.find((ball) => ball.cycle === 2);
  const lastBallOfCycle1 = balls.filter((ball) => ball.cycle === 1).at(-1);
  assert.equal(firstBallOfCycle2.seq, lastBallOfCycle1.seq + 1);
});

test('a non-looping match stops by itself when it completes', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 1 });
  let finished = false;
  const simulator = simulate({ loop: false, onFinish: () => { finished = true; } });

  simulator.start();
  await waitFor(() => finished);
  const count = await Ball.countDocuments();
  await delay(INTERVAL_MS * 5);

  assert.equal(simulator.isRunning(), false);
  assert.equal(await Ball.countDocuments(), count);
  const match = await findMatchByPublicId(MATCH_ID);
  assert.equal(match.status, 'completed');
  assert.equal(match.cycle, 1);
});

test('after a restart the strike state is rebuilt from the stored balls', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const first = simulate({ random: createSeededRandom(5) });
  first.start();
  await waitFor(async () => (await Ball.countDocuments()) >= 17);
  await first.stop();
  const ballsBeforeRestart = await Ball.countDocuments();

  // A new process: different owner, different random numbers, no memory of the first.
  const second = simulate({ ownerId: 'owner-b', random: createSeededRandom(6) });
  second.start();
  await waitFor(async () => (await Ball.countDocuments()) >= ballsBeforeRestart + 15);
  await second.stop();

  const match = await findMatchByPublicId(MATCH_ID);
  const balls = await storedBalls({ cycle: match.cycle, innings: 1 });
  assert.deepEqual(seqs(await storedBalls()), range(1, match.lastSeq));
  assertStrikersMatchStoredBalls(balls, 'Mumbai Mavericks');
});

test('during an overlapping deploy only the lease holder bowls, then the other takes over', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const committedBy = { a: 0, b: 0 };
  const oldInstance = simulate({ ownerId: 'owner-a', onDelivery: () => { committedBy.a += 1; } });
  const newInstance = simulate({ ownerId: 'owner-b', random: createSeededRandom(2), onDelivery: () => { committedBy.b += 1; } });

  oldInstance.start();
  await waitFor(() => committedBy.a >= 3);
  newInstance.start();
  await delay(INTERVAL_MS * 10);
  assert.equal(committedBy.b, 0, 'the new instance waits while the old one holds the lease');

  await oldInstance.stop(); // graceful shutdown releases the lease
  await waitFor(() => committedBy.b >= 5);
  await newInstance.stop();

  const balls = await storedBalls();
  assert.deepEqual(seqs(balls), range(1, balls.length));
  assert.equal(balls.length, committedBy.a + committedBy.b);
  const lease = await SimulatorLease.collection.findOne({ _id: MATCH_ID });
  assert.equal(lease.token, 2);
});

test('after a crash, a standby process takes over once the lease expires', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  // A "crashed" holder: it took a 300 ms lease and then never renewed or released it.
  const crashedFence = await acquireLease(MATCH_ID, 'crashed-process', 300);
  const takenOverAt = { time: null };
  const startedAt = Date.now();
  const standby = simulate({ ownerId: 'owner-b', onDelivery: () => { takenOverAt.time ??= Date.now(); } });

  standby.start();
  await waitFor(() => takenOverAt.time !== null);
  await standby.stop();

  assert.ok(takenOverAt.time - startedAt >= 250, 'no takeover before the lease expired');
  await assert.rejects(recordDelivery(MATCH_ID, { batterRuns: 1 }, { fence: crashedFence }), LeaseLostError);
});

test('a stale simulator goes to standby and commits nothing after losing its lease', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const logger = createLogger();
  const stale = simulate({ logger });
  stale.start();
  await waitFor(async () => (await Ball.countDocuments()) >= 3);

  // The process "freezes": its lease expires and another process takes over.
  await SimulatorLease.collection.updateOne({ _id: MATCH_ID }, { $set: { expiresAt: new Date(0) } });
  const fenceOfOther = await acquireLease(MATCH_ID, 'other-process');
  await waitFor(() => logger.lines.some((line) => line.includes('lost the lease')));
  const countAfterLoss = await Ball.countDocuments();
  await delay(INTERVAL_MS * 10);

  assert.equal(await Ball.countDocuments(), countAfterLoss);
  assert.ok(logger.lines.some((line) => line.includes('another process holds the lease')));
  await stale.stop();
  const lease = await SimulatorLease.collection.findOne({ _id: MATCH_ID });
  assert.equal(lease.token, fenceOfOther.token, 'stopping the stale simulator left the new lease alone');
});

// The outage is a failing write inside the delivery transaction, after the
// lease check and the seq increment. The client stays connected, so the
// transaction aborts cleanly and the test does not depend on how MongoDB
// cleans up after a dropped connection.
test('database failures are logged once and the loop recovers without gaps', async (t) => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const SUCCESSFUL_BEFORE_OUTAGE = 3;
  const FAILED_ATTEMPTS = 3;
  const originalCreate = Ball.create.bind(Ball);
  const failedSeqs = [];
  let calls = 0;
  t.mock.method(Ball, 'create', async (docs, ...rest) => {
    calls += 1;
    if (calls > SUCCESSFUL_BEFORE_OUTAGE && calls <= SUCCESSFUL_BEFORE_OUTAGE + FAILED_ATTEMPTS) {
      failedSeqs.push(docs[0].seq);
      throw new Error('simulated database outage');
    }
    return originalCreate(docs, ...rest);
  });
  const logger = createLogger();
  const simulator = simulate({ logger });

  simulator.start();
  await waitFor(() => failedSeqs.length === FAILED_ATTEMPTS);
  assert.equal(simulator.isRunning(), true, 'the loop keeps running during the outage');
  assert.equal(await Ball.countDocuments(), SUCCESSFUL_BEFORE_OUTAGE);
  assert.equal((await findMatchByPublicId(MATCH_ID)).lastSeq, SUCCESSFUL_BEFORE_OUTAGE, 'failed attempts rolled back their seq');

  await waitFor(async () => (await Ball.countDocuments()) >= SUCCESSFUL_BEFORE_OUTAGE + 3);
  await simulator.stop();

  // Every failed attempt was a retry of the same next ball.
  assert.deepEqual(failedSeqs, [4, 4, 4]);
  const errors = logger.lines.filter((line) => line.startsWith('error'));
  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes('tick failed') && errors[0].includes('simulated database outage'));
  assert.equal(logger.lines.filter((line) => line.includes('recovered')).length, 1);

  const balls = await storedBalls();
  assert.deepEqual(seqs(balls), range(1, balls.length));
  assert.equal(new Set(seqs(balls)).size, balls.length, 'no duplicate balls');
  assert.equal((await findMatchByPublicId(MATCH_ID)).lastSeq, balls.length);
  await assertScoreboardMatchesBalls();
});

test('onDelivery runs after the commit, and a failing hook does not stop the loop', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const seenInDatabase = [];
  const logger = createLogger();
  const simulator = simulate({
    logger,
    onDelivery: async ({ ball }) => {
      seenInDatabase.push(Boolean(await Ball.exists({ seq: ball.seq })));
      throw new Error('broadcast failed');
    },
  });

  simulator.start();
  await waitFor(() => seenInDatabase.length >= 5);
  await simulator.stop();

  assert.ok(seenInDatabase.every(Boolean), 'every ball was already committed when the hook ran');
  assert.ok(logger.lines.some((line) => line.includes('onDelivery failed')));
});

test('balls are recorded about one interval apart', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  const intervalMs = 100;
  const simulator = simulate({ intervalMs });

  simulator.start();
  await waitFor(async () => (await Ball.countDocuments()) >= 8);
  await simulator.stop();

  const times = (await storedBalls()).map((ball) => ball.createdAt.getTime());
  const gaps = times.slice(1).map((time, index) => time - times[index]);
  for (const gap of gaps.slice(1)) {
    assert.ok(gap >= intervalMs * 0.6 && gap <= intervalMs * 1.8, `gap ${gap} ms`);
  }
});
