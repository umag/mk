import { describe, expect, it, vi } from "vitest";
import { Store } from "../src/store";
import type { Card, WorldState } from "../src/types";

// Pin the contract for replaying server-broadcast ops through the SHARED reducer without
// echoing them back to the sync sink (no server->client->server loop) and without
// double-rendering a multi-op frame.

const card = (id: string): Card => ({
  id, title: id, notes: "", due: null, labels: [], blockedBy: [], parent: null, comments: [], enteredColumnAt: 0,
});

function world(): WorldState {
  return {
    boards: [{
      id: "b1", title: "B", x: 0, y: 0,
      columns: [
        { id: "c1", name: "Todo", wip: null, cards: [card("k1"), card("k2")] },
        { id: "c2", name: "Doing", wip: null, cards: [] },
      ],
    }],
  };
}

describe("Store.applyRemote", () => {
  it("replays ops into the world (parity with a local apply)", () => {
    const s = new Store(world());
    s.applyRemote([{ t: "addCard", columnId: "c2", index: 0, card: card("k9") }]);
    expect(s.findCard("k9")?.column.id).toBe("c2");
  });

  it("does NOT emit to the op sink (no server->client->server loop)", () => {
    const s = new Store(world());
    const sink = vi.fn();
    s.setOpSink(sink);
    s.applyRemote([{ t: "addCard", columnId: "c2", index: 0, card: card("k9") }]);
    expect(sink).not.toHaveBeenCalled();
  });

  it("re-renders once per frame (single data emit for a multi-op frame)", () => {
    const s = new Store(world());
    const render = vi.fn();
    s.subscribeData(render);
    s.applyRemote([
      { t: "addCard", columnId: "c2", index: 0, card: card("k9") },
      { t: "addCard", columnId: "c2", index: 1, card: card("k8") },
    ]);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("bumps applyCounter on a remote apply AND on a local commit", () => {
    const s = new Store(world());
    const start = s.applyCounter;
    s.applyRemote([{ t: "addCard", columnId: "c2", index: 0, card: card("k9") }]);
    const afterRemote = s.applyCounter;
    expect(afterRemote).toBeGreaterThan(start);
    s.addCard("c2", "local"); // local optimistic edit -> commit()
    expect(s.applyCounter).toBeGreaterThan(afterRemote);
  });

  it("clears a dangling focused card when it is remotely deleted", () => {
    const s = new Store(world());
    s.view.focusedCardId = "k1";
    s.applyRemote([{ t: "deleteCard", id: "k1" }]);
    expect(s.view.focusedCardId).toBeNull();
  });

  it("clears a dangling detail card when it is remotely deleted (drives detail force-close)", () => {
    const s = new Store(world());
    s.view.detailCardId = "k1";
    s.applyRemote([{ t: "deleteCard", id: "k1" }]);
    expect(s.view.detailCardId).toBeNull();
  });
});
