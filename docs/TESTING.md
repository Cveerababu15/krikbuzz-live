# Testing

## Tools

- **Node's built-in test runner** (`node:test`) and `node:assert/strict`.
- **Global `fetch`** for HTTP tests against the real Express app on a random port (`app.listen(0)`).
- **Node's built-in `WebSocket`** as the client in WebSocket tests (no extra dependency). One heartbeat test uses the `ws` package's client with `autoPong: false`, because the built-in client always answers pings.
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
| Unit | `scoringEngine.test.js` (scoring engine and delivery validator), `deliveryGenerator.test.js`, `strikeState.test.js`, `matchSubscription.test.js` (fake socket), `predictionScoring.test.js`, `startupTasks.test.js` (fake dependencies) | no |
| Integration | `foundation.test.js` (HTTP app, no database), `auth.test.js`, `matchModels.test.js`, `matchService.test.js`, `matchRoutes.test.js` (HTTP app + replica set), `simulatorLease.test.js`, `matchSimulator.test.js`, `simulationManager.test.js`, `simulateRoute.test.js`, `deliveryEvents.test.js`, `webSocket.test.js` (HTTP + WebSocket server), `predictions.test.js`, `settlement.test.js`, `leaderboard.test.js`, `reconciliation.test.js`, `liveFlow.test.js` (end to end) | yes, except `foundation.test.js` and most of `deliveryEvents.test.js` |

## Current coverage

