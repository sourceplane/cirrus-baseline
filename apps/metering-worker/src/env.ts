export interface Env {
  PLATFORM_DB?: D1Database;
  /**
   * The Worker's scheduled-job clock (TickerDO, a Durable Object alarm). Absent
   * on dev/local, where nothing runs on a schedule. See
   * packages/contracts/src/ticker.ts.
   */
  TICKER?: DurableObjectNamespace;
  MEMBERSHIP_WORKER?: Fetcher;
  POLICY_WORKER?: Fetcher;
  ENVIRONMENT: string;
}
