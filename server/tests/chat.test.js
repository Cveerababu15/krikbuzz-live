// Fan chat over HTTP and WebSocket: auth, validation, persistence, real-time
// delivery, rate limiting and moderation (with a fake AI).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { createFakeAi, silentLogger } from './helpers/fakeAi.js';

process.env.JWT_SECRET = 'test-secret-only-used-in-tests';
process.env.JWT_EXPIRES_IN = '1h';

const { createApp } = await import('../src/app.js');
const { Match } = await import('../src/models/Match.js');
const { Ball } = await import('../src/models/Ball.js');
const { User } = await import('../src/models/User.js');
const { ChatMessage } = await import('../src/models/ChatMessage.js');
const { RateLimit } = await import('../src/models/RateLimit.js');
const { createMatch, startMatch, recordDelivery, getBallsAfter } = await import('../src/services/matchService.js');
const { createAuthToken } = await import('../src/services/authService.js');
const { createDeliveryEvents } = await import('../src/events/deliveryEvents.js');
const { createLiveMessages } = await import('../src/events/liveMessages.js');
const { attachWebSocketServer } = await import('../src/websocket/webSocketServer.js');
const { AiError } = await import('../src/ai/geminiClient.js');

const ai = createFakeAi();
const liveMessages = createLiveMessages({ logger: silentLogger });
const deliveryEvents = createDeliveryEvents({ logger: silentLogger });
let httpServer;
let webSockets;
let baseUrl;
let wsUrl;
let fan;
let otherFan;
let admin;

const allowAll = () => ({ allowed: true, category: 'none' });

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), User.init(), ChatMessage.init(), RateLimit.init()]);
  httpServer = http.createServer(createApp({ clientOrigins: [], ai, liveMessages }));
  webSockets = attachWebSocketServer(httpServer, { deliveryEvents, liveMessages, logger: silentLogger });
  await new Promise((resolve) => httpServer.listen(0, resolve));
  const { port } = httpServer.address();
  baseUrl = `http://127.0.0.1:${port}`;
  wsUrl = `ws://127.0.0.1:${port}/ws`;
  await createMatch({ publicId: 'chat-match', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 2 });
  await createMatch({ publicId: 'other-match', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 2 });
  fan = await createUser('Asha');
  otherFan = await createUser('Ravi');
  admin = await createUser('Admin', 'admin');
});

after(async () => {
  await webSockets.close();
  await new Promise((resolve) => httpServer.close(resolve));
  await stopTestDatabase();
});

beforeEach(async () => {
  ai.setHandler(allowAll);
  ai.calls.length = 0;
  await Promise.all([ChatMessage.deleteMany({}), RateLimit.deleteMany({})]);
});

async function createUser(name, role = 'fan') {
  const user = await User.create({ name, email: `${name.toLowerCase()}@example.com`, passwordHash: 'not-used', role });
  return { user, token: createAuthToken(user) };
}

