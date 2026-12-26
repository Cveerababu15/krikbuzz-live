import { describe, expect, it } from 'vitest';
import { deriveScorecard } from './scorecard.js';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';

function sampleInnings() {
  const bowl = createInningsBuilder();
  return [
    bowl({ runs: 4, batter: 'Rao', bowler: 'Nair' }),
    bowl({ extra: 'wide', batter: 'Rao', bowler: 'Nair' }),
    bowl({ runs: 1, batter: 'Rao', bowler: 'Nair' }),
    bowl({ extra: 'bye', extraRuns: 2, batter: 'Mehta', bowler: 'Nair' }),
    bowl({ extra: 'noBall', runs: 6, batter: 'Mehta', bowler: 'Nair' }),
    bowl({ runs: 0, batter: 'Mehta', bowler: 'Nair', wicket: { kind: 'caught', playerOut: null } }),
    bowl({ runs: 1, batter: 'Shah', bowler: 'Nair', wicket: { kind: 'runOut', playerOut: 'Rao' } }),
    bowl({ extra: 'legBye', extraRuns: 1, batter: 'Shah', bowler: 'Nair' }),
    bowl({ runs: 0, batter: 'Shah', bowler: 'Iyer' }),
  ];
}

describe('deriveScorecard', () => {
  it('derives batting figures: wides are not balls faced, run-outs record the right player', () => {
    const balls = sampleInnings();
    const [innings] = deriveScorecard(makeSummary({ balls }), balls);
    expect(innings.status).toBe('consistent');
    const byName = Object.fromEntries(innings.batting.map((batter) => [batter.name, batter]));
    expect(byName.Rao).toMatchObject({ runs: 5, balls: 2, fours: 1, sixes: 0, out: true, howOut: 'Run out' });
    expect(byName.Mehta).toMatchObject({ runs: 6, balls: 3, sixes: 1, out: true, howOut: 'Caught · b Nair' });
    expect(byName.Shah).toMatchObject({ runs: 1, balls: 3, out: false, howOut: null });
    expect(innings.batting.map((batter) => batter.name)).toEqual(['Rao', 'Mehta', 'Shah']);
  });

  it('derives bowling figures: byes and leg byes not charged, run-outs not credited', () => {
    const balls = sampleInnings();
    const [innings] = deriveScorecard(makeSummary({ balls }), balls);
    const nair = innings.bowling.find((bowler) => bowler.name === 'Nair');
    // charged: 4 + 1 (wide) + 1 + 7 (no-ball + 6) + 1 (run out runs) = 14; byes 2 and leg bye 1 are not
    expect(nair).toMatchObject({ legalBalls: 6, overs: '1.0', runs: 14, wickets: 1, wides: 1, noBalls: 1, economy: 14 });
    expect(innings.bowling.find((bowler) => bowler.name === 'Iyer')).toMatchObject({ overs: '0.1', runs: 0, wickets: 0 });
  });

  it('lists the fall of wickets from the score at each wicket', () => {
    const balls = sampleInnings();
    const [innings] = deriveScorecard(makeSummary({ balls }), balls);
    expect(innings.fallOfWickets).toEqual([
      { seq: 6, wicketNumber: 1, score: 15, over: '0.4', player: 'Mehta' },
      { seq: 7, wicketNumber: 2, score: 16, over: '0.5', player: 'Rao' },
    ]);
  });

  it('counts a maiden only for a complete over with nothing charged to the bowler', () => {
    const bowl = createInningsBuilder();
    const balls = [
      ...Array.from({ length: 5 }, () => bowl({ bowler: 'Iyer' })),
      bowl({ extra: 'legBye', extraRuns: 1, bowler: 'Iyer' }),
      ...Array.from({ length: 6 }, () => bowl({ bowler: 'Nair', runs: 0 })),
    ];
    const [innings] = deriveScorecard(makeSummary({ balls }), balls);
    expect(innings.bowling.find((bowler) => bowler.name === 'Iyer').maidens).toBe(1);
  });

  it('hides the figures when the ball log disagrees with the scoreboard', () => {
    const balls = sampleInnings();
    const summary = makeSummary({ balls });
    const tampered = { ...summary, innings: [{ ...summary.innings[0], runs: summary.innings[0].runs + 1 }] };
    const [innings] = deriveScorecard(tampered, balls);
    expect(innings.status).toBe('inconsistent');
    expect(innings.batting).toEqual([]);
    expect(innings.bowling).toEqual([]);
    expect(innings.issues[0]).toMatch(/runs/);
  });

  it('hides the figures when a ball is missing from the middle of the log', () => {
    const balls = sampleInnings();
    const withGap = balls.filter((ball) => ball.seq !== 4);
    const [innings] = deriveScorecard(makeSummary({ balls }), withGap);
    expect(innings.status).toBe('inconsistent');
    expect(innings.issues).toContain('ball log has a gap in sequence numbers');
  });

  it('hides the figures when the log does not reach the first ball of the match', () => {
    const balls = sampleInnings();
    const summary = makeSummary({ balls });
    const [innings] = deriveScorecard(summary, balls.slice(2));
    expect(innings.status).toBe('inconsistent');
    expect(innings.issues).toContain('ball log does not reach the start of the match');
  });

  it('reports "syncing" while the ball log is briefly behind the scoreboard', () => {
    const balls = sampleInnings();
    const summary = makeSummary({ balls });
    const [innings] = deriveScorecard(summary, balls.slice(0, -1));
    expect(innings.status).toBe('syncing');
  });

  it('uses only balls of the summary cycle', () => {
    const oldCycle = createInningsBuilder({ cycle: 1 })({ runs: 6 });
    const bowl = createInningsBuilder({ cycle: 2, startSeq: 2 });
    const balls = [bowl({ runs: 1 }), bowl({ runs: 2 })];
    const [innings] = deriveScorecard(makeSummary({ balls, cycle: 2 }), [oldCycle, ...balls]);
    expect(innings.status).toBe('consistent');
    expect(innings.batting[0].runs).toBe(3);
  });
});
