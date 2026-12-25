// Integration tests: match service on a real (in-memory) replica set, so the
// transactions behave as they do on MongoDB Atlas.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match, PUBLIC_ID_PATTERN } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import {
  createMatch,
  findMatchByPublicId,
  ensureDemoMatch,
  startMatch,
  recordDelivery,
} from '../src/services/matchService.js';

let databaseUri;

before(async () => {
  databaseUri = await startTestDatabase();
  await Promise.all([Match.init(), Ball.init()]);
});

after(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
});

async function createLiveMatch(overrides = {}) {
  const match = await createMatch({ publicId: 'test-match', teamA: 'Mumbai', teamB: 'Chennai', ...overrides });
  await startMatch(match.publicId);
  return match.publicId;
}

async function bowlSequence(publicId, deliveries) {
  let lastResult;
  for (const delivery of deliveries) {
    lastResult = await recordDelivery(publicId, delivery);
  }
  return lastResult;
}

const DOT = {};
const FOUR = { batterRuns: 4 };
const SINGLE = { batterRuns: 1 };
const BOWLED = { wicket: { kind: 'bowled' } };

function repeat(delivery, times) {
  return Array.from({ length: times }, () => delivery);
}

async function expectApiError(promise, statusCode, message) {
  await assert.rejects(promise, (error) => error.statusCode === statusCode && error.message === message);
}

test('createMatch generates a valid publicId when none is given', async () => {
  const match = await createMatch({ teamA: 'Mumbai', teamB: 'Chennai' });
  assert.match(match.publicId, PUBLIC_ID_PATTERN);
  assert.match(match.publicId, /^m-[0-9a-f]{8}$/);
});

test('createMatch with an existing publicId gives 409 and stores nothing new', async () => {
  await ensureDemoMatch();
  await expectApiError(createMatch({ publicId: 'demo', teamA: 'X', teamB: 'Y' }), 409, 'Match ID already exists');
  assert.equal(await Match.countDocuments(), 1);
});

test('findMatchByPublicId normalises the ID and gives 404 for unknown or non-string IDs', async () => {
  await ensureDemoMatch();
  const match = await findMatchByPublicId('  DEMO ');
  assert.equal(match.publicId, 'demo');

  await expectApiError(findMatchByPublicId('missing'), 404, 'Match not found');
  await expectApiError(findMatchByPublicId({ $ne: null }), 404, 'Match not found');
});

test('ensureDemoMatch called 5 times at once creates exactly one demo match', async () => {
  const results = await Promise.all(Array.from({ length: 5 }, () => ensureDemoMatch()));

  assert.equal(await Match.countDocuments({ publicId: 'demo' }), 1);
  const ids = new Set(results.map((match) => match._id.toString()));
  assert.equal(ids.size, 1);
  assert.equal(results[0].status, 'scheduled');
});

test('ensureDemoMatch does not overwrite an existing demo match', async () => {
  await ensureDemoMatch();
  await startMatch('demo');
  await recordDelivery('demo', FOUR);

  const demo = await ensureDemoMatch({ teamA: 'Other', teamB: 'Teams', oversPerInnings: 5 });
  assert.equal(demo.status, 'live');
  assert.equal(demo.teamA, 'Mumbai Mavericks');
  assert.equal(demo.lastSeq, 1);
});

test('startMatch makes a scheduled match live with innings 1, keeping cycle 1', async () => {
  await createMatch({ publicId: 'test-match', teamA: 'Mumbai', teamB: 'Chennai' });
  const match = await startMatch('test-match');

  assert.equal(match.status, 'live');
  assert.equal(match.cycle, 1);
  assert.equal(match.currentInnings, 1);
  assert.equal(match.innings.length, 1);
  assert.equal(match.innings[0].battingTeam, 'Mumbai');
  assert.equal(match.innings[0].bowlingTeam, 'Chennai');
  assert.ok(match.startedAt instanceof Date);
});

test('startMatch on a live match gives 409', async () => {
  const publicId = await createLiveMatch();
  await expectApiError(startMatch(publicId), 409, 'Match is already live');
});

test('startMatch on an unknown match gives 404', async () => {
  await expectApiError(startMatch('missing'), 404, 'Match not found');
});

