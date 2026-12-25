// WebSocket integration tests: a real HTTP server on a free port, the ws
// server attached to it, and Node's built-in WebSocket as the client. Balls
// are committed with recordDelivery and then published, as the simulator does.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import NodeWebSocket from 'ws';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { createMatch, startMatch, recordDelivery, getBallsAfter } from '../src/services/matchService.js';
import { createApp } from '../src/app.js';
import { createDeliveryEvents } from '../src/events/deliveryEvents.js';
import { attachWebSocketServer, CLOSE_CODES } from '../src/websocket/webSocketServer.js';

const silentLogger = { info() {}, warn() {}, error() {} };

let httpServer;
let baseUrl;
let events;
let webSockets;
let clients = [];

async function startServer({ heartbeatIntervalMs, subscriptionOptions } = {}) {
  events = createDeliveryEvents({ logger: silentLogger });
  httpServer = http.createServer(createApp({ clientOrigins: ['http://localhost:5173'] }));
  webSockets = attachWebSocketServer(httpServer, {
    deliveryEvents: events,
    heartbeatIntervalMs,
    subscriptionOptions,
    logger: silentLogger,
  });
  await new Promise((resolve) => httpServer.listen(0, resolve));
  baseUrl = `ws://127.0.0.1:${httpServer.address().port}`;
}

async function stopServer() {
  clients.forEach((client) => client.socket.close());
  clients = [];
  await webSockets.close(200);
  await new Promise((resolve) => httpServer.close(resolve));
}

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), Ball.init()]);
});

after(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), Ball.deleteMany({})]);
});

afterEach(async () => {
  if (httpServer?.listening) await stopServer();
});

function connect(query, path = '/ws') {
  const socket = new WebSocket(`${baseUrl}${path}?${query}`);
  const client = { socket, messages: [], closeEvent: null };
  client.opened = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('error', reject);
  });
  client.closed = new Promise((resolve) => {
    socket.addEventListener('close', (event) => {
      client.closeEvent = { code: event.code, reason: event.reason };
      resolve(client.closeEvent);
    });
  });
  socket.addEventListener('message', (event) => client.messages.push(JSON.parse(event.data)));
  clients.push(client);
  return client;
}

function ballSeqs(client) {
  return client.messages.filter((message) => message.type === 'ball').map((message) => message.seq);
}

function range(from, to) {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

async function waitFor(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(5);
  }
  throw new Error('timed out waiting for condition');
}

