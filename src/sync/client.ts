import type { Op } from "../core/ops";
import type { WorldState } from "../types";
import type { SyncFrame } from "./frame";
import { uid } from "../dom";

// A stable per-tab id: sent as `?client=` on writes and on the SSE stream so the server can
// suppress echoing a tab's own ops back to it. Captured ONCE (not per request) or echo
// suppression would never match.
export const CLIENT_ID = uid("client");

// Optimistic sync: ops are applied locally first (instant UI), then flushed to
// the Deno+SQLite API in debounced batches. If no server is reachable, sync
// silently disables itself and the app runs purely in-memory.

const API = "/api";
const DEBOUNCE_MS = 250;

let enabled = false;
let queue: Op[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let onStatus: ((online: boolean) => void) | null = null;
let onFlushed: (() => void) | null = null;
let onAuth: (() => void) | null = null;

export function onSyncStatus(fn: (online: boolean) => void) { onStatus = fn; }
export function onSynced(fn: () => void) { onFlushed = fn; }
/** Fired when the server returns 401 (session expired) — distinct from offline. */
export function onAuthRequired(fn: () => void) { onAuth = fn; }

export function setSyncEnabled(v: boolean) {
  enabled = v;
  onStatus?.(v);
  if (v && queue.length) schedule();
}

export function enqueueOp(op: Op) {
  if (!enabled) return; // in-memory-only mode
  queue.push(op);
  schedule();
}

function schedule() {
  if (timer != null) return;
  timer = setTimeout(flush, DEBOUNCE_MS);
}

async function flush() {
  timer = null;
  if (flushing || queue.length === 0) return;
  flushing = true;
  const batch = queue;
  queue = [];
  try {
    const res = await fetch(`${API}/ops?client=${CLIENT_ID}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ops: batch }),
    });
    if (res.status === 401) {
      // Session expired — keep the ops (they replay after re-login) and ask for
      // re-auth. This is NOT offline: don't masquerade as the offline state.
      queue = batch.concat(queue);
      enabled = false;
      onAuth?.();
      return;
    }
    if (!res.ok) throw new Error(`sync ${res.status}`);
    onFlushed?.();
  } catch {
    queue = batch.concat(queue); // requeue, then back off
    enabled = false;
    onStatus?.(false);
  } finally {
    flushing = false;
    if (enabled && queue.length) schedule();
  }
}

/** GET the persisted workspace. Returns null when the server is unreachable (or the
 *  session expired — a 401 also fires onAuthRequired so boot prompts re-login rather
 *  than silently dropping into offline mode). */
export async function loadWorkspace(): Promise<WorldState | null> {
  try {
    const res = await fetch(`${API}/workspace`);
    if (res.status === 401) onAuth?.();
    if (!res.ok) return null;
    const data = (await res.json()) as WorldState;
    return data && Array.isArray(data.boards) ? data : { boards: [] };
  } catch {
    return null;
  }
}

/** Ask the server to fetch a URL's page title (server-side, to dodge CORS). */
export async function unfurl(url: string): Promise<string | null> {
  try {
    const res = await fetch(`${API}/unfurl?url=${encodeURIComponent(url)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string | null };
    return data.title ?? null;
  } catch {
    return null;
  }
}

/** Seed the server with the current world (used when the server starts empty). Returns the
 *  HTTP status so the caller can distinguish a lost race (409 — another tab seeded first). */
export async function pushSnapshot(world: WorldState): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch(`${API}/workspace?client=${CLIENT_ID}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(world),
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

// ---- live sync: server-sent events stream of applied ops ----
let es: EventSource | null = null;
let sseOnline = false;
let onFrame: ((f: SyncFrame) => void) | null = null;
let onReconnect: (() => void) | null = null;

/** Wire the live-sync stream: `frame` runs for each applied-op frame; `reconnect` runs after
 *  the stream drops and comes back, so the caller can re-reconcile against a missed gap. */
export function subscribeEvents(frame: (f: SyncFrame) => void, reconnect: () => void) {
  onFrame = frame;
  onReconnect = reconnect;
  openEvents();
}

/** (Re)open the stream with the wired callbacks. Re-arms a CLOSED stream (a fatal response like
 *  a 401 leaves EventSource CLOSED with no auto-retry), so callers can revive it after re-auth. */
export function openEvents() {
  if (es && es.readyState !== EventSource.CLOSED) return; // already open or connecting
  es?.close();
  const src = new EventSource(`${API}/events?client=${CLIENT_ID}`);
  // Reconcile on EVERY successful open (the first hydrate AND every reconnect): it catches ops
  // broadcast in the gap between the workspace GET and the stream registering, or while it was
  // down. The reconcile itself is gated (canApplySnapshot), so a redundant run is a no-op.
  src.onopen = () => {
    sseOnline = true;
    onReconnect?.();
  };
  src.onmessage = (e) => {
    try {
      onFrame?.(JSON.parse(e.data) as SyncFrame);
    } catch {
      // ignore a malformed frame; the next one (or a reconnect reconcile) recovers
    }
  };
  src.onerror = () => {
    sseOnline = false; // a transient error auto-retries; a fatal one leaves readyState CLOSED
  };
  es = src;
}

/** Close the stream (e.g. on logout — the session is now revoked). */
export function closeEvents() {
  es?.close();
  es = null;
  sseOnline = false;
}

/** SSE connection health — DISTINCT from the ops-POST `enabled` flag (SSE can drop while
 *  POSTs still succeed), so the client-side archive sweep gates on this, not on `enabled`. */
export function isSseConnected(): boolean {
  return sseOnline;
}

/** Ops applied locally but not yet flushed to the server. */
export function pendingOpCount(): number {
  return queue.length;
}

/** Force an immediate flush of the outgoing queue (used before a reconcile snapshot GET). */
export async function flushNow(): Promise<void> {
  if (timer != null) {
    clearTimeout(timer);
    timer = null;
  }
  await flush();
}
