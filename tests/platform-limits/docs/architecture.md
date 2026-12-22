# platform-limits-tests — architecture

Two suites, both pure reads of committed files; no network, no build.

## cloudflare-account-limits.test.ts

Parses every `apps/*/wrangler.template.jsonc` (or `wrangler.jsonc`) as JSONC,
with deploy-time `@@wiring(...)@@` placeholders stripped, and checks where
`triggers` blocks may appear.

## account-budget.test.ts

Prices the deployed set. It reads each component's `component.yaml` to find the
`(component, environment)` pairs a main-push convergence deploys, applies
wrangler's inheritance rule (a top-level `triggers` block is charged to every
deployed environment), and asserts the totals against the free plan: cron
triggers (0 spent), worker scripts, Hyperdrive configs. It also checks that each
scheduled job worker binds `TICKER` and clears its crons in each environment it
deploys to.
