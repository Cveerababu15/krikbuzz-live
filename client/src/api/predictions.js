import { apiClient } from './client.js';

export const LEADERBOARD_LIMIT = 50;

// POST /api/matches/:id/predictions (fan only) { innings, over (0-based), bucket } -> 201 { prediction }
export async function submitPrediction(matchId, { innings, over, bucket }, client = apiClient) {
  const { data } = await client.post(`/matches/${encodeURIComponent(matchId)}/predictions`, { innings, over, bucket });
  return data.prediction;
}

// GET /api/matches/:id/predictions/me?cycle= (fan only) -> { matchId, cycle, predictions }
export async function getMyPredictions(matchId, { cycle } = {}, client = apiClient, options = {}) {
  const params = cycle ? { cycle } : undefined;
  const { data } = await client.get(`/matches/${encodeURIComponent(matchId)}/predictions/me`, { params, signal: options.signal });
  return data;
}

// GET /api/matches/:id/leaderboard?limit= (public) -> { matchId, leaderboard }
export async function getLeaderboard(matchId, { limit = LEADERBOARD_LIMIT } = {}, client = apiClient, options = {}) {
  const { data } = await client.get(`/matches/${encodeURIComponent(matchId)}/leaderboard`, { params: { limit }, signal: options.signal });
  return data;
}
