// HTTP integration tests for the public match endpoints. The real Express app
// runs on a random port against an in-memory replica set, and balls are
// recorded through the real recordDelivery transaction.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { createApp } from '../src/app.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { createMatch, ensureDemoMatch, startMatch, recordDelivery } from '../src/services/matchService.js';

const MATCH_KEYS = [
  'completedAt', 'currentInnings', 'cycle', 'id', 'innings', 'lastSeq', 'oversPerInnings',
  'requiredRunRate', 'result', 'startedAt', 'status', 'target', 'teamA', 'teamB',
];
const INNINGS_KEYS = ['battingTeam', 'bowlingTeam', 'extras', 'isComplete', 'overs', 'runRate', 'runs', 'wickets'];
const BALL_KEYS = [
  'ballInOver', 'batter', 'batterRuns', 'bowler', 'createdAt', 'cycle', 'extraRuns', 'extraType', 'innings',
  'isLegal', 'matchId', 'over', 'scoreAfter', 'seq', 'totalRuns', 'wicket',
];

const DOT = {};
const FOUR = { batterRuns: 4 };
const SINGLE = { batterRuns: 1 };

let httpServer;
let baseUrl;

before(async () => {
  // Same setting as production (config/database.js): fail fast when disconnected.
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
  if (mongoose.connection.readyState === 1) {
    await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
  }
});

async function getJson(path) {
  const response = await fetch(`${baseUrl}${path}`);
  return { status: response.status, body: await response.json() };
}

async function createLiveMatch(publicId = 'test-match', overrides = {}) {
  await createMatch({ publicId, teamA: 'Mumbai', teamB: 'Chennai', ...overrides });
  await startMatch(publicId);
  return publicId;
}

async function bowlSequence(publicId, deliveries) {
  for (const delivery of deliveries) {
    await recordDelivery(publicId, delivery);
  }
}

function repeat(delivery, times) {
  return Array.from({ length: times }, () => delivery);
}

function seqsOf(balls) {
  return balls.map((ball) => ball.seq);
}

function range(from, to) {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

test('GET /api/matches returns { matches: [] } when there are no matches', async () => {
  const { status, body } = await getJson('/api/matches');

  assert.equal(status, 200);
  assert.deepEqual(body, { matches: [] });
});

test('GET /api/matches exposes the public ID as id and hides internal fields', async () => {
  await ensureDemoMatch();

  const { status, body } = await getJson('/api/matches');

  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body), ['matches']);
  assert.equal(body.matches.length, 1);

  const [demo] = body.matches;
  assert.deepEqual(Object.keys(demo).sort(), MATCH_KEYS);
  assert.equal(demo.id, 'demo');
  assert.equal(demo.teamA, 'Mumbai Mavericks');
  assert.equal(demo.teamB, 'Chennai Chargers');
  assert.equal(demo.status, 'scheduled');
  assert.equal(demo.lastSeq, 0);
  assert.deepEqual(demo.innings, []);
  assert.equal(demo.target, null);
  assert.equal(demo.requiredRunRate, null);
});

test('GET /api/matches includes calculated overs, run rates, target and required run rate', async () => {
  const publicId = await createLiveMatch('short-match', { oversPerInnings: 2 });

  await bowlSequence(publicId, [FOUR, FOUR, SINGLE, DOT, { batterRuns: 6 }, { batterRuns: 2 }]);
  let [match] = (await getJson('/api/matches')).body.matches;

  assert.equal(match.currentInnings, 1);
  assert.deepEqual(Object.keys(match.innings[0]).sort(), INNINGS_KEYS);
  assert.equal(match.innings[0].runs, 17);
  assert.equal(match.innings[0].overs, '1.0');
  assert.equal(match.innings[0].runRate, 17);
  assert.equal(match.target, null);
  assert.equal(match.requiredRunRate, null);

  await bowlSequence(publicId, [...repeat(DOT, 6), FOUR]);
  [match] = (await getJson('/api/matches')).body.matches;

  assert.equal(match.currentInnings, 2);
  assert.equal(match.innings[0].overs, '2.0');
  assert.equal(match.innings[0].runRate, 8.5);
  assert.equal(match.innings[0].isComplete, true);
  assert.equal(match.innings[1].battingTeam, 'Chennai');
  assert.equal(match.innings[1].overs, '0.1');
  assert.equal(match.innings[1].runRate, 24);
  assert.equal(match.target, 18);
  assert.equal(match.requiredRunRate, 7.64); // 14 runs needed off 11 balls
  assert.equal(match.lastSeq, 13);
});

