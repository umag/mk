---
issue: may-kaiten-live-sync
date: 2026-07-14
kind: decision
---

# Optimistic ops must be idempotent; the first-boot seed must precede any queued op

Two coupled invariants that live sync exposed (both cost multiple review rounds).

## 1. At-least-once replay safety

The client flush is at-least-once (it retries a batch on a lost response) and ops are now also
re-broadcast to other clients — so **every op must be idempotent by identity**.

- `addCard` / `addBoard` / `addColumn` already dedup by id.
- `addComment` was missing it → a retry or re-broadcast duplicated the comment. Fixed: dedup by
  comment id in the reducer.
- `moveColumn` was **positional** (`from` index) → a retry after an interleaving reorder moved the
  wrong column; and a positional index is also unsafe under a remote reorder arriving mid-drag.
  Fixed: identity-based (`columnId`, resolved at apply time, with a cross-board no-op guard).

## 2. First-boot seed ordering + failure handling

`PUT /api/workspace` is **seed-only** (accepts on an empty server, returns `409` once seeded).

- The seed must be **awaited before any archive/sweep op is queued** — otherwise a queued
  `/api/ops` op seeds the server first, the seed PUT `409`s, and the reconcile then clobbers the
  in-memory seed → empty canvas forever.
- Any seed/adopt **failure** must drop to **in-memory-only** (skip the live-sync wiring), so a
  phantom/unseeded world is never synced: a non-`409` seed failure, AND a `409` whose adopt GET
  itself fails, both set `seedFailed` and go offline (the offline sync-dot surfaces it; a reload
  re-attempts).

## Reconcile gate (`canApplySnapshot`)

A reconnect (or seed-race adopt) fetches a fresh snapshot and would `store.load()` it — but only
when the outgoing queue is drained AND a monotonic apply-counter is unchanged across the GET
(re-checked synchronously, no intervening await). Otherwise a mid-fetch edit would be clobbered;
the live op stream converges instead.

See `src/core/state.ts` (reducer), `src/main.ts` (`boot`, `reconcile`), `src/sync/reconcile.ts`.
