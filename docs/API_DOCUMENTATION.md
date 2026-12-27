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
| 409 | Conflict: an email that is already registered, a duplicate prediction, or a prediction the match state does not allow (not live, wrong innings, over already started) |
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

### `GET /api/matches/:id/balls?since=<seq>&limit=<n>`

Returns the stored balls of the match whose `seq` is greater than `since`, **one page at a time**, in ascending `seq` order.

> **Contract change (B1):** pre-B1 behaviour (no longer current): one request returned every ball after `since`, with no limit, as `{ "balls": [...] }`. Now each request returns at most `limit` balls (default and maximum 500). To get the full history, keep requesting with `since=<nextSince>` while `hasMore` is `true`. Ball fields are unchanged.

> **Extensions to the base contract:** the `limit` query parameter and the `nextSince` and `hasMore` response fields are additions; `since`, the `balls` array and every ball field keep their contract names and meaning. **Difference to be aware of:** a single response holds at most 500 balls, so a client that reads `balls` once (without following `nextSince`) receives at most the first 500 balls after `since`. The frontend follows `nextSince` while `hasMore` is `true`, so it always receives the complete history it asks for.

- **Auth:** none (public)
- **`since`:** optional, default `0`. A single string of digits, at most `9007199254740991` (`Number.MAX_SAFE_INTEGER`). A value at or beyond the latest seq returns an empty page.
- **`limit`:** optional, default `500`, maximum `500`. A single string of digits from `1` to `500`.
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
  ],
  "nextSince": 812,
  "hasMore": false
}
```

| Field | Meaning |
|---|---|
| `balls` | At most `limit` balls with `seq > since`, oldest first |
| `nextSince` | The `seq` of the last ball returned. If `balls` is empty, it is the `since` you sent, so you can keep polling with it. |
| `hasMore` | `true` if at least one more ball existed after this page **when it was read**. `false` means you were caught up at that moment; new balls may still arrive later. |

**Reading the whole history:**
```
since = 0
repeat:
  page = GET /api/matches/demo/balls?since=<since>     (limit omitted → 500)
  add page.balls
  since = page.nextSince
