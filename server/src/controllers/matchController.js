import { validateBallPageQuery } from '../validators/matchValidators.js';
import { listMatches, getBallPage, findMatchByPublicId } from '../services/matchService.js';
import { simulationManager } from '../simulator/simulationManager.js';

export async function getMatches(req, res) {
  const matches = await listMatches();
  res.status(200).json({ matches });
}

// Input is validated before the match is looked up, so a bad query is 400
// even for an unknown match.
export async function getMatchBalls(req, res) {
  const { since, limit } = validateBallPageQuery(req.query);
  res.status(200).json(await getBallPage(req.params.id, since, limit));
}

// Starts (or resumes) continuous simulation. started is false when this process
// already runs a loop for the match. Which process actually commits deliveries
// is decided by the lease.
export async function simulateMatch(req, res) {
  const match = await findMatchByPublicId(req.params.id);
  const { started } = simulationManager.startSimulation(match.publicId);
  res.status(200).json({ matchId: match.publicId, simulating: true, started });
}