async function request(method, path, { body, token, rawBody } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}${path}`, { method, headers, body: rawBody ?? (body && JSON.stringify(body)) });
  return { status: response.status, headers: response.headers, body: await response.json() };
}

const sendChat = (token, body, matchId = 'chat-match') => request('POST', `/api/matches/${matchId}/chat`, { body, token });

async function waitFor(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(10);
  }
  throw new Error('timed out waiting for condition');
}

async function connect(matchId, since = 0) {
  const before = webSockets.subscriberCount(matchId);
  const socket = new WebSocket(`${wsUrl}?matchId=${matchId}&since=${since}`);
  const messages = [];
  socket.addEventListener('message', (event) => messages.push(JSON.parse(event.data)));
  await new Promise((resolve) => socket.addEventListener('open', resolve));
  await waitFor(() => webSockets.subscriberCount(matchId) === before + 1);
  return { socket, messages, chats: () => messages.filter((message) => message.type === 'chat') };
}

test('sending requires a logged-in fan', async () => {
  assert.equal((await sendChat(null, { text: 'hi' })).status, 401);
  assert.equal((await sendChat('not-a-token', { text: 'hi' })).status, 401);
  const asAdmin = await sendChat(admin.token, { text: 'hi' });
  assert.equal(asAdmin.status, 403);
  assert.equal(asAdmin.body.error, 'Fan access required');
  assert.equal(await ChatMessage.countDocuments(), 0);
});

test('text is validated on the server: string, 1 to 280 characters, control characters removed', async () => {
  for (const body of [{}, { text: 42 }, { text: ['hi'] }, { text: '' }, { text: '   \n\t ' }, { text: 'x'.repeat(281) }]) {
    const response = await sendChat(fan.token, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.body.error, 'Validation failed');
  }
  assert.equal((await sendChat(fan.token, { text: 'x'.repeat(280) })).status, 201);
  const cleaned = await sendChat(fan.token, { text: '  What\u0000 a\nshot\u202E!  ' });
  assert.equal(cleaned.status, 201);
  assert.equal(cleaned.body.message.text, 'What a shot !');
  assert.equal(ai.calls.length, 2);
});

test('the sender is always the token user; names and ids in the body are ignored', async () => {
  const response = await sendChat(fan.token, { text: 'Come on Mumbai', user: otherFan.user._id.toString(), userId: otherFan.user._id.toString(), name: 'Ravi', userName: 'Ravi' });
  assert.equal(response.status, 201);
  assert.deepEqual(response.body.message.user, { id: fan.user._id.toString(), name: 'Asha' });
  const stored = await ChatMessage.findOne().lean();
  assert.equal(stored.user.toString(), fan.user._id.toString());
  assert.equal(stored.userName, 'Asha');
});

test('an unknown match is 404 for sending and for history', async () => {
  assert.equal((await sendChat(fan.token, { text: 'hi' }, 'no-such-match')).status, 404);
  assert.equal((await request('GET', '/api/matches/no-such-match/chat')).status, 404);
});

test('approved messages are stored and returned by the public history in order, without emails', async () => {
  for (const text of ['one', 'two', 'three']) {
    assert.equal((await sendChat(fan.token, { text })).status, 201);
  }
  assert.equal((await sendChat(otherFan.token, { text: 'four' })).status, 201);
  assert.equal(await ChatMessage.countDocuments(), 4);

  const history = await request('GET', '/api/matches/chat-match/chat');
  assert.equal(history.status, 200);
  assert.equal(history.body.matchId, 'chat-match');
  assert.deepEqual(history.body.messages.map((message) => message.text), ['one', 'two', 'three', 'four']);
  assert.deepEqual(Object.keys(history.body.messages[0]).sort(), ['createdAt', 'id', 'matchId', 'text', 'user']);
  assert.ok(!JSON.stringify(history.body).includes('@example.com'));

  const latestTwo = await request('GET', '/api/matches/chat-match/chat?limit=2');
  assert.deepEqual(latestTwo.body.messages.map((message) => message.text), ['three', 'four']);
  assert.equal((await request('GET', '/api/matches/other-match/chat')).body.messages.length, 0);
  for (const limit of ['0', '101', '-1', 'abc', '1.5']) {
    assert.equal((await request('GET', `/api/matches/chat-match/chat?limit=${limit}`)).status, 400);
  }
});

test('a message reaches every client of the match in real time, and no other match', async () => {
  const first = await connect('chat-match');
  const second = await connect('chat-match');
  const elsewhere = await connect('other-match');

  const response = await sendChat(fan.token, { text: 'Live from the stands' });
  assert.equal(response.status, 201);
  await waitFor(() => first.chats().length === 1 && second.chats().length === 1);
  const expected = { type: 'chat', ...response.body.message };
  assert.deepEqual(first.chats()[0], expected);
  assert.deepEqual(second.chats()[0], expected);
  await delay(100);
  assert.equal(elsewhere.chats().length, 0);

  for (const client of [first, second, elsewhere]) client.socket.close();
  await waitFor(() => webSockets.subscriberCount('chat-match') === 0 && webSockets.subscriberCount('other-match') === 0);
});

test('chat during ball replay is delivered at once and does not disturb ball seqs', async () => {
  await startMatch('chat-match');
  for (let index = 0; index < 6; index += 1) {
    await recordDelivery('chat-match', { batterRuns: 1, extraType: 'none', extraRuns: 0, batter: 'A', bowler: 'B' });
  }
  // A WebSocket server whose replay is slow (pages of 2 balls, 300 ms each),
  // so the chat message arrives while the client is still catching up.
  const slowServer = http.createServer();
  const slowSockets = attachWebSocketServer(slowServer, {
    deliveryEvents,
    liveMessages,
    logger: silentLogger,
    subscriptionOptions: {
      pageSize: 2,
      loadBalls: async (...args) => {
        await delay(300);
        return getBallsAfter(...args);
      },
    },
  });
  await new Promise((resolve) => slowServer.listen(0, resolve));
  const socket = new WebSocket(`ws://127.0.0.1:${slowServer.address().port}/ws?matchId=chat-match&since=0`);
  const messages = [];
  socket.addEventListener('message', (event) => messages.push(JSON.parse(event.data)));
  await new Promise((resolve) => socket.addEventListener('open', resolve));
  await waitFor(() => slowSockets.subscriberCount('chat-match') === 1);

  assert.equal((await sendChat(fan.token, { text: 'during replay' })).status, 201);
  await waitFor(() => messages.some((message) => message.type === 'chat'));
  const ballsBeforeChat = messages.findIndex((message) => message.type === 'chat');
  assert.ok(ballsBeforeChat < 6, 'the chat message did not wait for the replay to finish');

  await waitFor(() => messages.filter((message) => message.type === 'ball').length === 6);
  assert.deepEqual(messages.filter((message) => message.type === 'ball').map((ball) => ball.seq), [1, 2, 3, 4, 5, 6]);
  socket.close();
  await slowSockets.close();
  await new Promise((resolve) => slowServer.close(resolve));
});

