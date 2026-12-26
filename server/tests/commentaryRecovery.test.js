// Commentary recovery: the one local retry, the runtime sweeper, startup
// reconciliation, idempotency when they race, and shutdown.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { createFakeAi, silentLogger, createRecordingLogger } from './helpers/fakeAi.js';
import { createLiveMatch, bowl, waitFor, collectMessages, ORDINARY, FOUR } from './helpers/commentaryKit.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { Commentary } from '../src/models/Commentary.js';
import { SimulatorLease } from '../src/models/SimulatorLease.js';
import { createDeliveryEvents } from '../src/events/deliveryEvents.js';
import { createLiveMessages } from '../src/events/liveMessages.js';
import { createCommentaryService } from '../src/services/commentaryService.js';
import { claimBall } from '../src/services/commentaryStore.js';
import {
  reconcileMatchCommentary,
  reconcileAllCommentary,
  createCommentarySweeper,
  RECOVERY_GRACE_MS,
} from '../src/services/commentaryRecovery.js';
import { createSimulationManager } from '../src/simulator/simulationManager.js';
import { createSeededRandom } from '../src/simulator/deliveryGenerator.js';
import { runStartupTasks } from '../src/startupTasks.js';

let matchCounter = 0;
let matchId;
const originalCreate = Commentary.create;
const originalUpdateOne = Commentary.updateOne;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), Commentary.init(), SimulatorLease.init()]);
});
after(stopTestDatabase);

beforeEach(async () => {
  Commentary.create = originalCreate;
  Commentary.updateOne = originalUpdateOne;
  matchCounter += 1;
  matchId = `recovery-${matchCounter}`;
  await createLiveMatch(matchId, 20);
});

// Makes the next `count` commentary writes of the given kind fail.
function failNext(method, count) {
  let remaining = count;
  const original = method === 'create' ? originalCreate : originalUpdateOne;
  Commentary[method] = function failingWrite(...args) {
    if (remaining > 0) {
      remaining -= 1;
      return Promise.reject(new Error('injected commentary write failure'));
    }
    return original.apply(this, args);
  };
}

async function currentMatch(id = matchId) {
  return Match.findOne({ publicId: id });
}

async function rows(id = matchId) {
  return Commentary.find({ match: (await currentMatch(id))._id }).sort({ seq: 1 }).lean();
}

function pipeline(options = {}) {
  const ai = createFakeAi(() => ({ line: 'AI line' }));
  const liveMessages = createLiveMessages({ logger: silentLogger });
  const messages = collectMessages(liveMessages);
  const events = createDeliveryEvents({ logger: silentLogger });
  const service = createCommentaryService({ ai, liveMessages, logger: silentLogger, retryDelayMs: 50, ...options });
  events.onDelivery('commentary', service.handleDelivery);
  return { ai, liveMessages, messages, events, service };
}

test('the default grace period outlasts the slowest normal AI path', () => {
  assert.equal(RECOVERY_GRACE_MS, 20000);
});

test('a failed claim is retried once and the ball gets its line within the retry delay', async () => {
  const { events, messages, service } = pipeline();
  failNext('create', 1);
  const result = await bowl(matchId, ORDINARY);
  events.publishDelivery(result);
  await waitFor(() => messages.length === 1, 2000);
  const [row] = await rows();
  assert.equal(row.status, 'ready');
  assert.equal(row.source, 'template');
  assert.equal(row.reconciled, true);
  assert.equal(messages[0].seq, result.ball.seq);
  assert.equal(service.pendingRetries(), 0);
});

test('a failed finish (claim succeeded) is retried and finishes the pending row once', async () => {
  const { events, messages } = pipeline();
  failNext('updateOne', 1);
  const result = await bowl(matchId, ORDINARY);
  events.publishDelivery(result);
  await waitFor(() => messages.length === 1, 2000);
  assert.equal((await rows()).length, 1);
  assert.equal((await rows())[0].status, 'ready');
});

