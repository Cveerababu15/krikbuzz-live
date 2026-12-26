// Prediction rules, mirroring server/src/services/predictionScoring.js and the
// over lock in predictionService.js. The server stays the authority: anything
// decided here only shapes the form, and a 409 from the server always wins.

export const BUCKETS = Object.freeze([
  { value: '0-5', label: '0–5', description: '0 to 5 runs' },
  { value: '6-10', label: '6–10', description: '6 to 10 runs' },
  { value: '11+', label: '11+', description: '11 or more runs' },
]);
export const POINTS = Object.freeze({ exact: 10, adjacent: 3, miss: 0 });
export const SELECTABLE_OVERS = 3;

const BUCKET_VALUES = BUCKETS.map((bucket) => bucket.value);

export function bucketLabel(value) {
  return BUCKETS.find((bucket) => bucket.value === value)?.label ?? value;
}

// Runs include extras, as the server scores them.
export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function pointsFor(predicted, actual) {
  const distance = Math.abs(BUCKET_VALUES.indexOf(predicted) - BUCKET_VALUES.indexOf(actual));
  if (distance === 0) return POINTS.exact;
  if (distance === 1) return POINTS.adjacent;
  return POINTS.miss;
}

// Which overs can still be predicted. An over closes as soon as any delivery
// carrying its number exists in this cycle and innings, a wide or no-ball
// included (wides carry the number of the over they are bowled in).
//   status: 'open' | 'notLive' | 'completed' | 'inningsBreak' | 'syncing'
//   innings, openOvers (0-based), current: { innings, over } of the last ball
export function predictionWindow(summary, balls) {
  if (!summary) return { status: 'notLive', innings: null, openOvers: [], current: null };
  if (summary.status === 'completed') return { status: 'completed', innings: null, openOvers: [], current: null };
  if (summary.status !== 'live') return { status: 'notLive', innings: null, openOvers: [], current: null };

  const innings = summary.currentInnings ?? 1;
  const cycleBalls = balls.filter((ball) => ball.cycle === summary.cycle);
  const last = cycleBalls[cycleBalls.length - 1] ?? null;

  // A ball from a later innings than the summary knows: wait for the refresh.
  if (last && last.innings > innings) return { status: 'syncing', innings, openOvers: [], current: { innings: last.innings, over: last.over } };
  if (summary.innings[innings - 1]?.isComplete) return { status: 'inningsBreak', innings, openOvers: [], current: null };

  const lastInInnings = [...cycleBalls].reverse().find((ball) => ball.innings === innings) ?? null;
  const startedThrough = lastInInnings ? lastInInnings.over : -1;
  const openOvers = [];
  for (let over = startedThrough + 1; over < summary.oversPerInnings; over += 1) openOvers.push(over);
  return {
    status: openOvers.length > 0 ? 'open' : 'inningsBreak',
    innings,
    openOvers,
    current: lastInInnings ? { innings, over: lastInInnings.over } : null,
  };
}

// A pending prediction that should already have been settled: its cycle or
// innings is over, the match is completed, or its over has finished (an over
// before the one in progress, or the over whose sixth legal ball was just
// bowled). The over in progress is not finished.
export function isOverdue(prediction, summary, balls) {
  if (prediction.status !== 'pending' || !summary) return false;
  if (prediction.cycle < summary.cycle || summary.status === 'completed') return true;
  if (prediction.innings < (summary.currentInnings ?? 1)) return true;
  if (prediction.innings > (summary.currentInnings ?? 1)) return false;
  const last = [...balls].reverse().find((ball) => ball.cycle === summary.cycle && ball.innings === prediction.innings);
  if (!last) return false;
  const lastOverFinished = last.isLegal && last.scoreAfter.legalBalls % 6 === 0;
  const finishedThrough = lastOverFinished ? last.over : last.over - 1;
  return prediction.over <= finishedThrough;
}

const ERROR_MESSAGES = {
  'Predictions for this over are closed': { kind: 'closed', message: 'That over has already started, so predictions for it are closed.' },
  'Prediction already submitted for this over': { kind: 'duplicate', message: "You've already predicted this over." },
  'Match is not live': { kind: 'notLive', message: 'Predictions are only open while the match is live.' },
  'Predictions are only open for the current innings': { kind: 'wrongInnings', message: 'Predictions are only open for the current innings.' },
};

// Turns an ApiError from POST /predictions into what the form shows.
export function describePredictionError(error) {
  if (error?.status === 409) return ERROR_MESSAGES[error.message] ?? { kind: 'conflict', message: error.message };
  if (error?.status === 400) return { kind: 'invalid', message: error.details?.[0] ?? 'That prediction is not valid.' };
  if (error?.status === 401) return { kind: 'auth', message: 'Your session has ended. Log in again to predict.' };
  if (error?.status === 403) return { kind: 'forbidden', message: 'Only fan accounts can make predictions.' };
  if (error?.status === 404) return { kind: 'notFound', message: 'This match no longer exists.' };
  return { kind: error?.kind ?? 'unknown', message: error?.message ?? 'Your prediction could not be saved. Try again.' };
}
