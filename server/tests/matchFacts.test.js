// Facts for Ask the Match, built from a recorded match, and the completeness
// check that guards them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { recordScriptedMatch, SECOND_INNINGS } from './helpers/scriptedMatch.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { startMatch, recordDelivery } from '../src/services/matchService.js';
import { buildMatchFacts, checkHistoryComplete, playerKey } from '../src/services/matchFacts.js';

let match;
let balls;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init()]);
  await recordScriptedMatch('facts');
  match = (await Match.findOne({ publicId: 'facts' })).toObject();
  balls = await Ball.find({ match: match._id, cycle: match.cycle }).sort({ seq: 1 }).lean();
});
after(stopTestDatabase);

const factsById = (facts) => new Map(facts.map((fact) => [fact.id, fact]));

test('the recorded match is the one the fixture describes', () => {
  assert.equal(match.status, 'completed');
  assert.equal(match.result, 'Chennai Chargers won by 9 wickets');
  assert.deepEqual(match.innings.map((innings) => [innings.runs, innings.wickets, innings.legalBalls]), [[15, 1, 6], [16, 1, 4]]);
  assert.deepEqual(checkHistoryComplete(match, balls), []);
});

test('fact ids are unique and stable, and every fact has kind, text and data', () => {
  const { facts } = buildMatchFacts(match, balls);
  assert.equal(new Set(facts.map((fact) => fact.id)).size, facts.length);
  assert.deepEqual(buildMatchFacts(match, balls).facts.map((fact) => fact.id), facts.map((fact) => fact.id));
  for (const fact of facts) {
    assert.equal(typeof fact.kind, 'string');
    assert.equal(typeof fact.text, 'string');
    assert.ok(fact.data && typeof fact.data === 'object');
    assert.ok(Array.isArray(fact.entities));
  }
  assert.equal(playerKey('Karthik Raman'), 'karthik-raman');
});

test('scoreboard, result and extras facts match the stored match', () => {
  const byId = factsById(buildMatchFacts(match, balls).facts);
  assert.deepEqual(byId.get('inn1.total').data, { team: 'Mumbai Mavericks', runs: 15, wickets: 1, overs: '1.0', runRate: 15 });
  assert.deepEqual(byId.get('inn2.total').data, { team: 'Chennai Chargers', runs: 16, wickets: 1, overs: '0.4', runRate: 24 });
  assert.equal(byId.get('result').data.result, 'Chennai Chargers won by 9 wickets');
  assert.deepEqual(byId.get('inn1.extras').data, { team: 'Mumbai Mavericks', total: 2, wides: 1, noBalls: 0, byes: 0, legByes: 1 });
  assert.deepEqual(byId.get('inn2.extras').data, { team: 'Chennai Chargers', total: 1, wides: 0, noBalls: 1, byes: 0, legByes: 0 });
  assert.equal(byId.has('inn2.target'), false, 'a finished chase has a result, not a target');
});

test('batting figures: balls faced exclude wides, no-ball runs off the bat count, dismissals are recorded', () => {
  const byId = factsById(buildMatchFacts(match, balls).facts);
  const figures = (id) => {
    const { runs, balls: faced, fours, sixes, out, howOut } = byId.get(id).data;
    return { runs, faced, fours, sixes, out, howOut };
  };
  assert.deepEqual(figures('bat.1.arjun-mehta'), { runs: 7, faced: 3, fours: 1, sixes: 0, out: false, howOut: null });
  assert.deepEqual(figures('bat.1.kabir-rao'), { runs: 0, faced: 1, fours: 0, sixes: 0, out: true, howOut: 'bowled, bowler Bharath Selvam' });
  assert.deepEqual(figures('bat.1.dev-malhotra'), { runs: 6, faced: 2, fours: 0, sixes: 1, out: false, howOut: null });
  assert.deepEqual(figures('bat.2.karthik-raman'), { runs: 11, faced: 3, fours: 1, sixes: 1, out: false, howOut: null });
  assert.deepEqual(figures('bat.2.arvind-subramanian'), { runs: 0, faced: 1, fours: 0, sixes: 0, out: true, howOut: 'caught, bowler Karan Bhosale' });
});

