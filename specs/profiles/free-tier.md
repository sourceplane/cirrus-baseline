# Profile: Free Tier (Cloudflare Workers Free plan)

Status: Implemented · Owner: platform · Switch: `FREE_TIER` (on by default)

This fleet deploys into a Cloudflare account on the Workers Free plan without
edits. It is the same profile as lumen's (`sourceplane/lumen`,
`specs/profiles/free-tier.md`, which carries the full reasoning and
measurements), brought here by orun-cloud's `saas-baselines-free-plan` epic,
milestone FP2.

## The limits that bind

| Limit | Free | Paid | What this fleet does |
|---|---|---|---|
| Cron triggers per **account** | 5 | 250+ | Spends none: scheduled jobs run on Durable Object alarms |
| CPU per invocation | 10 ms | 30 s (→5 min) | Scheduled passes claim small batches (`FREE_TIER`) |
| Subrequests per invocation | 50 | 10,000 | The same small batches; one outbound fetch per delivery |
| Requests | 100k/day per account | unmetered | Scheduled passes use about 2,900 a day per environment |
| Durable Objects | SQLite-backed only | + KV-backed | `RateLimiterDO` and `TickerDO` are SQLite-backed |

CPU is summed across a service-binding chain, so a request that passes through
several workers shares one 10 ms budget. Whether every request path fits is an
empirical question, answered only by Cloudflare's CPU telemetry.

## Scheduled jobs: no cron triggers

| Worker | Clock | Job |
|---|---|---|
| `webhooks-worker` | `TickerDO`, every minute | Outbound dispatch + retry sweep |
| `integrations-worker` | `TickerDO`, every minute | Inbox drain |
| `metering-worker` | `TickerDO`, hourly at :05 | Usage rollup materialization |

- Each job worker owns its ticker, which runs that worker's own pass. One
  ticker calling the jobs over service bindings would put them all in one 10 ms
  CPU budget.
- The next alarm is set before the job runs, so a failed or killed job cannot
  stop the chain (`packages/contracts/src/ticker.ts`).
- api-edge starts the tickers: at most once per isolate every 10 minutes, after
  the response, it calls `POST /internal/ticker/ensure` on each job worker
  (`apps/api-edge/src/tickers.ts`). A deploy's verify hits `/health`, so a deploy
  starts them; an alarm survives redeploys.
- Stage and prod both run their jobs. Each environment sets
  `"triggers": { "crons": [] }` so a deploy removes older triggers.
- Each worker keeps `scheduled()`, calling the same pass, so a cron added on a
  paid account still works.

## The switch: `FREE_TIER`

Set to `"true"` in every environment of `webhooks-worker` and
`integrations-worker`. It shrinks how much backlog one pass claims:

| | `"false"` (paid) | `"true"` (default) |
|---|---|---|
| Events claimed per org per dispatch pass | 50 | 10 |
| Retryable attempts per sweep | 100 | 10 |
| Outbound deliveries per pass | unbounded | 20 |
| Inbound deliveries per drain pass | 50 | 10 |

On Workers Paid, set it to `"false"` for faster draining. Every pass resumes
from a cursor or a retry schedule, so a smaller batch drains the same queue over
more minutes rather than dropping work.

## Guards

`tests/platform-limits` fails CI on a top-level `triggers` block, crons outside
`prod`, any cron trigger in the deployed set, or a job worker missing its
`TICKER` binding or explicit empty `crons` list in an environment it deploys to.
