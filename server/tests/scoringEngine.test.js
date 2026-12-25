// Unit tests: scoring engine and delivery validator. No database is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInningsState,
  applyDelivery,
  getDeliveryPosition,
  formatOvers,
  calculateRunRate,
  calculateRequiredRunRate,
  calculateTarget,
  isInningsComplete,
  determineResult,
} from '../src/services/scoringEngine.js';
import { validateDelivery } from '../src/validators/deliveryValidators.js';

// 45/2 after 38 legal balls (6.2 overs), the worked example from the design.
function inningsAt45For2() {
  return {
    ...createInningsState('Mumbai Mavericks', 'Chennai Chargers'),
    runs: 45,
    wickets: 2,
    legalBalls: 38,
    extras: { wides: 3, noBalls: 1, byes: 2, legByes: 0 },
  };
}

function bowl(innings, deliveryInput) {
  return applyDelivery(innings, validateDelivery(deliveryInput));
}

test('dot ball: no runs, one legal ball', () => {
  const { innings, totalRuns, isLegal } = bowl(inningsAt45For2(), {});
  assert.equal(totalRuns, 0);
  assert.equal(isLegal, true);
  assert.equal(innings.runs, 45);
  assert.equal(innings.legalBalls, 39);
  assert.equal(calculateRunRate(innings.runs, innings.legalBalls), 6.92);
});

test('singles, doubles, threes, boundaries and sixes add batter runs on a legal ball', () => {
  for (const batterRuns of [1, 2, 3, 4, 6]) {
    const { innings, totalRuns, isLegal } = bowl(inningsAt45For2(), { batterRuns });
    assert.equal(totalRuns, batterRuns);
    assert.equal(isLegal, true);
    assert.equal(innings.runs, 45 + batterRuns);
    assert.equal(innings.legalBalls, 39);
    assert.deepEqual(innings.extras, inningsAt45For2().extras);
  }
});

test('four and six give the expected run rates', () => {
  const afterFour = bowl(inningsAt45For2(), { batterRuns: 4 }).innings;
  const afterSix = bowl(inningsAt45For2(), { batterRuns: 6 }).innings;
  assert.equal(calculateRunRate(afterFour.runs, afterFour.legalBalls), 7.54);
  assert.equal(calculateRunRate(afterSix.runs, afterSix.legalBalls), 7.85);
});

test('wide: 1 run, not legal, counted in wides', () => {
  const { innings, totalRuns, isLegal } = bowl(inningsAt45For2(), { extraType: 'wide' });
  assert.equal(totalRuns, 1);
  assert.equal(isLegal, false);
  assert.equal(innings.runs, 46);
  assert.equal(innings.legalBalls, 38);
  assert.equal(innings.extras.wides, 4);
});

test('wide with 2 runs taken: 3 wides', () => {
  const { innings } = bowl(inningsAt45For2(), { extraType: 'wide', extraRuns: 3 });
  assert.equal(innings.runs, 48);
  assert.equal(innings.extras.wides, 6);
  assert.equal(innings.legalBalls, 38);
});

test('no-ball hit for 4: 5 runs, not legal, 1 no-ball extra', () => {
  const { innings, totalRuns, isLegal } = bowl(inningsAt45For2(), { extraType: 'noBall', batterRuns: 4 });
  assert.equal(totalRuns, 5);
  assert.equal(isLegal, false);
  assert.equal(innings.runs, 50);
  assert.equal(innings.legalBalls, 38);
  assert.equal(innings.extras.noBalls, 2);
});

test('byes and leg-byes: legal, batter scores nothing, own extras counter', () => {
  const afterByes = bowl(inningsAt45For2(), { extraType: 'bye', extraRuns: 2 }).innings;
  assert.equal(afterByes.runs, 47);
  assert.equal(afterByes.legalBalls, 39);
  assert.equal(afterByes.extras.byes, 4);

  const afterLegBye = bowl(inningsAt45For2(), { extraType: 'legBye', extraRuns: 1 }).innings;
  assert.equal(afterLegBye.runs, 46);
  assert.equal(afterLegBye.legalBalls, 39);
  assert.equal(afterLegBye.extras.legByes, 1);
});

