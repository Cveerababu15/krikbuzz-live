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

## Data model overview

Nine MongoDB collections (Mongoose models in `server/src/models/`). Full fields and indexes: [DATABASE.md](DATABASE.md).

```
User ──< Prediction >── Match ──< Ball            (Ball: unique {match, seq}, append-only)
 │                       │  ├──< Commentary       (one line per ball: unique {match, seq})
 └──< ChatMessage >──────┘  ├──< OverGate          (one per over: unique {match, cycle, innings, over})
                            └─── SimulatorLease    (one per match, keyed by its public id)
RateLimit (one document per user and action, expires with a TTL)
```

| Collection | Purpose | Key relationships and design choices |
|---|---|---|
| `User` | Accounts | `role` is `fan` or `admin`; bcrypt `passwordHash` never returned; the role is read from here on every authenticated request |
| `Match` | The scoreboard | Teams, status, current `cycle` (playthrough) and innings, per-innings totals and extras, and `lastSeq`; updated in the same transaction as each ball |
| `Ball` | Every delivery | Belongs to a match; **ordered by `{match, seq}`** (unique, so a seq can never be written twice). Carries its `cycle`, innings, over and the score after it. Clients replay from any `seq` |
| `Prediction` | A fan's call for one over | Belongs to a **user, match, cycle, innings and over** (unique, so one prediction per fan per over); scored once the over ends |
| `OverGate` | Prediction locking | One per over; the first delivery of an over closes its gate inside the delivery transaction, so a prediction can never land after the over has started. Expires after 24 h |
| `ChatMessage` | Fan chat | Belongs to a **match and a user** (the name is copied for display); stored only after moderation |
| `Commentary` | One line per ball | Associated with a **match and ball `seq`** (unique); records whether the line is AI or template, and lets missing lines be recovered |
| `RateLimit` | Sliding-window limits | Per user and action (chat, Ask); removed automatically by a TTL index |
| `SimulatorLease` | Simulator ownership | One per match: owner, fencing token and expiry. Every delivery transaction proves the lease is still held, so two instances can never both bowl |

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
4. `createApp()` builds the Express app, and `http.createServer(app)` the HTTP server.
5. **Delivery listeners are registered before anything can bowl a ball:** `attachWebSocketServer(httpServer, { deliveryEvents, liveMessages })` (upgrade handler on `/ws`, heartbeat, the `"websocket"` ball listener and a live-message listener), then `startPredictionSettlement(deliveryEvents)` (the `"predictions"` listener), then the commentary service's `"commentary"` listener. The singleton simulation manager already publishes to `deliveryEvents`, but nothing simulates yet. The Gemini client is created from the environment and passed to `createApp` (chat moderation, Ask the Match) and to the commentary service.
6. Shutdown handlers are registered, then `httpServer.listen(PORT)` starts accepting requests.
7. In the `listen` callback, `runStartupTasks()` runs **without being awaited**: first `reconcilePendingPredictions()` settles predictions whose settlement was missed, then `reconcileAllCommentary()` writes template lines for balls a previous process left without commentary, then (if `SIMULATOR_ENABLED=true`) `simulationManager.startAutoSimulations()`. A failed reconciliation is logged and retried in the background (3 times, 10 s apart) and never stops the simulation from starting. The commentary sweeper starts too (it only works on matches whose lease this process holds).