test('recordDelivery on a scheduled match gives 409 and does not change lastSeq', async () => {
  await createMatch({ publicId: 'test-match', teamA: 'Mumbai', teamB: 'Chennai' });
  await expectApiError(recordDelivery('test-match', FOUR), 409, 'Match is not live');

  const match = await findMatchByPublicId('test-match');
  assert.equal(match.lastSeq, 0);
  assert.equal(await Ball.countDocuments(), 0);
});

test('recordDelivery on an unknown match gives 404', async () => {
  await expectApiError(recordDelivery('missing', FOUR), 404, 'Match not found');
});

test('an invalid delivery gives 400 and changes nothing', async () => {
  const publicId = await createLiveMatch();
  await expectApiError(recordDelivery(publicId, { extraType: 'wide', batterRuns: 4 }), 400, 'Invalid delivery');

  const match = await findMatchByPublicId(publicId);
  assert.equal(match.lastSeq, 0);
  assert.equal(await Ball.countDocuments(), 0);
});

test('first delivery is stored with derived seq, cycle, innings, position and score', async () => {
  const publicId = await createLiveMatch();
  const { ball, match, overCompleted, inningsCompleted, matchCompleted } = await recordDelivery(publicId, {
    batterRuns: 4,
    batter: 'R. Sharma',
    bowler: 'D. Chahar',
  });

  assert.equal(ball.match.toString(), match._id.toString());
  assert.equal(ball.seq, 1);
  assert.equal(ball.cycle, 1);
  assert.equal(ball.innings, 1);
  assert.equal(ball.over, 0);
  assert.equal(ball.ballInOver, 1);
  assert.equal(ball.totalRuns, 4);
  assert.equal(ball.isLegal, true);
  assert.equal(ball.batter, 'R. Sharma');
  assert.deepEqual(ball.scoreAfter.toObject(), { runs: 4, wickets: 0, legalBalls: 1 });
  assert.equal(match.lastSeq, 1);
  assert.equal(match.innings[0].runs, 4);
  assert.deepEqual([overCompleted, inningsCompleted, matchCompleted], [false, false, false]);
});

test('calculated fields sent by a client are ignored', async () => {
  const publicId = await createLiveMatch();
  const { ball } = await recordDelivery(publicId, {
    batterRuns: 1,
    seq: 500,
    cycle: 9,
    innings: 2,
    over: 7,
    ballInOver: 5,
    totalRuns: 6,
    isLegal: false,
    scoreAfter: { runs: 300, wickets: 0, legalBalls: 0 },
  });

  assert.deepEqual(
    [ball.seq, ball.cycle, ball.innings, ball.over, ball.ballInOver, ball.totalRuns, ball.isLegal],
    [1, 1, 1, 0, 1, 1, true]
  );
  assert.equal(ball.scoreAfter.runs, 1);
});

