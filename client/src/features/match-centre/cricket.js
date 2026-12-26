// Pure cricket helpers for the match centre. The rules mirror the backend's
// scoringEngine.js and matchFacts.js exactly: wides and no-balls are not legal
// balls, a wide or no-ball has the position of the next legal ball, and the
// run rate is rounded to two decimals. Nothing here talks to the network.

export const BALLS_PER_OVER = 6;
export const MAX_WICKETS = 10;

export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

// "6.2" -> 38 legal balls. Anything malformed counts as 0.
export function oversToLegalBalls(overs) {
  const match = /^(\d+)\.([0-5])$/.exec(String(overs ?? ''));
  if (!match) return 0;
  return Number(match[1]) * BALLS_PER_OVER + Number(match[2]);
}

function roundToTwoDecimals(value) {
  return Math.round(value * 100) / 100;
}

export function calculateRunRate(runs, legalBalls) {
  if (legalBalls <= 0) return 0;
  return roundToTwoDecimals((runs * BALLS_PER_OVER) / legalBalls);
}

export function calculateRequiredRunRate(target, runs, legalBallsRemaining) {
  const runsNeeded = target - runs;
  if (runsNeeded <= 0) return 0;
  if (legalBallsRemaining <= 0) return null;
  return roundToTwoDecimals((runsNeeded * BALLS_PER_OVER) / legalBallsRemaining);
}

export function isInningsComplete({ runs, wickets, legalBalls }, oversPerInnings, target) {
  return (
    wickets >= MAX_WICKETS ||
    legalBalls >= oversPerInnings * BALLS_PER_OVER ||
    (target !== null && target !== undefined && runs >= target)
  );
}

export function ballLabel(ball) {
  return `${ball.over}.${ball.ballInOver}`;
}

const WICKET_KIND_LABELS = {
  bowled: 'Bowled',
  caught: 'Caught',
  lbw: 'LBW',
  runOut: 'Run out',
  stumped: 'Stumped',
};

