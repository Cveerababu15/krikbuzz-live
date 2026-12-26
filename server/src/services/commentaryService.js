import { AiError } from '../ai/geminiClient.js';
import { formatOvers } from './scoringEngine.js';
import { isNotableDelivery, templateLine } from './commentaryTemplates.js';
import { claimBall, finishBall, resolveWithTemplate, toCommentaryMessage } from './commentaryStore.js';

export const COMMENTARY_AI_TIMEOUT_MS = 4000;
export const MAX_QUEUED_AI_JOBS = 3;
export const STALE_JOB_MS = 10000;
export const RETRY_DELAY_MS = 1000;
export const RATE_LIMIT_PAUSE_MS = 60000;
export const FAILURE_PAUSE_MS = 30000;
export const FAILURES_BEFORE_PAUSE = 3;
export const MAX_LINE_LENGTH = 160;

const SYSTEM_INSTRUCTION = `You write one line of live cricket commentary for a single delivery.
Use only the facts given in the FACTS JSON. Never invent players, teams, scores, records, milestones or events.
Do not mention any number that is not in FACTS.
Write one lively sentence of at most ${MAX_LINE_LENGTH} characters, with no line breaks, hashtags or emojis.
Answer with JSON: {"line": string}.`;

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: { line: { type: 'string' } },
  required: ['line'],
};

function factsFor({ ball, match = {}, inningsCompleted, matchCompleted }) {
  return {
    delivery: `${ball.over}.${ball.ballInOver}`,
    bowler: ball.bowler,
    batter: ball.batter,
    batterRuns: ball.batterRuns,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    wicket: ball.wicket,
    scoreAfter: `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}`,
    oversAfter: formatOvers(ball.scoreAfter.legalBalls),
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    target: match.target,
    inningsCompleted: Boolean(inningsCompleted),
    matchCompleted: Boolean(matchCompleted),
    result: matchCompleted ? match.result : null,
  };
}

const NUMBER_PATTERN = /\d+(?:\.\d+)?/g;

// The AI line must be one short line, and every number in it must appear in
// the facts it was given. Anything else is replaced by the template.
export function acceptAiLine(answer, facts) {
  if (typeof answer?.line !== 'string') {
    return null;
  }
  const line = answer.line.trim();
  if (line.length === 0 || [...line].length > MAX_LINE_LENGTH || /[\r\n]/.test(line)) {
    return null;
  }
  const knownNumbers = new Set(JSON.stringify(facts).match(NUMBER_PATTERN) ?? []);
  const lineNumbers = line.match(NUMBER_PATTERN) ?? [];
  return lineNumbers.every((number) => knownNumbers.has(number)) ? line : null;
}

