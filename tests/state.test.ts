import { describe, expect, it } from "vitest";
import type { Board, Card, WorldState } from "../src/types";
import type { Op } from "../src/core/ops";
import { applyOp, findCard, nextColumnOf } from "../src/core/state";

const card = (id: string, title = id): Card => ({
  id, title, notes: "", due: null, labels: [], blockedBy: [], parent: null, comments: [], enteredColumnAt: 0,
});

function world(): WorldState {
  const board: Board = {
    id: "b1", title: "B", x: 0, y: 0,
    columns: [
      { id: "c1", name: "Todo", wip: null, cards: [card("k1"), card("k2")] },
      { id: "c2", name: "Doing", wip: 2, cards: [] },
      { id: "c3", name: "Done", wip: null, cards: [] },
    ],
  };
  return { boards: [board] };
}

describe("lookups", () => {
  it("finds a card and its next column", () => {
    const s = world();
    expect(findCard(s, "k1")?.column.id).toBe("c1");
    expect(nextColumnOf(s, "k1")?.id).toBe("c2");
  });
  it("returns null for the next column of a last-column card", () => {
    const s = world();
    applyOp(s, { t: "moveCard", id: "k1", toColumnId: "c3", index: 0, at: 5 });
    expect(nextColumnOf(s, "k1")).toBeNull();
  });
});

describe("card ops", () => {
  it("adds a card at an index", () => {
    const s = world();
    applyOp(s, { t: "addCard", columnId: "c1", index: 0, card: card("k0") });
    expect(s.boards[0]!.columns[0]!.cards.map((c) => c.id)).toEqual(["k0", "k1", "k2"]);
  });
  it("is idempotent on duplicate card id (safe op replay)", () => {
    const s = world();
    const op = { t: "addCard", columnId: "c1", index: 0, card: card("k1") } as const;
    applyOp(s, op);
    expect(s.boards[0]!.columns[0]!.cards.filter((c) => c.id === "k1")).toHaveLength(1);
  });
  it("moves a card across columns and resets enteredColumnAt to op.at", () => {
    const s = world();
    applyOp(s, { t: "moveCard", id: "k1", toColumnId: "c2", index: 0, at: 1234 });
    expect(findCard(s, "k1")?.column.id).toBe("c2");
    expect(findCard(s, "k1")?.card.enteredColumnAt).toBe(1234);
  });
  it("keeps enteredColumnAt when reordering within the same column", () => {
    const s = world();
    applyOp(s, { t: "moveCard", id: "k1", toColumnId: "c1", index: 1, at: 9999 });
    expect(s.boards[0]!.columns[0]!.cards.map((c) => c.id)).toEqual(["k2", "k1"]);
    expect(findCard(s, "k1")?.card.enteredColumnAt).toBe(0);
  });
  it("updates and deletes a card", () => {
    const s = world();
    applyOp(s, { t: "updateCard", id: "k2", patch: { title: "edited", due: "Jun 24" } });
    expect(findCard(s, "k2")?.card.title).toBe("edited");
    applyOp(s, { t: "deleteCard", id: "k2" });
    expect(findCard(s, "k2")).toBeNull();
  });
  it("appends a comment", () => {
    const s = world();
    applyOp(s, { t: "addComment", cardId: "k1", comment: { id: "cm1", author: "You", at: "now", text: "hi" } });
    expect(findCard(s, "k1")?.card.comments).toHaveLength(1);
  });
  // addComment dedups by comment id (like addCard/addBoard/addColumn) so an at-least-once
  // flush retry (or a re-broadcast) can't duplicate the comment.
  it("is idempotent on duplicate comment id (safe op replay)", () => {
    const s = world();
    const op = { t: "addComment", cardId: "k1", comment: { id: "cm1", author: "You", at: "now", text: "hi" } } as const;
    applyOp(s, op);
    applyOp(s, op); // retry after a lost response
    expect(findCard(s, "k1")?.card.comments.filter((c) => c.id === "cm1")).toHaveLength(1);
  });
});

