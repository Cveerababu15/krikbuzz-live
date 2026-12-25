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

const LISTENER_DRAIN_TIMEOUT_MS = 5000;

// Traffic is only accepted once the database is reachable.
async function startServer() {
  assertRequiredConfig();
  await connectDatabase(config.mongodbUri);
  // Idempotent: creates the permanent "demo" match only if it does not exist yet.
  await ensureDemoMatch();

  const app = createApp({ clientOrigins: config.clientOrigins });

  // An explicit HTTP server (instead of app.listen) lets the ws WebSocket
  // server share this port and handle upgrade requests on /ws.
  const httpServer = http.createServer(app);

  // Every delivery listener is registered before anything can bowl a ball:
  // simulations only start once the server is listening.
  const webSocketServer = attachWebSocketServer(httpServer, { deliveryEvents });
  startPredictionSettlement(deliveryEvents);

  const runtime = { startupTasks: null };
  registerShutdownHandlers({ httpServer, webSocketServer, runtime });

  httpServer.listen(config.port, () => {
    console.log(`Krikbuzz Live API listening on port ${config.port} (${config.nodeEnv})`);
    // Missed prediction settlements are reconciled before automatic
    // simulation starts. Neither is awaited here, so HTTP is never delayed.
    runtime.startupTasks = runStartupTasks({
      reconcile: reconcilePendingPredictions,
      startSimulation: startAutomaticSimulation,
    });
  });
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
// let each simulator finish its current save and release its lease, give
// running listeners (settlements) a few seconds, then close the database.
function registerShutdownHandlers({ httpServer, webSocketServer, runtime }) {
  let shuttingDown = false;

  async function shutDown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down`);

    httpServer.close();
    await webSocketServer.close();
    runtime.startupTasks?.cancel();
    await simulationManager.shutdown();
    await deliveryEvents.drain(LISTENER_DRAIN_TIMEOUT_MS);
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
