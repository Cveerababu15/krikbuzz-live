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

Tests that need MongoDB start a temporary local `mongod` through mongodb-memory-server, so **tests never touch Atlas**, and each test starts with empty collections (`beforeEach` clears them).

- `auth.test.js` uses a standalone `MongoMemoryServer`.
- The match tests use `tests/helpers/testDatabase.js`, which starts a single-node **`MongoMemoryReplSet`**. Transactions only work on a replica set, as on Atlas. The helper isn't a `*.test.js` file, so the test runner doesn't run it on its own.

The MongoDB version is pinned to **7.0.14** in `server/package.json` (`config.mongodbMemoryServer.version`). The default 8.3.16 Windows binary crashed on start with an access violation (exit code 3221225477) on the development machine. The first run downloads about 360 MB, which is then cached.

## Unit and integration tests

| Kind | Files | Needs MongoDB |
|---|---|---|
| Unit | `scoringEngine.test.js` (scoring engine and delivery validator) | no |
| Integration | `foundation.test.js` (HTTP app, no database), `auth.test.js`, `matchModels.test.js`, `matchService.test.js`, `matchRoutes.test.js` (HTTP app + replica set) | yes, except `foundation.test.js` |

## Current coverage

**Last run (2026-12-25): 115 tests, 115 passed, 0 failed (Node 22.15.0, about 29 s, most of it starting the in-memory MongoDB instances).** `matchRoutes.test.js` on its own: 20/20.

### `tests/scoringEngine.test.js` (22 unit tests)

| Area | What is checked |
|---|---|
| Normal deliveries | Dot, 1, 2, 3, 4 and 6: runs, legal-ball count, run rate (6.92, 7.54, 7.85 from 45/2 after 6.2 overs) |
| Extras | Wide (1) and wide with runs (3); no-ball + 4 = 5 runs; bye 2; leg-bye 1. Correct legality and correct extras counter each time. |
| Wickets | Bowled; run out with a completed run; stumped off a wide; run out off a no-ball |
| Invariant | After a mixed sequence, runs = batter runs + wides + noBalls + byes + legByes |
| Overs | `overCompleted` only on the 6th legal ball (not after a wide); `getDeliveryPosition`; `formatOvers` (0.0, 0.5, 1.0, 6.2, 20.0) |
| Rates | Run rate (0 balls gives 0; 45/38 gives 7.11); required run rate, including target reached and no balls left |
| Innings and results | `isInningsComplete` (all out, overs, target); `calculateTarget`; `determineResult` (by wickets, by runs, tie, singular "1 run" / "1 wicket") |
| Immutability | `applyDelivery` doesn't change its input |
| Validator | Defaults; calculated fields (`seq`, `totalRuns`, `isLegal`, ...) are dropped; 25 invalid or unsupported inputs give 400; an unknown `extraType`, including inherited object keys such as `toString` and `constructor`, is reported as such; all problems listed at once |

### `tests/matchModels.test.js` (11 integration tests)

Match defaults; required fields; the same team twice (ignoring case); invalid overs (0, 51, 2.5), status, cycle and lastSeq; at most 2 innings; `publicId` trimmed and lowercased, with 7 invalid formats rejected; `publicId` unique (11000) and immutable (on both `save` and `updateOne`); Ball required fields; Ball out-of-range values; `{ match, seq }` unique within a match but allowed across matches.

### `tests/matchService.test.js` (32 integration tests)

