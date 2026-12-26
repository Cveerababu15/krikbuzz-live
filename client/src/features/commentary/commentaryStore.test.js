import { describe, expect, it } from 'vitest';
import { commentaryDisplayText, commentaryReducer, initialCommentaryState, selectCommentaryFeed, selectPendingBall } from './commentaryStore.js';
import { createInningsBuilder } from '../../test/ballFactory.js';

const line = (seq, source = 'template', text = `line ${seq}`) => ({ seq, text, source, createdAt: '2026-12-26T10:00:00.000Z' });
const page = (overrides) => ({ matchId: 'demo', cycle: 1, commentary: [], nextSince: 0, pendingSeq: null, latestSeq: 0, hasMore: false, ...overrides });
const loaded = (overrides) => commentaryReducer({ ...initialCommentaryState, status: 'loading' }, { type: 'page/received', page: page(overrides) });

describe('commentaryReducer', () => {
  it('stores a page by seq with its cursor fields', () => {
    const state = loaded({ commentary: [line(1), line(2, 'ai')], nextSince: 2, latestSeq: 3, pendingSeq: 3, hasMore: true });
    expect(state).toMatchObject({ status: 'ready', cycle: 1, nextSince: 2, latestSeq: 3, pendingSeq: 3, hasMore: true });
    expect(Object.keys(state.lines)).toEqual(['1', '2']);
    expect(state.lines[2]).toMatchObject({ seq: 2, source: 'ai' });
  });

  it('merges later pages without duplicates and never moves the cursor back', () => {
    const first = loaded({ commentary: [line(1), line(2)], nextSince: 2 });
    const second = commentaryReducer(first, { type: 'page/received', page: page({ commentary: [line(2), line(3)], nextSince: 3 }) });
    expect(Object.keys(second.lines)).toEqual(['1', '2', '3']);
    const stale = commentaryReducer(second, { type: 'page/received', page: page({ commentary: [], nextSince: 1 }) });
    expect(stale.nextSince).toBe(3);
  });

  it('starts afresh when a page from a newer cycle arrives', () => {
    const cycleOne = loaded({ commentary: [line(1), line(2)], nextSince: 2 });
    const cycleTwo = commentaryReducer(cycleOne, { type: 'page/received', page: page({ cycle: 2, commentary: [line(3)], nextSince: 3 }) });
    expect(cycleTwo.cycle).toBe(2);
    expect(Object.keys(cycleTwo.lines)).toEqual(['3']);
    expect(cycleTwo.nextSince).toBe(3);
  });

  it('ignores a late page from an older cycle', () => {
    const cycleTwo = loaded({ cycle: 2, commentary: [line(10)], nextSince: 10 });
    expect(commentaryReducer(cycleTwo, { type: 'page/received', page: page({ cycle: 1, commentary: [line(1)] }) })).toBe(cycleTwo);
  });

  it('adds live lines out of order and ignores exact duplicates', () => {
    const state = loaded({ commentary: [line(1)], nextSince: 1 });
    const withFive = commentaryReducer(state, { type: 'live/received', message: { type: 'commentary', matchId: 'demo', seq: 5, text: 'five', source: 'ai' } });
    const withThree = commentaryReducer(withFive, { type: 'live/received', message: { type: 'commentary', matchId: 'demo', seq: 3, text: 'three', source: 'template' } });
    expect(Object.keys(withThree.lines)).toEqual(['1', '3', '5']);
    const again = commentaryReducer(withThree, { type: 'live/received', message: { type: 'commentary', matchId: 'demo', seq: 5, text: 'five', source: 'ai' } });
    expect(again).toBe(withThree);
  });

  it('a REST line and a live line for the same ball stay one line', () => {
    const state = loaded({ commentary: [line(4, 'ai', 'Rao pulls for four.')], nextSince: 4 });
    const live = commentaryReducer(state, { type: 'live/received', message: { type: 'commentary', matchId: 'demo', seq: 4, text: 'Rao pulls for four.', source: 'ai' } });
    expect(live).toBe(state);
  });

  it('separates a failed first load from a failed refresh', () => {
    const failedLoad = commentaryReducer({ ...initialCommentaryState, status: 'loading' }, { type: 'page/failed', error: { message: 'down' } });
    expect(failedLoad).toMatchObject({ status: 'error', error: { message: 'down' } });
    const failedRefresh = commentaryReducer(loaded({ commentary: [line(1)] }), { type: 'page/failed', error: { message: 'down' } });
    expect(failedRefresh).toMatchObject({ status: 'ready', syncError: { message: 'down' } });
    expect(Object.keys(failedRefresh.lines)).toEqual(['1']);
  });
});

