// GET /api/matches/:id/commentary?since=&limit= never moves its cursor past a
// ball whose line is not ready, so a client following nextSince gets every
// line exactly once.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { createFakeAi, silentLogger } from './helpers/fakeAi.js';
import { createLiveMatch, bowl, waitFor, ORDINARY, FOUR, WIDE } from './helpers/commentaryKit.js';

process.env.JWT_SECRET = 'test-secret-only-used-in-tests';

const { createApp } = await import('../src/app.js');
const { Match } = await import('../src/models/Match.js');
const { Ball } = await import('../src/models/Ball.js');
const { Commentary } = await import('../src/models/Commentary.js');
const { SimulatorLease } = await import('../src/models/SimulatorLease.js');
const { startMatch } = await import('../src/services/matchService.js');
const { createDeliveryEvents } = await import('../src/events/deliveryEvents.js');
const { createLiveMessages } = await import('../src/events/liveMessages.js');
const { createCommentaryService } = await import('../src/services/commentaryService.js');
const { createCommentarySweeper } = await import('../src/services/commentaryRecovery.js');
const { createSimulationManager } = await import('../src/simulator/simulationManager.js');
const { createSeededRandom } = await import('../src/simulator/deliveryGenerator.js');

let httpServer;
let baseUrl;
let matchCounter = 0;
let matchId;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), Commentary.init(), SimulatorLease.init()]);
  httpServer = http.createServer(createApp({ clientOrigins: [] }));
  await new Promise((resolve) => httpServer.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer.close(resolve));
  await stopTestDatabase();
});

beforeEach(async () => {
  matchCounter += 1;
  matchId = `pages-${matchCounter}`;
  await createLiveMatch(matchId, 20);
});

async function page(query = '', id = matchId) {
  const response = await fetch(`${baseUrl}/api/matches/${id}/commentary${query}`);
  return { status: response.status, body: await response.json() };
}

async function bowlBalls(count, delivery = ORDINARY) {
  const seqs = [];
  for (let index = 0; index < count; index += 1) seqs.push((await bowl(matchId, delivery)).ball.seq);
  return seqs;
}

async function setRow(seq, status, text = `line ${seq}`) {
  const match = await Match.findOne({ publicId: matchId });
  await Commentary.updateOne(
    { match: match._id, seq },
    { $set: { status, text: status === 'ready' ? text : null, source: status === 'ready' ? 'template' : null }, $setOnInsert: { cycle: match.cycle, claimedAt: new Date() } },
    { upsert: true }
  );
}

// Follows nextSince until a page is caught up (or a gap stops it).
async function follow(since, limit = 200) {
  const lines = [];
  let cursor = since;
  for (;;) {
    const { body } = await page(`?since=${cursor}&limit=${limit}`);
    lines.push(...body.commentary);
    cursor = body.nextSince;
    if (!body.hasMore || body.pendingSeq !== null) return { lines, cursor, last: body };
  }
}

test('the exact race: 101 ready, 102 pending, 103 ready never skips 102', async () => {
  // Seqs 1-100 already have lines; the client has them all.
  await bowlBalls(103);
  for (let seq = 1; seq <= 100; seq += 1) await setRow(seq, 'ready');
  await setRow(101, 'ready');
  await setRow(102, 'pending');
  await setRow(103, 'ready');

  const first = await page('?since=100');
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.commentary.map((line) => line.seq), [101]);
  assert.equal(first.body.nextSince, 101);
  assert.equal(first.body.pendingSeq, 102);
  assert.equal(first.body.latestSeq, 103);
  assert.equal(first.body.hasMore, true);
  assert.equal(first.body.cycle, 1);

  // 102 becomes ready later; the client continues from nextSince.
  await setRow(102, 'ready');
  const second = await page(`?since=${first.body.nextSince}`);
  assert.deepEqual(second.body.commentary.map((line) => line.seq), [102, 103]);
  assert.equal(second.body.nextSince, 103);
  assert.equal(second.body.pendingSeq, null);
  assert.equal(second.body.hasMore, false);

  const seen = [...first.body.commentary, ...second.body.commentary].map((line) => line.seq);
  assert.deepEqual(seen, [101, 102, 103]);
});

test('a ball with no row yet (just committed) stops the page the same way', async () => {
  await bowlBalls(3);
  await setRow(1, 'ready');
  await setRow(3, 'ready'); // 2 has no row at all
  const first = await page('?since=0');
  assert.deepEqual(first.body.commentary.map((line) => line.seq), [1]);
  assert.equal(first.body.pendingSeq, 2);
  await setRow(2, 'ready');
  const second = await page('?since=1');
  assert.deepEqual(second.body.commentary.map((line) => line.seq), [2, 3]);
});

test('an unresolved first ball returns no lines and keeps the cursor where it was', async () => {
  await bowlBalls(2);
  await setRow(1, 'pending');
  await setRow(2, 'ready');
  const { body } = await page('?since=0');
  assert.deepEqual(body.commentary, []);
  assert.equal(body.nextSince, 0);
  assert.equal(body.pendingSeq, 1);
  assert.equal(body.hasMore, true);
});

test('lines have only seq, text, source and createdAt; caught-up clients get an empty page', async () => {
  await bowlBalls(1);
  await setRow(1, 'ready', 'hello');
  const { body } = await page();
  assert.deepEqual(Object.keys(body.commentary[0]).sort(), ['createdAt', 'seq', 'source', 'text']);
  const caughtUp = await page('?since=1');
  assert.deepEqual(caughtUp.body.commentary, []);
  assert.equal(caughtUp.body.nextSince, 1);
  assert.equal(caughtUp.body.pendingSeq, null);
  assert.equal(caughtUp.body.hasMore, false);
});

