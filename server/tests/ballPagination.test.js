// Cursor pagination of GET /api/matches/:id/balls?since=&limit=: page sizes,
// the nextSince / hasMore contract, validation, deliveries committed while a
// client is paging, and proof that MongoDB reads one bounded, index-ordered
// page instead of the whole history.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { createApp } from '../src/app.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { createMatch, startMatch, recordDelivery } from '../src/services/matchService.js';

const BALL_KEYS = [
  'ballInOver', 'batter', 'batterRuns', 'bowler', 'createdAt', 'cycle', 'extraRuns', 'extraType', 'innings',
  'isLegal', 'matchId', 'over', 'scoreAfter', 'seq', 'totalRuns', 'wicket',
];
const LIMIT_ERROR = 'limit must be a whole number from 1 to 500';
const SINCE_ERROR = 'since must be a whole number of 0 or more';
// A wide never ends an innings, so any number of them can be recorded.
const WIDE = { extraType: 'wide', extraRuns: 1, batter: 'A. Batter', bowler: 'B. Bowler' };

let httpServer;
let baseUrl;
let matchCounter = 0;

before(async () => {
  mongoose.set('bufferCommands', false);
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init()]);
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
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
});

async function getJson(path) {
  const response = await fetch(`${baseUrl}${path}`);
  return { status: response.status, body: await response.json() };
}

