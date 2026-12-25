# Architecture

## Overview

```
 React (Vercel)  ──HTTPS REST (Axios)──▶  Express API  ──Mongoose──▶  MongoDB Atlas
        │                                   (Render)
        └──────── WSS /ws (native) ────────▶  ws server  (same Node process, same port)
                                               │
                                               └──▶ Gemini API (commentary, moderation, Ask the Match)
```

The backend is one Node.js process. Express handles REST requests and the `ws` library handles WebSocket connections on `/ws`. Both share one `http.Server`, so Render only needs to expose one port.

## Backend layers

Every feature uses the same layers:

| Layer | Folder | Responsibility |
|---|---|---|
| Routes | `src/routes` | Map an HTTP method and path to a controller and attach middleware (auth, validation) |
| Controllers | `src/controllers` | Read the request, call a service, send the response. No business rules. |
| Services | `src/services` | Business logic: scoring, predictions, replay, AI calls. Reused by REST and WebSocket code. |
| Models | `src/models` | Mongoose schemas and indexes |
| Serializers | `src/serializers` | Turn documents into API responses, listing exactly which fields are sent |
| Middleware | `src/middleware` | Cross-cutting concerns: errors, auth, rate limits |
| Config | `src/config` | Environment settings and the database connection |

Rule: business logic lives only in services, so the REST API and the WebSocket server never duplicate it.

## Startup sequence (`src/server.js`)

1. `assertRequiredConfig()` stops startup if `MONGODB_URI` or `JWT_SECRET` is missing.
2. `connectDatabase()` connects to Atlas. If the connection fails, the process exits with code 1.
3. `ensureDemoMatch()` creates the permanent `demo` match if it does not exist yet (idempotent).
4. `createApp()` builds the Express app.
5. `http.createServer(app).listen(PORT)` starts accepting requests. The WebSocket server will attach to this same `httpServer`.
6. In the `listen` callback, if `SIMULATOR_ENABLED=true`, `simulationManager.startAutoSimulations()` is called **without being awaited**. Simulator ticks run on timers, so they can never delay HTTP startup.
7. SIGTERM/SIGINT handlers close the HTTP server, then call the manager's `shutdown()` (no new loops can start from then on; each running loop finishes its current save and releases its lease), then close the database connection.

The server only accepts traffic after the database is reachable, because nearly every feature (scores, ball sequence, replay) depends on stored data.

## Error flow

Any code can `throw new ApiError(status, message)`. Express 5 automatically forwards errors thrown in async handlers to `errorHandler`, which returns `{ "error": "..." }` with the right status. Unknown errors become a 500 with a generic message, and the real error is only logged on the server.

## Key decisions

| Decision | Reason |
|---|---|
| Express 5 | Async errors reach the error handler without wrapper functions or try/catch boilerplate |
| `node --env-file` instead of `dotenv` | Built into Node 22, so one less dependency. Render injects env vars directly. |
| `node:test` + `fetch` instead of Jest/Supertest | Built into Node 22, no extra dependencies |
| `app.js` separate from `server.js` | Tests can build the app without a database or open port |
| `bufferCommands: false` in Mongoose | A database outage returns an error immediately instead of hanging requests |
| One transaction per delivery | A ball, its seq and the scoreboard are always saved together or not at all (see below) |
| Scoring engine without database access | Cricket rules can be unit-tested directly and reused by the simulator, WebSocket and AI modules |
| Public `publicId` (e.g. `demo`) separate from `_id` | Routes and WebSocket messages use a readable, permanent ID; Ball documents keep a stable ObjectId reference |
| ES modules (`"type": "module"`) | Same `import` syntax as the React frontend |
| Allowlist serializers for API responses | Only listed fields are sent, so `_id`, `__v`, the Ball's internal `match` reference and any future model field cannot leak |
| Match endpoints are public | Fans can follow a match without logging in. They only read data; writes (predictions, chat) will require a token. |
| Ball history has no limit | The contract asks for every ball after `since`. Trade-off: the response grows with the demo's history (see Module 4 below). |
| Demo match created at startup | `GET /api/matches/demo/balls` works on a fresh database, before the simulator exists |
| Simulator saves balls only through `recordDelivery` | One code path for every delivery: the same validation, transaction and scoring as Module 3 |
| `setTimeout` chain, not `setInterval` | The next tick is scheduled only after the current one has finished, so two saves can never overlap |
| Fenced lease checked inside the delivery transaction | A process that has lost the lease cannot commit, even after a long retry (see below) |
| `SIMULATOR_ENABLED` controls only the automatic start | Local development does not write demo balls by default; the admin endpoint stays available |

