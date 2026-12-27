# Krikbuzz Live

A real-time cricket match centre with AI features: live ball-by-ball scores over WebSocket, predictions, a leaderboard, moderated fan chat, AI commentary and "Ask the Match". Built for the AccioJob India AI Open, Round 2.

The project has two parts: an Express + MongoDB backend in `server/` (REST API, WebSocket server, ball simulator, Gemini integration) and a React frontend in `client/`. The frontend covers the foundation, themes, accounts, the dashboard, the live match centre, AI commentary, fan chat, predictions, the leaderboard, Ask the Match and an admin dashboard.

**Live:** frontend https://krikbuzz-live-flame-three.vercel.app/ · backend https://krikbuzz-live-bnul.onrender.com/ (health: `/health`)

## Build status

| Module | Status |
|---|---|
| 1. Backend foundation (config, Express app, MongoDB connection, error handling, health check) | Done and tested |
| 2. Authentication and roles (fan, admin) | Done and tested (Atlas connection verified; signup and login not yet run against Atlas) |
| 3. Match/ball models and scoring engine | Done and tested (deliveries recorded on Atlas by the simulator) |
| 4. Match REST APIs (`GET /api/matches`, `GET /api/matches/:id/balls`) | Done and tested (also smoke-tested against Atlas) |
| 5. Live ball simulator (`demo` loops, one ball every 2.5 s, fenced lease, admin `POST /api/matches/:id/simulate`) | Done and tested (also run against Atlas) |
| 6. WebSocket `/ws` with `since` replay and live balls | Done and tested (in-memory database; replay also seen through Render's `wss://` on 2026-12-26) |
| 7. Predictions and leaderboard (strict over locking, settlement, startup reconciliation) | Done and tested (in-memory database; not yet run against Atlas) |
| 8. Fan chat with rate limit and AI moderation | Done and tested (in-memory database, fake AI; opt-in live Gemini tests passed with a real key) |
| 9. AI commentary and Ask the Match (Gemini) | Done and tested (in-memory database, fake AI; opt-in live Gemini tests passed with a real key) |
| 10. React frontend, Batch 1 (foundation, themes, auth, dashboard, live match centre, WebSocket live updates) | Done and tested (unit and component tests; live updates and recovery checked in a browser against a local backend) |
| 10. React frontend, Batch 2 (live event foundation, AI commentary, fan chat, predictions, leaderboard, Ask the Match, admin dashboard) | Done and tested (unit, component and integration tests; a browser walkthrough against local backends with a mocked AI and with no key; no live Gemini calls) |
| 10. Batch 3 (production stabilisation: safe admin tooling, CI, production verification, docs) | In progress |
| 11. Deployment | Backend on Render, frontend on Vercel, database on MongoDB Atlas; simulator running in production (verified 2026-12-27) |

## Architecture

```
Browser (React SPA, client/)
  │  REST  /api/...          (Axios; JWT bearer token for fan/admin actions)
  │  WebSocket /ws?matchId=&since=   (public, receive-only: balls, chat, commentary)
  ▼
Express 5 + ws (server/)  ── one Node process, same port for HTTP and WebSocket
  │  routes → controllers → services → Mongoose models
  │  simulator records one ball every 2.5 s through a transaction, then publishes it
  │  Gemini (REST) for chat moderation, notable-ball commentary and Ask the Match
  ▼
MongoDB Atlas (replica set: transactions)
```

- **Backend:** MongoDB is the source of truth. Every ball gets a per-match sequence number (`seq`) inside its transaction; REST pages ball history by `seq`, and the WebSocket replays from a client's `since` before streaming live balls, so nothing is missed or repeated. Details: [Architecture](docs/ARCHITECTURE.md), [WebSocket flow](docs/WEBSOCKET_FLOW.md).
- **Frontend:** a single-page app that loads a REST snapshot of a match, then follows it over the WebSocket from the last `seq` it has, reconnecting with backoff and re-fetching the match summary after reconnects and innings changes. The scorecard is derived from the ball log and shown only when it matches the server's totals. Details: [Frontend guide](docs/FRONTEND_GUIDE.md).

## Tech stack

- **Backend:** Node.js 22, Express 5, MongoDB Atlas via Mongoose, `ws`, JWT, bcrypt, Gemini API (REST, no SDK)
- **Frontend:** React 19, Vite 8, Tailwind CSS 4, React Router 7, Axios, native WebSocket
- **Testing:** `node:test` with mongodb-memory-server (backend); Vitest with Testing Library and jsdom (frontend)
- **Hosting:** Render (backend, deployed); Vercel (frontend, planned)

## Repository layout

```
krikbuzz-live/
├── server/            Express API + WebSocket server
│   ├── src/
│   │   ├── ai/          geminiClient.js (Gemini REST client, no SDK)
│   │   ├── config/      env.js (settings), database.js (Mongo connection)
│   │   ├── controllers/ authController.js, matchController.js, predictionController.js, chatController.js, aiController.js
│   │   ├── events/      eventChannel.js, deliveryEvents.js (committed deliveries), liveMessages.js (chat, commentary)
│   │   ├── middleware/  errorHandler.js, authMiddleware.js
│   │   ├── models/      User.js, Match.js, Ball.js, SimulatorLease.js, Prediction.js, OverGate.js,
│   │   │                ChatMessage.js, RateLimit.js, Commentary.js
│   │   ├── routes/      healthRoutes.js, authRoutes.js, matchRoutes.js
│   │   ├── serializers/ matchSerializers.js, predictionSerializers.js, chatSerializers.js (allowlists)
│   │   ├── services/    authService.js, scoringEngine.js, matchService.js, simulatorLeaseService.js,
│   │   │                predictionScoring.js, predictionService.js, overGateService.js, rateLimitService.js,
│   │   │                moderationService.js, chatService.js, commentary*.js, matchFacts.js, askService.js
│   │   ├── simulator/   deliveryGenerator.js, strikeState.js, players.js, matchSimulator.js, simulationManager.js
│   │   ├── utils/       ApiError.js
│   │   ├── validators/  auth, delivery, match, prediction, chat, commentary and ask validators
│   │   ├── websocket/   webSocketServer.js, matchSubscription.js (/ws replay and live balls)
│   │   ├── app.js       builds the Express app
│   │   ├── startupTasks.js  after listen: reconcile predictions and commentary, then start the simulator
│   │   └── server.js    entry point: config → database → demo match → WebSocket + listeners → listen → startup tasks
│   ├── scripts/         createAdmin.js (the only way to create an admin)
│   ├── tests/           node:test test files (helpers/ holds the replica-set setup)
│   └── .env.example
├── client/            React + Vite frontend (see docs/FRONTEND_GUIDE.md)
│   ├── public/          theme-init.js (theme before first paint), favicon.svg
│   ├── src/
│   │   ├── api/         Axios client, ApiError, auth and match endpoints
│   │   ├── app/         router, 404 and error pages
│   │   ├── components/  shared UI (Button, TextField, StatusBadge, states, icons)
│   │   ├── features/    auth, theme, matches (dashboard), match-centre, account, admin
│   │   ├── live/        matchSocket.js (native WebSocket client)
│   │   ├── layouts/     AppShell (header, navigation, footer)
│   │   └── styles/      index.css (design tokens, both themes, motion)
│   ├── vercel.json      SPA rewrites and security headers
│   └── .env.example
└── docs/              Architecture, API, database, WebSocket, AI, testing guides
```

## Running the backend locally

Requires Node.js 22.9 or later and a MongoDB Atlas cluster (any MongoDB replica set works; transactions need one).

```powershell
cd server
npm install
copy .env.example .env
```

Fill in `MONGODB_URI` and `JWT_SECRET` in `server/.env`, then:

```powershell
npm run dev
```

Check that it is running: `http://localhost:5000/health` should return `{"status":"ok","database":"connected",...}`.

The demo simulator does **not** start locally unless `SIMULATOR_ENABLED=true` is set in `server/.env`. Production (Render) must set `SIMULATOR_ENABLED=true`. Uninterrupted simulation needs an always-on service: a sleeping free-tier instance records no balls while asleep, and resumes safely when it wakes.

## Environment variables

**Backend** (`server/.env`, copied from [server/.env.example](server/.env.example); never commit it):

| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | yes | MongoDB connection string |
| `JWT_SECRET` | yes | Long random string that signs login tokens |
| `PORT` | no (5000) | HTTP + WebSocket port (Render sets it) |
| `NODE_ENV` | no | `development`, `production` or `test` |
| `JWT_EXPIRES_IN` | no (`7d`) | Token lifetime |
| `CLIENT_ORIGIN` | no (`http://localhost:5173`) | Comma-separated frontend origins allowed by CORS |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | for `npm run create-admin` | The only way to create an admin; it never overwrites an existing account (`-- --check` reports first). See [Creating the admin](docs/BACKEND_GUIDE.md#creating-the-admin) |
| `GEMINI_API_KEY` | for AI features | Without it chat and Ask answer 503 and commentary uses templates |
| `GEMINI_MODEL` | no (`gemini-3.5-flash-lite`) | Model with structured-output support |
| `GEMINI_THINKING_LEVEL` | no | Optional lower-latency setting |
| `COMMENTARY_AI_ENABLED` | no (`true`) | `false` uses template commentary only |
| `SIMULATOR_ENABLED` | no (`false`) | `true` starts the demo simulator on startup |

**Frontend** (`client/.env.local`, copied from [client/.env.example](client/.env.example); only `VITE_*` values reach the browser, so never put secrets there):

| Variable | Example |
|---|---|
| `VITE_API_BASE_URL` | `http://localhost:5000/api` (includes `/api`) |
| `VITE_WS_BASE_URL` | `ws://localhost:5000/ws` (`wss://` in production) |

## Running the frontend locally

Requires Node.js 22.12 or later.

```powershell
cd client
npm install
copy .env.example .env.local
npm run dev
```

The app runs on `http://localhost:5173`, the origin the backend allows by default. `.env.local` chooses the backend: the local server (`http://localhost:5000/api`, `ws://localhost:5000/ws`) or the deployed one on Render. A production build needs `VITE_API_BASE_URL` and `VITE_WS_BASE_URL`; without them it shows a configuration error instead of silently calling localhost.

## Running both together

1. Start the backend (`cd server`, `npm run dev`); set `SIMULATOR_ENABLED=true` in `server/.env` to get live balls.
2. Start the frontend (`cd client`, `npm run dev`) with `.env.local` pointing at `http://localhost:5000/api` and `ws://localhost:5000/ws`.
3. Open `http://localhost:5173`.

## Tests

Backend (starts a temporary in-memory MongoDB; never touches Atlas):

```powershell
cd server
npm test
```

Frontend (no network access; the API and WebSocket are faked):

```powershell
cd client
npm test
npm run lint
npm run build
```

GitHub Actions (`.github/workflows/ci.yml`) runs the same checks on every pull request and on `main`: backend `npm ci` + `npm test`; frontend `npm ci`, `npm test`, `npm run lint` and `npm run build`. It uses no secrets, and the live Gemini tests skip themselves.

See [docs/TESTING.md](docs/TESTING.md) for what is covered and the latest results.

## Deployment overview

- **Backend:** deployed on Render as a Node web service. It needs the backend variables above in Render's environment, including `SIMULATOR_ENABLED=true` and a `CLIENT_ORIGIN` that lists the frontend's origin. `GET /health` is the endpoint meant for Render's health check: it reports 503 when MongoDB is down. Continuous simulation needs an instance that doesn't sleep.
- **Frontend:** deployed on Vercel. Project settings: **Root Directory `client`**, Framework Preset Vite, and no Build/Output/Install overrides (`client/vercel.json` supplies `npm run build` and `dist`, SPA rewrites and security headers); Node.js 22.x. Environment variables: `VITE_API_BASE_URL=https://krikbuzz-live-bnul.onrender.com/api` and `VITE_WS_BASE_URL=wss://krikbuzz-live-bnul.onrender.com/ws`. The Vercel origin must be in `CLIENT_ORIGIN` on Render. Building from the repository root fails with `vite: command not found` (there is no root `package.json`). See [Frontend guide: Deployment](docs/FRONTEND_GUIDE.md#deployment-vercel).
- **Admin account:** created with `npm run create-admin` from a local terminal against the production database (check first with `npm run admin:check`; reset a forgotten password with `npm run admin:reset-password`). See [Creating the admin](docs/BACKEND_GUIDE.md#creating-the-admin).
- **Competition walkthrough:** [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Backend guide](docs/BACKEND_GUIDE.md)
- [Database](docs/DATABASE.md)
- [API documentation](docs/API_DOCUMENTATION.md)
- [WebSocket flow](docs/WEBSOCKET_FLOW.md)
- [AI integration](docs/AI_INTEGRATION.md)
- [Frontend guide](docs/FRONTEND_GUIDE.md)
- [Testing](docs/TESTING.md)
- [Competition walkthrough](docs/WALKTHROUGH.md)
- [My learning notes](docs/MY_LEARNING_NOTES.md)