**Last run (2026-12-26): 267 tests, 267 passed, 0 failed (Node 22.15.0, about 76 s).** Repeated runs of the Batch 1 files on their own are listed under [Batch 1 tests](#batch-1-tests-modules-6-and-7-85-tests). Earlier repeated runs (Module 5): `simulatorLease.test.js` 5 times (10/10 each); `simulationManager.test.js` and `simulateRoute.test.js` 5 times each after the `shutdown()` change (8/8 and 6/6 each); after the database-failure test was rewritten, that test alone 12 times (passed each time) and `matchSimulator.test.js` 5 times (14/14 each).

The earlier version of the database-failure test was **flaky**: it closed the Mongoose client while a delivery transaction could be open, and failed 3 of 8 runs on its own. It was replaced by a deterministic test (below). The MongoDB behaviour it exposed is described under [Mid-transaction connection loss](#mid-transaction-connection-loss-observed-not-automated).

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

### Module 5 simulator tests (67 tests)

Simulator tests use a 20 ms interval (100 ms for the timing test), short lease times and a seeded random generator, so they are fast and repeatable.

| File | Tests | What is checked |
|---|---|---|
| `deliveryGenerator.test.js` | 9 | 10,000 generated deliveries all pass `validateDelivery`; only supported combinations (wickets with 0 runs, wides 1/2/5, no-ball extras exactly 1, byes 1/2/4); outcome shares within 1% of the weights; more sixes at the death; phases scale with match length; chase pressure; same seed → same deliveries; `nextDelay`; bowler rotation (no consecutive overs, 4 each); generic squads |
| `strikeState.test.js` | 20 | Completed runs and strike for dot, 1–4, wide 1/2/5, no-ball +0/+1/+4, bye 1/2, leg-bye 1/4; end-of-over change (and a single off the 6th ball keeping strike; a wide never ending an over); new batter on strike after a wicket; wicket on the 6th ball; stumping off a wide; rebuilding equals applying ball by ball |
| `simulatorLease.test.js` | 10 | 5 simultaneous acquisitions → 1 owner; a valid lease cannot be taken; tokens only increase and the document is kept; release expires but keeps the token; **a stale holder (token 7) cannot release the current holder's lease (token 8)**; fenced deliveries renew the lease; a stale owner's delivery is rejected inside the transaction with nothing written; an expired lease is rejected; a stale owner cannot start a new cycle; **a takeover waits while the holder's delivery transaction is open** (A's ball kept as seq 1, B gets the next token and seq 2) |
| `matchSimulator.test.js` | 14 | A tick starts a scheduled match through `recordDelivery`; start/stop (no balls after stop, lease released); stop waits for a save in progress; **a stopped instance cannot be started again** (start → stop → start, both while its last save is finishing and after `stop()` resolves); a full 2-over match with the chasing openers reset and every stored batter matching the replayed strike state; looping cycles with seq continuing; a non-looping match stops itself; **restart** (a new owner rebuilds the strike state from stored balls); **overlapping deploy** (standby records nothing until the holder releases); **crash takeover** after lease expiry; a stale loop goes to standby and leaves the new lease alone; **database failure**: the 4th to 6th delivery saves fail inside the transaction (after the lease check and the seq increment, with the client still connected), and the test checks that the loop keeps running, all three failed attempts were for seq 4 (the failed increments rolled back), the failure is logged once and the recovery once, and recording resumes with contiguous seqs, no duplicates, `lastSeq` equal to the ball count and a scoreboard equal to the stored balls; `onDelivery` runs after the commit and a failing hook does not stop the loop; balls about one interval apart |
| `simulationManager.test.js` | 8 | Duplicate and 5 simultaneous starts → one loop; automatic start runs `demo` and resumes other live matches; **automatic start returns before the first save** (with a 500 ms save it returned in under 300 ms); stop-all stops every loop and releases every lease, and the manager can start loops again afterwards; **no new loop can start during `shutdown()`** (while it waits for a save in progress, a late `startSimulation` returns `started: false` and `startAutoSimulations` registers nothing; no new balls, no active lease; still refused after shutdown completes); a finished non-looping match can be started again; `SIMULATOR_ENABLED` is on only for exactly `"true"` |
| `simulateRoute.test.js` | 6 | Admin → 200 `started: true` and balls appear in the history; second call → `started: false`; running `demo` (requested as `DEMO`) → `started: false`; no token / bad token → 401, fan → 403, and nothing starts; unknown → 404, malformed ID → 400; 5 simultaneous admin requests → exactly one `started: true` |

### Batch 1 tests: Modules 6 and 7 (85 tests)

| File | Tests | What is checked |
|---|---|---|
| `deliveryEvents.test.js` | 6 | Every listener gets the serialized event; **a synchronously throwing listener and a rejecting listener are logged, the other listeners still run, and there is no `unhandledRejection`**; a malformed result is logged, nothing thrown; `drain` waits for a slow listener but not past its timeout; removing a listener; with the simulator, only committed balls are published, in seq order, and a failing listener does not stop it |
| `matchSubscription.test.js` | 7 | Paged replay after `since` as `type: "ball"` messages, then live; balls published during the replay are buffered and the overlap is dropped; a live duplicate is dropped and a live gap is filled from the database; buffer overflow → database read again, still contiguous; a slow client is disconnected; disconnect during the replay → nothing sent; a database failure is reported and the subscription closes |
| `webSocket.test.js` | 13 | Replay after `since` in order, then live, with the ball fields of the REST API; `since` defaults to 0 and paging works; a live ball arrives well within 1 s of its commit; several clients on one match all receive it, a client on another match does not; **balls committed while the replay is still reading are neither missed nor duplicated**; a ball whose event was lost is fetched from MongoDB; **reconnecting with the last seq gives no missing or repeated balls**; 8 kinds of invalid request → `4400` with details; unknown match → `4404`; other paths refused; disconnect during the replay; **the heartbeat terminates a client that stops answering pings** while a responsive one stays; shutdown sends `1001` and refuses new connections |
| `predictionScoring.test.js` | 3 | Bucket boundaries 5/6 and 10/11; exact 10, neighbouring 3, far 0 |
| `predictions.test.js` | 13 | 201 stored for the logged-in fan; a user ID in the body is ignored; 401 without or with a bad token, 403 for an admin; 400 for bad bodies (all problems listed; over beyond the match); 404 unknown match, 409 not live; duplicate → 409; **10 simultaneous identical requests → one stored**; **a wide as the first delivery closes the over**, finished overs closed, future overs open; only the current innings, and innings 2 opens with its first over; completed match → 409; **locking: a prediction whose check ran before the first ball committed is retried and rejected**; **workload A** (50 fans over ten future overs while the simulator runs; largest gap under 1 s) and **workload B** (50 fans on the next over just before it starts; under 3 s), both reporting the largest gap with `t.diagnostic` |
| `overGate.test.js` | 15 | **Prediction committed before the first delivery: the delivery waits and retries**; **first delivery committed before the prediction: retried, 409**; a gate created by a prediction after the delivery's snapshot does not fail the delivery; **a wide as the first delivery starts the over, and later slot-1 deliveries keep the first `startedAtSeq`** (an open gate gets it on its transition); deliveries that don't start an over write no gate; 20 fans on one over at once → all accepted on one gate; different future overs have separate gates; a duplicate prediction → 409 without retry or gate change; an early innings end closes the overs never reached (and their predictions become void); an innings using all its overs closes nothing; reaching the target early closes the rest of the chase; **a prediction in flight when the innings ends early → 409**; one holding its gate commits first, then becomes void; **after completion and a restart, an old-cycle prediction in flight → 409** and the new cycle has fresh gates; gate duplicate keys told apart from duplicate predictions |
| `settlement.test.js` | 7 | Settled by the sixth legal ball (exact 10, neighbouring 3, far 0); wides and no-balls count and do not complete an over; a partly bowled over at the end of an innings is scored on its runs; an over never bowled is void; overs in progress and future overs stay pending; settling again or concurrently changes nothing; a failing settlement is logged and the broadcast continues |
| `leaderboard.test.js` | 8 | Ranking with counts; ties share a rank (1, 2, 2, 4) ordered by name; more exact predictions first within a tie; only settled predictions count, fans without them are not listed; other matches excluded; only the name is exposed; `limit` and its validation, 404; empty list |
| `startupTasks.test.js` | 5 | Simulation starts only after reconciliation; a failure is logged, the simulation still starts and a retry succeeds; failed matches count as a failure and retries stop at the limit; `cancel` stops retries; cancelled during reconciliation → no simulation |
| `reconciliation.test.js` | 7 | **Missed settlement of the final over of a match**; an over never bowled because the target was reached → void; **missed innings completion** (partly bowled over scored, unbowled over void, live innings pending); earlier cycle settled on its own balls; repeated and concurrent reconciliation changes nothing; one failing match does not stop the others; **process restart**: pending predictions are settled before the restarted simulation bowls, and the leaderboard shows them |
| `liveFlow.test.js` | 1 | End to end: two fans sign up, one follows the match over WebSocket and predicts over 1, the simulator bowls, over 1's window closes for the other fan (409), the prediction is settled from the stored balls, every committed ball reached the client once and in order, the leaderboard shows the points, and a second reconciliation changes nothing |

**Mutation checks (run, then reverted byte for byte):**
- Without the prediction's gate write, the locking tests fail: a prediction is accepted after the first ball, after an early innings end, and from an old cycle. (The earlier `predictionVersion` design passed the same check before it was replaced.)
- Before `predictionVersion` was removed, the over-gate tests were run with it disabled, so the gate alone was shown to provide the locking.
- The race test also distinguishes the buffer from gap repair: it waits for balls 11–15 before any later ball is bowled.

**Repeated runs (2026-12-26, over-gate implementation):** `overGate`, `predictions`, `settlement`, `reconciliation`, `liveFlow`, `webSocket`, `matchService`, `matchSimulator` and `simulatorLease` 3 times each, all passing. (Earlier, with `predictionVersion`, the 50-fan test failed 2 of 9 runs against the 1 s bound; that was the reason for the redesign.)

**Delivery timing under load (in-suite harness: `predictions.test.js` workloads, 50 simultaneous predictions, simulator interval 20 ms, in-memory database, 10 runs each):**

| Design | Workload A: largest gap min / median / max | A accepted | Workload B: largest gap min / median / max | B accepted |
|---|---|---|---|---|
| Previous: prediction writes the match (`predictionVersion`) | 427 / 729 / 1,903 ms | 36–48 of 50 | 250 / 410 / 759 ms | 2–26 of 50 |
| **Over gate (current)** | **231 / 306 / 452 ms** | **50 of 50** | **200 / 291 / 879 ms** | 1–6 of 50 |

- Requirements: workload A largest gap under **1 s**; workload B under **3 s**. Both met on every over-gate run.
- For reference, the `predictionVersion` design with its match write removed (no lock at all) gave 0.25–0.47 s for workload A, so the over gate adds no measurable delay there.
- Workload B accepts few predictions by design: most arrive after the over has started and correctly get 409. Its worst run (879 ms) had six predictions in flight as the over started.
- A standalone harness (one warm process, not used for the comparison) gave lower numbers for the previous design (A 144 / 320 / 651 ms, B 107 / 231 / 799 ms).
- These are local measurements, not Atlas figures.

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

### Simulator against Atlas (2026-12-25, run and observed)

| Step | Result |
|---|---|
| `server.js` on port 5056 with `SIMULATOR_ENABLED=true` | `/api/health` answered 1.7 s after launch (the Atlas connection); the simulator acquired lease token 1 after the server was listening |
| Pace after about 15 s | `demo` live, cycle 1, 6 balls (seq 1–6), gaps between saved balls 2.2–2.6 s. Gaps vary slightly because `createdAt` is set partway through each save. |
| Second process started while the server was still running | Logged "another process holds the lease; waiting"; the server kept recording; stopping the second process left the server's lease (token 3) unchanged |
| Server force-killed (crash) while holding token 3 | The new process waited about 10.5 s for the lease to expire, acquired token 4, continued at seq 30, and released the lease on a graceful stop |
| Consistency after the restarts | Seq 1–33 contiguous; every stored batter matched the strike state replayed from stored balls; the scoreboard equalled the sum of the stored balls |

### `server.js` smoke test (2026-12-26, in-memory replica set, run and observed)

The real entry point was started with `SIMULATOR_ENABLED=true` against a temporary in-memory replica set (not Atlas): `/api/health` 200; signup 201; a prediction for demo over 3 → 201; a WebSocket on `demo` with `since=0` received balls 1–4 in about 8 s; the leaderboard answered `{ "matchId": "demo", "leaderboard": [] }`; an unknown match closed with `4404`. The log showed the approved order: listening → "pending predictions reconciled (0 matches checked)" → "acquired lease (token 1)". Repeated after the over-gate change with the same results; the `overgates` collection then held over 0 as `started` with `startedAtSeq: 1` and the predicted over 3 as `open` with one prediction. The SIGTERM shutdown path could not be exercised (Windows terminates a child process instead of delivering the signal); its parts are covered by the WebSocket, manager, delivery-event and startup-task tests.

Graceful shutdown was exercised through `stopAllSimulations()` (what the SIGTERM/SIGINT handler called at the time; it now calls `shutdown()`, which blocks new loops and then calls `stopAllSimulations()`), not by sending a signal: Windows cannot deliver SIGTERM to a background Node process.

### Mid-transaction connection loss (observed, not automated)

This is an observation from local runs against the in-memory replica set (MongoDB 7.0.14), not something the test suite checks.

| What was done | What was observed |
|---|---|
| The old database-failure test called `mongoose.disconnect()` while the simulator might be inside a delivery transaction, then reconnected | The client side failed at once. When a transaction was open at that moment, MongoDB kept it open on the server with its write locks on the match and lease documents. Every new delivery then hit a write conflict and was retried until the server removed the orphaned transaction. |
| Time from reconnecting to the next saved ball | About 0.1 s in normal runs; about 89 s in the slowest stalled run |

MongoDB aborts transactions older than `transactionLifetimeLimitSeconds` (60 s by default) in a periodic background check, so the stall length depends on server settings and timing. **The 89 s figure is one observation, not a guaranteed bound.** Data stayed consistent in every run: no gaps, no duplicates, scoreboard equal to the stored balls.

The automated test now simulates the failure with a write that throws inside the transaction while the client stays connected. It covers the simulator's own recovery logic deterministically; it does not reproduce MongoDB's handling of an abandoned transaction.

### Not yet verified

- Signing up and logging in through the real API against Atlas.
- The real SIGTERM path on Render, including the Batch 1 shutdown steps (WebSocket `1001`, reconciliation cancel, listener drain).
- WebSocket connections and predictions against Atlas and through Render's proxy (`wss://`).
- Prediction and delivery timing under load on Atlas: the workload figures above are from the in-memory database.
- How long simulation stalls on Atlas after a connection drop in the middle of a delivery transaction (see above).
- `npm run create-admin` against Atlas. Its logic (`createOrPromoteAdmin`) is covered by the tests above.

## Planned test areas

As each module is built: the chat rate limit (5 per 10 s) and the 422 moderation response, AI commentary and Ask the Match.
