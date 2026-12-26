// Shared setup for the commentary suites: a match, deliveries recorded through
// the real recordDelivery, and the delivery events built from them.
import { setTimeout as delay } from 'node:timers/promises';
import { createMatch, startMatch, recordDelivery } from '../../src/services/matchService.js';

export const ORDINARY = { batterRuns: 1, extraType: 'none', extraRuns: 0 };
export const DOT = { batterRuns: 0, extraType: 'none', extraRuns: 0 };
export const FOUR = { batterRuns: 4, extraType: 'none', extraRuns: 0 };
export const SIX = { batterRuns: 6, extraType: 'none', extraRuns: 0 };
export const WIDE = { batterRuns: 0, extraType: 'wide', extraRuns: 1 };

export async function createLiveMatch(publicId, oversPerInnings = 2) {
  await createMatch({ publicId, teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', oversPerInnings });
  return startMatch(publicId);
}

let ballNumber = 0;
// Records a ball and returns recordDelivery's result.
export function bowl(publicId, delivery) {
  ballNumber += 1;
  const players = { batter: 'Karthik Raman', bowler: 'Vikram Nair' };
  const wicket = delivery.wicket ? { kind: 'bowled', playerOut: players.batter, ...delivery.wicket } : null;
  return recordDelivery(publicId, { ...players, ...delivery, wicket });
}

export async function waitFor(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(10);
  }
  throw new Error('timed out waiting for condition');
}

// Collects every live message published on a liveMessages channel.
export function collectMessages(liveMessages, name = 'collector') {
  const messages = [];
  liveMessages.on(name, ({ message }) => messages.push(message));
  return messages;
}