test('sequential deliveries get seq 1..10 and a wide shares the next ball slot', async () => {
  const publicId = await createLiveMatch();
  await bowlSequence(publicId, [...repeat(DOT, 3), { extraType: 'wide' }, ...repeat(DOT, 6)]);

  const balls = await Ball.find().sort({ seq: 1 });
  assert.deepEqual(balls.map((ball) => ball.seq), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(
    balls.map((ball) => `${ball.over}.${ball.ballInOver}`),
    ['0.1', '0.2', '0.3', '0.4', '0.4', '0.5', '0.6', '1.1', '1.2', '1.3']
  );

  const match = await findMatchByPublicId(publicId);
  assert.equal(match.lastSeq, 10);
  assert.equal(match.innings[0].legalBalls, 9);
});

test('overCompleted is reported on the 6th legal ball', async () => {
  const publicId = await createLiveMatch();
  await bowlSequence(publicId, repeat(DOT, 5));
  const { overCompleted } = await recordDelivery(publicId, DOT);
  assert.equal(overCompleted, true);
});

test('seq continues after the database connection is closed and reopened', async () => {
  const publicId = await createLiveMatch();
  await bowlSequence(publicId, repeat(SINGLE, 3));

  await mongoose.disconnect();
  await mongoose.connect(databaseUri);

  const { ball } = await recordDelivery(publicId, SINGLE);
  assert.equal(ball.seq, 4);
});

test('scoreboard always matches the stored balls after a mixed sequence', async () => {
  const publicId = await createLiveMatch();
  const deliveries = [
    FOUR, { extraType: 'wide', extraRuns: 3 }, { extraType: 'noBall', batterRuns: 6 }, { extraType: 'bye', extraRuns: 4 },
    { extraType: 'legBye', extraRuns: 2 }, { batterRuns: 1, wicket: { kind: 'runOut' } }, { extraType: 'wide', wicket: { kind: 'stumped' } },
    { extraType: 'noBall' }, BOWLED, { batterRuns: 6 }, DOT, { extraType: 'legBye', extraRuns: 1 },
  ];
  await bowlSequence(publicId, deliveries);

  const match = await findMatchByPublicId(publicId);
  const innings = match.innings[0];
  const balls = await Ball.find({ match: match._id }).sort({ seq: 1 });
  const sumBy = (selectBalls, field) => selectBalls.reduce((total, ball) => total + ball[field], 0);
  const ballsOfType = (extraType) => balls.filter((ball) => ball.extraType === extraType);

  assert.equal(innings.runs, sumBy(balls, 'totalRuns'));
  assert.equal(innings.runs, sumBy(balls, 'batterRuns') + sumBy(balls, 'extraRuns'));
  assert.equal(innings.extras.wides, sumBy(ballsOfType('wide'), 'extraRuns'));
  assert.equal(innings.extras.noBalls, sumBy(ballsOfType('noBall'), 'extraRuns'));
  assert.equal(innings.extras.byes, sumBy(ballsOfType('bye'), 'extraRuns'));
  assert.equal(innings.extras.legByes, sumBy(ballsOfType('legBye'), 'extraRuns'));
  assert.equal(innings.wickets, balls.filter((ball) => ball.wicket).length);
  assert.equal(innings.legalBalls, balls.filter((ball) => ball.isLegal).length);
  assert.deepEqual(balls.at(-1).scoreAfter.toObject(), {
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
  });
});

test('a failed Ball insert rolls back the seq increment and the scoreboard', async () => {
  const publicId = await createLiveMatch();
  const match = await findMatchByPublicId(publicId);

  // Occupy seq 1 directly, so the transaction's Ball insert hits the unique index.
  await Ball.create({
    match: match._id,
    seq: 1,
    cycle: 1,
    innings: 1,
    over: 0,
    ballInOver: 1,
    totalRuns: 0,
    isLegal: true,
    scoreAfter: { runs: 0, wickets: 0, legalBalls: 1 },
  });

  await assert.rejects(recordDelivery(publicId, FOUR), (error) => error.code === 11000);

  const matchAfter = await findMatchByPublicId(publicId);
  assert.equal(matchAfter.lastSeq, 0);
  assert.equal(matchAfter.innings[0].runs, 0);
  assert.equal(matchAfter.innings[0].legalBalls, 0);
  assert.equal(await Ball.countDocuments(), 1);
});

test('25 simultaneous deliveries get seq 1..25 exactly once with correct totals', async () => {
  const publicId = await createLiveMatch();
  const deliveries = Array.from({ length: 25 }, (_, index) => (index % 5 === 0 ? { extraType: 'wide' } : SINGLE));

  await Promise.all(deliveries.map((delivery) => recordDelivery(publicId, delivery)));

  const match = await findMatchByPublicId(publicId);
  const balls = await Ball.find({ match: match._id }).sort({ seq: 1 });

  assert.deepEqual(
    balls.map((ball) => ball.seq),
    Array.from({ length: 25 }, (_, index) => index + 1)
  );
  assert.ok(balls.every((ball) => ball.cycle === 1));
  assert.equal(match.lastSeq, 25);
  assert.equal(match.innings[0].runs, 25);
  assert.equal(match.innings[0].legalBalls, 20);
  assert.equal(match.innings[0].extras.wides, 5);

  // Every ball's scoreAfter is a distinct step, so no two deliveries saw the same state.
  const runsAfterEachBall = balls.map((ball) => ball.scoreAfter.runs);
  assert.deepEqual(runsAfterEachBall, Array.from({ length: 25 }, (_, index) => index + 1));
});

test('the 6th legal ball ends innings 1 and starts innings 2 with teams swapped', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 1 });
  await bowlSequence(publicId, [FOUR, FOUR, DOT, DOT, DOT]);
  const { ball, match, inningsCompleted, matchCompleted } = await recordDelivery(publicId, DOT);

  assert.equal(inningsCompleted, true);
  assert.equal(matchCompleted, false);
  assert.equal(ball.innings, 1);
  assert.deepEqual(ball.scoreAfter.toObject(), { runs: 8, wickets: 0, legalBalls: 6 });
  assert.equal(match.status, 'live');
  assert.equal(match.currentInnings, 2);
  assert.equal(match.innings[0].isComplete, true);
  assert.equal(match.innings[1].battingTeam, 'Chennai');
  assert.equal(match.innings[1].bowlingTeam, 'Mumbai');
  assert.equal(match.innings[1].runs, 0);
});

