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
| Unit | `scoringEngine.test.js` (scoring engine and delivery validator), `deliveryGenerator.test.js`, `strikeState.test.js`, `matchSubscription.test.js` and `subscriptionMessages.test.js` (fake socket), `predictionScoring.test.js`, `startupTasks.test.js` (fake dependencies), `eventChannel.test.js`, `geminiClient.test.js` (fake `fetch`), `commentaryTemplates.test.js`, `moderation.test.js` (fake AI), `liveGemini.test.js` (opt-in, real Gemini), `config.test.js` (AI settings, in child processes) | no |
| Integration | `foundation.test.js` (HTTP app, no database), `auth.test.js`, `matchModels.test.js`, `matchService.test.js`, `matchRoutes.test.js` and `ballPagination.test.js` (HTTP app + replica set), `simulatorLease.test.js`, `matchSimulator.test.js`, `simulationManager.test.js`, `simulateRoute.test.js`, `deliveryEvents.test.js`, `webSocket.test.js` (HTTP + WebSocket server), `predictions.test.js`, `myPredictions.test.js` (`GET /predictions/me`), `settlement.test.js`, `leaderboard.test.js`, `reconciliation.test.js`, `liveFlow.test.js` (end to end), `rateLimit.test.js`, `chat.test.js`, `commentary.test.js`, `commentaryRecovery.test.js`, `commentaryPagination.test.js`, `matchFacts.test.js`, `ask.test.js`, `aiLiveFlow.test.js` (end to end) | yes, except `foundation.test.js` and most of `deliveryEvents.test.js` |

## Current coverage

**Latest run (2026-12-27, merged `main` at `3ad366f`): 437 tests, 431 passed, 0 failed, 6 skipped (the opt-in live Gemini tests), Node 22.15.0.** CI on `3ad366f`: passed. Earlier: 413 tests, 407 passed, 6 skipped (2026-12-26, after `GET /predictions/me` and its review tests); 410 tests, 404 passed, 6 skipped before the review tests. Before the endpoint (after B1): 397 tests, 391 passed, 6 skipped.

