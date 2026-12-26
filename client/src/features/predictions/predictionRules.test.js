import { describe, expect, it } from 'vitest';
import { bucketForRuns, describePredictionError, isOverdue, pointsFor, predictionWindow } from './predictionRules.js';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';

describe('scoring (mirrors the server)', () => {
  it('buckets runs, extras included', () => {
    expect([0, 5, 6, 10, 11, 24].map(bucketForRuns)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });

  it('scores exact 10, neighbouring 3, far 0', () => {
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
  });
});

describe('predictionWindow', () => {
  it('opens every over from 0 before the first ball', () => {
    const window = predictionWindow(makeSummary({ balls: [] }), []);
    expect(window.status).toBe('open');
    expect(window.openOvers[0]).toBe(0);
    expect(window.openOvers).toHaveLength(20);
  });

  it('closes an over at its first delivery, a wide included', () => {
    const bowl = createInningsBuilder();
    const balls = Array.from({ length: 6 }, () => bowl()); // over 0 complete
    expect(predictionWindow(makeSummary({ balls }), balls).openOvers[0]).toBe(1);
    balls.push(bowl({ extra: 'wide' })); // first delivery of over 1 is a wide
    expect(predictionWindow(makeSummary({ balls }), balls).openOvers[0]).toBe(2);
  });

  it('keeps the next over open after the sixth legal ball', () => {
    const bowl = createInningsBuilder();
    const balls = Array.from({ length: 12 }, () => bowl());
    const window = predictionWindow(makeSummary({ balls }), balls);
    expect(window.openOvers.slice(0, 2)).toEqual([2, 3]);
    expect(window.current).toEqual({ innings: 1, over: 1 });
  });

  it('is closed when the match is not live or completed, or the innings is complete', () => {
    expect(predictionWindow(makeSummary({ status: 'scheduled' }), []).status).toBe('notLive');
    expect(predictionWindow(makeSummary({ status: 'completed' }), []).status).toBe('completed');
    const summary = makeSummary({ balls: [] });
    expect(predictionWindow({ ...summary, innings: [{ ...summary.innings[0], isComplete: true }] }, []).status).toBe('inningsBreak');
  });

  it('waits for the summary when a ball from the next innings has already arrived', () => {
    const second = createInningsBuilder({ innings: 2, startSeq: 50 })();
    expect(predictionWindow(makeSummary({ balls: [] }), [second]).status).toBe('syncing');
  });

  it('uses the current innings only', () => {
    const first = createInningsBuilder();
    const firstBalls = Array.from({ length: 30 }, () => first());
    const secondBall = createInningsBuilder({ innings: 2, startSeq: 31 })();
    const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0 };
    const summary = makeSummary({
      currentInnings: 2,
      innings: [
        { battingTeam: 'A', bowlingTeam: 'B', runs: 0, wickets: 0, overs: '5.0', runRate: 0, extras, isComplete: true },
        { battingTeam: 'B', bowlingTeam: 'A', runs: 0, wickets: 0, overs: '0.1', runRate: 0, extras, isComplete: false },
      ],
      lastSeq: 31,
    });
    const window = predictionWindow(summary, [...firstBalls, secondBall]);
    expect(window).toMatchObject({ status: 'open', innings: 2 });
    expect(window.openOvers[0]).toBe(1);
  });

  it('ignores balls from an older cycle', () => {
    const old = createInningsBuilder({ cycle: 1 });
    const oldBalls = Array.from({ length: 18 }, () => old());
    expect(predictionWindow(makeSummary({ balls: [], cycle: 2, lastSeq: 18 }), oldBalls).openOvers[0]).toBe(0);
  });
});

describe('isOverdue', () => {
  const bowl = createInningsBuilder();
  const balls = Array.from({ length: 7 }, () => bowl()); // over 0 done, over 1 in progress
  const summary = makeSummary({ balls });
  const pending = (over, overrides = {}) => ({ status: 'pending', cycle: 1, innings: 1, over, ...overrides });

  it('flags pending predictions for overs already finished, not the over in progress', () => {
    expect(isOverdue(pending(0), summary, balls)).toBe(true);
    expect(isOverdue(pending(1), summary, balls)).toBe(false); // over 1 is in progress
    expect(isOverdue(pending(5), summary, balls)).toBe(false);
    expect(isOverdue({ ...pending(0), status: 'scored' }, summary, balls)).toBe(false);
    expect(isOverdue(pending(9, { cycle: 0 }), summary, balls)).toBe(true);
  });

  it('flags the over whose sixth legal ball was just bowled', () => {
    const builder = createInningsBuilder();
    const twelve = Array.from({ length: 12 }, () => builder());
    const atOverEnd = makeSummary({ balls: twelve });
    expect(isOverdue(pending(1), atOverEnd, twelve)).toBe(true);
    expect(isOverdue(pending(2), atOverEnd, twelve)).toBe(false);
  });
});

describe('describePredictionError', () => {
  it('maps the documented 409 messages', () => {
    expect(describePredictionError({ status: 409, message: 'Predictions for this over are closed' }).kind).toBe('closed');
    expect(describePredictionError({ status: 409, message: 'Prediction already submitted for this over' }).kind).toBe('duplicate');
    expect(describePredictionError({ status: 409, message: 'Match is not live' }).kind).toBe('notLive');
    expect(describePredictionError({ status: 409, message: 'Predictions are only open for the current innings' }).kind).toBe('wrongInnings');
    expect(describePredictionError({ status: 409, message: 'Something new' })).toEqual({ kind: 'conflict', message: 'Something new' });
  });

  it('maps other statuses', () => {
    expect(describePredictionError({ status: 403 }).kind).toBe('forbidden');
    expect(describePredictionError({ status: 400, details: ['over must be less than 20'] }).message).toBe('over must be less than 20');
    expect(describePredictionError({ kind: 'network', message: 'offline' })).toEqual({ kind: 'network', message: 'offline' });
  });
});