test('when the retry fails too, the sweeper writes the line after the grace period', async () => {
  const { events, messages, liveMessages } = pipeline();
  failNext('create', 3); // the claim, the retry's insert, and its fallback finish
  failNext('updateOne', 1);
  const result = await bowl(matchId, ORDINARY);
  events.publishDelivery(result);
  await delay(200);
  assert.equal((await rows()).length, 0, 'the ball has no line after the failed retry');
  Commentary.create = originalCreate;
  Commentary.updateOne = originalUpdateOne;

  const sweeper = createCommentarySweeper({ listMatchIds: () => [matchId], liveMessages, intervalMs: 50, graceMs: 200, logger: silentLogger });
  sweeper.start();
  await waitFor(() => messages.length === 1, 3000);
  await sweeper.stop();
  const [row] = await rows();
  assert.equal(row.seq, result.ball.seq);
  assert.equal(row.source, 'template');
  assert.equal(row.reconciled, true);
  assert.deepEqual(sweeper.progressFor(matchId), { cycle: 1, resolvedThrough: result.ball.seq });
});

test('the sweeper finishes a stuck pending row; the AI answering later changes nothing', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const ai = createFakeAi(async () => { await gate; return { line: 'Too late' }; });
  const liveMessages = createLiveMessages({ logger: silentLogger });
  const messages = collectMessages(liveMessages);
  const events = createDeliveryEvents({ logger: silentLogger });
  const service = createCommentaryService({ ai, liveMessages, logger: silentLogger, staleAfterMs: 60000 });
  events.onDelivery('commentary', service.handleDelivery);
  const result = await bowl(matchId, FOUR);
  events.publishDelivery(result);
  await waitFor(() => ai.calls.length === 1);

  await reconcileMatchCommentary(await currentMatch(), { liveMessages, graceMs: 0 });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].source, 'template');

  release();
  await service.drain(2000);
  assert.equal(messages.length, 1, 'the late AI finish did not publish');
  const [row] = await rows();
  assert.equal(row.source, 'template');
});

test('balls younger than the grace period are left alone', async () => {
  const liveMessages = createLiveMessages({ logger: silentLogger });
  const messages = collectMessages(liveMessages);
  const fresh = await bowl(matchId, ORDINARY); // no row at all
  await claimBall({ matchObjectId: fresh.match._id, ball: (await bowl(matchId, FOUR)).ball, notable: true }); // pending
  const result = await reconcileMatchCommentary(await currentMatch(), { liveMessages, graceMs: 60000 });
  assert.equal(result.resolved, 0);
  assert.equal(result.resolvedThrough, 0);
  assert.equal(messages.length, 0);
  assert.equal((await rows()).length, 1);
});

test('two sweepers and startup reconciliation racing write one line and one message per ball', async () => {
  const liveMessages = createLiveMessages({ logger: silentLogger });
  const messages = collectMessages(liveMessages);
  const seqs = [];
  for (let index = 0; index < 8; index += 1) seqs.push((await bowl(matchId, index % 3 ? ORDINARY : FOUR)).ball.seq);
  const pendingBall = (await Ball.findOne({ match: (await currentMatch())._id, seq: seqs[2] }).lean());
  await Commentary.create({ match: pendingBall.match, seq: pendingBall.seq, cycle: 1, status: 'pending', claimedAt: new Date() });

  const match = await currentMatch();
  await Promise.all([
    reconcileMatchCommentary(match, { liveMessages, graceMs: 0 }),
    reconcileMatchCommentary(match, { liveMessages, graceMs: 0 }),
    reconcileAllCommentary({ liveMessages, graceMs: 0, logger: silentLogger }),
  ]);
  const stored = await rows();
  assert.deepEqual(stored.map((row) => row.seq), seqs);
  assert.ok(stored.every((row) => row.status === 'ready' && row.source === 'template'));
  // reconcileAllCommentary also covers matches left behind by earlier tests.
  const ours = () => messages.filter((message) => message.matchId === matchId);
  assert.deepEqual(ours().map((message) => message.seq).sort((a, b) => a - b), seqs);

  // Running again changes nothing.
  const again = await reconcileMatchCommentary(match, { liveMessages, graceMs: 0 });
  assert.equal(again.resolved, 0);
  assert.equal(again.resolvedThrough, seqs.at(-1));
  assert.equal(ours().length, seqs.length);
});

