import { apiClient } from './client.js';

export const MAX_QUESTION_LENGTH = 300;

// POST /api/matches/:id/ask (any logged-in user) { question }
// -> { matchId, question, answered, answerType, answer, reason?, facts: [{ id, kind, text }] }
// Errors: 400, 401, 404, 429 (retryAfterSeconds), 503 AI unavailable.
// Ask can take a few seconds; the client's 15 s timeout covers the server's 8 s AI timeout.
export async function askMatchQuestion(matchId, question, client = apiClient) {
  const { data } = await client.post(`/matches/${encodeURIComponent(matchId)}/ask`, { question });
  return data;
}
