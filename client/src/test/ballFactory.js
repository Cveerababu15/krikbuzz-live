// Builds ball messages exactly as the server would: positions from legal balls
// already bowled, scoreAfter running totals, wides/no-balls not legal.
// Deliveries: { runs, extra: 'wide'|'noBall'|'bye'|'legBye', extraRuns, wicket, batter, bowler }

export function createInningsBuilder({ matchId = 'demo', cycle = 1, innings = 1, startSeq = 1 } = {}) {
  let seq = startSeq;
  const score = { runs: 0, wickets: 0, legalBalls: 0 };

  return function bowl({ runs = 0, extra = 'none', extraRuns, wicket = null, batter = 'A. Batter', bowler = 'B. Bowler' } = {}) {
    const isLegal = extra !== 'wide' && extra !== 'noBall';
    const extraAmount = extra === 'none' ? 0 : (extraRuns ?? (extra === 'wide' || extra === 'noBall' ? 1 : runs));
    const batterRuns = extra === 'bye' || extra === 'legBye' || extra === 'wide' ? 0 : runs;
    const over = Math.floor(score.legalBalls / 6);
    const ballInOver = (score.legalBalls % 6) + 1;
    const totalRuns = batterRuns + extraAmount;
    score.runs += totalRuns;
    score.wickets += wicket ? 1 : 0;
    score.legalBalls += isLegal ? 1 : 0;
    const ball = {
      matchId,
      seq,
      cycle,
      innings,
      over,
      ballInOver,
      batterRuns,
      extraType: extra,
      extraRuns: extraAmount,
      totalRuns,
      isLegal,
      wicket,
      batter,
      bowler,
      scoreAfter: { ...score },
      createdAt: '2026-12-26T10:00:00.000Z',
    };
    seq += 1;
    return ball;
  };
}

export function inningsTotals(balls) {
  const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0 };
  const field = { wide: 'wides', noBall: 'noBalls', bye: 'byes', legBye: 'legByes' };
  for (const ball of balls) if (field[ball.extraType]) extras[field[ball.extraType]] += ball.extraRuns;
  const last = balls[balls.length - 1];
  const legal = last ? last.scoreAfter.legalBalls : 0;
  return {
    runs: last ? last.scoreAfter.runs : 0,
    wickets: last ? last.scoreAfter.wickets : 0,
    overs: `${Math.floor(legal / 6)}.${legal % 6}`,
    extras,
  };
}

export function makeSummary({ balls = [], cycle = 1, status = 'live', currentInnings = 1, innings, target = null, requiredRunRate = null, lastSeq } = {}) {
  const inningsList = innings ?? [
    {
      battingTeam: 'Mumbai Mavericks',
      bowlingTeam: 'Chennai Chargers',
      ...inningsTotals(balls.filter((ball) => ball.innings === 1)),
      runRate: 0,
      isComplete: false,
    },
  ];
  return {
    id: 'demo',
    teamA: 'Mumbai Mavericks',
    teamB: 'Chennai Chargers',
    oversPerInnings: 20,
    status,
    cycle,
    currentInnings,
    innings: inningsList,
    target,
    requiredRunRate,
    lastSeq: lastSeq ?? (balls.length > 0 ? balls[balls.length - 1].seq : 0),
    result: null,
    startedAt: '2026-12-26T09:00:00.000Z',
    completedAt: null,
  };
}
