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
6. SIGTERM/SIGINT handlers close the HTTP server and then the database connection.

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
- **Unbounded history:** the demo adds about one ball every 3 seconds (about 28,800 a day), and `since=0` returns all of them. This follows the contract; a retention policy can be decided in Module 5.
- **Match list cap:** `listMatches` reads the newest 100 matches, then orders them by status in JavaScript (MongoDB cannot sort by a custom status order without an aggregation). This cap applies to the list only, never to ball history.
