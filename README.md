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
| 8. Fan chat with rate limit and AI moderation | Not started |
| 9. AI commentary and Ask the Match (Gemini) | Not started |
| 10. React frontend | Not started |
| 11. Deployment (Render + Vercel) | Not started |

## Tech stack

- **Backend:** Node.js 22, Express 5, MongoDB Atlas via Mongoose, `ws`, JWT, bcrypt, Gemini API
- **Frontend:** React, Vite, Tailwind CSS, React Router, Axios, native WebSocket
- **Hosting:** Render (backend), Vercel (frontend)

## Repository layout

```
krikbuzz-live/
├── server/            Express API + WebSocket server
│   ├── src/
│   │   ├── config/      env.js (settings), database.js (Mongo connection)
│   │   ├── controllers/ authController.js, matchController.js, predictionController.js
│   │   ├── events/      deliveryEvents.js (hands committed deliveries to listeners)
│   │   ├── middleware/  errorHandler.js, authMiddleware.js
│   │   ├── models/      User.js, Match.js, Ball.js, SimulatorLease.js, Prediction.js
│   │   ├── routes/      healthRoutes.js, authRoutes.js, matchRoutes.js
│   │   ├── serializers/ matchSerializers.js, predictionSerializers.js (allowlists for API responses)
│   │   ├── services/    authService.js, scoringEngine.js, matchService.js, simulatorLeaseService.js,
│   │   │                predictionScoring.js, predictionService.js
│   │   ├── simulator/   deliveryGenerator.js, strikeState.js, players.js, matchSimulator.js, simulationManager.js
│   │   ├── utils/       ApiError.js
│   │   ├── validators/  authValidators.js, deliveryValidators.js, matchValidators.js, predictionValidators.js
│   │   ├── websocket/   webSocketServer.js, matchSubscription.js (/ws replay and live balls)
│   │   ├── app.js       builds the Express app
│   │   ├── startupTasks.js  after listen: reconcile pending predictions, then start the simulator
│   │   └── server.js    entry point: config → database → demo match → WebSocket + listeners → listen → startup tasks
│   ├── scripts/         createAdmin.js (the only way to create an admin)
│   ├── tests/           node:test test files (helpers/ holds the replica-set setup)
│   └── .env.example
├── client/            React app (not created yet)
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

## Tests

```powershell
cd server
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
