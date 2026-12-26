# Frontend Guide

**Status:** Batch 1 is done: foundation, themes, authentication, dashboard, live match centre and WebSocket live updates. Batch 2 is in progress: the live event foundation and **F7 AI commentary** are done; F6 fan chat, F4 predictions, F5 leaderboard and F8 Ask the Match are next. Batch 3 (polish) has not started.

The client lives in `client/`. It is a single-page React app built with Vite and served as static files (Vercel). It talks to the backend only through the documented REST API and the `/ws` WebSocket; nothing in the backend was changed for it.

## Stack

| Package | Why it is here |
|---|---|
| `react`, `react-dom` 19 | UI |
| `react-router` 7 | Routes, nested match-centre tabs, `viewTransition` page transitions. Version 7 because 8 needs Node 22.22+, and the development machine runs 22.15. |
| `axios` | One client with interceptors: bearer token, error normalisation, logout on 401 |
| `@fontsource/barlow`, `@fontsource/barlow-condensed` | Self-hosted fonts (Latin subset only), so there is no Google Fonts request and no layout shift |
| `tailwindcss` 4 + `@tailwindcss/vite` | Utility CSS configured in CSS (`@theme`), mapped onto CSS-variable themes |
| `vitest`, `jsdom`, Testing Library | Unit and component tests (see [TESTING.md](TESTING.md#frontend-client)) |
| `eslint` + react-hooks + react-refresh | Hook rules, which matter for the socket and effect code |

Left out on purpose: Redux/Zustand (contexts and one reducer per match are enough), TanStack Query (live data comes over the WebSocket), Framer Motion (CSS covers the motion), Socket.IO (the backend uses plain `ws`), UI kits, `jwt-decode` (three lines), date libraries (`Intl`).

## Running it

```powershell
cd client
npm install
copy .env.example .env.local
npm run dev
```

| Variable | Example | Notes |
|---|---|---|
| `VITE_API_BASE_URL` | `https://krikbuzz-live-bnul.onrender.com/api` | Includes `/api` |
| `VITE_WS_BASE_URL` | `wss://krikbuzz-live-bnul.onrender.com/ws` | `ws://` locally |

In development both default to the local backend (`http://localhost:5000`). A production build without them renders a "Configuration error" screen instead of calling localhost. Dev and preview servers use port 5173 because that is the backend's default `CLIENT_ORIGIN` (CORS).

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server on 5173 |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serves `dist/` on 5173 |
| `npm test` | Vitest, once |
| `npm run lint` | ESLint |

## Folder structure

```
client/
├── index.html                 loads /theme-init.js before the bundle
├── public/
│   ├── theme-init.js          sets data-theme before the first paint (no flash)
│   └── favicon.svg
├── vercel.json                SPA rewrite + security headers
├── vite.config.js             Vite + Tailwind plugin + Vitest config
└── src/
    ├── main.jsx               fonts, CSS, <App/>
    ├── App.jsx                ThemeProvider → AuthProvider → RouterProvider
    ├── app/                   router.jsx, NotFoundPage, RouteError
    ├── config/env.js          VITE_* variables, config error detection
    ├── api/                   client.js (axios), errors.js (ApiError), auth.js, matches.js, commentary.js,
    │                          chat.js, predictions.js (also the leaderboard), ask.js, system.js (/health)
    ├── live/matchSocket.js    native WebSocket client (no React)
    ├── live/liveEvents.js     typed event bus for chat and commentary messages
    ├── features/
    │   ├── auth/              AuthProvider, tokenStorage, RouteGuards, LogoutRoute, Login/Signup pages
    │   ├── theme/             ThemeProvider, themeStorage
    │   ├── matches/           DashboardPage, FeaturedMatch, MatchRow, useMatchList
    │   ├── commentary/        useCommentary, commentaryStore (reducer + selectors), CommentaryFeed, AiBadge
    │   ├── match-centre/      MatchCentrePage + tabs, useMatchCentre, matchStore (reducer),
    │   │                      cricket.js, scorecard.js, overCompletion.js (pure rules), components/
    │   ├── chat/              useChat, chatStore (reducer), ChatPanel, ChatMessageList, ChatComposer
    │   ├── predictions/       usePredictions, predictionRules, PredictionPanel, MyPredictions
    │   ├── leaderboard/       useLeaderboard, leaderboardRules, LeaderboardTable, LeaderboardView
    │   ├── ask/               useAsk, askRules, AskPanel, AskAnswer
    │   ├── account/           AccountPage (protected)
    │   └── admin/             AdminPage, useAdminOverview, adminRules (admin only)
    ├── components/            Button, TextField, StatusBadge, LiveDot, Skeleton, SignInPrompt,
    │                          EmptyState/ErrorState/Notice, SectionHeading, Logo, ThemeToggle, icons
    ├── layouts/AppShell.jsx   header, navigation, session notice, footer
    ├── hooks/                 usePageTitle, useDocumentVisible, useNow, useMediaQuery, useCountdown,
    │                          useOnConnectionLive
    ├── lib/                   cx, format (Intl), storage (safe localStorage), text (server-matching text cleaning)
    ├── styles/index.css       tokens, both themes, motion rules
    └── test/                  setup, ball factory, test JWTs
```

Feature folders own their components, hooks and logic. Cricket rules (`cricket.js`, `scorecard.js`) and the socket (`matchSocket.js`) are plain JavaScript with no React, so they are tested directly.

## Routes

| Path | Page | Access |
|---|---|---|
| `/` | Dashboard: featured match (live), other matches by status | public |
| `/matches/:matchId` | Match centre, **Live** tab (ball-by-ball timeline) | public |
| `/matches/:matchId/predict` | Predict an over, my predictions, top 10 | public; predicting needs a fan account |
| `/matches/:matchId/leaderboard` | Full leaderboard (top 50) | public |
| `/matches/:matchId/scorecard` | Scorecard tab (with the innings summary) | public |
| `/matches/:matchId/chat` | Fan chat (under 1024 px; at 1024 px and up it redirects to Live, as chat is in the side column) | public; posting needs a fan account |
| `/matches/:matchId/ask` | Ask the Match | public; asking needs an account (fan or admin) |
| `/matches/:matchId/info` | Match information tab (with the innings summary) | public |
| `/login`, `/signup` | Auth pages | signed-out only (`GuestOnly`) |
| `/account` | Profile and session | signed in (`RequireAuth`) |
| `/admin` | Admin dashboard (see below) | admin (`RequireAuth` + `RequireRole`) |
| `/logout` | Ends the session, goes home | anyone |
| `*` | 404 | public |

Following a match is public, like the API. Fan-only actions (predicting, posting in chat) sit inside the match centre: signed-out visitors see "Log in with a fan account to …" with Log in / Sign up links that return them to the same tab, and admins see a short note saying admin accounts can't do that (they can still read chat and ask questions).

## Design system

**Identity:** a broadcast scorebug meets the India jersey. Condensed uppercase headings, tabular figures so scores never jitter, dense but calm layouts. Borders separate content instead of stacks of shadowed cards. Corners are 4–8 px; only ball chips are round, because balls are.

**Typography:** Barlow Condensed 500/600/700 for headings, scores, overs and labels (`font-display`); Barlow 400–700 for body text (`font-sans`). Every number uses `tabular-nums`.

**Tokens:** all colours are CSS variables in `src/styles/index.css`, defined once for `:root` (light) and once for `[data-theme='dark']`, and exposed to Tailwind with `@theme inline` as semantic utilities (`bg-surface`, `text-ink`, `text-saffron-ink`, `bg-bug`…). Components never use raw colours, so a theme is changed in one place.

| Token | Light | Dark | Used for |
|---|---|---|---|
| `canvas` / `surface` / `surface-2` / `surface-3` | `#f4f6fa` / `#ffffff` / `#edf1f8` / `#e1e7f1` | `#060d1a` / `#0c1526` / `#121e33` / `#1a2841` | page, panels, raised areas |
| `line` / `line-strong` | `#d5ddea` / `#b4c1d6` | `#22314a` / `#34476a` | borders |
| `ink` / `ink-2` / `muted` | `#0a1730` / `#2e3d57` / `#55647d` | `#f2f5fa` / `#c8d2e3` / `#94a4bf` | text |
| `brand` / `brand-fill` | `#1846b4` / `#1846b4` | `#6ea2ff` / `#2b62d9` | India-jersey blue: links, active tab / buttons, four chips |
| `saffron` / `saffron-ink` | `#ff9933` / `#9a4c05` | `#ffa94d` / `#ffb86b` | six chips, highlights / saffron text |
| `green` / `green-ink` | `#138808` / `#0d6a05` | `#36c46b` / `#5ad888` | "live updates on", "not out" |
| `wicket` / `live` | `#c8102e` / `#d7263d` | `#db2c46` / `#db2c46` | wickets, errors / LIVE badge |
| `bug`, `bug-2`, `bug-ink`, `bug-muted`, `bug-accent` | navy band in both themes | slightly deeper navy | the scorebug |

`src/styles/contrast.test.js` parses both blocks and checks 29 text/background pairs per theme against WCAG AA (4.5:1 for text). It caught two dark-mode reds that were too light for white text; they were deepened.

**Dark mode is its own palette, not an inversion:** navy surfaces get lighter as they rise (instead of shadows), the blue is brighter for text and deeper for button fills, saffron and green are retuned for a dark background, and secondary text is a softer white.

**Signature components:**
- **Scorebug** (`Scorebug.jsx`): both teams with code tiles, the batting side emphasised in saffron, big score and overs, run rate, target and required rate during a chase ("Chennai Chargers need 42 runs from 26 balls"), an overs progress bar, and this over as ball chips. A short FOUR/SIX/WICKET ribbon appears for live boundaries and wickets.
- **Ball chips** (`BallChip.jsx`): solid dot for a dot ball, runs in neutral chips, 4 in blue, 6 in saffron, W in red, extras outlined (`1wd`, `nb`, `4nb`, `2b`, `1lb`). Each has a full screen-reader description ("5.3: OUT, K. Rao (Caught)").
- **Over timeline** (`OverTimeline.jsx`): overs newest first under their innings, bowler, runs and wickets per over, and an expandable ball-by-ball list with the score after each ball. The 8 latest overs show first; "Show all" reveals the rest.
- **Tricolour rule:** a 3 px saffron/white/green line at the top of the header and on the logo tile; the only flag element.
- **Chakra loader:** a 24-spoke wheel used as the spinner (static under reduced motion).

## Themes

1. `public/theme-init.js` runs in `<head>` before the bundle: it reads `localStorage['krikbuzz-theme']`, falls back to `prefers-color-scheme`, and sets `data-theme` and `color-scheme` on `<html>`. The page is painted in the right theme from the first frame. It is an external file, not an inline script, so the Content-Security-Policy can stay `script-src 'self'`.
2. `ThemeProvider` starts from that attribute, follows the OS setting until the user chooses, saves an explicit choice, and syncs across tabs (`storage` event).
3. Switching adds `.theme-switching` to `<html>` for 260 ms, which cross-fades colours. Elements never carry a permanent `transition: all`, which would slow every live update.

## Authentication

- **Storage:** the backend issues a 7-day bearer JWT with no cookies, refresh tokens or `/me` endpoint, so `{ token, user }` from login/signup is kept in `localStorage` (`krikbuzz-session`). The risk of XSS reading it is reduced by React's escaping, no `dangerouslySetInnerHTML` anywhere, and a strict CSP on Vercel.
- **Startup:** `readSession()` drops corrupt, malformed or expired sessions (expiry read from the JWT `exp`, with 30 s of margin). The payload is never trusted for anything else.
- **During use:** `AuthProvider` ends the session when the token expires while the page is open, and on any **401 from a request that carried a token** (the axios interceptor calls its handler). A 401 from login itself ("Invalid email or password") carries no token and is shown on the form. Sessions sync across tabs.
- **Guards:** `RequireAuth` redirects to `/login` and remembers where the user came from; after login they go back there (`safeRedirectPath` only accepts same-site paths, never `//host` or the auth pages). `RequireRole` shows a 403 page. `GuestOnly` keeps signed-in users off the auth pages.
- **Forms:** client checks mirror the backend (name 1–50 characters after trimming, valid email, password 6 characters to 72 **bytes**, measured with `TextEncoder`). Server `details[]` are mapped to their fields, 409 goes on the email field, the first invalid field gets focus, and errors are linked with `aria-describedby`.
- **Logout** goes through `/logout`: logging out while still on a protected page would make `RequireAuth` redirect to `/login` instead of home.

## REST integration

`api/client.js` creates one axios instance (15 s timeout, JSON). Every failure becomes an `ApiError` with `kind` (`http`, `network`, `timeout`, `cancelled`), `status`, the server's `message`, `details[]` and `retryAfterSeconds` (429). Screens use the shared `ErrorState`, which shows a "no connection" icon for network failures and timeouts.

| Need | How |
|---|---|
| Match list | `GET /api/matches`, refreshed every 20 s while the tab is visible; a failed refresh keeps the last list and shows a notice |
| One match | There is **no single-match endpoint**, so `getMatch(id)` reads the list (at most 100 matches) and returns a 404 `ApiError` if the ID is missing |
| Current-cycle balls | `loadCycleBalls()` starts **600 seqs before `lastSeq`** (one 20-over cycle is at most about 320 deliveries), follows `nextSince` while `hasMore` is true, and moves the window back (up to 3 times) only if the oldest ball read is still in the current cycle and is not the first ball of the match. It never pages from seq 0, which on a long-running demo would be tens of thousands of balls. |
| Scorecard | There is **no scorecard endpoint**; see below |
| Admin | `POST /api/matches/:id/simulate` from `/admin` |

## Live data (WebSocket)

```
useMatchCentre(matchId)
  1. REST snapshot: summary + current-cycle balls → reducer 'load/success'
  2. MatchSocket(wss://…/ws?matchId=…&since=<newest seq loaded>)
       server replays anything newer, then streams live balls
  3. ball messages → queue → one 'balls/received' dispatch per frame (or 150 ms)
  4. reducer: seq <= lastSeq → ignored (duplicate)
              seq == lastSeq+1 → applied (timeline + scorebug via scoreAfter)
              seq >  lastSeq+1 → gapDetected → socket.reconnectNow() from lastSeq
  5. innings/cycle change or innings end → summary marked stale → GET /api/matches (at most every 2 s)
  6. after every reconnect → GET /api/matches (REST recovery)
  7. chat / commentary messages → liveEvents.emit → subscribers (Batch 2 feature hooks)
```

**`matchSocket.js`** (no React) owns the connection:

| Event | Behaviour |
|---|---|
| close 4404 | "Live updates unavailable"; never retried |
| close 4400 | usually a `since` ahead of the server (database reset): reload the snapshot over REST, reconnect once with the new `since` (reconnect requests during the reload wait for it); a second 4400 stops |
| close 1001 (deploy/restart) | reconnect after 500 ms |
| any other close | backoff 1 s, 2 s, 4 s, 8 s, then 15 s, ±20% jitter; reset once a ball arrives, or when a connection that stayed open for 10 s or more drops (an idle match sends nothing). The server's `{ type: "error" }` note before a 4400/4404/1011 close does **not** count as a healthy connection |
| browser `offline` | "Offline: waiting for network"; no retries until `online` |
| browser `online`, tab visible again | reconnect at once (a pending backoff is cancelled) |
| `stop()` (unmount) | closes the socket; its late events are ignored (generation counter), which also makes React StrictMode's double mount safe |
| a new connection while one is open or closing | the old socket is detached and closed first, so there is never more than one (e.g. a reconnect requested during the 4400 reload) |

Every reconnect uses `since = lastSeq` from the store, so the server sends exactly the missed balls; balls still queued from the old connection are dropped when a 4400 forces a reload. After that reload the store's ref is updated at once (not on the next render), because the socket reconnects as soon as the reload resolves: before this was fixed in Batch 2, a database reset left the page at "Live updates paused" (found in a browser check, now covered by a hook test). The connection pill (`ConnectionStatus`) shows Connecting / Live updates on / Reconnecting in Ns (with "Retry now") / Offline / paused. Screen readers hear each change of state once, through a separate live region without the per-second countdown.

**Why the batch flushes on a timer too:** the first version flushed only on `requestAnimationFrame`. A browser test showed that frames don't run in a background tab, so the store, and therefore the `since` used for reconnecting, fell behind the balls already received. The flush now runs on the next frame **or** after 150 ms, whichever comes first; a hook test stubs frames that never fire to keep it that way.

### Live events (Batch 2 foundation)

`useMatchCentre` also returns `subscribe(type, handler)` and `reconnectCount`:

- **`subscribe('chat' | 'commentary', handler)`** returns an unsubscribe function. Messages for the current match are delivered once to each subscriber, as soon as they arrive (not batched like balls, and never mixed into the ball sequence). An unknown type throws. A handler that unsubscribes, or whose component unmounts, is never called again, even mid-delivery; a throwing handler is logged and doesn't stop the others. The bus is `live/liveEvents.js`; there is one per match centre, and `subscribe` keeps the same identity across renders.
- **`reconnectCount`** goes up after every successful reconnection (not the first connection).
- Nothing is fetched for chat or commentary inside `useMatchCentre`. The dashboard's featured match uses the same hook but subscribes to nothing, so it makes no extra requests (a test checks this).
- Batch 2 feature hooks run once in `MatchCentrePage` and are handed to the tabs through the outlet context, so switching tabs keeps their state.

The scorebug updates from each ball's `scoreAfter` (`applyBallToSummary`); target, result and status come from the server summary, fetched again when an innings or cycle changes or an innings may have ended. A fresh summary is reconciled with balls that arrived after it was read, and stays marked stale (so it is fetched again) if it predates an innings or cycle change the client has already seen. The "need X runs" line is hidden once the target is reached, until the summary brings the result.

## AI commentary (F7)

Shown in the **Live** tab, above the ball-by-ball timeline, and inside each over's ball-by-ball list.

**Data:** `GET /api/matches/:id/commentary?since=&limit=500` returns the current cycle's lines (`{ seq, text, source, createdAt }`), `cycle`, `nextSince`, `pendingSeq`, `latestSeq` and `hasMore`. The server pages over balls and stops at the first ball whose line isn't ready (`pendingSeq`). Live `commentary` WebSocket messages (`{ seq, text, source }`, no cycle) can arrive out of order, before their ball, and are not replayed after a reconnect.

**Store (`commentaryStore.js`):** lines are kept by `seq` (seqs never repeat across cycles). A REST page from a newer cycle replaces everything; a late page from an older cycle is ignored; the cursor never moves backwards. A live line identical to one already stored changes nothing.

**Hook (`useCommentary.js`):**

| Trigger | What happens |
|---|---|
| match centre ready | load from `since=0` (the server starts at the current cycle), following `nextSince` while `hasMore` and no ball is pending |
| a ball is pending | retry from the cursor after ~2 s (10 s after 15 tries on the same ball; no request while the tab is hidden) |
| live line for the pending ball | fetch at once instead of waiting |
| live connection comes up (first open or reconnect) | fetch from the cursor: lines written while the socket wasn't delivering are not replayed |
| match moves to a new cycle | fetch from the cursor; the server answers with the new cycle and the store starts afresh |

Only one request runs at a time; a trigger during a request queues exactly one follow-up. The request cursor and the pending ball are tracked in the hook as pages arrive, so a follow-up never uses a stale cursor from the last render.

**Why "connection comes up" and not only `reconnectCount`:** a browser test blocked the socket's **first** connection for about 10 s. The history loaded at once, the socket's first open replayed the missed balls, but their commentary was never fetched (a first open isn't a reconnect, and lines aren't replayed). The same gap exists in normal use, just shorter, so the hook resynchronises every time the connection status turns live.

**UI (`CommentaryFeed.jsx`):** newest first, each line with its ball chip and over number; only lines whose ball is in the current timeline are shown, so an early line waits for its ball and older-cycle lines never appear. AI lines carry an **AI** label (with "AI-generated commentary" for screen readers); template lines have none. 10 lines first, "Show more commentary" adds 20. States: loading skeleton, "No commentary yet", "Writing commentary for 12.3…" for a pending ball, an error with "Try again" for a failed first load, and a small "Reload commentary" link if a later refresh fails. The feed is **not** a live region: the scorebug already announces each ball, so lines aren't read twice. In the over's ball-by-ball list, a ball's commentary line replaces the generated description when it exists.

## Fan chat (F6)

**Where:** a side column on the right of the match centre at **1024 px and up** (it replaced the old rail; the innings summary moved into the Scorecard and Info tabs at every width), and a **Chat** tab below 1024 px. One `useChat` instance lives in `MatchCentrePage`, so messages and a half-typed draft survive tab switches and the 1024 px breakpoint.

**Data:** `GET /api/matches/:id/chat?limit=50` (oldest first) when the page is ready and again every time the connection comes up (chat isn't replayed over the WebSocket), plus live `chat` messages from the event bus. `chatStore.js` merges them by `id`, sorts by `createdAt` then `id`, and keeps the newest 200.

**Posting:** `POST /api/matches/:id/chat {text}`, fans only. The draft is cleaned exactly like the server does it (control and invisible characters become spaces, whitespace collapses, trimmed) and counted in code points: a counter shows `x/280`, and an empty or over-long message can't be sent. Enter sends (messages are one line: the server collapses whitespace). The message appears when the server broadcasts it (no optimistic copy, so it can never appear twice). On failure the draft is **kept** and an alert explains why:

| Status | Shown |
|---|---|
| 422 | "Your message wasn't posted because it didn't pass moderation. Edit it and try again." |
| 429 | "You're sending messages too quickly. You can send again in Ns." The button reads "Wait Ns" and is disabled (uses `retryAfterSeconds`, 10 s if missing) |
| 503 | moderation is unavailable (the server fails closed without Gemini), try again shortly |
| network, 401/403/404 | the matching message |

**List:** a `role="log"` region; it stays at the bottom while you're at the bottom, and otherwise shows "N new messages ↓" instead of jumping. Your own messages are marked **You**.

## Predictions (F4)

**Predict tab:** choose one of the next three overs of the current innings, then a bucket: **0–5**, **6–10** or **11+** runs (extras included). Exact bucket 10 points, neighbouring bucket 3, otherwise 0. `POST /api/matches/:id/predictions {innings, over, bucket}` (`over` is 0-based; the UI shows overs 1-based).

`predictionWindow(summary, balls)` decides what is shown: open, match not live, match completed, innings break, or syncing. An over closes at its first delivery (a wide counts). If the over you picked starts while you're choosing, the form keeps your bucket and says "Over X has started, so it's closed. Showing over Y instead." rather than switching silently. Server 409s (closed, already predicted, not live, wrong innings) get their own messages; "closed" and "already submitted" also re-fetch your predictions.

**My predictions:** `GET /api/matches/:id/predictions/me` (current playthrough): each pick with its status, **Pending** (waiting for the over), **Scored** (actual runs and points) or **Void**, and the playthrough total. Settlement happens on the server and isn't pushed, so the hook re-fetches about 1.5 s after an over or innings completes (`overCompletionKey`), once more after 5 s if a finished over is still pending, when the connection comes up, and when the cycle changes.

## Leaderboard (F5)

`GET /api/matches/:id/leaderboard?limit=50`. The **Leaderboard** tab shows the full table; the Predict tab shows a **Top 10** with a link to it. Ties share a rank and show as `=2`. Your own row is highlighted, marked **You** and `aria-current`, and if you're outside the list a line says where you stand (or that you haven't scored yet). It refreshes about 1.5 s after each completed over, when the connection comes up, when the tab becomes visible again, and with a Refresh button.

## Ask the Match (F8)

A question box (`x/300`, cleaned like chat) with example questions that only fill the box. `POST /api/matches/:id/ask {question}` for any signed-in user. The server answers from facts it builds from the stored balls; the client shows the answer **verbatim**, with a "Based on N match facts" disclosure listing each fact and its kind (ball, batter, bowler, over, extras, fall of wicket, innings total, target, match, result). A refusal shows "Couldn't answer" with an explanation of its reason (`insufficient_data`, `unsupported_question`, `invalid_selection`, `incomplete_history`, `history_too_large`). 429 shows a countdown (30 s fallback) and 503 says the AI service isn't responding; both keep the question. A screen-reader-only live region says "Answer ready." or "Couldn't answer that question." The session's questions and answers are listed newest first and kept while you switch tabs, but not across reloads.

## Admin dashboard

`/admin`, admin accounts only. Built **only on existing endpoints**; nothing here changes the backend.

| Card | Source | Notes |
|---|---|---|
| Matches and simulator | `GET /api/matches`, latest ball per live match, `POST /api/matches/:id/simulate` | status, score, cycle, last seq, **Start / resume** with the server's answer ("started", "already simulating"…) |
| Simulator heartbeat | latest ball's `createdAt` | "Bowling: last ball 3s ago", or **Idle** after 10 s with no ball (the simulator bowls every 2.5 s). Uses this browser's clock, so it is approximate |
| Server health | `GET /health` (root, not `/api`) | API and database status and uptime; the 503 "degraded" body is read too |
| AI commentary activity | last 40 balls + commentary of the featured match | of the recent notable balls (wicket, four or six off the bat, innings/match end, the server's rules), how many have AI lines. An indicator, not an official status |
| Fan chat (read only) | latest 20 messages | no moderation controls: the API has none |
| Leaderboard | top 10 | |
| Not available from here | none | the server can't stop a simulation, delete chat messages, manage users or create matches, so the dashboard doesn't pretend to |

Every section loads on its own (`Promise.allSettled`), so one failing endpoint shows its own error and never hides the rest. It refreshes every 10 s while the tab is visible, plus a Refresh button. No WebSocket is opened.

## Derived scorecard

`scorecard.js` builds batting, bowling and fall of wickets from the current cycle's balls with the backend's own rules (`matchFacts.js`): a wide is not a ball faced; byes and leg byes are not charged to the bowler; a run-out is not credited to the bowler. Strike rate, economy and maidens are calculated from those figures.

Before anything is shown, each innings is checked against the server's totals: runs, wickets, legal balls and all four extras, plus an unbroken seq run that reaches the first ball of the match. The result is:

- `consistent`: figures shown, with a note that they are calculated from the ball log;
- `syncing`: the log is briefly behind the scoreboard (a skeleton, no numbers);
- `inconsistent`: figures **hidden**, with an explanation and a "Reload match data" button. Team totals still come straight from the server.

**Not shown:** the striker and non-striker. The balls record the batter who faced each delivery, but not who is on strike, so the UI says "not out" and never marks a striker.

## Responsive layout

Mobile first. Checked with an automated overflow sweep at 320, 375, 430, 768, 1024, 1280 and 1920 px in both themes: Batch 1 on 7 pages (98 page loads), and Batch 2 on every match-centre tab with chat, predictions, the leaderboard and Ask filled in. No horizontal overflow (see TESTING.md).

- **Under 400 px:** the header keeps the logo, theme toggle and "Log in"; "Sign up" is hidden. Scorebug stats use two columns.
- **Phones and tablets:** one column. The match-centre tab bar is **sticky** under the header and carries a mini score (`CC 121/5 (16.3)`), so the score stays visible while scrolling the timeline. Wide tables scroll inside their own container.
- **1024 px and up:** a two-column match centre whose sticky right column is **fan chat** (24rem). The Chat tab is hidden and `/chat` redirects to Live. The innings summary is in the Scorecard and Info tabs at every width.
- **The tab strip** has seven tabs below 1024 px and scrolls sideways on phones; the active tab is scrolled into view (the strip only, never the page), so a deep link to Ask or Match info shows where you are.
- Content is capped at 1440 px and centred. `min-w-0` on flex/grid children, truncation for team names, `break-words` for user-supplied text. There are no fixed widths, and vertical scrolling is never disabled.

## Motion

CSS only (transform and opacity):

| Moment | Animation |
|---|---|
| Live indicator | 2 s pulse ring on the dot |
| Score change | the score slides up into place (`key` on runs/wickets) |
| New ball chip | pops in (260 ms); balls from the initial load don't animate |
| Boundary / wicket | FOUR / SIX / WICKET ribbon on the scorebug for about 3 s |
| Page and tab changes | React Router `viewTransition` cross-fade (160 ms) |
| Theme switch | 220 ms colour cross-fade during the switch only |
| Loading | skeletons shaped like the real layout, with a shimmer |

`prefers-reduced-motion: reduce` turns animations and transitions off and disables view transitions; state changes remain visible through colour and text, and the event ribbon stays visible for its full duration.

## Accessibility

Skip link; landmarks (`header`, `nav`, `main`, `aside`, `footer`); one `h1` per page; labelled form fields with `aria-invalid` and `aria-describedby`; focus moved to the first invalid field; visible focus rings; `aria-current` on the active tab and breadcrumb; `aria-expanded` on over disclosures; screen-reader text for every ball chip; a polite live region announcing the latest ball and score; table captions and `scope`; the WCAG AA contrast test above.

Batch 2: chat is a `role="log"` region with a labelled message box, and its errors are alerts; prediction choices are real radio inputs in fieldsets with legends (visually hidden, with a focus ring on the card); the leaderboard marks your row with `aria-current`; Ask announces "Answer ready." or "Couldn't answer that question." once; countdowns are in the visible text, not announced every second. An automated check on every match-centre tab found no unnamed controls, duplicate ids, heading jumps or unlabelled graphics.

## Deployment (Vercel)

- Project root `client/`, build `npm run build`, output `dist/` (also in `vercel.json`).
- Set `VITE_API_BASE_URL` and `VITE_WS_BASE_URL` in the Vercel project.
- `vercel.json` rewrites every path to `/index.html` (deep links such as `/matches/demo/scorecard` work; real files are served first) and sets security headers: a CSP that allows connections only to the app and the Render backend (`https://` and `wss://`), `nosniff`, a referrer policy and a permissions policy. **If the backend URL changes, update `connect-src` in `vercel.json` too.** Hashed assets are cached for a year.
- **Backend change needed (configuration only):** add the Vercel origin to `CLIENT_ORIGIN` on Render (comma-separated, keep `http://localhost:5173`). Until then the deployed frontend's requests are blocked by CORS. Vercel preview URLs change per deployment, so previews can't call the API unless their origin is added too.

## Known limitations and backend gaps

| Limitation | Impact | Handling / proposal |
|---|---|---|
| No single-match endpoint | the match centre reads the whole list (≤ 100 matches) | acceptable at this size; a `GET /api/matches/:id` would be a small backend addition if the list grows |
| No scorecard endpoint | figures are derived client-side | same rules as the server, checked against server totals, hidden when they disagree |
| No striker information | can't show who is on strike | not shown |
| No GET for a fan's own predictions | Batch 2 (predictions) | resolved: `GET /api/matches/:id/predictions/me` was added in PR #9 |
| Production simulator looked idle during development (lastSeq stayed at 33) | no live balls on production | set `SIMULATOR_ENABLED=true` on Render or start it from `/admin` |
| Bundle 510 KB (159 KB gzipped) in one chunk; Vite warns above 500 KB | first load | route-level code splitting (admin, Ask) is planned for Batch 3 |
| No Gemini calls were made during development | AI lines, moderation and Ask answers were checked against a **mocked** AI (unit tests, and a local backend with the test suite's fake AI); the real 503 path was checked without a key | try once with a real key before release (needs the owner's go-ahead: it uses quota) |
| Prediction settlement isn't pushed | scores appear about 1.5 s after an over (5 s retry) | fine for a demo; a `prediction`/`leaderboard` WebSocket message would make it instant |
| Chat loads the latest 50 messages; older ones can't be paged | long chats show only recent history | the API has no cursor for chat |
| Ask history lives in memory | lost on reload | by design: answers describe the match at that moment |
| Admin heartbeat uses the browser clock | can be off by the clock skew | labelled as approximate; a server status endpoint would make it exact |
| Admin can't stop a simulation or moderate chat | dashboard is read-mostly | the API has no such endpoints; listed on the dashboard |
| Tab switches use view transitions | while a hidden or throttled tab is mid-transition the snapshot overlay can be 15 px wider than the viewport (body clips it) | cosmetic, only during the 160 ms cross-fade |
