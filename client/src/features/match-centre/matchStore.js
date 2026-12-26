import { applyBallToSummary } from './cricket.js';

// State of one open match centre. Balls are kept for the current cycle only,
// in ascending seq order. lastSeq is the newest seq received from any source
// and is what the WebSocket reconnects with (since=lastSeq).
//
// Sequence rules (the server sends seq N+1 only after N, see WEBSOCKET_FLOW.md):
//   seq <= lastSeq       duplicate: ignored
//   seq === lastSeq + 1  applied
//   seq >  lastSeq + 1   gap: not applied; gapDetected asks the socket to
//                        reconnect from lastSeq so the server fills the gap
export const initialMatchState = {
  status: 'loading', // 'loading' | 'ready' | 'error' | 'notFound'
  error: null,
  summary: null,
  summaryStale: false,
  cycle: null,
  balls: [],
  lastSeq: 0,
  liveFromSeq: 0, // balls after this seq arrived live (they animate in)
  gapDetected: false,
  duplicatesIgnored: 0,
};

// Works on a draft whose balls array is a private copy (see 'balls/received'),
// so a replay of hundreds of balls copies the array once, not once per ball.
function receiveBall(state, ball) {
  if (ball.seq <= state.lastSeq) {
    return { ...state, duplicatesIgnored: state.duplicatesIgnored + 1 };
  }
  if (ball.seq > state.lastSeq + 1) {
    return { ...state, gapDetected: true };
  }

  // A new demo cycle: the previous playthrough's balls leave the timeline.
  if (state.cycle !== null && ball.cycle > state.cycle) {
    return { ...state, cycle: ball.cycle, balls: [ball], lastSeq: ball.seq, summaryStale: true };
  }
  if (state.cycle !== null && ball.cycle < state.cycle) {
    return { ...state, lastSeq: ball.seq };
  }

  const { summary, stale } = applyBallToSummary(state.summary, ball);
  state.balls.push(ball);
  return {
    ...state,
    cycle: state.cycle ?? ball.cycle,
    lastSeq: ball.seq,
    summary,
    summaryStale: state.summaryStale || stale,
  };
}

// Re-applies balls the client already has on top of a freshly fetched summary,
// in case the summary was read before them.
function reconcileSummary(summary, balls) {
  let current = summary;
  let stale = false;
  for (const ball of balls) {
    if (ball.seq <= current.lastSeq) continue;
    const result = applyBallToSummary(current, ball);
    current = result.summary;
    stale = stale || result.stale;
  }
  return { summary: current, stale };
}

export function matchReducer(state, action) {
  switch (action.type) {
    case 'load/start':
      return { ...initialMatchState, status: 'loading' };

    case 'load/success': {
      const { summary, balls, cycle, lastSeq } = action;
      const reconciled = reconcileSummary(summary, balls);
      return {
        ...initialMatchState,
        status: 'ready',
        summary: reconciled.summary,
        summaryStale: cycle !== summary.cycle || reconciled.stale,
        cycle,
        balls,
        lastSeq,
        liveFromSeq: lastSeq,
      };
    }

    case 'load/failure':
      return {
        ...state,
        status: action.error?.status === 404 ? 'notFound' : 'error',
        error: action.error,
      };

    case 'balls/received': {
      let next = { ...state, balls: state.balls.slice() };
      for (const ball of action.balls) {
        next = receiveBall(next, ball);
        if (next.gapDetected) break; // later balls will be replayed in order
      }
      return next.balls.length === state.balls.length && next.lastSeq === state.lastSeq && !next.gapDetected
        ? { ...state, duplicatesIgnored: next.duplicatesIgnored }
        : next;
    }

    case 'gap/handled':
      return { ...state, gapDetected: false };

    case 'summary/refreshed': {
      const fresh = action.summary;
      let { balls, cycle } = state;
      if (cycle === null || fresh.cycle > cycle) {
        // The server has moved to a new cycle we have no balls for yet.
        balls = balls.filter((ball) => ball.cycle === fresh.cycle);
        cycle = fresh.cycle;
      }
      const reconciled = reconcileSummary(fresh, balls.filter((ball) => ball.cycle === fresh.cycle));
      // A request already in flight when the next innings or cycle began
      // returns an older summary: it stays stale and is fetched again.
      return {
        ...state,
        summary: reconciled.summary,
        summaryStale: reconciled.stale || fresh.cycle < cycle,
        balls,
        cycle,
      };
    }

    case 'summary/refreshFailed':
      return { ...state, summaryStale: false };

    default:
      return state;
  }
}
