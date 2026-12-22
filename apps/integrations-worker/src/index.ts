import type { Env } from "./env.js";
import { route } from "./router.js";
import { runInboxDrain } from "./drain-pass.js";
import { TICKER_ENSURE_PATH, ensureTicker } from "./ticker.js";

// The inbox drain runs every minute on this Durable Object's alarm, not a cron
// trigger (./ticker.ts). Exported here so the runtime can instantiate it.
export { TickerDO } from "./ticker.js";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === TICKER_ENSURE_PATH && request.method === "POST") {
      return ensureTicker(env.TICKER);
    }
    return route(request, env);
  },

  // Inbox drain (IG2): attribute received inbound deliveries to connections,
  // process provider lifecycle events, normalize and emit `scm.*` into the
  // event log. Driven by the TickerDO alarm (a cron still works where one is
  // configured); how much of the inbox one pass claims is the free-tier
  // profile's call (specs/profiles/free-tier.md).
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    await runInboxDrain(env);
  },
} satisfies ExportedHandler<Env>;

