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
| `GEMINI_API_KEY` | from AI module | Gemini API key |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | only for `create-admin` | Credentials for the admin account the script creates |

`.env` is git-ignored. Only `.env.example` is committed.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Starts the server and restarts it when files change (`node --watch`) |
| `npm start` | Starts the server (used by Render) |
| `npm test` | Runs every `tests/**/*.test.js` file with Node's built-in test runner |
| `npm run create-admin` | Creates the admin from `ADMIN_*` env vars, or promotes an existing account to admin |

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
The entry point: validate config, connect to the database, create the `demo` match if it does not exist (`ensureDemoMatch`), build the app, create the `http.Server`, listen, and handle shutdown signals.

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
| `src/services/authService.js` | Service | `signupFan`, `loginUser`, `createAuthToken`, `verifyAuthToken`, `createOrPromoteAdmin`. The only file that uses bcrypt and jsonwebtoken. |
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

1. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (and optionally `ADMIN_NAME`) in `server/.env`.
2. Run `npm run create-admin`.
3. Log in through `POST /api/auth/login` as usual. The response shows `role: "admin"`.

Running the script again with the same email resets that account's password and keeps it as admin.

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
| `src/controllers/matchController.js` | Controller | Validates the query, calls the service, sends `{ matches }` or `{ balls }` with status 200 |
| `src/validators/matchValidators.js` | Validation | `validateBallHistoryQuery(query)` → `{ since }`. Omitted gives 0; anything but a single string of digits that is a safe integer (at most `Number.MAX_SAFE_INTEGER`) gives 400, before any database query runs. |
| `src/services/matchService.js` | Service | Adds `listMatches()` and `getBallsSince(publicId, since)` |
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

GET /api/matches/:id/balls?since=N
  matchRouter → getMatchBalls
    → validateBallHistoryQuery(req.query)       400 if since is invalid
    → getBallsSince(req.params.id, since)
        findMatchByPublicId(id)                  404 if unknown (Module 3 function, reused)
        Ball.find({ match: match._id, seq: { $gt: since } }).sort({ seq: 1 }).lean()
        map(toBallResponse(ball, match.publicId))
  ← 200 { balls: [...] }
```

Errors are thrown, not caught: Express 5 forwards them to `errorHandler`, which returns 400/404 for `ApiError` and 500 `Internal server error` for anything else, such as a lost database connection.

### Serializers

- `toMatchResponse` sends `id` (the `publicId`), the teams, status, cycle, innings and `lastSeq`. It adds values calculated by the scoring engine: `overs` (`formatOvers`), `runRate` (`calculateRunRate`), `target` (`calculateTarget`, once innings 2 exists) and `requiredRunRate` (`calculateRequiredRunRate`, only while innings 2 is live).
- `toBallResponse` sends the ball fields plus `matchId`. The internal `match` ObjectId, `_id` and `__v` are never sent. The WebSocket module will reuse it, so a replayed ball and a live ball have the same shape.
- Not sent for matches: `_id`, `__v`, `publicId` (sent as `id`), `createdAt` and `updatedAt`.

### Demo match at startup

`server.js` calls `ensureDemoMatch()` right after `connectDatabase()`. It is an upsert with `$setOnInsert`, so it creates `demo` (Mumbai Mavericks vs Chennai Chargers, 20 overs, `scheduled`) only if it is missing and never changes an existing one. Running it on every restart is safe.