**Shutdown** (SIGTERM/SIGINT, once): close the HTTP server → `webSocketServer.close()` (every client gets `1001`; stragglers are cut off after 1 s) → cancel reconciliation retries → stop the commentary sweeper → `commentary.shutdown()` (cancels retry timers, drops queued AI jobs) → `simulationManager.shutdown()` (no new loops; each running loop finishes its current save and releases its lease) → `deliveryEvents.drain(5000)` (lets a running settlement or commentary write finish) → `commentary.drain(5000)` (the AI job in progress) → `liveMessages.drain(5000)` → close the database connection. Commentary left unfinished is reconciled by the next process.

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
| Match endpoints are public | Fans can follow a match (REST, WebSocket, leaderboard) without logging in. Writes require a token: predictions need a fan token. |
| Ball history is paged by `seq` (at most 500 per request) | One request can never load the whole history into memory; clients follow `nextSince` while `hasMore` is true (see Module 4 below). Pre-B1 behaviour (no longer current): one unbounded request; changed before deployment (B1). |
| Demo match created at startup | `GET /api/matches/demo/balls` works on a fresh database, before the simulator exists |
| Simulator saves balls only through `recordDelivery` | One code path for every delivery: the same validation, transaction and scoring as Module 3 |
| `setTimeout` chain, not `setInterval` | The next tick is scheduled only after the current one has finished, so two saves can never overlap |
| Fenced lease checked inside the delivery transaction | A process that has lost the lease cannot commit, even after a long retry (see below) |
| `SIMULATOR_ENABLED` controls only the automatic start | Local development does not write demo balls by default; the admin endpoint stays available |
| Committed deliveries go through `deliveryEvents`, not straight to sockets | The simulator knows nothing about WebSocket clients; broadcast and prediction settlement are independent listeners |
| Each listener runs in its own promise chain | A throwing or rejecting listener is logged; it cannot stop other listeners, cause an unhandled rejection or affect a commit |
| WebSocket: subscribe first, then replay from MongoDB | No ball committed during the replay can be missed; seq numbers remove duplicates (see Module 6) |
| Over gates for predictions | Strict locking (a prediction can never commit after the first ball of its over) without making predictions contend with every ball (see Module 7) |
| Settlement is idempotent and reconciled at startup | A missed settlement (crash, last over of a match) is caught up without double scoring |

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
GET /api/matches/:id/balls   → matchController.getMatchBalls → matchService.getBallPage → getBallsAfter → Ball.find
                                (validateBallPageQuery)          (findMatchByPublicId)     (limit + 1)
                                                                   → matchSerializers
```

- **Replay query:** `Ball.find({ match, seq: { $gt: since } }).sort({ seq: 1 }).limit(limit + 1)` (`getBallsAfter`, shared with the WebSocket replay) is served by the unique `{ match: 1, seq: 1 }` index, for both the filter and the order. The plan is `LIMIT > FETCH > IXSCAN` with no SORT stage, so MongoDB reads at most `limit + 1` documents. Filtering on the internal `match` ObjectId means another match's balls can never be returned.
- **Cursor pagination (B1):** `since` defaults to 0 and `limit` defaults to 500 (also the maximum). Each request returns at most `limit` balls with `nextSince` (the last seq returned, or `since` when the page is empty) and `hasMore`; clients repeat with `since=nextSince` while `hasMore` is true. The extra (`limit + 1`-th) ball is read only to set `hasMore`. Seqs of one match commit in order without gaps (concurrent deliveries conflict on the `$inc` of `lastSeq`), so a `seq` cursor never skips or repeats a ball even while deliveries are being committed. Pre-B1 behaviour (no longer current): `since=0` returned the whole history in one response, which grows by about 34,500 balls a day and could exhaust the server's memory.
- **History is kept:** all balls are kept (no pruning), so replay works from any `since`; storage is monitored instead (see DATABASE.md).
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

## Native WebSocket and live broadcasting (Module 6)

```
matchSimulator ─ recordDelivery() commits ─▶ onDelivery(result)
                                                │
                                  deliveryEvents.publishDelivery(result)   one promise chain per listener
                                     ├──▶ "websocket"   ─▶ subscribers of that match ─▶ { type: "ball", ... }
                                     └──▶ "predictions" ─▶ settlePendingPredictions (Module 7)
