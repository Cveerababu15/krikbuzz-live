// The live commentary path: one line per committed ball, AI only for notable
// balls, no duplicates, template fallback for every AI failure, and AI work
// never holding up balls.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { createFakeAi, silentLogger } from './helpers/fakeAi.js';
import { createLiveMatch, bowl, waitFor, collectMessages, ORDINARY, DOT, FOUR, SIX, WIDE } from './helpers/commentaryKit.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { Commentary } from '../src/models/Commentary.js';
import { SimulatorLease } from '../src/models/SimulatorLease.js';
import { createDeliveryEvents } from '../src/events/deliveryEvents.js';
import { createLiveMessages } from '../src/events/liveMessages.js';
import { createCommentaryService } from '../src/services/commentaryService.js';
import { resolveWithTemplate } from '../src/services/commentaryStore.js';
import { AiError } from '../src/ai/geminiClient.js';
import { attachWebSocketServer } from '../src/websocket/webSocketServer.js';
import { createSimulationManager } from '../src/simulator/simulationManager.js';
import { createSeededRandom } from '../src/simulator/deliveryGenerator.js';

let matchCounter = 0;
let matchId;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init(), Commentary.init(), SimulatorLease.init()]);
});
after(stopTestDatabase);

beforeEach(async () => {
  matchCounter += 1;
  matchId = `commentary-${matchCounter}`;
  await createLiveMatch(matchId, 20);
});

// A fresh pipeline: delivery events -> commentary service -> live messages.
function setup({ handler = (request) => ({ line: `AI: ${JSON.parse(request.parts[0].slice(7)).delivery}` }), ...options } = {}) {
  const ai = createFakeAi(handler);
  const liveMessages = createLiveMessages({ logger: silentLogger });
  const messages = collectMessages(liveMessages);
  const events = createDeliveryEvents({ logger: silentLogger });
  const service = createCommentaryService({ ai, liveMessages, logger: silentLogger, ...options });
  events.onDelivery('commentary', service.handleDelivery);
  const results = [];
  async function deliver(delivery) {
    const result = await bowl(matchId, delivery);
    results.push(result);
    events.publishDelivery(result);
    return result;
  }
  return { ai, liveMessages, messages, events, service, deliver, results };
}

async function rowsFor(id = matchId) {
  const match = await Match.findOne({ publicId: id });
  return Commentary.find({ match: match._id }).sort({ seq: 1 }).lean();
}

const factsOf = (request) => JSON.parse(request.parts[0].slice('FACTS:\n'.length));

test('every committed ball gets exactly one line; only notable balls call the AI', async () => {
  const pipeline = setup();
  const script = [ORDINARY, FOUR, DOT, WIDE, SIX, ORDINARY, { ...DOT, wicket: { kind: 'caught' } }, ORDINARY];
  for (const delivery of script) await pipeline.deliver(delivery);
  await waitFor(async () => (await rowsFor()).every((row) => row.status === 'ready') && pipeline.messages.length === script.length);

  const rows = await rowsFor();
  const seqs = pipeline.results.map((result) => result.ball.seq);
  assert.deepEqual(rows.map((row) => row.seq), seqs);
  assert.deepEqual(pipeline.messages.map((message) => message.seq).sort((a, b) => a - b), seqs);
  assert.deepEqual(rows.map((row) => row.source), ['template', 'ai', 'template', 'template', 'ai', 'template', 'ai', 'template']);
  assert.deepEqual(rows.map((row) => row.notable), [false, true, false, false, true, false, true, false]);
  assert.equal(pipeline.ai.calls.length, 3);
  for (const message of pipeline.messages) {
    assert.deepEqual(Object.keys(message).sort(), ['matchId', 'seq', 'source', 'text', 'type']);
    assert.equal(message.type, 'commentary');
    assert.equal(message.matchId, matchId);
  }
  assert.equal(rows[0].text, '0.1 Vikram Nair to Karthik Raman, 1 run. 1/0');
});

test('the AI sees only the ball and match facts, and the rules', async () => {
  const pipeline = setup();
  const result = await pipeline.deliver(FOUR);
  await waitFor(() => pipeline.ai.calls.length === 1 && pipeline.messages.length === 1);
  const [request] = pipeline.ai.calls;
  assert.match(request.system, /Use only the facts given/);
  assert.equal(request.parts.length, 1);
  assert.deepEqual(factsOf(request), {
    delivery: `${result.ball.over}.${result.ball.ballInOver}`,
    bowler: 'Vikram Nair',
    batter: 'Karthik Raman',
    batterRuns: 4,
    extraType: 'none',
    extraRuns: 0,
    wicket: null,
    scoreAfter: `${result.ball.scoreAfter.runs}/${result.ball.scoreAfter.wickets}`,
    oversAfter: '0.1',
    battingTeam: 'Mumbai Mavericks',
    bowlingTeam: 'Chennai Chargers',
    target: null,
    inningsCompleted: false,
    matchCompleted: false,
    result: null,
  });
  assert.equal(request.timeoutMs, 4000);
});

