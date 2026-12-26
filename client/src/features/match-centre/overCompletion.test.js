import { describe, expect, it } from 'vitest';
import { overCompletionKey } from './overCompletion.js';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';

describe('overCompletionKey', () => {
  it('stays the same within an over and changes on its sixth legal ball', () => {
    const bowl = createInningsBuilder();
    const balls = [];
    const keys = [];
    for (let index = 0; index < 6; index += 1) {
      balls.push(bowl({ runs: 1 }));
      keys.push(overCompletionKey(makeSummary({ balls }), balls));
    }
    expect(new Set(keys.slice(0, 5)).size).toBe(1);
    expect(keys[5]).not.toBe(keys[4]);
  });

  it('does not change for a wide (not a legal ball)', () => {
    const bowl = createInningsBuilder();
    const balls = [bowl(), bowl()];
    const before = overCompletionKey(makeSummary({ balls }), balls);
    balls.push(bowl({ extra: 'wide' }));
    expect(overCompletionKey(makeSummary({ balls }), balls)).toBe(before);
  });

  it('changes when the innings, cycle or match status changes', () => {
    const bowl = createInningsBuilder();
    const balls = [bowl()];
    const summary = makeSummary({ balls });
    const base = overCompletionKey(summary, balls);
    expect(overCompletionKey({ ...summary, currentInnings: 2 }, balls)).not.toBe(base);
    expect(overCompletionKey({ ...summary, cycle: 2 }, balls)).not.toBe(base);
    expect(overCompletionKey({ ...summary, status: 'completed' }, balls)).not.toBe(base);
  });

  it('is null without a summary', () => {
    expect(overCompletionKey(null, [])).toBeNull();
  });
});
