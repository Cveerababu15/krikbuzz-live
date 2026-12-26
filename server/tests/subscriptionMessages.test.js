// Chat and commentary messages on a match subscription: sent at once in
// either mode, never touching the ball seq logic, and subject to the same
// slow-client limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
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

test('a message is sent while catching up and does not change lastSentSeq', async () => {
  let releaseLoad;
  const loadStarted = new Promise((resolve) => { releaseLoad = resolve; });
  let finishLoad;
  const socket = createFakeSocket();
  const subscription = createMatchSubscription({
    socket,
    match: MATCH,
    since: 3,
    loadBalls: () => {
      releaseLoad();
      return new Promise((resolve) => { finishLoad = () => resolve([{ seq: 4 }, { seq: 5 }]); });
    },
  });
  const started = subscription.start();
  await loadStarted;
  assert.equal(subscription.getMode(), 'catchingUp');

  assert.equal(subscription.sendMessage({ type: 'chat', text: 'hi' }), true);
  assert.deepEqual(socket.sent, [{ type: 'chat', text: 'hi' }]);
  assert.equal(subscription.getLastSentSeq(), 3);

  finishLoad();
  await started;
  assert.deepEqual(socket.sent.map((message) => message.type), ['chat', 'ball', 'ball']);
  assert.equal(subscription.getLastSentSeq(), 5);
  assert.equal(subscription.sendMessage({ type: 'commentary', seq: 5, text: 'line' }), true);
  assert.equal(subscription.getLastSentSeq(), 5);
});

test('a slow client is disconnected; a closed subscription sends nothing', () => {
  const slow = createFakeSocket();
  const subscription = createMatchSubscription({ socket: slow, match: MATCH, since: 0, loadBalls: async () => [], maxSocketBufferBytes: 10 });
  slow.bufferedAmount = 11;
  assert.equal(subscription.sendMessage({ type: 'chat' }), false);
  assert.equal(slow.terminated, true);
  assert.deepEqual(slow.sent, []);

  const closedSocket = createFakeSocket();
  const closed = createMatchSubscription({ socket: closedSocket, match: MATCH, since: 0, loadBalls: async () => [] });
  closed.close();
  assert.equal(closed.sendMessage({ type: 'chat' }), false);
  assert.deepEqual(closedSocket.sent, []);
});
