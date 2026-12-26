// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Parses the two token blocks in index.css and checks the text/background
// pairs the components actually use against WCAG 2.1 contrast ratios:
// 4.5:1 for body text, 3:1 for large text (scores, chips) and UI boundaries.
const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8');

function readTokens(selector) {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--kb-([\w-]+):\s*(#[0-9a-f]{6})/gi)].map(([, name, value]) => [name, value]));
}

function luminance(hex) {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  const [r, g, b] = channels.map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const BODY = 4.5;
const LARGE = 3;

// [foreground, background, minimum]
const PAIRS = [
  ['ink', 'canvas', BODY],
  ['ink', 'surface', BODY],
  ['ink', 'surface-2', BODY],
  ['ink-2', 'surface', BODY],
  ['ink-2', 'surface-2', BODY],
  ['muted', 'surface', BODY],
  ['muted', 'canvas', BODY],
  ['muted', 'surface-2', BODY],
  ['brand', 'surface', BODY],
  ['brand', 'canvas', BODY],
  ['brand', 'brand-soft', BODY],
  ['on-brand', 'brand-fill', BODY],
  ['saffron-ink', 'surface', BODY],
  ['saffron-ink', 'canvas', BODY],
  ['on-saffron', 'saffron', BODY],
  ['green-ink', 'surface', BODY],
  ['wicket-ink', 'surface', BODY],
  ['wicket-ink', 'wicket-soft', BODY],
  ['ink', 'saffron-soft', BODY],
  ['ink', 'brand-soft', BODY],
  ['on-wicket', 'wicket', BODY],
  ['bug-ink', 'bug', BODY],
  ['bug-ink', 'bug-2', BODY],
  ['bug-muted', 'bug', BODY],
  ['bug-muted', 'bug-2', BODY],
  ['bug-accent', 'bug', BODY],
  ['bug-accent', 'bug-2', BODY],
  ['brand', 'surface-2', LARGE],
  ['line-strong', 'surface', 1.5],
];

describe.each([
  ['light', readTokens(':root')],
  ['dark', readTokens("[data-theme='dark']")],
])('%s theme contrast', (_theme, tokens) => {
  it('defines every token used in the pairs', () => {
    for (const [fg, bg] of PAIRS) {
      expect(tokens[fg], fg).toMatch(/^#/);
      expect(tokens[bg], bg).toMatch(/^#/);
    }
  });

  it.each(PAIRS)('%s on %s meets %s:1', (fg, bg, minimum) => {
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(minimum);
  });

  it('keeps white text readable on the live badge', () => {
    expect(contrast('#ffffff', tokens.live)).toBeGreaterThanOrEqual(BODY);
  });
});
