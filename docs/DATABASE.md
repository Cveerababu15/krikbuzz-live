# Database

MongoDB Atlas, accessed through Mongoose. The connection is opened once in `server/src/config/database.js`.

- `bufferCommands` is off, so queries fail fast when disconnected.
- Server-selection timeout: 10 s.
- Indexes are built automatically by Mongoose (`autoIndex`) when the app starts.

## Collections

### `users` (model `User`, `server/src/models/User.js`)

| Field | Type | Rules |
|---|---|---|
| `_id` | ObjectId | automatic. Exposed in API responses as `id`. |
| `name` | String | required, trimmed, max 50 |
| `email` | String | required, **unique index**, lowercased, trimmed |
| `passwordHash` | String | required, bcrypt hash (cost 10), `select: false` so it is never loaded unless asked for |
| `role` | String | `"fan"` or `"admin"`, default `"fan"` |
| `createdAt`, `updatedAt` | Date | automatic (`timestamps: true`) |

**Indexes:** `_id` (default) and `email_1` (unique).

**Example stored document**
```json
{
  "_id": "665f1c2a9b1e8a0012345678",
  "name": "Asha Fan",
  "email": "asha@example.com",
  "passwordHash": "$2b$10$Q9...<53 chars>",
  "role": "fan",
  "createdAt": "2026-12-24T10:00:00.000Z",
  "updatedAt": "2026-12-24T10:00:00.000Z",
  "__v": 0
}
```

**How the password hash is kept out of responses**
1. `select: false` means normal queries do not load it.
2. The `toJSON` transform deletes it (along with `_id` and `__v`) whenever a user is sent with `res.json`.

**Queries used**
| Operation | Query | Index used |
|---|---|---|
| Signup | `User.create(...)` | unique `email_1` rejects duplicates (error code 11000, returned as 409) |
| Login | `User.findOne({ email }).select('+passwordHash')` | `email_1` |
| Protected request | `User.findById(sub)` | `_id` |
| Create admin | `User.findOneAndUpdate({ email }, ..., { upsert: true })` | `email_1` |

### `matches` (model `Match`, `server/src/models/Match.js`)

A Match document is both the match's identity and its live scoreboard.

| Field | Type | Rules |
|---|---|---|
| `publicId` | String | required, **unique index**, trimmed, lowercase, **immutable**, 2–40 characters, `^[a-z0-9]+(-[a-z0-9]+)*$`. The ID used by API routes and WebSocket messages. The permanent demo match is `"demo"` (`DEMO_MATCH_PUBLIC_ID`). |
| `teamA`, `teamB` | String | required, trimmed, max 50, must differ (ignoring case). `teamA` bats first. |
| `oversPerInnings` | Number | whole number 1–50, default 20 |
| `status` | String | `scheduled` / `live` / `completed`, default `scheduled` |
| `cycle` | Number | whole number ≥ 1, default 1. Increases each time a completed match is started again (the looping demo). |
| `currentInnings` | Number | 1 or 2, default 1 |
| `innings` | [Innings] | at most 2 |
| `lastSeq` | Number | whole number ≥ 0, default 0. The seq of the last recorded ball. **Only ever increases; never reset, even for a new cycle.** |
| `result` | String | e.g. `"Chennai won by 6 wickets"`, `"Mumbai won by 3 runs"`, `"Match tied"`; `null` until completed |
| `startedAt`, `completedAt` | Date | `null` until set |
| `createdAt`, `updatedAt` | Date | automatic |

**Innings** (embedded, no `_id`): `battingTeam`, `bowlingTeam`, `runs`, `wickets` (0–10), `legalBalls`, `extras: { wides, noBalls, byes, legByes }`, `isComplete`. The target is not stored; it is always `innings[0].runs + 1`.

**Indexes:** `_id`, `publicId_1` (unique), `status_1_createdAt_-1` (for listing live matches).

`toJSON` removes `_id` and `__v`; the public identifier is `publicId`.

