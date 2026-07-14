import assert from "node:assert/strict";
import { createBroadcast } from "./broadcast.ts";
import type { SyncFrame } from "../src/sync/frame.ts";

// The OpBroadcast bus contract: fan-out with origin echo-suppression, per-subscriber
// isolation (a dead peer can't affect others or the write), session-revocation pruning,
// and an explicit subscriber cap — each asserting delivery IDENTITY (which subscriber
// survives) and that pruned/evicted subscribers are actually CLOSED (onClose), not just
// dropped from fan-out.
//
// Run with: deno task test:server

const okVerify = () => ({ valid: true });
const frame = (origin: string | null): SyncFrame => ({ t: "ops", ops: [], origin });

/** A test-double subscriber that records received frames and close() calls. */
function sub(clientId: string, tokenHash: string, opts: { throwOnSend?: boolean } = {}) {
  const got: string[] = [];
  let closed = 0;
  return {
    got,
    closes: () => closed,
    rec: {
      clientId,
      tokenHash,
      send: (d: string) => {
        if (opts.throwOnSend) throw new Error("stream closed");
        got.push(d);
      },
      onClose: () => { closed++; },
    },
  };
}

Deno.test("broadcast fans out to others and suppresses the origin", () => {
  const bus = createBroadcast(okVerify);
  const a = sub("A", "ha"), b = sub("B", "hb");
  bus.subscribe(a.rec);
  bus.subscribe(b.rec);
  bus.broadcast(frame("A")); // originated by client A
  assert.equal(a.got.length, 0, "A must not receive the echo of its own frame");
  assert.equal(b.got.length, 1, "B must receive A's frame");
});

Deno.test("a throwing subscriber is pruned (with onClose) without affecting the others or the caller", () => {
  const bus = createBroadcast(okVerify);
  const dead = sub("dead", "h1", { throwOnSend: true }), good = sub("good", "h2");
  bus.subscribe(dead.rec);
  bus.subscribe(good.rec);
  bus.broadcast(frame(null)); // must NOT throw even though dead.send() throws
  assert.equal(good.got.length, 1, "the healthy subscriber still receives the frame");
  assert.equal(bus.size(), 1, "the throwing subscriber is pruned");
  assert.equal(dead.closes(), 1, "onClose fires once for the pruned subscriber");
  bus.broadcast(frame(null));
  assert.equal(good.got.length, 2);
});

Deno.test("sweep prunes the REVOKED subscriber specifically and closes it", async () => {
  const revoked = new Set<string>();
  const verify = (hash: string) => ({ valid: !revoked.has(hash) });
  const bus = createBroadcast(verify);
  const a = sub("A", "ha"), b = sub("B", "hb");
  bus.subscribe(a.rec);
  bus.subscribe(b.rec);
  revoked.add("hb"); // B logs out / a login-elsewhere revokes it
  await bus.sweep(0);
  assert.equal(bus.size(), 1);
  assert.equal(b.closes(), 1, "the revoked subscriber B is closed");
  bus.broadcast(frame(null));
  assert.equal(a.got.length, 1, "A (still valid) keeps receiving");
  assert.equal(b.got.length, 0, "B (revoked) receives nothing after the sweep");
});

Deno.test("the cap evicts and closes the OLDEST connection, keeping the newer two", () => {
  const bus = createBroadcast(okVerify, { cap: 2 });
  const a = sub("A", "ha"), b = sub("B", "hb"), c = sub("C", "hc");
  bus.subscribe(a.rec);
  bus.subscribe(b.rec);
  bus.subscribe(c.rec); // trips the cap -> A (oldest) evicted
  assert.equal(bus.size(), 2, "the cap holds");
  assert.equal(a.closes(), 1, "A (oldest) is closed on eviction");
  bus.broadcast(frame(null));
  assert.deepEqual(
    [a.got.length, b.got.length, c.got.length],
    [0, 1, 1],
    "A evicted (no delivery); B and C receive",
  );
});
