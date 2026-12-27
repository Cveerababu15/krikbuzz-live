# Backend Guide

## Requirements

- Node.js 22.9 or later (needed for `--env-file-if-exists`)
- A MongoDB Atlas cluster and connection string

## Environment variables (`server/.env`)

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | no (default 5000) | HTTP + WebSocket port. Render sets this automatically. |
| `NODE_ENV` | no | `development` / `production` / `test` |
| `MONGODB_URI` | **yes** | Atlas connection string |
| `JWT_SECRET` | **yes** | Secret used to sign login tokens |
| `JWT_EXPIRES_IN` | no (default `7d`) | Token lifetime |
| `CLIENT_ORIGIN` | no | Comma-separated frontend origins allowed by CORS |
| `GEMINI_API_KEY` | no (AI features degrade without it) | Gemini API key. Without it chat and Ask the Match answer `503` and commentary uses templates. |
| `GEMINI_MODEL` | no (default `gemini-3.5-flash-lite`) | Gemini model with structured output; chosen from live tests (see AI_INTEGRATION.md) |
| `GEMINI_THINKING_LEVEL` | no | Optional thinking level, e.g. `minimal` |
| `COMMENTARY_AI_ENABLED` | no (default `true`) | `false` uses template commentary for every ball |
| `SIMULATOR_ENABLED` | no (default off) | Only the exact value `true` starts the demo simulator automatically. Keep it `false` locally; **production must set `true`**. The admin simulate endpoint works either way. |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | only for `create-admin` | Credentials for the admin account the script creates |

