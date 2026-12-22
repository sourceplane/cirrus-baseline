# platform-limits-tests

Structural guards on the **Cloudflare per-account limits** the worker fleet
deploys under, read straight off the committed `wrangler` templates and
`component.yaml` files.

These are not runtime tests. They defend limits that are per-account and only
bite at deploy time, after every other lane has gone green. The cron-trigger
ceiling is the motivating case: nothing in one worker's config is wrong, the
arithmetic across all workers and all environments is, and the only feedback is
a failed deploy reading `This account has reached the Workers Free limit of 5
cron triggers per account`.

The budget these numbers come from is `specs/profiles/free-tier.md`. The suite
was taken from lumen's (`sourceplane/lumen`, `tests/platform-limits`), keeping
the cron and account-budget gates.

## Gates

- No worker declares `triggers` at the top level, where every named environment
  inherits it (one declaration, one trigger per deployed environment).
- Only `prod` may declare crons, and the fleet declares none: the **account
  budget**, summed across every `(component, environment)` pair a main-push
  convergence deploys, is 0 cron triggers.
- Each scheduled job worker (webhooks, integrations, metering) binds its
  `TickerDO` as `TICKER`, and sets an explicit empty `crons` list, in every
  environment that deploys.
- Worker scripts and Hyperdrive configs (none here; the fleet uses D1) stay inside the free plan's 100 and 10.
