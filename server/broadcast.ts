import type { SyncFrame } from "../src/sync/frame.ts";

// OpBroadcast: the server->client fan-out for live sync. Deliberately transport-only and
// ISOLATED from the write path — broadcast() never throws to its caller, so a dead SSE
// subscriber can never turn an already-persisted write into a 500 (which would flip the
// client permanently offline). Pruned/evicted/revoked subscribers are actually closed
// (onClose), not just dropped from fan-out.

export interface Subscriber {
  /** The tab's `?client=` echo token — its own frames are suppressed for it. */
  clientId: string;
  /** SHA-256 hash of the session token, re-validated on sweep() to enforce revocation. */
  tokenHash: string;
  /** Write one already-serialized frame to the stream; throws if the stream is dead. */
  send: (data: string) => void;
  /** Invoked once when the subscriber is pruned (send threw), swept (revoked), or evicted. */
  onClose?: () => void;
}

export type VerifyByHash = (
  tokenHash: string,
  now: number,
) => { valid: boolean } | Promise<{ valid: boolean }>;

export function createBroadcast(verifyByHash: VerifyByHash, opts: { cap?: number } = {}) {
  const cap = opts.cap ?? 64;
  const subs = new Set<Subscriber>(); // insertion-ordered -> the first entry is the oldest

  function drop(s: Subscriber): void {
    if (subs.delete(s)) {
      try {
        s.onClose?.();
      } catch {
        // a close handler must never break pruning
      }
    }
  }

  return {
    /** Register a subscriber; evicts the OLDEST connection past the cap. Returns unsubscribe. */
    subscribe(sub: Subscriber): () => void {
      subs.add(sub);
      while (subs.size > cap) {
        const oldest = subs.values().next().value as Subscriber | undefined;
        if (!oldest || oldest === sub) break;
        drop(oldest);
      }
      return () => drop(sub);
    },

    /** Fan a frame out to every subscriber except the one that originated it. Serializes
     *  once; a throwing/closed subscriber is pruned without affecting the others or the caller. */
    broadcast(frame: SyncFrame): void {
      let data: string;
      try {
        data = JSON.stringify(frame);
      } catch {
        return; // a non-serializable frame is dropped, never propagated as an error
      }
      for (const s of [...subs]) {
        if (frame.origin !== null && s.clientId === frame.origin) continue; // echo-suppress origin
        try {
          s.send(data);
        } catch {
          drop(s);
        }
      }
    },

    /** Prune subscribers whose session is no longer valid (revoked on logout / login-elsewhere,
     *  or expired). Run on the keep-alive tick so a revoked stream is cut within one interval. */
    async sweep(now: number): Promise<void> {
      for (const s of [...subs]) {
        const r = await verifyByHash(s.tokenHash, now);
        if (!r.valid) drop(s);
      }
    },

    size(): number {
      return subs.size;
    },
  };
}
