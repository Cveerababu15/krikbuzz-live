import { ballLabel } from '../match-centre/cricket.js';

// Commentary lines of the current cycle, keyed by ball seq.
//
// Sources: REST pages (GET /commentary, the cursor) and live WebSocket lines.
// Live lines can arrive out of order, before their ball, and carry no cycle;
// seqs never repeat across cycles, so a line can only ever match its own ball.
// REST pages carry the cycle: a page from a newer cycle replaces everything,
// a page from an older cycle (a late response) is ignored.
export const initialCommentaryState = {
  status: 'idle', // 'idle' | 'loading' | 'ready' | 'error'
  error: null, // the initial load failed (shown with Retry)
  syncError: null, // a later refresh failed; lines already shown stay
  cycle: null,
  lines: {}, // seq -> { seq, text, source, createdAt }
  nextSince: 0, // REST cursor: every line up to here (current cycle) is loaded
  pendingSeq: null, // first ball whose line the server hasn't finished
  latestSeq: 0,
  hasMore: false,
};

function toLine(line) {
  return { seq: line.seq, text: line.text, source: line.source, createdAt: line.createdAt ?? null };
}

export function commentaryReducer(state, action) {
  switch (action.type) {
    case 'load/start':
      return { ...initialCommentaryState, status: 'loading' };

    case 'page/received': {
      const { page } = action;
      if (state.cycle !== null && page.cycle < state.cycle) return state; // late response from an older cycle
      const newCycle = state.cycle !== null && page.cycle > state.cycle;
      const lines = newCycle ? {} : { ...state.lines };
      for (const line of page.commentary) lines[line.seq] = toLine(line);
      return {
        ...state,
        status: 'ready',
        error: null,
        syncError: null,
        cycle: page.cycle,
        lines,
        nextSince: newCycle ? page.nextSince : Math.max(state.nextSince, page.nextSince),
        pendingSeq: page.pendingSeq,
        latestSeq: page.latestSeq,
        hasMore: page.hasMore,
      };
    }

    case 'page/failed':
      if (state.status === 'loading' || state.status === 'idle') return { ...state, status: 'error', error: action.error };
      return { ...state, syncError: action.error };

    case 'live/received': {
      const { message } = action;
      const existing = state.lines[message.seq];
      if (existing && existing.text === message.text && existing.source === message.source) return state; // duplicate
      return {
        ...state,
        lines: { ...state.lines, [message.seq]: toLine({ ...message, createdAt: existing?.createdAt }) },
      };
    }

    default:
      return state;
  }
}

// The feed: lines whose ball is in the current timeline, newest first. Lines
// for balls that aren't there (an older cycle, or a ball not received yet)
// are kept but never shown.
export function selectCommentaryFeed(balls, lines) {
  const items = [];
  for (let index = balls.length - 1; index >= 0; index -= 1) {
    const line = lines[balls[index].seq];
    if (line) items.push({ ball: balls[index], line });
  }
  return items;
}

// The ball whose line is still being written, if it is in the timeline and
// no line has arrived for it yet.
export function selectPendingBall(balls, { pendingSeq, lines }) {
  if (pendingSeq === null || lines[pendingSeq]) return null;
  return balls.find((ball) => ball.seq === pendingSeq) ?? null;
}

// The text to show next to a ball that is already labelled with its over
// number. Template lines begin with that same label ("6.2 Nikhil Desai to
// Siddharth Varma, 1 run. 55/1"), so it is dropped there to avoid showing
// "6.2" twice. Only that exact prefix, only for template lines: AI lines are
// shown exactly as written, and the stored text is never changed.
export function commentaryDisplayText(line, ball) {
  if (line.source !== 'template' || !ball) return line.text;
  const prefix = `${ballLabel(ball)} `;
  return line.text.startsWith(prefix) ? line.text.slice(prefix.length) : line.text;
}