test('450 ready lines in pages of 200: 200, 200, 50, each line once', async () => {
  // Wides never end the innings, so one innings can hold 450 balls.
  const seqs = await bowlBalls(450, WIDE);
  const match = await Match.findOne({ publicId: matchId });
  await Commentary.insertMany(seqs.map((seq) => ({ match: match._id, seq, cycle: 1, status: 'ready', text: `line ${seq}`, source: 'template', claimedAt: new Date() })));
  const sizes = [];
  const lines = [];
  let cursor = 0;
  for (;;) {
    const { body } = await page(`?since=${cursor}&limit=200`);
    sizes.push(body.commentary.length);
    lines.push(...body.commentary.map((line) => line.seq));
    cursor = body.nextSince;
    if (!body.hasMore) break;
  }
  assert.deepEqual(sizes, [200, 200, 50]);
  assert.deepEqual(lines, seqs);
});

test('a gap inside a later page stops that page just before the gap', async () => {
  const seqs = await bowlBalls(260, WIDE);
  for (const seq of seqs) if (seq !== 250) await setRow(seq, 'ready');
  const firstPage = await page('?since=0&limit=200');
  assert.equal(firstPage.body.commentary.length, 200);
  assert.equal(firstPage.body.pendingSeq, null);
  const secondPage = await page(`?since=${firstPage.body.nextSince}&limit=200`);
  assert.equal(secondPage.body.commentary.at(-1).seq, 249);
  assert.equal(secondPage.body.nextSince, 249);
  assert.equal(secondPage.body.pendingSeq, 250);
});

test('a since from an earlier cycle starts at the current cycle and is never stuck on old balls', async () => {
  const quick = `${matchId}-cycles`;
  await createLiveMatch(quick, 1);
  while ((await Match.findOne({ publicId: quick })).status === 'live') await bowl(quick, ORDINARY);
  await startMatch(quick); // cycle 2; the old cycle has no commentary rows at all
  const match = await Match.findOne({ publicId: quick });
  const cycleStart = match.lastSeq + 1;
  const first = (await bowl(quick, ORDINARY)).ball.seq;
  assert.equal(first, cycleStart);
  await Commentary.create({ match: match._id, seq: first, cycle: 2, status: 'ready', text: 'cycle 2', source: 'template', claimedAt: new Date() });

  const { body } = await page('?since=0', quick);
  assert.equal(body.cycle, 2);
  assert.deepEqual(body.commentary.map((line) => line.seq), [first]);
  assert.equal(body.pendingSeq, null);
});

test('since and limit are validated; unknown matches are 404', async () => {
  for (const query of ['?since=-1', '?since=abc', '?since=1.5', '?limit=0', '?limit=501', '?limit=x', '?since=1&since=2']) {
    assert.equal((await page(query)).status, 400, query);
  }
  assert.equal((await page('?since=99')).status, 400, 'since past the latest seq');
  assert.equal((await page('', 'no-such-match')).status, 404);
  assert.equal((await page('?limit=500')).status, 200);
});

test('concurrent ball and commentary writes: a client polling every 20 ms ends with every seq once, in order', async () => {
  const events = createDeliveryEvents({ logger: silentLogger });
  const liveMessages = createLiveMessages({ logger: silentLogger });
  // A slow AI for notable balls, so lines finish out of order.
  const ai = createFakeAi(async () => { await delay(150); return { line: 'Notable!' }; });
  const service = createCommentaryService({ ai, liveMessages, logger: silentLogger });
  events.onDelivery('commentary', service.handleDelivery);
  const manager = createSimulationManager({ ownerId: 'pager', intervalMs: 20, random: createSeededRandom(11), logger: silentLogger, onDelivery: events.publishDelivery });
  manager.startSimulation(matchId, { loop: false });

  const collected = [];
  let cursor = 0;
  let sawGap = false;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const { body } = await page(`?since=${cursor}&limit=50`);
    collected.push(...body.commentary.map((line) => line.seq));
    if (body.pendingSeq !== null) sawGap = true;
    cursor = body.nextSince;
    const finished = (await Match.findOne({ publicId: matchId })).status === 'completed';
    if (finished && !body.hasMore && cursor === body.latestSeq) break;
    if (collected.length >= 120) break;
    await delay(20);
  }
  await manager.shutdown();
  await events.drain(2000);
  await service.drain(2000);
  // Finish the last lines, then read the rest.
  const sweeper = createCommentarySweeper({ listMatchIds: () => [matchId], liveMessages, graceMs: 0, logger: silentLogger });
  await sweeper.sweepOnce();
  const rest = await follow(cursor, 500);
  collected.push(...rest.lines.map((line) => line.seq));

  const balls = await Ball.find({ match: (await Match.findOne({ publicId: matchId }))._id }).sort({ seq: 1 }).lean();
  assert.deepEqual(collected, balls.map((ball) => ball.seq));
  assert.ok(sawGap, 'the client did meet unresolved balls while polling');
});

test('the sweeper resolves a stuck ball, after which paging continues past it', async () => {
  await bowlBalls(2, FOUR);
  await setRow(1, 'ready');
  await setRow(2, 'pending');
  await Commentary.updateOne({ seq: 2, match: (await Match.findOne({ publicId: matchId }))._id }, { $set: { claimedAt: new Date(Date.now() - 60000) } });
  await waitFor(async () => (await page('?since=1')).body.pendingSeq === 2);
  const sweeper = createCommentarySweeper({ listMatchIds: () => [matchId], liveMessages: createLiveMessages({ logger: silentLogger }), logger: silentLogger });
  await sweeper.sweepOnce();
  const { body } = await page('?since=1');
  assert.deepEqual(body.commentary.map((line) => line.seq), [2]);
  assert.equal(body.commentary[0].source, 'template');
});