export function wicketKindLabel(kind) {
  return WICKET_KIND_LABELS[kind] ?? 'Out';
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

// Classifies a delivery for the ball chips:
//   kind: 'wicket' | 'six' | 'four' | 'extra' | 'dot' | 'runs'
//   short: the chip text ("W", "6", "4", "1wd", "nb", "2lb", "0", "2")
//   text: a plain description used for screen readers and the ball list
export function describeBall(ball) {
  const { batterRuns, extraType, extraRuns, totalRuns, wicket } = ball;

  let short;
  let text;
  switch (extraType) {
    case 'wide':
      short = `${extraRuns}wd`;
      text = plural(extraRuns, 'wide');
      break;
    case 'noBall':
      short = batterRuns > 0 ? `${batterRuns}nb` : 'nb';
      text = batterRuns > 0 ? `no ball, ${plural(batterRuns, 'run')} off the bat` : 'no ball';
      break;
    case 'bye':
      short = `${extraRuns}b`;
      text = plural(extraRuns, 'bye');
      break;
    case 'legBye':
      short = `${extraRuns}lb`;
      text = plural(extraRuns, 'leg bye');
      break;
    default:
      short = String(batterRuns);
      if (batterRuns === 6) text = 'SIX';
      else if (batterRuns === 4) text = 'FOUR';
      else text = batterRuns === 0 ? 'no run' : plural(batterRuns, 'run');
  }

  let kind;
  if (wicket) kind = 'wicket';
  else if (batterRuns === 6 && (extraType === 'none' || extraType === 'noBall')) kind = 'six';
  else if (batterRuns === 4 && (extraType === 'none' || extraType === 'noBall')) kind = 'four';
  else if (extraType !== 'none') kind = 'extra';
  else if (totalRuns === 0) kind = 'dot';
  else kind = 'runs';

  if (wicket) {
    const howOut = wicketKindLabel(wicket.kind);
    const who = wicket.playerOut ?? ball.batter;
    const runsPart = totalRuns > 0 ? `, ${text}` : '';
    text = `OUT${who ? `, ${who}` : ''} (${howOut})${runsPart}`;
    short = 'W';
  }

  return { kind, short, text };
}

// True for the first delivery of an innings: nothing was scored, lost or
// bowled before it. Used to know that a ball window reaches the cycle start.
export function isFirstBallOfInnings(ball) {
  const { scoreAfter } = ball;
  return (
    scoreAfter.runs === ball.totalRuns &&
    scoreAfter.wickets === (ball.wicket ? 1 : 0) &&
    scoreAfter.legalBalls === (ball.isLegal ? 1 : 0)
  );
}

// Groups balls (ascending seq) into overs: one entry per innings + over, in
// ascending order. runs include extras, the same way predictions are scored.
export function groupBallsIntoOvers(balls) {
  const overs = new Map();
  for (const ball of balls) {
    const key = `${ball.innings}:${ball.over}`;
    let over = overs.get(key);
    if (!over) {
      over = { key, innings: ball.innings, over: ball.over, balls: [], runs: 0, wickets: 0, legalBalls: 0, bowlers: [] };
      overs.set(key, over);
    }
    over.balls.push(ball);
    over.runs += ball.totalRuns;
    over.wickets += ball.wicket ? 1 : 0;
    over.legalBalls += ball.isLegal ? 1 : 0;
    if (ball.bowler && !over.bowlers.includes(ball.bowler)) over.bowlers.push(ball.bowler);
  }
  return [...overs.values()]
    .map((over) => ({ ...over, isComplete: over.legalBalls >= BALLS_PER_OVER }))
    .sort((a, b) => a.innings - b.innings || a.over - b.over);
}

// Which innings extras counter each extra type adds to.
export const EXTRAS_FIELD = { wide: 'wides', noBall: 'noBalls', bye: 'byes', legBye: 'legByes' };

export function totalExtras(extras) {
  return extras.wides + extras.noBalls + extras.byes + extras.legByes;
}

// Applies one live ball to the REST match summary, so the scorebug updates
// without a request. Returns { summary, stale }: stale means the summary can
// no longer be updated locally (an innings or cycle changed, or an innings may
// have ended) and must be fetched again for the authoritative target, result
// and status.
export function applyBallToSummary(summary, ball) {
  if (!summary || ball.seq <= summary.lastSeq) return { summary, stale: false };

  const inningsIndex = ball.innings - 1;
  const innings = summary.innings[inningsIndex];
  if (ball.cycle !== summary.cycle || ball.innings !== summary.currentInnings || !innings) {
    return { summary, stale: true };
  }

  const legalBalls = ball.scoreAfter.legalBalls;
  const extras = { ...innings.extras };
  const extrasField = EXTRAS_FIELD[ball.extraType];
  if (extrasField) extras[extrasField] += ball.extraRuns;

  const updatedInnings = {
    ...innings,
    runs: ball.scoreAfter.runs,
    wickets: ball.scoreAfter.wickets,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(ball.scoreAfter.runs, legalBalls),
    extras,
  };

  const inningsList = summary.innings.slice();
  inningsList[inningsIndex] = updatedInnings;

  const target = summary.target ?? null;
  const ballsLeft = summary.oversPerInnings * BALLS_PER_OVER - legalBalls;
  const requiredRunRate =
    target !== null && ball.innings === 2
      ? calculateRequiredRunRate(target, updatedInnings.runs, ballsLeft)
      : summary.requiredRunRate;

  const ended = isInningsComplete({ runs: updatedInnings.runs, wickets: updatedInnings.wickets, legalBalls }, summary.oversPerInnings, target);

  return {
    summary: {
      ...summary,
      status: summary.status === 'scheduled' ? 'live' : summary.status,
      innings: inningsList,
      requiredRunRate,
      lastSeq: ball.seq,
    },
    stale: ended || summary.status === 'scheduled',
  };
}

// Everything the scorebug and chase strip show, derived from the summary.
export function deriveScoreView(summary) {
  if (!summary) return null;
  const currentIndex = Math.max(0, (summary.currentInnings ?? 1) - 1);
  const current = summary.innings[currentIndex] ?? null;
  const legalBalls = current ? oversToLegalBalls(current.overs) : 0;
  const totalBalls = summary.oversPerInnings * BALLS_PER_OVER;

  let chase = null;
  if (summary.target !== null && summary.target !== undefined && summary.currentInnings === 2 && current) {
    const runsNeeded = Math.max(summary.target - current.runs, 0);
    chase = {
      target: summary.target,
      runsNeeded,
      ballsLeft: Math.max(totalBalls - legalBalls, 0),
      requiredRunRate: summary.requiredRunRate,
    };
  }

  return {
    current,
    currentInnings: summary.currentInnings,
    legalBalls,
    totalBalls,
    oversProgress: totalBalls > 0 ? Math.min(legalBalls / totalBalls, 1) : 0,
    chase,
  };
}

// Team score for one team across the innings list (each team bats once).
export function inningsForTeam(summary, team) {
  return summary?.innings.find((innings) => innings.battingTeam === team) ?? null;
}

// The deliveries of the over in progress (or the last over bowled).
export function currentOverBalls(balls) {
  const last = balls[balls.length - 1];
  if (!last) return [];
  const result = [];
  for (let index = balls.length - 1; index >= 0; index -= 1) {
    const ball = balls[index];
    if (ball.innings !== last.innings || ball.over !== last.over) break;
    result.unshift(ball);
  }
  return result;
}
