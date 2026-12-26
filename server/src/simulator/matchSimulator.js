import {
  findMatchByPublicId,
  findBallsOfCurrentInnings,
  startMatch,
  recordDelivery,
} from '../services/matchService.js';
import { acquireLease, releaseLease, LeaseLostError, LEASE_DURATION_MS } from '../services/simulatorLeaseService.js';
import { BALLS_PER_OVER, calculateTarget } from '../services/scoringEngine.js';
import { generateDelivery, nextDelay } from './deliveryGenerator.js';
import { initialStrikeState, applyBallToStrikeState, rebuildStrikeState } from './strikeState.js';
import { getSquad, bowlerForOver } from './players.js';

// 2.5 s leaves 0.5 s of headroom for database latency within the
// "at least one ball every 3 seconds" requirement.
export const SIMULATION_INTERVAL_MS = 2500;

function inningsKey(match) {
  return `${match.cycle}:${match.currentInnings}`;
}

// One loop for one match. Each tick: hold the lease, start the match if it is
// not live, generate a ball, save it with recordDelivery, then hand the saved
// result to onDelivery. Ticks are chained with setTimeout, so a tick never
// starts while the previous one is still running.
//
// loop: true keeps starting new cycles (the demo); false stops after the match
// completes once.
export function createMatchSimulator({
  publicId,
  ownerId,
  intervalMs = SIMULATION_INTERVAL_MS,
  leaseDurationMs = LEASE_DURATION_MS,
  loop = true,
  random = Math.random,
  onDelivery = null,
  onFinish = null,
  logger = console,
}) {
  const label = `[simulator ${publicId}]`;
  let running = false;
  // Set by stop() and finish(). A stopped instance never starts again, so a
  // tick still finishing from before stop() can never gain a second chain.
  let stopped = false;
  let timer = null;
  let currentTick = null;
  let fence = null;
  let strike = null;
  let strikeKey = null;
  let needsRebuild = false;
  let completedOnce = false;
  let failing = false;
  let waitingForLease = false;

  // After (re)acquiring the lease another process may have bowled, so the
  // strike state is rebuilt from the balls stored in MongoDB.
  async function rebuildFromDatabase() {
    const match = await findMatchByPublicId(publicId);
    strike = rebuildStrikeState(await findBallsOfCurrentInnings(publicId));
    strikeKey = inningsKey(match);
  }

  async function ensureLease() {
    if (fence) {
      return true;
    }
    fence = await acquireLease(publicId, ownerId, leaseDurationMs);
    if (!fence) {
      if (!waitingForLease) {
        logger.info(`${label} another process holds the lease; waiting`);
        waitingForLease = true;
      }
      return false;
    }
    waitingForLease = false;
    logger.info(`${label} acquired lease (token ${fence.token})`);
    needsRebuild = true;
    return true;
  }

  function situationFor(match) {
    const innings = match.innings[match.currentInnings - 1];
    if (strikeKey !== inningsKey(match)) {
      strike = initialStrikeState();
      strikeKey = inningsKey(match);
    }
    const battingSquad = getSquad(innings.battingTeam);
    const bowlingSquad = getSquad(innings.bowlingTeam);
    return {
      oversPerInnings: match.oversPerInnings,
      legalBalls: innings.legalBalls,
      runs: innings.runs,
      target: match.currentInnings === 2 ? calculateTarget(match.innings[0]) : null,
      striker: battingSquad.battingOrder[strike.strikerIndex],
      bowler: bowlerForOver(bowlingSquad, Math.floor(innings.legalBalls / BALLS_PER_OVER)),
    };
  }

  function publish(result) {
    if (!onDelivery) {
      return;
    }
    // Not awaited: broadcasts and AI work must never hold up the next ball.
    Promise.resolve()
      .then(() => onDelivery(result))
      .catch((error) => logger.error(`${label} onDelivery failed:`, error.message));
  }

  async function tick() {
    if (!(await ensureLease())) {
      return;
    }
    // Retried on every tick until it succeeds, so a failed rebuild never
    // leaves the simulator guessing who is on strike.
    if (needsRebuild) {
      await rebuildFromDatabase();
      needsRebuild = false;
    }

    let match = await findMatchByPublicId(publicId);
    if (match.status !== 'live') {
      if (!loop && completedOnce) {
        await finish();
        return;
      }
      match = await startMatch(publicId, { fence });
    }

    const delivery = generateDelivery(situationFor(match), random);
    const result = await recordDelivery(publicId, delivery, { fence });

    strike = applyBallToStrikeState(strike, result.ball);
    if (result.matchCompleted) {
      completedOnce = true;
    }
    if (failing) {
      logger.info(`${label} recovered`);
      failing = false;
    }
    publish(result);
  }

  function handleTickError(error) {
    if (error instanceof LeaseLostError) {
      logger.warn(`${label} lost the lease; switching to standby`);
      fence = null;
      return;
    }
    // A 409 here means another caller started or changed the match; the next tick re-reads it.
    if (error.statusCode === 409) {
      return;
    }
    if (!failing) {
      logger.error(`${label} tick failed, retrying every ${intervalMs} ms:`, error.message);
      failing = true;
    }
  }

  async function runTick() {
    timer = null;
    const startedAt = Date.now();
    currentTick = tick().catch(handleTickError);
    await currentTick;
    currentTick = null;
    if (running) {
      timer = setTimeout(runTick, nextDelay(intervalMs, Date.now() - startedAt));
    }
  }

  async function releaseHeldLease() {
    if (!fence) {
      return;
    }
    const heldFence = fence;
    fence = null;
    try {
      const released = await releaseLease(publicId, heldFence);
      logger.info(`${label} ${released ? 'released the lease' : 'lease was already taken over'}`);
    } catch (error) {
      logger.error(`${label} could not release the lease:`, error.message);
    }
  }

  async function finish() {
    running = false;
    stopped = true;
    await releaseHeldLease();
    logger.info(`${label} match completed; simulation finished`);
    onFinish?.();
  }

  function start() {
    if (running || stopped) {
      return;
    }
    running = true;
    // The first tick runs on a timer, so start() returns at once and never
    // delays the caller (for example the HTTP server's startup).
    timer = setTimeout(runTick, 0);
  }

  // Waits for a save that is already in progress, then releases the lease.
  async function stop() {
    running = false;
    stopped = true;
    clearTimeout(timer);
    timer = null;
    await currentTick;
    await releaseHeldLease();
  }

  return {
    start,
    stop,
    tick: () => tick().catch(handleTickError),
    isRunning: () => running,
    hasLease: () => Boolean(fence),
  };
}
