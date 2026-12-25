// Integration tests for the simulator lease and the fence inside the delivery
// transaction, on an in-memory replica set.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { SimulatorLease } from '../src/models/SimulatorLease.js';
import { createMatch, startMatch, recordDelivery, findMatchByPublicId } from '../src/services/matchService.js';
import { acquireLease, releaseLease, LeaseLostError, LEASE_DURATION_MS } from '../src/services/simulatorLeaseService.js';

const MATCH_ID = 'test-match';
const OWNER_A = 'process-a';
const OWNER_B = 'process-b';
const SINGLE = { batterRuns: 1 };

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), SimulatorLease.init()]);
});

after(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({}), SimulatorLease.deleteMany({})]);
});

async function createLiveMatch() {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai', teamB: 'Chennai' });
  await startMatch(MATCH_ID);
}

function readLease() {
  return SimulatorLease.collection.findOne({ _id: MATCH_ID });
}

// Asks MongoDB (whose clock the lease uses) whether the lease has expired.
async function isLeaseExpired() {
  return (await SimulatorLease.collection.countDocuments({ _id: MATCH_ID, $expr: { $lte: ['$expiresAt', '$$NOW'] } })) === 1;
}

// Moves the lease's expiry into the past through the driver, as if time had passed.
function expireLease() {
  return SimulatorLease.collection.updateOne({ _id: MATCH_ID }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
}

test('only one of several simultaneous acquisitions succeeds', async () => {
  const owners = ['p1', 'p2', 'p3', 'p4', 'p5'];
  const results = await Promise.all(owners.map((ownerId) => acquireLease(MATCH_ID, ownerId)));

  const winners = results.filter(Boolean);
  assert.equal(winners.length, 1);
  assert.equal(winners[0].token, 1);
  assert.equal(winners[0].durationMs, LEASE_DURATION_MS);

  assert.equal((await readLease()).ownerId, winners[0].ownerId);
  assert.equal(await isLeaseExpired(), false);
});

test('a valid lease cannot be taken by another process', async () => {
  await acquireLease(MATCH_ID, OWNER_A);
  const before = await readLease();

  assert.equal(await acquireLease(MATCH_ID, OWNER_B), null);
  assert.deepEqual(await readLease(), before);
});

test('tokens only increase across release, re-acquisition and takeover, and the document is kept', async () => {
  const first = await acquireLease(MATCH_ID, OWNER_A);
  assert.equal(await releaseLease(MATCH_ID, first), true);
  const second = await acquireLease(MATCH_ID, OWNER_A);
  await expireLease();
  const third = await acquireLease(MATCH_ID, OWNER_B);

  assert.deepEqual([first.token, second.token, third.token], [1, 2, 3]);
  assert.equal(await SimulatorLease.countDocuments(), 1);
});

test('releasing expires the lease at once but keeps its token', async () => {
  const fence = await acquireLease(MATCH_ID, OWNER_A);

  assert.equal(await releaseLease(MATCH_ID, fence), true);
  assert.equal(await isLeaseExpired(), true);
  assert.equal((await readLease()).token, fence.token);
  assert.equal((await acquireLease(MATCH_ID, OWNER_B)).token, fence.token + 1);
});

test('a stale holder cannot release the current holder\'s lease', async () => {
  // Token 6 already used, so manager A's acquisition gets token 7.
  await SimulatorLease.collection.insertOne({
    _id: MATCH_ID,
    ownerId: 'earlier-process',
    token: 6,
    expiresAt: new Date(Date.now() - 1000),
  });
  await createLiveMatch();

  const fenceA = await acquireLease(MATCH_ID, OWNER_A);
  assert.equal(fenceA.token, 7);
  await expireLease();
  const fenceB = await acquireLease(MATCH_ID, OWNER_B);
  assert.equal(fenceB.token, 8);
  const leaseOfB = await readLease();

  assert.equal(await releaseLease(MATCH_ID, fenceA), false);

  const leaseAfter = await readLease();
  assert.deepEqual(leaseAfter, leaseOfB);
  assert.equal(await isLeaseExpired(), false);

  await recordDelivery(MATCH_ID, SINGLE, { fence: fenceB });
  await assert.rejects(recordDelivery(MATCH_ID, SINGLE, { fence: fenceA }), LeaseLostError);
});

test('a fenced delivery renews the lease', async () => {
  await createLiveMatch();
  const fence = await acquireLease(MATCH_ID, OWNER_A);
  const before = await readLease();

  await delay(20);
  await recordDelivery(MATCH_ID, SINGLE, { fence });

  const after = await readLease();
  assert.ok(after.expiresAt > before.expiresAt);
  assert.equal(after.token, fence.token);
});

test('a stale owner\'s delivery is rejected inside the transaction and writes nothing', async () => {
  await createLiveMatch();
  const fenceA = await acquireLease(MATCH_ID, OWNER_A);
  await recordDelivery(MATCH_ID, SINGLE, { fence: fenceA });

  await expireLease();
  await acquireLease(MATCH_ID, OWNER_B);

  await assert.rejects(recordDelivery(MATCH_ID, SINGLE, { fence: fenceA }), LeaseLostError);

  const match = await findMatchByPublicId(MATCH_ID);
  assert.equal(match.lastSeq, 1);
  assert.equal(match.innings[0].runs, 1);
  assert.equal(await Ball.countDocuments(), 1);
});

test('an expired lease is rejected even if nobody has taken over', async () => {
  await createLiveMatch();
  const fence = await acquireLease(MATCH_ID, OWNER_A);
  await expireLease();

  await assert.rejects(recordDelivery(MATCH_ID, SINGLE, { fence }), LeaseLostError);
  assert.equal(await Ball.countDocuments(), 0);
});

test('a stale owner cannot start the next cycle', async () => {
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai', teamB: 'Chennai', oversPerInnings: 1 });
  const fenceA = await acquireLease(MATCH_ID, OWNER_A);
  await expireLease();
  await acquireLease(MATCH_ID, OWNER_B);

  await assert.rejects(startMatch(MATCH_ID, { fence: fenceA }), LeaseLostError);
  const match = await findMatchByPublicId(MATCH_ID);
  assert.equal(match.status, 'scheduled');
  assert.equal(match.cycle, 1);
});

test('a takeover cannot slip in while the holder\'s delivery transaction is still open', async (t) => {
  await createLiveMatch();
  const fenceA = await acquireLease(MATCH_ID, OWNER_A, 300);

  // Hold A's transaction open for 700 ms after its fence write, longer than the lease itself.
  const originalCreate = Ball.create.bind(Ball);
  t.mock.method(Ball, 'create', async (...args) => {
    await delay(700);
    return originalCreate(...args);
  });
  let deliveryCommittedAt;
  const deliveryOfA = recordDelivery(MATCH_ID, SINGLE, { fence: fenceA }).then((result) => {
    deliveryCommittedAt = Date.now();
    return result;
  });

  // By now A's committed lease has expired, but A's open transaction has written to it.
  await delay(400);
  const fenceB = await acquireLease(MATCH_ID, OWNER_B);
  const takeoverFinishedAt = Date.now();

  const { ball } = await deliveryOfA;
  t.mock.restoreAll();

  assert.ok(fenceB, 'B takes over once A has committed and the renewed lease has run out');
  assert.equal(fenceB.token, fenceA.token + 1);
  assert.ok(takeoverFinishedAt >= deliveryCommittedAt, 'the takeover waited for A\'s commit');
  assert.equal(ball.seq, 1);

  // A no longer holds the lease; B continues the sequence.
  await assert.rejects(recordDelivery(MATCH_ID, SINGLE, { fence: fenceA }), LeaseLostError);
  const { ball: ballOfB } = await recordDelivery(MATCH_ID, SINGLE, { fence: fenceB });
  assert.equal(ballOfB.seq, 2);
  assert.deepEqual(await Ball.find().sort({ seq: 1 }).distinct('seq'), [1, 2]);
});
