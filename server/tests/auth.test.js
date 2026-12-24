// Authentication and authorization tests.
// They use an in-memory MongoDB (mongodb-memory-server), so they never touch
// the real Atlas database and start from an empty collection every time.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';

// env.js reads process.env when it is first imported, so the test settings
// must be in place before the app modules load (hence the dynamic imports).
const TEST_JWT_SECRET = 'test-secret-only-used-in-tests';
process.env.JWT_SECRET = TEST_JWT_SECRET;
process.env.JWT_EXPIRES_IN = '1h';

const { createApp } = await import('../src/app.js');
const { User } = await import('../src/models/User.js');
const { requireAuth, requireAdmin } = await import('../src/middleware/authMiddleware.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');
const { createOrPromoteAdmin } = await import('../src/services/authService.js');

let memoryMongo;
let apiServer;
let apiUrl;
let protectedServer;
let protectedUrl;

function listenOnRandomPort(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve(server));
  });
}

// A tiny app that exists only to exercise the middleware, because no
// contest endpoint that uses it has been built yet.
function createProtectedTestApp() {
  const app = express();
  app.get('/fan-area', requireAuth, (req, res) => res.json({ userId: req.user.id, role: req.user.role }));
  app.get('/admin-area', requireAuth, requireAdmin, (req, res) => res.json({ ok: true }));
  app.use(errorHandler);
  return app;
}