test('bowling figures: byes and leg byes are not charged, wides and no-balls are', () => {
  const byId = factsById(buildMatchFacts(match, balls).facts);
  const figures = (id) => {
    const { overs, runs, wickets } = byId.get(id).data;
    return { overs, runs, wickets };
  };
  assert.deepEqual(figures('bowl.1.bharath-selvam'), { overs: '1.0', runs: 14, wickets: 1 });
  assert.deepEqual(figures('bowl.2.karan-bhosale'), { overs: '0.4', runs: 16, wickets: 1 });
});

test('fall of wickets, overs and every ball of the cycle are facts', () => {
  const { facts } = buildMatchFacts(match, balls);
  const byId = factsById(facts);
  assert.deepEqual(byId.get('fow.1.1').data, { wicket: 1, player: 'Kabir Rao', score: 6, over: '0.3' });
  assert.deepEqual(byId.get('fow.2.1').data, { wicket: 1, player: 'Arvind Subramanian', score: 12, over: '0.3' });
  assert.deepEqual({ ...byId.get('over.1.0').data }, { over: 0, runs: 15, wickets: 1, bowler: 'Bharath Selvam' });
  const ballFacts = facts.filter((fact) => fact.kind === 'ball');
  assert.deepEqual(ballFacts.map((fact) => fact.id), balls.map((ball) => `ball.${ball.seq}`));
  assert.equal(byId.get('ball.3').text, 'Innings 1 0.3 Bharath Selvam to Kabir Rao: WIDE (6/0)');
});

test('a live chase has a target fact', async () => {
  await recordScriptedMatch('facts-chase', { secondInnings: SECOND_INNINGS.slice(0, 2) });
  const live = (await Match.findOne({ publicId: 'facts-chase' })).toObject();
  const liveBalls = await Ball.find({ match: live._id }).sort({ seq: 1 }).lean();
  assert.deepEqual(checkHistoryComplete(live, liveBalls), []);
  const target = factsById(buildMatchFacts(live, liveBalls).facts).get('inn2.target');
  assert.deepEqual(target.data, { team: 'Chennai Chargers', target: 16, required: 5, ballsRemaining: 5 });
});

test('only the current cycle is used', async () => {
  await startMatch('facts'); // cycle 2
  await recordDelivery('facts', { batter: 'Arjun Mehta', bowler: 'Bharath Selvam', batterRuns: 1, extraType: 'none', extraRuns: 0 });
  const cycle2 = (await Match.findOne({ publicId: 'facts' })).toObject();
  const cycle2Balls = await Ball.find({ match: cycle2._id, cycle: cycle2.cycle }).sort({ seq: 1 }).lean();
  assert.equal(cycle2Balls.length, 1);
  assert.deepEqual(checkHistoryComplete(cycle2, cycle2Balls), []);
  const { facts } = buildMatchFacts(cycle2, cycle2Balls);
  assert.equal(facts.filter((fact) => fact.kind === 'ball').length, 1);
  assert.equal(factsById(facts).get('inn1.total').data.runs, 1);
});

test('the completeness check catches missing, extra and inconsistent history', () => {
  const missingMiddle = balls.filter((ball) => ball.seq !== 4);
  assert.ok(checkHistoryComplete(match, missingMiddle).some((problem) => problem.includes('missing')));

  const missingLast = balls.slice(0, -1);
  assert.ok(checkHistoryComplete(match, missingLast).some((problem) => problem.includes("match's last seq")));

  const missingFirst = balls.slice(1);
  assert.ok(checkHistoryComplete(match, missingFirst).some((problem) => problem.includes('first ball')));

  const changedRuns = balls.map((ball) => (ball.seq === 2 ? { ...ball, totalRuns: 3 } : ball));
  assert.ok(checkHistoryComplete(match, changedRuns).some((problem) => problem.includes('innings 1 runs')));

  const changedWicket = balls.map((ball) => (ball.seq === 4 ? { ...ball, wicket: null } : ball));
  assert.ok(checkHistoryComplete(match, changedWicket).some((problem) => problem.includes('innings 1 wickets')));

  const wrongResult = { ...match, result: 'Mumbai Mavericks won by 1 run' };
  assert.ok(checkHistoryComplete(wrongResult, balls).some((problem) => problem.includes('result')));

  const notStarted = { ...match, innings: [], status: 'scheduled' };
  assert.deepEqual(checkHistoryComplete(notStarted, []), []);
  assert.ok(checkHistoryComplete(notStarted, balls).length > 0);
});
