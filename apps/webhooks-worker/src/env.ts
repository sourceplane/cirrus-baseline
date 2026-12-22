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
  /**
   * Free-tier profile switch ("true" to enable). Caps how much of the delivery
   * backlog one scheduled pass claims, so the pass fits the Workers Free plan's
   * 10ms CPU / 50-subrequest invocation ceiling. See specs/profiles/free-tier.md.
   */
  FREE_TIER?: string;
  /** Hex-encoded 256-bit key for signing-secret encryption (AES-256-GCM). */
  SECRET_ENCRYPTION_KEY?: string;
  /**
   * Optional override (in seconds) for the dual-signature grace window
   * applied on signing-secret rotation. When set and > 0, rotated endpoints
   * keep their previous secret active for this many seconds and outbound
   * deliveries attach an additional `X-Webhook-Signature-Previous` header
   * during the window. Default: 86400 (24h). Set to "0" to disable.
   */
  WEBHOOK_SECRET_ROTATION_GRACE_SECONDS?: string;
}
