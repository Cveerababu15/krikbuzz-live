// Integration tests: Match and Ball schema validation and indexes.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init()]);
});

after(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
});

const validMatch = { publicId: 'final-2026', teamA: 'Mumbai', teamB: 'Chennai' };

function validBall(matchId, overrides = {}) {
  return {
    match: matchId,
    seq: 1,
    cycle: 1,
    innings: 1,
    over: 0,
    ballInOver: 1,
    totalRuns: 0,
    isLegal: true,
    scoreAfter: { runs: 0, wickets: 0, legalBalls: 1 },
    ...overrides,
  };
}

async function validationErrorPaths(document) {
  const error = await document.validate().then(() => null, (validationError) => validationError);
  assert.ok(error, 'expected a validation error');
  return Object.keys(error.errors);
}

test('a new match gets the expected defaults', async () => {
  const match = await Match.create(validMatch);
  assert.equal(match.status, 'scheduled');
  assert.equal(match.cycle, 1);
  assert.equal(match.currentInnings, 1);
  assert.equal(match.oversPerInnings, 20);
  assert.equal(match.lastSeq, 0);
  assert.deepEqual(match.innings.toObject(), []);
  assert.equal(match.result, null);
});

test('match requires publicId and both teams', async () => {
  const paths = await validationErrorPaths(new Match({}));
  assert.deepEqual(paths.sort(), ['publicId', 'teamA', 'teamB']);
});

test('match rejects the same team twice, ignoring case', async () => {
  const paths = await validationErrorPaths(new Match({ ...validMatch, teamB: 'MUMBAI' }));
  assert.deepEqual(paths, ['teamB']);
});

test('match rejects invalid overs, status, cycle and lastSeq', async () => {
  for (const oversPerInnings of [0, 51, 2.5]) {
    const paths = await validationErrorPaths(new Match({ ...validMatch, oversPerInnings }));
    assert.deepEqual(paths, ['oversPerInnings'], `oversPerInnings ${oversPerInnings}`);
  }
  assert.deepEqual(await validationErrorPaths(new Match({ ...validMatch, status: 'paused' })), ['status']);
  assert.deepEqual(await validationErrorPaths(new Match({ ...validMatch, cycle: 0 })), ['cycle']);
  assert.deepEqual(await validationErrorPaths(new Match({ ...validMatch, lastSeq: -1 })), ['lastSeq']);
});

test('match allows at most 2 innings', async () => {
  const innings = { battingTeam: 'Mumbai', bowlingTeam: 'Chennai' };
  const paths = await validationErrorPaths(new Match({ ...validMatch, innings: [innings, innings, innings] }));
  assert.deepEqual(paths, ['innings']);
});

test('publicId is trimmed and lowercased, and invalid formats are rejected', async () => {
  const match = await Match.create({ ...validMatch, publicId: '  Final-2026 ' });
  assert.equal(match.publicId, 'final-2026');

  for (const publicId of ['bad id', 'bad_id', '-start', 'end-', 'double--hyphen', 'x', 'a'.repeat(41)]) {
    const paths = await validationErrorPaths(new Match({ ...validMatch, publicId }));
    assert.deepEqual(paths, ['publicId'], `publicId "${publicId}"`);
  }
});

test('publicId is unique', async () => {
  await Match.create(validMatch);
  await assert.rejects(Match.create({ ...validMatch, teamA: 'Delhi' }), (error) => error.code === 11000);
  assert.equal(await Match.countDocuments(), 1);
});

test('publicId cannot be changed after creation', async () => {
  const match = await Match.create(validMatch);

  match.publicId = 'renamed';
  await match.save();
  await Match.updateOne({ _id: match._id }, { $set: { publicId: 'renamed-again' } });

  const storedMatch = await Match.findById(match._id);
  assert.equal(storedMatch.publicId, 'final-2026');
});

test('ball requires match, seq, cycle, innings, position, totals and scoreAfter', async () => {
  const paths = await validationErrorPaths(new Ball({}));
  assert.deepEqual(paths.sort(), [
    'ballInOver',
    'cycle',
    'innings',
    'isLegal',
    'match',
    'over',
    'scoreAfter',
    'seq',
    'totalRuns',
  ]);
});

test('ball rejects out-of-range and unknown values', async () => {
  const matchId = new mongoose.Types.ObjectId();
  const invalidCases = [
    [{ seq: 0 }, 'seq'],
    [{ seq: 1.5 }, 'seq'],
    [{ innings: 3 }, 'innings'],
    [{ ballInOver: 7 }, 'ballInOver'],
    [{ batterRuns: 7 }, 'batterRuns'],
    [{ extraType: 'penalty' }, 'extraType'],
    [{ extraRuns: 6 }, 'extraRuns'],
    [{ wicket: { kind: 'hitWicket' } }, 'wicket.kind'],
  ];

  for (const [overrides, expectedPath] of invalidCases) {
    const paths = await validationErrorPaths(new Ball(validBall(matchId, overrides)));
    assert.ok(paths.includes(expectedPath), `${JSON.stringify(overrides)} should fail on ${expectedPath}`);
  }
});

test('ball seq is unique per match, but the same seq is allowed in another match', async () => {
  const firstMatch = await Match.create(validMatch);
  const secondMatch = await Match.create({ ...validMatch, publicId: 'other-match' });

  await Ball.create(validBall(firstMatch._id));
  await assert.rejects(Ball.create(validBall(firstMatch._id)), (error) => error.code === 11000);
  await Ball.create(validBall(secondMatch._id));

  assert.equal(await Ball.countDocuments(), 2);
});
