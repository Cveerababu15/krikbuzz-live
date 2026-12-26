// A key that changes whenever prediction results can change: an over is
// completed (the sixth legal ball), the innings changes, a new cycle starts,
// or the match status changes (e.g. the match completes). Predictions are
// settled on the server just after such a ball, and nothing is pushed over the
// WebSocket when that happens, so features watching this key re-fetch.
export function overCompletionKey(summary, balls) {
  if (!summary) return null;
  const last = balls[balls.length - 1];
  const completedOvers = last ? Math.floor(last.scoreAfter.legalBalls / 6) : 0;
  return [summary.cycle, summary.currentInnings, summary.status, last?.cycle ?? 0, last?.innings ?? 0, completedOvers].join('|');
}
