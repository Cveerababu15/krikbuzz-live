// Pure cricket scoring rules: no database access, so every function can be
// unit-tested directly and reused by the match service, simulator and AI features.

export const BALLS_PER_OVER = 6;
export const MAX_WICKETS = 10;
export const EXTRA_TYPES = ['none', 'wide', 'noBall', 'bye', 'legBye'];
export const WICKET_KINDS = ['bowled', 'caught', 'lbw', 'runOut', 'stumped'];

const EXTRAS_COUNTER_BY_TYPE = {
  wide: 'wides',
  noBall: 'noBalls',
  bye: 'byes',
  legBye: 'legByes',
};

export function createInningsState(battingTeam, bowlingTeam) {
  return {
    battingTeam,
    bowlingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    isComplete: false,
  };
}

export function calculateDelivery({ batterRuns, extraType, extraRuns, wicket }) {
  return {
    totalRuns: batterRuns + extraRuns,
    isLegal: extraType !== 'wide' && extraType !== 'noBall',
    isWicket: Boolean(wicket),
  };
}

// Position of a delivery from the legal balls already bowled in the innings.
// Wides and no-balls take the slot of the next legal ball, so a wide bowled
// after 6.3 is shown as 6.4, and so is the legal ball that follows it.
export function getDeliveryPosition(legalBallsBefore) {
  return {
    over: Math.floor(legalBallsBefore / BALLS_PER_OVER),
    ballInOver: (legalBallsBefore % BALLS_PER_OVER) + 1,
  };
}

// Returns a new innings state; the one passed in is not modified.
export function applyDelivery(innings, delivery) {
  const { totalRuns, isLegal, isWicket } = calculateDelivery(delivery);

  const extras = { ...innings.extras };
  const extrasCounter = EXTRAS_COUNTER_BY_TYPE[delivery.extraType];
  if (extrasCounter) {
    extras[extrasCounter] += delivery.extraRuns;
  }

  const legalBalls = innings.legalBalls + (isLegal ? 1 : 0);

  return {
    innings: {
      ...innings,
      runs: innings.runs + totalRuns,
      wickets: innings.wickets + (isWicket ? 1 : 0),
      legalBalls,
      extras,
    },
    totalRuns,
    isLegal,
    overCompleted: isLegal && legalBalls % BALLS_PER_OVER === 0,
  };
}

export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

function roundToTwoDecimals(value) {
  return Math.round(value * 100) / 100;
}

export function calculateRunRate(runs, legalBalls) {
  if (legalBalls === 0) {
    return 0;
  }
  return roundToTwoDecimals((runs * BALLS_PER_OVER) / legalBalls);
}

// Returns null when no legal balls remain, because no rate can be calculated.
export function calculateRequiredRunRate(target, runs, legalBallsRemaining) {
  const runsNeeded = target - runs;
  if (runsNeeded <= 0) {
    return 0;
  }
  if (legalBallsRemaining <= 0) {
    return null;
  }
  return roundToTwoDecimals((runsNeeded * BALLS_PER_OVER) / legalBallsRemaining);
}

export function calculateTarget(firstInnings) {
  return firstInnings.runs + 1;
}

// target is null during the first innings.
export function isInningsComplete(innings, oversPerInnings, target) {
  const allOut = innings.wickets >= MAX_WICKETS;
  const oversFinished = innings.legalBalls >= oversPerInnings * BALLS_PER_OVER;
  const targetReached = target !== null && innings.runs >= target;
  return allOut || oversFinished || targetReached;
}

function pluralize(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function determineResult(firstInnings, secondInnings) {
  const target = calculateTarget(firstInnings);

  // Reaching the target is checked first: the chasing side wins even if a
  // wicket fell on the winning delivery. That wicket still counts, so the
  // margin is kept at 1 or more rather than reporting "won by 0 wickets".
  if (secondInnings.runs >= target) {
    const wicketsInHand = Math.max(MAX_WICKETS - secondInnings.wickets, 1);
    return `${secondInnings.battingTeam} won by ${pluralize(wicketsInHand, 'wicket')}`;
  }

  if (secondInnings.runs === firstInnings.runs) {
    return 'Match tied';
  }

  const runMargin = firstInnings.runs - secondInnings.runs;
  return `${firstInnings.battingTeam} won by ${pluralize(runMargin, 'run')}`;
}