test('reconciliation only covers the current cycle and marks innings and match ends', async () => {
  const liveMessages = createLiveMessages({ logger: silentLogger });
  const quick = `${matchId}-quick`;
  await createLiveMatch(quick, 1);
  // A whole one-over match, with no commentary at all.
  while ((await currentMatch(quick)).status === 'live') await bowl(quick, ORDINARY);
  await reconcileMatchCommentary(await currentMatch(quick), { liveMessages, graceMs: 0, maxBalls: 5 });
  await reconcileAllCommentary({ liveMessages, graceMs: 0, logger: silentLogger });
  const stored = await rows(quick);
  const balls = await Ball.find({ match: (await currentMatch(quick))._id }).sort({ seq: 1 }).lean();
  assert.deepEqual(stored.map((row) => row.seq), balls.map((ball) => ball.seq));
  const endOfFirstInnings = balls.findLastIndex((ball) => ball.innings === 1);
  assert.match(stored[endOfFirstInnings].text, /End of innings$/);
  assert.match(stored.at(-1).text, new RegExp(`${(await currentMatch(quick)).result}$`));

  // A new cycle: the old cycle's lines stay, new balls are reconciled separately.
  const { startMatch } = await import('../src/services/matchService.js');
  await startMatch(quick);
  const firstOfCycle2 = await bowl(quick, ORDINARY);
  const result = await reconcileMatchCommentary(await currentMatch(quick), { liveMessages, graceMs: 0 });
  assert.equal(result.resolved, 1);
  assert.equal(result.resolvedThrough, firstOfCycle2.ball.seq);
});

test('the sweeper works in bounded batches and continues where it stopped', async () => {
  const liveMessages = createLiveMessages({ logger: silentLogger });
  for (let index = 0; index < 25; index += 1) await bowl(matchId, ORDINARY);
  const sweeper = createCommentarySweeper({ listMatchIds: () => [matchId], liveMessages, graceMs: 0, maxBalls: 10, logger: silentLogger });
  await sweeper.sweepOnce();
  assert.equal((await rows()).length, 10);
  await sweeper.sweepOnce();
  assert.equal((await rows()).length, 20);
  await sweeper.sweepOnce();
  assert.equal((await rows()).length, 25);
  assert.equal(sweeper.progressFor(matchId).resolvedThrough, 25);
});

test('the sweeper covers only matches whose lease this process holds', async () => {
  const liveMessages = createLiveMessages({ logger: silentLogger });
  const manager = createSimulationManager({ ownerId: 'sweeper-owner', intervalMs: 50, random: createSeededRandom(3), logger: silentLogger });
  assert.deepEqual(manager.leasedMatchIds(), []);
  manager.startSimulation(matchId, { loop: false });
  await waitFor(() => manager.leasedMatchIds().includes(matchId));
  await waitFor(async () => (await Ball.countDocuments({ match: (await currentMatch())._id })) >= 3);
  const sweeper = createCommentarySweeper({ listMatchIds: manager.leasedMatchIds, liveMessages, graceMs: 0, logger: silentLogger });
  await sweeper.sweepOnce();
  await manager.shutdown();
  assert.deepEqual(manager.leasedMatchIds(), []);
  assert.ok((await rows()).length >= 3);

  const idle = createCommentarySweeper({ listMatchIds: () => [], liveMessages, graceMs: 0, logger: silentLogger });
  const before = (await rows()).length;
  await idle.sweepOnce();
  assert.equal((await rows()).length, before);
});

