# WebSocket Flow

Live balls, chat messages and commentary lines are pushed to fans over a native WebSocket (the `ws` package; no Socket.IO). The WebSocket server shares the HTTP server's port and only accepts upgrades on `/ws`. MongoDB stays the source of truth: the WebSocket only delivers balls that are already committed.

## Connecting

```
ws://localhost:5000/ws?matchId=<publicId>&since=<seq>
wss://<render host>/ws?matchId=demo&since=0
```

| Parameter | Rules |
|---|---|
| `matchId` | Required. A match's public ID (case-insensitive, e.g. `demo`). Given once. |
| `since` | Optional, default `0`. The last seq the client has already received. Digits only, given once, and not greater than the match's latest seq. |

No login is needed: following a match is public, like `GET /api/matches/:id/balls`.

## Messages

Every ball is sent as one JSON message with `type: "ball"`. The fields are exactly those of `GET /api/matches/:id/balls` (the same serializer):

```json
{
  "type": "ball", "matchId": "demo", "seq": 812, "cycle": 3, "innings": 2, "over": 5, "ballInOver": 3,
  "batterRuns": 4, "extraType": "none", "extraRuns": 0, "totalRuns": 4, "isLegal": true, "wicket": null,
  "batter": "Karthik Raman", "bowler": "Vikram Nair",
  "scoreAfter": { "runs": 47, "wickets": 2, "legalBalls": 33 },
  "createdAt": "2026-12-26T10:00:00.000Z"
}
```

`seq` increases by exactly 1 from one ball to the next for the whole life of the match (it never resets, even when the demo starts a new cycle). Clients send nothing; anything they send is ignored.

Two more message types share the connection (Batch 2):

```json
{ "type": "chat", "id": "6780…", "matchId": "demo", "user": { "id": "6771…", "name": "Asha" }, "text": "What a shot!", "createdAt": "…" }
{ "type": "commentary", "matchId": "demo", "seq": 812, "text": "Raman pulls Nair for four.", "source": "ai" }
```

- `chat` is an approved message, the same object as `POST /api/matches/:id/chat` returns. Fans send chat over REST (it needs a login, validation, a rate limit and a `422`); the WebSocket stays read-only and needs no login.
- `commentary` is the line for ball `seq`. `source` is `"ai"` or `"template"`. Lines can arrive out of `seq` order, and occasionally before their ball, so clients store them by `seq` and show each one with its ball.
- Neither type has a `seq` of its own in the replay sense. They are sent **at once**, even while the client is still catching up on balls, and never change which ball is sent next. They are **not replayed**: after (re)connecting, clients load `GET /api/matches/:id/chat` and page `GET /api/matches/:id/commentary?since=`.

## Errors and close codes

An invalid request is accepted and then closed with an error message, because a browser cannot read the HTTP status of a refused upgrade:

| Problem | Message before closing | Close code |
|---|---|---|
| `matchId` missing, malformed or repeated; `since` not digits, repeated, or greater than the latest seq | `{ "type": "error", "error": "Validation failed", "details": [...] }` | `4400` |
| No such match | `{ "type": "error", "error": "Match not found" }` | `4404` |
| Database failure while connecting or replaying | `{ "type": "error", "error": "Internal server error" }` | `1011` |
| Server shutting down (deploy or restart) | none | `1001` |
| Upgrade on any path other than `/ws` | refused with HTTP 404, no WebSocket | n/a |

## What happens after connecting

```
connect /ws?matchId=demo&since=10
  │
  ├─ validate the query, find the match            → 4400 / 4404
  ├─ register the client for live balls  ◀── first, before reading MongoDB
  ├─ catch up from MongoDB, 500 balls per page:  seq 11, 12, … (ascending)
  │     live balls arriving meanwhile are buffered
  ├─ caught up: send buffered balls newer than the last one sent
  └─ live: each new ball is sent as soon as it is committed
```

The client keeps `lastSentSeq` (starting at `since`). A ball is only ever sent when its seq is exactly `lastSentSeq + 1`.

| A live ball arrives with… | Result |
|---|---|
| `seq <= lastSentSeq` | dropped (the client already has it) |
| `seq === lastSentSeq + 1` | sent |
| `seq > lastSentSeq + 1` (an event was lost) | the client goes back to catching up, and MongoDB fills the gap |

