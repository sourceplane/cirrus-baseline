# platform-limits-tests — runbook

**"declares no crons at the top level of any worker"** — a `triggers` block was
added at the top of a wrangler template. Every named environment inherits it.
Scheduled work runs on a `TickerDO` alarm instead (`apps/*/src/ticker.ts`,
`packages/contracts/src/ticker.ts`).

**"spends exactly the budget the profile documents"** — a cron trigger appeared
in the deployed set. The fleet spends none; give the job a `TickerDO` instead.
Spending a trigger is a decision about a resource shared by every product in
the account: change `CRON_SLOTS_SPENT` and `specs/profiles/free-tier.md` in the
same change.

**"binds TickerDO as TICKER in every environment that deploys"** — a job
worker lost its Durable Object binding in an environment. Nothing else runs its
job there. Durable Object bindings are not inherited: repeat the block in the
environment.

**"clears the cron triggers an older version declared"** — an environment of a
job worker has no `"triggers": { "crons": [] }`. Without the explicit empty list
a deploy can leave an older version's cron in place.
