// Pure functions: which balls are notable, and the template commentary line
// for any ball. Only the ball and the match summary are used, so a template
// can never state anything that did not happen.

const WICKET_WORDS = { bowled: 'bowled', caught: 'caught', lbw: 'lbw', runOut: 'run out', stumped: 'stumped' };

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

// Wickets, fours and sixes off the bat, and the balls that end an innings or
// the match get AI commentary; every other ball gets a template line.
export function isNotableDelivery({ ball, inningsCompleted, matchCompleted }) {
  const offTheBat = ball.extraType === 'none' || ball.extraType === 'noBall';
  const boundary = offTheBat && (ball.batterRuns === 4 || ball.batterRuns === 6);
  return Boolean(ball.wicket) || boundary || Boolean(inningsCompleted) || Boolean(matchCompleted);
}

// What happened on a ball, in a few words (also used by Ask the Match facts).
export function describeOutcome(ball) {
  if (ball.wicket) {
    const kind = WICKET_WORDS[ball.wicket.kind] ?? ball.wicket.kind;
    const playerOut = ball.wicket.playerOut ?? ball.batter;
    return playerOut ? `OUT, ${playerOut} ${kind}` : `OUT, ${kind}`;
  }
  switch (ball.extraType) {
    case 'wide':
      return ball.extraRuns > 1 ? `WIDE, ${ball.extraRuns} runs` : 'WIDE';
    case 'noBall':
      return ball.batterRuns > 0 ? `NO BALL, ${plural(ball.batterRuns, 'run')} off the bat` : 'NO BALL';
    case 'bye':
      return plural(ball.extraRuns, 'bye');
    case 'legBye':
      return plural(ball.extraRuns, 'leg bye');
    default:
      break;
  }
  if (ball.batterRuns === 4) return 'FOUR';
  if (ball.batterRuns === 6) return 'SIX';
  if (ball.batterRuns === 0) return 'no run';
  return plural(ball.batterRuns, 'run');
}

// For example "5.3 Vikram Nair to Karthik Raman, FOUR. 47/2"
export function templateLine({ ball, match = {}, inningsCompleted = false, matchCompleted = false }) {
  const players = ball.bowler && ball.batter ? ` ${ball.bowler} to ${ball.batter},` : '';
  let line = `${ball.over}.${ball.ballInOver}${players} ${describeOutcome(ball)}. ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}`;
  if (matchCompleted && match.result) {
    line += `. ${match.result}`;
  } else if (inningsCompleted) {
    line += '. End of innings';
  }
  return line;
}
