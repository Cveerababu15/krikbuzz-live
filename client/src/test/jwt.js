// Unsigned test tokens with a chosen payload (the client only reads `exp`).
function base64Url(value) {
  return btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function makeToken(payload) {
  return `${base64Url({ alg: 'HS256', typ: 'JWT' })}.${base64Url(payload)}.signature`;
}

export function tokenExpiringIn(seconds, extra = {}) {
  return makeToken({ sub: 'user-1', role: 'fan', exp: Math.floor(Date.now() / 1000) + seconds, ...extra });
}

export const fanUser = { id: 'user-1', name: 'Asha Fan', email: 'asha@example.com', role: 'fan', createdAt: '2026-12-24T10:00:00.000Z' };
export const adminUser = { id: 'admin-1', name: 'Admin', email: 'admin@example.com', role: 'admin', createdAt: '2026-12-24T10:00:00.000Z' };
