// Unit tests for the simulator's delivery generator and squads (no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHASE_WEIGHTS,
  generateDelivery,
  createSeededRandom,
  nextDelay,
  phaseForOver,
  outcomeWeightsFor,
  pickWeighted,
} from '../src/simulator/deliveryGenerator.js';
import { getSquad, bowlerForOver } from '../src/simulator/players.js';
import { validateDelivery } from '../src/validators/deliveryValidators.js';

function situation(overrides = {}) {
  return {
    oversPerInnings: 20,
    legalBalls: 0,
    runs: 0,
    target: null,
    striker: 'Arjun Mehta',
    bowler: 'Karthik Raman',
    ...overrides,
  };
}

function generateMany(count, overrides, seed = 42) {
  const random = createSeededRandom(seed);
  return Array.from({ length: count }, (_, index) =>
    generateDelivery(situation({ legalBalls: index % 120, ...overrides }), random)
  );
}

test('10,000 generated deliveries all pass validateDelivery', () => {
  const deliveries = [
    ...generateMany(5000, {}),
    ...generateMany(5000, { target: 200, runs: 40, legalBalls: 60 }, 7),
  ];

  for (const delivery of deliveries) {
    assert.doesNotThrow(() => validateDelivery(delivery), JSON.stringify(delivery));
  }
});

test('only the supported combinations are generated', () => {
  const deliveries = generateMany(20000, {});
  const seen = new Set();

  for (const delivery of deliveries) {
    const extraType = delivery.extraType ?? 'none';
    seen.add(extraType);
    assert.notEqual(delivery.batterRuns, 5);
    if (delivery.wicket) {
      assert.equal(delivery.batterRuns ?? 0, 0, 'a wicket never has completed runs');
      assert.equal(delivery.wicket.playerOut, 'Arjun Mehta');
      if (extraType === 'wide') {
        assert.equal(delivery.wicket.kind, 'stumped');
        assert.equal(delivery.extraRuns, 1);
      }
    }
    if (extraType === 'wide') assert.ok([1, 2, 5].includes(delivery.extraRuns));
    if (extraType === 'noBall') {
      assert.equal(delivery.extraRuns, 1);
      assert.ok([0, 1, 2, 4, 6].includes(delivery.batterRuns));
    }
    if (extraType === 'bye' || extraType === 'legBye') assert.ok([1, 2, 4].includes(delivery.extraRuns));
    assert.equal(delivery.batter, 'Arjun Mehta');
    assert.equal(delivery.bowler, 'Karthik Raman');
  }

  assert.deepEqual([...seen].sort(), ['bye', 'legBye', 'noBall', 'none', 'wide']);
});

test('outcome frequencies follow the phase weights', () => {
  const random = createSeededRandom(2026);
  const samples = 40000;
  const share = (weights, outcome) => weights[outcome] / Object.values(weights).reduce((a, b) => a + b, 0);

  for (const phase of ['middle', 'death']) {
    const weights = PHASE_WEIGHTS[phase];
    const counts = {};
    for (let index = 0; index < samples; index += 1) {
      const outcome = pickWeighted(weights, random);
      counts[outcome] = (counts[outcome] ?? 0) + 1;
    }
    for (const outcome of ['dot', 'one', 'four', 'six', 'wicket']) {
      assert.ok(
        Math.abs(counts[outcome] / samples - share(weights, outcome)) < 0.01,
        `${phase} ${outcome}: ${counts[outcome] / samples} vs ${share(weights, outcome)}`
      );
    }
  }

  const sixesAtDeath = generateMany(10000, { legalBalls: 100 }).filter((d) => d.batterRuns === 6 && !d.extraType);
  const sixesInMiddle = generateMany(10000, { legalBalls: 60 }).filter((d) => d.batterRuns === 6 && !d.extraType);
  assert.ok(sixesAtDeath.length > sixesInMiddle.length * 2);
});

test('phases scale with the match length', () => {
  assert.deepEqual([0, 5, 6, 14, 15, 19].map((over) => phaseForOver(over, 20)), [
    'powerplay', 'powerplay', 'middle', 'middle', 'death', 'death',
  ]);
  assert.equal(phaseForOver(0, 1), 'powerplay');
});

test('a side far behind the required rate takes more risks', () => {
  const calm = outcomeWeightsFor(situation({ target: 150, runs: 80, legalBalls: 60 }));
  const pressure = outcomeWeightsFor(situation({ target: 200, runs: 60, legalBalls: 60 }));

  assert.deepEqual(calm, PHASE_WEIGHTS.middle);
  assert.ok(pressure.six > calm.six);
  assert.ok(pressure.wicket > calm.wicket);
  assert.ok(pressure.dot < calm.dot);
});

test('the same seed always produces the same deliveries', () => {
  assert.deepEqual(generateMany(200, {}, 99), generateMany(200, {}, 99));
  assert.notDeepEqual(generateMany(200, {}, 99), generateMany(200, {}, 100));
});

test('nextDelay waits only for what is left of the interval', () => {
  assert.equal(nextDelay(2500, 150), 2350);
  assert.equal(nextDelay(2500, 2500), 0);
  assert.equal(nextDelay(2500, 4000), 0);
});

test('bowler rotation: no consecutive overs and at most 4 overs each in 20', () => {
  const squad = getSquad('Chennai Chargers');
  const bowlers = Array.from({ length: 20 }, (_, over) => bowlerForOver(squad, over));

  for (let over = 1; over < 20; over += 1) {
    assert.notEqual(bowlers[over], bowlers[over - 1]);
  }
  const overs = {};
  for (const bowler of bowlers) overs[bowler] = (overs[bowler] ?? 0) + 1;
  assert.deepEqual(Object.values(overs), [4, 4, 4, 4, 4]);
});

test('unknown teams get generic player names', () => {
  const squad = getSquad('Delhi');
  assert.equal(squad.battingOrder.length, 11);
  assert.equal(squad.battingOrder[0], 'Delhi Player 1');
  assert.deepEqual(squad.bowlers, ['Delhi Player 7', 'Delhi Player 8', 'Delhi Player 9', 'Delhi Player 10', 'Delhi Player 11']);
});
