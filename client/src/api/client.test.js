import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from './client.js';
import { ApiError } from './errors.js';

// A fake axios adapter: records each request and answers with `respond`.
function clientWith(respond, getToken = () => null) {
  const client = createApiClient({ baseURL: 'https://api.test/api', getToken });
  const requests = [];
  client.defaults.adapter = async (config) => {
    requests.push(config);
    const { status, data, headers = {} } = respond(config);
    const response = { status, data, headers, config, statusText: String(status) };
    if (status >= 400) {
      const error = new Error(`Request failed with status ${status}`);
      error.response = response;
      error.config = config;
      throw error;
    }
    return response;
  };
  return { client, requests };
}

describe('API client', () => {
  it('sends JSON to the configured base URL', async () => {
    const { client, requests } = clientWith(() => ({ status: 200, data: { matches: [] } }));
    const { data } = await client.get('/matches');
    expect(data).toEqual({ matches: [] });
    expect(requests[0].baseURL).toBe('https://api.test/api');
    expect(requests[0].headers.Authorization).toBeUndefined();
  });

  it('attaches the bearer token of the current session', async () => {
    let token = 'first-token';
    const { client, requests } = clientWith(() => ({ status: 200, data: {} }), () => token);
    await client.get('/matches');
    token = 'second-token';
    await client.get('/matches');
    expect(requests[0].headers.Authorization).toBe('Bearer first-token');
    expect(requests[1].headers.Authorization).toBe('Bearer second-token');
  });

  it('rejects with a normalised ApiError', async () => {
    const { client } = clientWith(() => ({ status: 404, data: { error: 'Match not found' } }));
    await expect(client.get('/matches/x/balls')).rejects.toMatchObject({ name: 'ApiError', status: 404, message: 'Match not found' });
  });

  it('calls the unauthorized handler for a 401 on an authenticated request', async () => {
    const { client } = clientWith(() => ({ status: 401, data: { error: 'Invalid or expired token' } }), () => 'old-token');
    const handler = vi.fn();
    client.setUnauthorizedHandler(handler);
    await expect(client.post('/matches/demo/ask', { question: 'Score?' })).rejects.toBeInstanceOf(ApiError);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].message).toBe('Invalid or expired token');
  });

  it('does not treat a failed login (no token sent) as an expired session', async () => {
    const { client } = clientWith(() => ({ status: 401, data: { error: 'Invalid email or password' } }));
    const handler = vi.fn();
    client.setUnauthorizedHandler(handler);
    await expect(client.post('/auth/login', {})).rejects.toMatchObject({ status: 401, message: 'Invalid email or password' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('removes only its own unauthorized handler', async () => {
    const { client } = clientWith(() => ({ status: 401, data: { error: 'Invalid or expired token' } }), () => 'token');
    const first = vi.fn();
    const second = vi.fn();
    const removeFirst = client.setUnauthorizedHandler(first);
    client.setUnauthorizedHandler(second);
    removeFirst();
    await expect(client.get('/x')).rejects.toBeInstanceOf(ApiError);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
