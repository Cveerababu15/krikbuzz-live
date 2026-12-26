// Which balls are notable, and the deterministic template lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNotableDelivery, templateLine } from '../src/services/commentaryTemplates.js';
import { acceptAiLine } from '../src/services/commentaryService.js';

function ball(overrides = {}) {
  return {
    seq: 1, over: 5, ballInOver: 3, batterRuns: 0, extraType: 'none', extraRuns: 0, wicket: null,
    batter: 'Karthik Raman', bowler: 'Vikram Nair', scoreAfter: { runs: 47, wickets: 2, legalBalls: 33 },
    ...overrides,
  };
}

const notable = (overrides, flags = {}) => isNotableDelivery({ ball: ball(overrides), ...flags });

test('wickets, boundaries off the bat and the ends of innings and match are notable', () => {
  assert.equal(notable({ wicket: { kind: 'bowled', playerOut: 'Karthik Raman' } }), true);
  assert.equal(notable({ batterRuns: 4 }), true);
  assert.equal(notable({ batterRuns: 6 }), true);
  assert.equal(notable({ extraType: 'noBall', extraRuns: 1, batterRuns: 4 }), true);
  assert.equal(notable({}, { inningsCompleted: true }), true);
  assert.equal(notable({}, { matchCompleted: true }), true);
});

test('dots, singles to threes, wides, no-balls and byes are ordinary; four byes are not a boundary', () => {
  for (const runs of [0, 1, 2, 3]) assert.equal(notable({ batterRuns: runs }), false);
  assert.equal(notable({ extraType: 'wide', extraRuns: 1 }), false);
  assert.equal(notable({ extraType: 'noBall', extraRuns: 1 }), false);
  assert.equal(notable({ extraType: 'bye', extraRuns: 4 }), false);
  assert.equal(notable({ extraType: 'legBye', extraRuns: 4 }), false);
});

test('template lines state only what the ball says', () => {
  assert.equal(templateLine({ ball: ball({ batterRuns: 4 }) }), '5.3 Vikram Nair to Karthik Raman, FOUR. 47/2');
  assert.equal(templateLine({ ball: ball({ batterRuns: 6 }) }), '5.3 Vikram Nair to Karthik Raman, SIX. 47/2');
  assert.equal(templateLine({ ball: ball() }), '5.3 Vikram Nair to Karthik Raman, no run. 47/2');
  assert.equal(templateLine({ ball: ball({ batterRuns: 1 }) }), '5.3 Vikram Nair to Karthik Raman, 1 run. 47/2');
  assert.equal(templateLine({ ball: ball({ batterRuns: 2 }) }), '5.3 Vikram Nair to Karthik Raman, 2 runs. 47/2');
  assert.equal(templateLine({ ball: ball({ extraType: 'wide', extraRuns: 1 }) }), '5.3 Vikram Nair to Karthik Raman, WIDE. 47/2');
  assert.equal(templateLine({ ball: ball({ extraType: 'wide', extraRuns: 5 }) }), '5.3 Vikram Nair to Karthik Raman, WIDE, 5 runs. 47/2');
  assert.equal(templateLine({ ball: ball({ extraType: 'noBall', extraRuns: 1, batterRuns: 2 }) }), '5.3 Vikram Nair to Karthik Raman, NO BALL, 2 runs off the bat. 47/2');
  assert.equal(templateLine({ ball: ball({ extraType: 'bye', extraRuns: 1 }) }), '5.3 Vikram Nair to Karthik Raman, 1 bye. 47/2');
  assert.equal(templateLine({ ball: ball({ extraType: 'legBye', extraRuns: 2 }) }), '5.3 Vikram Nair to Karthik Raman, 2 leg byes. 47/2');
  assert.equal(
    templateLine({ ball: ball({ wicket: { kind: 'caught', playerOut: 'Karthik Raman' } }) }),
    '5.3 Vikram Nair to Karthik Raman, OUT, Karthik Raman caught. 47/2'
  );
  assert.equal(
    templateLine({ ball: ball({ wicket: { kind: 'runOut', playerOut: 'Harish Kumar' } }) }),
    '5.3 Vikram Nair to Karthik Raman, OUT, Harish Kumar run out. 47/2'
  );
  assert.equal(templateLine({ ball: ball(), inningsCompleted: true }), '5.3 Vikram Nair to Karthik Raman, no run. 47/2. End of innings');
  assert.equal(
    templateLine({ ball: ball(), match: { result: 'Chennai Chargers won by 8 wickets' }, inningsCompleted: true, matchCompleted: true }),
    '5.3 Vikram Nair to Karthik Raman, no run. 47/2. Chennai Chargers won by 8 wickets'
  );
});

test('an AI line must be one short line whose numbers all appear in the facts', () => {
  const facts = { delivery: '5.3', scoreAfter: '47/2', batterRuns: 4 };
  assert.equal(acceptAiLine({ line: ' Raman drives for 4, 47 for 2! ' }, facts), 'Raman drives for 4, 47 for 2!');
  assert.equal(acceptAiLine({ line: 'Raman reaches his 50!' }, facts), null);
  assert.equal(acceptAiLine({ line: 'two\nlines' }, facts), null);
  assert.equal(acceptAiLine({ line: 'x'.repeat(161) }, facts), null);
  assert.equal(acceptAiLine({ line: '' }, facts), null);
  assert.equal(acceptAiLine({ text: 'wrong field' }, facts), null);
});
