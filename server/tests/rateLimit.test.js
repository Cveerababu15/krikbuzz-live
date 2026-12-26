// The MongoDB sliding-window rate limiter, including simultaneous attempts.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { RateLimit } from '../src/models/RateLimit.js';
import { consumeRateLimit, CHAT_RATE_LIMIT, ASK_RATE_LIMIT } from '../src/services/rateLimitService.js';

before(async () => {
  await startTestDatabase();
  await RateLimit.init();
});
after(stopTestDatabase);
beforeEach(() => RateLimit.deleteMany({}));

test('the chat and ask rules are the agreed limits', () => {
  assert.deepEqual(CHAT_RATE_LIMIT, { scope: 'chat', limit: 5, windowMs: 10000 });
  assert.deepEqual(ASK_RATE_LIMIT, { scope: 'ask', limit: 3, windowMs: 30000 });
});

test('five attempts are allowed, the sixth is refused with a retry time', async () => {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    assert.deepEqual(await consumeRateLimit(CHAT_RATE_LIMIT, 'user-1'), { allowed: true, retryAfterSeconds: 0 });
  }
  const refused = await consumeRateLimit(CHAT_RATE_LIMIT, 'user-1');
  assert.equal(refused.allowed, false);
  assert.ok(refused.retryAfterSeconds >= 1 && refused.retryAfterSeconds <= 10);

  // A refused attempt is not recorded as a hit.
  const document = await RateLimit.findById('chat:user-1').lean();
  assert.equal(document.hits.length, 5);
});

test('ten simultaneous attempts allow exactly five', async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => consumeRateLimit(CHAT_RATE_LIMIT, 'burst')));
  assert.equal(results.filter((result) => result.allowed).length, 5);
  assert.equal((await RateLimit.findById('chat:burst').lean()).hits.length, 5);
});

test('simultaneous first attempts by many users never fail and are counted per user', async () => {
  const users = ['a', 'b', 'c', 'd'];
  const results = await Promise.all(users.flatMap((user) => Array.from({ length: 7 }, () => consumeRateLimit(CHAT_RATE_LIMIT, user).then((result) => ({ user, ...result })))));
  for (const user of users) {
    assert.equal(results.filter((result) => result.user === user && result.allowed).length, 5);
  }
});

test('scopes and users are independent', async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) await consumeRateLimit(CHAT_RATE_LIMIT, 'user-2');
  assert.equal((await consumeRateLimit(CHAT_RATE_LIMIT, 'user-2')).allowed, false);
  assert.equal((await consumeRateLimit(CHAT_RATE_LIMIT, 'user-3')).allowed, true);
  assert.equal((await consumeRateLimit(ASK_RATE_LIMIT, 'user-2')).allowed, true);
});

test('attempts are allowed again once the window has passed (sliding window)', async () => {
  const rule = { scope: 'short', limit: 2, windowMs: 400 };
  assert.equal((await consumeRateLimit(rule, 'u')).allowed, true);
  await delay(250);
  assert.equal((await consumeRateLimit(rule, 'u')).allowed, true);
  assert.equal((await consumeRateLimit(rule, 'u')).allowed, false);
  await delay(250); // the first hit has left the window, the second has not
  assert.equal((await consumeRateLimit(rule, 'u')).allowed, true);
  assert.equal((await consumeRateLimit(rule, 'u')).allowed, false);
});

test('documents carry a TTL expiry one window after the last attempt', async () => {
  await consumeRateLimit(CHAT_RATE_LIMIT, 'ttl');
  const document = await RateLimit.findById('chat:ttl').lean();
  const lifetime = document.expiresAt.getTime() - document.checkedAt.getTime();
  assert.equal(lifetime, CHAT_RATE_LIMIT.windowMs);
  const indexes = await RateLimit.collection.indexes();
  assert.ok(indexes.some((index) => index.key.expiresAt === 1 && index.expireAfterSeconds === 0));
});