async function createLiveMatch(publicId = 'ws-match') {
  await createMatch({ publicId, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
  await startMatch(publicId);
}

// Commits a dot ball (or a single) and publishes it, like the simulator.
async function bowl(publicId = 'ws-match', { publish = true } = {}) {
  const result = await recordDelivery(publicId, { batterRuns: 1 });
  if (publish) events.publishDelivery(result);
  return result.ball.seq;
}

async function bowlMany(count, publicId = 'ws-match', options) {
  for (let index = 0; index < count; index += 1) {
    await bowl(publicId, options);
  }
}

test('a client is replayed every ball after since in ascending order, then receives live balls', async () => {
  await startServer();
  await createLiveMatch();
  await bowlMany(6);

  const client = connect('matchId=ws-match&since=2');
  await waitFor(() => ballSeqs(client).length === 4);
  await bowl();
  await waitFor(() => ballSeqs(client).length === 5);

  assert.deepEqual(ballSeqs(client), [3, 4, 5, 6, 7]);
  const [first] = client.messages;
  assert.equal(first.type, 'ball');
  assert.equal(first.matchId, 'ws-match');
  for (const field of ['cycle', 'innings', 'over', 'ballInOver', 'batterRuns', 'extraType', 'totalRuns', 'isLegal', 'scoreAfter', 'batter', 'bowler']) {
    assert.ok(field in first, `ball message has ${field}`);
  }
});

test('since defaults to 0 and the replay is paged', async () => {
  await startServer({ subscriptionOptions: { pageSize: 4 } });
  await createLiveMatch();
  await bowlMany(11);

  const client = connect('matchId=WS-MATCH');
  await waitFor(() => ballSeqs(client).length === 11);

  assert.deepEqual(ballSeqs(client), range(1, 11));
});

test('a live ball reaches connected clients well within one second of its commit', async () => {
  await startServer();
  await createLiveMatch();
  const client = connect('matchId=ws-match&since=0');
  await client.opened;
  await waitFor(() => webSockets.subscriberCount('ws-match') === 1);
  await delay(20); // let the (empty) replay finish

  const committedAt = Date.now();
  await bowl();
  await waitFor(() => ballSeqs(client).length === 1);

  assert.ok(Date.now() - committedAt < 1000, `took ${Date.now() - committedAt} ms`);
});

test('several clients on one match all receive each ball; a client on another match receives none', async () => {
  await startServer();
  await createLiveMatch('ws-match');
  await createLiveMatch('ws-other');
  const first = connect('matchId=ws-match&since=0');
  const second = connect('matchId=ws-match&since=0');
  const other = connect('matchId=ws-other&since=0');
  await Promise.all([first.opened, second.opened, other.opened]);
  await waitFor(() => webSockets.subscriberCount('ws-match') === 2 && webSockets.subscriberCount('ws-other') === 1);
  await delay(20);

  await bowlMany(3, 'ws-match');
  await waitFor(() => ballSeqs(first).length === 3 && ballSeqs(second).length === 3);
  await delay(50);

  assert.deepEqual(ballSeqs(first), [1, 2, 3]);
  assert.deepEqual(ballSeqs(second), [1, 2, 3]);
  assert.deepEqual(ballSeqs(other), []);
});

test('balls committed while the replay is still reading are neither missed nor duplicated', async () => {
  let releaseRead;
  let readStarted = false;
  await startServer({
    subscriptionOptions: {
      loadBalls: async (...args) => {
        const page = await getBallsAfter(...args);
        if (!readStarted) {
          readStarted = true;
          await new Promise((resolve) => {
            releaseRead = resolve;
          });
        }
        return page;
      },
    },
  });
  await createLiveMatch();
  await bowlMany(10);

  const client = connect('matchId=ws-match&since=4');
  await waitFor(() => readStarted);
  await bowlMany(5); // seq 11-15, committed and published during the replay
  releaseRead();
  await waitFor(() => ballSeqs(client).length >= 11);
  await bowl();
  await waitFor(() => ballSeqs(client).length >= 12);
  await delay(50);

  assert.deepEqual(ballSeqs(client), range(5, 16));
});

test('a ball whose event was lost is fetched from MongoDB when the next one arrives', async () => {
  await startServer();
  await createLiveMatch();
  const client = connect('matchId=ws-match&since=0');
  await client.opened;
  await waitFor(() => webSockets.subscriberCount('ws-match') === 1);
  await delay(20);

  await bowl();
  await bowl('ws-match', { publish: false });
  await bowl();
  await waitFor(() => ballSeqs(client).length === 3);

  assert.deepEqual(ballSeqs(client), [1, 2, 3]);
});

test('reconnecting with the last received seq continues with no missing or repeated balls', async () => {
  await startServer();
  await createLiveMatch();
  await bowlMany(3);
  const first = connect('matchId=ws-match&since=0');
  await waitFor(() => ballSeqs(first).length === 3);
  first.socket.close();
  await first.closed;

  await bowlMany(4); // nobody is connected
  const lastSeen = ballSeqs(first).at(-1);
  const second = connect(`matchId=ws-match&since=${lastSeen}`);
  await waitFor(() => ballSeqs(second).length === 4);
  await bowl();
  await waitFor(() => ballSeqs(second).length === 5);

  assert.deepEqual([...ballSeqs(first), ...ballSeqs(second)], range(1, 8));
});

test('invalid requests are closed with 4400 and an error message', async () => {
  await startServer();
  await createLiveMatch();
  await bowlMany(2);

  const cases = [
    'since=0',
    'matchId=Not%20Valid&since=0',
    'matchId=ws-match&since=abc',
    'matchId=ws-match&since=-1',
    'matchId=ws-match&since=1.5',
    'matchId=ws-match&since=1&since=2',
    'matchId=ws-match&matchId=ws-other',
    'matchId=ws-match&since=3',
  ];
  for (const query of cases) {
    const client = connect(query);
    const closeEvent = await client.closed;
    assert.equal(closeEvent.code, CLOSE_CODES.invalidRequest, query);
    assert.equal(client.messages[0].type, 'error', query);
    assert.equal(client.messages[0].error, 'Validation failed', query);
    assert.ok(client.messages[0].details.length > 0, query);
  }
});

test('an unknown match is closed with 4404', async () => {
  await startServer();
  const client = connect('matchId=no-such-match&since=0');
  const closeEvent = await client.closed;

  assert.equal(closeEvent.code, CLOSE_CODES.matchNotFound);
  assert.deepEqual(client.messages, [{ type: 'error', error: 'Match not found' }]);
});

test('upgrades on any path other than /ws are refused', async () => {
  await startServer();
  await createLiveMatch();
  const client = connect('matchId=ws-match', '/other');

  // Node's WebSocket reports a refused upgrade with an error event only.
  await assert.rejects(client.opened);
  assert.notEqual(client.socket.readyState, WebSocket.OPEN);
});

test('a client that disconnects during the replay is removed and nothing breaks', async () => {
  let releaseRead;
  let readStarted = false;
  await startServer({
    subscriptionOptions: {
      loadBalls: async (...args) => {
        readStarted = true;
        await new Promise((resolve) => {
          releaseRead = resolve;
        });
        return getBallsAfter(...args);
      },
    },
  });
  await createLiveMatch();
  await bowlMany(3);

  const client = connect('matchId=ws-match&since=0');
  await waitFor(() => readStarted);
  client.socket.close();
  await client.closed;
  await waitFor(() => webSockets.subscriberCount('ws-match') === 0);
  releaseRead();
  await bowl();
  await delay(50);

  assert.deepEqual(ballSeqs(client), []);
});

test('the heartbeat disconnects a client that stops answering pings', async () => {
  await startServer({ heartbeatIntervalMs: 50 });
  await createLiveMatch();
  // The ws client can be told not to answer pings automatically.
  const silent = new NodeWebSocket(`${baseUrl}/ws?matchId=ws-match&since=0`, { autoPong: false });
  const answering = connect('matchId=ws-match&since=0');
  const silentClosed = new Promise((resolve) => silent.on('close', (code) => resolve(code)));
  await answering.opened;

  const code = await silentClosed;
  await delay(150);

  assert.equal(code, 1006);
  assert.equal(answering.socket.readyState, WebSocket.OPEN, 'a client answering pings stays connected');
});

test('closing the server tells every client it is going away (1001) and refuses new connections', async () => {
  await startServer();
  await createLiveMatch();
  const first = connect('matchId=ws-match&since=0');
  const second = connect('matchId=ws-match&since=0');
  await Promise.all([first.opened, second.opened]);
  await waitFor(() => webSockets.subscriberCount('ws-match') === 2);

  await webSockets.close(500);

  assert.equal((await first.closed).code, CLOSE_CODES.goingAway);
  assert.equal((await second.closed).code, CLOSE_CODES.goingAway);
  assert.equal(webSockets.subscriberCount('ws-match'), 0);
  const late = connect('matchId=ws-match&since=0');
  await assert.rejects(late.opened);
  await new Promise((resolve) => httpServer.close(resolve));
});
