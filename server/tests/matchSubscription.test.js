// Unit tests for the per-client replay/live state machine, with a fake socket
// and an in-memory list of stored balls standing in for MongoDB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createMatchSubscription } from '../src/websocket/matchSubscription.js';

const MATCH = { _id: 'match-object-id', publicId: 'demo' };

function createFakeSocket() {
  return {
    readyState: 1,
    bufferedAmount: 0,
    sent: [],
    terminated: false,
    send(data, onFlushed) {
      this.sent.push(JSON.parse(data));
      if (onFlushed) setImmediate(onFlushed);
    },
    terminate() {
      this.terminated = true;
      this.readyState = 3;
    },
  };
}

function ball(seq) {
  return { matchId: 'demo', seq, totalRuns: 1 };
}

// Stored balls 1..count, read the way getBallsAfter reads them.
function createStore(count = 0) {
  const balls = Array.from({ length: count }, (_, index) => ball(index + 1));
  const reads = [];
  return {
    balls,
    reads,
    add(seq) {
      balls.push(ball(seq));
      return ball(seq);
    },
    async load(match, since, limit) {
      reads.push({ since, limit });
      return balls.filter((stored) => stored.seq > since).slice(0, limit);
    },
  };
}

function sentSeqs(socket) {
  return socket.sent.map((message) => message.seq);
}

function range(from, to) {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

test('replays every stored ball after since, in pages, as type "ball" messages, then goes live', async () => {
  const store = createStore(23);
  const socket = createFakeSocket();
  const subscription = createMatchSubscription({ socket, match: MATCH, since: 4, loadBalls: store.load, pageSize: 5 });

  await subscription.start();

  assert.deepEqual(sentSeqs(socket), range(5, 23));
  assert.ok(socket.sent.every((message) => message.type === 'ball' && message.matchId === 'demo'));
  assert.equal(subscription.getMode(), 'live');
  assert.deepEqual(store.reads.map((read) => read.since), [4, 9, 14, 19]);

  subscription.onLiveBall(store.add(24));
  assert.deepEqual(sentSeqs(socket).slice(-1), [24]);
});

test('balls published during the replay are buffered, and overlap with the history is dropped', async () => {
  const store = createStore(10);
  const socket = createFakeSocket();
  let releaseRead;
  const subscription = createMatchSubscription({
    socket,
    match: MATCH,
    since: 0,
    loadBalls: async (...args) => {
      const page = await store.load(...args);
      await new Promise((resolve) => {
        releaseRead = resolve;
      });
      return page;
    },
  });

  const starting = subscription.start();
  await delay(5);
  // Committed after the history read; ball 10 was in the history as well.
  subscription.onLiveBall(ball(10));
  subscription.onLiveBall(store.add(11));
  subscription.onLiveBall(store.add(12));
  releaseRead();
  await starting;

  assert.deepEqual(sentSeqs(socket), range(1, 12));
  assert.equal(subscription.getMode(), 'live');
});

test('a live duplicate is dropped and a live gap is filled from the database', async () => {
  const store = createStore(3);
  const socket = createFakeSocket();
  const subscription = createMatchSubscription({ socket, match: MATCH, since: 0, loadBalls: store.load });
  await subscription.start();

  subscription.onLiveBall(ball(3)); // duplicate
  store.add(4); // committed, but its event never arrived
  subscription.onLiveBall(store.add(5));
  await delay(20);

  assert.deepEqual(sentSeqs(socket), [1, 2, 3, 4, 5]);
  assert.equal(subscription.getMode(), 'live');
});

test('when the buffer overflows it is dropped and the database is read again', async () => {
  const store = createStore(2);
  const socket = createFakeSocket();
  let firstRead = true;
  let releaseRead;
  const subscription = createMatchSubscription({
    socket,
    match: MATCH,
    since: 0,
    maxBufferedBalls: 3,
    loadBalls: async (...args) => {
      const page = await store.load(...args);
      if (firstRead) {
        firstRead = false;
        await new Promise((resolve) => {
          releaseRead = resolve;
        });
      }
      return page;
    },
  });

  const starting = subscription.start();
  await delay(5);
  for (let seq = 3; seq <= 8; seq += 1) {
    subscription.onLiveBall(store.add(seq));
  }
  releaseRead();
  await starting;

  assert.deepEqual(sentSeqs(socket), range(1, 8));
  assert.ok(store.reads.length >= 2, 'the database was read again after the overflow');
});

test('a slow client is disconnected and receives nothing more', async () => {
  const store = createStore(2);
  const socket = createFakeSocket();
  const subscription = createMatchSubscription({
    socket,
    match: MATCH,
    since: 0,
    loadBalls: store.load,
    maxSocketBufferBytes: 1000,
  });
  await subscription.start();

  socket.bufferedAmount = 5000;
  subscription.onLiveBall(store.add(3));
  socket.bufferedAmount = 0;
  subscription.onLiveBall(store.add(4));

  assert.equal(socket.terminated, true);
  assert.deepEqual(sentSeqs(socket), [1, 2]);
});

test('a client that disconnects during the replay is sent nothing', async () => {
  const store = createStore(5);
  const socket = createFakeSocket();
  let releaseRead;
  const subscription = createMatchSubscription({
    socket,
    match: MATCH,
    since: 0,
    loadBalls: async (...args) => {
      const page = await store.load(...args);
      await new Promise((resolve) => {
        releaseRead = resolve;
      });
      return page;
    },
  });

  const starting = subscription.start();
  await delay(5);
  subscription.close();
  releaseRead();
  await starting;
  subscription.onLiveBall(store.add(6));

  assert.deepEqual(socket.sent, []);
});

test('a database failure during the replay is reported and the subscription closes', async () => {
  const socket = createFakeSocket();
  const failures = [];
  const subscription = createMatchSubscription({
    socket,
    match: MATCH,
    since: 0,
    loadBalls: async () => {
      throw new Error('database unavailable');
    },
    onFailure: (error) => failures.push(error.message),
  });

  await subscription.start();
  subscription.onLiveBall(ball(1));

  assert.deepEqual(failures, ['database unavailable']);
  assert.deepEqual(socket.sent, []);
});