```json
{
  "publicId": "demo",
  "teamA": "Mumbai Mavericks", "teamB": "Chennai Chargers",
  "oversPerInnings": 20, "status": "live", "cycle": 3, "currentInnings": 1,
  "innings": [{
    "battingTeam": "Mumbai Mavericks", "bowlingTeam": "Chennai Chargers",
    "runs": 45, "wickets": 2, "legalBalls": 38,
    "extras": { "wides": 3, "noBalls": 1, "byes": 2, "legByes": 0 },
    "isComplete": false
  }],
  "lastSeq": 812, "result": null,
  "startedAt": "2026-12-24T10:00:00.000Z", "completedAt": null,
  "createdAt": "2026-12-24T08:00:00.000Z", "updatedAt": "2026-12-24T10:02:09.000Z"
}
```

### `balls` (model `Ball`, `server/src/models/Ball.js`)

One document per delivery. Balls are never updated or deleted by the scoring code.

| Field | Type | Rules |
|---|---|---|
| `match` | ObjectId → Match | required. The **internal** reference; clients only ever see the match's `publicId`. |
| `seq` | Number | required, whole number ≥ 1, unique within the match |
| `cycle` | Number | required; copied from the match when the ball is recorded |
| `innings` | Number | 1 or 2 |
| `over` | Number | completed overs before this ball (whole number ≥ 0) |
| `ballInOver` | Number | 1–6: the legal-ball slot. A wide or no-ball takes the slot of the next legal ball, so `6.4 wd` is followed by the legal `6.4`. |
| `batterRuns` | Number | 0–6, default 0 |
| `extraType` | String | `none` / `wide` / `noBall` / `bye` / `legBye`, default `none` |
| `extraRuns` | Number | 0–5, default 0 |
| `totalRuns` | Number | `batterRuns + extraRuns`, calculated by the server |
| `isLegal` | Boolean | `false` for wides and no-balls, calculated by the server |
| `wicket` | `{ kind, playerOut }` or `null` | `kind`: `bowled` / `caught` / `lbw` / `runOut` / `stumped` |
| `batter`, `bowler` | String | optional player names |
| `scoreAfter` | `{ runs, wickets, legalBalls }` | the innings score after this ball |
| `createdAt` | Date | automatic (no `updatedAt`) |

**Indexes:** `_id`, `match_1_seq_1` (**unique**), and `match_1_cycle_1_innings_1_over_1`. The unique index stops two balls from ever sharing a seq in the same match, and it also serves the replay query `find({ match, seq: { $gt: since } }).sort({ seq: 1 }).limit(n)` (REST pages read `limit + 1`, at most 501; the WebSocket replay reads in pages too). The second index finds the balls of one over when predictions are scored, without scanning the match's whole history.

```json
{
  "match": "6770a1f2c3d4e5f601234567",
  "seq": 812, "cycle": 3, "innings": 1, "over": 6, "ballInOver": 2,
  "batterRuns": 4, "extraType": "none", "extraRuns": 0,
  "totalRuns": 4, "isLegal": true, "wicket": null,
  "batter": "R. Sharma", "bowler": "D. Chahar",
  "scoreAfter": { "runs": 45, "wickets": 2, "legalBalls": 38 },
  "createdAt": "2026-12-24T10:02:09.000Z"
}
```

### How a delivery is written (one transaction)

`recordDelivery` in `server/src/services/matchService.js` runs these steps inside a single MongoDB transaction:

1. `Match.findOneAndUpdate({ publicId, status: 'live' }, { $inc: { lastSeq: 1 } })`. The new `lastSeq` is this ball's `seq`.
2. `Ball.create(...)` with the derived `seq`, `cycle`, `innings`, `over`, `ballInOver`, totals and `scoreAfter`.
3. `match.save()` with the updated innings, and the innings or match transition if there is one.

