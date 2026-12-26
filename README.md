# Krikbuzz Live

A real-time cricket match centre with AI features: live ball-by-ball scores over WebSocket, predictions, a leaderboard, moderated fan chat, AI commentary and "Ask the Match". Built for the AccioJob India AI Open, Round 2.

## Build status

| Module | Status |
|---|---|
| 1. Backend foundation (config, Express app, MongoDB connection, error handling, health check) | Done and tested |
| 2. Authentication and roles (fan, admin) | Done and tested (Atlas connection verified; signup and login not yet run against Atlas) |
| 3. Match/ball models and scoring engine | Done and tested (deliveries recorded on Atlas by the simulator) |
| 4. Match REST APIs (`GET /api/matches`, `GET /api/matches/:id/balls`) | Done and tested (also smoke-tested against Atlas) |
| 5. Live ball simulator (`demo` loops, one ball every 2.5 s, fenced lease, admin `POST /api/matches/:id/simulate`) | Done and tested (also run against Atlas) |
| 6. WebSocket `/ws` with `since` replay and live balls | Done and tested (in-memory database; not yet run against Atlas) |
| 7. Predictions and leaderboard (strict over locking, settlement, startup reconciliation) | Done and tested (in-memory database; not yet run against Atlas) |
| 8. Fan chat with rate limit and AI moderation | Done and tested (in-memory database, fake AI; Gemini not yet called with a real key) |
| 9. AI commentary and Ask the Match (Gemini) | Done and tested (in-memory database, fake AI; Gemini not yet called with a real key) |
| 10. React frontend, Batch 1 (foundation, themes, auth, dashboard, live match centre, WebSocket live updates) | Done and tested (178 unit/component tests; live updates and recovery checked in a browser against a local backend) |
| 10. React frontend, Batches 2 and 3 (predictions, chat, AI; polish) | Not started |
| 11. Deployment | Backend on Render; frontend (Vercel) not deployed yet |

## Tech stack

- **Backend:** Node.js 22, Express 5, MongoDB Atlas via Mongoose, `ws`, JWT, bcrypt, Gemini API
- **Frontend:** React, Vite, Tailwind CSS, React Router, Axios, native WebSocket
- **Hosting:** Render (backend), Vercel (frontend)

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

Requires Node.js 22.9 or later and a MongoDB Atlas cluster.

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

## Running the frontend locally

Requires Node.js 22.12 or later.

```powershell
cd client
npm install
copy .env.example .env.local
npm run dev
```

The app runs on `http://localhost:5173`, the origin the backend allows by default. `.env.local` chooses the backend: the local server (`http://localhost:5000/api`, `ws://localhost:5000/ws`) or the deployed one on Render. A production build needs `VITE_API_BASE_URL` and `VITE_WS_BASE_URL`; without them it shows a configuration error instead of silently calling localhost.

## Tests

```powershell
cd server
npm test
```

```powershell
cd client
npm test
```

See [docs/TESTING.md](docs/TESTING.md) for what is covered.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Backend guide](docs/BACKEND_GUIDE.md)
- [Database](docs/DATABASE.md)
- [API documentation](docs/API_DOCUMENTATION.md)
- [WebSocket flow](docs/WEBSOCKET_FLOW.md)
- [AI integration](docs/AI_INTEGRATION.md)
- [Frontend guide](docs/FRONTEND_GUIDE.md)
- [Testing](docs/TESTING.md)
- [My learning notes](docs/MY_LEARNING_NOTES.md)
