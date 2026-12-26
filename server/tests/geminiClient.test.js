// The Gemini REST client with a fake fetch: request shape and error kinds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiClient, AiError } from '../src/ai/geminiClient.js';

const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function answer(text, extraParts = []) {
  return { candidates: [{ content: { parts: [...extraParts, { text }] }, finishReason: 'STOP' }] };
}

function clientWith(fetchImpl, overrides = {}) {
  return createGeminiClient({ apiKey: 'test-key', model: 'test-model', fetchImpl, ...overrides });
}

const request = { system: 'rules', parts: ['FACTS', '<question>q</question>'], schema: SCHEMA, timeoutMs: 1000 };

async function assertAiError(promise, kind) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof AiError);
    assert.equal(error.kind, kind);
    return true;
  });
}

test('sends the documented generateContent request and parses the JSON answer', async () => {
  let seen;
  const client = clientWith(async (url, options) => {
    seen = { url, options, body: JSON.parse(options.body) };
    return jsonResponse(200, answer('{"ok":true}', [{ text: 'thinking...', thought: true }]));
  }, { thinkingLevel: 'minimal' });

  assert.deepEqual(await client.generateJson({ ...request, temperature: 0, maxOutputTokens: 256 }), { ok: true });
  assert.equal(seen.url, 'https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent');
  assert.equal(seen.options.method, 'POST');
  assert.equal(seen.options.headers['x-goog-api-key'], 'test-key');
  assert.ok(seen.options.signal instanceof AbortSignal);
  assert.deepEqual(seen.body.systemInstruction, { parts: [{ text: 'rules' }] });
  // The question is a separate part from the facts.
  assert.deepEqual(seen.body.contents, [{ role: 'user', parts: [{ text: 'FACTS' }, { text: '<question>q</question>' }] }]);
  assert.deepEqual(seen.body.generationConfig, {
    temperature: 0,
    maxOutputTokens: 256,
    responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: SCHEMA } },
    thinkingConfig: { thinkingLevel: 'minimal' },
  });
});

test('without an API key every call is unavailable and nothing is sent', async () => {
  let called = false;
  const client = createGeminiClient({ apiKey: '', model: 'test-model', fetchImpl: async () => { called = true; } });
  assert.equal(client.available, false);
  await assertAiError(client.generateJson(request), 'unavailable');
  assert.equal(called, false);
});

test('HTTP 429 is rateLimited with the retry delay from the header or the RetryInfo detail', async () => {
  const fromHeader = clientWith(async () => jsonResponse(429, {}, { 'Retry-After': '7' }));
  await assert.rejects(fromHeader.generateJson(request), (error) => error.kind === 'rateLimited' && error.retryAfterMs === 7000);

  const fromBody = clientWith(async () => jsonResponse(429, { error: { details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '12s' }] } }));
  await assert.rejects(fromBody.generateJson(request), (error) => error.kind === 'rateLimited' && error.retryAfterMs === 12000);

  const noDelay = clientWith(async () => jsonResponse(429, {}));
  await assert.rejects(noDelay.generateJson(request), (error) => error.kind === 'rateLimited' && error.retryAfterMs === null);
});

test('server errors and network failures are unavailable', async () => {
  await assertAiError(clientWith(async () => jsonResponse(500, { error: {} })).generateJson(request), 'unavailable');
  await assertAiError(clientWith(async () => jsonResponse(403, { error: {} })).generateJson(request), 'unavailable');
  await assertAiError(clientWith(async () => { throw new TypeError('fetch failed'); }).generateJson(request), 'unavailable');
});

test('a call that outlives its timeout fails with timeout', async () => {
  const hanging = clientWith((url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason));
  }));
  // AbortSignal.timeout does not keep the event loop alive on its own (in the
  // server, the HTTP server does), so this timer stands in for it.
  const keepAlive = setTimeout(() => {}, 5000);
  const startedAt = Date.now();
  await assertAiError(hanging.generateJson({ ...request, timeoutMs: 50 }), 'timeout');
  clearTimeout(keepAlive);
  assert.ok(Date.now() - startedAt < 1000);
});

test('blocked prompts and answers are blocked; non-JSON answers are invalidResponse', async () => {
  await assertAiError(clientWith(async () => jsonResponse(200, { promptFeedback: { blockReason: 'SAFETY' } })).generateJson(request), 'blocked');
  await assertAiError(clientWith(async () => jsonResponse(200, { candidates: [{ finishReason: 'SAFETY' }] })).generateJson(request), 'blocked');
  await assertAiError(clientWith(async () => jsonResponse(200, answer('not json'))).generateJson(request), 'invalidResponse');
  await assertAiError(clientWith(async () => jsonResponse(200, { candidates: [] })).generateJson(request), 'invalidResponse');
});
