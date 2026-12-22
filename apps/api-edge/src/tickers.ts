// Starts the fleet's scheduled-job clocks (packages/contracts/src/ticker.ts).
//
// Each job Worker — webhooks, integrations, metering — runs its job on its own
// Durable Object alarm instead of a cron trigger. An alarm chain keeps itself
// going, but something has to start it after the first deploy and restart it
// if it is ever lost. api-edge is that something: it is the one Worker every
// request and every deploy's verify (`/health`) reaches.
//
// At most once per isolate every ENSURE_EVERY_MS, after the response is sent
// (`ctx.waitUntil`), api-edge asks each job Worker to ensure its ticker. Each
// ask is idempotent and cheap: one Durable Object read, and a write only when
// the alarm is missing. Failures are logged and ignored; the next isolate or
// the next interval tries again.

import { TICKER_ENSURE_PATH } from "@saas/contracts/ticker";
import type { Env } from "./env.js";

export const ENSURE_EVERY_MS = 10 * 60_000;

let lastEnsuredAt = 0;

/** The job Workers that own a ticker, by binding name. */
const JOB_BINDINGS = ["WEBHOOKS_WORKER", "INTEGRATIONS_WORKER", "METERING_WORKER"] as const;

/** Ask every bound job Worker to ensure its ticker, if not done lately. */
export function maybeEnsureTickers(env: Env, ctx: Pick<ExecutionContext, "waitUntil"> | undefined, nowMs = Date.now()): boolean {
  if (!ctx || nowMs - lastEnsuredAt < ENSURE_EVERY_MS) return false;
  const targets = JOB_BINDINGS.flatMap((name) => {
    const fetcher = env[name];
    return fetcher ? [{ name, fetcher }] : [];
  });
  if (targets.length === 0) return false;
  lastEnsuredAt = nowMs;
  ctx.waitUntil(
    Promise.all(
      targets.map(async ({ name, fetcher }) => {
        try {
          const res = await fetcher.fetch(`https://internal${TICKER_ENSURE_PATH}`, { method: "POST" });
          if (!res.ok) logEnsureFailure(name, `status ${res.status}`);
        } catch (err) {
          logEnsureFailure(name, err instanceof Error ? err.message : String(err));
        }
      }),
    ).then(() => undefined),
  );
  return true;
}

function logEnsureFailure(binding: string, error: string): void {
  console.warn(JSON.stringify({ level: "warn", msg: "ticker.ensure_failed", binding, error }));
}

/** Test-only: forget the last ensure so each case starts fresh. */
export function __resetTickersForTest(): void {
  lastEnsuredAt = 0;
}
