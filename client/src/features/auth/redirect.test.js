import { describe, expect, it } from 'vitest';
import { safeRedirectPath } from './redirect.js';

describe('safeRedirectPath', () => {
  it('follows same-site paths', () => {
    expect(safeRedirectPath('/matches/demo/scorecard')).toBe('/matches/demo/scorecard');
    expect(safeRedirectPath('/account?tab=1')).toBe('/account?tab=1');
  });

  it('refuses external, protocol-relative and auth-page targets', () => {
    for (const value of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/login', '/signup', undefined, 42]) {
      expect(safeRedirectPath(value)).toBe('/');
    }
  });
});
