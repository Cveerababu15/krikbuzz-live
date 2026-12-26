import { describe, expect, it } from 'vitest';
import {
  applyBallToSummary,
  calculateRequiredRunRate,
  calculateRunRate,
  deriveScoreView,
  describeBall,
  formatOvers,
  groupBallsIntoOvers,
  isFirstBallOfInnings,
  isInningsComplete,
  oversToLegalBalls,
} from './cricket.js';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';

describe('overs and rates (same rules as the backend scoring engine)', () => {
  it('formats and parses overs', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(38)).toBe('6.2');
    expect(formatOvers(120)).toBe('20.0');
    expect(oversToLegalBalls('6.2')).toBe(38);
    expect(oversToLegalBalls('20.0')).toBe(120);
    expect(oversToLegalBalls('6.7')).toBe(0);
    expect(oversToLegalBalls(undefined)).toBe(0);
  });

  it('rounds run rates to two decimals and handles no legal balls', () => {
    expect(calculateRunRate(45, 38)).toBe(7.11);
    expect(calculateRunRate(17, 6)).toBe(17);
    expect(calculateRunRate(5, 0)).toBe(0);
  });

  it('computes the required run rate, or null with no balls left', () => {
    expect(calculateRequiredRunRate(169, 45, 82)).toBe(9.07);
    expect(calculateRequiredRunRate(169, 170, 10)).toBe(0);
    expect(calculateRequiredRunRate(169, 100, 0)).toBeNull();
  });

  it('detects the end of an innings: all out, overs used, target reached', () => {
    expect(isInningsComplete({ runs: 50, wickets: 10, legalBalls: 40 }, 20, null)).toBe(true);
    expect(isInningsComplete({ runs: 50, wickets: 2, legalBalls: 120 }, 20, null)).toBe(true);
    expect(isInningsComplete({ runs: 169, wickets: 2, legalBalls: 90 }, 20, 169)).toBe(true);
    expect(isInningsComplete({ runs: 168, wickets: 2, legalBalls: 90 }, 20, 169)).toBe(false);
  });
});

describe('describeBall', () => {
  const bowl = createInningsBuilder();

  it('labels every kind of delivery', () => {
    expect(describeBall(bowl({ runs: 0 }))).toMatchObject({ kind: 'dot', short: '0' });
    expect(describeBall(bowl({ runs: 2 }))).toMatchObject({ kind: 'runs', short: '2', text: '2 runs' });
    expect(describeBall(bowl({ runs: 4 }))).toMatchObject({ kind: 'four', short: '4', text: 'FOUR' });
    expect(describeBall(bowl({ runs: 6 }))).toMatchObject({ kind: 'six', short: '6', text: 'SIX' });
    expect(describeBall(bowl({ extra: 'wide' }))).toMatchObject({ kind: 'extra', short: '1wd', text: '1 wide' });
    expect(describeBall(bowl({ extra: 'wide', extraRuns: 5 }))).toMatchObject({ short: '5wd', text: '5 wides' });
    expect(describeBall(bowl({ extra: 'noBall' }))).toMatchObject({ kind: 'extra', short: 'nb' });
    expect(describeBall(bowl({ extra: 'noBall', runs: 4 }))).toMatchObject({ kind: 'four', short: '4nb' });
    expect(describeBall(bowl({ extra: 'bye', extraRuns: 2 }))).toMatchObject({ kind: 'extra', short: '2b', text: '2 byes' });
    expect(describeBall(bowl({ extra: 'legBye', extraRuns: 1 }))).toMatchObject({ short: '1lb', text: '1 leg bye' });
  });

  it('shows W for a wicket, with who and how', () => {
    const out = describeBall(bowl({ wicket: { kind: 'caught', playerOut: 'R. Sharma' } }));
    expect(out).toMatchObject({ kind: 'wicket', short: 'W', text: 'OUT, R. Sharma (Caught)' });
    const runOut = describeBall(bowl({ runs: 1, wicket: { kind: 'runOut', playerOut: null }, batter: 'K. Rao' }));
    expect(runOut.text).toBe('OUT, K. Rao (Run out), 1 run');
  });
});