describe("column + board ops", () => {
  // moveColumn is identity-based (columnId + a cross-board guard), so an at-least-once retry
  // can't move the wrong column after an interleaving reorder.
  it("inserts a column at an index and reorders columns by identity", () => {
    const s = world();
    applyOp(s, { t: "addColumn", boardId: "b1", index: 1, column: { id: "cx", name: "Review", wip: null, cards: [] } });
    expect(s.boards[0]!.columns.map((c) => c.id)).toEqual(["c1", "cx", "c2", "c3"]);
    applyOp(s, { t: "moveColumn", boardId: "b1", columnId: "cx", to: 3 });
    expect(s.boards[0]!.columns.map((c) => c.id)).toEqual(["c1", "c2", "c3", "cx"]);
  });
  it("moveColumn moves by identity (columnId) and is idempotent on retry", () => {
    const s = world(); // b1 columns: c1, c2, c3
    const op: Op = { t: "moveColumn", boardId: "b1", columnId: "c1", to: 2 };
    applyOp(s, op);
    expect(s.boards[0]!.columns.map((c) => c.id)).toEqual(["c2", "c3", "c1"]);
    applyOp(s, op); // retry (lost response): c1 already at its target -> unchanged
    expect(s.boards[0]!.columns.map((c) => c.id)).toEqual(["c2", "c3", "c1"]);
  });
  // Coverage guard for the cross-board case (green now — the current reducer no-ops a
  // from-less op — and green after: the identity reducer's board guard must no-op a
  // stale retry once the column has moved to another board.
  it("moveColumn no-ops on a stale retry after the column moved to another board", () => {
    const s = world();
    // b2 keeps a SECOND column (cy) so an unguarded reposition-in-place would visibly reorder it,
    // while a boardId-guarded no-op leaves it alone — otherwise the test can't tell them apart.
    applyOp(s, { t: "addBoard", board: { id: "b2", title: "Two", x: 0, y: 0, columns: [{ id: "cy", name: "Y", wip: null, cards: [] }] } });
    applyOp(s, { t: "moveColumnTo", columnId: "c1", toBoardId: "b2", index: 1 }); // b2: [cy, c1]
    applyOp(s, { t: "moveColumn", boardId: "b1", columnId: "c1", to: 0 }); // stale, refs b1
    // Guarded reducer no-ops (c1 lives on b2 now, op.boardId=b1); an unguarded reposition would make b2 [c1, cy].
    expect(s.boards[1]!.columns.map((c) => c.id)).toEqual(["cy", "c1"]); // b2 order preserved -> guard held
    expect(s.boards[0]!.columns.map((c) => c.id)).toEqual(["c2", "c3"]); // b1 unaffected
  });
  it("renames and deletes a column", () => {
    const s = world();
    applyOp(s, { t: "renameColumn", id: "c2", name: "WIP" });
    expect(s.boards[0]!.columns[1]!.name).toBe("WIP");
    applyOp(s, { t: "deleteColumn", id: "c2" });
    expect(s.boards[0]!.columns.map((c) => c.id)).toEqual(["c1", "c3"]);
  });
  it("moves a column to another board", () => {
    const s = world();
    applyOp(s, { t: "addBoard", board: { id: "b2", title: "Two", x: 0, y: 0, columns: [] } });
    applyOp(s, { t: "moveColumnTo", columnId: "c2", toBoardId: "b2", index: 0 });
    expect(s.boards[0]!.columns.map((c) => c.id)).toEqual(["c1", "c3"]);
    expect(s.boards[1]!.columns.map((c) => c.id)).toEqual(["c2"]);
  });

  it("adds, moves, and deletes a board", () => {
    const s = world();
    applyOp(s, { t: "addBoard", board: { id: "b2", title: "Two", x: 10, y: 20, columns: [] } });
    applyOp(s, { t: "moveBoard", id: "b2", x: 99, y: 88 });
    expect(s.boards[1]).toMatchObject({ id: "b2", x: 99, y: 88 });
    applyOp(s, { t: "deleteBoard", id: "b1" });
    expect(s.boards.map((b) => b.id)).toEqual(["b2"]);
  });

  it("raiseBoard moves a board to the top of the stack (end of the array)", () => {
    const s = world(); // boards: [b1]
    applyOp(s, { t: "addBoard", board: { id: "b2", title: "Two", x: 0, y: 0, columns: [] } });
    applyOp(s, { t: "addBoard", board: { id: "b3", title: "Three", x: 0, y: 0, columns: [] } });
    applyOp(s, { t: "raiseBoard", id: "b1" });
    expect(s.boards.map((b) => b.id)).toEqual(["b2", "b3", "b1"]);
    // already-on-top and unknown ids are no-ops
    applyOp(s, { t: "raiseBoard", id: "b1" });
    applyOp(s, { t: "raiseBoard", id: "nope" });
    expect(s.boards.map((b) => b.id)).toEqual(["b2", "b3", "b1"]);
  });

  it("setBoardSnap stores the flag on the world (persisted)", () => {
    const s = world();
    expect(s.snapBoards).toBeUndefined(); // absent = default on
    applyOp(s, { t: "setBoardSnap", on: false });
    expect(s.snapBoards).toBe(false);
    applyOp(s, { t: "setBoardSnap", on: true });
    expect(s.snapBoards).toBe(true);
  });
});
