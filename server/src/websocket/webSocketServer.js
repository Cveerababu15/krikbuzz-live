import { WebSocketServer } from 'ws';
import { ApiError } from '../utils/ApiError.js';
import { findMatchByPublicId } from '../services/matchService.js';
import { validateSubscriptionQuery } from '../validators/matchValidators.js';
import { createMatchSubscription } from './matchSubscription.js';

export const WEBSOCKET_PATH = '/ws';
export const HEARTBEAT_INTERVAL_MS = 30000;
export const CLOSE_CODES = {
  goingAway: 1001,
  internalError: 1011,
  invalidRequest: 4400,
  matchNotFound: 4404,
};

const OPEN = 1;
let serverCount = 0;

function parseRequestUrl(requestUrl) {
  try {
    return new URL(requestUrl, 'http://localhost');
  } catch {
    return null;
  }
}

function rejectUpgrade(socket) {
  socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
  socket.destroy();
}

// Shares the HTTP server's port: only upgrade requests for /ws are accepted.
// Each connection follows one match: it is replayed every stored ball after
// `since`, then receives live balls from the delivery events, and chat and
// commentary from the live messages.
export function attachWebSocketServer(
  httpServer,
  { deliveryEvents, liveMessages = null, heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS, subscriptionOptions = {}, logger = console }
) {
  // Clients only listen, so anything they send is small and ignored.
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const subscriptionsByMatch = new Map();
  let closing = false;

  function addSubscription(matchId, subscription) {
    if (!subscriptionsByMatch.has(matchId)) {
      subscriptionsByMatch.set(matchId, new Set());
    }
    subscriptionsByMatch.get(matchId).add(subscription);
  }

  function removeSubscription(matchId, subscription) {
    const subscriptions = subscriptionsByMatch.get(matchId);
    subscriptions?.delete(subscription);
    if (subscriptions?.size === 0) {
      subscriptionsByMatch.delete(matchId);
    }
  }

  // Invalid requests are accepted and then closed with a code and a message,
  // because browsers cannot read the HTTP status of a refused upgrade.
  function closeWithError(socket, error) {
    let code = CLOSE_CODES.internalError;
    let body = { type: 'error', error: 'Internal server error' };
    if (error instanceof ApiError && error.statusCode === 404) {
      code = CLOSE_CODES.matchNotFound;
      body = { type: 'error', error: error.message };
    } else if (error instanceof ApiError && error.statusCode === 400) {
      code = CLOSE_CODES.invalidRequest;
      body = { type: 'error', error: error.message, details: error.details };
    } else {
      logger.error('[websocket] connection failed:', error.message);
    }
    if (socket.readyState === OPEN) {
      socket.send(JSON.stringify(body));
      socket.close(code, body.error.slice(0, 100));
    }
  }

  async function handleConnection(socket, searchParams) {
    let subscription = null;
    let matchId = null;
    socket.isAlive = true;
    socket.on('pong', () => {
      socket.isAlive = true;
    });
    socket.on('error', (error) => logger.error('[websocket] socket error:', error.message));
    socket.on('close', () => {
      if (subscription) {
        subscription.close();
        removeSubscription(matchId, subscription);
      }
    });

    try {
      const query = validateSubscriptionQuery(searchParams);
      const match = await findMatchByPublicId(query.matchId);
      if (query.since > match.lastSeq) {
        throw new ApiError(400, 'Validation failed', [`since must not be greater than the latest seq (${match.lastSeq})`]);
      }
      if (socket.readyState !== OPEN) {
        return;
      }
      matchId = match.publicId;
      subscription = createMatchSubscription({
        socket,
        match: { _id: match._id, publicId: match.publicId },
        since: query.since,
        onFailure: (error) => closeWithError(socket, error),
        ...subscriptionOptions,
      });
      // Registered before the replay reads MongoDB, so a ball committed
      // during the replay is buffered instead of missed.
      addSubscription(matchId, subscription);
      await subscription.start();
    } catch (error) {
      closeWithError(socket, error);
    }
  }

  function onUpgrade(request, socket, head) {
    const url = parseRequestUrl(request.url);
    if (closing || !url || url.pathname !== WEBSOCKET_PATH) {
      rejectUpgrade(socket);
      return;
    }
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      handleConnection(webSocket, url.searchParams);
    });
  }

  // Runs synchronously for every subscriber of the match; one failing client
  // never stops the others.
  function broadcast(event) {
    const subscriptions = subscriptionsByMatch.get(event.matchId);
    if (!subscriptions) {
      return;
    }
    for (const subscription of subscriptions) {
      try {
        subscription.onLiveBall(event.ball);
      } catch (error) {
        logger.error('[websocket] broadcast to a client failed:', error.message);
      }
    }
  }

  // Chat messages and commentary lines go to every client of the match,
  // including clients still replaying balls.
  function broadcastMessage({ matchId, message }) {
    const subscriptions = subscriptionsByMatch.get(matchId);
    if (!subscriptions) {
      return;
    }
    for (const subscription of subscriptions) {
      try {
        subscription.sendMessage(message);
      } catch (error) {
        logger.error('[websocket] message to a client failed:', error.message);
      }
    }
  }

  // A client that did not answer the previous ping is gone (or frozen).
  const heartbeat = setInterval(() => {
    for (const socket of webSocketServer.clients) {
      if (!socket.isAlive) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, heartbeatIntervalMs);
  heartbeat.unref();

  httpServer.on('upgrade', onUpgrade);
  const removeListener = deliveryEvents.onDelivery('websocket', broadcast);
  // Named per server, so two servers in one process (tests) never replace each other.
  serverCount += 1;
  const removeMessageListener = liveMessages ? liveMessages.on(`websocket-${serverCount}`, broadcastMessage) : () => {};

  // Tells every client the server is going away (1001); clients reconnect with
  // since=<last seq> to the next instance. Clients still open after
  // timeoutMs are cut off.
  async function close(timeoutMs = 1000) {
    closing = true;
    clearInterval(heartbeat);
    removeListener();
    removeMessageListener();
    httpServer.off('upgrade', onUpgrade);
    const clients = [...webSocketServer.clients];
    await Promise.all(
      clients.map(
        (socket) =>
          new Promise((resolve) => {
            if (socket.readyState !== OPEN) {
              socket.terminate();
              resolve();
              return;
            }
            const timer = setTimeout(() => {
              socket.terminate();
              resolve();
            }, timeoutMs);
            socket.once('close', () => {
              clearTimeout(timer);
              resolve();
            });
            socket.close(CLOSE_CODES.goingAway, 'Server shutting down');
          })
      )
    );
    await new Promise((resolve) => webSocketServer.close(() => resolve()));
  }

  return {
    close,
    subscriberCount: (matchId) => subscriptionsByMatch.get(matchId)?.size ?? 0,
  };
}
