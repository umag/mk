import type { Op } from "../core/ops";

// The server->client wire contract, shared by the Deno server (server/broadcast.ts,
// server/main.ts) and the browser (src/sync/client.ts) so encode/decode can't drift —
// the same discipline the Op union already gives the client->server direction.
//
// `origin` is assigned by the server per write path: a browser-originated write carries
// that tab's validated `?client=` id (so the tab suppresses its own echo); server-side
// writes (external REST, the archive sweep) carry `null` (delivered to every tab).
export type SyncFrame = { t: "ops"; ops: Op[]; origin: string | null };
