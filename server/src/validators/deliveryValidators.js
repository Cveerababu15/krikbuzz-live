import { ApiError } from '../utils/ApiError.js';
import { EXTRA_TYPES, WICKET_KINDS } from '../services/scoringEngine.js';

const PLAYER_NAME_MAX_LENGTH = 50;

// The simplified rules for each delivery type. A wicket on a bye or leg-bye
// can only be a run out, because the ball did not hit the bat or the stumps.
const DELIVERY_RULES = {
  none: { minExtraRuns: 0, maxExtraRuns: 0, batterCanScore: true, allowedWickets: WICKET_KINDS },
  wide: { minExtraRuns: 1, maxExtraRuns: 5, batterCanScore: false, allowedWickets: ['stumped', 'runOut'] },
  noBall: { minExtraRuns: 1, maxExtraRuns: 1, batterCanScore: true, allowedWickets: ['runOut'] },
  bye: { minExtraRuns: 1, maxExtraRuns: 4, batterCanScore: false, allowedWickets: ['runOut'] },
  legBye: { minExtraRuns: 1, maxExtraRuns: 4, batterCanScore: false, allowedWickets: ['runOut'] },
};

function isWholeNumberInRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function readOptionalName(value, fieldName, errors) {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > PLAYER_NAME_MAX_LENGTH) {
    errors.push(`${fieldName} must be a non-empty string of at most ${PLAYER_NAME_MAX_LENGTH} characters`);
    return null;
  }
  return value.trim();
}

function readWicket(wicketInput, rules, extraType, errors) {
  if (wicketInput === undefined || wicketInput === null) {
    return null;
  }
  if (typeof wicketInput !== 'object' || Array.isArray(wicketInput)) {
    errors.push('wicket must be an object');
    return null;
  }
  if (!WICKET_KINDS.includes(wicketInput.kind)) {
    errors.push(`wicket.kind must be one of: ${WICKET_KINDS.join(', ')}`);
    return null;
  }
  if (!rules.allowedWickets.includes(wicketInput.kind)) {
    errors.push(`wicket.kind "${wicketInput.kind}" is not possible on a ${extraType} delivery`);
    return null;
  }
  return {
    kind: wicketInput.kind,
    playerOut: readOptionalName(wicketInput.playerOut, 'wicket.playerOut', errors),
  };
}

// Returns a new object containing only what a client may supply. Calculated
// fields (seq, cycle, innings, over, ballInOver, totalRuns, isLegal,
// scoreAfter) are never copied from the input: the service derives them.
export function validateDelivery(input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ApiError(400, 'Invalid delivery', ['delivery must be an object']);
  }

  const errors = [];
  const extraType = input.extraType ?? 'none';
  // Object.hasOwn rejects inherited keys such as "toString" or "constructor".
  const rules = Object.hasOwn(DELIVERY_RULES, extraType) ? DELIVERY_RULES[extraType] : null;

  if (!rules) {
    throw new ApiError(400, 'Invalid delivery', [`extraType must be one of: ${EXTRA_TYPES.join(', ')}`]);
  }

  const batterRuns = input.batterRuns ?? 0;
  if (!isWholeNumberInRange(batterRuns, 0, 6)) {
    errors.push('batterRuns must be a whole number from 0 to 6');
  } else if (batterRuns > 0 && !rules.batterCanScore) {
    errors.push(`batterRuns must be 0 on a ${extraType} delivery`);
  }

  // Wides and no-balls default to the 1-run penalty; byes and leg-byes to 1 run.
  const extraRuns = input.extraRuns ?? rules.minExtraRuns;
  if (!isWholeNumberInRange(extraRuns, rules.minExtraRuns, rules.maxExtraRuns)) {
    const allowedRange =
      rules.minExtraRuns === rules.maxExtraRuns
        ? `exactly ${rules.minExtraRuns}`
        : `from ${rules.minExtraRuns} to ${rules.maxExtraRuns}`;
    errors.push(`extraRuns must be ${allowedRange} on a ${extraType} delivery`);
  }

  const wicket = readWicket(input.wicket, rules, extraType, errors);
  const batter = readOptionalName(input.batter, 'batter', errors);
  const bowler = readOptionalName(input.bowler, 'bowler', errors);

  if (errors.length > 0) {
    throw new ApiError(400, 'Invalid delivery', errors);
  }

  return { batterRuns, extraType, extraRuns, wicket, batter, bowler };
}
