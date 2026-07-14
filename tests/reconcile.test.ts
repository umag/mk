import { describe, expect, it } from "vitest";
import { canApplySnapshot, shouldSeed } from "../src/sync/reconcile";
import type { WorldState } from "../src/types";

// The two pure sync decisions extracted for unit testing:
//  - canApplySnapshot: the TOCTOU gate that prevents a post-(re)connect snapshot load()
//    from clobbering unflushed optimistic ops OR an op applied while the GET /api/workspace
//    was in flight (the flagship data-loss guard).
//  - shouldSeed: whether boot should PUT its local world to a reachable-but-empty server.

describe("canApplySnapshot (reconcile TOCTOU gate)", () => {
  it("applies only when the queue is drained AND no apply landed during the GET", () => {
    // pendingOps===0 and the apply-counter is unchanged across the GET round-trip
    expect(canApplySnapshot(0, 5, 5)).toBe(true);
  });
  it("skips when an op was applied during the in-flight GET (counter advanced)", () => {
    // a local commit or a remote frame landed between capture and resolve
    expect(canApplySnapshot(0, 5, 6)).toBe(false);
  });
  it("skips when ops are still queued (unflushed optimistic edits)", () => {
    expect(canApplySnapshot(1, 5, 5)).toBe(false);
  });
});

describe("shouldSeed (first-run empty server)", () => {
  const withBoards: WorldState = { boards: [{ id: "b", title: "B", x: 0, y: 0, columns: [] }] };
  it("seeds when the server is reachable but empty", () => {
    expect(shouldSeed({ boards: [] })).toBe(true);
  });
  it("does not seed when the server already has boards", () => {
    expect(shouldSeed(withBoards)).toBe(false);
  });
  it("does not seed when the server is unreachable (null)", () => {
    expect(shouldSeed(null)).toBe(false);
  });
});
