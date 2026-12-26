// End to end for Batch 2, wired the way server.js wires it (with a fake AI and
// a short simulator interval): a fan signs up, follows the match, predicts,
// chats; every ball is broadcast with exactly one commentary line, including
// a ball whose commentary write failed and was recovered at runtime; the
// commentary feed has no gaps; the prediction is settled; Ask the Match
// answers from the stored scoreboard; a restart's reconciliation leaves the
// feed complete.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { createFakeAi, silentLogger } from './helpers/fakeAi.js';
import { waitFor } from './helpers/commentaryKit.js';

process.env.JWT_SECRET = 'test-secret-only-used-in-tests';
process.env.JWT_EXPIRES_IN = '1h';

const { createApp } = await import('../src/app.js');
const { Match } = await import('../src/models/Match.js');
const { Ball } = await import('../src/models/Ball.js');
const { User } = await import('../src/models/User.js');
const { Prediction } = await import('../src/models/Prediction.js');
const { SimulatorLease } = await import('../src/models/SimulatorLease.js');
const { ChatMessage } = await import('../src/models/ChatMessage.js');
const { Commentary } = await import('../src/models/Commentary.js');
const { RateLimit } = await import('../src/models/RateLimit.js');
const { createMatch, startMatch, findMatchByPublicId } = await import('../src/services/matchService.js');
const { startPredictionSettlement } = await import('../src/services/predictionService.js');
const { createDeliveryEvents } = await import('../src/events/deliveryEvents.js');
const { createLiveMessages } = await import('../src/events/liveMessages.js');
const { attachWebSocketServer } = await import('../src/websocket/webSocketServer.js');
const { createSimulationManager } = await import('../src/simulator/simulationManager.js');
const { createSeededRandom } = await import('../src/simulator/deliveryGenerator.js');
const { createCommentaryService } = await import('../src/services/commentaryService.js');
const { createCommentarySweeper, reconcileAllCommentary } = await import('../src/services/commentaryRecovery.js');

const MATCH_ID = 'ai-live-flow';

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), User.init(), Prediction.init(), SimulatorLease.init(), ChatMessage.init(), Commentary.init(), RateLimit.init()]);
});
after(stopTestDatabase);

// One fake AI for all three features, told apart by their instructions.
function fakeGemini() {
  return createFakeAi((request) => {
    if (request.system.includes('moderate')) return { allowed: true, category: 'none' };
    if (request.system.includes('commentary')) return { line: `${JSON.parse(request.parts[0].slice(7)).batter} with a big moment` };
    return { answerType: 'score', factIds: ['inn1.total', 'inn2.total'] };
  });
}