## Why no ball is missed or repeated (the replay-to-live race)

The danger: a client connects with `since=10`; while its history is being read, ball 15 is committed. If the client subscribed only after the read, ball 15 would be missed.

The fix is to **subscribe first, then read**:

1. Balls reach the WebSocket only after their transaction commits (the simulator's `onDelivery` runs after `recordDelivery` resolves).
2. Seq numbers have no gaps in MongoDB: each delivery increases `lastSeq` inside its transaction, and two deliveries for the same match conflict on that write, so seq N+1 can never be committed before seq N.
3. So every ball is either **in the history read** (committed before it) or **in the buffer** (committed after the client registered), and possibly in both. The seq rule above removes the overlap.
4. Going live happens in one synchronous step (no `await`), so no ball can arrive halfway through.

MongoDB stays the source of truth: the buffer is only a shortcut. If it overflows (1,000 balls) or has a gap, it is dropped and MongoDB is read again.

## Reconnecting

A client that disconnects reconnects with `since=<the last seq it received>`. It gets exactly the balls it missed, then live balls: nothing missing, nothing twice. The React client should keep the last seq it has rendered and use it on every reconnect (including after a `1001` close during a deploy).

## Protecting the server

| Concern | Handling |
|---|---|
| Large history (`since=0` on a demo that has run for days) | Read in pages of 500 balls. The next page is read only after the previous one has been written to the network, so at most one page per client is in memory. |
| Live buffer during catch-up | At most 1,000 balls; beyond that it is dropped and MongoDB is read again. |
| Slow client | If more than 1 MB is waiting to be sent to a client, it is disconnected. It can reconnect with `since`. |
| Dead or frozen client | A ping every 30 s; a client that did not answer the previous ping is terminated. |
| Client disconnects during catch-up | It is removed from the match's subscribers; the catch-up stops after its current read and sends nothing. |
| Shutdown | Every client gets close `1001`; clients still open after 1 s are cut off. |

## Where live balls come from

```
matchSimulator ── recordDelivery() commits ──▶ onDelivery(result)
                                                  │
                                    deliveryEvents.publishDelivery(result)
                                       ├──▶ "websocket": broadcast to the match's subscribers
                                       ├──▶ "predictions": settle predictions when an over ends
                                       └──▶ "commentary": claim the ball, template or queued AI line
                                                                    │
POST /chat (approved) ─────────────────────────────▶ liveMessages.publish({ matchId, message })
commentary line written ───────────────────────────▶            │
                                                    "websocket-<n>": sendMessage to the match's subscribers
```

`liveMessages` is a second event channel, built the same way as `deliveryEvents` (`events/eventChannel.js`). Each subscription's `sendMessage` checks only the slow-client limit; it doesn't touch the ball replay state.

The simulator never touches WebSocket connections. `deliveryEvents` runs each listener in its own promise chain, so a failing listener (for example a prediction settlement) never stops the broadcast or the simulator.

## Files

| File | Responsibility |
|---|---|
| `server/src/websocket/webSocketServer.js` | Upgrade handling on `/ws`, query validation, the subscribers of each match, broadcast, heartbeat, shutdown |
| `server/src/websocket/matchSubscription.js` | One client: catch up from MongoDB, buffer, go live, duplicate and gap handling, slow-client limit |
| `server/src/events/eventChannel.js` | The listener isolation shared by both channels |
| `server/src/events/deliveryEvents.js` | Hands each committed delivery to the listeners |
| `server/src/events/liveMessages.js` | Chat messages and commentary lines for WebSocket clients |
| `server/src/services/matchService.js` | `getBallsAfter(match, since, limit)`: one page of history |
| `server/src/validators/matchValidators.js` | `validateSubscriptionQuery` |

## Limitation: one server process

Live balls, chat and commentary are published inside the process that produces them (for balls and commentary, the process holding the match's simulator lease). With one Render instance that is every client. During an overlapping deploy, clients connected to the new instance get no live balls until it takes over the lease (up to about 15 s); the next ball they receive triggers a database catch-up, and reconnecting with `since` always works. Serving several instances at once would need a cross-process feed, such as a MongoDB change stream on `balls`.
