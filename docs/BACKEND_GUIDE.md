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
The entry point: validate config, connect to the database, build the app, create the `http.Server`, listen, and handle shutdown signals.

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