before(async () => {
  memoryMongo = await MongoMemoryServer.create();
  await mongoose.connect(memoryMongo.getUri());
  await User.init(); // make sure the unique email index exists before tests run

  apiServer = await listenOnRandomPort(createApp({ clientOrigins: [] }));
  apiUrl = `http://127.0.0.1:${apiServer.address().port}`;

  protectedServer = await listenOnRandomPort(createProtectedTestApp());
  protectedUrl = `http://127.0.0.1:${protectedServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => apiServer.close(resolve));
  await new Promise((resolve) => protectedServer.close(resolve));
  await mongoose.disconnect();
  await memoryMongo.stop();
});

beforeEach(async () => {
  await User.deleteMany({});
});

async function postJson(path, body) {
  const response = await fetch(`${apiUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function getWithToken(path, token) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const response = await fetch(`${protectedUrl}${path}`, { headers });
  return { status: response.status, body: await response.json() };
}

const validFan = { name: 'Asha Fan', email: 'asha@example.com', password: 'secret123' };

test('signup creates a fan and returns a token and the public user', async () => {
  const { status, body } = await postJson('/api/auth/signup', validFan);

  assert.equal(status, 201);
  assert.equal(typeof body.token, 'string');
  assert.equal(body.user.name, 'Asha Fan');
  assert.equal(body.user.email, 'asha@example.com');
  assert.equal(body.user.role, 'fan');
  assert.equal(typeof body.user.id, 'string');
  assert.equal(body.user.passwordHash, undefined);
  assert.equal(body.user.password, undefined);
  assert.equal(body.user._id, undefined);
});

test('signup stores a bcrypt hash, not the plain password', async () => {
  await postJson('/api/auth/signup', validFan);
  const storedUser = await User.findOne({ email: validFan.email }).select('+passwordHash');

  assert.notEqual(storedUser.passwordHash, validFan.password);
  assert.match(storedUser.passwordHash, /^\$2b\$10\$/);
});

test('signup ignores role: "admin" in the body and creates a fan', async () => {
  const { status, body } = await postJson('/api/auth/signup', { ...validFan, role: 'admin' });

  assert.equal(status, 201);
  assert.equal(body.user.role, 'fan');
  const storedUser = await User.findOne({ email: validFan.email });
  assert.equal(storedUser.role, 'fan');
});

test('signup rejects a duplicate email, ignoring case and spaces, with 409', async () => {
  await postJson('/api/auth/signup', validFan);
  const { status, body } = await postJson('/api/auth/signup', {
    ...validFan,
    email: '  ASHA@Example.com ',
  });

  assert.equal(status, 409);
  assert.equal(body.error, 'Email is already registered');
  assert.equal(await User.countDocuments(), 1);
});

test('signup with missing fields returns 400 listing every problem', async () => {
  const { status, body } = await postJson('/api/auth/signup', {});

  assert.equal(status, 400);
  assert.equal(body.error, 'Validation failed');
  assert.deepEqual(body.details, ['name is required', 'email is required', 'password is required']);
});

test('signup rejects an invalid email and a short password', async () => {
  const { status, body } = await postJson('/api/auth/signup', {
    name: 'X',
    email: 'not-an-email',
    password: '123',
  });

  assert.equal(status, 400);
  assert.deepEqual(body.details, [
    'email must be a valid email address',
    'password must be at least 6 characters',
  ]);
});

test('signup rejects non-string values instead of crashing', async () => {
  const { status } = await postJson('/api/auth/signup', {
    name: { $gt: '' },
    email: ['a@b.com'],
    password: 12345678,
  });
  assert.equal(status, 400);
});

test('login with correct credentials returns 200, a token and the user', async () => {
  await postJson('/api/auth/signup', validFan);
  const { status, body } = await postJson('/api/auth/login', {
    email: 'ASHA@example.com',
    password: validFan.password,
  });

  assert.equal(status, 200);
  assert.equal(typeof body.token, 'string');
  assert.equal(body.user.email, validFan.email);
  assert.equal(body.user.passwordHash, undefined);

  const tokenPayload = jwt.verify(body.token, TEST_JWT_SECRET);
  assert.equal(tokenPayload.sub, body.user.id);
  assert.equal(tokenPayload.role, 'fan');
});

test('login with a wrong password and with an unknown email give the same 401', async () => {
  await postJson('/api/auth/signup', validFan);

  const wrongPassword = await postJson('/api/auth/login', { email: validFan.email, password: 'wrong-pass' });
  const unknownEmail = await postJson('/api/auth/login', { email: 'nobody@example.com', password: 'whatever1' });

  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  assert.deepEqual(wrongPassword.body, unknownEmail.body);
  assert.equal(wrongPassword.body.error, 'Invalid email or password');
});

test('login with missing fields returns 400', async () => {
  const { status, body } = await postJson('/api/auth/login', { email: 'asha@example.com' });

  assert.equal(status, 400);
  assert.deepEqual(body.details, ['password is required']);
});

test('login rejects a NoSQL-injection style email object with 400', async () => {
  await postJson('/api/auth/signup', validFan);
  const { status } = await postJson('/api/auth/login', { email: { $ne: null }, password: 'x' });
  assert.equal(status, 400);
});

test('requireAuth: no Authorization header gives 401', async () => {
  const { status, body } = await getWithToken('/fan-area', null);
  assert.equal(status, 401);
  assert.equal(body.error, 'Authentication required');
});

test('requireAuth: a malformed token gives 401', async () => {
  const { status, body } = await getWithToken('/fan-area', 'not.a.jwt');
  assert.equal(status, 401);
  assert.equal(body.error, 'Invalid or expired token');
});

test('requireAuth: a token signed with another secret gives 401', async () => {
  const { body: signupBody } = await postJson('/api/auth/signup', validFan);
  const forgedToken = jwt.sign({ sub: signupBody.user.id, role: 'admin' }, 'attacker-secret');

  const { status } = await getWithToken('/fan-area', forgedToken);
  assert.equal(status, 401);
});

test('requireAuth: an expired token gives 401', async () => {
  const { body: signupBody } = await postJson('/api/auth/signup', validFan);
  const expiredToken = jwt.sign({ sub: signupBody.user.id, role: 'fan' }, TEST_JWT_SECRET, { expiresIn: -10 });

  const { status, body } = await getWithToken('/fan-area', expiredToken);
  assert.equal(status, 401);
  assert.equal(body.error, 'Invalid or expired token');
});

test('requireAuth: a valid token lets the request through with req.user set', async () => {
  const { body: signupBody } = await postJson('/api/auth/signup', validFan);
  const { status, body } = await getWithToken('/fan-area', signupBody.token);

  assert.equal(status, 200);
  assert.deepEqual(body, { userId: signupBody.user.id, role: 'fan' });
});

test('requireAuth: a token for a deleted user gives 401', async () => {
  const { body: signupBody } = await postJson('/api/auth/signup', validFan);
  await User.deleteMany({});

  const { status, body } = await getWithToken('/fan-area', signupBody.token);
  assert.equal(status, 401);
  assert.equal(body.error, 'User no longer exists');
});

test('requireAdmin: a fan gets 403', async () => {
  const { body: signupBody } = await postJson('/api/auth/signup', validFan);
  const { status, body } = await getWithToken('/admin-area', signupBody.token);

  assert.equal(status, 403);
  assert.equal(body.error, 'Admin access required');
});

test('requireAdmin: an admin gets through', async () => {
  await createOrPromoteAdmin({ name: 'Boss', email: 'admin@example.com', password: 'adminpass1' });
  const { body: loginBody } = await postJson('/api/auth/login', {
    email: 'admin@example.com',
    password: 'adminpass1',
  });

  assert.equal(loginBody.user.role, 'admin');
  const { status } = await getWithToken('/admin-area', loginBody.token);
  assert.equal(status, 200);
});

test('requireAdmin: the role comes from the database, so a demoted admin loses access', async () => {
  await createOrPromoteAdmin({ name: 'Boss', email: 'admin@example.com', password: 'adminpass1' });
  const { body: loginBody } = await postJson('/api/auth/login', {
    email: 'admin@example.com',
    password: 'adminpass1',
  });

  await User.updateOne({ email: 'admin@example.com' }, { role: 'fan' });

  // The token still says role "admin", but the database now says "fan".
  const { status } = await getWithToken('/admin-area', loginBody.token);
  assert.equal(status, 403);
});

test('createOrPromoteAdmin promotes an existing fan without creating a duplicate', async () => {
  await postJson('/api/auth/signup', validFan);
  await createOrPromoteAdmin({ name: 'Asha Admin', email: validFan.email, password: 'newpass123' });

  assert.equal(await User.countDocuments(), 1);
  const promotedUser = await User.findOne({ email: validFan.email });
  assert.equal(promotedUser.role, 'admin');
});
