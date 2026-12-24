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
