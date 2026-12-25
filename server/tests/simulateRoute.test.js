// HTTP tests for the admin-only POST /api/matches/:id/simulate endpoint.
import { test, before, after, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';

// env.js reads process.env when it is first imported, so the JWT settings must
// be in place before the app modules load (hence the dynamic imports).
process.env.JWT_SECRET = 'test-secret-only-used-in-tests';
process.env.JWT_EXPIRES_IN = '1h';

const { createApp } = await import('../src/app.js');
const { Match } = await import('../src/models/Match.js');
const { Ball } = await import('../src/models/Ball.js');
const { User } = await import('../src/models/User.js');
const { SimulatorLease } = await import('../src/models/SimulatorLease.js');
const { createMatch, ensureDemoMatch } = await import('../src/services/matchService.js');
const { createOrPromoteAdmin } = await import('../src/services/authService.js');
const { simulationManager } = await import('../src/simulator/simulationManager.js');

let httpServer;
let baseUrl;
let adminToken;
let fanToken;

before(async () => {
  // The endpoint uses the server's real manager, which logs each lease change.
  mock.method(console, 'info', () => {});
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), User.init(), SimulatorLease.init()]);
  await new Promise((resolve) => {
    httpServer = createApp({ clientOrigins: [] }).listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  await createOrPromoteAdmin({ name: 'Admin', email: 'admin@example.com', password: 'adminpass1' });
  adminToken = (await postJson('/api/auth/login', { email: 'admin@example.com', password: 'adminpass1' })).body.token;
  fanToken = (await postJson('/api/auth/signup', { name: 'Fan', email: 'fan@example.com', password: 'fanpass1' })).body.token;
});

after(async () => {
  await simulationManager.stopAllSimulations();
  await new Promise((resolve) => httpServer.close(resolve));
  await stopTestDatabase();
  mock.restoreAll();
});

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({}), SimulatorLease.deleteMany({})]);
  await createMatch({ publicId: 'test-match', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
});

afterEach(() => simulationManager.stopAllSimulations());

async function postJson(path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}${path}`, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
  return { status: response.status, body: await response.json() };
}

function simulate(matchId, token) {
  return postJson(`/api/matches/${matchId}/simulate`, undefined, token);
}

async function waitFor(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(20);
  }
  throw new Error('timed out waiting for condition');
}

test('an admin starts simulation and balls appear in the ball history', async () => {
  const { status, body } = await simulate('test-match', adminToken);

  assert.equal(status, 200);
  assert.deepEqual(body, { matchId: 'test-match', simulating: true, started: true });
  assert.equal(simulationManager.isSimulating('test-match'), true);

  await waitFor(async () => {
    const response = await fetch(`${baseUrl}/api/matches/test-match/balls`);
    return (await response.json()).balls.length >= 1;
  });
});

test('calling it again while the match is simulating reports started: false', async () => {
  await simulate('test-match', adminToken);
  const { status, body } = await simulate('test-match', adminToken);

  assert.equal(status, 200);
  assert.deepEqual(body, { matchId: 'test-match', simulating: true, started: false });
});

test('the automatically running demo reports started: false, and the ID is case-insensitive', async () => {
  await ensureDemoMatch();
  await simulationManager.startAutoSimulations();

  const { status, body } = await simulate('DEMO', adminToken);

  assert.equal(status, 200);
  assert.deepEqual(body, { matchId: 'demo', simulating: true, started: false });
});

test('without a valid admin token nothing starts', async () => {
  const noToken = await simulate('test-match');
  const badToken = await simulate('test-match', 'not-a-jwt');
  const asFan = await simulate('test-match', fanToken);

  assert.equal(noToken.status, 401);
  assert.deepEqual(noToken.body, { error: 'Authentication required' });
  assert.equal(badToken.status, 401);
  assert.equal(asFan.status, 403);
  assert.deepEqual(asFan.body, { error: 'Admin access required' });
  assert.equal(simulationManager.isSimulating('test-match'), false);
  await delay(50);
  assert.equal(await Ball.countDocuments(), 0);
});

test('an unknown match gives 404 and a malformed ID gives 400', async () => {
  const unknown = await simulate('no-such-match', adminToken);
  const malformed = await simulate('%E0%A4%A', adminToken);

  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.body, { error: 'Match not found' });
  assert.equal(simulationManager.isSimulating('no-such-match'), false);
  assert.equal(malformed.status, 400);
  assert.deepEqual(malformed.body, { error: 'Invalid URL encoding' });
});

test('simultaneous admin requests start exactly one loop', async () => {
  const responses = await Promise.all(Array.from({ length: 5 }, () => simulate('test-match', adminToken)));

  assert.ok(responses.every((response) => response.status === 200));
  assert.equal(responses.filter((response) => response.body.started).length, 1);
});