## Match data consistency (Module 3)

Recording a delivery changes two documents: a new **Ball** is inserted, and the **Match** scoreboard is updated. Both, together with the sequence number increment, happen in **one MongoDB transaction** in `matchService.recordDelivery`:

```
transaction {
  Match.findOneAndUpdate({ publicId, status: 'live' }, { $inc: { lastSeq: 1 } })   → seq
  Ball.create({ match, seq, cycle, innings, over, ballInOver, ...delivery, totals, scoreAfter })
  match.save()   → innings totals, plus the innings or match transition
}
then (outside the transaction): the caller broadcasts or triggers AI
```

| Problem | How it is handled |
|---|---|
| Two deliveries at the same moment | Both try to update the same Match document first. MongoDB aborts one with a write conflict, and Mongoose retries it with the new `lastSeq`. Deliveries for one match are applied one at a time. |
| Duplicate seq | Prevented by the atomic `$inc`. The unique `{ match, seq }` index rejects anything that slips through. |
| A crash between writes | Impossible to leave half-written data: an aborted transaction undoes the Ball insert, the score change and the `$inc`, so there are no gaps either. |
| Server restart | `lastSeq` is stored in MongoDB, so counting continues from where it stopped. |
| Looping demo | One permanent `demo` match. Each playthrough is a new `cycle`; `lastSeq` is never reset. |

Alternatives considered: separate atomic updates without a transaction (a crash between writes would leave the ball and the score out of step), `max(seq) + 1` (two requests can read the same value at once), and an in-memory counter (lost on restart, not shared between instances).

**Requirement:** transactions need a replica set. All MongoDB Atlas clusters, including the free tier, are replica sets. The tests use `MongoMemoryReplSet`.

## Match REST APIs (Module 4)

```
GET /api/matches             → matchController.getMatches    → matchService.listMatches   → Match.find
GET /api/matches/:id/balls   → matchController.getMatchBalls → matchService.getBallsSince → Ball.find
                                (validateBallHistoryQuery)       (findMatchByPublicId)
                                                                   → matchSerializers
```

- **Replay query:** `Ball.find({ match, seq: { $gt: since } }).sort({ seq: 1 })` is served by the unique `{ match: 1, seq: 1 }` index, for both the filter and the order. Filtering on the internal `match` ObjectId means another match's balls can never be returned.
- **Unbounded history:** the simulator saves one demo ball every 2.5 s (about 34,500 a day), and `since=0` returns all of them. All ball history is kept, because the replay contract promises every stored ball after `since`; storage is monitored instead of pruning balls (see DATABASE.md).
- **Match list cap:** `listMatches` reads the newest 100 matches, then orders them by status in JavaScript (MongoDB cannot sort by a custom status order without an aggregation). This cap applies to the list only, never to ball history.

## Live ball simulator (Module 5)

```
server.js (after listen, if SIMULATOR_ENABLED=true)
  └─ simulationManager.startAutoSimulations()      demo + matches a restart left live
       └─ matchSimulator (one loop per match, setTimeout chain, 2.5 s)
            tick:
              1. acquireLease() if not held          → standby if another process holds it
              2. rebuild strike state from stored balls (after every acquisition)
              3. startMatch(fence) if not live        → next cycle; lastSeq kept
              4. generateDelivery(situation, random)  → pure, weighted outcomes
              5. recordDelivery(delivery, { fence })  → one transaction, see below
              6. onDelivery(result)                   → not awaited; for broadcasts / AI later
POST /api/matches/:id/simulate (admin) → simulationManager.startSimulation(publicId)
```