test('wickets: bowled, run out with a run, and stumped off a wide', () => {
  const afterBowled = bowl(inningsAt45For2(), { wicket: { kind: 'bowled' } }).innings;
  assert.deepEqual([afterBowled.runs, afterBowled.wickets, afterBowled.legalBalls], [45, 3, 39]);

  const afterRunOut = bowl(inningsAt45For2(), { batterRuns: 1, wicket: { kind: 'runOut' } }).innings;
  assert.deepEqual([afterRunOut.runs, afterRunOut.wickets, afterRunOut.legalBalls], [46, 3, 39]);

  const afterStumpedWide = bowl(inningsAt45For2(), { extraType: 'wide', wicket: { kind: 'stumped' } }).innings;
  assert.deepEqual([afterStumpedWide.runs, afterStumpedWide.wickets, afterStumpedWide.legalBalls], [46, 3, 38]);
});

test('run out off a no-ball is allowed', () => {
  const { innings } = bowl(inningsAt45For2(), { extraType: 'noBall', batterRuns: 1, wicket: { kind: 'runOut' } });
  assert.deepEqual([innings.runs, innings.wickets, innings.legalBalls], [47, 3, 38]);
});

test('applyDelivery does not modify the innings passed in', () => {
  const original = inningsAt45For2();
  const snapshot = structuredClone(original);
  bowl(original, { extraType: 'wide', extraRuns: 2 });
  assert.deepEqual(original, snapshot);
});

test('runs always equal batter runs plus all extras after a mixed sequence', () => {
  const deliveries = [
    {}, { batterRuns: 4 }, { extraType: 'wide' }, { extraType: 'noBall', batterRuns: 6 },
    { extraType: 'bye', extraRuns: 4 }, { extraType: 'legBye', extraRuns: 2 }, { batterRuns: 1, wicket: { kind: 'runOut' } },
    { extraType: 'wide', extraRuns: 5 }, { extraType: 'noBall' }, { batterRuns: 3 }, { wicket: { kind: 'caught' } },
  ];
  let innings = createInningsState('A', 'B');
  let batterRunsTotal = 0;
  for (const deliveryInput of deliveries) {
    const delivery = validateDelivery(deliveryInput);
    batterRunsTotal += delivery.batterRuns;
    innings = applyDelivery(innings, delivery).innings;
  }
  const { wides, noBalls, byes, legByes } = innings.extras;
  assert.equal(innings.runs, batterRunsTotal + wides + noBalls + byes + legByes);
  assert.deepEqual(innings.extras, { wides: 6, noBalls: 2, byes: 4, legByes: 2 });
  assert.equal(innings.legalBalls, 7);
  assert.equal(innings.wickets, 2);
});

test('overCompleted is true only on the 6th legal ball', () => {
  let innings = { ...createInningsState('A', 'B'), legalBalls: 5 };

  const afterWide = bowl(innings, { extraType: 'wide' });
  assert.equal(afterWide.overCompleted, false);
  innings = afterWide.innings;

  const afterSixthLegal = bowl(innings, {});
  assert.equal(afterSixthLegal.overCompleted, true);
  assert.equal(formatOvers(afterSixthLegal.innings.legalBalls), '1.0');
});

test('getDeliveryPosition gives the over and ball slot', () => {
  assert.deepEqual(getDeliveryPosition(0), { over: 0, ballInOver: 1 });
  assert.deepEqual(getDeliveryPosition(5), { over: 0, ballInOver: 6 });
  assert.deepEqual(getDeliveryPosition(6), { over: 1, ballInOver: 1 });
  assert.deepEqual(getDeliveryPosition(38), { over: 6, ballInOver: 3 });
});

test('formatOvers', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(38), '6.2');
  assert.equal(formatOvers(120), '20.0');
});

test('run rate and required run rate', () => {
  assert.equal(calculateRunRate(0, 0), 0);
  assert.equal(calculateRunRate(45, 38), 7.11);
  assert.equal(calculateRequiredRunRate(151, 100, 30), 10.2);
  assert.equal(calculateRequiredRunRate(151, 151, 30), 0);
  assert.equal(calculateRequiredRunRate(151, 140, 0), null);
});

