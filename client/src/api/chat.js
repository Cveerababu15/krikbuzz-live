import { apiClient } from './client.js';

export const CHAT_HISTORY_LIMIT = 50;
export const MAX_CHAT_LENGTH = 280;

// GET /api/matches/:id/chat?limit= (public) -> { matchId, messages } oldest first
export async function getChatHistory(matchId, { limit = CHAT_HISTORY_LIMIT } = {}, client = apiClient, options = {}) {
  const { data } = await client.get(`/matches/${encodeURIComponent(matchId)}/chat`, { params: { limit }, signal: options.signal });
  return data;
}

// POST /api/matches/:id/chat (fan only) { text } -> 201 { message }
// Errors: 400 validation, 401/403, 404, 422 moderation, 429 rate limit (retryAfterSeconds), 503 moderation unavailable.
export async function sendChatMessage(matchId, text, client = apiClient) {
  const { data } = await client.post(`/matches/${encodeURIComponent(matchId)}/chat`, { text });
  return data.message;
}
