import { describe, expect, it } from 'vitest';
import { SESSION_KEY, clearSession, decodeJwtPayload, isTokenExpired, readSession, saveSession, tokenExpiry } from './tokenStorage.js';
import { fanUser, makeToken, tokenExpiringIn } from '../../test/jwt.js';

describe('tokenStorage', () => {
  it('decodes a JWT payload, including base64url characters', () => {
    const token = makeToken({ sub: 'abc', role: 'fan', exp: 2000000000, name: 'ü?>' });
    expect(decodeJwtPayload(token)).toMatchObject({ sub: 'abc', exp: 2000000000 });
    expect(tokenExpiry(token)).toBe(2000000000);
  });

  it('rejects malformed tokens', () => {
    expect(decodeJwtPayload('not-a-token')).toBeNull();
    expect(decodeJwtPayload('a.b')).toBeNull();
    expect(decodeJwtPayload('a.%%%.c')).toBeNull();
    expect(decodeJwtPayload(null)).toBeNull();
  });

  it('treats tokens without exp, or within 30 s of expiry, as expired', () => {
    expect(isTokenExpired(makeToken({ sub: 'x' }))).toBe(true);
    expect(isTokenExpired(tokenExpiringIn(10))).toBe(true);
    expect(isTokenExpired(tokenExpiringIn(3600))).toBe(false);
  });

  it('saves, reads and clears a session', () => {
    const token = tokenExpiringIn(3600);
    saveSession({ token, user: fanUser });
    expect(readSession()).toEqual({ token, user: fanUser });
    clearSession();
    expect(readSession()).toBeNull();
  });

  it('drops expired, corrupt or malformed sessions from storage', () => {
    saveSession({ token: tokenExpiringIn(-60), user: fanUser });
    expect(readSession()).toBeNull();
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();

    window.localStorage.setItem(SESSION_KEY, '{not json');
    expect(readSession()).toBeNull();

    saveSession({ token: tokenExpiringIn(3600), user: { ...fanUser, role: 'superuser' } });
    expect(readSession()).toBeNull();
  });
});
