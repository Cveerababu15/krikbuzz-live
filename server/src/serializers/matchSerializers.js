import {
  formatOvers,
  calculateRunRate,
  calculateTarget,
  calculateRequiredRunRate,
  BALLS_PER_OVER,
} from '../services/scoringEngine.js';

// Explicit allowlists: only the fields listed here reach clients, so internal
// fields (_id, __v, the Ball's ObjectId reference) and any future model fields
// are never exposed by accident.

function toInningsResponse(innings) {
  return {
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    runs: innings.runs,
    wickets: innings.wickets,
    overs: formatOvers(innings.legalBalls),
    runRate: calculateRunRate(innings.runs, innings.legalBalls),
    extras: {
      wides: innings.extras.wides,
      noBalls: innings.extras.noBalls,
      byes: innings.extras.byes,
      legByes: innings.extras.legByes,
    },
    isComplete: innings.isComplete,
  };
}

export function toMatchResponse(match) {
  const [firstInnings, secondInnings] = match.innings;
  const target = secondInnings ? calculateTarget(firstInnings) : null;
  const isChasing = match.status === 'live' && Boolean(secondInnings);
  const legalBallsRemaining = isChasing
    ? match.oversPerInnings * BALLS_PER_OVER - secondInnings.legalBalls
    : 0;

  return {
    id: match.publicId,
    teamA: match.teamA,
    teamB: match.teamB,
    oversPerInnings: match.oversPerInnings,
    status: match.status,
    cycle: match.cycle,
    currentInnings: match.currentInnings,
    innings: match.innings.map(toInningsResponse),
    target,
    requiredRunRate: isChasing
      ? calculateRequiredRunRate(target, secondInnings.runs, legalBallsRemaining)
      : null,
    lastSeq: match.lastSeq,
    result: match.result,
    startedAt: match.startedAt,
    completedAt: match.completedAt,
  };
}

export function toBallResponse(ball, matchId) {
  return {
    matchId,
    seq: ball.seq,
    cycle: ball.cycle,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    batterRuns: ball.batterRuns,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    wicket: ball.wicket ? { kind: ball.wicket.kind, playerOut: ball.wicket.playerOut } : null,
    batter: ball.batter,
    bowler: ball.bowler,
    scoreAfter: {
      runs: ball.scoreAfter.runs,
      wickets: ball.scoreAfter.wickets,
      legalBalls: ball.scoreAfter.legalBalls,
    },
    createdAt: ball.createdAt,
  };
}

// The facts about the match that a ball's commentary needs, for the innings the
// ball belongs to.
export function toMatchSummary(match, inningsNumber) {
  const innings = match.innings?.[inningsNumber - 1];
  return {
    teamA: match.teamA ?? null,
    teamB: match.teamB ?? null,
    oversPerInnings: match.oversPerInnings ?? null,
    battingTeam: innings?.battingTeam ?? null,
    bowlingTeam: innings?.bowlingTeam ?? null,
    target: inningsNumber === 2 && match.innings?.[0] ? calculateTarget(match.innings[0]) : null,
    result: match.result ?? null,
  };
}
