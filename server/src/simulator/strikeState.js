import { BALLS_PER_OVER } from '../services/scoringEngine.js';

// Who is on strike, as positions in the batting order. Only the stored facts of
// a ball are used, so the same functions serve the live loop and the rebuild
// after a restart.

export function initialStrikeState() {
  return { strikerIndex: 0, nonStrikerIndex: 1 };
}

// Runs the batters physically completed. Penalty runs (the 1 for a wide or a
// no-ball) are not run, so they never change strike. A boundary (4 or 6) is even.
export function completedRuns(ball) {
  switch (ball.extraType) {
    case 'wide':
      return ball.extraRuns - 1;
    case 'bye':
    case 'legBye':
      return ball.extraRuns;
    default:
      return ball.batterRuns;
  }
}

export function applyBallToStrikeState(state, ball) {
  let { strikerIndex, nonStrikerIndex } = state;

  if (ball.wicket) {
    // Version 1 only generates dismissals of the striker with no completed runs,
    // so the new batter (the next in the order) simply takes the striker's place.
    strikerIndex = ball.scoreAfter.wickets + 1;
  } else if (completedRuns(ball) % 2 === 1) {
    [strikerIndex, nonStrikerIndex] = [nonStrikerIndex, strikerIndex];
  }

  // The batters change ends after the last legal ball of an over.
  if (ball.isLegal && ball.scoreAfter.legalBalls % BALLS_PER_OVER === 0) {
    [strikerIndex, nonStrikerIndex] = [nonStrikerIndex, strikerIndex];
  }

  return { strikerIndex, nonStrikerIndex };
}

// Replays the stored balls of the current innings, oldest first.
export function rebuildStrikeState(balls) {
  return balls.reduce(applyBallToStrikeState, initialStrikeState());
}
