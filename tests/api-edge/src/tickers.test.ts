// The job Workers' alarm clocks are started from api-edge (apps/api-edge/src/tickers.ts).

import { ENSURE_EVERY_MS, maybeEnsureTickers, __resetTickersForTest } from "@api-edge/tickers";
import { TICKER_ENSURE_PATH } from "@saas/contracts/ticker";
import type { Env } from "@api-edge/env";

function fetcher(calls: string[], status = 200): Fetcher {
  return {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      return new Response("{}", { status });
    },
  } as unknown as Fetcher;
}

function ctx(): { waitUntil: (p: Promise<unknown>) => void; pending: Promise<unknown>[] } {
  const pending: Promise<unknown>[] = [];
  return { pending, waitUntil: (p) => void pending.push(p) };
}

const T0 = 1_766_400_000_000;

describe("api-edge: maybeEnsureTickers", () => {
  beforeEach(() => __resetTickersForTest());

  it("asks each bound job Worker to ensure its ticker, after the response", async () => {
    const calls: string[] = [];
    const env = {
      ENVIRONMENT: "stage",
      WEBHOOKS_WORKER: fetcher(calls),
      INTEGRATIONS_WORKER: fetcher(calls),
      METERING_WORKER: fetcher(calls),
    } as Env;
    const c = ctx();
    expect(maybeEnsureTickers(env, c, T0)).toBe(true);
    await Promise.all(c.pending);
    expect(calls).toEqual([
      `POST https://internal${TICKER_ENSURE_PATH}`,
      `POST https://internal${TICKER_ENSURE_PATH}`,
      `POST https://internal${TICKER_ENSURE_PATH}`,
    ]);
  });

  it("asks at most once per interval per isolate", async () => {
    const calls: string[] = [];
    const env = { ENVIRONMENT: "stage", WEBHOOKS_WORKER: fetcher(calls) } as Env;
    expect(maybeEnsureTickers(env, ctx(), T0)).toBe(true);
    expect(maybeEnsureTickers(env, ctx(), T0 + ENSURE_EVERY_MS - 1)).toBe(false);
    expect(maybeEnsureTickers(env, ctx(), T0 + ENSURE_EVERY_MS)).toBe(true);
  });

  it("does nothing without an execution context or any job binding", () => {
    expect(maybeEnsureTickers({ ENVIRONMENT: "dev", WEBHOOKS_WORKER: fetcher([]) } as Env, undefined, T0)).toBe(false);
    expect(maybeEnsureTickers({ ENVIRONMENT: "dev" } as Env, ctx(), T0)).toBe(false);
  });

  it("a job Worker that fails is logged, not thrown", async () => {
    const warned: string[] = [];
    const original = console.warn;
    console.warn = (line: string) => void warned.push(line);
    try {
      const env = { ENVIRONMENT: "stage", METERING_WORKER: fetcher([], 503) } as Env;
      const c = ctx();
      maybeEnsureTickers(env, c, T0);
      await expect(Promise.all(c.pending)).resolves.toBeDefined();
    } finally {
      console.warn = original;
    }
    expect(warned[0]).toContain("ticker.ensure_failed");
  });
});
