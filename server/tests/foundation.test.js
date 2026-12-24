// Foundation tests: run the real Express app on a random port and call it with
// fetch. No database is connected here, which also lets us check how the API
// behaves when MongoDB is unreachable.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { ApiError } from '../src/utils/ApiError.js';

let httpServer;
let baseUrl;

before(async () => {
  const app = createApp({ clientOrigins: ['http://localhost:5173'] });
  await new Promise((resolve) => {
    httpServer = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(() => new Promise((resolve) => httpServer.close(resolve)));

test('GET /api/health returns exactly { status: "ok" }', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body, { status: 'ok' });
});

test('GET /health reports 503 degraded when MongoDB is not connected', async () => {
  const response = await fetch(`${baseUrl}/health`);
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.equal(body.status, 'degraded');
  assert.equal(body.database, 'disconnected');
});

test('unknown route returns a JSON 404', async () => {
  const response = await fetch(`${baseUrl}/does-not-exist`);
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.match(body.error, /Route not found: GET \/does-not-exist/);
});

test('malformed JSON body returns 400', async () => {
  const response = await fetch(`${baseUrl}/anything`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{ not json',
  });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.error, 'Request body is not valid JSON');
});

test('CORS allows the configured frontend origin', async () => {
  const response = await fetch(`${baseUrl}/health`, {
    headers: { Origin: 'http://localhost:5173' },
  });
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:5173');
});

function runErrorHandler(error) {
  const captured = {};
  const fakeResponse = {
    status(code) {
      captured.status = code;
      return this;
    },
    json(body) {
      captured.body = body;
      return this;
    },
  };
  errorHandler(error, {}, fakeResponse, () => {});
  return captured;
}

test('ApiError keeps its status code and message', () => {
  const result = runErrorHandler(new ApiError(403, 'Admins only'));
  assert.deepEqual(result, { status: 403, body: { error: 'Admins only' } });
});

test('Mongo duplicate key error becomes 409', () => {
  const duplicateError = Object.assign(new Error('E11000'), {
    code: 11000,
    keyValue: { email: 'a@b.com' },
  });
  const result = runErrorHandler(duplicateError);
  assert.deepEqual(result, { status: 409, body: { error: 'email already exists' } });
});

test('Mongoose ValidationError becomes 400 with details', () => {
  const validationError = Object.assign(new Error('bad'), {
    name: 'ValidationError',
    errors: { name: { message: 'Name is required' } },
  });
  const result = runErrorHandler(validationError);
  assert.deepEqual(result, {
    status: 400,
    body: { error: 'Validation failed', details: ['Name is required'] },
  });
});

test('unexpected errors become 500 without leaking internals', () => {
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const result = runErrorHandler(new Error('secret stack detail'));
    assert.deepEqual(result, { status: 500, body: { error: 'Internal server error' } });
  } finally {
    console.error = originalConsoleError;
  }
});
