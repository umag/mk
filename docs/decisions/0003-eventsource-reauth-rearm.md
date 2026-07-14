---
issue: may-kaiten-live-sync
date: 2026-07-14
kind: anti-pattern
---

# EventSource does NOT auto-retry a non-2xx — re-arm the stream on re-auth

## The trap

`EventSource` auto-reconnects on a network drop, but on an HTTP error response (e.g. `401`) it
**fails the connection permanently**: `readyState` goes `CLOSED` and it never retries. So after a
session expiry or a login-elsewhere revocation, the browser's single auto-retry hits `401` and the
live stream is dead for the life of the tab — silently, while the ops-POST sync-dot still reads
"online" (that flag reflects the POST path, not SSE health).

This is realistic: single-active-session means opening the app on a second device revokes the
first — a normal action for a personal multi-device app.

## Decision

Any re-auth path (`doLogout`, `handleAuthRequired`) must explicitly `closeEvents()` then
`openEvents()` to build a FRESH `EventSource` on the new session. `openEvents()` re-arms when
`es.readyState === EventSource.CLOSED` (not merely "skip if the variable is non-null"), so a dead
stream can always be revived. Server-side revocation stays authoritative regardless: a ~30s sweep
re-validates each stream's session hash (`sessions.verifyByHash`) and cuts revoked/expired ones.

See `src/sync/client.ts` (`openEvents`/`closeEvents`), `src/main.ts` (`doLogout`,
`handleAuthRequired`).
