# API Documentation

Base URL (local): `http://localhost:5000`

All request and response bodies are JSON. Every error uses this format:

```json
{ "error": "Human readable message", "details": ["optional list of field problems"] }
```

Authenticated endpoints expect the header `Authorization: Bearer <token>`.

| Status | Meaning in this API |
|---|---|
| 400 | Invalid body (missing or badly formatted fields, invalid JSON) |
| 401 | No token, an invalid or expired token, or wrong login credentials |
| 403 | Logged in but not allowed (for example, a fan calling an admin endpoint) |
| 404 | Route or resource not found |
| 409 | Conflict, such as an email that is already registered |
| 500 | Unexpected server error (details are only logged on the server) |

---

## Auth

### `POST /api/auth/signup`

Creates a **fan** account and logs it in. A `role` field in the body is ignored, so public signup can never create an admin.

**Request**
```json
{ "name": "Asha Fan", "email": "asha@example.com", "password": "secret123" }
```

| Field | Rules |
|---|---|
| `name` | required string, 1–50 characters after trimming |
| `email` | required, valid email format, stored lowercased and trimmed, unique |
| `password` | required string, at least 6 characters and at most 72 bytes |

**201 Created**
```json
{
  "token": "<JWT>",
  "user": {
    "id": "665f1c...",
    "name": "Asha Fan",
    "email": "asha@example.com",
    "role": "fan",
    "createdAt": "2026-12-24T10:00:00.000Z",
    "updatedAt": "2026-12-24T10:00:00.000Z"
  }
}
```

**Errors**
- `400` `{ "error": "Validation failed", "details": ["email must be a valid email address"] }`
- `409` `{ "error": "Email is already registered" }`

### `POST /api/auth/login`

**Request**
```json
{ "email": "asha@example.com", "password": "secret123" }
```

**200 OK** has the same shape as signup: `{ "token": "<JWT>", "user": { ... } }`.

**Errors**
- `400` `{ "error": "Validation failed", "details": ["password is required"] }`
- `401` `{ "error": "Invalid email or password" }`. The message is the same for an unknown email and a wrong password.

### Errors from protected endpoints (used by later modules)

- `401` `{ "error": "Authentication required" }`: no `Bearer` token was sent.
- `401` `{ "error": "Invalid or expired token" }`
- `401` `{ "error": "User no longer exists" }`
- `403` `{ "error": "Admin access required" }`

---

## Operations

### `GET /api/health`

- **Auth:** none
- **200:** exactly `{ "status": "ok" }`. This is a liveness check, so it does not depend on the database.

### `GET /health` (not part of the contest contract; used by the Render health check)

- **200:** `{ "status": "ok", "database": "connected", "uptimeSeconds": 42 }`
- **503:** `{ "status": "degraded", "database": "disconnected", "uptimeSeconds": 42 }`

---

## Pending

Matches, predictions, leaderboard, chat and Ask the Match endpoints will be added here as each module is built.
