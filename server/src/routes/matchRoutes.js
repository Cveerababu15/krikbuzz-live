import { Router } from 'express';
import { getMatches, getMatchBalls, simulateMatch } from '../controllers/matchController.js';
import { submitPrediction, getMatchLeaderboard, getMyPredictions } from '../controllers/predictionController.js';
import { sendChatMessage, getMatchChat } from '../controllers/chatController.js';
import { askMatch, getMatchCommentary } from '../controllers/aiController.js';
import { requireAuth, requireAdmin, requireFan } from '../middleware/authMiddleware.js';

const matchRouter = Router();

// Public, read-only: fans can follow a match without logging in.
matchRouter.get('/', getMatches);
matchRouter.get('/:id/balls', getMatchBalls);
matchRouter.get('/:id/leaderboard', getMatchLeaderboard);
matchRouter.get('/:id/chat', getMatchChat);
matchRouter.get('/:id/commentary', getMatchCommentary);

// Fans only.
matchRouter.post('/:id/predictions', requireAuth, requireFan, submitPrediction);
matchRouter.get('/:id/predictions/me', requireAuth, requireFan, getMyPredictions);
matchRouter.post('/:id/chat', requireAuth, requireFan, sendChatMessage);

// Any logged-in user (rate limited per user).
matchRouter.post('/:id/ask', requireAuth, askMatch);

// Admin only.
matchRouter.post('/:id/simulate', requireAuth, requireAdmin, simulateMatch);

export default matchRouter;
