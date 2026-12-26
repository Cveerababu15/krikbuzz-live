import { createEventChannel } from './eventChannel.js';

// Chat messages and commentary lines for WebSocket clients. A payload is
// { matchId, message }, where message is the JSON object sent to every client
// following that match. Unlike balls, these messages carry no seq of their
// own and are never replayed over the socket: clients fetch missed ones over
// REST (GET /chat and GET /commentary).
export function createLiveMessages({ logger = console } = {}) {
  return createEventChannel({ label: 'live messages', logger });
}

// The instance used by the server.
export const liveMessages = createLiveMessages();
