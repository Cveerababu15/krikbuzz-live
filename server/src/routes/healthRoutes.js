import { Router } from 'express';
import { isDatabaseConnected } from '../config/database.js';

const healthRouter = Router();

// Contract endpoint: liveness only, always exactly { "status": "ok" }.
healthRouter.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Not part of the contract: used for Render's health check, and reports 503
// when MongoDB is down so the instance is not treated as healthy.
healthRouter.get('/health', (req, res) => {
  const databaseConnected = isDatabaseConnected();
  res.status(databaseConnected ? 200 : 503).json({
    status: databaseConnected ? 'ok' : 'degraded',
    database: databaseConnected ? 'connected' : 'disconnected',
    uptimeSeconds: Math.round(process.uptime()),
  });
});

export default healthRouter;
