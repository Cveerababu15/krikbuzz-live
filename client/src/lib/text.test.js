import { describe, expect, it } from 'vitest';
import { characterCount, cleanText, measureDraft } from './text.js';

describe('cleanText (mirrors the server validators)', () => {
  it('collapses whitespace and trims', () => {
    expect(cleanText('  What   a\tshot  ')).toBe('What a shot');
  });

  it('turns newlines and control or invisible characters into spaces', () => {
    expect(cleanText('line one\nline two')).toBe('line one line two');
    expect(cleanText('a\u0000b\u200Bc\u202Ed')).toBe('a b c d');
    expect(cleanText('\u2028\u2029')).toBe('');
  });

  it('handles empty values', () => {
    expect(cleanText(undefined)).toBe('');
    expect(cleanText(null)).toBe('');
  });
});

describe('characterCount', () => {
  it('counts code points after cleaning, like the server', () => {
    expect(characterCount('  hi  ')).toBe(2);
    expect(characterCount('🏏🏏')).toBe(2); // 4 UTF-16 units, 2 code points
    expect(characterCount('a\n\n\nb')).toBe(3);
  });
});

describe('measureDraft', () => {
  it('reports empty and too long against the limit', () => {
    expect(measureDraft('   ', 280)).toEqual({ length: 0, empty: true, tooLong: false });
    expect(measureDraft('x'.repeat(280), 280)).toEqual({ length: 280, empty: false, tooLong: false });
    expect(measureDraft(`${'x'.repeat(280)}   `, 280).tooLong).toBe(false); // trailing spaces are trimmed
    expect(measureDraft('x'.repeat(281), 280).tooLong).toBe(true);
  });
});