// The live commentary path, registered as the "commentary" delivery listener.
// It never blocks a ball: the listener only claims the ball and either writes
// the template line (ordinary balls) or queues an AI job (notable balls). AI
// jobs run one at a time in the background; when the AI is slow, failing,
// rate-limited or paused, the template line is used instead.
//
// A database failure in this path is retried once after retryDelayMs; if that
// fails too, the recovery sweeper writes the template line later.
export function createCommentaryService({
  ai,
  liveMessages,
  aiEnabled = true,
  logger = console,
  aiTimeoutMs = COMMENTARY_AI_TIMEOUT_MS,
  maxQueuedJobs = MAX_QUEUED_AI_JOBS,
  staleAfterMs = STALE_JOB_MS,
  retryDelayMs = RETRY_DELAY_MS,
  rateLimitPauseMs = RATE_LIMIT_PAUSE_MS,
  failurePauseMs = FAILURE_PAUSE_MS,
  failuresBeforePause = FAILURES_BEFORE_PAUSE,
  now = Date.now,
}) {
  const queue = [];
  const retryTimers = new Set();
  const runningRetries = new Set();
  let worker = null;
  let pausedUntil = 0;
  let consecutiveFailures = 0;
  let shuttingDown = false;

  function publish(matchId, row) {
    liveMessages.publish({ matchId, message: toCommentaryMessage(matchId, row) });
  }

  async function finishWith(event, text, source) {
    const written = await finishBall({ matchObjectId: event.matchObjectId, seq: event.ball.seq, text, source });
    if (written) {
      publish(event.matchId, { seq: event.ball.seq, text, source });
    }
  }

  function finishWithTemplate(event) {
    return finishWith(event, templateLine(event), 'template');
  }

  function recordFailure(error) {
    if (error instanceof AiError && error.kind === 'rateLimited') {
      pausedUntil = now() + (error.retryAfterMs ?? rateLimitPauseMs);
      consecutiveFailures = 0;
      logger.warn(`[commentary] AI rate limited; using templates for ${pausedUntil - now()} ms`);
      return;
    }
    consecutiveFailures += 1;
    if (consecutiveFailures >= failuresBeforePause) {
      pausedUntil = now() + failurePauseMs;
      consecutiveFailures = 0;
      logger.warn(`[commentary] AI failed ${failuresBeforePause} times in a row; using templates for ${failurePauseMs} ms`);
    }
  }

  // The AI line, or null when the template must be used.
  async function aiLineFor(job) {
    if (now() - job.enqueuedAt > staleAfterMs || now() < pausedUntil) {
      return null;
    }
    const facts = factsFor(job.event);
    try {
      const answer = await ai.generateJson({
        system: SYSTEM_INSTRUCTION,
        parts: [`FACTS:\n${JSON.stringify(facts)}`],
        schema: RESPONSE_SCHEMA,
        temperature: 0.3,
        maxOutputTokens: 512,
        timeoutMs: aiTimeoutMs,
      });
      const line = acceptAiLine(answer, facts);
      if (!line) {
        recordFailure(new AiError('invalidResponse', 'commentary line rejected'));
        return null;
      }
      consecutiveFailures = 0;
      return line;
    } catch (error) {
      logger.warn(`[commentary] AI line for ball ${job.event.ball.seq} failed (${error.kind ?? 'error'}); using the template`);
      recordFailure(error);
      return null;
    }
  }

  async function runJob(job) {
    const line = await aiLineFor(job);
    if (line) {
      await finishWith(job.event, line, 'ai');
    } else {
      await finishWithTemplate(job.event);
    }
  }

  function startWorker() {
    if (worker) {
      return;
    }
    worker = (async () => {
      while (queue.length > 0 && !shuttingDown) {
        const job = queue.shift();
        await runJob(job).catch((error) => {
          logger.error('[commentary] AI job failed:', error.message);
          scheduleRetry(job.event);
        });
      }
      worker = null;
    })();
  }

  // One delayed attempt to write the template line. Cancelled at shutdown;
  // anything still unresolved is left to the sweeper or the next startup.
  function scheduleRetry(event) {
    if (shuttingDown) {
      return;
    }
    const timer = setTimeout(() => {
      retryTimers.delete(timer);
      if (shuttingDown) {
        return;
      }
      const run = resolveWithTemplate({ ...event, notable: isNotableDelivery(event) })
        .then(({ written, text }) => {
          if (written) {
            publish(event.matchId, { seq: event.ball.seq, text, source: 'template' });
          }
        })
        .catch((error) => logger.error('[commentary] retry failed; the sweeper will recover the ball:', error.message))
        .finally(() => runningRetries.delete(run));
      runningRetries.add(run);
    }, retryDelayMs);
    timer.unref();
    retryTimers.add(timer);
  }

  async function processDelivery(event, notable) {
    const claimed = await claimBall({ matchObjectId: event.matchObjectId, ball: event.ball, notable });
    if (!claimed) {
      return; // Another path already has this ball.
    }
    if (!notable || !aiEnabled || !ai.available || shuttingDown) {
      await finishWithTemplate(event);
      return;
    }
    if (queue.length >= maxQueuedJobs) {
      await finishWithTemplate(event);
      return;
    }
    queue.push({ event, enqueuedAt: now() });
    startWorker();
  }

  // The delivery listener. It resolves once the ball is claimed and either
  // finished (template) or queued (AI), which takes a couple of small writes.
  function handleDelivery(event) {
    const notable = isNotableDelivery(event);
    return processDelivery(event, notable).catch((error) => {
      logger.error(`[commentary] ball ${event.ball.seq} failed; retrying in ${retryDelayMs} ms:`, error.message);
      scheduleRetry(event);
    });
  }

  // Stops new AI work and cancels pending retries. Queued AI jobs are dropped:
  // their pending rows are finished by the next sweeper run or startup.
  function shutdown() {
    shuttingDown = true;
    queue.length = 0;
    for (const timer of retryTimers) {
      clearTimeout(timer);
    }
    retryTimers.clear();
  }

  // Waits for the AI job and retries already running, at most timeoutMs.
  async function drain(timeoutMs) {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      timer.unref();
    });
    await Promise.race([Promise.allSettled([worker, ...runningRetries]), timeout]);
    clearTimeout(timer);
  }

  return {
    handleDelivery,
    shutdown,
    drain,
    pendingRetries: () => retryTimers.size,
    queueLength: () => queue.length,
    isPaused: () => now() < pausedUntil,
  };
}