async function newMatch(options = {}) {
  matchCounter += 1;
  const publicId = `paging-${matchCounter}`;
  await createMatch({ publicId, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', ...options });
  return publicId;
}

// Stores `count` balls (seq 1..count) directly, for read-only paging tests
// that need large histories. Real deliveries are used wherever writes matter.
async function seedBalls(publicId, count) {
  const match = await Match.findOne({ publicId });
  const balls = Array.from({ length: count }, (_, index) => ({
    match: match._id,
    seq: index + 1,
    cycle: 1,
    innings: 1,
    over: 0,
    ballInOver: 1,
    extraType: 'wide',
    extraRuns: 1,
    totalRuns: 1,
    isLegal: false,
    batter: 'A. Batter',
    bowler: 'B. Bowler',
    scoreAfter: { runs: index + 1, wickets: 0, legalBalls: 0 },
  }));
  for (let start = 0; start < balls.length; start += 1000) {
    await Ball.insertMany(balls.slice(start, start + 1000));
  }
  await Match.updateOne({ _id: match._id }, { $set: { lastSeq: count } });
}

// Follows nextSince while hasMore is true; returns every page.
async function readAllPages(publicId, { since = 0, limit } = {}) {
  const pages = [];
  let cursor = since;
  for (;;) {
    const query = limit === undefined ? `since=${cursor}` : `since=${cursor}&limit=${limit}`;
    const { status, body } = await getJson(`/api/matches/${publicId}/balls?${query}`);
    assert.equal(status, 200);
    pages.push(body);
    cursor = body.nextSince;
    if (!body.hasMore) return pages;
  }
}

const seqsOf = (balls) => balls.map((ball) => ball.seq);
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

function assertContiguous(seqs, from, to) {
  assert.equal(new Set(seqs).size, seqs.length, 'no duplicate seqs');
  assert.deepEqual(seqs, range(from, to), 'every seq exactly once, in order');
}

test('empty history: an empty page that keeps since', async () => {
  const publicId = await newMatch();
  assert.deepEqual((await getJson(`/api/matches/${publicId}/balls`)).body, { balls: [], nextSince: 0, hasMore: false });
  assert.deepEqual((await getJson(`/api/matches/${publicId}/balls?since=7`)).body, { balls: [], nextSince: 7, hasMore: false });
});

test('fewer than one page: every ball, nextSince is the last seq, no more pages', async () => {
  const publicId = await newMatch();
  await seedBalls(publicId, 37);
  const { status, body } = await getJson(`/api/matches/${publicId}/balls`);
  assert.equal(status, 200);
  assertContiguous(seqsOf(body.balls), 1, 37);
  assert.equal(body.nextSince, 37);
  assert.equal(body.hasMore, false);
});

test('exactly 500 balls: one full page and hasMore is false', async () => {
  const publicId = await newMatch();
  await seedBalls(publicId, 500);
  const { body } = await getJson(`/api/matches/${publicId}/balls`);
  assert.equal(body.balls.length, 500);
  assert.equal(body.nextSince, 500);
  assert.equal(body.hasMore, false);
});

test('501 balls: a full page with hasMore, then the last ball', async () => {
  const publicId = await newMatch();
  await seedBalls(publicId, 501);
  const first = await getJson(`/api/matches/${publicId}/balls`);
  assert.equal(first.body.balls.length, 500);
  assert.equal(first.body.nextSince, 500);
  assert.equal(first.body.hasMore, true);
  const second = await getJson(`/api/matches/${publicId}/balls?since=${first.body.nextSince}`);
  assert.deepEqual(seqsOf(second.body.balls), [501]);
  assert.equal(second.body.nextSince, 501);
  assert.equal(second.body.hasMore, false);
});

test('1,234 balls with limit=100: 13 pages, every seq exactly once', async () => {
  const publicId = await newMatch();
  await seedBalls(publicId, 1234);
  const pages = await readAllPages(publicId, { limit: 100 });
  assert.equal(pages.length, 13);
  assert.deepEqual(pages.map((page) => page.balls.length), [...Array(12).fill(100), 34]);
  assert.deepEqual(pages.map((page) => page.hasMore), [...Array(12).fill(true), false]);
  assert.deepEqual(pages.map((page) => page.nextSince), [...range(1, 12).map((n) => n * 100), 1234]);
  assertContiguous(pages.flatMap((page) => seqsOf(page.balls)), 1, 1234);
});

test('the default limit is 500, the maximum 500 is accepted, and limit=1 pages one ball at a time', async () => {
  const publicId = await newMatch();
  await seedBalls(publicId, 600);
  const byDefault = await getJson(`/api/matches/${publicId}/balls`);
  assert.equal(byDefault.body.balls.length, 500);
  const atMaximum = await getJson(`/api/matches/${publicId}/balls?limit=500`);
  assert.equal(atMaximum.status, 200);
  assert.deepEqual(atMaximum.body, byDefault.body);

  const pages = await readAllPages(publicId, { since: 595, limit: 1 });
  assert.deepEqual(pages.map((page) => seqsOf(page.balls)), [[596], [597], [598], [599], [600]]);
  assert.deepEqual(pages.map((page) => page.hasMore), [true, true, true, true, false]);
});

test('invalid limit values are 400 and never reach the ball query', async (t) => {
  const publicId = await newMatch();
  const ballQueries = t.mock.method(Ball, 'find');
  for (const query of ['limit=0', 'limit=501', 'limit=-1', 'limit=1.5', 'limit=abc', 'limit=', 'limit=1e3', 'limit=%201', 'limit=10&limit=20', 'limit=99999999999999999999']) {
    const { status, body } = await getJson(`/api/matches/${publicId}/balls?${query}`);
    assert.equal(status, 400, query);
    assert.deepEqual(body, { error: 'Validation failed', details: [LIMIT_ERROR] }, query);
  }
  assert.equal(ballQueries.mock.callCount(), 0);
});

test('invalid since values keep their existing 400 response', async () => {
  const publicId = await newMatch();
  for (const query of ['since=-1', 'since=1.5', 'since=abc', 'since=', 'since=1e3', 'since=1&since=2', 'since=9007199254740992']) {
    const { status, body } = await getJson(`/api/matches/${publicId}/balls?${query}&limit=10`);
    assert.equal(status, 400, query);
    assert.deepEqual(body, { error: 'Validation failed', details: [SINCE_ERROR] }, query);
  }
});

test('both parameters invalid: both problems are listed, even for an unknown match', async () => {
  const { status, body } = await getJson('/api/matches/no-such-match/balls?since=-1&limit=0');
  assert.equal(status, 400);
  assert.deepEqual(body, { error: 'Validation failed', details: [SINCE_ERROR, LIMIT_ERROR] });
});

test('an unknown match with valid parameters is 404', async () => {
  const { status, body } = await getJson('/api/matches/no-such-match/balls?since=0&limit=10');
  assert.equal(status, 404);
  assert.deepEqual(body, { error: 'Match not found' });
});

test('query operators are not treated as values', async () => {
  const publicId = await newMatch();
  await seedBalls(publicId, 3);
  const operatorLimit = await getJson(`/api/matches/${publicId}/balls?limit%5B%24gt%5D=1`);
  assert.equal(operatorLimit.status, 200);
  assert.equal(operatorLimit.body.balls.length, 3, 'limit[$gt] is ignored, so the default limit applies');
  const operatorSince = await getJson(`/api/matches/${publicId}/balls?since%5B%24gt%5D=2&limit=2`);
  assert.deepEqual(seqsOf(operatorSince.body.balls), [1, 2]);
});

test('deliveries recorded between page requests are picked up by the next page', async () => {
  const publicId = await newMatch();
  await startMatch(publicId);
  for (let index = 0; index < 120; index += 1) await recordDelivery(publicId, WIDE);

  const first = await getJson(`/api/matches/${publicId}/balls?limit=50`);
  assertContiguous(seqsOf(first.body.balls), 1, 50);
  for (let index = 0; index < 30; index += 1) await recordDelivery(publicId, WIDE);

  const rest = await readAllPages(publicId, { since: first.body.nextSince, limit: 50 });
  assertContiguous([...seqsOf(first.body.balls), ...rest.flatMap((page) => seqsOf(page.balls))], 1, 150);
});

// The timeout is only a safety net against a hang; a normal run takes a few seconds.
test('a client paging while deliveries are committed concurrently gets every seq exactly once', { timeout: 120000 }, async () => {
  const publicId = await newMatch();
  await startMatch(publicId);
  for (let index = 0; index < 40; index += 1) await recordDelivery(publicId, WIDE);

  // The writer records 200 more deliveries, one transaction after another,
  // while the reader pages through. The assertions hold for any interleaving.
  // A failed delivery is captured, so the reader stops and the test fails
  // instead of waiting forever for a writer that will never finish.
  let writerDone = false;
  let writerError = null;
  const writer = (async () => {
    for (let index = 0; index < 200; index += 1) await recordDelivery(publicId, WIDE);
    writerDone = true;
  })().catch((error) => {
    writerError = error;
  });

  const collected = [];
  let cursor = 0;
  let pagesRead = 0;
  for (;;) {
    if (writerError) break;
    const finishedBeforeRead = writerDone;
    const { status, body } = await getJson(`/api/matches/${publicId}/balls?since=${cursor}&limit=7`);
    assert.equal(status, 200);
    assert.ok(body.balls.length <= 7);
    collected.push(...seqsOf(body.balls));
    cursor = body.nextSince;
    pagesRead += 1;
    // Stop only once the writer had finished before this read and nothing is left.
    if (finishedBeforeRead && !body.hasMore) break;
  }
  await writer;
  assert.equal(writerError, null, `a delivery failed while paging: ${writerError?.message}`);

  // Nothing was left behind, whatever hasMore said along the way.
  const final = await getJson(`/api/matches/${publicId}/balls?since=${cursor}`);
  assert.deepEqual(final.body, { balls: [], nextSince: cursor, hasMore: false });
  assertContiguous(collected, 1, 240);
  assert.ok(pagesRead >= Math.ceil(240 / 7));
});

test('ball fields are unchanged', async () => {
  const publicId = await newMatch();
  await startMatch(publicId);
  await recordDelivery(publicId, { wicket: { kind: 'bowled', playerOut: 'A. Batter' }, batter: 'A. Batter', bowler: 'B. Bowler' });
  const { body } = await getJson(`/api/matches/${publicId}/balls?limit=1`);
  const [ball] = body.balls;
  assert.deepEqual(Object.keys(body).sort(), ['balls', 'hasMore', 'nextSince']);
  assert.deepEqual(Object.keys(ball).sort(), BALL_KEYS);
  assert.deepEqual({ ...ball, createdAt: undefined }, {
    matchId: publicId, seq: 1, cycle: 1, innings: 1, over: 0, ballInOver: 1, batterRuns: 0, extraType: 'none',
    extraRuns: 0, totalRuns: 0, isLegal: true, wicket: { kind: 'bowled', playerOut: 'A. Batter' },
    batter: 'A. Batter', bowler: 'B. Bowler', scoreAfter: { runs: 0, wickets: 1, legalBalls: 1 }, createdAt: undefined,
  });
});

test("another match's balls are never included", async () => {
  const first = await newMatch();
  const second = await newMatch({ teamA: 'Delhi Daredevils', teamB: 'Kolkata Knights' });
  await startMatch(first);
  await startMatch(second);
  for (let index = 0; index < 6; index += 1) {
    await recordDelivery(first, WIDE);
    await recordDelivery(second, WIDE);
  }
  const pages = await readAllPages(first, { limit: 4 });
  const balls = pages.flatMap((page) => page.balls);
  assertContiguous(seqsOf(balls), 1, 6);
  assert.ok(balls.every((ball) => ball.matchId === first));
});

test('paging continues across a demo cycle boundary', async () => {
  const publicId = await newMatch({ oversPerInnings: 1 });
  await startMatch(publicId);
  for (const delivery of [...Array(6).fill({}), { batterRuns: 4 }]) await recordDelivery(publicId, delivery); // cycle 1: seq 1-7
  await startMatch(publicId);
  for (let index = 0; index < 3; index += 1) await recordDelivery(publicId, {}); // cycle 2: seq 8-10

  const pages = await readAllPages(publicId, { since: 4, limit: 3 });
  const balls = pages.flatMap((page) => page.balls);
  assertContiguous(seqsOf(balls), 5, 10);
  assert.deepEqual(balls.map((ball) => ball.cycle), [1, 1, 1, 2, 2, 2]);
});

// Walks an explain() plan and returns every stage name, whichever plan
// format (classic or slot-based) the server uses.
function stagesOf(plan, found = []) {
  if (!plan || typeof plan !== 'object') return found;
  if (typeof plan.stage === 'string') found.push(plan);
  for (const child of [plan.inputStage, plan.queryPlan, ...(plan.inputStages ?? [])]) stagesOf(child, found);
  return found;
}

test('MongoDB reads one page of limit + 1 balls through the { match, seq } index, with no SORT stage', async (t) => {
  const publicId = await newMatch();
  await seedBalls(publicId, 1200);

  // Capture the exact query the service sends.
  const queries = [];
  const originalFind = Ball.find;
  t.mock.method(Ball, 'find', function capture(...args) {
    const query = originalFind.apply(this, args);
    queries.push(query);
    return query;
  });
  const { body } = await getJson(`/api/matches/${publicId}/balls?since=300&limit=100`);
  t.mock.restoreAll();

  assert.equal(body.balls.length, 100);
  assert.equal(queries.length, 1, 'one ball query per request');
  const [query] = queries;
  assert.deepEqual(query.getOptions().sort, { seq: 1 });
  assert.equal(query.getOptions().limit, 101, 'limit + 1 to detect the next page');

  const explained = await Ball.find(query.getFilter()).sort(query.getOptions().sort).limit(query.getOptions().limit).explain('executionStats');
  const result = Array.isArray(explained) ? explained[0] : explained;
  const stages = stagesOf(result.queryPlanner.winningPlan);
  const stageNames = stages.map((stage) => stage.stage);
  t.diagnostic(`winning plan stages: ${stageNames.join(' > ')}`);
  assert.ok(!stageNames.includes('SORT'), 'no blocking in-memory sort');
  const indexScan = stages.find((stage) => stage.stage === 'IXSCAN');
  assert.ok(indexScan, 'an index scan is used');
  assert.deepEqual(indexScan.keyPattern, { match: 1, seq: 1 });
  assert.equal(result.executionStats.nReturned, 101);
  assert.ok(result.executionStats.totalDocsExamined <= 101, `examined ${result.executionStats.totalDocsExamined} documents`);
  assert.ok(result.executionStats.totalKeysExamined <= 102, `examined ${result.executionStats.totalKeysExamined} index keys`);
});
