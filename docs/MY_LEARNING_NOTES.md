# My Learning Notes

Plain-language explanations of how Krikbuzz Live works, written for walkthrough preparation.

---

## Module 1: Backend foundation

- **`app.js` vs `server.js`:** `app.js` builds the Express app, like a recipe. `server.js` actually cooks it: it checks settings, connects to MongoDB, then starts listening. Tests use only the recipe, so they don't need a real database or port.
- **Central error handler:** any code can `throw new ApiError(404, 'Match not found')`. Express 5 catches it, even inside `async` functions, and `errorHandler` turns it into `{ "error": "Match not found" }` with status 404. One place decides how every error looks.
- **Fail fast:** if `MONGODB_URI` or `JWT_SECRET` is missing, or Atlas rejects the login, the server exits immediately with a clear message instead of half-working.

---

## Module 2: Authentication and roles

### The big picture
- **Authentication** answers *who are you?* Login proves it, and the server hands back a token.
- **Authorization** answers *what may you do?* Fans and admins get different permissions.

### Why passwords are hashed with bcrypt
We never store the password itself. bcrypt turns `secret123` into something like `$2b$10$Q9...`:
- It is **one-way**: you can't turn the hash back into the password.
- It adds a random **salt**, so two users with the same password get different hashes.
- It is **deliberately slow** (cost 10 ≈ 1,024 rounds). One login barely notices, but an attacker trying millions of guesses on a stolen database is slowed down a lot.

At login, `bcrypt.compare(typedPassword, storedHash)` re-hashes the typed password with the same salt and checks whether the results match.

