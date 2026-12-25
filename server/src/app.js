import express from 'express';
import cors from 'cors';
import healthRouter from './routes/healthRoutes.js';
import authRouter from './routes/authRoutes.js';
import matchRouter from './routes/matchRoutes.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';

// Builds the app without connecting to MongoDB or listening, so tests can use it directly.
export function createApp({ clientOrigins }) {
  const app = express();

  app.disable('x-powered-by');

  app.use(cors({ origin: clientOrigins }));
  app.use(express.json({ limit: '100kb' }));

  app.use(healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/matches', matchRouter);

  // Must stay last: unmatched routes, then every error.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
