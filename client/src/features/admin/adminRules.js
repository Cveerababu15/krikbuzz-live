// Pure helpers for the admin dashboard. Everything here is derived from the
// existing public endpoints; nothing is an official status from the server.

export const SIMULATOR_INTERVAL_MS = 2500;
export const IDLE_AFTER_MS = 10000; // four missed balls

// Simulator heartbeat for one match from its latest ball's createdAt.
// Uses this browser's clock against the server's timestamps, so it is approximate.
export function heartbeat(match, latestBallAt, now = Date.now()) {
  if (match.status !== 'live') return { state: 'notLive', label: match.status === 'completed' ? 'Match completed' : 'Not started', ageMs: null };
  if (!latestBallAt) return { state: 'waiting', label: 'No balls yet', ageMs: null };
  const ageMs = Math.max(0, now - new Date(latestBallAt).getTime());
  if (ageMs > IDLE_AFTER_MS) return { state: 'idle', label: `Idle: last ball ${formatAge(ageMs)} ago`, ageMs };
  return { state: 'bowling', label: `Bowling: last ball ${formatAge(ageMs)} ago`, ageMs };
}

export function formatAge(ms) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export function formatUptime(seconds) {
  if (!Number.isFinite(seconds)) return '–';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds % 60}s`;
}

// The server asks the AI for commentary only on notable balls (a wicket, or a
// four or six off the bat; also the ball ending an innings or the match,
// which can't be recognised from the ball alone and is not counted here).
export function isNotableBall(ball) {
  const offTheBat = ball.extraType === 'none' || ball.extraType === 'noBall';
  return Boolean(ball.wicket) || (offTheBat && (ball.batterRuns === 4 || ball.batterRuns === 6));
}

// Of the recent notable balls that already have a line, how many lines came
// from the AI. An indicator only: AI lines stopping usually means Gemini is
// unavailable or disabled (then chat and Ask answer 503 too).
export function aiActivity(balls, commentary) {
  const lineBySeq = new Map(commentary.map((line) => [line.seq, line]));
  const notable = balls.filter(isNotableBall).filter((ball) => lineBySeq.has(ball.seq));
  const ai = notable.filter((ball) => lineBySeq.get(ball.seq).source === 'ai').length;
  let state = 'active';
  if (notable.length === 0) state = 'noData';
  else if (ai === 0) state = 'none';
  else if (ai < notable.length) state = 'partial';
  return { notable: notable.length, ai, state };
}

export const AI_ACTIVITY_TEXT = {
  noData: 'No notable balls (wickets, fours, sixes) with commentary yet.',
  none: 'No AI lines on recent notable balls: Gemini may be unavailable or disabled. Fan chat and Ask the Match would answer 503.',
  partial: 'Some recent notable balls fell back to templates (the AI was busy, slow or rate-limited).',
  active: 'The AI is writing commentary for notable balls.',
};