test('the same delivery event published twice produces one row and one message', async () => {
  const pipeline = setup();
  const result = await pipeline.deliver(FOUR);
  pipeline.events.publishDelivery(result);
  pipeline.events.publishDelivery(result);
  await waitFor(async () => (await rowsFor())[0]?.status === 'ready');
  await delay(100);
  assert.equal((await rowsFor()).length, 1);
  assert.equal(pipeline.messages.length, 1);
  assert.equal(pipeline.ai.calls.length, 1);
});

test('two commentary services (two processes) handling the same ball produce one line', async () => {
  const first = setup();
  const second = setup();
  const result = await bowl(matchId, SIX);
  first.events.publishDelivery(result);
  second.events.publishDelivery(result);
  await waitFor(async () => (await rowsFor())[0]?.status === 'ready');
  await delay(100);
  assert.equal((await rowsFor()).length, 1);
  assert.equal(first.messages.length + second.messages.length, 1);
  assert.equal(first.ai.calls.length + second.ai.calls.length, 1);
});

test('a worker finish racing a recovery finish publishes the ball once', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const pipeline = setup({ handler: async () => { await gate; return { line: 'Late AI line' }; } });
  const result = await pipeline.deliver(FOUR);
  await waitFor(() => pipeline.ai.calls.length === 1);
  // Recovery finishes the pending row first...
  const recovered = await resolveWithTemplate({ matchObjectId: result.match._id, ball: pipeline.results[0].ball, match: {}, notable: true });
  assert.equal(recovered.written, true);
  // ...then the AI answers: its conditional finish changes nothing.
  release();
  await pipeline.service.drain(2000);
  const [row] = await rowsFor();
  assert.equal(row.source, 'template');
  assert.equal(row.reconciled, true);
  assert.equal(pipeline.messages.length, 0, 'only the caller that wrote the line publishes it (here recovery, with no channel)');
});

test('AI timeouts, outages, rate limits, safety blocks and invalid lines fall back to the template', async () => {
  const failures = [
    () => { throw new AiError('timeout', 'slow'); },
    () => { throw new AiError('unavailable', 'down'); },
    () => { throw new AiError('blocked', 'safety'); },
    () => ({ line: 'two\nlines' }),
    () => ({ line: 'Raman brings up his 100!' }),
    () => ({ nothing: true }),
    () => { throw new Error('unexpected bug'); },
  ];
  for (const handler of failures) {
    const pipeline = setup({ handler, failuresBeforePause: 100 });
    const result = await pipeline.deliver(FOUR);
    await waitFor(() => pipeline.messages.length === 1);
    assert.equal(pipeline.messages[0].source, 'template');
    assert.equal(pipeline.messages[0].seq, result.ball.seq);
    assert.match(pipeline.messages[0].text, /FOUR/);
  }
});

test('a 429 pauses AI calls for the retry delay, then AI commentary resumes', async () => {
  let calls = 0;
  const pipeline = setup({
    handler: () => {
      calls += 1;
      if (calls === 1) throw new AiError('rateLimited', '429', { retryAfterMs: 300 });
      return { line: 'Back on air' };
    },
  });
  await pipeline.deliver(FOUR);
  await waitFor(() => pipeline.messages.length === 1);
  assert.equal(pipeline.service.isPaused(), true);
  await pipeline.deliver(SIX);
  await waitFor(() => pipeline.messages.length === 2);
  assert.equal(calls, 1, 'no AI call while paused');
  assert.equal(pipeline.messages[1].source, 'template');

  await delay(350);
  assert.equal(pipeline.service.isPaused(), false);
  await pipeline.deliver(FOUR);
  await waitFor(() => pipeline.messages.length === 3);
  assert.equal(pipeline.messages[2].source, 'ai');
  assert.equal(pipeline.messages[2].text, 'Back on air');
});

test('three AI failures in a row pause AI calls; after the pause the AI is used again', async () => {
  let calls = 0;
  const pipeline = setup({
    failurePauseMs: 300,
    handler: () => {
      calls += 1;
      if (calls <= 3) throw new AiError('unavailable', 'down');
      return { line: 'Recovered' };
    },
  });
  for (let index = 0; index < 3; index += 1) {
    await pipeline.deliver(FOUR);
    await waitFor(() => pipeline.messages.length === index + 1);
  }
  assert.equal(pipeline.service.isPaused(), true);
  await pipeline.deliver(FOUR);
  await waitFor(() => pipeline.messages.length === 4);
  assert.equal(calls, 3);
  await delay(350);
  await pipeline.deliver(SIX);
  await waitFor(() => pipeline.messages.length === 5);
  assert.equal(pipeline.messages[4].source, 'ai');
});

test('ordinary balls are never held behind a notable ball waiting for the AI', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const pipeline = setup({ handler: async () => { await gate; return { line: 'Finally' }; } });
  const notable = await pipeline.deliver(FOUR);
  const ordinary = [];
  for (let index = 0; index < 3; index += 1) ordinary.push((await pipeline.deliver(ORDINARY)).ball.seq);
  await waitFor(() => pipeline.messages.length === 3);
  assert.deepEqual(pipeline.messages.map((message) => message.seq), ordinary);
  release();
  await waitFor(() => pipeline.messages.length === 4);
  assert.equal(pipeline.messages[3].seq, notable.ball.seq);
  assert.equal(pipeline.messages[3].source, 'ai');
});

