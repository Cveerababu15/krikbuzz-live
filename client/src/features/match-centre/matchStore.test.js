import { describe, expect, it } from 'vitest';
import { initialMatchState, matchReducer } from './matchStore.js';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';

function loadedState(ballCount = 3) {
  const bowl = createInningsBuilder();
  const balls = Array.from({ length: ballCount }, () => bowl({ runs: 1 }));
  const summary = makeSummary({ balls });
  const state = matchReducer(initialMatchState, { type: 'load/success', summary, balls, cycle: 1, lastSeq: balls.at(-1).seq });
  return { state, bowl, balls };
}

describe('matchReducer', () => {
  it('loads a snapshot and remembers where live balls start', () => {
    const { state } = loadedState(3);
    expect(state).toMatchObject({ status: 'ready', cycle: 1, lastSeq: 3, liveFromSeq: 3, summaryStale: false });
    expect(state.balls).toHaveLength(3);
  });

  it('applies the next ball in sequence and updates the score', () => {
    const { state, bowl } = loadedState(3);
    const next = matchReducer(state, { type: 'balls/received', balls: [bowl({ runs: 4 })] });
    expect(next.lastSeq).toBe(4);
    expect(next.balls.map((ball) => ball.seq)).toEqual([1, 2, 3, 4]);
    expect(next.summary.innings[0]).toMatchObject({ runs: 7, overs: '0.4' });
    expect(state.balls).toHaveLength(3); // previous state untouched
  });

  it('ignores duplicates, including a whole replayed batch', () => {
    const { state, balls } = loadedState(3);
    const next = matchReducer(state, { type: 'balls/received', balls: [balls[1], balls[2]] });
    expect(next.balls).toBe(state.balls);
    expect(next.lastSeq).toBe(3);
    expect(next.duplicatesIgnored).toBe(2);
  });

  it('applies new balls and skips duplicates within one batch', () => {
    const { state, bowl, balls } = loadedState(3);
    const fourth = bowl({ runs: 2 });
    const fifth = bowl({ runs: 0 });
    const next = matchReducer(state, { type: 'balls/received', balls: [balls[2], fourth, fourth, fifth] });
    expect(next.balls.map((ball) => ball.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(next.duplicatesIgnored).toBe(2);
  });

  it('flags a gap instead of applying an out-of-order ball', () => {
    const { state, bowl } = loadedState(3);
    bowl(); // seq 4 is "lost"
    const sixth = bowl();
    const next = matchReducer(state, { type: 'balls/received', balls: [sixth].map((ball) => ({ ...ball, seq: 6 })) });
    expect(next.gapDetected).toBe(true);
    expect(next.lastSeq).toBe(3);
    expect(next.balls).toHaveLength(3);
    const handled = matchReducer(next, { type: 'gap/handled' });
    expect(handled.gapDetected).toBe(false);
  });

  it('stops at a gap inside a batch and keeps the balls before it', () => {
    const { state, bowl } = loadedState(2);
    const third = bowl();
    const fifth = { ...bowl(), seq: 5 };
    const next = matchReducer(state, { type: 'balls/received', balls: [third, fifth] });
    expect(next.lastSeq).toBe(3);
    expect(next.gapDetected).toBe(true);
  });

  it('starts a fresh timeline when a new cycle begins and marks the summary stale', () => {
    const { state } = loadedState(3);
    const newCycleBall = createInningsBuilder({ cycle: 2, startSeq: 4 })({ runs: 1 });
    const next = matchReducer(state, { type: 'balls/received', balls: [newCycleBall] });
    expect(next).toMatchObject({ cycle: 2, lastSeq: 4, summaryStale: true });
    expect(next.balls).toEqual([newCycleBall]);
  });

  it('marks the summary stale when the second innings starts', () => {
    const { state } = loadedState(3);
    const secondInnings = createInningsBuilder({ innings: 2, startSeq: 4 })({ runs: 1 });
    const next = matchReducer(state, { type: 'balls/received', balls: [secondInnings] });
    expect(next.summaryStale).toBe(true);
    expect(next.lastSeq).toBe(4);
  });

  it('reconciles a refreshed summary with balls received after it was read', () => {
    const { state, bowl, balls } = loadedState(3);
    const afterRead = matchReducer(state, { type: 'balls/received', balls: [bowl({ runs: 6 })] });
    const staleRead = makeSummary({ balls }); // read before ball 4
    const next = matchReducer(afterRead, { type: 'summary/refreshed', summary: staleRead });
    expect(next.summary.lastSeq).toBe(4);
    expect(next.summary.innings[0].runs).toBe(9);
    expect(next.summaryStale).toBe(false);
  });

  it('drops old-cycle balls when the refreshed summary is on a newer cycle', () => {
    const { state } = loadedState(3);
    const next = matchReducer(state, { type: 'summary/refreshed', summary: makeSummary({ cycle: 2, lastSeq: 3, innings: [] }) });
    expect(next.cycle).toBe(2);
    expect(next.balls).toEqual([]);
    expect(next.lastSeq).toBe(3);
  });

  it('distinguishes "not found" from other load failures', () => {
    expect(matchReducer(initialMatchState, { type: 'load/failure', error: { status: 404 } }).status).toBe('notFound');
    expect(matchReducer(initialMatchState, { type: 'load/failure', error: { kind: 'network' } }).status).toBe('error');
  });

  // Regression tests from the PR #8 review: a summary request that was already
  // in flight when the next innings or cycle began must not clear the stale flag.
  it('keeps the summary stale when a late refresh predates the second innings', () => {
    const { state, balls } = loadedState(3);
    const secondInnings = createInningsBuilder({ innings: 2, startSeq: 4 })({ runs: 1 });
    const afterBall = matchReducer(state, { type: 'balls/received', balls: [secondInnings] });
    expect(afterBall.summaryStale).toBe(true);
    const lateRead = makeSummary({ balls }); // innings 1 summary read before ball 4
    const next = matchReducer(afterBall, { type: 'summary/refreshed', summary: lateRead });
    expect(next.summaryStale).toBe(true);
  });

  it('keeps the summary stale when a late refresh is from the previous cycle', () => {
    const { state, balls } = loadedState(3);
    const newCycleBall = createInningsBuilder({ cycle: 2, startSeq: 4 })({ runs: 1 });
    const afterBall = matchReducer(state, { type: 'balls/received', balls: [newCycleBall] });
    const lateRead = makeSummary({ balls, cycle: 1 });
    const next = matchReducer(afterBall, { type: 'summary/refreshed', summary: lateRead });
    expect(next.cycle).toBe(2);
    expect(next.summaryStale).toBe(true);
  });

  it('clears the stale flag when the refresh is current', () => {
    const { state, balls } = loadedState(3);
    const stale = { ...state, summaryStale: true };
    const next = matchReducer(stale, { type: 'summary/refreshed', summary: makeSummary({ balls }) });
    expect(next.summaryStale).toBe(false);
  });
});
