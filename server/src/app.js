import express from 'express';
import cors from 'cors';
import healthRouter from './routes/healthRoutes.js';
import authRouter from './routes/authRoutes.js';
import matchRouter from './routes/matchRoutes.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { createGeminiClient } from './ai/geminiClient.js';
import { liveMessages as defaultLiveMessages } from './events/liveMessages.js';

// Builds the app without connecting to MongoDB or listening, so tests can use it directly.
// ai is the AI client used by chat moderation and Ask the Match (without one,
// both answer 503); liveMessages carries chat messages to WebSocket clients.
export function createApp({
  clientOrigins,
  ai = createGeminiClient({ apiKey: '', model: '' }),
  liveMessages = defaultLiveMessages,
}) {
  const app = express();
  app.locals.ai = ai;
  app.locals.liveMessages = liveMessages;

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
