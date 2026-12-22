import type { Env } from "./env.js";
import { route } from "./router.js";
import { runDeliveryPass } from "./delivery-pass.js";
import { TICKER_ENSURE_PATH, ensureTicker } from "./ticker.js";

// The delivery pass runs every minute on this Durable Object's alarm, not a
// cron trigger (./ticker.ts). Exported here so the runtime can instantiate it.
export { TickerDO } from "./ticker.js";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === TICKER_ENSURE_PATH && request.method === "POST") {
      return ensureTicker(env.TICKER);
    }
    return route(request, env);
  },

  // Kept so a cron still drives the same pass where one is configured.
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    await runDeliveryPass(env);
  },
} satisfies ExportedHandler<Env>;

// perf(db): reverted to per-request DB client (task 0134 connection reuse rolled back).
