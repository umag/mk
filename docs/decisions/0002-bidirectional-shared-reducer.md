---
issue: may-kaiten-live-sync
date: 2026-07-14
kind: decision
---

# Server→client changes replay through the shared reducer, not derived view state

## Context

The app's "client and server can't diverge" invariant comes from a shared `Op` union +
`applyOp` reducer (`src/core/state.ts`) used by both the browser store and the Deno server for the
client→server direction. Live sync needs a server→client direction too.

## Decision

Make the shared reducer **bidirectional**. The server broadcasts the exact `Op[]` it applied,
wrapped in a typed `SyncFrame` (`src/sync/frame.ts`); the browser replays them via
`store.applyRemote` through the SAME `applyOp` reducer — it never ships derived or enriched view
state. The `SyncFrame` type is a second shared kernel (imported by both server and client) so
encode/decode can't drift, exactly as the `Op` union already guarantees the other direction.

Echo suppression: each tab has a stable `CLIENT_ID` sent as `?client=` on both writes and the SSE
subscription; the server suppresses echoing a tab's own ops back to it (it already applied them
optimistically). `applyRemote` does NOT re-emit to the op sink (no server→client→server loop) and
re-renders once per frame.

See `src/sync/frame.ts`, `src/store.ts` (`applyRemote`), `server/main.ts` (`commit(ops, origin)`).
