# Testing

## Tools

- **Node's built-in test runner** (`node:test`) and `node:assert/strict`.
- **Global `fetch`** for HTTP tests against the real Express app on a random port (`app.listen(0)`).
- **mongodb-memory-server** (dev dependency) for tests that need MongoDB.

Run every backend test:

```powershell
cd server
npm test
```

Tests run one file at a time (`--test-concurrency=1`).

## Test database

Tests that need MongoDB start a temporary local `mongod` through mongodb-memory-server, so **tests never touch Atlas** and each run starts empty (`beforeEach` also clears the users collection).

The MongoDB version is pinned to **7.0.14** in `server/package.json` (`config.mongodbMemoryServer.version`). The default 8.3.16 Windows binary crashed on start with an access violation (exit code 3221225477) on the development machine. The first run downloads about 360 MB, which is then cached.

## Current coverage

**Last run: 30 tests, 30 passed, 0 failed (Node 22.15.0, about 5 s).**

### `tests/auth.test.js` (21 tests)

| Area | What is checked |
|---|---|
| Signup | 201 with token and user; no `passwordHash`, `password` or `_id` in the response; stored hash is bcrypt cost 10, not plain text; `role: "admin"` in the body still creates a fan; duplicate email (different case and spaces) gives 409 and still only one document; empty body gives 400 listing all three problems; invalid email and short password give 400; non-string values give 400 |
| Login | 200 with a token whose `sub` and `role` are correct; wrong password and unknown email give identical 401 bodies; missing password gives 400; `{ "$ne": null }` as email gives 400 |
| requireAuth | no header, malformed token, token signed with another secret, expired token and deleted user all give 401; a valid token sets `req.user` |
| requireAdmin | a fan gets 403; an admin gets through; an admin demoted in the database gets 403 even with an old token that still says "admin" |
| createOrPromoteAdmin | promotes an existing fan without duplicating the account |

The middleware is tested on a small test-only Express app, because no contest endpoint uses it yet.

### `tests/foundation.test.js` (9 tests)

| Test | Checks |
|---|---|
| `GET /api/health` | 200 with exactly `{ "status": "ok" }` |
| `GET /health` without a database | 503 with `status: "degraded"` |
| Unknown route | JSON 404 with the method and path |
| Malformed JSON body | 400 `Request body is not valid JSON` |
| CORS | The configured origin is echoed in `Access-Control-Allow-Origin` |
| `ApiError` | Keeps its status and message |
| Duplicate key `11000` | 409 `email already exists` |
| Mongoose `ValidationError` | 400 with `details` |
| Unknown error | 500 with a generic message, so internals are not leaked |

### Manual startup checks (run and observed)

| Scenario | Result |
|---|---|
| `MONGODB_URI` and `JWT_SECRET` unset | Exits 1: `Missing required environment variables: MONGODB_URI, JWT_SECRET` |
| `MONGODB_URI` points to an unreachable host | Exits 1: `connect ECONNREFUSED` |
| Real `server/.env` (2026-12-24) | Exits 1: `bad auth : authentication failed`. Atlas rejected the username or password in `MONGODB_URI`. |

### Not yet verified

- **Connecting to the real Atlas cluster.** Once the Atlas credentials are fixed, start the server and check `GET /health` (200), then sign up and log in through the real API.
- `npm run create-admin` against Atlas. Its logic (`createOrPromoteAdmin`) is covered by the tests above.

## Planned test areas

As each module is built: the scoring engine (pure functions, unit tests), ball `seq` ordering, WebSocket `since` replay with no gaps and no duplicates, prediction bucket scoring (10 / 3 / 0), chat rate limit (5 per 10 s) and the 422 moderation response.