test('the sixth message within ten seconds is refused with 429 and a retry time', async () => {
  for (let index = 1; index <= 5; index += 1) {
    assert.equal((await sendChat(fan.token, { text: `message ${index}` })).status, 201);
  }
  const refused = await sendChat(fan.token, { text: 'message 6' });
  assert.equal(refused.status, 429);
  assert.equal(refused.body.error, 'Too many chat messages; slow down');
  assert.ok(refused.body.retryAfterSeconds >= 1 && refused.body.retryAfterSeconds <= 10);
  assert.equal(refused.headers.get('retry-after'), String(refused.body.retryAfterSeconds));
  assert.equal(await ChatMessage.countDocuments(), 5);
  assert.equal(ai.calls.length, 5, 'a refused message never reaches the AI');
  // Other fans are not affected.
  assert.equal((await sendChat(otherFan.token, { text: 'still fine' })).status, 201);
});

test('six simultaneous messages from one fan: exactly five are accepted', async () => {
  const responses = await Promise.all(Array.from({ length: 6 }, (_, index) => sendChat(fan.token, { text: `burst ${index}` })));
  const statuses = responses.map((response) => response.status).sort();
  assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429]);
  assert.equal(await ChatMessage.countDocuments(), 5);
});

test('rejected messages count towards the limit', async () => {
  ai.setHandler(() => ({ allowed: false, category: 'harassment' }));
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await sendChat(fan.token, { text: `rude ${index}` })).status, 422);
  }
  ai.setHandler(allowAll);
  assert.equal((await sendChat(fan.token, { text: 'polite now' })).status, 429);
});

test('abusive messages are rejected with 422 and are neither stored nor broadcast', async () => {
  const client = await connect('chat-match');
  ai.setHandler(() => ({ allowed: false, category: 'threat' }));
  const byAi = await sendChat(fan.token, { text: 'I know where you live' });
  assert.equal(byAi.status, 422);
  assert.equal(byAi.body.error, 'Message rejected by moderation');
  assert.equal(ai.calls.length, 1);

  const byBlocklist = await sendChat(fan.token, { text: 'you bastard' });
  assert.equal(byBlocklist.status, 422);
  assert.equal(ai.calls.length, 1, 'the blocklist answers without the AI');

  ai.setHandler(() => { throw new AiError('blocked', 'safety'); });
  assert.equal((await sendChat(fan.token, { text: 'something Gemini blocks' })).status, 422);

  ai.setHandler(allowAll);
  assert.equal((await sendChat(fan.token, { text: 'Lovely cover drive' })).status, 201);
  await waitFor(() => client.chats().length === 1);
  await delay(50);
  assert.deepEqual(client.chats().map((message) => message.text), ['Lovely cover drive']);
  assert.equal(await ChatMessage.countDocuments(), 1);
  client.socket.close();
  await waitFor(() => webSockets.subscriberCount('chat-match') === 0);
});

test('when moderation is unavailable (timeout, rate limit, outage) the message is refused with 503', async () => {
  const client = await connect('chat-match');
  const failures = [
    new AiError('timeout', 'slow'),
    new AiError('rateLimited', '429', { retryAfterMs: 1000 }),
    new AiError('unavailable', 'down'),
  ];
  for (const failure of failures) {
    ai.setHandler(() => { throw failure; });
    const response = await sendChat(fan.token, { text: `while ${failure.kind}` });
    assert.equal(response.status, 503);
    assert.equal(response.body.error, 'Chat moderation is temporarily unavailable');
  }
  ai.setHandler(() => ({ allowed: 'maybe' }));
  assert.equal((await sendChat(fan.token, { text: 'malformed verdict' })).status, 503);
  await delay(100);
  assert.equal(await ChatMessage.countDocuments(), 0);
  assert.equal(client.chats().length, 0);
  client.socket.close();
  await waitFor(() => webSockets.subscriberCount('chat-match') === 0);
});

test('with no AI configured (the default app) chat answers 503', async () => {
  const plainServer = http.createServer(createApp({ clientOrigins: [], liveMessages }));
  await new Promise((resolve) => plainServer.listen(0, resolve));
  const response = await fetch(`http://127.0.0.1:${plainServer.address().port}/api/matches/chat-match/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
    body: JSON.stringify({ text: 'hello' }),
  });
  assert.equal(response.status, 503);
  await new Promise((resolve) => plainServer.close(resolve));
});

test('a failing live-message listener never turns a stored message into an error', async () => {
  const remove = liveMessages.on('broken', () => { throw new Error('listener bug'); });
  const response = await sendChat(fan.token, { text: 'still saved' });
  assert.equal(response.status, 201);
  assert.equal(await ChatMessage.countDocuments(), 1);
  remove();
});
