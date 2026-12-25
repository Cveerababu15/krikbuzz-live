// End to end: a fan signs up, follows the match over WebSocket, predicts an
// over, the simulator bowls, every committed ball is broadcast, the over's
// window closes when it starts, the prediction is settled and the leaderboard
// shows it. Wired the same way as server.js, with a short simulator interval.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';

process.env.JWT_SECRET = 'test-secret-only-used-in-tests';
process.env.JWT_EXPIRES_IN = '1h';

const { createApp } = await import('../src/app.js');
const { Match } = await import('../src/models/Match.js');
const { Ball } = await import('../src/models/Ball.js');
const { User } = await import('../src/models/User.js');
const { Prediction } = await import('../src/models/Prediction.js');
const { SimulatorLease } = await import('../src/models/SimulatorLease.js');
const { createMatch, startMatch, findMatchByPublicId } = await import('../src/services/matchService.js');
const { startPredictionSettlement, reconcilePendingPredictions } = await import('../src/services/predictionService.js');
const { createDeliveryEvents } = await import('../src/events/deliveryEvents.js');
const { attachWebSocketServer } = await import('../src/websocket/webSocketServer.js');
const { createSimulationManager } = await import('../src/simulator/simulationManager.js');
const { createSeededRandom } = await import('../src/simulator/deliveryGenerator.js');

const MATCH_ID = 'live-flow';
const silentLogger = { info() {}, warn() {}, error() {} };
let httpServer;
let baseUrl;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), User.init(), Prediction.init(), SimulatorLease.init()]);
});

after(stopTestDatabase);

async function request(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

async function waitFor(condition, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(10);
  }
  throw new Error('timed out waiting for condition');
}

test('sign up, watch, predict, simulate, settle and rank', async () => {
  const events = createDeliveryEvents({ logger: silentLogger });
  httpServer = http.createServer(createApp({ clientOrigins: [] }));
  const webSockets = attachWebSocketServer(httpServer, { deliveryEvents: events, logger: silentLogger });
  startPredictionSettlement(events);
  await new Promise((resolve) => httpServer.listen(0, resolve));
  const port = httpServer.address().port;
  baseUrl = `http://127.0.0.1:${port}`;
  const simulator = createSimulationManager({
    ownerId: 'live-flow',
    intervalMs: 30,
    random: createSeededRandom(21),
    logger: silentLogger,
    onDelivery: events.publishDelivery,
  });

  // 1. Fans sign up through the API.
  const asha = await request('POST', '/api/auth/signup', { name: 'Asha', email: 'asha@example.com', password: 'ashapass1' });
  const ravi = await request('POST', '/api/auth/signup', { name: 'Ravi', email: 'ravi@example.com', password: 'ravipass1' });
  assert.equal(asha.status, 201);

  // 2. Asha follows the match.
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 2 });
  await startMatch(MATCH_ID);
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);
  const received = [];
  socket.addEventListener('message', (event) => received.push(JSON.parse(event.data)));
  await new Promise((resolve) => socket.addEventListener('open', resolve));
  await waitFor(() => webSockets.subscriberCount(MATCH_ID) === 1);

  // 3. Asha predicts over 1 before it starts.
  const prediction = await request('POST', `/api/matches/${MATCH_ID}/predictions`, { innings: 1, over: 1, bucket: '6-10' }, asha.body.token);
  assert.equal(prediction.status, 201);

  // 4-6. The simulator bowls; once over 1 has started its window is closed.
  simulator.startSimulation(MATCH_ID, { loop: false });
  await waitFor(async () => Boolean(await Ball.exists({ innings: 1, over: 1 })));
  const late = await request('POST', `/api/matches/${MATCH_ID}/predictions`, { innings: 1, over: 1, bucket: '0-5' }, ravi.body.token);
  assert.equal(late.status, 409);
  assert.equal(late.body.error, 'Predictions for this over are closed');

  // 7-8. Over 1 completes and the prediction is settled.
  await waitFor(async () => (await Prediction.findById(prediction.body.prediction.id)).status !== 'pending');
  await waitFor(async () => (await findMatchByPublicId(MATCH_ID)).status === 'completed');
  await simulator.shutdown();
  await events.drain(5000);

  // 5. Every committed ball reached the client, in order, exactly once.
  const storedSeqs = (await Ball.find().sort({ seq: 1 }).lean()).map((ball) => ball.seq);
  await waitFor(() => received.length === storedSeqs.length, 5000);
  assert.deepEqual(received.map((message) => message.seq), storedSeqs);
  assert.deepEqual(storedSeqs, Array.from({ length: storedSeqs.length }, (_, index) => index + 1));
  assert.ok(received.every((message) => message.type === 'ball'));

  // The settlement used the runs of over 1 as stored.
  const settled = await Prediction.findById(prediction.body.prediction.id).lean();
  const over1Runs = (await Ball.find({ innings: 1, over: 1 }).lean()).reduce((sum, ball) => sum + ball.totalRuns, 0);
  assert.equal(settled.status, 'scored');
  assert.equal(settled.actualRuns, over1Runs);

  // 9. The leaderboard shows Asha's points; a second reconciliation (a restart) changes nothing.
  const board = await request('GET', `/api/matches/${MATCH_ID}/leaderboard`);
  assert.equal(board.status, 200);
  assert.deepEqual(board.body.leaderboard, [
    { rank: 1, userId: asha.body.user.id, name: 'Asha', points: settled.points, predictions: 1, exact: settled.points === 10 ? 1 : 0, adjacent: settled.points === 3 ? 1 : 0 },
  ]);
  await reconcilePendingPredictions({ logger: silentLogger });
  assert.deepEqual((await request('GET', `/api/matches/${MATCH_ID}/leaderboard`)).body, board.body);

  socket.close();
  await webSockets.close(500);
  await new Promise((resolve) => httpServer.close(resolve));
});
