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

**Indexes:** `_id`, and `match_1_seq_1` (**unique**). The unique index stops two balls from ever sharing a seq in the same match, and it also serves the reconnect replay query `find({ match, seq: { $gt: since } }).sort({ seq: 1 })`.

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

If any step fails, all three are undone, including the `lastSeq` increase, so seq numbers have no gaps. Transactions need a replica set: every MongoDB Atlas cluster is one, and the tests use `MongoMemoryReplSet`.

### Demo match cycles

The demo is one permanent Match with `publicId: "demo"`. When a playthrough ends, `startMatch('demo')` increases `cycle`, resets the innings, and **keeps `lastSeq`**. Cycle 1 might use seq 1–812 and cycle 2 then starts at 813. A client resuming with `since` therefore always gets the next balls in order, even across a restart. Every ball records its `cycle`, so queries for one playthrough filter on `{ match, cycle }`.

### Queries used by the match endpoints (Module 4)

| Endpoint | Query | Index |
|---|---|---|
| `GET /api/matches` | `Match.find().sort({ createdAt: -1 }).limit(100)`, then ordered by status in code | none needed for a small collection |
| `GET /api/matches/:id/balls` | `Match.findOne({ publicId })`, then `Ball.find({ match, seq: { $gt: since } }).sort({ seq: 1 })` | `publicId_1`, then `match_1_seq_1` (filter and sort) |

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

While the simulator runs, the demo adds about one ball every 2.5 s: roughly **34,500 balls a day**. All ball history is kept (no pruning), because `GET /api/matches/:id/balls` promises complete replay from any `since`. Atlas storage is monitored separately.

### Database name

`MONGODB_URI` decides the database. A URI with no database path (`...mongodb.net/?retryWrites=...`) uses MongoDB's default database, `test`. To use a named database, put it in the path, e.g. `...mongodb.net/krikbuzz?retryWrites=...`.

Collections for predictions and chat messages will be added with their modules.
