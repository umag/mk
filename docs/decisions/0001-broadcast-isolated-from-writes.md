---
issue: may-kaiten-live-sync
date: 2026-07-14
kind: anti-pattern
---

# Broadcast must never fail a write (isolate delivery from the response path)

## Context

Live sync broadcasts every applied `Op[]` to open browsers over SSE. The obvious shape —
`commit(ops) { applyOps; saveAll; broadcast }` — is a trap.

## The anti-pattern

If `broadcast()` enqueues to a dead/half-closed SSE subscriber and `enqueue()` throws, the
exception propagates out of the route handler and turns an **already-persisted** write into an
HTTP `500`. The client (`src/sync/client.ts`) treats any non-ok response as a failure: it requeues
the ops and calls `setSyncEnabled(false)`. Because sync only enables at boot (there is no reconnect
loop), one dead SSE tab flips the whole app **permanently offline** — while the user keeps editing,
believing everything is saved.

## Decision

Persistence (`applyOps` + `saveAll`) is the ONLY thing that may affect the HTTP response.
`broadcast()`:

- serializes the frame once inside its own try/catch (a non-serializable frame is dropped, never
  propagated),
- wraps each subscriber's `send()` in its own try/catch and prunes throwers,
- never throws to its caller — it is fire-and-forget relative to the write.

A dead peer can affect neither the write nor the other subscribers. Backpressure: drop a consumer
whose `controller.desiredSize` goes deeply negative rather than buffer unboundedly — on both the
op-broadcast path AND the keep-alive ping.

See `server/broadcast.ts`, `server/main.ts` `commit()`.
