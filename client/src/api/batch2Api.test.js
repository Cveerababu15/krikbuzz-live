import { describe, expect, it } from 'vitest';
import { createApiClient } from './client.js';
import { getChatHistory, sendChatMessage } from './chat.js';
import { getLeaderboard, getMyPredictions, submitPrediction } from './predictions.js';
import { askMatchQuestion } from './ask.js';

function clientWith(respond) {
  const client = createApiClient({ baseURL: 'https://api.test/api', getToken: () => 'fan-token' });
  const requests = [];
  client.defaults.adapter = async (config) => {
    requests.push(config);
    const { status = 200, data } = respond(config);
    const response = { status, data, headers: {}, config, statusText: String(status) };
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

describe('Batch 2 API modules use the documented routes', () => {
  it('chat history and send', async () => {
    const { client, requests } = clientWith((config) =>
      config.method === 'get' ? { data: { matchId: 'demo', messages: [] } } : { status: 201, data: { message: { id: 'm1', text: 'hi' } } },
    );
    await expect(getChatHistory('demo', {}, client)).resolves.toEqual({ matchId: 'demo', messages: [] });
    await expect(sendChatMessage('demo', 'hi', client)).resolves.toEqual({ id: 'm1', text: 'hi' });
    expect(requests[0]).toMatchObject({ method: 'get', url: '/matches/demo/chat', params: { limit: 50 } });
    expect(requests[1]).toMatchObject({ method: 'post', url: '/matches/demo/chat' });
    expect(JSON.parse(requests[1].data)).toEqual({ text: 'hi' });
    expect(requests[1].headers.Authorization).toBe('Bearer fan-token');
  });

  it('predictions submit, mine and leaderboard', async () => {
    const { client, requests } = clientWith((config) => {
      if (config.method === 'post') return { status: 201, data: { prediction: { id: 'p1' } } };
      if (config.url.endsWith('/me')) return { data: { matchId: 'demo', cycle: 2, predictions: [] } };
      return { data: { matchId: 'demo', leaderboard: [] } };
    });
    await submitPrediction('demo', { innings: 1, over: 4, bucket: '6-10' }, client);
    await getMyPredictions('demo', {}, client);
    await getMyPredictions('demo', { cycle: 2 }, client);
    await getLeaderboard('demo', {}, client);
    expect(JSON.parse(requests[0].data)).toEqual({ innings: 1, over: 4, bucket: '6-10' });
    expect(requests[1].url).toBe('/matches/demo/predictions/me');
    expect(requests[1].params).toBeUndefined();
    expect(requests[2]).toMatchObject({ params: { cycle: 2 } });
    expect(requests[3]).toMatchObject({ url: '/matches/demo/leaderboard', params: { limit: 50 } });
  });

  it('ask sends only the question', async () => {
    const { client, requests } = clientWith(() => ({ data: { answered: true, answer: 'A', facts: [] } }));
    await askMatchQuestion('demo', 'Score?', client);
    expect(requests[0]).toMatchObject({ method: 'post', url: '/matches/demo/ask' });
    expect(JSON.parse(requests[0].data)).toEqual({ question: 'Score?' });
  });

  it('keeps 429 retry information from the server', async () => {
    const { client } = clientWith(() => ({ status: 429, data: { error: 'Too many chat messages; slow down', retryAfterSeconds: 4 } }));
    await expect(sendChatMessage('demo', 'hi', client)).rejects.toMatchObject({ status: 429, retryAfterSeconds: 4 });
  });
});
