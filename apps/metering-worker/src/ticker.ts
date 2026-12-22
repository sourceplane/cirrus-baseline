// The usage rollup's clock: a Durable Object alarm, so the job costs no cron trigger
// (free plan: 5 per account). The shared logic is in
// packages/contracts/src/ticker.ts; specs/profiles/free-tier.md says why.

import {
  TICKER_ENSURE_PATH,
  TICKER_NAME,
  ensureAlarm,
  tick,
  hourlyAt,
} from "@saas/contracts/ticker";
import type { Env } from "./env.js";
import { runScheduledMaterialization } from "./rollups.js";

const SCHEDULE = hourlyAt(5);

export class TickerDO implements DurableObject {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST" || new URL(request.url).pathname !== TICKER_ENSURE_PATH) {
      return new Response("not found", { status: 404 });
    }
    return Response.json(await ensureAlarm(this.state.storage, SCHEDULE, Date.now()));
  }

  async alarm(): Promise<void> {
    await tick(this.state.storage, SCHEDULE, Date.now(), () => runScheduledMaterialization(this.env), (line) => console.error(line));
  }
}

/** Start this Worker's ticker. 503 when the Worker has no TICKER binding (dev, local). */
export async function ensureTicker(ns: DurableObjectNamespace | undefined): Promise<Response> {
  if (!ns) return Response.json({ ok: false, error: "ticker_unbound" }, { status: 503 });
  return ns.get(ns.idFromName(TICKER_NAME)).fetch(`https://ticker.internal${TICKER_ENSURE_PATH}`, { method: "POST" });
}

export { TICKER_ENSURE_PATH };
