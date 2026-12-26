import { toBallResponse, toMatchSummary } from '../serializers/matchSerializers.js';
import { createEventChannel } from './eventChannel.js';

// Hands every committed delivery to the registered listeners (WebSocket
// broadcast, prediction settlement, commentary). Each listener runs in its own
// promise chain, so a listener that throws or rejects is logged and never
// affects the other listeners, the caller or the simulator.
export function createDeliveryEvents({ logger = console } = {}) {
  const channel = createEventChannel({ label: 'delivery events', logger });

  // result is what recordDelivery returned, after its transaction committed.
  function publishDelivery(result) {
    let event;
    try {
      event = {
        matchId: result.match.publicId,
        matchObjectId: result.match._id,
        ball: toBallResponse(result.ball, result.match.publicId),
        match: toMatchSummary(result.match, result.ball.innings),
        overCompleted: result.overCompleted,
        inningsCompleted: result.inningsCompleted,
        matchCompleted: result.matchCompleted,
      };
    } catch (error) {
      logger.error('[delivery events] could not build the event:', error.message);
      return;
    }
    channel.publish(event);
  }

  return { onDelivery: channel.on, publishDelivery, drain: channel.drain };
}

// The instance used by the server.
export const deliveryEvents = createDeliveryEvents();
