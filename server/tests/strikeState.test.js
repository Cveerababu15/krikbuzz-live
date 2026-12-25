// Unit tests for strike rotation (no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  initialStrikeState,
  completedRuns,
  applyBallToStrikeState,
  rebuildStrikeState,
} from '../src/simulator/strikeState.js';

// A stored ball as recordDelivery saves it. legalBalls is the count after the ball.
function ball({ extraType = 'none', batterRuns = 0, extraRuns = 0, wicket = null, legalBalls = 1, wickets = 0 }) {
  const isLegal = extraType !== 'wide' && extraType !== 'noBall';
  return { extraType, batterRuns, extraRuns, wicket, isLegal, scoreAfter: { runs: 0, wickets, legalBalls } };
}

const START = initialStrikeState();
const SWAPPED = { strikerIndex: 1, nonStrikerIndex: 0 };

const STRIKE_CASES = [
  ['dot', ball({}), 0, START],
  ['single', ball({ batterRuns: 1 }), 1, SWAPPED],
  ['two', ball({ batterRuns: 2 }), 2, START],
  ['three', ball({ batterRuns: 3 }), 3, SWAPPED],
  ['four (boundary)', ball({ batterRuns: 4 }), 4, START],
  ['wide 1 (penalty only)', ball({ extraType: 'wide', extraRuns: 1, legalBalls: 0 }), 0, START],
  ['wide 2 (one completed run)', ball({ extraType: 'wide', extraRuns: 2, legalBalls: 0 }), 1, SWAPPED],
  ['wide 5 (penalty and boundary)', ball({ extraType: 'wide', extraRuns: 5, legalBalls: 0 }), 4, START],
  ['no-ball + 0', ball({ extraType: 'noBall', extraRuns: 1, legalBalls: 0 }), 0, START],
  ['no-ball + 1', ball({ extraType: 'noBall', extraRuns: 1, batterRuns: 1, legalBalls: 0 }), 1, SWAPPED],
  ['no-ball + 4', ball({ extraType: 'noBall', extraRuns: 1, batterRuns: 4, legalBalls: 0 }), 4, START],
  ['bye 1', ball({ extraType: 'bye', extraRuns: 1 }), 1, SWAPPED],
  ['bye 2', ball({ extraType: 'bye', extraRuns: 2 }), 2, START],
  ['leg-bye 1', ball({ extraType: 'legBye', extraRuns: 1 }), 1, SWAPPED],
  ['leg-bye 4 (boundary)', ball({ extraType: 'legBye', extraRuns: 4 }), 4, START],
];

for (const [name, storedBall, expectedCompletedRuns, expectedState] of STRIKE_CASES) {
  test(`strike after a ${name}`, () => {
    assert.equal(completedRuns(storedBall), expectedCompletedRuns);
    assert.deepEqual(applyBallToStrikeState(START, storedBall), expectedState);
  });
}

test('the batters change ends after the last legal ball of an over', () => {
  assert.deepEqual(applyBallToStrikeState(START, ball({ legalBalls: 6 })), SWAPPED);
  // A single off the 6th ball swaps twice, so the same batter faces the next over.
  assert.deepEqual(applyBallToStrikeState(START, ball({ batterRuns: 1, legalBalls: 6 })), START);
  // A wide never ends an over, even when 6 legal balls have already been bowled.
  assert.deepEqual(applyBallToStrikeState(START, ball({ extraType: 'wide', extraRuns: 1, legalBalls: 6 })), START);
});

test('after a wicket the next batter in the order takes strike', () => {
  const afterFirstWicket = applyBallToStrikeState(START, ball({ wicket: { kind: 'bowled' }, wickets: 1 }));
  assert.deepEqual(afterFirstWicket, { strikerIndex: 2, nonStrikerIndex: 1 });

  const afterSecondWicket = applyBallToStrikeState(
    afterFirstWicket,
    ball({ wicket: { kind: 'caught' }, wickets: 2, legalBalls: 2 })
  );
  assert.deepEqual(afterSecondWicket, { strikerIndex: 3, nonStrikerIndex: 1 });
});

test('a wicket on the last ball of an over is followed by the change of ends', () => {
  const state = applyBallToStrikeState(START, ball({ wicket: { kind: 'lbw' }, wickets: 1, legalBalls: 6 }));
  assert.deepEqual(state, { strikerIndex: 1, nonStrikerIndex: 2 });
});

test('a stumping off a wide brings in the next batter without ending the over', () => {
  const state = applyBallToStrikeState(
    START,
    ball({ extraType: 'wide', extraRuns: 1, wicket: { kind: 'stumped' }, wickets: 1, legalBalls: 0 })
  );
  assert.deepEqual(state, { strikerIndex: 2, nonStrikerIndex: 1 });
});

test('rebuilding from stored balls gives the same state as applying them one by one', () => {
  const balls = [
    ball({ batterRuns: 1, legalBalls: 1 }),
    ball({ extraType: 'wide', extraRuns: 2, legalBalls: 1 }),
    ball({ batterRuns: 4, legalBalls: 2 }),
    ball({ wicket: { kind: 'bowled' }, wickets: 1, legalBalls: 3 }),
    ball({ extraType: 'legBye', extraRuns: 1, wickets: 1, legalBalls: 4 }),
    ball({ batterRuns: 2, wickets: 1, legalBalls: 5 }),
    ball({ batterRuns: 1, wickets: 1, legalBalls: 6 }),
  ];

  let state = initialStrikeState();
  for (const storedBall of balls) {
    state = applyBallToStrikeState(state, storedBall);
  }

  assert.deepEqual(rebuildStrikeState(balls), state);
  assert.deepEqual(rebuildStrikeState([]), initialStrikeState());
});
