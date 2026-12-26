// Ask the Match: wording for refusal reasons, fact kinds and errors. The
// answer text itself always comes from the server (it is written there from
// stored match data); the client only explains it.

export const REFUSAL_REASONS = Object.freeze({
  insufficient_data: "The match data doesn't hold that. Ask about scores, players, overs, extras, wickets or the result of this playthrough.",
  unsupported_question: "That kind of question isn't supported yet.",
  invalid_selection: "The answer couldn't be checked against the match data, so it isn't shown.",
  incomplete_history: "The stored ball history doesn't add up to the scoreboard right now, so no answer was given. Try again in a moment.",
  history_too_large: 'This playthrough has more balls than can be checked safely, so no answer was given.',
});

export function refusalExplanation(reason) {
  return REFUSAL_REASONS[reason] ?? "This question couldn't be answered from the match data.";
}

export const FACT_KIND_LABELS = Object.freeze({
  match: 'Match',
  result: 'Result',
  target: 'Target',
  innings_total: 'Innings total',
  extras: 'Extras',
  batter: 'Batting',
  bowler: 'Bowling',
  fow: 'Fall of wickets',
  over: 'Over',
  ball: 'Ball',
});

export function factKindLabel(kind) {
  return FACT_KIND_LABELS[kind] ?? 'Match data';
}

// One per supported answer type family; clicking fills the box, never sends.
export const EXAMPLE_QUESTIONS = Object.freeze([
  "What's the score?",
  'What does the chasing side need?',
  'Who is the top scorer?',
  'Who has the best bowling figures?',
  'How many extras have been bowled?',
  'When did the wickets fall?',
]);

const DEFAULT_RATE_LIMIT_SECONDS = 30;

export function describeAskError(error, now = Date.now()) {
  switch (error?.status) {
    case 429: {
      const seconds = Number.isFinite(error.retryAfterSeconds) && error.retryAfterSeconds > 0 ? error.retryAfterSeconds : DEFAULT_RATE_LIMIT_SECONDS;
      return { error: { kind: 'rateLimited', message: "You've asked several questions in a short time." }, cooldownUntil: now + seconds * 1000 };
    }
    case 503:
      return { error: { kind: 'unavailable', message: "Ask the Match is unavailable right now because the AI service isn't responding. Your question is kept; try again shortly." } };
    case 400:
      return { error: { kind: 'invalid', message: error.details?.[0] ? `${error.details[0].charAt(0).toUpperCase()}${error.details[0].slice(1)}.` : 'Questions must be 1 to 300 characters.' } };
    case 401:
      return { error: { kind: 'auth', message: 'Your session has ended. Log in again to ask.' } };
    case 404:
      return { error: { kind: 'notFound', message: 'This match no longer exists.' } };
    default:
      return { error: { kind: error?.kind ?? 'unknown', message: error?.message ?? "Your question couldn't be sent. Try again." } };
  }
}
