import http from 'node:http';
import { config, assertRequiredConfig } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { createApp } from './app.js';
import { ensureDemoMatch } from './services/matchService.js';
import { simulationManager } from './simulator/simulationManager.js';
import { deliveryEvents } from './events/deliveryEvents.js';
import { attachWebSocketServer } from './websocket/webSocketServer.js';
import { startPredictionSettlement, reconcilePendingPredictions } from './services/predictionService.js';
import { runStartupTasks } from './startupTasks.js';
import { createGeminiClient } from './ai/geminiClient.js';
import { liveMessages } from './events/liveMessages.js';
import { createCommentaryService } from './services/commentaryService.js';
import { createCommentarySweeper, reconcileAllCommentary } from './services/commentaryRecovery.js';

const LISTENER_DRAIN_TIMEOUT_MS = 5000;

// Traffic is only accepted once the database is reachable.
async function startServer() {
  assertRequiredConfig();
  await connectDatabase(config.mongodbUri);
  // Idempotent: creates the permanent "demo" match only if it does not exist yet.
  await ensureDemoMatch();

  const ai = createGeminiClient({
    apiKey: config.geminiApiKey,
    model: config.geminiModel,
    thinkingLevel: config.geminiThinkingLevel,
  });
  if (!ai.available) {
    console.warn('GEMINI_API_KEY is not set: chat and Ask the Match answer 503, commentary uses templates');
  }
  const app = createApp({ clientOrigins: config.clientOrigins, ai, liveMessages });

  // An explicit HTTP server (instead of app.listen) lets the ws WebSocket
  // server share this port and handle upgrade requests on /ws.
  const httpServer = http.createServer(app);

  // Every delivery listener is registered before anything can bowl a ball:
  // simulations only start once the server is listening.
  const webSocketServer = attachWebSocketServer(httpServer, { deliveryEvents, liveMessages });
  startPredictionSettlement(deliveryEvents);
  // Commentary only enqueues work in the listener; AI calls run in the
  // background and can never hold up a ball, its broadcast or a settlement.
  const commentary = createCommentaryService({ ai, liveMessages, aiEnabled: config.commentaryAiEnabled });
  deliveryEvents.onDelivery('commentary', commentary.handleDelivery);
  // Runtime recovery: template lines for balls whose commentary failed.
  const commentarySweeper = createCommentarySweeper({ listMatchIds: simulationManager.leasedMatchIds, liveMessages });

  const runtime = { startupTasks: null };
  registerShutdownHandlers({ httpServer, webSocketServer, commentary, commentarySweeper, runtime });

  httpServer.listen(config.port, () => {
    console.log(`Krikbuzz Live API listening on port ${config.port} (${config.nodeEnv})`);
    // Missed prediction settlements are reconciled before automatic
    // simulation starts. Neither is awaited here, so HTTP is never delayed.
    runtime.startupTasks = runStartupTasks({
      reconcile: reconcileOnStartup,
      startSimulation: startAutomaticSimulation,
    });
    commentarySweeper.start();
  });
}

// Predictions first, then commentary lines lost by a previous process. Both
// are idempotent, so a retry after a partial failure is safe. A commentary
// failure is reported like a prediction failure (retried in the background)
// and never stops the simulation from starting.
async function reconcileOnStartup() {
  const predictions = await reconcilePendingPredictions();
  let commentaryFailures = 0;
  try {
    ({ failures: commentaryFailures } = await reconcileAllCommentary({ liveMessages }));
  } catch (error) {
    console.error('[startup] commentary reconciliation failed:', error.message);
    commentaryFailures = 1;
  }
  return { matchesChecked: predictions.matchesChecked, failures: predictions.failures + commentaryFailures };
}

// Called by the startup tasks once reconciliation has finished. Simulator
// ticks run on timers, so they can never delay HTTP startup.
function startAutomaticSimulation() {
  if (!config.simulatorEnabled) {
    console.log('Automatic simulation is off (set SIMULATOR_ENABLED=true to enable it)');
    return;
  }
  simulationManager
    .startAutoSimulations()
    .catch((error) => console.error('Could not start automatic simulation:', error.message));
}

// Render sends SIGTERM before stopping an instance. Stop accepting requests,
// tell WebSocket clients to reconnect elsewhere, stop reconciliation retries,
// stop the commentary sweeper and cancel commentary retry timers, let each
// simulator finish its current save and release its lease, give running
// listeners (settlements, commentary) a few seconds, then close the database.
// Commentary left unfinished is recovered by the next process.
function registerShutdownHandlers({ httpServer, webSocketServer, commentary, commentarySweeper, runtime }) {
  let shuttingDown = false;

  async function shutDown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down`);

    httpServer.close();
    await webSocketServer.close();
    runtime.startupTasks?.cancel();
    await commentarySweeper.stop();
    commentary.shutdown();
    await simulationManager.shutdown();
    await deliveryEvents.drain(LISTENER_DRAIN_TIMEOUT_MS);
    await commentary.drain(LISTENER_DRAIN_TIMEOUT_MS);
    await liveMessages.drain(LISTENER_DRAIN_TIMEOUT_MS);
    await disconnectDatabase();
    process.exit(0);
  }

  process.on('SIGTERM', () => shutDown('SIGTERM'));
  process.on('SIGINT', () => shutDown('SIGINT'));
}

startServer().catch((error) => {
  console.error('Failed to start server:', error.message);
  process.exit(1);
});