describe('selectors', () => {
  const bowl = createInningsBuilder({ startSeq: 10 });
  const balls = [bowl(), bowl(), bowl()]; // seq 10, 11, 12

  it('lists lines of balls in the timeline, newest first', () => {
    const lines = { 10: line(10), 12: line(12, 'ai') };
    expect(selectCommentaryFeed(balls, lines).map(({ ball, line: item }) => [ball.seq, item.seq])).toEqual([
      [12, 12],
      [10, 10],
    ]);
  });

  it('never shows a line whose ball is not in the timeline (early live line, or an older cycle)', () => {
    const lines = { 3: line(3), 13: line(13), 11: line(11) };
    expect(selectCommentaryFeed(balls, lines).map(({ ball }) => ball.seq)).toEqual([11]);
  });

  it('finds the pending ball only while it is in the timeline and has no line', () => {
    expect(selectPendingBall(balls, { pendingSeq: 12, lines: {} })?.seq).toBe(12);
    expect(selectPendingBall(balls, { pendingSeq: 12, lines: { 12: line(12) } })).toBeNull();
    expect(selectPendingBall(balls, { pendingSeq: 40, lines: {} })).toBeNull();
    expect(selectPendingBall(balls, { pendingSeq: null, lines: {} })).toBeNull();
  });
});

// Regression: template lines start with the over number the ball chip already shows.
describe('commentaryDisplayText', () => {
  const bowl = createInningsBuilder();
  for (let index = 0; index < 13; index += 1) bowl(); // move to over 2
  const ball = bowl({ runs: 1 }); // 2.2

  it('drops the leading over number from a template line', () => {
    expect(commentaryDisplayText({ source: 'template', text: '2.2 Nikhil Desai to Siddharth Varma, 1 run. 55/1' }, ball)).toBe(
      'Nikhil Desai to Siddharth Varma, 1 run. 55/1',
    );
    expect(commentaryDisplayText({ source: 'template', text: '2.2 FOUR. 60/1' }, ball)).toBe('FOUR. 60/1');
  });

  it('never changes AI lines, even when they start with the over number', () => {
    const text = '2.2 Desai finds the gap and they scamper through for one.';
    expect(commentaryDisplayText({ source: 'ai', text }, ball)).toBe(text);
  });

  it('only removes the exact label of this ball, followed by a space', () => {
    expect(commentaryDisplayText({ source: 'template', text: '2.3 Desai to Varma, no run. 55/1' }, ball)).toBe('2.3 Desai to Varma, no run. 55/1');
    expect(commentaryDisplayText({ source: 'template', text: '12.2 Desai to Varma, no run. 55/1' }, ball)).toBe('12.2 Desai to Varma, no run. 55/1');
    expect(commentaryDisplayText({ source: 'template', text: '2.25 runs' }, ball)).toBe('2.25 runs');
    expect(commentaryDisplayText({ source: 'template', text: 'Desai to Varma, 1 run. 55/1' }, ball)).toBe('Desai to Varma, 1 run. 55/1');
  });

  it('leaves the stored line untouched', () => {
    const line = { seq: ball.seq, source: 'template', text: '2.2 Desai to Varma, 1 run. 55/1' };
    commentaryDisplayText(line, ball);
    expect(line.text).toBe('2.2 Desai to Varma, 1 run. 55/1');
  });
});
