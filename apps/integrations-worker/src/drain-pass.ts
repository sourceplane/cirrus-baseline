import type { Env } from "./env.js";
import { drainInboundDeliveries } from "./drain.js";
import { createSqlExecutor } from "@saas/db/d1";

/** One inbox drain pass. */
export async function runInboxDrain(env: Env): Promise<void> {
  if (!env.PLATFORM_DB) {
    return;
  }
  const executor = createSqlExecutor(env.PLATFORM_DB);
  try {
    const summary = await drainInboundDeliveries(executor, env);
    if (summary.processed > 0) {
      console.warn(
        `[scheduled] drain: ${summary.emitted} emitted, ${summary.skipped} skipped, ${summary.retried} retried, ${summary.failed} failed`,
      );
    }
  } finally {
    if ("dispose" in executor && typeof (executor as { dispose?: unknown }).dispose === "function") {
      await (executor as unknown as { dispose: () => Promise<void> }).dispose();
    }
  }
}
