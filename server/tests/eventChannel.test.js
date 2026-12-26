// The generic event channel behind deliveryEvents and liveMessages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createEventChannel } from '../src/events/eventChannel.js';
import { createLiveMessages } from '../src/events/liveMessages.js';
import { createRecordingLogger } from './helpers/fakeAi.js';

test('a throwing or rejecting listener is logged and never affects the others', async () => {
  const logger = createRecordingLogger();
  const channel = createEventChannel({ label: 'test', logger });
  const received = [];
  channel.on('throws', () => {
    throw new Error('sync failure');
  });
  channel.on('rejects', async () => {
    throw new Error('async failure');
  });
  channel.on('works', (payload) => received.push(payload));

  assert.doesNotThrow(() => channel.publish({ n: 1 }));
  await channel.drain(1000);

  assert.deepEqual(received, [{ n: 1 }]);
  assert.equal(logger.lines.length, 2);
  assert.ok(logger.lines.some((line) => line.includes('"throws" failed') && line.includes('sync failure')));
  assert.ok(logger.lines.some((line) => line.includes('"rejects" failed') && line.includes('async failure')));
});

test('removing a listener stops its deliveries; drain waits at most the timeout', async () => {
  const channel = createEventChannel({ label: 'test', logger: createRecordingLogger() });
  const received = [];
  const remove = channel.on('a', (payload) => received.push(payload));
  channel.publish(1);
  remove();
  channel.publish(2);
  await channel.drain(1000);
  assert.deepEqual(received, [1]);

  channel.on('slow', () => delay(5000));
  channel.publish(3);
  const startedAt = Date.now();
  await channel.drain(100);
  assert.ok(Date.now() - startedAt < 1000);
});

test('live messages are an event channel of their own', async () => {
  const liveMessages = createLiveMessages({ logger: createRecordingLogger() });
  const received = [];
  liveMessages.on('websocket', (payload) => received.push(payload));
  liveMessages.publish({ matchId: 'demo', message: { type: 'chat' } });
  await liveMessages.drain(1000);
  assert.deepEqual(received, [{ matchId: 'demo', message: { type: 'chat' } }]);
});

test("a remover never removes a newer listener registered under the same name", async () => {
  const channel = createEventChannel({ label: 'test', logger: createRecordingLogger() });
  const received = [];
  const removeOld = channel.on('same', () => received.push('old'));
  channel.on('same', () => received.push('new'));
  removeOld();
  channel.publish({});
  await channel.drain(1000);
  assert.deepEqual(received, ['new']);
});
