---
issue: may-kaiten-live-sync
date: 2026-07-14
kind: anti-pattern
---

# Gate the client archive sweep on SSE health, not the ops-POST flag

## Context

The browser runs a local hourly archive sweep (`store.archiveDoneCards`). Once the server
broadcasts its own hourly sweep over SSE, the client sweep is redundant online — so it's gated to
run only while "offline".

## The trap

"Offline" must mean **SSE-connection health**, not the ops-POST `enabled` flag. SSE streams die
silently behind proxies / idle timeouts while `POST /api/ops` keeps succeeding — so gating on
`enabled` would leave a dead-SSE/live-POST tab that (a) never receives the server's sweep broadcast
and (b) has its own sweep gated off → long-done cards never auto-archive there.

## Decision

Expose an `isSseConnected()` signal (EventSource open, no error since the last frame) DISTINCT from
the ops `enabled` flag, and gate the client sweep on it. The server's own independent hourly sweep
is the authoritative data-safety backstop; the client gate only affects a single tab's UI latency,
never data correctness.

See `src/sync/client.ts` (`isSseConnected`), `src/main.ts` (hourly sweep interval).