test('GET /api/matches lists live, then scheduled, then completed matches, newest first', async () => {
  const matchesByAge = [
    { publicId: 'old-done', status: 'completed' },
    { publicId: 'old-planned', status: 'scheduled' },
    { publicId: 'the-live-one', status: 'live' },
    { publicId: 'new-planned', status: 'scheduled' },
    { publicId: 'new-done', status: 'completed' },
  ];

  for (const [index, { publicId, status }] of matchesByAge.entries()) {
    await createMatch({ publicId, teamA: 'Mumbai', teamB: 'Chennai' });
    // Raw driver update: Mongoose treats createdAt as immutable.
    await Match.collection.updateOne(
      { publicId },
      { $set: { status, createdAt: new Date(Date.UTC(2026, 0, index + 1)) } }
    );
  }

  const { body } = await getJson('/api/matches');

  assert.deepEqual(
    body.matches.map((match) => match.id),
    ['the-live-one', 'new-planned', 'old-planned', 'new-done', 'old-done']
  );
});

test('GET /api/matches/demo/balls returns an empty page for the demo match before any delivery', async () => {
  await ensureDemoMatch();

  const { status, body } = await getJson('/api/matches/demo/balls');

  assert.equal(status, 200);
  assert.deepEqual(body, { balls: [], nextSince: 0, hasMore: false });
});

test('the match ID in the path is case-insensitive', async () => {
  await ensureDemoMatch();
  await startMatch('demo');
  await bowlSequence('demo', [FOUR, SINGLE]);

  const { status, body } = await getJson('/api/matches/DEMO/balls');

  assert.equal(status, 200);
  assert.deepEqual(seqsOf(body.balls), [1, 2]);
  assert.ok(body.balls.every((ball) => ball.matchId === 'demo'));
});

test('without since or limit, the first page holds every stored ball when there are fewer than 500', async () => {
  const publicId = await createLiveMatch();
  await bowlSequence(publicId, repeat(SINGLE, 12));

  const { status, body } = await getJson(`/api/matches/${publicId}/balls`);

  assert.equal(status, 200);
  assert.deepEqual(seqsOf(body.balls), range(1, 12));
  assert.equal(body.nextSince, 12);
  assert.equal(body.hasMore, false);
});

test('since=0 returns the same balls as omitting since', async () => {
  const publicId = await createLiveMatch();
  await bowlSequence(publicId, repeat(SINGLE, 5));

  const withoutSince = await getJson(`/api/matches/${publicId}/balls`);
  const withZero = await getJson(`/api/matches/${publicId}/balls?since=0`);

  assert.equal(withZero.status, 200);
  assert.deepEqual(withZero.body, withoutSince.body);
  assert.deepEqual(seqsOf(withZero.body.balls), range(1, 5));
});

test('since=10 returns only balls with seq greater than 10', async () => {
  const publicId = await createLiveMatch();
  await bowlSequence(publicId, repeat(SINGLE, 15));

  const { status, body } = await getJson(`/api/matches/${publicId}/balls?since=10`);

  assert.equal(status, 200);
  assert.deepEqual(seqsOf(body.balls), [11, 12, 13, 14, 15]);
});

test('balls are returned in strictly ascending seq order with no gaps', async () => {
  const publicId = await createLiveMatch();
  await bowlSequence(publicId, [
    FOUR, { extraType: 'wide' }, DOT, { extraType: 'noBall', batterRuns: 2 }, { extraType: 'bye', extraRuns: 2 },
    SINGLE, { wicket: { kind: 'bowled' } }, DOT, { extraType: 'legBye' }, FOUR, DOT, SINGLE,
  ]);

  const { body } = await getJson(`/api/matches/${publicId}/balls?since=3`);
  const seqs = seqsOf(body.balls);

  assert.deepEqual(seqs, range(4, 12));
  for (let index = 1; index < seqs.length; index += 1) {
    assert.equal(seqs[index], seqs[index - 1] + 1);
  }
});

test('since at or beyond the last seq returns an empty list', async () => {
  const publicId = await createLiveMatch();
  await bowlSequence(publicId, repeat(SINGLE, 4));

  const atLastSeq = await getJson(`/api/matches/${publicId}/balls?since=4`);
  const beyondLastSeq = await getJson(`/api/matches/${publicId}/balls?since=500`);

  assert.equal(atLastSeq.status, 200);
  assert.deepEqual(atLastSeq.body, { balls: [], nextSince: 4, hasMore: false });
  assert.equal(beyondLastSeq.status, 200);
  assert.deepEqual(beyondLastSeq.body, { balls: [], nextSince: 500, hasMore: false });
});

test('each ball has the public matchId and no internal MongoDB fields', async () => {
  const publicId = await createLiveMatch();
  await recordDelivery(publicId, {
    wicket: { kind: 'bowled', playerOut: 'A. Batter' },
    batter: 'A. Batter',
    bowler: 'B. Bowler',
  });

  const { body } = await getJson(`/api/matches/${publicId}/balls`);
  const [ball] = body.balls;

  assert.deepEqual(Object.keys(ball).sort(), BALL_KEYS);
  assert.deepEqual(
    { ...ball, createdAt: undefined },
    {
      matchId: publicId,
      seq: 1,
      cycle: 1,
      innings: 1,
      over: 0,
      ballInOver: 1,
      batterRuns: 0,
      extraType: 'none',
      extraRuns: 0,
      totalRuns: 0,
      isLegal: true,
      wicket: { kind: 'bowled', playerOut: 'A. Batter' },
      batter: 'A. Batter',
      bowler: 'B. Bowler',
      scoreAfter: { runs: 0, wickets: 1, legalBalls: 1 },
      createdAt: undefined,
    }
  );
  assert.ok(!Number.isNaN(Date.parse(ball.createdAt)));
});

