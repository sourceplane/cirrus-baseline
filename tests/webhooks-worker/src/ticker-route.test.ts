// The webhooks Worker answers the ticker's ensure route (packages/contracts/src/ticker.ts).

import worker from "@webhooks-worker/index";
import { TICKER_ENSURE_PATH } from "@saas/contracts/ticker";
import type { Env } from "@webhooks-worker/env";

describe("webhooks-worker: ticker ensure route", () => {
  it("answers 503 when the Worker has no TICKER binding (dev, local)", async () => {
    const res = await worker.fetch(
      new Request(`https://internal${TICKER_ENSURE_PATH}`, { method: "POST" }),
      { ENVIRONMENT: "dev" } as Env,
    );
    expect(res.status).toBe(503);
  });

  it("forwards to the one TickerDO instance when bound", async () => {
    const names: string[] = [];
    const TICKER = {
      idFromName: (n: string) => (names.push(n), n),
      get: () => ({ fetch: async () => Response.json({ ok: true, started: true }) }),
    } as unknown as DurableObjectNamespace;
    const res = await worker.fetch(
      new Request(`https://internal${TICKER_ENSURE_PATH}`, { method: "POST" }),
      { ENVIRONMENT: "stage", TICKER } as Env,
    );
    expect(res.status).toBe(200);
    expect(names).toEqual(["ticker"]);
  });
});
