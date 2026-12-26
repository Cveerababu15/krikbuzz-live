import { BALLS_PER_OVER, formatOvers, isFirstBallOfInnings, oversToLegalBalls, wicketKindLabel } from './cricket.js';

// The backend has no scorecard endpoint, so batting and bowling figures are
// derived from the ball log of the current cycle with the same rules as the
// server's matchFacts.js:
//   - a wide is not a ball faced; no-ball and every other delivery is
//   - byes and leg byes are not charged to the bowler; wides and no-balls are
//   - a run out is not credited to the bowler
// The derived totals are then checked against the server's innings totals.
// If anything disagrees, the figures are not shown at all.

function battingFigures(inningsBalls) {
  const batters = new Map();
  const entry = (name) => {
    if (!batters.has(name)) {
      batters.set(name, { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, howOut: null });
    }
    return batters.get(name);
  };

  for (const ball of inningsBalls) {
    if (ball.batter) {
      const batter = entry(ball.batter);
      if (ball.extraType !== 'wide') batter.balls += 1;
      batter.runs += ball.batterRuns;
      if (ball.batterRuns === 4) batter.fours += 1;
      if (ball.batterRuns === 6) batter.sixes += 1;
    }
    if (ball.wicket) {
      const playerOut = ball.wicket.playerOut ?? ball.batter;
      if (playerOut) {
        const batter = entry(playerOut);
        batter.out = true;
        batter.howOut =
          ball.wicket.kind === 'runOut'
            ? 'Run out'
            : `${wicketKindLabel(ball.wicket.kind)}${ball.bowler ? ` · b ${ball.bowler}` : ''}`;
      }
    }
  }

  return [...batters.values()].map((batter) => ({
    ...batter,
    strikeRate: batter.balls > 0 ? Math.round((batter.runs / batter.balls) * 10000) / 100 : null,
  }));
}

function bowlingFigures(inningsBalls) {
  const bowlers = new Map();
  for (const ball of inningsBalls) {
    if (!ball.bowler) continue;
    if (!bowlers.has(ball.bowler)) {
      bowlers.set(ball.bowler, { name: ball.bowler, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0, overRuns: new Map() });
    }
    const bowler = bowlers.get(ball.bowler);
    bowler.legalBalls += ball.isLegal ? 1 : 0;
    const charged = ball.batterRuns + (ball.extraType === 'wide' || ball.extraType === 'noBall' ? ball.extraRuns : 0);
    bowler.runs += charged;
    if (ball.extraType === 'wide') bowler.wides += ball.extraRuns;
    if (ball.extraType === 'noBall') bowler.noBalls += ball.extraRuns;
    if (ball.wicket && ball.wicket.kind !== 'runOut') bowler.wickets += 1;

    const over = bowler.overRuns.get(ball.over) ?? { charged: 0, legal: 0 };
    over.charged += charged;
    over.legal += ball.isLegal ? 1 : 0;
    bowler.overRuns.set(ball.over, over);
  }

  return [...bowlers.values()].map(({ overRuns, ...bowler }) => ({
    ...bowler,
    overs: formatOvers(bowler.legalBalls),
    // A maiden: a complete over by this bowler with nothing charged to them.
    maidens: [...overRuns.values()].filter((over) => over.legal >= BALLS_PER_OVER && over.charged === 0).length,
    economy: bowler.legalBalls > 0 ? Math.round(((bowler.runs * BALLS_PER_OVER) / bowler.legalBalls) * 100) / 100 : null,
  }));
}

function fallOfWickets(inningsBalls) {
  return inningsBalls
    .filter((ball) => ball.wicket)
    .map((ball) => ({
      seq: ball.seq,
      wicketNumber: ball.scoreAfter.wickets,
      score: ball.scoreAfter.runs,
      over: formatOvers(ball.scoreAfter.legalBalls),
      player: ball.wicket.playerOut ?? ball.batter,
    }));
}

function totalsFromBalls(inningsBalls) {
  const totals = { runs: 0, wickets: 0, legalBalls: 0, extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 } };
  const field = { wide: 'wides', noBall: 'noBalls', bye: 'byes', legBye: 'legByes' };
  for (const ball of inningsBalls) {
    totals.runs += ball.totalRuns;
    totals.wickets += ball.wicket ? 1 : 0;
    totals.legalBalls += ball.isLegal ? 1 : 0;
    if (field[ball.extraType]) totals.extras[field[ball.extraType]] += ball.extraRuns;
  }
  return totals;
}

function compareTotals(derived, innings) {
  const issues = [];
  const expected = {
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: oversToLegalBalls(innings.overs),
  };
  for (const key of ['runs', 'wickets', 'legalBalls']) {
    if (derived[key] !== expected[key]) issues.push(`${key}: ball log ${derived[key]}, scoreboard ${expected[key]}`);
  }
  for (const key of ['wides', 'noBalls', 'byes', 'legByes']) {
    if (derived.extras[key] !== innings.extras[key]) {
      issues.push(`${key}: ball log ${derived.extras[key]}, scoreboard ${innings.extras[key]}`);
    }
  }
  return issues;
}

// Returns one entry per innings in the summary:
//   { number, battingTeam, bowlingTeam, totals (from the server), status,
//     issues[], batting[], bowling[], fallOfWickets[] }
// status: 'consistent' (figures shown), 'syncing' (the ball log is behind the
// scoreboard for a moment) or 'inconsistent' (figures hidden).
export function deriveScorecard(summary, cycleBalls) {
  if (!summary) return [];

  const balls = cycleBalls.filter((ball) => ball.cycle === summary.cycle);
  const latestBallSeq = balls.length > 0 ? balls[balls.length - 1].seq : null;

  // The ball log must be one unbroken run of seqs.
  let hasGap = false;
  for (let index = 1; index < balls.length; index += 1) {
    if (balls[index].seq !== balls[index - 1].seq + 1) hasGap = true;
  }
  const startsAtCycleStart = balls.length === 0 || (balls[0].innings === 1 && isFirstBallOfInnings(balls[0]));
  const behindScoreboard = latestBallSeq === null ? summary.lastSeq > 0 && balls.length === 0 : latestBallSeq < summary.lastSeq;

  return summary.innings.map((innings, index) => {
    const number = index + 1;
    const inningsBalls = balls.filter((ball) => ball.innings === number);
    const derived = totalsFromBalls(inningsBalls);
    const issues = compareTotals(derived, innings);
    if (hasGap) issues.push('ball log has a gap in sequence numbers');
    if (!startsAtCycleStart) issues.push('ball log does not reach the start of the match');

    let status = 'consistent';
    if (issues.length > 0) status = behindScoreboard && !hasGap ? 'syncing' : 'inconsistent';

    const base = {
      number,
      battingTeam: innings.battingTeam,
      bowlingTeam: innings.bowlingTeam,
      totals: innings,
      status,
      issues,
    };
    if (status !== 'consistent') return { ...base, batting: [], bowling: [], fallOfWickets: [] };
    return {
      ...base,
      batting: battingFigures(inningsBalls),
      bowling: bowlingFigures(inningsBalls),
      fallOfWickets: fallOfWickets(inningsBalls),
    };
  });
}
