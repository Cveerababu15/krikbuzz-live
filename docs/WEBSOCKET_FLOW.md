# WebSocket Flow

**Status: not implemented yet.**

Prepared in the foundation: `server.js` creates an explicit `http.Server` so the `ws` server can attach to the same port on the `/ws` path.

The protocol (`matchId`, `since`, `type: "ball"` messages with an increasing `seq`, and replay on reconnect) will be documented here when the module is built.