describe('positions and over grouping', () => {
  it('gives a wide the position of the next legal ball', () => {
    const bowl = createInningsBuilder();
    const balls = [bowl(), bowl(), bowl({ extra: 'wide' }), bowl()];
    expect(balls.map((ball) => `${ball.over}.${ball.ballInOver}`)).toEqual(['0.1', '0.2', '0.3', '0.3']);
  });

  it('groups balls by innings and over with runs including extras', () => {
    const bowl = createInningsBuilder();
    const balls = [
      ...Array.from({ length: 5 }, () => bowl({ runs: 1, bowler: 'X' })),
      bowl({ extra: 'wide', bowler: 'X' }),
      bowl({ runs: 4, bowler: 'X' }),
      bowl({ runs: 0, bowler: 'Y', wicket: { kind: 'bowled', playerOut: null } }),
    ];
    const overs = groupBallsIntoOvers(balls);
    expect(overs).toHaveLength(2);
    expect(overs[0]).toMatchObject({ innings: 1, over: 0, runs: 10, legalBalls: 6, isComplete: true, bowlers: ['X'] });
    expect(overs[0].balls).toHaveLength(7);
    expect(overs[1]).toMatchObject({ over: 1, runs: 0, wickets: 1, isComplete: false });
  });

  it('recognises the first ball of an innings', () => {
    const bowl = createInningsBuilder();
    const first = bowl({ extra: 'wide' });
    const second = bowl({ runs: 0 });
    expect(isFirstBallOfInnings(first)).toBe(true);
    expect(isFirstBallOfInnings(second)).toBe(false);
  });
});

describe('applyBallToSummary', () => {
  it('updates runs, wickets, overs, run rate and extras from a live ball', () => {
    const bowl = createInningsBuilder();
    const history = [bowl({ runs: 1 }), bowl({ runs: 4 })];
    const summary = makeSummary({ balls: history });
    const next = bowl({ extra: 'legBye', extraRuns: 1 });
    const { summary: updated, stale } = applyBallToSummary(summary, next);
    expect(stale).toBe(false);
    expect(updated.lastSeq).toBe(3);
    expect(updated.innings[0]).toMatchObject({ runs: 6, wickets: 0, overs: '0.3', runRate: 12, extras: { legByes: 1, wides: 0, noBalls: 0, byes: 0 } });
    expect(summary.innings[0].runs).toBe(5); // the input is not mutated
  });

  it('ignores balls the summary already includes', () => {
    const bowl = createInningsBuilder();
    const history = [bowl(), bowl()];
    const summary = makeSummary({ balls: history });
    expect(applyBallToSummary(summary, history[1])).toEqual({ summary, stale: false });
  });

  it('marks the summary stale on a new innings or cycle, or when an innings ends', () => {
    const bowl = createInningsBuilder();
    const summary = makeSummary({ balls: [bowl()] });
    const secondInnings = createInningsBuilder({ innings: 2, startSeq: 2 })();
    expect(applyBallToSummary(summary, secondInnings).stale).toBe(true);
    const nextCycle = createInningsBuilder({ cycle: 2, startSeq: 2 })();
    expect(applyBallToSummary(summary, nextCycle).stale).toBe(true);

    const allOutBowl = createInningsBuilder();
    const balls = Array.from({ length: 9 }, () => allOutBowl({ wicket: { kind: 'bowled', playerOut: null } }));
    const nineDown = makeSummary({ balls });
    const tenth = allOutBowl({ wicket: { kind: 'bowled', playerOut: null } });
    expect(applyBallToSummary(nineDown, tenth).stale).toBe(true);
  });

  it('recomputes the required run rate during a chase', () => {
    const first = { battingTeam: 'Mumbai Mavericks', bowlingTeam: 'Chennai Chargers', runs: 168, wickets: 6, overs: '20.0', runRate: 8.4, extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 }, isComplete: true };
    const bowl = createInningsBuilder({ innings: 2, startSeq: 200 });
    const chaseBalls = Array.from({ length: 37 }, () => bowl({ runs: 1 }));
    const second = { battingTeam: 'Chennai Chargers', bowlingTeam: 'Mumbai Mavericks', runs: 37, wickets: 0, overs: '6.1', runRate: 6, extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 }, isComplete: false };
    const summary = makeSummary({ innings: [first, second], currentInnings: 2, target: 169, requiredRunRate: 9.54, lastSeq: chaseBalls.at(-1).seq });
    const { summary: updated } = applyBallToSummary(summary, bowl({ runs: 6 }));
    // 43 scored, 126 needed off 82 balls
    expect(updated.innings[1]).toMatchObject({ runs: 43, overs: '6.2' });
    expect(updated.requiredRunRate).toBe(9.22);

    const view = deriveScoreView(updated);
    expect(view.chase).toEqual({ target: 169, runsNeeded: 126, ballsLeft: 82, requiredRunRate: 9.22 });
    expect(view.legalBalls).toBe(38);
  });
});