test('a commentary database outage never holds up ball commits; the sweeper recovers every line', async () => {
  const { events, messages, liveMessages } = pipeline();
  failNext('create', 10000);
  failNext('updateOne', 10000);
  const manager = createSimulationManager({ ownerId: 'outage', intervalMs: 20, random: createSeededRandom(8), logger: silentLogger, onDelivery: events.publishDelivery });
  manager.startSimulation(matchId, { loop: false });
  await waitFor(async () => (await Ball.countDocuments({ match: (await currentMatch())._id })) >= 40, 15000);
  await manager.shutdown();
  await events.drain(2000);

  const balls = await Ball.find({ match: (await currentMatch())._id }).sort({ seq: 1 }).lean();
  let largestGap = 0;
  for (let index = 1; index < balls.length; index += 1) largestGap = Math.max(largestGap, balls[index].createdAt - balls[index - 1].createdAt);
  assert.ok(largestGap < 1000, `largest gap between commits ${largestGap} ms`);
  assert.equal(messages.length, 0);

  Commentary.create = originalCreate;
  Commentary.updateOne = originalUpdateOne;
  const sweeper = createCommentarySweeper({ listMatchIds: () => [matchId], liveMessages, graceMs: 0, maxBalls: 100, logger: silentLogger });
  await sweeper.sweepOnce();
  assert.deepEqual((await rows()).map((row) => row.seq), balls.map((ball) => ball.seq));
  assert.equal(messages.length, balls.length);
});

test('shutdown cancels retry timers: nothing is written after it', async () => {
  const { events, service } = pipeline({ retryDelayMs: 200 });
  failNext('create', 1);
  const result = await bowl(matchId, ORDINARY);
  events.publishDelivery(result);
  await waitFor(() => service.pendingRetries() === 1);
  service.shutdown();
  assert.equal(service.pendingRetries(), 0);
  await delay(300);
  assert.equal((await rows()).length, 0);
  // Later deliveries are not retried after shutdown either.
  failNext('create', 1);
  events.publishDelivery(await bowl(matchId, ORDINARY));
  await events.drain(1000);
  assert.equal(service.pendingRetries(), 0);
});

test('the sweeper stops cleanly and runs no sweep afterwards', async () => {
  const liveMessages = createLiveMessages({ logger: silentLogger });
  let sweeps = 0;
  const sweeper = createCommentarySweeper({ listMatchIds: () => { sweeps += 1; return []; }, liveMessages, intervalMs: 20, logger: silentLogger });
  sweeper.start();
  await waitFor(() => sweeps >= 2);
  await sweeper.stop();
  const stoppedAt = sweeps;
  await delay(100);
  assert.equal(sweeps, stoppedAt);
});

test('startup order: predictions, then commentary, then the simulation; a commentary failure never blocks it', async () => {
  const order = [];
  const logger = createRecordingLogger();
  const tasks = runStartupTasks({
    reconcile: async () => {
      order.push('predictions');
      order.push('commentary');
      return { matchesChecked: 1, failures: 1 }; // the commentary part failed
    },
    startSimulation: () => order.push('simulation'),
    logger,
    retryDelayMs: 10000,
  });
  await tasks.done;
  tasks.cancel();
  assert.deepEqual(order, ['predictions', 'commentary', 'simulation']);

  // A failing match is counted; the others are still reconciled.
  const liveMessages = createLiveMessages({ logger: silentLogger });
  await bowl(matchId, ORDINARY);
  const realFind = Ball.find;
  let firstCall = true;
  Ball.find = function failOnce(...args) {
    if (firstCall) {
      firstCall = false;
      throw new Error('injected ball read failure');
    }
    return realFind.apply(this, args);
  };
  try {
    const result = await reconcileAllCommentary({ liveMessages, graceMs: 0, logger: silentLogger });
    assert.equal(result.failures, 1);
    assert.ok(result.matchesChecked > 1);
  } finally {
    Ball.find = realFind;
  }
});