test('a malformed percent-encoded match ID returns 400, not 500', async (t) => {
  const loggedErrors = t.mock.method(console, 'error', () => {});

  const { status, body } = await getJson('/api/matches/%E0%A4%A/balls');

  assert.equal(status, 400);
  assert.deepEqual(body, { error: 'Invalid URL encoding' });
  assert.equal(loggedErrors.mock.callCount(), 0);
});

test('an unknown match ID returns 404', async () => {
  const { status, body } = await getJson('/api/matches/no-such-match/balls');

  assert.equal(status, 404);
  assert.deepEqual(body, { error: 'Match not found' });
});

test('an invalid since value returns 400 and never reaches the ball query', async (t) => {
  await createLiveMatch();
  const ballQueries = t.mock.method(Ball, 'find');
  const invalidQueries = [
    'since=-1', 'since=1.5', 'since=abc', 'since=', 'since=1e3', 'since=%201', 'since=1&since=2',
    'since=9007199254740992', // Number.MAX_SAFE_INTEGER + 1
    'since=123456789012345678901234567890',
  ];

  for (const query of invalidQueries) {
    const { status, body } = await getJson(`/api/matches/test-match/balls?${query}`);
    assert.equal(status, 400, `expected 400 for ?${query}`);
    assert.deepEqual(body, {
      error: 'Validation failed',
      details: ['since must be a whole number of 0 or more'],
    });
  }
  assert.equal(ballQueries.mock.callCount(), 0);
});

test('the largest safe integer is a valid since value', async () => {
  const publicId = await createLiveMatch();
  await recordDelivery(publicId, SINGLE);

  const { status, body } = await getJson(`/api/matches/${publicId}/balls?since=9007199254740991`);

  assert.equal(status, 200);
  assert.deepEqual(body, { balls: [], nextSince: 9007199254740991, hasMore: false });
});

test('a query operator such as since[$gt] is not treated as since', async () => {
  const publicId = await createLiveMatch();
  await bowlSequence(publicId, repeat(SINGLE, 3));

  const { status, body } = await getJson(`/api/matches/${publicId}/balls?since%5B%24gt%5D=2`);

  assert.equal(status, 200);
  assert.deepEqual(seqsOf(body.balls), [1, 2, 3]);
});

test('balls from another match are never returned', async () => {
  await createLiveMatch('match-one');
  await createLiveMatch('match-two', { teamA: 'Delhi', teamB: 'Kolkata' });
  for (let round = 0; round < 5; round += 1) {
    await recordDelivery('match-one', SINGLE);
    await recordDelivery('match-two', FOUR);
  }

  const matchOne = await getJson('/api/matches/match-one/balls');
  const matchTwo = await getJson('/api/matches/match-two/balls?since=2');

  assert.deepEqual(seqsOf(matchOne.body.balls), range(1, 5));
  assert.ok(matchOne.body.balls.every((ball) => ball.matchId === 'match-one' && ball.totalRuns === 1));
  assert.deepEqual(seqsOf(matchTwo.body.balls), [3, 4, 5]);
  assert.ok(matchTwo.body.balls.every((ball) => ball.matchId === 'match-two' && ball.totalRuns === 4));
});

test('ball history continues across a demo cycle boundary without gaps', async () => {
  const publicId = await createLiveMatch('one-over', { oversPerInnings: 1 });
  await bowlSequence(publicId, [...repeat(DOT, 6), FOUR]); // cycle 1: seq 1-7, chasing side wins
  await startMatch(publicId);
  await bowlSequence(publicId, repeat(DOT, 3)); // cycle 2: seq 8-10

  const { body } = await getJson(`/api/matches/${publicId}/balls?since=5`);

  assert.deepEqual(seqsOf(body.balls), range(6, 10));
  assert.deepEqual(body.balls.map((ball) => ball.cycle), [1, 1, 2, 2, 2]);
  assert.deepEqual(body.balls.map((ball) => ball.innings), [1, 2, 1, 1, 1]);
});

// Runs last: it closes the database connection for the rest of this file.
test('database errors return 500 without internal details', async (t) => {
  await createLiveMatch();
  await mongoose.disconnect();
  const loggedErrors = t.mock.method(console, 'error', () => {});

  const list = await getJson('/api/matches');
  const balls = await getJson('/api/matches/test-match/balls');

  assert.equal(list.status, 500);
  assert.deepEqual(list.body, { error: 'Internal server error' });
  assert.equal(balls.status, 500);
  assert.deepEqual(balls.body, { error: 'Internal server error' });
  // The real error is logged on the server only.
  assert.equal(loggedErrors.mock.callCount(), 2);
});
