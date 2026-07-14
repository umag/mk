import type { WorldState } from "../types";

// Pure sync decisions, split out so the tricky ones are unit-testable without the
// EventSource / fetch / DOM machinery in client.ts and main.ts.

/**
 * The reconcile TOCTOU gate. After an SSE (re)connect the client fetches a fresh workspace
 * snapshot and would `store.load()` it — but that wholesale-replaces the
 * world. Only do so when it's SAFE:
 *  - the outgoing op queue is drained (no unflushed optimistic edits), AND
 *  - nothing was applied locally or remotely while the GET /api/workspace was in flight
 *    (the store's monotonic apply-counter is unchanged since it was captured).
 * Otherwise a mid-fetch edit would be silently clobbered by a now-stale snapshot.
 */
export function canApplySnapshot(pendingOps: number, counterAtStart: number, counterNow: number): boolean {
  return pendingOps === 0 && counterNow === counterAtStart;
}

/** First-run seeding: PUT the local world only to a reachable-but-empty server. */
export function shouldSeed(remote: WorldState | null): boolean {
  return remote !== null && remote.boards.length === 0;
}