`.env` is git-ignored. Only `.env.example` is committed.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Starts the server and restarts it when files change (`node --watch`) |
| `npm start` | Starts the server (used by Render) |
| `npm test` | Runs every `tests/**/*.test.js` file with Node's built-in test runner |
| `npm run create-admin` | Creates the first admin from `ADMIN_*` env vars. Never changes an existing account unless told to (see [Creating the admin](#creating-the-admin)); `-- --check` only reports |

## Files in the foundation module

### `src/config/env.js`
Reads `process.env` once and exports a `config` object. No other file reads `process.env`.
- `assertRequiredConfig()` throws an error naming every missing required variable.
- `parseOriginList()` turns `"a,b"` into `["a","b"]` for CORS.

### `src/config/database.js`
- `connectDatabase(uri)` opens the shared Mongoose connection (10 s server-selection timeout) and logs disconnects and reconnects.
- `disconnectDatabase()` is used during shutdown.
- `isDatabaseConnected()` returns true when `readyState === 1`. Used by `/health`.

### `src/utils/ApiError.js`
An `Error` subclass with `statusCode` and optional `details`. Throw it from any controller or service.

### `src/middleware/errorHandler.js`
- `notFoundHandler` turns an unmatched route into `ApiError(404)`.
- `errorHandler` converts errors into JSON:

| Error | Status |
|---|---|
| `ApiError` | its own `statusCode` |
| invalid JSON body | 400 |
| malformed percent-encoding in a path parameter (`URIError` from the router) | 400 `Invalid URL encoding` |
| body over 100 kb | 413 |
| Mongoose `ValidationError` | 400 with `details` |
| Mongoose `CastError` (bad ObjectId) | 400 |
| Mongo duplicate key (`11000`) | 409 |
| anything else | 500 `Internal server error` (logged, not sent to the client) |

### `src/routes/healthRoutes.js`
- `GET /api/health` (contract endpoint) always returns 200 with exactly `{ "status": "ok" }`.
- `GET /health` (Render health check, not part of the contract) returns 200 `ok` when MongoDB is connected and 503 `degraded` when it is not.

### `src/app.js`
`createApp({ clientOrigins })` adds middleware in this order: CORS, then JSON body parser (100 kb limit), then routers, then the 404 handler, then the error handler. Order matters: the error handler must be registered last.

### `src/server.js`
The entry point: validate config, connect to the database, create the `demo` match if it does not exist (`ensureDemoMatch`), build the app, create the `http.Server`, attach the WebSocket server and the prediction settlement listener, register shutdown handlers, listen, then run the startup tasks (reconcile pending predictions, then automatic simulation). See ARCHITECTURE.md for the exact order.

## Adding a feature module

1. Create a model in `src/models/`.
2. Put the logic in `src/services/`.
3. Write a thin controller in `src/controllers/`.
4. Add routes in `src/routes/` and mount them in `app.js` before `notFoundHandler`.
5. Add tests in `tests/` and update the docs.

## Authentication module (Module 2)

### Request flow

```
POST /api/auth/signup
  authRoutes ─▶ authController.signup
                  ├─ validateSignupBody(req.body)   400 if invalid; keeps only name/email/password
                  ├─ authService.signupFan(...)     bcrypt hash ─▶ User.create(role: 'fan')
                  │                                 409 on duplicate email (unique index)
                  └─ 201 { token, user }

POST /api/auth/login
  authRoutes ─▶ authController.login
                  ├─ validateLoginBody(req.body)    400 if invalid
                  ├─ authService.loginUser(...)     find user (+passwordHash) ─▶ bcrypt.compare
                  │                                 401 "Invalid email or password"
                  └─ 200 { token, user }

Protected route (from later modules)
  requireAuth ─▶ read "Bearer <token>" ─▶ verifyAuthToken ─▶ User.findById(sub) ─▶ req.user
  requireAdmin ─▶ req.user.role === 'admin', otherwise 403
```

### Files

| File | Layer | Responsibility |
|---|---|---|
| `src/models/User.js` | Model | Schema: `name`, `email` (unique, lowercase), `passwordHash` (`select: false`), `role` (`fan`/`admin`, default `fan`), timestamps. `toJSON` outputs `id` and removes `_id`, `__v` and `passwordHash`. |
| `src/validators/authValidators.js` | Validation | `validateSignupBody` and `validateLoginBody` check types and formats, throw `ApiError(400, 'Validation failed', details[])`, and return cleaned values (trimmed, lowercased email). Unknown fields such as `role` are dropped. |
| `src/services/authService.js` | Service | `signupFan`, `loginUser`, `createAuthToken`, `verifyAuthToken`, `createAdminUser` (insert only). The only file that uses bcrypt and jsonwebtoken. |
| `src/services/adminSetupService.js` | Service | `inspectAdminSetup` (read only) and `setupAdmin`: the rules behind `create-admin` (see below). |
| `src/controllers/authController.js` | Controller | `signup` (201) and `login` (200): validate, call the service, send `{ token, user }`. |
| `src/routes/authRoutes.js` | Route | `POST /signup`, `POST /login`, mounted at `/api/auth` in `app.js`. |
| `src/middleware/authMiddleware.js` | Middleware | `requireAuth` (401) and `requireAdmin` (403). |
| `scripts/createAdmin.js` | Script | The only way to create an admin. |

### JWT

- Payload: `{ sub: <userId>, role, iat, exp }`, signed with HS256 using `JWT_SECRET`, and lasting `JWT_EXPIRES_IN` (default `7d`).
- `verifyAuthToken` only accepts `HS256`, which blocks `alg: none` and algorithm-switching attacks. It throws `ApiError(401)` on any failure.
- `requireAuth` does **not** trust the token's `role`. It loads the user from MongoDB on every request, so deleting or demoting a user takes effect immediately. The cost is one indexed `_id` lookup per protected request.
- `verifyAuthToken` will be reused by the WebSocket server to authenticate connections.

### Creating the admin

`npm run create-admin` (`scripts/createAdmin.js`) is the only way to get an admin; there is no HTTP route for it. It reads `MONGODB_URI` and `ADMIN_EMAIL`, plus `ADMIN_PASSWORD` and `ADMIN_NAME` to create an account. `JWT_SECRET` is not needed. Variables set in the terminal take precedence over `server/.env`, which the npm script also loads.

| Command | Effect |
|---|---|
| `npm run admin:check` (same as `create-admin -- --check`) | Read only: names the database and its demo match (playthrough and `lastSeq`, to compare with the live site's `/api/matches`), lists the admins (emails masked) and says whether `ADMIN_EMAIL` is registered, and as what |
| `npm run create-admin` | Creates a new admin (bcrypt hash, `role: "admin"`) if `ADMIN_EMAIL` is not registered and no admin exists yet |
| `npm run create-admin -- --promote-existing` | Makes the **fan** `ADMIN_EMAIL` an admin. Only the role changes: the fan keeps their name and password (`ADMIN_PASSWORD` is not used) |
| `npm run create-admin -- --allow-additional-admin` | Allows a create or promote when another admin already exists |
| `npm run admin:reset-password` | Sets a new password for the **existing admin** `ADMIN_EMAIL`. It first prints the database's demo match and the account's role, refuses a fan or an unknown email, then asks for the new password twice at a hidden prompt (nothing is echoed or logged; `ADMIN_PASSWORD` is ignored). Same length rules as signup, bcrypt cost 10. Never creates or promotes; tokens already issued stay valid until they expire |

Every run first prints its mode and where each setting came from (`this terminal`, `server/.env` or `not set`), never the values. **Windows PowerShell removes the `--` before a flag**, so npm receives the flag itself; the script also honours it that way (`npm_config_check` and friends), so a check can never turn into a create. Use `npm run admin:check` to avoid the issue entirely.

The script never overwrites an account. An email that is already an admin is left unchanged (its password is **not** reset); an existing fan is refused unless `--promote-existing` is given; a second admin is refused unless `--allow-additional-admin` is given. Refusals exit with code 1 and say what to do. Passwords, tokens and the connection string are never printed: the output names the database host and the admin's email only.

After creating the admin, log in on the normal login page (or `POST /api/auth/login`); the response shows `role: "admin"` and the frontend shows the **Admin** link.

**Production:** run the script from a local terminal with the production `MONGODB_URI` typed into a hidden prompt (`Read-Host -AsSecureString` with a plain label such as "Production MONGODB_URI"; the label is printed and saved in PowerShell history, so never put a secret in it), and run `npm run admin:check` first. Check that its demo match matches the live site, so you know it is the database Render uses. `server/.env` also supplies `ADMIN_*` values the terminal didn't set, and a new admin gets whichever `ADMIN_PASSWORD` the `Settings` line reports.

## Matches and scoring module (Module 3)

Module 3 adds no HTTP routes. It provides the models and services that the match APIs (Module 4), the simulator (Module 5) and the WebSocket server (Module 6) will call.

### Files

| File | Layer | Responsibility |
|---|---|---|
| `src/services/scoringEngine.js` | Service (no database) | The cricket rules: `createInningsState`, `calculateDelivery`, `applyDelivery`, `getDeliveryPosition`, `formatOvers`, `calculateRunRate`, `calculateRequiredRunRate`, `calculateTarget`, `isInningsComplete`, `determineResult`. Also exports `EXTRA_TYPES`, `WICKET_KINDS`, `BALLS_PER_OVER` and `MAX_WICKETS`. |
| `src/validators/deliveryValidators.js` | Validation | `validateDelivery(input)` checks the allowed combinations and returns a new object with only `batterRuns`, `extraType`, `extraRuns`, `wicket`, `batter` and `bowler`. Anything else in the input is dropped. An unknown `extraType` gives 400; the lookup uses `Object.hasOwn`, so inherited keys such as `toString` are rejected too. |
| `src/models/Match.js` | Model | Match identity (`publicId`), the scoreboard, `cycle` and `lastSeq` |
| `src/models/Ball.js` | Model | One document per delivery, with a unique `{ match, seq }` index |
| `src/services/matchService.js` | Service | `createMatch`, `findMatchByPublicId`, `ensureDemoMatch`, `startMatch`, `recordDelivery` |

### Supported deliveries

| `extraType` | `batterRuns` | `extraRuns` (default) | Legal | Runs added | Extras counter | Wickets allowed |
|---|---|---|---|---|---|---|
| `none` | 0–6 | 0 | yes | `batterRuns` | none | all five kinds |
| `wide` | 0 | 1–5 (1) | no | `extraRuns` | `wides += extraRuns` | `stumped`, `runOut` |
| `noBall` | 0–6 | exactly 1 (1) | no | `1 + batterRuns` | `noBalls += 1` | `runOut` |
| `bye` | 0 | 1–4 (1) | yes | `extraRuns` | `byes += extraRuns` | `runOut` |
| `legBye` | 0 | 1–4 (1) | yes | `extraRuns` | `legByes += extraRuns` | `runOut` |

These rules mean that `runs = sum of batterRuns + wides + noBalls + byes + legByes` always holds.

**Not supported** (rejected with 400, or simply not modelled): byes or leg-byes off a no-ball, penalty runs, byes or leg-byes above 4, free hits, dead balls, short runs, retirements, the dismissals `hitWicket`, `obstructingTheField`, `handledTheBall` and `timedOut`, strike rotation, individual batting and bowling figures, DLS and super overs.

### `matchService` functions

| Function | What it does | Errors |
|---|---|---|
| `createMatch({ publicId?, teamA, teamB, oversPerInnings? })` | Creates a scheduled match. Generates `m-<8 hex characters>` if no `publicId` is given. | 400 (schema validation), 409 `Match ID already exists` |
| `findMatchByPublicId(publicId, session?)` | Trims and lowercases the ID, then looks it up. A non-string ID is treated as not found. | 404 `Match not found` |
| `ensureDemoMatch(settings?)` | Creates the `demo` match if it doesn't exist. Safe to call concurrently, and never changes an existing demo. | none |
| `startMatch(publicId)` | `scheduled` → `live` with innings 1. `completed` → next cycle (`cycle + 1`, fresh innings 1, `result` cleared, **`lastSeq` kept**). Runs in a transaction. | 404, 409 `Match is already live` |
| `recordDelivery(publicId, delivery)` | Validates the delivery, then in **one transaction** reserves the seq, inserts the Ball and updates the scoreboard and any innings or match transition. Returns `{ ball, match, overCompleted, inningsCompleted, matchCompleted }`. | 400 `Invalid delivery`, 404, 409 `Match is not live` |

### Innings transitions (inside the delivery transaction)

| When | Result |
|---|---|
| Innings 1 ends (10 wickets, or `legalBalls === oversPerInnings × 6`) | `innings[0].isComplete = true`; innings 2 is added with the teams swapped; `currentInnings = 2`; the status stays `live`; `inningsCompleted: true` |
| First ball of innings 2 | `innings: 2`, `over: 0`, `ballInOver: 1`, next `seq` |
| Innings 2 reaches the target (`runs >= innings[0].runs + 1`) | Completed: `"<chasing team> won by N wicket(s)"` with N = `10 − wickets` (at least 1). Checked before all out, so a run out on the winning ball still counts as a win. |
| Innings 2 all out, or overs used up, short of the target | Completed: `"<team batting first> won by N run(s)"`, or `"Match tied"` if the scores are level |
| Any delivery after completion | 409 `Match is not live` |

### Rules for code that calls `recordDelivery` and `startMatch`

- Transaction callbacks can run more than once (MongoDB retries them after a write conflict). WebSocket broadcasts, Gemini calls and any other side effects must happen **after** the returned promise resolves, never inside the transaction.
- Use the returned `ball` and `match`, which reflect the committed data.

## Match REST APIs (Module 4)

Two public, read-only endpoints. Full request and response examples are in `API_DOCUMENTATION.md`.

### Files

| File | Layer | Responsibility |
|---|---|---|
| `src/routes/matchRoutes.js` | Route | `GET /` → `getMatches`, `GET /:id/balls` → `getMatchBalls`. Mounted at `/api/matches` in `app.js`. No auth middleware. |
| `src/controllers/matchController.js` | Controller | Validates the query, calls the service, sends `{ matches }` or `{ balls, nextSince, hasMore }` with status 200 |
| `src/validators/matchValidators.js` | Validation | `validateBallPageQuery(query)` → `{ since, limit }` for `/balls`: `since` defaults to 0 and must be a single string of digits that is a safe integer; `limit` defaults to 500 and must be a single string of digits from 1 to 500. Both problems are listed together, with 400, before any database query runs. `validateBallHistoryQuery(query)` → `{ since }` stays for the WebSocket and commentary validators. |
| `src/services/matchService.js` | Service | `listMatches()` and `getBallPage(publicId, since, limit)`, which reuses `getBallsAfter(match, since, limit + 1)`, the same indexed query as the WebSocket replay |
| `src/serializers/matchSerializers.js` | Serializer | `toMatchResponse(match)` and `toBallResponse(ball, matchId)`: explicit allowlists of the fields sent to clients |

### Request flow

```
GET /api/matches
  matchRouter → getMatches
    → listMatches()
        Match.find().sort({ createdAt: -1 }).limit(100).lean()
        stable sort by status: live, scheduled, completed
        map(toMatchResponse)
  ← 200 { matches: [...] }

GET /api/matches/:id/balls?since=N&limit=L
  matchRouter → getMatchBalls
    → validateBallPageQuery(req.query)          400 if since or limit is invalid (both listed)
    → getBallPage(req.params.id, since, limit)
        findMatchByPublicId(id)                  404 if unknown (Module 3 function, reused)
        getBallsAfter(match, since, limit + 1)
          Ball.find({ match: match._id, seq: { $gt: since } }).sort({ seq: 1 }).limit(limit + 1).lean()
          map(toBallResponse(ball, match.publicId))
        balls = first `limit`; nextSince = last seq (or since); hasMore = more than `limit` were read
  ← 200 { balls: [...], nextSince, hasMore }
```

Errors are thrown, not caught: Express 5 forwards them to `errorHandler`, which returns 400/404 for `ApiError` and 500 `Internal server error` for anything else, such as a lost database connection.

### Serializers

- `toMatchResponse` sends `id` (the `publicId`), the teams, status, cycle, innings and `lastSeq`. It adds values calculated by the scoring engine: `overs` (`formatOvers`), `runRate` (`calculateRunRate`), `target` (`calculateTarget`, once innings 2 exists) and `requiredRunRate` (`calculateRequiredRunRate`, only while innings 2 is live).
- `toBallResponse` sends the ball fields plus `matchId`. The internal `match` ObjectId, `_id` and `__v` are never sent. The WebSocket module will reuse it, so a replayed ball and a live ball have the same shape.
- Not sent for matches: `_id`, `__v`, `publicId` (sent as `id`), `createdAt` and `updatedAt`.

### Demo match at startup

`server.js` calls `ensureDemoMatch()` right after `connectDatabase()`. It is an upsert with `$setOnInsert`, so it creates `demo` (Mumbai Mavericks vs Chennai Chargers, 20 overs, `scheduled`) only if it is missing and never changes an existing one. Running it on every restart is safe.

## Live ball simulator (Module 5)

### Files

| File | Responsibility |
|---|---|
| `src/simulator/deliveryGenerator.js` | Pure. Weighted outcome tables per phase, a chase-pressure adjustment, `generateDelivery(situation, random)`, `createSeededRandom(seed)` for tests and `nextDelay(intervalMs, elapsedMs)` |
| `src/simulator/strikeState.js` | Pure. `completedRuns(ball)`, `applyBallToStrikeState(state, ball)`, `rebuildStrikeState(balls)` |
| `src/simulator/players.js` | Fictional 11-player squads for the two demo teams (generic names for other teams) and the five-bowler rotation |
| `src/simulator/matchSimulator.js` | One loop for one match: `createMatchSimulator({ publicId, ownerId, intervalMs, loop, random, onDelivery, logger })` → `{ start, stop, tick, isRunning }` |
| `src/simulator/simulationManager.js` | One loop per match per process: `startSimulation`, `startAutoSimulations`, `stopAllSimulations` (stops every loop; the manager stays usable), `shutdown` (permanent: blocks new loops, then stops all), `isSimulating`. Exports the server's instance, `simulationManager`, which publishes every committed delivery to `deliveryEvents` (Module 6). |
| `src/models/SimulatorLease.js` | `{ _id: publicId, ownerId, token, expiresAt }` |
| `src/services/simulatorLeaseService.js` | `acquireLease`, `releaseLease` (conditional on owner and token), `assertLeaseInTransaction`, `LeaseLostError`, `createOwnerId` |

Changes to existing files: `recordDelivery(publicId, delivery, { fence })` and `startMatch(publicId, { fence })` take an optional fence (no fence = exactly the old behaviour); `matchService` gains `findBallsOfCurrentInnings` and `listLiveMatchIds`; `matchController.simulateMatch` and the admin route; `server.js` start and shutdown; `SIMULATOR_ENABLED` in `env.js`.

### One tick

1. If this loop holds no lease, try `acquireLease`. If another process holds it, log once ("waiting") and try again next tick.
2. After acquiring, rebuild the strike state from the current innings' stored balls (retried each tick until it succeeds).
3. If the match is `scheduled` or `completed`, call `startMatch(publicId, { fence })`. A non-looping match that has already completed once stops here instead.
4. Build the situation (score, legal balls, target, striker, bowler) and call `generateDelivery`.
5. `recordDelivery(publicId, delivery, { fence })`. The simulator never writes scores itself.
6. Update the strike state from the saved ball, then call `onDelivery(result)` without awaiting it.

Errors: `LeaseLostError` → standby; a 409 (someone else started the match) → ignored; anything else (e.g. database down) → logged once, then retried every tick, with one "recovered" line when saves work again.

### Delivery generation

Odds per phase (powerplay = first 30% of the overs, death = last 25%; for 20 overs: 1–6, 7–15, 16–20):

| Outcome | Powerplay | Middle | Death |
|---|---|---|---|
| Dot | 36 | 34 | 28 |
| 1 / 2 / 3 runs | 30 / 6 / 1 | 38 / 8 / 1 | 30 / 9 / 1 |
| 4 / 6 | 14 / 3 | 8 / 3 | 12 / 8 |
| Wicket | 4 | 3.5 | 6 |
| Wide / no-ball | 3.5 / 0.7 | 2.5 / 0.5 | 3 / 0.8 |
| Bye / leg-bye | 0.6 / 1.2 | 0.6 / 1 | 0.6 / 1.6 |

In the second innings, if the required rate is more than 2 runs an over above the current rate, dots and singles become less likely and 4s, 6s and wickets more likely.

Details, all within Module 3's validation rules: wicket kinds caught 55% / bowled 20% / lbw 15% / run out 7% / stumped 3%, always with **0 completed runs** and the striker out; wides 1 (90%), 2 or 5 (5% each), with a 2% chance of a stumping off a 1-run wide; no-balls 1 + 0, 1, 2, 4 or 6 bat runs; byes and leg-byes 1, 2 or 4.

### Strike rotation

| Delivery | Runs that change strike |
|---|---|
| Normal ball | `batterRuns` |
| Wide | `extraRuns − 1` (the penalty is not run) |
| No-ball | `batterRuns` (the penalty is not run) |
| Bye / leg-bye | `extraRuns` |

Odd completed runs swap strike; a legal ball that completes an over swaps again. After a wicket the next batter in the order (`battingOrder[wickets + 1]`) comes in on strike. Bowlers rotate `bowlers[over % 5]`: never two overs in a row, 4 overs each in 20.

### Configuration and the admin endpoint

- `SIMULATOR_ENABLED=true` → `demo` (and any match a restart left live) starts automatically after the server is listening.
- `POST /api/matches/:id/simulate` (admin) works whatever the setting. A local admin using the shared Atlas database can acquire an **expired** lease (production asleep, stopped or crashed) and record demo balls there; while production holds a valid lease, the local loop only waits.

## WebSocket and live broadcasting (Module 6)

### Files

| File | Responsibility |
|---|---|
| `src/events/deliveryEvents.js` | `createDeliveryEvents({ logger })` → `{ onDelivery(name, listener), publishDelivery(result), drain(timeoutMs) }`, plus the server's instance `deliveryEvents`. Builds `{ matchId, matchObjectId, ball, overCompleted, inningsCompleted, matchCompleted }` and runs each listener in its own promise chain. |
| `src/websocket/webSocketServer.js` | `attachWebSocketServer(httpServer, { deliveryEvents, heartbeatIntervalMs, subscriptionOptions, logger })` → `{ close(timeoutMs), subscriberCount(matchId) }`. Upgrades on `/ws`, validation and close codes, the subscribers of each match, the `"websocket"` broadcast listener, heartbeat. |
| `src/websocket/matchSubscription.js` | `createMatchSubscription({ socket, match, since, ... })` → `{ start, onLiveBall, close }`: catch up from MongoDB in pages, buffer, go live, drop duplicates, fill gaps, disconnect slow clients |

Changes to existing files: `matchService.getBallsAfter(match, since, limit)`; `matchValidators.validateSubscriptionQuery(searchParams)`; the singleton manager in `simulationManager.js` gets `onDelivery: deliveryEvents.publishDelivery`; `ws` added to `package.json`.

### One connection

1. `upgrade` on `/ws` → `handleUpgrade`; any other path gets HTTP 404.
2. `validateSubscriptionQuery` (matchId once and valid; since digits only, once) → 4400 on failure.
3. `findMatchByPublicId` → 4404. `since > match.lastSeq` → 4400.
4. Create the subscription and **register it for live balls**, then `start()`: read pages of 500 from `getBallsAfter`, send each ball whose seq is `lastSentSeq + 1`, wait until the page has been written to the network, repeat until a page is short.
5. Flush the buffer synchronously and go live. From then on `broadcast` calls `onLiveBall` for every new committed ball of that match.

Limits (defaults, overridable in tests through `subscriptionOptions`): page 500 balls, buffer 1,000 balls, 1 MB unsent per client; heartbeat 30 s.

## Predictions and leaderboard (Module 7)

### Files

| File | Responsibility |
|---|---|
| `src/models/Prediction.js` | Schema, unique `{ match, cycle, innings, over, user }`, `{ match, status }` |
| `src/services/predictionScoring.js` | Pure: `PREDICTION_BUCKETS`, `POINTS`, `bucketForRuns(runs)`, `pointsFor(predicted, actual)` |
| `src/services/predictionService.js` | `createPrediction` (locking transaction), `settlePendingPredictions(matchObjectId)`, `reconcilePendingPredictions({ logger })`, `startPredictionSettlement(deliveryEvents)`, `getLeaderboard(publicId, limit)` |
| `src/validators/predictionValidators.js` | `validatePredictionBody` (innings, over, bucket; everything else dropped), `validateLeaderboardQuery` (limit 1–100, default 50) |
| `src/serializers/predictionSerializers.js` | `toPredictionResponse`, `toLeaderboardEntry` (name only, never email) |
| `src/controllers/predictionController.js` | `submitPrediction`, `getMatchLeaderboard` |
| `src/startupTasks.js` | `runStartupTasks({ reconcile, startSimulation, logger, retryAttempts, retryDelayMs })` → `{ done, cancel }` |
| `src/models/OverGate.js` | One gate per `(match, cycle, innings, over)`: `status` (`open` / `started` / `closed`), `predictions`, `startedAtSeq`; unique key and 24 h TTL |
| `src/services/overGateService.js` | `assertOverOpen`, `registerPrediction` (prediction side); `markOverStarted`, `closeRemainingOvers` (delivery side); `isGateDuplicateKey`, `retryOnGateConflict` |

Changes to existing files: `recordDelivery` writes over gates (first legal-ball slot of an over; early innings end) and retries on a gate duplicate key; a `{ match, cycle, innings, over }` index on `Ball`; `requireFan` in `authMiddleware.js` (new export; the existing middleware is unchanged); two routes in `matchRoutes.js`; `server.js` wiring.

### Creating a prediction (`createPrediction`)

One transaction:
1. `findMatchByPublicId` (404) → must be `live` (409) → `over < oversPerInnings` (400) → `innings === currentInnings` (409).
2. Read the last ball (`seq = lastSeq`). The over has started if that ball is in the same cycle and in a later innings, or in the same innings with `over >=` the target → 409 "Predictions for this over are closed".
3. `assertOverOpen`: a gate that exists and is not `open` → 409.
4. `Prediction.create(...)`. A duplicate → `11000` on the prediction index → 409 (not retried).
5. `registerPrediction`: upsert the gate with `$inc: { predictions: 1 }`, the shared write that makes the over's first delivery conflict with this transaction.

Throwing an `ApiError` inside the transaction aborts it without a retry; a write conflict is retried by `mongoose.connection.transaction()` from step 1; a duplicate key on the **gate's** index (two transactions creating the same gate) retries the whole transaction up to 3 times (`retryOnGateConflict`).

### Over gates in `recordDelivery`

- Right after `reserveNextSeq`: if the delivery's position is `ballInOver === 1`, `markOverStarted` upserts the gate with an update pipeline: `status: "started"` and `startedAtSeq: $ifNull(startedAtSeq, seq)`, so an open gate gets the first delivery's seq and later slot-1 deliveries (extras before the first legal ball, then the first legal ball) keep it.
- After the scoreboard update: if `inningsCompleted`, `closeRemainingOvers` upserts `status: "closed"` for overs `ball.over + 1` to `oversPerInnings - 1` in one `bulkWrite` (nothing when the innings used all its overs).
- The whole transaction is wrapped in `retryOnGateConflict`, so a gate duplicate key never fails a simulator tick.

### Settling (`settlePendingPredictions`)

Read the match and its last ball, group pending predictions by `(cycle, innings, over)`, and for each over that can no longer change: sum its balls' `totalRuns`, then `void` (no balls) or `scored` per bucket, always filtering on `status: "pending"`. Called by the `"predictions"` delivery listener after `overCompleted || inningsCompleted`, and by `reconcilePendingPredictions` at startup.

### Startup tasks

`runStartupTasks` runs in the `listen` callback: reconciliation first, then `startAutomaticSimulation`. If reconciliation throws or any match fails, it is logged, retried up to 3 times 10 s apart (`unref`'d timer), and the simulation still starts. `cancel()` (called at shutdown) stops retries and, if reconciliation is still running, stops the simulation from starting.

## Fan chat and AI moderation (Module 8)

### Files

| File | Responsibility |
|---|---|
| `src/models/ChatMessage.js` | Approved messages; index `{ match, createdAt: -1, _id: -1 }` |
| `src/models/RateLimit.js` | One document per scope and user; TTL on `expiresAt` |
| `src/services/rateLimitService.js` | `consumeRateLimit(rule, userId)` → `{ allowed, retryAfterSeconds }` (one atomic pipeline upsert); `assertWithinRateLimit` throws 429; `CHAT_RATE_LIMIT` (5 / 10 s), `ASK_RATE_LIMIT` (3 / 30 s) |
| `src/services/moderationService.js` | `containsBlockedWord(text)`; `createModerator({ ai })` → `moderate(text)` → `{ verdict: allowed / rejected / unavailable, category, source }` |
| `src/services/chatService.js` | `postChatMessage({ user, publicId, text, moderator, liveMessages })`, `getChatHistory(publicId, limit)` |
| `src/validators/chatValidators.js` | `validateChatBody` (only `text`; cleaned; 1–280), `validateChatHistoryQuery` (limit 1–100) |
| `src/serializers/chatSerializers.js` | `toChatMessageResponse`: id, matchId, user `{ id, name }`, text, createdAt |
| `src/controllers/chatController.js` | `sendChatMessage`, `getMatchChat` (AI client and live messages from `req.app.locals`) |
| `src/events/eventChannel.js` | `createEventChannel({ label, logger })` → `{ on, publish, drain }`; `deliveryEvents` is now built on it |
| `src/events/liveMessages.js` | `createLiveMessages()` and the server's `liveMessages` instance (chat and commentary for WebSocket clients) |
| `src/ai/geminiClient.js` | `createGeminiClient({ apiKey, model, thinkingLevel, fetchImpl })` → `{ available, generateJson(...) }`; `AiError` with `kind` |

Changes to existing files:
- `app.js`: `createApp({ clientOrigins, ai, liveMessages })` stores both in `app.locals`; without `ai`, an unconfigured client (AI features answer `503`).
- `matchRoutes.js`: the four new routes.
- `errorHandler.js`: an `ApiError` with `retryAfterSeconds` adds it to the body and sends a `Retry-After` header.
- `webSocketServer.js`: optional `liveMessages`; `broadcastMessage` calls each subscription's `sendMessage`.
- `matchSubscription.js`: `sendMessage(message)` (no seq logic; slow-client limit).
- `env.js` and `.env.example`: the AI settings.

### Sending a message
1. `requireAuth` → `requireFan` → `validateChatBody`.
2. `findMatchByPublicId` (404) → `assertWithinRateLimit(CHAT_RATE_LIMIT)` (429).
3. `moderate(text)`: blocklist, then the AI (`422` rejected, `503` unavailable).
4. `ChatMessage.create` with `req.user._id` and `req.user.name` → `liveMessages.publish({ matchId, message: { type: "chat", ... } })` → 201.

## AI commentary and Ask the Match (Module 9)

### Files

| File | Responsibility |
|---|---|
| `src/models/Commentary.js` | Unique `{ match, seq }`; `{ match, status, claimedAt }` |
| `src/services/commentaryTemplates.js` | Pure: `isNotableDelivery(event)`, `describeOutcome(ball)`, `templateLine(event)` |
| `src/services/commentaryStore.js` | `claimBall`, `finishBall` (pending → ready, true only if this call did it), `resolveWithTemplate` (any state → ready), `toCommentaryMessage` |
| `src/services/commentaryService.js` | `createCommentaryService({ ai, liveMessages, aiEnabled, ... })` → `{ handleDelivery, shutdown, drain }`: the live path, AI queue, circuit breaker, one retry; `acceptAiLine` |
| `src/services/commentaryRecovery.js` | `reconcileMatchCommentary`, `reconcileAllCommentary` (startup), `createCommentarySweeper({ listMatchIds, liveMessages })` (runtime) |
| `src/services/commentaryFeed.js` | `getCommentaryPage(publicId, { since, limit })` |
| `src/services/matchFacts.js` | Pure: `checkHistoryComplete(match, balls)`, `buildMatchFacts(match, balls)` |
| `src/services/askService.js` | `ANSWER_TYPES`, `constructAnswer(selection, facts, question)`, `askMatchQuestion(...)` |
| `src/validators/commentaryValidators.js`, `src/validators/askValidators.js` | Query and body validation |
| `src/controllers/aiController.js` | `askMatch`, `getMatchCommentary` |

Changes to existing files:
- `deliveryEvents.js`: events also carry a `match` summary (teams, batting/bowling side, overs, target, result) from `toMatchSummary` in `matchSerializers.js`.
- `matchSimulator.js`: `hasLease()`.
- `simulationManager.js`: `leasedMatchIds()`.
- `server.js`: wiring, startup reconciliation, shutdown order.

The scoring engine, `recordDelivery` and the delivery validator are unchanged.

### One committed ball
1. `handleDelivery(event)`: `claimBall` (duplicate key → stop).
2. Ordinary ball (or AI off) → `finishBall` with `templateLine` → publish if it wrote.
3. Notable ball → queue. The worker calls the AI (4 s), checks the line with `acceptAiLine`, and finishes with the AI line or the template.
4. A database error → `scheduleRetry` (1 s, `resolveWithTemplate`). If that fails too, the sweeper finishes the ball after 20 s.

### One question
`askMatchQuestion` → 404 → 429 → count and load the current cycle's balls (refuse above 1,000) → `checkHistoryComplete` (refuse) → `buildMatchFacts` → AI `{ answerType, factIds }` (503 if unavailable) → `constructAnswer`.