### Pace
Ticks start 2.5 s apart: the wait after a tick is `max(0, 2500 − tick duration)`. That leaves 0.5 s of headroom inside the "at least one ball every 3 seconds" requirement. One 20-over innings is 120 legal balls × 2.5 s ≈ **5 minutes** (plus about 15 s of wides and no-balls), so a full match takes about **10–11 minutes**. The next cycle starts on the very next tick.

### The fenced lease
The `simulatorleases` collection has one document per simulated match: `{ _id: publicId, ownerId, token, expiresAt }`. All times are MongoDB server time (`$$NOW`).

| Step | How |
|---|---|
| Acquire | One atomic `findOneAndUpdate` (upsert): if `expiresAt <= $$NOW`, set this process as owner, `token + 1`, `expiresAt = $$NOW + 15 s`; otherwise leave the document unchanged. |
| Commit check (the fence) | The **first operation inside** every fenced `recordDelivery` / `startMatch` transaction is a conditional **write** to the lease (same owner, same token, not expired). It also renews `expiresAt`. If nothing matches, `LeaseLostError` aborts the transaction and nothing is written. |
| Release | Conditional on `_id`, `ownerId` **and** `token`: sets `expiresAt = $$NOW`. The document is never deleted, so tokens only increase. A stale process cannot release the current holder's lease. |

**Why the check must be a write inside the transaction.** A check before the transaction leaves a gap: the delivery transaction can retry for up to 120 s, and the lease could change hands meanwhile. A read inside the transaction is not enough either, because a transaction reads an older snapshot. Two writes to the same document cannot both commit: if a takeover commits first, the old holder's write conflicts, its retry sees the new token and aborts; if the old holder's transaction wrote first, the takeover waits until it finishes (verified in `simulatorLease.test.js`).

**What it guarantees:** for a match, only the current lease holder can commit deliveries or start a new cycle. **What it does not guarantee:** that only one loop is running (a standby or stale loop still ticks, it just cannot commit), or continuous balls during a takeover (after a crash, up to the 15 s lease time).

### Restarts and overlapping deploys
- Everything the simulator needs is in MongoDB. After acquiring the lease it reads the current innings' balls and replays them through `rebuildStrikeState`, so it knows who is batting.
- **Graceful stop (deploy):** the old process finishes its save and releases the lease; the new one takes over on its next tick.
- **Crash:** the lease expires 15 s after the last committed ball; a standby process then takes over with a higher token. A transaction in progress at the crash is aborted by MongoDB and never commits.
- **Connection lost during a delivery transaction (known limitation):** data stays consistent (a transaction commits whole or not at all, and the fence still applies), but recording can stall. In local testing, closing the client while a delivery transaction was open left that transaction open on the server, still holding write locks on the match and lease documents. Every following delivery hit a write conflict and was retried until MongoDB removed the abandoned transaction: about 89 s in the slowest observed run. MongoDB aborts transactions older than `transactionLifetimeLimitSeconds` (60 s by default) in a periodic background check, so the delay depends on server settings and timing and has no guaranteed bound. During a stall no ball is saved, writes to the locked lease document wait as well, and a graceful `stop()` waits for the stuck tick (if the platform kills the process first, the lease simply expires). The automated tests simulate database failures deterministically and do not cover this case; see TESTING.md.
- **Local admin:** with the shared Atlas database, `POST /api/matches/demo/simulate` on a laptop starts a local loop. If production holds a valid lease, the local loop only waits. If production is **not** holding it (asleep, stopped or crashed for more than 15 s), the local process **can acquire the expired lease and record demo balls into the shared database** until it stops. Avoid calling the simulate endpoint locally against production data.