**Earlier results, before B1:**
- **Batch 2 final run** (default model `gemini-3.5-flash-lite`): 380 tests, 374 passed, 0 failed, 6 skipped.
- **During Batch 2, one full run** had a single failure in an existing timing test, `matchSimulator.test.js` "balls are recorded about one interval apart" (one 355 ms gap against its 100 ms interval × 1.8 bound). That file then passed 8 times in a row on its own and in every later full run. The test doesn't use any Batch 2 code; it is load-sensitive.
- **Batch 2 repeated runs:** `commentary`, `commentaryRecovery`, `commentaryPagination`, `aiLiveFlow`, `chat`, `rateLimit`, `webSocket`, `predictions`, `liveFlow` and `matchSimulator` 3 times each, all passing. Before Batch 2 (same day): 267 tests, 267 passed. **`server.js` smoke test (in-memory replica set, no Gemini key, simulator on):** health ok, signup 201, chat and Ask `503`, WebSocket balls 1–4 in order, `GET /commentary` returned 4 template lines with no pending ball. Repeated runs of the Batch 1 files on their own are listed under [Batch 1 tests](#batch-1-tests-modules-6-and-7-85-tests). Earlier repeated runs (Module 5): `simulatorLease.test.js` 5 times (10/10 each); `simulationManager.test.js` and `simulateRoute.test.js` 5 times each after the `shutdown()` change (8/8 and 6/6 each); after the database-failure test was rewritten, that test alone 12 times (passed each time) and `matchSimulator.test.js` 5 times (14/14 each).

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
| Ball history | `demo` before any delivery gives `{ balls: [], nextSince: 0, hasMore: false }`; `DEMO` works; `since` omitted and `since=0` both give every ball when there are fewer than 500 (with `nextSince` and `hasMore: false`); `since=10` of 15 gives exactly 11–15; strictly ascending with no gaps over a mixed over (wides, no-balls, byes, wicket); `since` at or past the last seq gives an empty page that keeps `since` as `nextSince`; exact ball key set and values, with `matchId` and no internal fields |
| Errors and safety | Unknown match gives 404; a malformed percent-encoded ID (`/api/matches/%E0%A4%A/balls`) gives 400 `Invalid URL encoding` and logs nothing; `since` of `-1`, `1.5`, `abc`, empty, `1e3`, `" 1"`, given twice, `9007199254740992` (one above the largest safe integer) or 30 digits gives 400, and `Ball.find` is never called; the largest safe integer `9007199254740991` is accepted; `since[$gt]=2` is not treated as `since` (the page starts from the first ball); two interleaved matches never return each other's balls; history across a cycle boundary is complete and in order |
| Database errors | With the connection closed, both endpoints return 500 `Internal server error` and the real error is logged on the server only (captured with `t.mock`, so the test output stays clean) |

### `tests/ballPagination.test.js` (17 HTTP integration tests, B1)

Cursor pagination of `GET /api/matches/:id/balls?since=&limit=`. Large read-only histories are written straight to the `balls` collection; tests where writes matter use the real `recordDelivery` transaction.

| Area | What is checked |
|---|---|
| Page sizes | Empty history (also with `since=7`, which is kept as `nextSince`); 37 balls; **exactly 500** (one page, `hasMore: false`); **501** (500 then `[501]`); **1,234 with `limit=100`**: 13 pages, page sizes, `hasMore` and `nextSince` on every page, every seq exactly once; default limit 500, `limit=500` accepted, `limit=1` one ball at a time |
| Validation | `limit` of `0`, `501`, `-1`, `1.5`, `abc`, empty, `1e3`, `" 1"`, given twice, or 20 digits gives 400, and `Ball.find` is never called; the existing invalid `since` values keep their 400; both invalid gives both messages, even for an unknown match (validation before lookup); unknown match with valid parameters gives 404; `limit[$gt]` and `since[$gt]` are not treated as values |
| Concurrent writes | **Deliveries recorded between page requests** are picked up by the next page (1–150 exactly); **a writer commits 200 deliveries while a reader pages with `limit=7`**: the reader ends with seqs 1–240 exactly once, and a final read after the writer has finished is empty. The assertions hold for any interleaving; no sleeps or timing bounds. |
| Contract | Response keys are exactly `balls`, `nextSince`, `hasMore`, and ball keys and values are unchanged; another match's balls are never included; paging across a demo cycle boundary is complete |
| Bounded query | The query the service actually sends is captured: sort `{ seq: 1 }`, limit **101** for `limit=100`, one ball query per request. `explain('executionStats')` on 1,200 stored balls: winning plan `LIMIT > FETCH > IXSCAN` on `{ match: 1, seq: 1 }`, **no SORT stage**, 101 documents returned and examined |

**Mutation checks (run, then the file was restored byte for byte):** removing `.limit()` from `getBallsAfter` fails the bounded-query test. Responses stay correct because of the slice, so only that test can catch it. Fetching `limit` instead of `limit + 1` fails 7 tests.

**Repeated runs:** `ballPagination` and `matchRoutes` together 3 times (37 of 37 each).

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

### `tests/myPredictions.test.js` (16 HTTP integration tests)

`GET /api/matches/:id/predictions/me`: 401 without or with a bad token, 403 for an admin, 404 unknown match; empty list; **only the logged-in fan's predictions** (two fans, and a user ID in the query is ignored); current cycle by default, explicit `cycle`, a future cycle gives an empty list; 400 for 9 invalid `cycle` values, before the match lookup; ordered by innings then over; **pending, scored (through real settlement: 6 runs → `6-10`, 10 points) and void** with their stored fields; exactly the prediction allowlist, with no user ID, email or password data; case-insensitive match ID; **query plan uses the unique prediction index with no SORT stage, examining only the fan's documents**; **a fan with predictions in two matches sees only the requested match's**; **a valid token for a deleted user gets 401 `User no longer exists`** and no data; **operator syntax in the query (`cycle[$gt]=0`, `cycle[%24gt]=0`, `cycle[$ne]=1`) cannot change the filter**: the current cycle is used and only the fan's own current-cycle prediction is returned, and the validator rejects operator objects and arrays directly. Mutation checks (run, then restored): dropping the user filter fails the 2 ownership tests; dropping the match filter fails the two-match test; removing the deleted-user check fails the deleted-token test; removing `cycle` validation fails the operator test and 2 others.

### Batch 2 tests: Modules 8 and 9 (113 tests, 6 of them opt-in)

Every Batch 2 test uses a **fake AI** (`tests/helpers/fakeAi.js`), so the suite never calls Gemini and needs no key. Two helpers record real deliveries: `commentaryKit.js` and `scriptedMatch.js`, a one-over-a-side match whose every figure is known.

| File | Tests | What is checked |
|---|---|---|
| `config.test.js` | 2 | The default `GEMINI_MODEL` is `gemini-3.5-flash-lite` (also when set to an empty string); `GEMINI_MODEL`, `GEMINI_THINKING_LEVEL`, `COMMENTARY_AI_ENABLED` and the key come from the environment; only the exact value `false` turns AI commentary off |
| `eventChannel.test.js` | 4 | A throwing or rejecting listener is logged and the others still run; removing a listener; `drain` timeout; `liveMessages`; **a remover never removes a newer listener with the same name** |
| `geminiClient.test.js` | 6 | The exact request body (separate system rules, facts part and question part; schema; thinking level; `x-goog-api-key`); no key → unavailable, nothing sent; **429 → rateLimited with the delay from `Retry-After` or `RetryInfo`**; 5xx, 403 and network errors → unavailable; **timeout**; safety blocks → blocked; non-JSON → invalidResponse |
| `commentaryTemplates.test.js` | 4 | Notable: wicket, four or six off the bat (including off a no-ball), end of innings or match; ordinary: dots, 1–3 runs, wides, no-balls, **four byes**; template text for every delivery type; AI line checks (one line, at most 160 characters, **numbers must appear in the facts**) |
| `moderation.test.js` | 4 | Blocklist with lookalikes and no false positives (Scunthorpe, Dickens); blocklisted text never reaches the AI; the AI verdict, with the message as a delimited untrusted part; timeout, 429, outage, bug and malformed verdicts → unavailable; a safety block → rejected |
| `subscriptionMessages.test.js` | 2 | A chat message is sent while a client is still replaying balls and does not change `lastSentSeq`; slow clients are disconnected; closed subscriptions send nothing |
| `rateLimit.test.js` | 7 | 5 allowed, then 429 with a retry time, and refused attempts are not recorded; **10 simultaneous attempts → exactly 5**; simultaneous first attempts by several users (upsert race); scopes and users independent; the sliding window; TTL field and index |
| `chat.test.js` | 14 | 401/401/403 (admin); 400 for bad text, control characters removed; **the sender is the token user, and names or ids in the body are ignored**; 404; stored, with history in order and no emails, plus its `limit` validation; **real-time delivery to two clients and not to another match**; **chat during a slow ball replay arrives at once, and balls stay 1–6 in order**; **the sixth message → 429 with `Retry-After`**; **6 simultaneous posts → 5 accepted**; rejected messages count; **422 from the AI, from the blocklist and from a safety block, none stored or broadcast**; **503 on timeout, rate limit, outage and malformed verdict**; 503 with no AI configured; a failing live listener doesn't fail the request |
| `commentary.test.js` | 12 | **One line per committed ball; only notable balls call the AI** (3 of 8); the AI's facts are exactly the ball and match data; **the same event twice → one row, one message**; **two services (two processes) → one line**; **a late AI finish after recovery publishes nothing**; 7 AI failure kinds → template; **429 pauses the AI for the retry delay, then it resumes**; 3 failures pause it, then it recovers; **ordinary balls never wait behind a notable AI call**; full queue and stale jobs → template; AI disabled or not configured → templates; **a 5 s AI never delays commits (largest gap under 1 s) or WebSocket ball delivery, and every ball still gets one line** |
| `commentaryRecovery.test.js` | 14 | Grace period constant; **a failed claim is retried and recovered**; a failed finish is retried; **when the retry fails too, the sweeper writes the line after the grace period**; **the sweeper finishes a stuck pending row, and the late AI answer changes nothing**; balls younger than the grace are left alone; **two sweepers plus startup reconciliation racing → one line and one message per ball**, and a rerun changes nothing; current cycle only, with innings and match ends in the templates; bounded batches that continue; only leased matches are swept; **a commentary database outage never delays commits, and the sweeper recovers every line afterwards**; **shutdown cancels retry timers, so nothing is written after it**; the sweeper stops cleanly; startup order (predictions → commentary → simulation), and one failing match doesn't stop the others |
| `commentaryPagination.test.js` | 10 | **The exact race: 101 ready, 102 pending, 103 ready → `[101]`, `nextSince` 101, `pendingSeq` 102; later `[102, 103]`**; a ball with no row yet stops the page the same way; an unresolved first ball keeps the cursor; response fields; 450 lines in pages of 200/200/50, each once; a gap inside a later page; a `since` from an earlier cycle; validation and 404; **a client polling every 20 ms while the simulator bowls and the AI finishes lines out of order ends with every seq exactly once, in order** (and did meet unresolved balls); the sweeper unblocks a stuck ball |
| `matchFacts.test.js` | 9 | The fixture's scoreboard; unique, stable ids; totals, result and extras; batting (wides not faced, no-ball runs counted, dismissals); bowling (byes and leg byes not charged); fall of wickets, overs, **every ball of the cycle**; the live chase target; **current cycle only**; **the completeness check catches a missing middle, first or last ball, changed runs, a removed wicket and a wrong result** |
| `ask.test.js` | 18 | 401, any role may ask; 400; 404; **the fourth question in 30 s → 429**; facts and question are separate parts and the complete history is sent; **every one of the 10 template types matches the stored values exactly**; **top scorer and best bowling are decided by the server**; **the model's extra text is ignored**; unanswerable and unsupported → refusal; **8 kinds of invalid selection → refusal**; **a named player must match the selected facts**; **prompt injection: an obeying model still returns only the stored total, made-up ids are refused, and the rules are not revealed**; malformed or blocked → refusal, timeout/429/outage → 503; **incomplete history → refusal without an AI call**; a scheduled match; **over 1,000 balls → `history_too_large` without an AI call**; length limit for the largest answer |
| `aiLiveFlow.test.js` | 1 | End to end, wired like `server.js`: signup, WebSocket, prediction, chat broadcast; the simulator bowls while one ball's commentary writes fail and the **runtime sweeper recovers it**; every ball arrives once and in order **with exactly one commentary line**; notable lines come from the AI and the rest are templates; **the commentary feed has every seq**; the prediction is settled; **Ask returns the stored scoreboard**; after a simulated restart (a lost line and a stuck claim), **startup reconciliation leaves the feed complete** |
| `liveGemini.test.js` | 6 (skipped in `npm test`) | Opt-in real Gemini calls through the real services: structured JSON; moderation allow and reject within 3 s; an AI commentary line for a FOUR within 4 s; Ask answer types and fact ids for 4 answerable and 4 refusable questions (opinion, toss, injection, prompt reveal); timeout; unknown model (404) and invalid key (400). Run with `RUN_LIVE_AI_TESTS=true` and `node --env-file=.env`. **Results 2026-12-26:** `gemini-3.6-flash` (first default) 3 of 6 (free-tier 5 requests a minute, 503 high demand, 15–60 s latency). `gemini-3.5-flash-lite`: 6 of 6 with the model overridden; then, as the default, 5 of 6 (one transient Gemini `503` "high demand" on an Ask call) and 6 of 6. See [AI_INTEGRATION.md](AI_INTEGRATION.md#live-verification-against-the-real-api-2026-12-26). |

### `tests/auth.test.js` (20 tests)

| Area | What is checked |
|---|---|
| Signup | 201 with token and user; no `passwordHash`, `password` or `_id` in the response; stored hash is bcrypt cost 10, not plain text; `role: "admin"` in the body still creates a fan; duplicate email (different case and spaces) gives 409 and still only one document; empty body gives 400 listing all three problems; invalid email and short password give 400; non-string values give 400 |
| Login | 200 with a token whose `sub` and `role` are correct; wrong password and unknown email give identical 401 bodies; missing password gives 400; `{ "$ne": null }` as email gives 400 |
| requireAuth | no header, malformed token, token signed with another secret, expired token and deleted user all give 401; a valid token sets `req.user` |
| requireAdmin | a fan gets 403; an admin gets through; an admin demoted in the database gets 403 even with an old token that still says "admin" |

The middleware is tested on a small test-only Express app, because no contest endpoint uses it yet.

### `tests/adminSetup.test.js` (21 tests)

The rules behind `npm run create-admin`, and the real script run as a child process against the in-memory database (without `server/.env`):

| Area | What is checked |
|---|---|
| Create | a new admin gets a bcrypt hash (not the password) and `role: "admin"`, can log in as admin, and a wrong password gives 401 |
| No overwrite | an email that is already an admin keeps its name and password when the script runs again with different values |
| Fans | an existing fan is refused (role, name and password unchanged; the new password doesn't work); `--promote-existing` changes only the role, so the fan logs in with their own password as admin; promoting an unregistered email is refused |
| Duplicates | a second admin is refused (and listed, masked) unless `--allow-additional-admin` is given |
| PowerShell regression | a flag npm received because PowerShell dropped the `--` (`npm_config_check`, `npm_config_promote_existing`) is honoured, so a check stays read only even with `ADMIN_PASSWORD` set; also verified by running `npm run create-admin -- --check` in Windows PowerShell against an in-memory database (0 users created) |
| Password reset | only an existing admin's password changes (a fan and an unknown email are refused before any prompt, unchanged); the new password comes from the prompt (piped in the test), `ADMIN_PASSWORD` is ignored, the old password stops working, login returns a token with role admin; mismatched entries and a too-short password change nothing; never printed; `npm_config_reset_password` honoured; cannot be combined with other options |
| Settings and database | each run says where `MONGODB_URI` and the `ADMIN_*` values came from (terminal or `.env`) without printing them; `--check` names the demo match (or its absence) so the database can be matched with the live site |
| Script | creates without `JWT_SECRET`; never prints the password or the connection string; `--check` is read only and masks emails; refusals exit 1 and explain the flag; a weak password, a missing `MONGODB_URI` and an unknown option fail before connecting |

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
| Real `server/.env` (2026-12-25), server started on port 5055 | Connected and created `demo`. `/api/health` 200; `/api/matches` listed `demo` (scheduled, `lastSeq` 0); `/api/matches/demo/balls` 200 `{ "balls": [] }` (pre-B1 response shape; the endpoint now returns `{ "balls": [], "nextSince": 0, "hasMore": false }`); `?since=-1` 400; unknown match 404. The URI has no database name, so the data is in the default `test` database. |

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
- `npm run create-admin` against Atlas. The script and its rules are covered by `tests/adminSetup.test.js` (below).

- **Gemini quota and model in production:** the live tests ran with the development key, which is on the free tier. Production needs a model and quota that fit chat, commentary and Ask (see [AI_INTEGRATION.md](AI_INTEGRATION.md#live-verification-against-the-real-api-2026-12-26)).
- Chat, commentary and Ask the Match against Atlas and through Render.

## Frontend (client)

Tools: **Vitest 5** with **jsdom**, **Testing Library** (React, user-event, jest-dom), all in `client/`. Network calls never leave the test: the axios client gets a fake adapter, API modules are mocked, and the WebSocket is a fake class driven by fake timers.

```powershell
cd client
npm test
npm run lint
```

**Latest run (2026-12-27, merged `main` at `3ad366f`): 35 files, 377 tests, 377 passed, 0 failed. ESLint: passed.** CI on `3ad366f` (tests, lint and production build): passed. Earlier: 373 tests, 373 passed (2026-12-26, all of Batch 2; two full runs in a row, plus one after every milestone). ESLint: no problems. `npm run build`: succeeds (JS 510 KB, 159 KB gzipped; Vite's 500 KB chunk warning, see the frontend guide). Earlier: 243 tests after F7 and the over-number fix, 191 before Batch 2, 178 before the PR #8 review.

| File | Tests | What is checked |
|---|---|---|
| `api/errors.test.js` | 5 | 400 message and `details[]`; 429 `retryAfterSeconds` from the body or the `Retry-After` header; non-JSON bodies; network vs timeout vs cancelled |
| `api/client.test.js` | 6 | base URL; the current session's bearer token on every request; rejections are `ApiError`s; **a 401 on a request that carried a token triggers logout, a failed login (no token) does not**; handlers are removed only by their owner |
| `api/matches.test.js` | 7 | `getMatch` finds a match case-insensitively or throws a 404 `ApiError`; paging follows `nextSince` while `hasMore` (1,234 balls → since 0, 500, 1000); **5,150 balls: only the 600-seq window is read (2 requests) and only the current cycle kept**; the window moves back when a 900-ball cycle started before it; short history starts at 0; a cycle that changed between requests; a match with no balls |
| `features/match-centre/cricket.test.js` | 13 | overs formatting and parsing; run rate and required run rate rounding (same as the backend); end of innings (all out, overs, target); chip labels for every delivery type and wickets; a wide takes the next legal ball's position; over grouping with runs including extras; first ball of an innings; **live summary updates from `scoreAfter`**, ignoring already-counted balls, stale on innings/cycle change or innings end, required rate during a chase |
| `features/match-centre/scorecard.test.js` | 9 | **wides are not balls faced; byes and leg byes are not charged to the bowler; run-outs are not credited**; the right player is out on a run-out; fall of wickets; maidens; **figures hidden when totals disagree, when a ball is missing from the middle, or when the log doesn't reach the first ball**; "syncing" while the log is briefly behind; other cycles ignored |
| `features/match-centre/matchStore.test.js` | 14 | snapshot load; next ball applied; **duplicates ignored, including a whole replayed batch (state unchanged)**; duplicates inside a batch; **a gap is flagged, not applied**, and processing stops at it; new cycle resets the timeline; second innings marks the summary stale; a refreshed summary is reconciled with newer balls; a newer-cycle summary drops old balls; 404 vs other failures |
| `features/match-centre/useMatchCentre.test.jsx` | 10 of 16 | snapshot then socket from the newest seq; **live balls are applied and `since` advances even when animation frames never run** (background tab); other matches' and non-ball messages ignored; **a gap makes the socket reconnect**; summary re-fetched after a reconnect and when the next innings starts; **4400 reloads from REST** and resets `since`; unknown match never opens a socket; socket stopped on unmount |
| `live/liveEvents.test.js` | 7 | only `chat` and `commentary` (unknown type throws); each message once to every subscriber of its type and no other; other types ignored; **no delivery after unsubscribe** (safe twice); **a handler unsubscribed during the same emit is not called**; a throwing handler doesn't stop the others; subscriber counts |
| `features/match-centre/useMatchCentre.test.jsx` (Batch 2 additions, 6 of 16) | 6 | chat and commentary delivered once to each subscriber **without touching balls**; nothing for another match or after unsubscribing; **balls still processed in sequence alongside events**; `reconnectCount` starts at 0 and counts reconnects; `subscribe` keeps its identity; **regression: after a 4400 reload `getSince` gives the reloaded seq before React renders** (found in a browser check) |
| `features/matches/FeaturedMatch.test.jsx` | 1 | the dashboard's featured match renders live data with **zero event subscribers and no commentary request** |
| `features/commentary/commentaryStore.test.js` | 14 | pages stored by seq with cursor fields; merged without duplicates, cursor never moves back; **newer cycle replaces everything**; **late older-cycle page ignored**; live lines out of order; exact duplicates ignored; REST + live for the same ball stay one; first-load vs refresh failure; feed newest first; **lines without a ball in the timeline (early, or older cycle) never shown**; pending ball only while in the timeline and without a line |
| `features/commentary/useCommentary.test.jsx` | 14 | history from `since=0` following `nextSince`; nothing until enabled; **pending ball retried after the delay from the cursor, then polling stops**; keeps retrying while pending; **a live line for the pending ball fetches at once**; live lines merged without duplicates; **fetches from the cursor when the connection comes up again**; **regression: fetches when the socket first opens after the history loaded**; one follow-up for a socket opening mid-request; no refetch while staying live; **new cycle resets**; first-load error and Retry; **one request at a time with a single queued follow-up using the newest cursor**; unsubscribes on unmount |
| `features/commentary/CommentaryFeed.test.jsx` | 11 | newest first, each with its ball; **AI label only on AI lines**; **never shows lines for balls not in the timeline**; pending note; skeleton, empty state, error with working retry; **not a live region**; show more; a ball's line (with AI label) in the over's ball-by-ball list |
| `live/matchSocket.test.js` | 22 | URL with `matchId` and `since`; backoff 1, 2, 4, 8, 15 s (cap) with ±20% jitter; status connecting → live; parsed messages passed on, malformed and `error` messages not; **reconnects use the latest `since`**; backoff resets after a message; `onReconnected` only after a reconnect; 1001 → 500 ms; **4404 never retried**; **4400 → reload then one reconnect, a second 4400 stops**; offline waits for `online`; no socket while offline; **tab visible again reconnects at once and cancels the pending retry**; healthy socket untouched; `reconnectNow` closes and reopens from the current `since`; **`stop()` ignores the old socket's late events** |
| `features/match-centre/components/matchCentreComponents.test.jsx` | 15 | scorebug shows both teams, the batting side, the chase sentence, target and required rate; **no striker is ever shown**; result after completion; this over and the live announcement; chip descriptions; scorecard tables when consistent, **hidden with an explanation and a working reload when not**; connection pill labels and the retry countdown |
| `features/auth/tokenStorage.test.js` | 5 | JWT payload decoding (base64url, malformed input); expiry with 30 s margin; save/read/clear; corrupt, expired or wrong-role sessions removed |
| `features/auth/authValidation.test.js` | 4 | login checks; name trimmed and ≤ 50; password ≥ 6 characters and ≤ 72 **bytes** (25 "€" = 75 bytes is rejected); server details mapped to fields |
| `features/auth/redirect.test.js` | 2 | same-site paths followed; absolute, protocol-relative, backslash, `javascript:` and auth-page targets refused |
| `features/auth/authFlows.test.jsx` | 16 | **protected page → login → back to the page after logging in**; fan on `/admin` gets a 403 page, admin gets in; signed-in user kept off `/login`; expired stored session treated as signed out; login validation and focus; wrong credentials and network errors shown; password visibility toggle; signup with trimmed values; 409 on the email field; server details on fields; **logout on a protected page goes home**; **a 401 ends the session with a notice**; login in another tab is picked up; session ends when the token expires while open |
| `features/theme/theme.test.jsx` | 1 | starts from the pre-paint attribute, toggles, sets `color-scheme`, saves the choice, cross-fade class applied |
| `styles/contrast.test.js` | 62 | both theme blocks parsed from `index.css`; 29 text/background pairs per theme meet WCAG AA, plus white on the LIVE badge. It found two dark-mode reds (white text at 4.46:1 and 3.23:1); both were deepened to pass |

**Batch 2 feature tests** (APIs mocked; no request leaves the test, and no real AI is called anywhere):

| File | Tests | What is checked |
|---|---|---|
| `lib/text.test.js` | 5 | cleaning matches the server (control and invisible characters, whitespace collapse, trim); length in code points after cleaning, like the server; empty and too-long drafts |
| `hooks/hooks.test.jsx` | 6 | `useMediaQuery` follows the query (false without `matchMedia`); `useCountdown` counts whole seconds down to 0 and is 0 without a deadline; `useOnConnectionLive` fires on every transition to live, the first included, not while staying live, nothing while disabled |
| `features/match-centre/overCompletion.test.js` | 4 | the key changes when an over or innings completes, the cycle changes or the status changes, and not on other balls |
| `api/batch2Api.test.js` | 4 | chat, predictions (incl. `/me` with `cycle`), leaderboard and Ask requests: paths, bodies, params; 429 `retryAfterSeconds` passed through |
| `api/system.test.js` | 2 | `/health` URL derived from the API base (root, not `/api`); the 503 "degraded" body is returned, not thrown |
| `features/chat/chatStore.test.js` | 10 | merge by id, order by time then id, cap of 200; history + live without duplicates; draft kept on failure, cleared on success; error mapping for 422/429/503/network, 429 cooldown from `retryAfterSeconds` (10 s fallback) |
| `features/chat/useChat.test.jsx` | 9 | history on enable; live messages; **re-sync when the connection comes up**; sends the cleaned text; no send during cooldown; retry keeps the draft; unsubscribes on unmount |
| `features/chat/chatComponents.test.jsx` | 10 | counter and too-long state; Enter sends; alert and countdown; "Wait Ns" button; own messages marked; "new messages" button instead of jumping; signed-out prompt with links; admin read-only notice |
| `features/predictions/predictionRules.test.js` | 13 | buckets and points; the prediction window (open, not live, completed, innings break, syncing; an over closes at its first delivery, wides included); **`isOverdue` doesn't flag the over in progress** (bug found and fixed); 409 messages |
| `features/predictions/usePredictions.test.jsx` | 10 | load; submit upserts; **re-fetch 1.5 s after an over completes, and again at 5 s while a finished over is pending**; re-fetch on connection live and on cycle change; duplicate/closed 409s re-fetch |
| `features/predictions/predictionComponents.test.jsx` | 8 | the next three open overs and three buckets as radio buttons; submits the chosen over (0-based) and bucket; an existing pick shown instead of the buckets; **the over you're predicting starting while you choose locks it and moves to the next open over with an explanation** (bug found and fixed; a mutation check showed the test fails without the fix); the server's refusal reason; why predictions are closed; pending, scored and void results; loading, empty and error states |
| `features/leaderboard/leaderboard.test.jsx` | 13 | ranks with ties (`=2`); your row highlighted; where a fan outside the list stands, never an invented rank; the compact view shows at most 10; loading, empty and error states with retry; loads the top 50; refresh after an over completes, when the connection comes up and when the tab becomes visible; the last list kept when a refresh fails |
| `features/ask/ask.test.jsx` | 16 | answer shown verbatim with its facts and kinds; every refusal reason explained; 429 countdown (30 s fallback) and 503 keep the question; example buttons only fill the box; screen-reader announcement; admins can ask; history newest first and reset on a match change |
| `features/admin/admin.test.jsx` | 13 | heartbeat (bowling, idle after 10 s, no data) and age/uptime formatting; notable balls and the AI activity states; **each section fails on its own**; start/resume shows the server's answer; degraded health; **on the real routes: a fan gets 403 and no Admin link, an admin gets the dashboard and the link, a signed-out visitor is sent to log in** |
| `features/match-centre/matchCentreBatch2.test.jsx` | 6 | the assembled match centre on the real routes: **seven tabs below 1024 px; chat in the side column and no Chat tab at 1024 px and up; `/chat` returns to Live there; the chat draft survives tab switches; one WebSocket for the page; the active tab scrolled into view on a deep link** (fails without the fix) |

**Vitest gotcha found in F8:** `beforeEach(() => mock.mockReset())` returns the mock, and Vitest treats a function returned from `beforeEach` as a cleanup and **calls it after each test**, which ran the mock's implementation once more and broke the next assertion in a confusing way. Every `beforeEach` in these tests now has a block body.

**Mutation check (run, then restored):** removing the 150 ms timer fallback from the message batching made 3 `useMatchCentre` tests fail. Disabling the commentary resync on connection made 4 `useCommentary` tests fail.

**Bugs found while building F7, each fixed with a regression test:**
- A follow-up commentary request queued during a request read the cursor from the last render and asked for an older `since`. The cursor is now tracked in the hook as pages arrive.
- **Found in a browser test:** with the socket's first connection blocked for ~10 s, the history loaded at once but the lines for balls bowled before the first open were never fetched (13 lines missing). The hook now fetches from the cursor whenever the connection comes up, the first time included.

**PR #8 review: bugs found by reading the code, each with a regression test that failed before the fix:**
- The server sends `{ type: "error" }` before closing with 4400/4404/1011, and the socket counted that as a healthy connection. A 4400 could therefore loop (reload and reconnect with no delay), and repeated 1011s never backed off. Tests: error note before two 4400s gives one reload and then stops; repeated 1011s back off 1 s, 2 s, 4 s.
- The backoff only reset when a ball arrived, so on an idle match a connection open for an hour reconnected after up to 15 s. Tests: a connection open for 60 s resets the backoff; a 2 s connection does not.
- A reconnect requested while the 4400 reload was running opened a second socket with the rejected `since` (getting a second 4400 and giving up), and could leave a socket open; a leftover resync flag could skip one backoff. Tests: no socket opens during the reload, then exactly one opens with the new `since`; a replaced socket's late close is ignored and the next backoff applies.
- A summary request already in flight when the second innings or a new cycle began cleared the stale flag, so the scorebug could keep the old innings (or never show the result). Tests: late innings-1 and previous-cycle summaries stay stale; a current one clears it.
- Balls queued from the old connection could be applied after a 4400 reload. Test: a queued ball is dropped and no reconnect is triggered.
- The chase line read "need 0 runs from N balls" between the winning ball and the summary refresh. Test: hidden once the target is reached.
- Accessibility: the connection pill's countdown was announced every second, and over toggles pointed `aria-controls` at a missing element while collapsed. Tests: the live region says "Reconnecting" once and then "Live updates on"; `aria-controls` is set only while the list is shown.

### Browser checks (run and observed, 2026-12-26)

Against the **production backend** (Render), from `http://localhost:5173`:
- The dashboard and match centre loaded the live demo match (38/0 after 5.2 overs, cycle 1). The WebSocket connected through Render (`wss://`) and the pill showed "Live updates on". The derived scorecard matched the official totals (batters 30 + 4 plus 4 extras = 38; bowlers' 35 conceded plus 3 leg byes = 38).
- The first request hit the backend mid-restart (uptime 9 s) and showed the error state; "Try again" then loaded the data.
- No new balls arrived while watching (`lastSeq` stayed at 33), so live updates could not be seen on production.

Against a **local backend** (the real `server.js` on an in-memory replica set, simulator on, no real credentials):
- Balls streamed into the scorebug, this-over strip and timeline; the innings change was picked up (summary re-fetched, chase shown) and the SIX ribbon appeared.
- **Missed-ball recovery:** the socket was cut and reconnects blocked for about 10 s while the simulator kept bowling. The client retried after 1.1 s, 2.8 s and 7.4 s (backoff with jitter), with the pill counting down; every retry used `since` equal to the server's seq at the cut (89). After unblocking it reconnected, and the client showed exactly the server's 100 deliveries and the same 100/1 score.
- The first run of that test exposed the background-tab bug (frames not firing, `since` stuck behind); it was fixed and re-run with the result above.
- `online` event → immediate reconnect from the latest seq.
- Signup (validation errors, focus, success), redirect back to the protected `/account`, fan on `/admin` → 403, login, and logout to the home page. The logout check also exposed a bug (logout landed on `/login`), fixed with the `/logout` route.

**Batch 2: commentary against the local backend** (simulator on, no Gemini key, so lines are templates):
- Lines streamed into the feed live, newest first, each next to its ball; template lines had no AI label.
- **Reconnect recovery:** socket cut and reconnects blocked for ~10 s (reconnected after 24 s): newest line shown matched the server, no duplicates.
- **First-connection gap (bug found, then fixed):** socket blocked before its first open for ~10 s: before the fix 13 lines were missing; after the fix all **155** server lines were shown, none missing, none extra, no duplicates.
- Responsive: the Live tab with the feed at 7 widths × 2 themes, **0 px** horizontal overflow; screenshot reviewed at 375 px (light).

**Signed-in pages (review):** `/account` and `/admin` with a long name and email, 7 widths × 2 themes. `/admin` overflowed by 5 px at 320 px once its match list loaded (the truncated title made its grid row too wide); fixed with `min-w-0` and re-checked.

**Responsive sweep:** 7 pages (`/`, match centre Live/Scorecard/Info, `/login`, `/signup`, a 404) × 7 widths (320, 375, 430, 768, 1024, 1280, 1920) × 2 themes = 98 page loads, measuring `scrollWidth − clientWidth`. The first sweep found 17–25 px of overflow at 320 px on every page ("Sign up" in the header was meant to be hidden but its `inline-flex` class won over `hidden`); after the fix all 98 loads have **0 px** of horizontal overflow. Screenshots were also reviewed at 375 px (light) and desktop (both themes).

**Batch 2 walkthrough (2026-12-26), in the desktop app's built-in browser**, against two throwaway local backends (the real server modules on an in-memory replica set, simulator on, test accounts only, nothing committed):

1. **With the test suite's fake AI injected** (no Gemini call): it approves chat unless the text contains a marker, writes number-free commentary lines and picks fact ids for Ask by keyword.
   - **Chat:** a message posted from the UI appeared via the broadcast; a second fan's message (posted over the API) arrived live; a rejected message showed the moderation alert and kept the draft; after 5 messages in 10 s the next send got 429, the alert said "You can send again in 10s", the button read "Wait 10s" (disabled) and the draft was kept.
   - **Predictions:** a pick was saved and listed as Pending; over the API a started over gave 409 "Predictions for this over are closed" and a repeat gave 409 "Prediction already submitted for this over"; when the over finished the pick turned **Scored +10** and the Top 10 showed the fan at rank 1 with no reload.
   - **Ask:** "What is the score?" and "Who is the top scorer so far?" were answered with "Based on 1 match fact"; "Who will win the match?" got "Couldn't answer" with its explanation.
   - **AI commentary:** AI lines appeared for notable balls with the AI label; the admin dashboard showed "8 of 8" recent notable balls with AI lines.
   - **Admin:** a fan opening `/admin` got "Access denied" and `POST /simulate` returned 403; the test admin (created by the harness with a random password) saw every card filled, and Start/resume reported "This server was already simulating the match."; on the match page the admin saw "Admin accounts can't make predictions" and the read-only chat notice.
2. **With no Gemini key** (the real 503 path): posting in chat showed "Chat moderation is unavailable right now…" and kept the draft; Ask showed "Ask the Match is unavailable right now because the AI service isn't responding…" and kept the question.
3. **Reconnection after a server restart with a fresh database:** the page's `since` was ahead of the new server, which closed with 4400. **Bug found:** the client reloaded but reconnected with the old `since`, was refused again and stopped at "Live updates paused". Fixed (see the hook test above) and re-run: the page recovered **on its own in 15 s**, showed the new match from 0.5 overs, and kept receiving balls; the expired session was signed out cleanly and chat showed the sign-in prompt.
4. **Responsive sweep:** every match-centre tab at 320, 375, 430, 768, 1024, 1280 and 1920 px, in both themes, checking for content past the viewport and that the active tab is visible. **No content overflow at any width.** Found and fixed: the active tab was off-screen on phones after a deep link (now scrolled into view). Noted: at 768 px the document measured 15 px wider only while a tab-switch view transition was running (the snapshot overlay includes the scrollbar; no element overflows, the body clips it); it was exaggerated because the browser pane was hidden, which stalls view transitions. At 1024 px and up chat is a 384 px side column and there is no Chat tab; below that, seven tabs.
5. **Accessibility:** an automated check on every match-centre tab (signed out) found no unnamed controls, duplicate ids, heading-level jumps or unlabelled graphics; signed-in forms were checked in the accessibility tree (labelled message box, question box and radio groups).

### Frontend: not yet verified
- Live ball updates against production (the production simulator was idle).
- The deployed frontend on Vercel, including CORS from the Vercel origin and the CSP headers.
- Real devices and Safari/Firefox (checks ran in the desktop app's Chromium-based browser).
- Screen reader testing beyond the automated semantics checks.
- `prefers-reduced-motion` in a real browser (the CSS rules are in place; not emulated).
- **Real Gemini responses** for commentary, chat moderation and Ask: all were tested with a mocked AI only. Calling Gemini uses the owner's quota and needs their go-ahead first.
- Batch 2 on production (production CORS allows only `http://localhost:5173`, and the production simulator looked idle).

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and on pushes to `main`, with no secrets:

| Job | Steps |
|---|---|
| Backend tests (`server/`) | `npm ci`, `npm test` (in-memory MongoDB 7.0.14, binary cached; fake AI; the 6 live Gemini tests skip without `RUN_LIVE_AI_TESTS`/`GEMINI_API_KEY`) |
| Frontend (`client/`) | `npm ci`, `npm test`, `npm run lint`, `npm run build` (with the public production URLs) |

First run: on pull request #12 (`f2fc4fb`) and on the merge into `main` (`3ad366f`); both passed (backend job about 1.5 min, frontend job about 30 s).

## Production checks (2026-12-27, read only unless stated)

Against https://krikbuzz-live-bnul.onrender.com and https://krikbuzz-live-flame-three.vercel.app:

- **Simulator:** every delivery in the database (2,383 at the time) re-checked by a script: seqs contiguous with no duplicates; every `scoreAfter` adds up (runs, wickets, legal balls); over numbers and the legality of wides and no-balls correct; the match summary equals the last ball. Spacing 2.37–2.62 s (average 2.50 s). After a restart the simulator resumed 6 s after startup, in the same playthrough.
- **WebSocket** (`wss://`): a connection with an old `since` replayed the missed balls at once and then received live balls; after 8–10 s offline a reconnect replayed exactly the missed balls; contiguous, no duplicates; commentary messages arrive on the same socket.
- **AI commentary:** AI lines present for notable balls (for example 28 AI and 117 template lines in one playthrough), ordered, no duplicates, nothing pending.
- **Frontend:** the live site updates the scoreboard without reloading and shows "Live updates on" and all seven tabs; deep links load.
- **Access control:** without a token, `POST /simulate`, `/chat`, `/predictions`, `/ask` and `GET /predictions/me` answer 401; a forged `alg: none` admin token answers 401.
- **CORS:** the Vercel origin is allowed on every endpoint the app and the admin dashboard use, including the preflight for the authorised `POST /simulate`.

Not yet run in production: the steps that need an account (admin dashboard, fan predictions, chat, Ask). See the walkthrough checklist.

## Planned test areas

Frontend Batch 3 (polish, code splitting) and deployment checks (Module 11). End-to-end checks run in the desktop app's browser; Playwright was deliberately not added.