It also writes over gates (see [Prediction locking](#prediction-locking)), but only in two cases: a delivery in the first legal-ball slot of an over marks that over's gate `started`, and a delivery that ends an innings before its last over marks the remaining overs `closed`. Other deliveries write no gate.

If any step fails, all three are undone, including the `lastSeq` increase, so seq numbers have no gaps. Transactions need a replica set: every MongoDB Atlas cluster is one, and the tests use `MongoMemoryReplSet`.

### Demo match cycles

The demo is one permanent Match with `publicId: "demo"`. When a playthrough ends, `startMatch('demo')` increases `cycle`, resets the innings, and **keeps `lastSeq`**. Cycle 1 might use seq 1–812 and cycle 2 then starts at 813. A client resuming with `since` therefore always gets the next balls in order, even across a restart. Every ball records its `cycle`, so queries for one playthrough filter on `{ match, cycle }`.

### Queries used by the match endpoints (Module 4)

| Endpoint | Query | Index |
|---|---|---|
| `GET /api/matches` | `Match.find().sort({ createdAt: -1 }).limit(100)`, then ordered by status in code | none needed for a small collection |
| `GET /api/matches/:id/balls` | `Match.findOne({ publicId })`, then `Ball.find({ match, seq: { $gt: since } }).sort({ seq: 1 }).limit(limit + 1)` (at most 501 documents) | `publicId_1`, then `match_1_seq_1` (filter, sort and limit; no in-memory sort) |

Both use `.lean()` (plain objects, no Mongoose documents) because they only read.

### `simulatorleases` (model `SimulatorLease`, `server/src/models/SimulatorLease.js`)

One document per simulated match. It decides which server process may commit deliveries for that match.

| Field | Type | Meaning |
|---|---|---|
| `_id` | String | The match's `publicId`, e.g. `"demo"` |
| `ownerId` | String | `<host>:<pid>:<random>` of the process holding the lease |
| `token` | Number | Fencing token: increases by 1 at every acquisition, never decreases |
| `expiresAt` | Date | MongoDB server time when the lease runs out (15 s after the last renewal) |

Documents are never deleted: releasing sets `expiresAt` to now and keeps the token, so a later holder always has a higher token. Every fenced delivery transaction also writes this document (the ownership check), so each simulated ball writes three documents in one transaction: lease, match and ball.

### Ball volume

While the simulator runs, the demo adds about one ball every 2.5 s: roughly **34,500 balls a day**. All ball history is kept (no pruning), because `GET /api/matches/:id/balls` promises replay from any `since` (page by page, at most 500 balls per request). Atlas storage is monitored separately. Measured in-memory averages: about 316 bytes per ball and 241 bytes per commentary line, before indexes.

### Database name

`MONGODB_URI` decides the database. A URI with no database path (`...mongodb.net/?retryWrites=...`) uses MongoDB's default database, `test`. To use a named database, put it in the path, e.g. `...mongodb.net/krikbuzz?retryWrites=...`.

### `predictions` (model `Prediction`, `server/src/models/Prediction.js`)

One document per fan per over predicted.

| Field | Type | Rules |
|---|---|---|
| `user` | ObjectId → User | required; always the logged-in fan |
| `match` | ObjectId → Match | required |
| `cycle` | Number | the match's cycle when the prediction was made |
| `innings` | Number | 1 or 2 |
| `over` | Number | whole number ≥ 0, **0-based** like `Ball.over` |
| `bucket` | String | `0-5` / `6-10` / `11+` |
| `status` | String | `pending` / `scored` / `void`, default `pending` |
| `actualRuns` | Number or null | runs the over produced (extras included), set when scored |
| `actualBucket` | String or null | bucket of `actualRuns` |
| `points` | Number | 0, 3 or 10, default 0 |
| `scoredAt` | Date or null | when it was settled |
| `createdAt`, `updatedAt` | Date | automatic |

**Indexes:**
- `match_1_cycle_1_innings_1_over_1_user_1` (**unique**): one prediction per fan per over, enforced by MongoDB even when the same fan sends several requests at once. Its prefix also serves settlement, which updates one over at a time.
- `match_1_status_1`: pending predictions of a match (settlement, startup reconciliation) and settled ones (leaderboard).

### `overgates` (model `OverGate`, `server/src/models/OverGate.js`)

One small document per over that has been predicted or bowled. It is what serializes a prediction with the first delivery of its over.

| Field | Type | Meaning |
|---|---|---|
| `match` | ObjectId → Match | required |
| `cycle` | Number | required |
| `innings` | Number | 1 or 2 |
| `over` | Number | 0-based, like `Ball.over` |
| `status` | String | `open` (predictions allowed), `started` (its first delivery committed), `closed` (the innings ended before it was bowled) |
| `predictions` | Number | increased by every accepted prediction: the write that conflicts. Not used by logic. |
| `startedAtSeq` | Number or null | seq of the delivery that started the over. Set when the gate becomes `started` and never overwritten by later deliveries in the same slot. |
| `createdAt`, `updatedAt` | Date | automatic |

**Indexes:** `match_1_cycle_1_innings_1_over_1` (**unique**), and a **TTL** index on `createdAt` (24 hours). A gate only matters while its over can still be predicted; an expired gate is recreated by the next write, and predictions also check the last stored ball, so expiry can never reopen an over that has started. Volume: about one or two gates per over bowled (plus up to 19 `closed` gates at an early innings end), removed after a day.

### Prediction locking

A prediction must not be accepted once the first delivery of its over has been committed. `createPrediction` runs one transaction:

1. Read the match (live? current innings? over within range?).
2. Read the last ball (`seq = lastSeq`) and check the over has not started.
3. Read the over's gate: if it exists and is not `open`, 409.
4. Insert the prediction (a duplicate fails here, before the gate is touched).
5. Upsert the gate with `$inc: { predictions: 1 }`.

The first delivery of the over upserts the same gate (status `started`). MongoDB never lets a transaction write a document that another transaction has changed since it started, or is changing now: one of them gets a write conflict and is retried from the start. So either the prediction commits first (and the delivery retries after it), or the prediction is retried, sees the over has started and returns 409. Matches are no longer written by predictions.

### How predictions are settled

When an over completes (its sixth legal ball) or an innings ends, `settlePendingPredictions(match)` scores every pending over of the match that can no longer change:

1. Sum `totalRuns` of the balls with that `{ match, cycle, innings, over }` (index above).
2. No balls (the innings ended first): `status: "void"`, 0 points.
3. Otherwise, for each bucket: `updateMany({ ..., bucket, status: "pending" }, { $set: { status: "scored", actualRuns, actualBucket, points, scoredAt } })`.

Every update matches `status: "pending"` only, so settling twice or from two places at once changes nothing the second time. At startup, `reconcilePendingPredictions()` runs the same function for every match that has pending predictions (`Prediction.distinct('match', { status: 'pending' })`), which settles overs whose event was missed, including the last over of a match.

### Leaderboard query

`Prediction.aggregate`: `$match { match, status: { $in: ["scored", "void"] } }` → `$group` by user (points, predictions, exact, adjacent) → `$lookup` users (name only) → `$sort { points: -1, exact: -1, name: 1 }` → `$limit`. It reads predictions only, never balls.

The chat collection will be added with its module.

### `chatmessages` (model `ChatMessage`, `server/src/models/ChatMessage.js`)

Approved chat messages only; rejected messages are logged, never stored.

| Field | Type | Rules |
|---|---|---|
| `match` | ObjectId → Match | required |
| `user` | ObjectId → User | required; always the logged-in fan |
| `userName` | String | copied from the account when sent |
| `text` | String | 1 to 280 characters, control characters removed |
| `createdAt` | Date | set by Mongoose |

Index: `{ match: 1, createdAt: -1, _id: -1 }` for "the latest n messages of a match".

### `ratelimits` (model `RateLimit`, `server/src/models/RateLimit.js`)

One document per scope and user: `_id` is `"chat:<userId>"` (5 per 10 s) or `"ask:<userId>"` (3 per 30 s).

| Field | Type | Meaning |
|---|---|---|
| `hits` | [Date] | Times of the allowed attempts still inside the window |
| `lastAllowed` | Boolean | Whether the latest attempt was allowed |
| `checkedAt` | Date | `$$NOW` of the latest attempt (used for `retryAfterSeconds`) |
| `expiresAt` | Date | One window after the latest attempt. A **TTL index** (`expireAfterSeconds: 0`) deletes the document then. |

Written only by one atomic `findOneAndUpdate` with an update pipeline and `upsert` (see `rateLimitService.js`). Because MongoDB updates one document one attempt at a time, simultaneous attempts can never let more than the limit through.

### `commentaries` (model `Commentary`, `server/src/models/Commentary.js`)

One commentary line per committed ball.

| Field | Type | Meaning |
|---|---|---|
| `match` | ObjectId → Match | required |
| `seq` | Number | the ball's seq |
| `cycle` | Number | the ball's cycle |
| `status` | String | `pending` (claimed, being written) or `ready` |
| `notable` | Boolean | wicket, four, six, end of innings or match |
| `text` | String | the line (`null` while pending) |
| `source` | String | `ai` or `template` |
| `reconciled` | Boolean | written by recovery (retry, sweeper, startup) |
| `claimedAt` | Date | when the row was inserted |

Indexes:
- **unique `{ match: 1, seq: 1 }`**: at most one line per ball, whoever tries (a retried event, another process, recovery). It also serves the commentary feed.
- `{ match: 1, status: 1, claimedAt: 1 }`: stuck pending rows.

A row becomes `ready` only through `updateOne({ match, seq, status: "pending" }, ...)`, so it is finished exactly once; only the caller whose update changed the row publishes the line.

### How the commentary feed reads (`commentaryFeed.js`)

1. The first ball of the current cycle (`find({ match, cycle }).sort({ seq: 1 })`).
2. Up to `limit` balls after `since` (`{ match, seq }` index).
3. The `ready` commentary rows in that seq range. Balls are read first, so a ball and its line written between the two reads can only make the page stop early, never skip.

### Ask the Match reads (`askService.js`)

`countDocuments({ match, cycle })`, then every ball of the current cycle, sorted by seq. Nothing is written except the rate-limit document.

## Storage growth and retention

**Measured** (2026-12-27): the real simulator and template commentary recorded 1,008 deliveries (4 playthroughs) into an in-memory replica set, then `collStats` was read.

| Collection | Average document | Indexes | Growth |
|---|---|---|---|
| `balls` | 322 bytes | 3 (`_id`, `{match, seq}` unique, `{match, cycle, innings, over}`) | one per delivery, kept forever |
| `commentaries` | 248 bytes | 3 (`_id`, `{match, seq}` unique, `{match, status, claimedAt}`) | one per delivery, kept forever |
| `overgates` | 168 bytes | 3 | one per over, **expires after 24 h** (TTL), so bounded |
| `matches` | 468 bytes | 3 | one per match |
| `chatmessages`, `predictions`, `users` | small | see above | grow with fan activity only |
| `ratelimits` | small | TTL on `expiresAt` | bounded |

**Estimate for continuous simulation** (one ball every 2.5 s = 34,560 a day):

- Document data: 34,560 × (322 + 248) bytes ≈ **20 MB a day**, plus index entries (roughly another 7–10 MB a day before compression).
- WiredTiger compresses data on disk, so the on-disk growth is lower, but how Atlas counts its quota depends on the plan. Check the plan's limit in the Atlas dashboard; on a 512 MB free tier, continuous simulation would reach the limit in roughly **3–7 weeks**.
- Production on 2026-12-27 held about 2,400 deliveries (about 1.4 MB of ball and commentary data).
- **Actual usage:** `npm run admin:check` (read only) prints the database's data, index and on-disk size and the document count of each collection.

**What grows without limit:** `balls` and `commentaries` (every playthrough is kept), and `chatmessages` and `predictions` with use. Old playthroughs are never shown in the UI (the match centre loads only the current cycle), but the **leaderboard sums predictions across all playthroughs**, so deleting old predictions would change it.

**Retention options (not implemented; each needs approval):**

1. **Keep the last N playthroughs** (recommended if storage becomes a problem): a periodic task deletes `balls`, `commentaries` and `chatmessages` of cycles older than the current one minus N. Predictions would be kept (or the leaderboard changed to the current playthrough first, which is an API behaviour change).
2. **TTL indexes on `createdAt`**: simple, but risky. If the simulator stopped for longer than the TTL, the current playthrough's balls would expire and the scoreboard would no longer match them.
3. **Do nothing and monitor** with `npm run admin:check`: fine for a competition period, because the database is far from any limit today.