test('chat, commentary, recovery, predictions and Ask the Match in one live match', async () => {
  const ai = fakeGemini();
  const events = createDeliveryEvents({ logger: silentLogger });
  const liveMessages = createLiveMessages({ logger: silentLogger });
  const httpServer = http.createServer(createApp({ clientOrigins: [], ai, liveMessages }));
  const webSockets = attachWebSocketServer(httpServer, { deliveryEvents: events, liveMessages, logger: silentLogger });
  startPredictionSettlement(events);
  const commentary = createCommentaryService({ ai, liveMessages, logger: silentLogger, retryDelayMs: 30 });
  events.onDelivery('commentary', commentary.handleDelivery);
  await new Promise((resolve) => httpServer.listen(0, resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const request = async (method, path, body, token) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${baseUrl}${path}`, { method, headers, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const manager = createSimulationManager({ ownerId: 'ai-live-flow', intervalMs: 30, random: createSeededRandom(21), logger: silentLogger, onDelivery: events.publishDelivery });
  const sweeper = createCommentarySweeper({ listMatchIds: manager.leasedMatchIds, liveMessages, intervalMs: 50, graceMs: 300, logger: silentLogger });

  // 1. A fan signs up and follows the match.
  const asha = await request('POST', '/api/auth/signup', { name: 'Asha', email: 'asha@example.com', password: 'ashapass1' });
  assert.equal(asha.status, 201);
  await createMatch({ publicId: MATCH_ID, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings: 2 });
  await startMatch(MATCH_ID);
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}&since=0`);
  const received = [];
  socket.addEventListener('message', (event) => received.push(JSON.parse(event.data)));
  await new Promise((resolve) => socket.addEventListener('open', resolve));
  await waitFor(() => webSockets.subscriberCount(MATCH_ID) === 1);

  // 2. She predicts over 1 and chats; the chat is broadcast.
  const prediction = await request('POST', `/api/matches/${MATCH_ID}/predictions`, { innings: 1, over: 1, bucket: '6-10' }, asha.body.token);
  assert.equal(prediction.status, 201);
  const chat = await request('POST', `/api/matches/${MATCH_ID}/chat`, { text: 'Let us go Mumbai!' }, asha.body.token);
  assert.equal(chat.status, 201);
  await waitFor(() => received.some((message) => message.type === 'chat'));
  assert.deepEqual(received.find((message) => message.type === 'chat'), { type: 'chat', ...chat.body.message });

  // 3. The simulator bowls. Commentary writes fail for a moment mid-match
  //    (three writes: the claim, the retry and its fallback), so one ball's
  //    commentary is recovered by the sweeper while the process keeps running.
  const originalCreate = Commentary.create;
  let failures = 0;
  Commentary.create = function sometimesFailing(...args) {
    if (failures < 3 && args[0]?.seq === 5) {
      failures += 1;
      return Promise.reject(new Error('injected commentary write failure'));
    }
    return originalCreate.apply(this, args);
  };
  sweeper.start();
  manager.startSimulation(MATCH_ID, { loop: false });
  await waitFor(async () => (await findMatchByPublicId(MATCH_ID)).status === 'completed', 30000);
  await manager.shutdown();
  await events.drain(5000);
  await commentary.drain(5000);
  Commentary.create = originalCreate;
  assert.ok(failures >= 2, 'the injected failure happened');

  const balls = await Ball.find({ match: (await findMatchByPublicId(MATCH_ID))._id }).sort({ seq: 1 }).lean();
  const seqs = balls.map((ball) => ball.seq);

  // The process "keeps running": the sweeper recovers the failed ball.
  const recoverySweeper = createCommentarySweeper({ listMatchIds: () => [MATCH_ID], liveMessages, graceMs: 0, logger: silentLogger });
  await recoverySweeper.sweepOnce();
  await sweeper.stop();

  // 4. Every ball reached the client in order, with exactly one commentary line each.
  await waitFor(() => received.filter((message) => message.type === 'ball').length === seqs.length);
  await waitFor(() => received.filter((message) => message.type === 'commentary').length === seqs.length, 10000);
  assert.deepEqual(received.filter((message) => message.type === 'ball').map((message) => message.seq), seqs);
  const lines = received.filter((message) => message.type === 'commentary');
  assert.deepEqual(lines.map((line) => line.seq).sort((a, b) => a - b), seqs);
  const rows = await Commentary.find().sort({ seq: 1 }).lean();
  assert.ok(rows.find((row) => row.seq === 5).reconciled, 'ball 5 was recovered');
  const notableSeqs = rows.filter((row) => row.notable).map((row) => row.seq);
  assert.ok(notableSeqs.length > 0);
  assert.ok(rows.filter((row) => row.notable && row.seq !== 5).every((row) => row.source === 'ai'));
  assert.ok(rows.filter((row) => !row.notable).every((row) => row.source === 'template'));

  // 5. The commentary feed has every seq exactly once.
  const feed = await request('GET', `/api/matches/${MATCH_ID}/commentary?since=0&limit=500`);
  assert.equal(feed.status, 200);
  assert.deepEqual(feed.body.commentary.map((line) => line.seq), seqs);
  assert.equal(feed.body.pendingSeq, null);

  // 6. The prediction is settled and on the leaderboard.
  await waitFor(async () => (await Prediction.findById(prediction.body.prediction.id)).status !== 'pending');
  const board = await request('GET', `/api/matches/${MATCH_ID}/leaderboard`);
  assert.equal(board.body.leaderboard[0].name, 'Asha');

  // 7. Ask the Match answers from the stored scoreboard.
  const stored = await findMatchByPublicId(MATCH_ID);
  const answer = await request('POST', `/api/matches/${MATCH_ID}/ask`, { question: "What's the score?" }, asha.body.token);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.answered, true);
  for (const innings of stored.innings) {
    assert.ok(answer.body.answer.includes(`${innings.battingTeam} ${innings.runs}/${innings.wickets}`));
  }

  // 8. A restart: one line lost and one stuck claim are reconciled at startup.
  const matchObjectId = stored._id;
  await Commentary.deleteOne({ match: matchObjectId, seq: seqs[3] });
  await Commentary.updateOne({ match: matchObjectId, seq: seqs[6] }, { $set: { status: 'pending', text: null, source: null, claimedAt: new Date(0) } });
  const partial = await request('GET', `/api/matches/${MATCH_ID}/commentary?since=0&limit=500`);
  assert.equal(partial.body.pendingSeq, seqs[3]);
  const reconciled = await reconcileAllCommentary({ liveMessages, graceMs: 0, logger: silentLogger });
  assert.equal(reconciled.failures, 0);
  assert.equal(reconciled.resolved, 2);
  const complete = await request('GET', `/api/matches/${MATCH_ID}/commentary?since=0&limit=500`);
  assert.deepEqual(complete.body.commentary.map((line) => line.seq), seqs);

  socket.close();
  await webSockets.close();
  await new Promise((resolve) => httpServer.close(resolve));
});
