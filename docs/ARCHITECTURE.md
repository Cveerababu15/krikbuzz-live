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
| Middleware | `src/middleware` | Cross-cutting concerns: errors, auth, rate limits |
| Config | `src/config` | Environment settings and the database connection |

Rule: business logic lives only in services, so the REST API and the WebSocket server never duplicate it.

## Startup sequence (`src/server.js`)

1. `assertRequiredConfig()` stops startup if `MONGODB_URI` or `JWT_SECRET` is missing.
2. `connectDatabase()` connects to Atlas. If the connection fails, the process exits with code 1.
3. `createApp()` builds the Express app.
4. `http.createServer(app).listen(PORT)` starts accepting requests. The WebSocket server will attach to this same `httpServer`.
5. SIGTERM/SIGINT handlers close the HTTP server and then the database connection.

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
| ES modules (`"type": "module"`) | Same `import` syntax as the React frontend |
