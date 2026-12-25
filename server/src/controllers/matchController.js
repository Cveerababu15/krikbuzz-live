import { validateBallHistoryQuery } from '../validators/matchValidators.js';
import { listMatches, getBallsSince } from '../services/matchService.js';

export async function getMatches(req, res) {
  const matches = await listMatches();
  res.status(200).json({ matches });
}

export async function getMatchBalls(req, res) {
  const { since } = validateBallHistoryQuery(req.query);
  const balls = await getBallsSince(req.params.id, since);
  res.status(200).json({ balls });
}
