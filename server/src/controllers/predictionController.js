import { validatePredictionBody, validateLeaderboardQuery, validateMyPredictionsQuery } from '../validators/predictionValidators.js';
import { createPrediction, getLeaderboard, getUserPredictions } from '../services/predictionService.js';

// The prediction always belongs to the logged-in fan (req.user from requireAuth).
export async function submitPrediction(req, res) {
  const input = validatePredictionBody(req.body);
  const prediction = await createPrediction(req.user._id, req.params.id, input);
  res.status(201).json({ prediction });
}

// Only the logged-in fan's predictions: the user comes from the token, never
// from the request.
export async function getMyPredictions(req, res) {
  const { cycle } = validateMyPredictionsQuery(req.query);
  res.status(200).json(await getUserPredictions(req.user._id, req.params.id, cycle));
}

export async function getMatchLeaderboard(req, res) {
  const { limit } = validateLeaderboardQuery(req.query);
  res.status(200).json(await getLeaderboard(req.params.id, limit));
}