test('10 wickets end innings 1 before the overs are used up', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 2 });
  const { match, inningsCompleted } = await bowlSequence(publicId, [FOUR, ...repeat(BOWLED, 10)]);

  assert.equal(inningsCompleted, true);
  assert.equal(match.currentInnings, 2);
  assert.equal(match.innings[0].wickets, 10);
  assert.equal(match.innings[0].legalBalls, 11);
});

test('the first delivery of innings 2 starts at over 0, ball 1, and seq continues', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 1 });
  await bowlSequence(publicId, [{ extraType: 'wide' }, ...repeat(DOT, 6)]);
  const { ball } = await recordDelivery(publicId, SINGLE);

  assert.equal(ball.seq, 8);
  assert.equal(ball.innings, 2);
  assert.equal(ball.over, 0);
  assert.equal(ball.ballInOver, 1);
  assert.deepEqual(ball.scoreAfter.toObject(), { runs: 1, wickets: 0, legalBalls: 1 });
});

test('reaching the target completes the match with a win by wickets', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 1 });
  await bowlSequence(publicId, [FOUR, FOUR, ...repeat(DOT, 4)]); // 8, target 9
  const { match, inningsCompleted, matchCompleted } = await bowlSequence(publicId, [{ batterRuns: 6 }, FOUR]);

  assert.equal(inningsCompleted, true);
  assert.equal(matchCompleted, true);
  assert.equal(match.status, 'completed');
  assert.equal(match.result, 'Chennai won by 10 wickets');
  assert.ok(match.completedAt instanceof Date);
  assert.equal(match.innings[1].isComplete, true);
});

test('a run out on the ball that reaches the target is still a win for the chasing team', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 1 });
  await bowlSequence(publicId, [FOUR, FOUR, ...repeat(DOT, 4)]); // target 9
  const { match } = await bowlSequence(publicId, [FOUR, FOUR, { batterRuns: 1, wicket: { kind: 'runOut' } }]);

  assert.equal(match.status, 'completed');
  assert.equal(match.innings[1].wickets, 1);
  assert.equal(match.result, 'Chennai won by 9 wickets');
});

test('all out short of the target is a win by runs for the team batting first', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 2 });
  await bowlSequence(publicId, [{ batterRuns: 6 }, ...repeat(BOWLED, 10)]); // 6 all out, target 7
  const { match, matchCompleted } = await bowlSequence(publicId, [SINGLE, ...repeat(BOWLED, 10)]);

  assert.equal(matchCompleted, true);
  assert.equal(match.innings[1].legalBalls, 11);
  assert.equal(match.result, 'Mumbai won by 5 runs');
});

test('overs used up short of the target is a win by runs', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 1 });
  await bowlSequence(publicId, [FOUR, FOUR, ...repeat(DOT, 4)]); // 8
  const { match } = await bowlSequence(publicId, [...repeat(SINGLE, 5), DOT]); // 5

  assert.equal(match.status, 'completed');
  assert.equal(match.result, 'Mumbai won by 3 runs');
});

test('finishing level with the first innings is a tie', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 1 });
  await bowlSequence(publicId, [FOUR, FOUR, ...repeat(DOT, 4)]); // 8
  const { match } = await bowlSequence(publicId, [FOUR, FOUR, ...repeat(DOT, 4)]); // 8

  assert.equal(match.result, 'Match tied');
});