test('a full AI queue and stale jobs use the template', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const pipeline = setup({ maxQueuedJobs: 1, staleAfterMs: 100, handler: async () => { await gate; return { line: 'AI line' }; } });
  const first = await pipeline.deliver(FOUR); // taken by the worker
  await waitFor(() => pipeline.ai.calls.length === 1);
  const second = await pipeline.deliver(SIX); // queued
  const third = await pipeline.deliver(FOUR); // queue full -> template at once
  await waitFor(() => pipeline.messages.length === 1);
  assert.deepEqual(pipeline.messages[0], { type: 'commentary', matchId, seq: third.ball.seq, text: pipeline.messages[0].text, source: 'template' });

  await delay(150); // the queued job is now stale
  release();
  await waitFor(() => pipeline.messages.length === 3);
  const bySeq = Object.fromEntries(pipeline.messages.map((message) => [message.seq, message.source]));
  assert.equal(bySeq[first.ball.seq], 'ai');
  assert.equal(bySeq[second.ball.seq], 'template');
  assert.equal(pipeline.ai.calls.length, 1, 'the stale job never called the AI');
});

test('with AI commentary disabled or no AI configured, every line is a template', async () => {
  const disabled = setup({ aiEnabled: false });
  await disabled.deliver(FOUR);
  await waitFor(() => disabled.messages.length === 1);
  assert.equal(disabled.messages[0].source, 'template');
  assert.equal(disabled.ai.calls.length, 0);

  const noKey = setup();
  noKey.ai.available = false;
  await noKey.deliver(SIX);
  await waitFor(() => noKey.messages.length === 1);
  assert.equal(noKey.messages[0].source, 'template');
  assert.equal(noKey.ai.calls.length, 0);
});

test('a slow AI never holds up ball commits or WebSocket ball delivery', async () => {
  const events = createDeliveryEvents({ logger: silentLogger });
  const liveMessages = createLiveMessages({ logger: silentLogger });
  const commentaryMessages = collectMessages(liveMessages);
  const ai = createFakeAi(async () => { await delay(5000); return { line: 'Very late line' }; });
  const service = createCommentaryService({ ai, liveMessages, logger: silentLogger, staleAfterMs: 500 });
  events.onDelivery('commentary', service.handleDelivery);

  const httpServer = http.createServer();
  const sockets = attachWebSocketServer(httpServer, { deliveryEvents: events, liveMessages, logger: silentLogger });
  await new Promise((resolve) => httpServer.listen(0, resolve));
  const slowMatch = `${matchId}-slow`;
  await createLiveMatch(slowMatch, 2);
  const socket = new WebSocket(`ws://127.0.0.1:${httpServer.address().port}/ws?matchId=${slowMatch}&since=0`);
  const received = [];
  socket.addEventListener('message', (event) => received.push({ at: Date.now(), message: JSON.parse(event.data) }));
  await new Promise((resolve) => socket.addEventListener('open', resolve));
  await waitFor(() => sockets.subscriberCount(slowMatch) === 1);

  const manager = createSimulationManager({ ownerId: 'slow-ai', intervalMs: 20, random: createSeededRandom(5), logger: silentLogger, onDelivery: events.publishDelivery });
  manager.startSimulation(slowMatch, { loop: false });
  await waitFor(async () => (await Match.findOne({ publicId: slowMatch })).status === 'completed', 20000);
  await manager.shutdown();

  const balls = await Ball.find({ match: (await Match.findOne({ publicId: slowMatch }))._id }).sort({ seq: 1 }).lean();
  assert.ok(balls.length >= 12);
  let largestCommitGap = 0;
  for (let index = 1; index < balls.length; index += 1) {
    largestCommitGap = Math.max(largestCommitGap, balls[index].createdAt - balls[index - 1].createdAt);
  }
  assert.ok(largestCommitGap < 1000, `largest gap between commits ${largestCommitGap} ms`);

  await waitFor(() => received.filter((entry) => entry.message.type === 'ball').length === balls.length);
  const ballMessages = received.filter((entry) => entry.message.type === 'ball');
  assert.deepEqual(ballMessages.map((entry) => entry.message.seq), balls.map((ball) => ball.seq));
  // The whole innings was broadcast long before the first AI call could answer.
  assert.ok(ballMessages.at(-1).at - ballMessages[0].at < 5000);

  // Every ball still ends up with exactly one line.
  await waitFor(() => commentaryMessages.length === balls.length, 15000);
  assert.deepEqual([...new Set(commentaryMessages.map((message) => message.seq))].sort((a, b) => a - b), balls.map((ball) => ball.seq));

  socket.close();
  await sockets.close();
  await new Promise((resolve) => httpServer.close(resolve));
  await service.drain(6000);
});