| Area | What is checked |
|---|---|
| Public ID and demo | Generated IDs match `m-<8 hex>`; a duplicate `demo` gives 409; lookups are normalised (`"  DEMO "`); unknown and `{ $ne: null }` IDs give 404; 5 concurrent `ensureDemoMatch` calls create 1 document; an existing demo is never overwritten |
| Starting | Scheduled → live, with innings 1 and cycle 1; already live gives 409; unknown gives 404 |
| Recording | Scheduled or completed match gives 409 with `lastSeq` unchanged; unknown gives 404; invalid delivery gives 400 with nothing saved; all derived fields correct; client-sent `seq`/`cycle`/`innings`/`over`/`totalRuns`/`isLegal`/`scoreAfter` ignored |
| Sequence | seq 1–10 in order; a wide shares the next ball slot; seq continues after disconnecting and reconnecting |
| Consistency | After a mixed sequence, the scoreboard equals the sums over stored balls (runs, each extras counter, wickets, legal balls), and the last `scoreAfter` equals the scoreboard |
| **Rollback** | A Ball insert that fails (seq already taken) leaves `lastSeq` at 0 and the score unchanged |
| **Concurrency** | 25 simultaneous deliveries give seq exactly 1–25, `lastSeq` 25, correct totals, and every `scoreAfter` distinct |
| **Innings transitions** | 6th legal ball ends innings 1 and swaps the teams; 10 wickets end it early; innings 2 starts at 0.1 with seq continuing; target reached (won by wickets); run out on the winning ball; all out short (won by runs); overs used up (won by runs); tie; a wide can't end an innings; deliveries after completion give 409 |
| **Cycles** | The next cycle resets the score but keeps `lastSeq` (the next seq is 9, not 1); balls are tagged with their cycle; replay from `since=6` returns 7–11 across the cycle boundary with no gaps or duplicates; two simultaneous `startMatch` calls start exactly one new cycle |

### `tests/matchRoutes.test.js` (20 HTTP integration tests)

Real HTTP requests to `createApp()` on a random port, against the in-memory replica set. Balls are recorded through the real `startMatch` and `recordDelivery`. `bufferCommands` is `false`, as in production.

| Area | What is checked |
|---|---|
| Listing | Empty list gives `{ matches: [] }`; exact key set with `id: "demo"` and no `_id`, `__v`, `publicId` or timestamps; calculated `overs`, `runRate`, `target` and `requiredRunRate` (17 in 1.0 overs gives 17.00; target 18, 14 needed off 11 balls gives 7.64); order live → scheduled → completed, newest first |
| Ball history | `demo` before any delivery gives `{ balls: [] }`; `DEMO` works; `since` omitted and `since=0` both give every ball; `since=10` of 15 gives exactly 11–15; strictly ascending with no gaps over a mixed over (wides, no-balls, byes, wicket); `since` at or past the last seq gives an empty list; exact ball key set and values, with `matchId` and no internal fields |
| Errors and safety | Unknown match gives 404; a malformed percent-encoded ID (`/api/matches/%E0%A4%A/balls`) gives 400 `Invalid URL encoding` and logs nothing; `since` of `-1`, `1.5`, `abc`, empty, `1e3`, `" 1"`, given twice, `9007199254740992` (one above the largest safe integer) or 30 digits gives 400, and `Ball.find` is never called; the largest safe integer `9007199254740991` is accepted; `since[$gt]=2` is not treated as `since` (all balls returned); two interleaved matches never return each other's balls; history across a cycle boundary is complete and in order |
| Database errors | With the connection closed, both endpoints return 500 `Internal server error` and the real error is logged on the server only (captured with `t.mock`, so the test output stays clean) |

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
| Real `server/.env` (2026-12-25), read-only check | Connected. The cluster is a replica set, and a read-only transaction succeeded. |
| Real `server/.env` (2026-12-25), server started on port 5055 | Connected and created `demo`. `/api/health` 200; `/api/matches` listed `demo` (scheduled, `lastSeq` 0); `/api/matches/demo/balls` 200 `{ "balls": [] }`; `?since=-1` 400; unknown match 404. The URI has no database name, so the data is in the default `test` database. |

### Not yet verified

- Signing up and logging in through the real API against Atlas.
- Recording deliveries (write transactions) against Atlas. It will first happen when the simulator runs in Module 5.
- `npm run create-admin` against Atlas. Its logic (`createOrPromoteAdmin`) is covered by the tests above.

## Planned test areas

As each module is built: the simulator timing (at least one ball every 3 s), WebSocket `since` replay over the network with no gaps or duplicates, prediction bucket scoring (10 / 3 / 0), the chat rate limit (5 per 10 s) and the 422 moderation response.
