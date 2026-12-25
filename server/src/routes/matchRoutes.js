import { Router } from 'express';
import { getMatches, getMatchBalls, simulateMatch } from '../controllers/matchController.js';
import { requireAuth, requireAdmin } from '../middleware/authMiddleware.js';

const matchRouter = Router();

// Public, read-only: fans can follow a match without logging in.
matchRouter.get('/', getMatches);
matchRouter.get('/:id/balls', getMatchBalls);

// Admin only.
matchRouter.post('/:id/simulate', requireAuth, requireAdmin, simulateMatch);

export default matchRouter;
