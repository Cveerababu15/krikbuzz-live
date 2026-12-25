import http from 'node:http';
import { config, assertRequiredConfig } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { createApp } from './app.js';
import { ensureDemoMatch } from './services/matchService.js';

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

  httpServer.listen(config.port, () => {
    console.log(`Krikbuzz Live API listening on port ${config.port} (${config.nodeEnv})`);
  });

  registerShutdownHandlers(httpServer);
}

// Render sends SIGTERM before stopping an instance. Stop accepting requests
// first, then close the database connection.
function registerShutdownHandlers(httpServer) {
  let shuttingDown = false;

  async function shutDown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down`);

    httpServer.close();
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