```

- `/ws?matchId=<id>&since=<seq>` shares the HTTP server's port (`noServer` + the `upgrade` event). Invalid requests are closed with `4400` / `4404` after an error message.
- Each client is a `matchSubscription` with a `lastSentSeq`. It is **registered before** the history is read from MongoDB (pages of 500), so balls committed meanwhile are buffered (at most 1,000). Once the database has nothing newer, the buffer is flushed in one synchronous step and the client is live. A ball is only sent when its seq is `lastSentSeq + 1`: duplicates are dropped and a gap sends the client back to MongoDB.
- Why this is enough: balls are published only after their commit, and seq numbers have no gaps in MongoDB (deliveries for one match conflict on the `$inc lastSeq`), so every ball is in the history read or in the buffer.
- Slow clients (more than 1 MB unsent) are disconnected; a 30 s ping/pong removes dead clients; shutdown sends `1001`. Clients reconnect with `since=<last seq>`.
- **Limitation:** events stay inside the process that commits them (the lease holder). That is every client with one Render instance; during an overlapping deploy, clients of the new instance wait for the lease takeover (≤ about 15 s) and then catch up from MongoDB. Several instances would need a MongoDB change stream.

Details: [WEBSOCKET_FLOW.md](WEBSOCKET_FLOW.md).

## Predictions and leaderboard (Module 7)

```
POST /api/matches/:id/predictions ─ requireAuth ─ requireFan ─ submitPrediction ─ createPrediction (transaction)
GET  /api/matches/:id/leaderboard ─ getMatchLeaderboard ─ getLeaderboard (aggregation on predictions)
delivery event (over or innings completed) ─▶ settlePendingPredictions
startup ─▶ reconcilePendingPredictions ─▶ settlePendingPredictions for every match with pending predictions
```

### Over rules, from the scoring engine
- `Ball.over` is 0-based. A wide or no-ball carries the number of the over it is bowled in (it takes the next legal ball's slot), so **the first delivery of an over can be a wide**, and it closes predictions for that over.
- An over is complete after its sixth legal ball (`overCompleted`), or when the innings ends during it (`inningsCompleted`). Its runs are the sum of `totalRuns` of all its deliveries, extras included.
- Predictions are open for any not-yet-started over of the **current** innings while the match is live, so fans can predict over N+1 while over N is being bowled (the gap between overs is a single 2.5 s tick).

### Strict locking with over gates
An **over gate** is one small document per `(match, cycle, innings, over)` (`overgates`, status `open` / `started` / `closed`). A prediction and the first delivery of its over both write it inside their transactions:

```
createPrediction (one transaction)                recordDelivery (existing transaction, additions only)
 1. read match: live? current innings? over ok?    fence → $inc lastSeq (unchanged)
 2. last ball at or past the over? → 409           if ballInOver === 1 (first legal-ball slot):
 3. gate exists and not "open"? → 409                  gate → "started", startedAtSeq kept from the first
 4. insert prediction (duplicate → 409)            Ball.create, scoreboard (unchanged)
 5. upsert gate, $inc predictions  ◀── conflict    if the innings ended before its last over:
 6. commit                                              remaining gates → "closed" (one bulkWrite)
