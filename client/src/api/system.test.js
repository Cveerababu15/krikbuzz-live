import { describe, expect, it } from 'vitest';
import { createApiClient } from './client.js';
import { getServerHealth, serverRootUrl } from './system.js';

describe('server health', () => {
  it('derives the server root from the API base URL', () => {
    expect(serverRootUrl('https://krikbuzz-live-bnul.onrender.com/api')).toBe('https://krikbuzz-live-bnul.onrender.com');
    expect(serverRootUrl('http://localhost:5000/api/')).toBe('http://localhost:5000');
  });

  it('reads both the 200 and the 503 "degraded" bodies of GET /health', async () => {
    const client = createApiClient({ baseURL: 'https://api.test/api', getToken: () => null });
    const requests = [];
    let next = { status: 503, data: { status: 'degraded', database: 'disconnected', uptimeSeconds: 5 } };
    client.defaults.adapter = async (config) => {
      requests.push(config);
      const response = { ...next, headers: {}, config, statusText: String(next.status) };
      if (!config.validateStatus(next.status)) {
        const error = new Error('fail');
        error.response = response;
        error.config = config;
        throw error;
      }
      return response;
    };
    await expect(getServerHealth(client, { apiBaseUrl: 'https://api.test/api' })).resolves.toEqual({ status: 'degraded', database: 'disconnected', uptimeSeconds: 5 });
    expect(requests[0]).toMatchObject({ url: '/health', baseURL: 'https://api.test' });
    next = { status: 200, data: { status: 'ok', database: 'connected', uptimeSeconds: 99 } };
    await expect(getServerHealth(client, { apiBaseUrl: 'https://api.test/api' })).resolves.toMatchObject({ status: 'ok' });
  });
});
