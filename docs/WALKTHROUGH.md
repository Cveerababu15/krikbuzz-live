# Competition walkthrough (20 minutes)

A script for the technical walkthrough and the recorded video. Everything shown runs on the deployed app:

- Frontend: https://krikbuzz-live-flame-three.vercel.app/
- Backend: https://krikbuzz-live-bnul.onrender.com/ (health: `/health`)

## Before recording (10 minutes ahead)

- [ ] Open `/health` and confirm `"status":"ok"` and `"database":"connected"`. On a free Render instance the first request after a sleep takes about 15 s.
- [ ] Open the match and confirm the score is moving (a ball every 2.5 s). If not, log in as admin and press **Start / resume**.
- [ ] Check where the playthrough is. A new one starts when a match ends; avoid recording predictions right at an innings break.
- [ ] Two browsers (or one normal and one private window): the **admin** in one, a **test fan** in the other. A phone for the mobile view.
- [ ] Gemini: chat moderation and Ask use the production quota. If the AI is unavailable, chat says so (it fails closed) and commentary falls back to templates; show that as a designed behaviour rather than an error.
- [ ] Keep the GitHub repository and `docs/` open in a tab.

## Script

| Time | Section | Show | Say |
|---|---|---|---|
| 0:00–1:30 | 1. Introduction | The live match on desktop and phone | Real-time cricket match centre: live scores over WebSocket, over predictions, a leaderboard, moderated fan chat, AI commentary and data-grounded Q&A. MERN stack, deployed on Vercel, Render and Atlas. |
| 1:30–3:30 | 2. Architecture | `docs/ARCHITECTURE.md` diagram | One Node process: Express REST, `ws` WebSocket, the ball simulator and an in-process event bus. Every ball is written in a MongoDB transaction and then fanned out to WebSocket clients, prediction settlement and commentary. |
| 3:30–5:00 | 3. Authentication | Sign up the fan; log in the admin; the Admin link appears only for the admin | bcrypt (cost 10), HS256 JWT with the algorithm pinned, the role read from the database on every request, so a deleted or demoted user loses access immediately. Signup always creates a fan; the only way to an admin is a local script that never overwrites accounts. |
| 5:00–7:00 | 4. Live scoring | Scorebug, this-over strip, timeline, Scorecard tab | The simulator bowls through a scoring engine: wides and no-balls are not legal balls, byes don't count against the bowler, the scorecard is derived from the ball log and hidden if it doesn't add up to the official totals. |
| 7:00–8:30 | 5. WebSocket and reconnection | Turn off Wi-Fi for 10 s, then on | Clients reconnect with `since = last seq`; the server replays exactly the missed balls, in order, with no duplicates. A gap triggers a resync; a rejected `since` (after a database reset) reloads over REST. |
| 8:30–10:00 | 6. Predictions | Fan picks the next over and a bucket; the over starts and closes; it is scored | An over locks at its first delivery (wides included), enforced on the server with over gates in a transaction. Exact bucket 10 points, neighbouring 3. Settlement runs when the over ends and is reconciled at startup. |
| 10:00–11:00 | 7. Leaderboard | Leaderboard tab | Ties share a rank; the fan's own row is highlighted; it refreshes after each over. |
| 11:00–12:30 | 8. Chat and moderation | Two windows chatting; a rate-limited send (5 per 10 s) | Every message is moderated by Gemini before it is stored and broadcast; if the AI is unavailable chat fails closed. Rate limits are per user and stored in MongoDB with a TTL. The text counter matches the server's cleaning rules. |
| 12:30–14:00 | 9. AI commentary | Commentary feed with **AI** labels on boundaries and wickets | Templates for every ball; the AI writes lines only for notable balls, with a 4 s timeout and a queue of three. A line is rejected if it contains a number that isn't in the ball's facts. |
| 14:00–15:30 | 10. Ask the Match | "What's the score?", "Who is the top scorer?", then an opinion question | The model only picks an answer type and fact IDs; the server checks them and writes the answer from stored data, with the facts shown. Unsupported questions are refused with a reason. |
| 15:30–17:00 | 11. Admin dashboard | `/admin`: heartbeat, health, AI activity, chat, leaderboard, Start / resume; the fan's "Access denied" | Built only on existing endpoints. The backend enforces admin-only actions; the frontend guard is convenience. |
| 17:00–18:00 | 12. Persistence | `docs/DATABASE.md`; restart story | Balls, commentary, chat, predictions and users are in Atlas. After a restart the simulator resumes in the same playthrough within seconds and clients recover with `since`. |
| 18:00–19:00 | 13. Security | `docs/TESTING.md` access-control checks | Server-side role checks, validation that rejects operator injection, 100 KB body limit, 1 KB WebSocket messages, slow-client protection, CSP on the frontend, no secrets in the repository. Known gaps: no login rate limit or WebSocket connection cap yet. |
| 19:00–20:00 | 14. Scaling to 100,000 users | `docs/ARCHITECTURE.md` scaling table | Today: one instance, suited to a demo audience. For 100,000 viewers: several WebSocket instances with Redis pub/sub, the simulator as a separate worker (the lease already allows only one), cached playthrough data and leaderboard, edge rate limits, and a paid AI quota. The protocol (`seq` and `since`) already supports this. |

## If something goes wrong

| Problem | What to do |
|---|---|
| The site shows errors at first | The backend is waking up; wait 15 s and reload. |
| The score isn't moving | Admin dashboard → Start / resume (it reports whether the server was already simulating). |
| Chat says moderation is unavailable | Gemini quota or outage: explain the fail-closed design; commentary keeps working with templates. |
| A prediction is rejected as closed | The over started; pick the next one (the form explains it). |

## Recording sequence

1. Start with the live match already running on desktop and phone (introduction).
2. Architecture slide or diagram.
3. Fan signup and admin login in two windows.
4. Live scoring and the scorecard.
5. Reconnection (network off and on).
6. A prediction placed before an over and scored after it; then the leaderboard.
7. Chat between the two windows, including the rate limit.
8. AI commentary and Ask the Match.
9. Admin dashboard and the fan's access denied.
10. Persistence, security and scaling with the docs open.
