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

Collections for matches, balls, predictions and chat messages will be added with their modules.
