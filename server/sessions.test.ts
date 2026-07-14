import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createSessionStore } from "./sessions.ts";
import { sha256Base64url } from "../src/auth.ts";

// The exact contract the SSE broadcast bus depends on to revoke live streams: a lookup
// keyed by the token HASH (never the raw token), returning {valid:false} for a
// revoked (logout / login-elsewhere) or expired session and {valid:true} for a live one.
//
// Run with: deno task test:server

Deno.test("verifyByHash accepts a live session and rejects it once revoked", async () => {
  const store = createSessionStore(new DatabaseSync(":memory:"));
  const { token } = await store.create(1000);
  const hash = await sha256Base64url(token);
  assert.equal((await store.verifyByHash(hash, 1000)).valid, true, "live session is valid");
  await store.destroy(token); // logout
  assert.equal((await store.verifyByHash(hash, 1000)).valid, false, "revoked session is invalid");
});

Deno.test("verifyByHash rejects an expired session", async () => {
  const store = createSessionStore(new DatabaseSync(":memory:"));
  const { token, expiresAt } = await store.create(1000);
  const hash = await sha256Base64url(token);
  assert.equal((await store.verifyByHash(hash, expiresAt + 1)).valid, false, "past expiry is invalid");
});

Deno.test("verifyByHash rejects an unknown hash", async () => {
  const store = createSessionStore(new DatabaseSync(":memory:"));
  assert.equal((await store.verifyByHash("not-a-real-hash", 1000)).valid, false);
});
