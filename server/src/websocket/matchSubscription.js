import { getBallsAfter } from '../services/matchService.js';

export const REPLAY_PAGE_SIZE = 500;
export const MAX_BUFFERED_BALLS = 1000;
export const MAX_SOCKET_BUFFER_BYTES = 1024 * 1024;

const OPEN = 1;

// One WebSocket client following one match. lastSentSeq is the last seq this
// client has received; a ball is only ever sent when its seq is exactly
// lastSentSeq + 1, so the client gets every ball once, in order.
//
// catchingUp: balls are read from MongoDB page by page while live balls are
//             buffered. When the database has nothing newer, the buffer is
//             flushed and the client goes live in one synchronous step.
// live:       live balls are sent as they arrive. A duplicate is dropped; a
//             gap sends the client back to catchingUp, so MongoDB fills it.
export function createMatchSubscription({
  socket,
  match,
  since,
  loadBalls = getBallsAfter,
  pageSize = REPLAY_PAGE_SIZE,
  maxBufferedBalls = MAX_BUFFERED_BALLS,
  maxSocketBufferBytes = MAX_SOCKET_BUFFER_BYTES,
  onFailure = () => {},
}) {
  let lastSentSeq = since;
  let mode = 'catchingUp';
  let buffer = [];
  let overflowed = false;
  let closed = false;

  function close() {
    closed = true;
    buffer = [];
  }

  // A client whose unsent data passes the limit is too slow to keep up. It is
  // disconnected and can reconnect with since=<last seq it received>.
  function send(ball, onFlushed) {
    if (closed || socket.readyState !== OPEN) {
      close();
      return false;
    }
    if (socket.bufferedAmount > maxSocketBufferBytes) {
      close();
      socket.terminate();
      return false;
    }
    socket.send(JSON.stringify({ type: 'ball', ...ball }), onFlushed);
    lastSentSeq = ball.seq;
    return true;
  }

  // Chat and commentary: sent at once, in either mode, because they have no
  // seq of their own and never affect lastSentSeq or the ball replay.
  function sendMessage(message) {
    if (closed || socket.readyState !== OPEN) {
      return false;
    }
    if (socket.bufferedAmount > maxSocketBufferBytes) {
      close();
      socket.terminate();
      return false;
    }
    socket.send(JSON.stringify(message));
    return true;
  }

  // Resolves once the data already sent has been written to the network, so
  // replay never queues more than one page in memory.
  async function sendPage(balls) {
    let flushed = Promise.resolve();
    for (const ball of balls) {
      if (ball.seq <= lastSentSeq) {
        continue;
      }
      if (ball.seq !== lastSentSeq + 1) {
        break;
      }
      let markFlushed;
      flushed = new Promise((resolve) => {
        markFlushed = resolve;
      });
      if (!send(ball, () => markFlushed())) {
        return;
      }
    }
    await flushed;
  }

  // Runs synchronously (no await), so no live ball can arrive halfway through.
  // Returns false if the buffer cannot be used and MongoDB must be read again.
  function goLive() {
    const buffered = buffer;
    const wasOverflowed = overflowed;
    buffer = [];
    overflowed = false;
    if (wasOverflowed) {
      return false;
    }
    for (const ball of buffered) {
      if (ball.seq <= lastSentSeq) {
        continue;
      }
      if (ball.seq !== lastSentSeq + 1 || !send(ball)) {
        return false;
      }
    }
    mode = 'live';
    return true;
  }

  async function catchUp() {
    mode = 'catchingUp';
    while (!closed) {
      const balls = await loadBalls(match, lastSentSeq, pageSize);
      if (closed) {
        return;
      }
      await sendPage(balls);
      if (closed) {
        return;
      }
      if (balls.length < pageSize && goLive()) {
        return;
      }
    }
  }

  function runCatchUp() {
    return catchUp().catch((error) => {
      close();
      onFailure(error);
    });
  }

  function onLiveBall(ball) {
    if (closed) {
      return;
    }
    if (mode === 'catchingUp') {
      if (overflowed) {
        return;
      }
      if (buffer.length >= maxBufferedBalls) {
        overflowed = true;
        buffer = [];
        return;
      }
      buffer.push(ball);
      return;
    }
    if (ball.seq <= lastSentSeq) {
      return;
    }
    if (ball.seq === lastSentSeq + 1) {
      send(ball);
      return;
    }
    runCatchUp();
  }

  return {
    start: runCatchUp,
    onLiveBall,
    sendMessage,
    close,
    getLastSentSeq: () => lastSentSeq,
    getMode: () => mode,
  };
}
