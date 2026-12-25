import { Router } from 'express';
import { getMatches, getMatchBalls, simulateMatch } from '../controllers/matchController.js';
import { submitPrediction, getMatchLeaderboard } from '../controllers/predictionController.js';
import { requireAuth, requireAdmin, requireFan } from '../middleware/authMiddleware.js';

const matchRouter = Router();

// Public, read-only: fans can follow a match without logging in.
matchRouter.get('/', getMatches);
matchRouter.get('/:id/balls', getMatchBalls);
matchRouter.get('/:id/leaderboard', getMatchLeaderboard);

// Fans only.
matchRouter.post('/:id/predictions', requireAuth, requireFan, submitPrediction);

// Admin only.
matchRouter.post('/:id/simulate', requireAuth, requireAdmin, simulateMatch);

export default matchRouter;
