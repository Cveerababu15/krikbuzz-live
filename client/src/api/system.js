import { apiClient } from './client.js';
import { env } from '../config/env.js';

// The server root (the API base URL without its /api suffix), where the
// operational /health endpoint lives.
export function serverRootUrl(apiBaseUrl = env.apiBaseUrl) {
  return apiBaseUrl.replace(/\/api\/?$/, '');
}

// GET /health (public, not part of the contest API): 200 when MongoDB is
// connected, 503 "degraded" when it isn't. Both bodies are returned.
// -> { status: 'ok' | 'degraded', database: 'connected' | 'disconnected', uptimeSeconds }
export async function getServerHealth(client = apiClient, options = {}) {
  const { data } = await client.get('/health', {
    baseURL: serverRootUrl(options.apiBaseUrl),
    validateStatus: (status) => status === 200 || status === 503,
    signal: options.signal,
  });
  return data;
}
