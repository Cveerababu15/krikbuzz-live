import { readStorage, writeStorage } from '../../lib/storage.js';

// The backend issues a 7-day bearer JWT and has no cookies, refresh tokens or
// /me endpoint, so the session ({ token, user } from login/signup) is kept in
// localStorage. The payload is decoded only to read `exp`: the server stays the
// authority, and any 401 on an authenticated request ends the session.

export const SESSION_KEY = 'krikbuzz-session';
const EXPIRY_SKEW_SECONDS = 30;

export function decodeJwtPayload(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

// Seconds since epoch, or null when the token has no usable exp.
export function tokenExpiry(token) {
  const exp = decodeJwtPayload(token)?.exp;
  return Number.isFinite(exp) ? exp : null;
}

export function isTokenExpired(token, nowMs = Date.now()) {
  const exp = tokenExpiry(token);
  if (exp === null) return true;
  return nowMs / 1000 >= exp - EXPIRY_SKEW_SECONDS;
}

function isValidUser(user) {
  return (
    user &&
    typeof user === 'object' &&
    typeof user.id === 'string' &&
    typeof user.name === 'string' &&
    (user.role === 'fan' || user.role === 'admin')
  );
}

// Returns { token, user } or null. Corrupt or expired sessions are removed.
export function readSession(nowMs = Date.now()) {
  const raw = readStorage(SESSION_KEY);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw);
    if (typeof session?.token === 'string' && isValidUser(session.user) && !isTokenExpired(session.token, nowMs)) {
      return { token: session.token, user: session.user };
    }
  } catch {
    // fall through: corrupt JSON
  }
  writeStorage(SESSION_KEY, null);
  return null;
}

export function saveSession({ token, user }) {
  writeStorage(SESSION_KEY, JSON.stringify({ token, user }));
}

export function clearSession() {
  writeStorage(SESSION_KEY, null);
}