```

MongoDB never lets two transactions both write the same document when they overlap, so one gets a write conflict and is retried from the start:
- the first delivery committed first → the retried prediction sees `started` (or the ball) → **409**;
- the prediction wrote the gate first → the delivery waits and retries → the prediction really was first → **accepted**.

The delivery **upserts** the gate: if it only updated existing gates, a prediction creating the gate at the same moment would be invisible to it and both could commit. An innings that ends early closes every remaining gate, and gates are keyed by cycle, so a prediction for an over that will never be bowled, or from a finished cycle, also conflicts and gets 409. Two transactions creating the same gate at once collide on its unique index; MongoDB 7.0.14 reported this as a write conflict in the tests, and a gate duplicate-key error (told apart from a duplicate prediction by its key) would retry the whole transaction (up to 3 times). Duplicate predictions are still stopped by the unique index `{ match, cycle, innings, over, user }` (409), before the gate is touched.

**Contention:** a delivery writes a gate only in an over's first legal-ball slot (about 1 in 6 balls) or at an early innings end; predictions for different overs never meet; predictions never write the match. The previous design (every prediction wrote the match, which every delivery writes) delayed balls under a burst. Same harness, 50 simultaneous predictions, simulator interval 20 ms, 10 runs each:

| Design | Workload A: largest gap min / median / max | A accepted | Workload B: largest gap min / median / max | B accepted |
|---|---|---|---|---|
| Previous: prediction writes the match (`predictionVersion`) | 427 / 729 / 1,903 ms | 36–48 of 50 | 250 / 410 / 759 ms | 2–26 of 50 |
| **Over gate (current)** | **231 / 306 / 452 ms** | **50 of 50** | **200 / 291 / 879 ms** | 1–6 of 50 |

Workload A spreads the fans over ten future overs; workload B sends every fan's prediction for the next over just before it starts, the worst case for a gate. Workload A now matches the cost of serving 50 requests without any lock. Workload B's worst run (879 ms) is the one in which several predictions were still in flight when the over started: the first delivery waited for them, once. These are in-memory figures, not Atlas.

### Settlement and reconciliation
- `settlePendingPredictions(match)` groups the match's pending predictions by `(cycle, innings, over)` and settles each over that can no longer change (earlier cycle, completed match, finished innings, a later delivery exists, or its sixth legal ball was bowled). An over cut short by the end of the innings is scored on its runs; an over never bowled is `void` (0 points). Overs in progress or in the future stay pending.
- Updates match `status: "pending"` only, so repeated or concurrent settlement is harmless.
- Triggers: the `"predictions"` delivery listener (after over and innings completions), and `reconcilePendingPredictions()` at startup, before automatic simulation starts. Reconciliation catches settlements missed by a crash or shutdown, including the last over of a match, after which no other event would come.

### Scoring and leaderboard
Exact bucket 10, neighbouring bucket 3, `0-5` against `11+` 0 (`predictionScoring.js`, pure). The leaderboard aggregates stored points of settled predictions; equal points share a rank, more exact predictions then name order a tie. No caching: predictions are few and the query uses `{ match, status }`.

## Fan chat and AI moderation (Module 8)

```
POST /api/matches/:id/chat ─ requireAuth ─ requireFan ─ validateChatBody ─ postChatMessage
   match (404) ─▶ rate limit 5 / 10 s (429) ─▶ blocklist (422) ─▶ AI verdict (422 / 503) ─▶ ChatMessage.create
   ─▶ liveMessages.publish ─▶ WebSocket clients of the match: { type: "chat", ... }
GET  /api/matches/:id/chat?limit= ─ getChatHistory (latest n, oldest first)
```

- **REST to send, WebSocket to deliver.** Sending needs a login, validation, a rate limit and an HTTP `422`, which REST already provides. The socket stays read-only and needs no login.
- **No impersonation:** only `text` is read from the body. The sender is `req.user` and the name is copied from the account.
- **Rate limit in MongoDB** (`rateLimitService.js`): one document per fan, updated by a single atomic `findOneAndUpdate` pipeline that drops hits older than the window and adds `$$NOW` only if fewer than 5 remain. MongoDB applies updates to one document one at a time, so 10 simultaneous attempts allow exactly 5, across processes too, and the database clock means server clocks don't matter. A TTL index removes idle documents. It is counted before moderation, so rejected messages count.
- **Fails closed:** if the AI can't decide, the message is refused with `503` rather than shown unmoderated.

## AI commentary and Ask the Match (Module 9)

```
delivery event ─▶ "commentary" listener ─▶ claim (unique { match, seq })
                      ordinary ─▶ template ─▶ finish (pending → ready) ─▶ liveMessages ─▶ { type: "commentary" }
                      notable  ─▶ AI queue (1 at a time, ≤ 3 waiting) ─▶ AI line or template ─▶ finish ─▶ publish
failure ─▶ one retry after 1 s ─▶ sweeper every 10 s (balls > 20 s without a line) ─▶ startup reconciliation
GET  /api/matches/:id/commentary?since= ─ getCommentaryPage (pages over balls; stops at the first unresolved one)
POST /api/matches/:id/ask ─ requireAuth ─ askMatchQuestion
   404 ─▶ 429 (3 / 30 s) ─▶ complete current-cycle history + completeness check ─▶ facts with ids
   ─▶ AI picks { answerType, factIds } ─▶ server checks them ─▶ server writes the answer from stored values
