import { validateBallHistoryQuery } from '../validators/matchValidators.js';
import { listMatches, getBallsSince, findMatchByPublicId } from '../services/matchService.js';
import { simulationManager } from '../simulator/simulationManager.js';

export async function getMatches(req, res) {
  const matches = await listMatches();
  res.status(200).json({ matches });
}

export async function getMatchBalls(req, res) {
  const { since } = validateBallHistoryQuery(req.query);
  const balls = await getBallsSince(req.params.id, since);
  res.status(200).json({ balls });
}

// Starts (or resumes) continuous simulation. started is false when this process
// already runs a loop for the match. Which process actually commits deliveries
// is decided by the lease.
export async function simulateMatch(req, res) {
  const match = await findMatchByPublicId(req.params.id);
  const { started } = simulationManager.startSimulation(match.publicId);
  res.status(200).json({ matchId: match.publicId, simulating: true, started });
}
