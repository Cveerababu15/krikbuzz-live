import { BALLS_PER_OVER, calculateRunRate, calculateRequiredRunRate } from '../services/scoringEngine.js';

// Weighted odds for each outcome, roughly a T20 profile. Only the relative
// sizes matter: pickWeighted divides by the total.
export const PHASE_WEIGHTS = {
  powerplay: { dot: 36, one: 30, two: 6, three: 1, four: 14, six: 3, wicket: 4, wide: 3.5, noBall: 0.7, bye: 0.6, legBye: 1.2 },
  middle: { dot: 34, one: 38, two: 8, three: 1, four: 8, six: 3, wicket: 3.5, wide: 2.5, noBall: 0.5, bye: 0.6, legBye: 1 },
  death: { dot: 28, one: 30, two: 9, three: 1, four: 12, six: 8, wicket: 6, wide: 3, noBall: 0.8, bye: 0.6, legBye: 1.6 },
};

// When the chasing side needs far more than it is scoring, it takes more risks.
const CHASE_PRESSURE_GAP = 2;
const CHASE_MULTIPLIERS = { dot: 0.85, one: 0.9, four: 1.3, six: 1.5, wicket: 1.25 };

const RUNS_BY_OUTCOME = { dot: 0, one: 1, two: 2, three: 3, four: 4, six: 6 };
const WICKET_KIND_WEIGHTS = { caught: 55, bowled: 20, lbw: 15, runOut: 7, stumped: 3 };
const WIDE_EXTRA_RUN_WEIGHTS = { 1: 90, 2: 5, 5: 5 }; // 5 = the penalty plus a boundary
const STUMPED_OFF_WIDE_CHANCE = 0.02;
const NO_BALL_BATTER_RUN_WEIGHTS = { 0: 40, 1: 30, 2: 8, 4: 15, 6: 7 };
const BYE_EXTRA_RUN_WEIGHTS = { 1: 75, 2: 15, 4: 10 };

export function pickWeighted(weights, random) {
  const entries = Object.entries(weights);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [key, weight] of entries) {
    roll -= weight;
    if (roll < 0) {
      return key;
    }
  }
  return entries[entries.length - 1][0];
}

// Powerplay is the first 30% of the overs and the death the last 25%, so short
// test matches still have sensible phases (20 overs: 1-6, 7-15, 16-20).
export function phaseForOver(over, oversPerInnings) {
  if (over < Math.ceil(oversPerInnings * 0.3)) {
    return 'powerplay';
  }
  if (over >= oversPerInnings - Math.ceil(oversPerInnings * 0.25)) {
    return 'death';
  }
  return 'middle';
}

function isUnderChasePressure({ target, runs, legalBalls, oversPerInnings }) {
  if (target === null) {
    return false;
  }
  const ballsRemaining = oversPerInnings * BALLS_PER_OVER - legalBalls;
  const requiredRate = calculateRequiredRunRate(target, runs, ballsRemaining);
  return requiredRate !== null && requiredRate - calculateRunRate(runs, legalBalls) > CHASE_PRESSURE_GAP;
}

export function outcomeWeightsFor(situation) {
  const over = Math.floor(situation.legalBalls / BALLS_PER_OVER);
  const weights = { ...PHASE_WEIGHTS[phaseForOver(over, situation.oversPerInnings)] };
  if (isUnderChasePressure(situation)) {
    for (const [outcome, multiplier] of Object.entries(CHASE_MULTIPLIERS)) {
      weights[outcome] *= multiplier;
    }
  }
  return weights;
}

// Returns one delivery in the format recordDelivery accepts. Every combination
// generated here is allowed by validateDelivery. In version 1 a wicket never
// has completed runs, so strike after a dismissal stays simple and correct.
//
// situation: { oversPerInnings, legalBalls, runs, target (null in innings 1), striker, bowler }
export function generateDelivery(situation, random) {
  const names = { batter: situation.striker, bowler: situation.bowler };
  const outcome = pickWeighted(outcomeWeightsFor(situation), random);

  if (outcome in RUNS_BY_OUTCOME) {
    return { batterRuns: RUNS_BY_OUTCOME[outcome], ...names };
  }

  switch (outcome) {
    case 'wicket':
      return {
        batterRuns: 0,
        wicket: { kind: pickWeighted(WICKET_KIND_WEIGHTS, random), playerOut: situation.striker },
        ...names,
      };
    case 'wide':
      if (random() < STUMPED_OFF_WIDE_CHANCE) {
        return {
          extraType: 'wide',
          extraRuns: 1,
          wicket: { kind: 'stumped', playerOut: situation.striker },
          ...names,
        };
      }
      return { extraType: 'wide', extraRuns: Number(pickWeighted(WIDE_EXTRA_RUN_WEIGHTS, random)), ...names };
    case 'noBall':
      return {
        extraType: 'noBall',
        extraRuns: 1,
        batterRuns: Number(pickWeighted(NO_BALL_BATTER_RUN_WEIGHTS, random)),
        ...names,
      };
    default: // bye or legBye
      return { extraType: outcome, extraRuns: Number(pickWeighted(BYE_EXTRA_RUN_WEIGHTS, random)), ...names };
  }
}

// Deterministic random numbers in [0, 1) for tests (mulberry32).
export function createSeededRandom(seed) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

// Waits only for what is left of the interval, so balls stay about intervalMs
// apart however long the previous save took.
export function nextDelay(intervalMs, elapsedMs) {
  return Math.max(0, intervalMs - elapsedMs);
}
