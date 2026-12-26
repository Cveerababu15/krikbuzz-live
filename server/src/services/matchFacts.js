// Pure functions that turn a match and the complete ball history of its
// current cycle into numbered facts for Ask the Match. Every fact is derived
// from stored data only; commentary, chat and predictions are never used.
import { formatOvers, calculateRunRate, calculateTarget, determineResult, BALLS_PER_OVER } from './scoringEngine.js';
import { describeOutcome } from './commentaryTemplates.js';

const EXTRAS_FIELD = { wide: 'wides', noBall: 'noBalls', bye: 'byes', legBye: 'legByes' };

export function playerKey(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function overLabel(ball) {
  return `${ball.over}.${ball.ballInOver}`;
}

// Problems that make the stored history unsafe to answer from. An empty list
// means the balls are complete and agree with the stored scoreboard.
export function checkHistoryComplete(match, balls) {
  const problems = [];
  if (match.innings.length === 0) {
    if (balls.length > 0) problems.push('balls stored for a match that has not started');
    return problems;
  }
  if (balls.length > 0) {
    const first = balls[0];
    if (first.innings !== 1 || first.over !== 0 || first.ballInOver !== 1) {
      problems.push('the first stored ball is not the first ball of the match');
    }
    balls.forEach((ball, index) => {
      if (ball.seq !== first.seq + index) problems.push(`ball seq ${first.seq + index} is missing`);
    });
    if (balls.at(-1).seq !== match.lastSeq) {
      problems.push(`the last stored ball (${balls.at(-1).seq}) is not the match's last seq (${match.lastSeq})`);
    }
  }
  if (balls.some((ball) => ball.innings > match.innings.length)) {
    problems.push('balls stored for an innings that has not started');
  }

  match.innings.forEach((innings, index) => {
    const inningsBalls = balls.filter((ball) => ball.innings === index + 1);
    const derived = { runs: 0, wickets: 0, legalBalls: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };
    for (const ball of inningsBalls) {
      derived.runs += ball.totalRuns;
      derived.wickets += ball.wicket ? 1 : 0;
      derived.legalBalls += ball.isLegal ? 1 : 0;
      if (EXTRAS_FIELD[ball.extraType]) derived[EXTRAS_FIELD[ball.extraType]] += ball.extraRuns;
    }
    const stored = {
      runs: innings.runs,
      wickets: innings.wickets,
      legalBalls: innings.legalBalls,
      ...{ wides: innings.extras.wides, noBalls: innings.extras.noBalls, byes: innings.extras.byes, legByes: innings.extras.legByes },
    };
    for (const field of Object.keys(derived)) {
      if (derived[field] !== stored[field]) {
        problems.push(`innings ${index + 1} ${field}: balls add up to ${derived[field]}, scoreboard says ${stored[field]}`);
      }
    }
  });

  if (match.status === 'completed') {
    const expected = match.innings.length === 2 ? determineResult(match.innings[0], match.innings[1]) : null;
    if (!expected || expected !== match.result) problems.push('the stored result does not match the innings');
  }
  return problems;
}

function addFact(facts, fact) {
  facts.push({ innings: null, entities: [], ...fact });
}

function battingFigures(inningsBalls) {
  const batters = new Map();
  const entry = (name) => {
    if (!batters.has(name)) batters.set(name, { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, howOut: null });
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
        batter.howOut = ball.wicket.kind === 'runOut' ? 'run out' : `${ball.wicket.kind}, bowler ${ball.bowler}`;
      }
    }
  }
  return [...batters.values()];
}

function bowlingFigures(inningsBalls) {
  const bowlers = new Map();
  for (const ball of inningsBalls) {
    if (!ball.bowler) continue;
    if (!bowlers.has(ball.bowler)) bowlers.set(ball.bowler, { name: ball.bowler, legalBalls: 0, runs: 0, wickets: 0 });
    const bowler = bowlers.get(ball.bowler);
    bowler.legalBalls += ball.isLegal ? 1 : 0;
    // Byes and leg byes are not charged to the bowler.
    bowler.runs += ball.batterRuns + (ball.extraType === 'wide' || ball.extraType === 'noBall' ? ball.extraRuns : 0);
    if (ball.wicket && ball.wicket.kind !== 'runOut') bowler.wickets += 1;
  }
  return [...bowlers.values()].map((bowler) => ({ ...bowler, overs: formatOvers(bowler.legalBalls) }));
}

