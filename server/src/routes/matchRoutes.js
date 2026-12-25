import { Router } from 'express';
import { getMatches, getMatchBalls } from '../controllers/matchController.js';

// Public, read-only endpoints: fans can follow a match without logging in.
const matchRouter = Router();

matchRouter.get('/', getMatches);
matchRouter.get('/:id/balls', getMatchBalls);

export default matchRouter;
