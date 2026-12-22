import type { Env } from "./env.js";
import { dispatchNewEvents, retryFailedDeliveries } from "./delivery.js";
import { deliveryBudget } from "./free-tier.js";
import { createEncryptionAdapter } from "./encryption.js";
import { createWebhookRepository } from "@saas/db/webhooks";
import { createEventsRepository } from "@saas/db/events";
import { createSqlExecutor } from "@saas/db/d1";

/** One delivery pass: dispatch new events, then retry failed deliveries. */
export async function runDeliveryPass(env: Env): Promise<void> {
  if (!env.PLATFORM_DB) {
    console.error("[scheduled] PLATFORM_DB binding missing");
    return;
  }

  const executor = createSqlExecutor(env.PLATFORM_DB);
  const webhookRepo = createWebhookRepository(executor);
  const eventsRepo = createEventsRepository(executor);
  const encryption = await createEncryptionAdapter(env.SECRET_ENCRYPTION_KEY);

  const ctx = { webhookRepo, eventsRepo, encryption };

  // Both phases run in ONE invocation and therefore share its subrequest
  // budget: whatever dispatch spends, the retry sweep no longer has.
  const budget = deliveryBudget(env);

  // Phase 1: Dispatch new events
  const dispatchResult = await dispatchNewEvents(ctx, budget);
  if (dispatchResult.dispatched > 0 || dispatchResult.errors > 0) {
    console.warn(`[scheduled] dispatch: ${dispatchResult.dispatched} delivered, ${dispatchResult.errors} errors`);
  }

  // Phase 2: Retry failed deliveries, with what phase 1 left over
  const retryBatch = Math.min(
    budget.maxRetryBatch,
    budget.maxDeliveriesPerPass - dispatchResult.dispatched,
  );
  const retryResult = await retryFailedDeliveries(ctx, retryBatch);
  if (retryResult.retried > 0 || retryResult.errors > 0) {
    console.warn(`[scheduled] retry: ${retryResult.retried} retried, ${retryResult.errors} errors`);
  }
}