until page.hasMore is false
then open /ws?matchId=demo&since=<since> for live balls (or keep polling with since)
```
Paging is keyed on `seq`, not on an offset, so balls recorded while a client is paging are neither skipped nor repeated.

- `extraType` is one of `none`, `wide`, `noBall`, `bye` or `legBye`.
- `wicket` is `null` or `{ "kind": "bowled" | "caught" | "lbw" | "runOut" | "stumped", "playerOut": "name or null" }`.
- `over` and `ballInOver` give the position: `over: 6, ballInOver: 2` is shown as 6.2. A wide or no-ball has the position of the next legal ball.
- `seq` keeps increasing across demo cycles, so `since` works across a cycle boundary.

**Example:** `GET /api/matches/demo/balls?since=10&limit=3` returns seq 11, 12, 13 with `nextSince: 13` and, if seq 14 exists, `hasMore: true`.

**Errors**
- `400` `{ "error": "Validation failed", "details": ["since must be a whole number of 0 or more"] }` for `since=-1`, `1.5`, `abc`, an empty value, `1e3`, `since` given twice, or a number above `9007199254740991` (`Number.MAX_SAFE_INTEGER`).
- `400` `{ "error": "Validation failed", "details": ["limit must be a whole number from 1 to 500"] }` for `limit=0`, `501`, `-1`, `1.5`, `abc`, an empty value, `1e3`, or `limit` given twice. If both are invalid, both messages are listed. Validation runs before the match is looked up.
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

## Predictions and leaderboard

Fans predict how many runs an over will produce: `0-5`, `6-10` or `11+`. When the over completes, an exact bucket scores **10**, a neighbouring bucket **3**, and the far bucket (`0-5` against `11+`) **0**.

**Over numbers are 0-based**, the same as `over` in ball messages: over `5` is the sixth over, shown as `5.x`. Runs in an over include extras (wides, no-balls, byes, leg-byes).

### `POST /api/matches/:id/predictions`

- **Auth:** fan only (`Authorization: Bearer <fan token>`). An admin gets 403.
- **Body:**

```json
{ "innings": 1, "over": 5, "bucket": "6-10" }
```

| Field | Rules |
|---|---|
| `innings` | `1` or `2` (a number). Must be the match's current innings. |
| `over` | Whole number from `0` to `oversPerInnings - 1`. Must not have started yet: any delivery of that over, even a wide, closes it. Future overs of the current innings are open. |
| `bucket` | `"0-5"`, `"6-10"` or `"11+"` |

Any other field, including a user ID, is ignored: the prediction always belongs to the logged-in fan. One prediction per fan per over (per innings, per match cycle).

**201 Created**
```json
{
  "prediction": {
    "id": "6771b2c3d4e5f60123456789", "matchId": "demo", "cycle": 3, "innings": 1, "over": 5,
    "bucket": "6-10", "status": "pending", "points": 0, "actualRuns": null, "actualBucket": null,
    "createdAt": "2026-12-26T10:00:00.000Z", "scoredAt": null
  }
}
```

After the over completes, the stored prediction becomes `status: "scored"` with `actualRuns`, `actualBucket` and `points`. If the innings ends before the over is bowled, it becomes `status: "void"` with 0 points. An over cut short by the end of the innings is scored on the runs it produced.

**Errors**

| Status | Body | When |
|---|---|---|
| 400 | `{ "error": "Validation failed", "details": [...] }` | bad `innings`, `over` or `bucket` (all problems listed), or `over` beyond the match's overs |
| 401 | `{ "error": "Authentication required" }` | no token, or an invalid/expired token |
| 403 | `{ "error": "Fan access required" }` | an admin |
| 404 | `{ "error": "Match not found" }` | unknown match |
| 409 | `{ "error": "Match is not live" }` | scheduled or completed match |
| 409 | `{ "error": "Predictions are only open for the current innings" }` | |
| 409 | `{ "error": "Predictions for this over are closed" }` | the over's first delivery has been committed |
| 409 | `{ "error": "Prediction already submitted for this over" }` | also when the same fan sends several requests at once: exactly one is stored |

**Example**
```powershell
curl.exe -X POST http://localhost:5000/api/matches/demo/predictions -H "Authorization: Bearer <fan token>" -H "Content-Type: application/json" -d '{\"innings\":1,\"over\":5,\"bucket\":\"6-10\"}'
```

### `GET /api/matches/:id/predictions/me?cycle=<n>`

The logged-in fan's own predictions for one cycle of the match, so a client can show which bucket was picked for each over and how it was scored. The user always comes from the token: a user ID in the query string is ignored, and another fan's predictions are never returned.

- **Auth:** fan only (`Authorization: Bearer <fan token>`). An admin gets 403.
- **`cycle`:** optional. Defaults to the match's **current** cycle. When given, a single string of digits, a whole number of 1 or more (at most `9007199254740991`). A cycle with no predictions (an earlier one the fan didn't play, or one that hasn't started) returns an empty list.
- **Order:** by innings, then over. At most two innings of overs exist per cycle, so there is no paging.

**200 OK**
```json
{
  "matchId": "demo",
  "cycle": 3,
  "predictions": [
    {
      "id": "6771b2c3d4e5f60123456789", "matchId": "demo", "cycle": 3, "innings": 1, "over": 4,
      "bucket": "6-10", "status": "scored", "points": 10, "actualRuns": 8, "actualBucket": "6-10",
      "createdAt": "2026-12-26T10:00:00.000Z", "scoredAt": "2026-12-26T10:03:12.000Z"
    },
    {
      "id": "6771b2c3d4e5f6012345678a", "matchId": "demo", "cycle": 3, "innings": 1, "over": 5,
      "bucket": "11+", "status": "pending", "points": 0, "actualRuns": null, "actualBucket": null,
      "createdAt": "2026-12-26T10:00:05.000Z", "scoredAt": null
    }
  ]
}
```

With no predictions: `{ "matchId": "demo", "cycle": 3, "predictions": [] }`.

Each item has the same fields as the `prediction` returned by `POST /predictions`:

| Field | Meaning |
|---|---|
| `over` | 0-based, like `over` in ball messages (over `4` is shown as `4.x`, the fifth over) |
| `bucket` | The fan's pick: `"0-5"`, `"6-10"` or `"11+"` |
| `status` | `"pending"` (the over hasn't finished), `"scored"` (settled on the runs the over produced, extras included) or `"void"` (the innings ended before the over was bowled) |
| `points` | `10` exact, `3` neighbouring bucket, `0` otherwise; `0` while pending and for void |
| `actualRuns`, `actualBucket` | The over's runs and bucket once scored; `null` while pending and for void |
| `createdAt`, `scoredAt` | When the prediction was made and settled (`scoredAt` is `null` while pending) |

**Errors**

| Status | Body | When |
|---|---|---|
| 400 | `{ "error": "Validation failed", "details": ["cycle must be a whole number of 1 or more"] }` | `cycle` is `0`, negative, a decimal, not digits, empty, `1e3`, given twice, or above the largest safe integer. Checked before the match is looked up. |
| 401 | `{ "error": "Authentication required" }` or `{ "error": "Invalid or expired token" }` | no token, or a bad or expired token |
| 401 | `{ "error": "User no longer exists" }` | a valid token whose account has been deleted (see [Errors from protected endpoints](#errors-from-protected-endpoints-used-by-later-modules)) |
| 403 | `{ "error": "Fan access required" }` | an admin |
| 404 | `{ "error": "Match not found" }` | unknown match |

**Example**
```powershell
curl.exe http://localhost:5000/api/matches/demo/predictions/me -H "Authorization: Bearer <fan token>"
```

### `GET /api/matches/:id/leaderboard?limit=<n>`

- **Auth:** none (public)
- **Query:** `limit` optional, whole number 1–100, default 50

**200 OK**
```json
{
  "matchId": "demo",
  "leaderboard": [
    { "rank": 1, "userId": "6771…", "name": "Asha", "points": 23, "predictions": 4, "exact": 2, "adjacent": 1 },
    { "rank": 2, "userId": "6772…", "name": "Ravi", "points": 13, "predictions": 3, "exact": 1, "adjacent": 1 },
    { "rank": 2, "userId": "6773…", "name": "Zoya", "points": 13, "predictions": 2, "exact": 1, "adjacent": 1 }
  ]
}
```

- Points are summed from **settled** predictions (`scored` and `void`), across every cycle of the match. Pending predictions don't count yet; fans with no settled predictions are not listed.
- Ranked by points. **Equal points share a rank** (1, 2, 2, 4). Within a tie, more exact predictions come first, then name.
- Only the display name is exposed, never the email.

**Errors:** `400` for an invalid `limit`, `404` `{ "error": "Match not found" }`.

---

## WebSocket

Live balls, chat messages and commentary lines: `/ws?matchId=<id>&since=<seq>`. See [WEBSOCKET_FLOW.md](WEBSOCKET_FLOW.md) for messages, close codes and the replay guarantees.

---

## Fan chat

### `POST /api/matches/:id/chat` (fan only)

Header `Authorization: Bearer <token>` of a **fan** account. Body:

```json
{ "text": "What a shot!" }
```

Only `text` is read. Any `user`, `userId` or `name` in the body is ignored: the sender is always the logged-in user, and the display name is copied from the account. `text` must be a string; control characters are removed, whitespace is collapsed, and 1 to 280 characters must remain.

Checks run in this order: authentication (401/403) → validation (400) → match exists (404) → **rate limit, 5 messages per 10 s per fan** (429) → moderation (422 or 503) → stored → sent to WebSocket clients.

**201 Created**
```json
{
  "message": {
    "id": "6780…", "matchId": "demo",
    "user": { "id": "6771…", "name": "Asha" },
    "text": "What a shot!", "createdAt": "2026-12-26T10:00:00.000Z"
  }
}
```

The same object is pushed to every WebSocket client of the match as `{ "type": "chat", ... }`.

| Status | Body | When |
|---|---|---|
| `400` | `{ "error": "Validation failed", "details": [...] }` | `text` missing, not a string, empty, or over 280 characters |
| `401` / `403` | `Authentication required` / `Fan access required` | No token, bad token, or an admin account |
| `404` | `{ "error": "Match not found" }` | Unknown match |
| `422` | `{ "error": "Message rejected by moderation" }` | Abusive (blocklist or AI) |
| `429` | `{ "error": "Too many chat messages; slow down", "retryAfterSeconds": 4 }` plus a `Retry-After` header | A sixth attempt within 10 s. Rejected messages count too. |
| `503` | `{ "error": "Chat moderation is temporarily unavailable" }` | The AI timed out, is rate-limited, is down or not configured. The message is not stored. |

### `GET /api/matches/:id/chat?limit=<n>` (public)

The latest `limit` approved messages (1 to 100, default 50), **oldest first**. Clients load this when they connect or reconnect, because chat is not replayed over the WebSocket.

```json
{ "matchId": "demo", "messages": [ { "id": "…", "matchId": "demo", "user": { "id": "…", "name": "Asha" }, "text": "…", "createdAt": "…" } ] }
```

**Errors:** `400` for an invalid `limit`, `404` for an unknown match.

---

## Commentary

### `GET /api/matches/:id/commentary?since=<seq>&limit=<n>` (public)

Commentary lines of the match's **current cycle**, one per ball, after `since`. `since` follows the same rules as `GET /balls` (digits, at most the latest seq, default 0). `limit` (1 to 500, default 200) counts **balls** scanned.

**200 OK**
```json
{
  "matchId": "demo",
  "cycle": 3,
  "commentary": [{ "seq": 101, "text": "5.3 Vikram Nair to Karthik Raman, FOUR. 47/2", "source": "template", "createdAt": "…" }],
  "nextSince": 101,
  "pendingSeq": 102,
  "latestSeq": 103,
  "hasMore": true
}
```

**The cursor never moves past a ball whose line isn't ready.** The server goes through the balls after `since` in order and stops at the first one that is **pending** (claimed, still being written) or has **no row yet** (for example a ball committed a moment ago). A ball like that is never treated as permanently missing: the live path, the retry and the recovery sweeper guarantee every ball gets a line. Ready lines after it are held back until it resolves.

| Field | Meaning |
|---|---|
| `nextSince` | The `since` to use next: the last seq of the continuous run of ready lines (unchanged if the first ball is unresolved) |
| `pendingSeq` | The first unresolved ball, or `null` |
| `latestSeq` | The newest committed ball |
| `hasMore` | `true` if a ball is unresolved or the page was full |
| `cycle` | The cycle the lines belong to. A `since` from an earlier cycle starts at the current one. |

`source` is `"ai"` (notable balls) or `"template"`. Example: with 101 ready, 102 pending and 103 ready, `since=100` returns `[101]` with `nextSince: 101` and `pendingSeq: 102`. Once 102 is ready, `since=101` returns `[102, 103]`.

**Client flow:** open the WebSocket first, then page from the same `since` using `nextSince`. Fetch again at once if the page was full. If `pendingSeq` is set, retry after about 2 s, or sooner when a live `commentary` message for it arrives. Remove duplicates by `seq`, because a line can arrive live and in a page.

**Errors:** `400` for an invalid `since` or `limit`, `404` for an unknown match.

---

## Ask the Match

### `POST /api/matches/:id/ask` (any logged-in user)

Header `Authorization: Bearer <token>`. Body `{ "question": "How many has Raman scored?" }`: a string of 1 to 300 characters after control characters are removed. **Rate limit: 3 questions per 30 s per user.**

The answer is built by the server from stored data only; the AI only picks an answer type and the fact IDs. See [AI_INTEGRATION.md](AI_INTEGRATION.md#ask-the-match-askservicejs-matchfactsjs).

**200 OK, answered**
```json
{
  "matchId": "demo",
  "question": "How many has Raman scored?",
  "answered": true,
  "answerType": "batter_stats",
  "answer": "Karthik Raman: 54 off 38 balls, 6 fours, 2 sixes, not out.",
  "facts": [{ "id": "bat.2.karthik-raman", "kind": "batter", "text": "Karthik Raman (innings 2) 54 off 38, 6x4 2x6, not out" }]
}
```

**200 OK, refused**
```json
{
  "matchId": "demo",
  "question": "Did Raman dominate the bowling?",
  "answered": false,
  "answerType": null,
  "answer": "I can't answer that from this match's data.",
  "reason": "insufficient_data",
  "facts": []
}
```

The supported `answerType` values are `match_status`, `score`, `chase`, `result`, `batter_stats`, `bowler_stats`, `fall_of_wickets`, `extras`, `over_summary`, `ball_event`, `top_scorer` and `best_bowling`.

| `reason` | When |
|---|---|
| `insufficient_data` | The database doesn't hold the answer (opinions, predictions, the toss, career records, earlier cycles…) |
| `unsupported_question` | The question needs an answer type that isn't supported |
| `invalid_selection` | The AI picked facts that fail the server's checks, or its answer was malformed |
| `incomplete_history` | The stored balls don't add up to the stored scoreboard |
| `history_too_large` | The current cycle has more than 1,000 balls (the safe limit; history is never truncated) |

**Errors:** `400` invalid question, `401` no or bad token, `404` unknown match, `429` `{ "error": "Too many questions; try again shortly", "retryAfterSeconds": n }`, `503` `{ "error": "Ask the Match is temporarily unavailable" }` (the AI timed out, is rate-limited, is down or not configured).