```

- **AI never blocks a ball:** the commentary listener only claims the ball and writes a template or queues a job. AI calls run in a background worker, outside every transaction and every other listener.
- **One line per ball, never two:** the unique `{ match, seq }` claim plus a finish that only changes a `pending` row. Only the call whose write changed the row publishes. The live worker, the retry, the sweeper and startup reconciliation can therefore race safely.
- **AI only for notable balls** (wickets, fours, sixes, innings and match ends); every other ball gets a deterministic template. A circuit breaker pauses AI calls after a 429 or 3 failures in a row.
- **Runtime recovery is in-process:** `createCommentarySweeper` runs on a `setTimeout` chain, reads balls and writes only `commentaries`, so it can't conflict with a delivery transaction. There is no external queue.
- **Pagination never skips:** the feed walks ball seqs and stops at the first ball that is pending or has no row yet, so `nextSince` never passes an unresolved ball.
- **Ask is server-written:** the model only routes the question. Every fact ID it picks is checked (it exists, has the right kind and count, comes from one innings where required, names the player the question names), and the sentence is built from stored values with a fixed template. The complete current-cycle history is loaded. If it doesn't add up to the scoreboard, or is over the 1,000-ball safe limit, the question is refused explicitly; history is never truncated.

Details: [AI_INTEGRATION.md](AI_INTEGRATION.md).

## Production deployment

```
Browser ──HTTPS──> Vercel (static React build, CSP: connect only to the API)
   │
   ├──HTTPS /api ──> Render web service (one Node process: Express + ws + simulator)
   └──WSS   /ws ───>        │
                            ├── MongoDB Atlas (replica set; database "test")
                            └── Gemini API (moderation, notable-ball commentary, Ask)
```

- **One backend instance** does everything: REST, WebSocket fan-out, the simulator, prediction settlement and commentary. The delivery event bus is in-process.
- **Restarts are safe:** the simulator resumes automatically about 6 s after startup (observed in production), clients reconnect with `since` and receive the missed balls, and the fenced lease stops two instances from bowling during an overlapping deploy.
- **Free-tier sleep:** a Render free instance stops after a period without HTTP traffic (it stopped for 10 hours overnight on 2026-12-26/27), which pauses the simulator until the next request. Continuous simulation needs an instance that doesn't sleep.

## Scaling: what the current design supports, and what 100,000 users would need

**Today (measured and estimated):** one small instance comfortably serves a demo audience (tens to a few hundred concurrent viewers). Each ball is one ~300-byte WebSocket message per connection every 2.5 s; the heavier costs are the REST reloads after a restart (every client re-reads the match, balls, commentary and chat) and the uncached leaderboard aggregation after each over. **The current single-instance deployment does not support 100,000 concurrent users.**

**To reach 100,000 concurrent viewers:**

| Concern | Today | Needed |
|---|---|---|
| WebSocket fan-out | one process holds every socket | several WebSocket instances behind a load balancer (sticky not required: each connection is independent), or a managed pub/sub WebSocket service |
| Cross-instance events | in-process event bus | Redis pub/sub (or MongoDB change streams) so every instance receives each ball, chat message and commentary line |
| Simulator | runs inside the web process | a separate worker that holds the lease (the fencing already allows only one bowler) |
| Reads after reconnect | each client reads from MongoDB | cache the current playthrough's balls and commentary in memory/Redis per instance; CDN-cache public GETs for a few seconds |
| Leaderboard | aggregated per request | cache it, recomputed once per over after settlement |
| Writes (chat, predictions) | per-user rate limits in MongoDB | the same limits in Redis; MongoDB scaled up (dedicated cluster) |
| AI | one Gemini key and quota | a paid quota, a queue with back-pressure, and commentary generated once per ball (already the case) and broadcast |
| Abuse | per-user limits; no connection caps | per-IP connection caps and auth rate limits at the edge |

The data model already fits this: balls are append-only with a unique `{match, seq}`, clients resume with `since`, and every message carries its seq, so adding instances does not change the protocol or the API.