### What a JWT is
A JWT (JSON Web Token) is a signed note with three parts, `header.payload.signature`:
- **payload:** `{ "sub": "<user id>", "role": "fan", "iat": <issued at>, "exp": <expires> }`. Anyone can read it (it's only base64), so never put secrets in it.
- **signature:** made with our `JWT_SECRET`. If someone edits the payload, for example changing `fan` to `admin`, the signature no longer matches and `jwt.verify` rejects it.

The server stores no sessions. The client sends `Authorization: Bearer <token>` with each request, and the server checks the signature.

### Signup, step by step
1. The client sends `POST /api/auth/signup` with `{ name, email, password }`.
2. `express.json()` parses the body into `req.body`.
3. The `authRoutes` router sends it to `authController.signup`.
4. `validateSignupBody` checks every field and collects all the problems. If there are any, it throws a **400** with the list. It returns only `name`, `email` (trimmed and lowercased) and `password`. **`role` is thrown away here.**
5. `authService.signupFan` hashes the password with bcrypt, then calls `User.create({ ..., role: 'fan' })`. The role is hard-coded, so signup can never create an admin.
6. If the email already exists, MongoDB's **unique index** rejects the insert with error code 11000, and we turn that into **409**. Because the database enforces this, even two signups at the exact same moment can't both succeed.
7. `createAuthToken(user)` signs a JWT.
8. The controller replies **201** with `{ token, user }`. `res.json` calls the model's `toJSON`, which removes `passwordHash`, `_id` and `__v`.

### Login, step by step
1. The client sends `POST /api/auth/login` with `{ email, password }`.
2. `validateLoginBody` checks the fields (**400** if missing or invalid). It also rejects objects like `{ "$ne": null }`, a classic NoSQL-injection trick, because `email` must be a string.
3. `User.findOne({ email }).select('+passwordHash')` loads the user, explicitly asking for the hidden hash.
4. `bcrypt.compare` checks the password. If no user was found, we still compare against a dummy hash, so the response takes the same time either way.
5. Wrong email or wrong password both return the same **401** `Invalid email or password`. Attackers can't learn which emails are registered.
6. On success: **200** with `{ token, user }`.

### How a protected request is checked (`requireAuth`)
1. Read the `Authorization` header and expect `Bearer <token>`. If it's missing, return **401** `Authentication required`.
2. `verifyAuthToken` calls `jwt.verify` with our secret, accepting only HS256. A bad signature, a different secret or an expired token returns **401** `Invalid or expired token`.
3. Look up the user by `sub` (the user id) in MongoDB. If the user was deleted, return **401** `User no longer exists`.
4. Put the user on `req.user` and call `next()`.

### How admin-only access works (`requireAdmin`)
It runs after `requireAuth`: `router.post('/x', requireAuth, requireAdmin, handler)`. If `req.user.role !== 'admin'`, it returns **403** `Admin access required`.

- **401 vs 403:** 401 means we don't know who you are. 403 means we know, and you're not allowed.
- **Why the role comes from the database and not the token:** if an admin is demoted, their old token still says `admin`. Reading the role from the database removes their access at once. A test checks exactly this.

### Where admins come from
Public signup only creates fans. `npm run create-admin` reads `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env` and creates that account as admin (or promotes it if it already exists). There is no HTTP route for this, so nobody on the internet can create an admin.

### Security checklist (likely walkthrough questions)
| Risk | How it is handled |
|---|---|
| Database leak exposes passwords | Only bcrypt hashes are stored |
| Hash sent to the client | `select: false` and a `toJSON` transform, with tests checking it |
| Fan signs up as admin | `role` is dropped by the validator and hard-coded to `fan` |
| Forged or edited token | Signature check with `JWT_SECRET`; HS256 only |
| Stolen old token | It expires (`JWT_EXPIRES_IN`); deleted users are rejected |
| Discovering which emails exist | Same 401 message and similar timing for both failure cases |
| NoSQL injection (`{ "$ne": null }`) | Validators require plain strings |
| Duplicate accounts in a race | Unique index in MongoDB |
| Passwords over 72 bytes silently cut by bcrypt | Rejected with 400 |
| Secrets in git | `.env` is git-ignored; only `.env.example` is committed |

**Known limits (honest list):**
- No rate limit on login yet, so brute-force attempts aren't throttled.
- No logout or token revocation. A token stays valid until it expires unless the user is deleted.
- The token is stored by the frontend (likely in `localStorage`), so XSS protection in the React app matters.

### Testing approach
- `mongodb-memory-server` starts a real but temporary MongoDB just for the tests, so they never touch Atlas.
- It is pinned to MongoDB **7.0.14** because the default 8.x binary crashes on this Windows machine.
- Because the middleware isn't used by any real endpoint yet, the tests mount it on a tiny test-only Express app.

---

## Module 3: Matches, balls and the scoring engine

### The big picture
- A **Match** document is the scoreboard: teams, status, the two innings totals, and a counter called `lastSeq`.
- A **Ball** document is one delivery. Balls are only ever added, never changed, so together they form the match's history.
- The **scoring engine** (`scoringEngine.js`) is plain functions with no database access. Given a score and a delivery, it returns the new score. Because it doesn't touch MongoDB, it's quick to test and anything can reuse it.
- The **match service** (`matchService.js`) connects the two: it validates the delivery, works out the new score with the engine, and saves everything.

### Why there's a `publicId`
MongoDB gives every document an `_id` like `6770a1f2c3d4e5f601234567`. The competition wants a readable, permanent match ID: `demo`. So each match has a `publicId`:
- **Unique:** the database refuses a second `demo`.
- **Immutable:** it can never be renamed, so clients' links and subscriptions never break.
- **Clients only see `publicId`.** Inside the database, a Ball points to its Match by `_id` (field name `match`). Routes turn `demo` into the document with one indexed lookup: `findMatchByPublicId`.

### How a delivery is scored
| Delivery | Runs added | Counts as one of the 6 balls? | Extras counter |
|---|---|---|---|
| Dot, 1, 2, 3, 4, 6 | the batter's runs | yes | none |
| Wide | 1 penalty + any runs taken | **no** (bowled again) | wides |
| No-ball | 1 penalty + runs off the bat | **no** | noBalls (+1) |
| Bye / leg-bye | the runs taken | yes | byes / legByes |
| Wicket | whatever runs were completed | depends on the delivery | none |

Worked examples, starting from 45/2 after 6.2 overs (38 legal balls):
- A **four** gives 49/2 after 6.3 overs. Run rate = 49 × 6 / 39 = **7.54**.
- A **wide** gives 46/2, still 6.2 overs, because a wide isn't a legal ball.
- A **no-ball hit for 4** gives 50/2 (1 + 4), still 6.2 overs.
- **2 byes** give 47/2 after 6.3 overs. The batter gets nothing, and `extras.byes` goes up by 2.

**Overs** are written as `completed overs . balls`: 38 legal balls is `6.2`. **Run rate** is runs per over, `runs × 6 / legalBalls`.

The server only accepts **what happened** on a delivery (`batterRuns`, `extraType`, `extraRuns`, `wicket`, names). It **calculates** everything else: `seq`, `cycle`, `innings`, `over`, `ballInOver`, `totalRuns`, `isLegal` and `scoreAfter`. A client can't fake a score.

Unsupported situations are rejected or simply not modelled, and are listed in `BACKEND_GUIDE.md` (for example byes off a no-ball, free hits, penalty runs).

### What `seq` is and why it matters
Every ball gets a sequence number: 1, 2, 3, … per match. Later, a fan whose connection drops will reconnect and say "I last saw ball 41", and the server will send 42 onwards. That only works if seq numbers are **never duplicated, never skipped, and never reset**.

How that's guaranteed:
1. `lastSeq` is stored on the Match document. `$inc` increases it **atomically**, meaning MongoDB does the read-and-add as one indivisible step.
2. A **unique index** on `{ match, seq }` is a safety net: the database refuses two balls with the same seq.
3. Because `lastSeq` is in the database, not in memory, a server restart just carries on counting.

### What a transaction is, and why we use one
Saving a delivery touches **two documents**: the new Ball and the Match scoreboard. Without a transaction, the server could crash after saving the ball but before updating the score, leaving them out of step.

A **transaction** groups writes into "all or nothing":
```
start transaction
  lastSeq + 1        (Match)
  insert the Ball
  update the score   (Match)
commit   ← only now does anyone see the changes
```
If anything fails, MongoDB **rolls back** every step, including the `lastSeq` increase. A test checks this: it forces the Ball insert to fail, then confirms that `lastSeq` and the score didn't change.

**Two deliveries at the same moment:** both try to change the same Match first. MongoDB lets one finish and makes the other retry, so deliveries are applied one at a time. A test fires 25 at once and checks the seq numbers come out as exactly 1–25.

**Why side effects stay outside the transaction:** a transaction can be retried, so code inside it may run twice. Sending a WebSocket message or calling Gemini twice would be wrong, so those happen only after the transaction has committed.

**What transactions need:** a MongoDB *replica set*. Atlas always provides one, and the tests start a small in-memory replica set (`MongoMemoryReplSet`).

### Innings and results
- Innings 1 ends at **10 wickets** or when **all the overs** are bowled. Innings 2 starts straight away with the teams swapped.
- Target = first-innings runs + 1.
- If the chasing team reaches the target, they win **by wickets** (10 − wickets lost, but at least 1: a run out on the winning ball still counts as a wicket, and "won by 0 wickets" would make no sense).
- If they're all out or run out of overs first, the team batting first wins **by runs** (the difference), unless the scores are level, which is a **tie**.

### The looping demo match (cycles)
The demo match must always be `demo` and keep playing forever. Every replay is a new **cycle**:
- `startMatch('demo')` on a finished match increases `cycle`, resets the score, and **leaves `lastSeq` alone**.
- So if cycle 1 used seq 1–812, cycle 2 starts at 813. A fan reconnecting with "I last saw 810" gets 811 and 812 (end of cycle 1), then 813 onwards (cycle 2), with nothing missed or repeated.
- Every ball stores its `cycle`, so statistics for "this match" only look at the current cycle.

### Likely walkthrough questions
| Question | Short answer |
|---|---|
| Why not use `max(seq) + 1`? | Two requests can read the same max at the same moment and both pick the same seq |
| Why not keep a counter in memory? | It's lost on restart and not shared if two servers run |
| Why is `scoreAfter` stored on every ball? | Each ball can be shown, replayed or used for commentary on its own, without recalculating the whole innings |
| Why does the Ball use the `_id` and not `"demo"`? | `_id` is the database's fixed reference. `publicId` is for people and clients, and is looked up once per request. |
| Why `Object.hasOwn(DELIVERY_RULES, extraType)` instead of `DELIVERY_RULES[extraType]`? | Every object inherits keys like `toString`, so a plain lookup would treat `"toString"` as a delivery type and crash. `Object.hasOwn` only accepts the five real keys. |
| What if Atlas isn't a replica set? | It always is. A standalone MongoDB would make deliveries fail clearly rather than save inconsistent data. |

---

## Module 4: Match REST APIs

### The two endpoints
- `GET /api/matches` answers "which matches are there, and what's the score?" It returns `{ "matches": [...] }`.
- `GET /api/matches/:id/balls?since=N` answers "give me every ball after ball N". It returns `{ "balls": [...] }`, oldest first.

Both are **public**: a fan can watch the score without logging in. They only read data, so there's nothing to protect.

### What `since` means
`since` is "the last ball I already have". The server returns every ball with a **bigger** `seq`.
- A new visitor sends nothing (or `since=0`) and gets the whole history.
- A fan whose connection dropped after ball 41 sends `since=41` and gets 42, 43, … with nothing missed and nothing repeated.
- Because `seq` is never reset (Module 3), this works even across a demo cycle.

### How one request flows
```
GET /api/matches/demo/balls?since=10
→ route matches "/:id/balls"            (id = "demo")
→ controller checks since               ("10" → 10, or 400)
→ service finds the match by publicId   (404 if unknown)
→ Ball.find({ match: <its _id>, seq: { $gt: 10 } }).sort({ seq: 1 })
→ serializer keeps only the public fields
← 200 { "balls": [ ...seq 11, 12, 13... ] }
```

### Why the index matters
The unique `{ match: 1, seq: 1 }` index from Module 3 stores balls already ordered by match, then seq. MongoDB jumps straight to "this match, seq above 10" and reads forward, so it never has to scan other matches' balls or sort in memory.

### Why serializers (allowlists)
Sending a database document straight to the client would also send `_id`, `__v` and the internal `match` ObjectId. A serializer builds a new object with **only** the fields we list. If someone adds a field to the model later, it stays private until it is added to the serializer on purpose.

### Validating `since`
Query values arrive as text. Only a single string of digits is accepted (`"0"`, `"10"`). `-1`, `1.5`, `abc`, `1e3`, an empty value, or `since` given twice all return 400. That also blocks query injection: the value reaching MongoDB is always a plain number, never an object like `{ "$gt": ... }`.

### The `demo` match at startup
`server.js` calls `ensureDemoMatch()` after connecting. It creates `demo` only if it's missing (an upsert with `$setOnInsert`), so restarting the server any number of times never duplicates or resets it.

### Likely walkthrough questions
| Question | Short answer |
|---|---|
| Why `$gt` and not `$gte`? | `since` is the last ball the client **has**, so it must not be sent again |
| Why is there no limit on balls? | The contract asks for every ball after `since`. The cost is that a full-history request grows with the demo. |
| How do you stop one match's balls showing up in another? | The query filters on the match's own `_id`, and a test checks two interleaved matches |
| What does an unknown match return? | 404 `Match not found`. A bad `since` returns 400. A database failure returns 500 without internal details. |
| What about a broken URL like `/api/matches/%E0%A4%A/balls`? | Express can't decode the `%` sequence and raises a `URIError` marked as 400. `errorHandler` maps it to 400 `Invalid URL encoding`; before that fix, it fell through to the generic 500. |
| Why check `Number.isSafeInteger`? | Above 9007199254740991 JavaScript numbers lose precision, so `since` could silently become a different number. Such values are rejected with 400. |
| Why are live matches listed first? | That's what a fan wants to see. Newest first within each status. |
| What are `overs`, `runRate` and `target` in the list? | Calculated by the scoring engine when the response is built, not stored |