test('isInningsComplete: all out, overs finished, target reached', () => {
  const base = createInningsState('A', 'B');
  assert.equal(isInningsComplete({ ...base, wickets: 10, legalBalls: 30 }, 20, null), true);
  assert.equal(isInningsComplete({ ...base, legalBalls: 120 }, 20, null), true);
  assert.equal(isInningsComplete({ ...base, runs: 151, legalBalls: 60 }, 20, 151), true);
  assert.equal(isInningsComplete({ ...base, runs: 150, wickets: 9, legalBalls: 119 }, 20, 151), false);
  assert.equal(isInningsComplete({ ...base, runs: 300, legalBalls: 60 }, 20, null), false);
});

test('calculateTarget is first-innings runs plus one', () => {
  assert.equal(calculateTarget({ runs: 150 }), 151);
});

test('determineResult: win by wickets, win by runs, tie, singular wording', () => {
  const first = { ...createInningsState('Mumbai', 'Chennai'), runs: 150 };
  const chase = (runs, wickets) => ({ ...createInningsState('Chennai', 'Mumbai'), runs, wickets });

  assert.equal(determineResult(first, chase(151, 4)), 'Chennai won by 6 wickets');
  assert.equal(determineResult(first, chase(151, 9)), 'Chennai won by 1 wicket');
  assert.equal(determineResult(first, chase(151, 10)), 'Chennai won by 1 wicket');
  assert.equal(determineResult(first, chase(140, 10)), 'Mumbai won by 10 runs');
  assert.equal(determineResult(first, chase(149, 7)), 'Mumbai won by 1 run');
  assert.equal(determineResult(first, chase(150, 10)), 'Match tied');
});

test('validateDelivery applies defaults and drops calculated fields', () => {
  const delivery = validateDelivery({
    batterRuns: 2,
    seq: 999,
    cycle: 7,
    innings: 2,
    over: 9,
    ballInOver: 4,
    totalRuns: 50,
    isLegal: false,
    scoreAfter: { runs: 999 },
  });
  assert.deepEqual(delivery, {
    batterRuns: 2,
    extraType: 'none',
    extraRuns: 0,
    wicket: null,
    batter: null,
    bowler: null,
  });
  assert.equal(validateDelivery({ extraType: 'wide' }).extraRuns, 1);
  assert.equal(validateDelivery({ extraType: 'noBall' }).extraRuns, 1);
});

test('validateDelivery rejects unsupported and invalid combinations', () => {
  const invalidDeliveries = [
    null,
    [],
    'four',
    { extraType: 'penalty' },
    { extraType: 'toString' },
    { extraType: 'constructor', wicket: { kind: 'runOut' } },
    { extraType: '__proto__' },
    { batterRuns: 7 },
    { batterRuns: -1 },
    { batterRuns: 1.5 },
    { batterRuns: '4' },
    { extraRuns: 1 },
    { extraType: 'wide', batterRuns: 1 },
    { extraType: 'wide', extraRuns: 6 },
    { extraType: 'noBall', extraRuns: 2 },
    { extraType: 'bye', batterRuns: 2 },
    { extraType: 'bye', extraRuns: 5 },
    { extraType: 'legBye', extraRuns: 0 },
    { extraType: 'noBall', wicket: { kind: 'bowled' } },
    { extraType: 'wide', wicket: { kind: 'caught' } },
    { extraType: 'bye', wicket: { kind: 'stumped' } },
    { wicket: { kind: 'hitWicket' } },
    { wicket: 'bowled' },
    { batter: '' },
    { bowler: { name: 'x' } },
  ];

  for (const deliveryInput of invalidDeliveries) {
    assert.throws(
      () => validateDelivery(deliveryInput),
      (error) => error.statusCode === 400 && error.message === 'Invalid delivery',
      `expected 400 for ${JSON.stringify(deliveryInput)}`
    );
  }
});

test('validateDelivery reports an unknown extraType, including inherited object keys', () => {
  for (const extraType of ['penalty', 'toString', 'constructor']) {
    assert.throws(
      () => validateDelivery({ extraType, wicket: { kind: 'runOut' } }),
      (error) => error.statusCode === 400 && error.details[0].startsWith('extraType must be one of')
    );
  }
});

test('validateDelivery lists every problem at once', () => {
  assert.throws(
    () => validateDelivery({ extraType: 'wide', batterRuns: 2, extraRuns: 9 }),
    (error) =>
      error.details.length === 2 &&
      error.details[0] === 'batterRuns must be 0 on a wide delivery' &&
      error.details[1] === 'extraRuns must be from 1 to 5 on a wide delivery'
  );
});