// Returns { facts, players, teams }. Each fact: { id, kind, innings, entities,
// text, data }. ids are stable for the same history.
export function buildMatchFacts(match, balls) {
  const facts = [];
  const players = new Set();
  const teams = [match.teamA, match.teamB];

  addFact(facts, {
    id: 'match',
    kind: 'match',
    entities: teams,
    data: { teamA: match.teamA, teamB: match.teamB, status: match.status, currentInnings: match.currentInnings, oversPerInnings: match.oversPerInnings },
    text: `${match.teamA} vs ${match.teamB}, ${match.oversPerInnings} overs a side; status ${match.status}` +
      (match.innings.length ? `, innings ${match.currentInnings}` : ', not started'),
  });
  if (match.status === 'completed' && match.result) {
    addFact(facts, { id: 'result', kind: 'result', entities: teams, data: { result: match.result }, text: `Result: ${match.result}` });
  }

  match.innings.forEach((innings, index) => {
    const number = index + 1;
    const inningsBalls = balls.filter((ball) => ball.innings === number);
    const overs = formatOvers(innings.legalBalls);
    addFact(facts, {
      id: `inn${number}.total`,
      kind: 'innings_total',
      innings: number,
      entities: [innings.battingTeam],
      data: { team: innings.battingTeam, runs: innings.runs, wickets: innings.wickets, overs, runRate: calculateRunRate(innings.runs, innings.legalBalls) },
      text: `Innings ${number}: ${innings.battingTeam} ${innings.runs}/${innings.wickets} in ${overs} overs`,
    });
    const extras = innings.extras;
    const extrasTotal = extras.wides + extras.noBalls + extras.byes + extras.legByes;
    addFact(facts, {
      id: `inn${number}.extras`,
      kind: 'extras',
      innings: number,
      entities: [innings.battingTeam],
      data: { team: innings.battingTeam, total: extrasTotal, wides: extras.wides, noBalls: extras.noBalls, byes: extras.byes, legByes: extras.legByes },
      text: `Innings ${number} extras for ${innings.battingTeam}: ${extrasTotal}`,
    });
    if (number === 2 && match.status === 'live') {
      const target = calculateTarget(match.innings[0]);
      const ballsRemaining = match.oversPerInnings * BALLS_PER_OVER - innings.legalBalls;
      addFact(facts, {
        id: 'inn2.target',
        kind: 'target',
        innings: 2,
        entities: [innings.battingTeam],
        data: { team: innings.battingTeam, target, required: Math.max(target - innings.runs, 0), ballsRemaining },
        text: `${innings.battingTeam} chasing ${target}: need ${Math.max(target - innings.runs, 0)} from ${ballsRemaining} balls`,
      });
    }

    for (const batter of battingFigures(inningsBalls)) {
      players.add(batter.name);
      addFact(facts, {
        id: `bat.${number}.${playerKey(batter.name)}`,
        kind: 'batter',
        innings: number,
        entities: [batter.name],
        data: batter,
        text: `${batter.name} (innings ${number}) ${batter.runs} off ${batter.balls}, ${batter.fours}x4 ${batter.sixes}x6, ${batter.out ? `out (${batter.howOut})` : 'not out'}`,
      });
    }
    for (const bowler of bowlingFigures(inningsBalls)) {
      players.add(bowler.name);
      addFact(facts, {
        id: `bowl.${number}.${playerKey(bowler.name)}`,
        kind: 'bowler',
        innings: number,
        entities: [bowler.name],
        data: bowler,
        text: `${bowler.name} (innings ${number}) ${bowler.overs} overs, ${bowler.runs} runs, ${bowler.wickets} wickets`,
      });
    }

    let wicketNumber = 0;
    for (const ball of inningsBalls.filter((candidate) => candidate.wicket)) {
      wicketNumber += 1;
      const playerOut = ball.wicket.playerOut ?? ball.batter;
      addFact(facts, {
        id: `fow.${number}.${wicketNumber}`,
        kind: 'fow',
        innings: number,
        entities: playerOut ? [playerOut] : [],
        data: { wicket: wicketNumber, player: playerOut, score: ball.scoreAfter.runs, over: overLabel(ball) },
        text: `Innings ${number} wicket ${wicketNumber}: ${playerOut} at ${ball.scoreAfter.runs} (${overLabel(ball)})`,
      });
    }

    const oversBowled = new Map();
    for (const ball of inningsBalls) {
      if (!oversBowled.has(ball.over)) oversBowled.set(ball.over, { over: ball.over, runs: 0, wickets: 0, bowler: ball.bowler });
      const over = oversBowled.get(ball.over);
      over.runs += ball.totalRuns;
      over.wickets += ball.wicket ? 1 : 0;
    }
    for (const over of oversBowled.values()) {
      addFact(facts, {
        id: `over.${number}.${over.over}`,
        kind: 'over',
        innings: number,
        entities: over.bowler ? [over.bowler] : [],
        data: over,
        text: `Innings ${number} over ${over.over} (balls ${over.over}.1-${over.over}.6), bowled by ${over.bowler}: ${over.runs} runs, ${over.wickets} wickets`,
      });
    }

    for (const ball of inningsBalls) {
      addFact(facts, {
        id: `ball.${ball.seq}`,
        kind: 'ball',
        innings: number,
        entities: [ball.bowler, ball.batter].filter(Boolean),
        data: { over: overLabel(ball), bowler: ball.bowler, batter: ball.batter, outcome: describeOutcome(ball), score: `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}` },
        text: `Innings ${number} ${overLabel(ball)} ${ball.bowler} to ${ball.batter}: ${describeOutcome(ball)} (${ball.scoreAfter.runs}/${ball.scoreAfter.wickets})`,
      });
    }
  });

  return { facts, players: [...players], teams };
}