test('a wide does not count toward the overs, so it cannot end the innings', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 1 });
  await bowlSequence(publicId, [FOUR, FOUR, ...repeat(DOT, 4)]); // target 9
  await bowlSequence(publicId, repeat(DOT, 5));

  const afterWide = await recordDelivery(publicId, { extraType: 'wide' });
  assert.equal(afterWide.inningsCompleted, false);
  assert.equal(afterWide.match.status, 'live');
  assert.equal(afterWide.match.innings[1].legalBalls, 5);

  const afterLastBall = await recordDelivery(publicId, DOT);
  assert.equal(afterLastBall.matchCompleted, true);
  assert.equal(afterLastBall.match.result, 'Mumbai won by 7 runs');
});

test('deliveries after the match is completed give 409 and lastSeq does not change', async () => {
  const publicId = await createLiveMatch({ oversPerInnings: 1 });
  await bowlSequence(publicId, [...repeat(DOT, 6), SINGLE]); // target 1, reached at once

  const completedMatch = await findMatchByPublicId(publicId);
  assert.equal(completedMatch.status, 'completed');

  await expectApiError(recordDelivery(publicId, FOUR), 409, 'Match is not live');
  const matchAfter = await findMatchByPublicId(publicId);
  assert.equal(matchAfter.lastSeq, completedMatch.lastSeq);
});

async function playOneOverMatch(publicId) {
  await bowlSequence(publicId, [FOUR, ...repeat(DOT, 5)]); // 4, target 5
  return bowlSequence(publicId, [FOUR, SINGLE]); // chased in 2 balls
}

test('starting the next cycle resets the score but never resets lastSeq', async () => {
  await ensureDemoMatch({ teamA: 'Mumbai', teamB: 'Chennai', oversPerInnings: 1 });
  await startMatch('demo');
  const { match: firstCycleEnd } = await playOneOverMatch('demo');
  assert.equal(firstCycleEnd.lastSeq, 8);
  assert.equal(firstCycleEnd.status, 'completed');

  const secondCycle = await startMatch('demo');
  assert.equal(secondCycle.cycle, 2);
  assert.equal(secondCycle.status, 'live');
  assert.equal(secondCycle.lastSeq, 8);
  assert.equal(secondCycle.currentInnings, 1);
  assert.equal(secondCycle.innings.length, 1);
  assert.equal(secondCycle.innings[0].runs, 0);
  assert.equal(secondCycle.result, null);
  assert.equal(secondCycle.completedAt, null);

  const { ball } = await recordDelivery('demo', SINGLE);
  assert.equal(ball.seq, 9);
  assert.equal(ball.cycle, 2);
  assert.equal(ball.innings, 1);
  assert.equal(ball.over, 0);
  assert.equal(ball.ballInOver, 1);
});

test('balls are tagged with their cycle and a replay across cycles has no gaps or duplicates', async () => {
  await ensureDemoMatch({ teamA: 'Mumbai', teamB: 'Chennai', oversPerInnings: 1 });
  await startMatch('demo');
  await playOneOverMatch('demo'); // seq 1-8
  await startMatch('demo');
  await bowlSequence('demo', repeat(SINGLE, 3)); // seq 9-11

  const demo = await findMatchByPublicId('demo');
  const cycleOneBalls = await Ball.find({ match: demo._id, cycle: 1 });
  const cycleTwoBalls = await Ball.find({ match: demo._id, cycle: 2 });
  assert.equal(cycleOneBalls.length, 8);
  assert.equal(cycleTwoBalls.length, 3);

  const since = 6;
  const replay = await Ball.find({ match: demo._id, seq: { $gt: since } }).sort({ seq: 1 });
  assert.deepEqual(replay.map((ball) => ball.seq), [7, 8, 9, 10, 11]);
  assert.deepEqual(replay.map((ball) => ball.cycle), [1, 1, 2, 2, 2]);
});

test('two simultaneous startMatch calls on a completed match start exactly one new cycle', async () => {
  await ensureDemoMatch({ teamA: 'Mumbai', teamB: 'Chennai', oversPerInnings: 1 });
  await startMatch('demo');
  await playOneOverMatch('demo');

  const results = await Promise.allSettled([startMatch('demo'), startMatch('demo')]);
  const started = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');

  assert.equal(started.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.statusCode, 409);
  const demo = await findMatchByPublicId('demo');
  assert.equal(demo.cycle, 2);
});
