# API Documentation

Base URL (local): `http://localhost:5000`

All request and response bodies are JSON. Every error uses this format:

```json
{ "error": "Human readable message", "details": ["optional list of field problems"] }
```

Authenticated endpoints expect the header `Authorization: Bearer <token>`.

| Status | Meaning in this API |
|---|---|
| 400 | Invalid body (missing or badly formatted fields, invalid JSON), an invalid query value, or a URL path that is not valid percent-encoding |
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

## Matches

Both endpoints are **public** (no token needed) and read-only. The match ID in the path is the match's public ID, such as `demo`. It is case-insensitive, so `DEMO` also works.

### `GET /api/matches`

Lists matches: `live` first, then `scheduled`, then `completed`, newest first within each status (at most 100 matches).

- **Auth:** none
- **200 OK**

```json
{
  "matches": [
    {
      "id": "demo",
      "teamA": "Mumbai Mavericks",
      "teamB": "Chennai Chargers",
      "oversPerInnings": 20,
      "status": "live",
      "cycle": 3,
      "currentInnings": 2,
      "innings": [
        {
          "battingTeam": "Mumbai Mavericks", "bowlingTeam": "Chennai Chargers",
          "runs": 168, "wickets": 6, "overs": "20.0", "runRate": 8.4,
          "extras": { "wides": 5, "noBalls": 1, "byes": 2, "legByes": 1 },
          "isComplete": true
        },
        {
          "battingTeam": "Chennai Chargers", "bowlingTeam": "Mumbai Mavericks",
          "runs": 45, "wickets": 2, "overs": "6.2", "runRate": 7.11,
          "extras": { "wides": 3, "noBalls": 1, "byes": 2, "legByes": 0 },
          "isComplete": false
        }
      ],
      "target": 169,
      "requiredRunRate": 9.07,
      "lastSeq": 812,
      "result": null,
      "startedAt": "2026-12-25T10:00:00.000Z",
      "completedAt": null
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | The public match ID used in every other match URL and in WebSocket messages |
| `innings[].overs` | Completed overs and balls, e.g. `"6.2"` |
| `innings[].runRate` | Runs per over, 2 decimals (0 before the first legal ball) |
| `target` | First-innings runs + 1. `null` until the second innings starts. |
| `requiredRunRate` | Runs per over needed to reach the target. Only while the second innings is live; otherwise `null`. |
| `lastSeq` | The seq of the latest ball. A client can compare it with the last ball it has. |
| `result` | e.g. `"Chennai Chargers won by 4 wickets"`; `null` until the match is completed |

With no matches the response is `{ "matches": [] }`. The permanent `demo` match is created when the server starts, so it is always listed.

### `GET /api/matches/:id/balls?since=<seq>`

Returns **every** stored ball of the match whose `seq` is greater than `since`, in ascending `seq` order. There is no limit and no paging.

- **Auth:** none
- **`since`:** optional, a whole number of 0 or more. Omitted means `0`, which returns the whole ball history. A value at or beyond the latest seq returns `{ "balls": [] }`.
- **200 OK**

```json
{
  "balls": [
    {
      "matchId": "demo",
      "seq": 812,
      "cycle": 3,
      "innings": 2,
      "over": 6,
      "ballInOver": 2,
      "batterRuns": 4,
      "extraType": "none",
      "extraRuns": 0,
      "totalRuns": 4,
      "isLegal": true,
      "wicket": null,
      "batter": "R. Sharma",
      "bowler": "D. Chahar",
      "scoreAfter": { "runs": 45, "wickets": 2, "legalBalls": 38 },
      "createdAt": "2026-12-25T10:02:09.000Z"
    }
  ]
}
```

- `extraType` is one of `none`, `wide`, `noBall`, `bye` or `legBye`.
- `wicket` is `null` or `{ "kind": "bowled" | "caught" | "lbw" | "runOut" | "stumped", "playerOut": "name or null" }`.
- `over` and `ballInOver` give the position: `over: 6, ballInOver: 2` is shown as 6.2. A wide or no-ball has the position of the next legal ball.
- `seq` keeps increasing across demo cycles, so `since` works across a cycle boundary.

**Example:** `GET /api/matches/demo/balls?since=10` returns seq 11, 12, 13 … up to the latest.

**Errors**
- `400` `{ "error": "Validation failed", "details": ["since must be a whole number of 0 or more"] }` for `since=-1`, `1.5`, `abc`, an empty value, `1e3`, `since` given twice, or a number above `9007199254740991` (`Number.MAX_SAFE_INTEGER`).
- `400` `{ "error": "Invalid URL encoding" }` when the match ID in the path is not valid percent-encoding, e.g. `/api/matches/%E0%A4%A/balls`.
- `404` `{ "error": "Match not found" }`
- `500` `{ "error": "Internal server error" }` if the database fails (details are only logged on the server).

---

### `POST /api/matches/:id/simulate`

Starts, or resumes, continuous simulation of a match: one generated ball about every 2.5 seconds, saved through the normal delivery transaction.

- **Auth:** admin only (`Authorization: Bearer <admin token>`)
- **Body:** none (anything sent is ignored)

**200 OK**
```json
{ "matchId": "m-1a2b3c4d", "simulating": true, "started": true }
```

| Field | Meaning |
|---|---|
| `matchId` | The match's public ID (lowercased, e.g. `DEMO` → `demo`) |
| `simulating` | Always `true` after a successful call |
| `started` | `true` if this call started a loop on this server; `false` if this server was already simulating the match (the `demo` loop is normally already running) |

What happens next depends on the match:
- `scheduled` → it is started and balls begin.
- `live` → balls continue from the stored score.
- `completed` → its next cycle starts (`lastSeq` keeps increasing).
- `demo` loops forever; any other match stops after it completes.

`started: true` means this server now runs a loop for the match. **Which server actually records balls is decided by the simulator lease**: if another server holds it, this loop waits and records nothing until the lease is released or expires.

**Errors**
- `401` `{ "error": "Authentication required" }` (no token), or `401` for an invalid or expired token
- `403` `{ "error": "Admin access required" }` for a fan
- `404` `{ "error": "Match not found" }`
- `400` `{ "error": "Invalid URL encoding" }` for a malformed ID

**Example**
```powershell
curl.exe -X POST http://localhost:5000/api/matches/demo/simulate -H "Authorization: Bearer <admin token>"
```

---

## Pending

Predictions, leaderboard, chat and Ask the Match endpoints will be added here as each module is built.
