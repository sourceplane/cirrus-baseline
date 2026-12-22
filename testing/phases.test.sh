#!/usr/bin/env bash
# The phases in `repo-blueprint.yaml` must be the phases the bootstrap runs
# (saas-bootstrap-engine BE1).
#
# Before BE1 this could not be checked, because the two were different
# documents: `tooling/blueprint/split-phases.py` derived eight
# `flows/phases/*/blueprint.yaml` slices from this file and re-mapped their
# names to folders through a table inside the script. A mapping table in a
# generator is a fact nothing compares to anything, and it was wrong — this
# file declared `workspace` last while the folder it became, `01-scaffold`,
# runs first.
#
# THE PARTITION BELOW IS THE PRE-MIGRATION TRUTH. It is what the eight slices
# actually placed, read off them at the commit that deleted them. Its job is to
# fail if a later edit quietly moves a module between phases: the bootstrap's
# order is load-bearing (a worker cannot deploy before the D1 binding exists)
# and a module that drifts one phase earlier fails at deploy time, live, with
# nothing in this repo having looked wrong.
#
# THE HOOKS, TOO (ported from sourceplane/turso-starter's copy of this file).
# Each phase's hooks run in the one-landing order; the shape that keeps a
# bootstrap fast holds (orun >= v2.88.0): the run-level task set-up runs in
# the background, each phase finds its task just before its landing, each
# landing checks its commit in the box (`checks: local`), and the convergence
# watch reads every few seconds. And the wiring the infrastructure publishes
# is proved by the components that resolve it in the convergence — which is
# why 01-product no longer awaits it separately.
#
# bash + python3 + PyYAML. No network, no fakes, no credential.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"

echo "── repo-blueprint.yaml phases against what the bootstrap runs"
python3 - "$root" <<'PY'
import pathlib, re, sys

try:
    import yaml
except ImportError:
    sys.exit("PyYAML is required for the phase contract test (pip install pyyaml)")

root = pathlib.Path(sys.argv[1])
problems = []
def bad(m): problems.append(m)

bp = yaml.safe_load((root / "repo-blueprint.yaml").read_text())
phases = bp.get("phases") or []
if not phases:
    sys.exit("repo-blueprint.yaml declares no phases — this check has gone blind")

# What the eight slices placed, before they were deleted.
WAS = {
    # `ai-context` became `ai-deployment` + `ai-operations` in BE5: the module
    # used to copy the whole of ai/context/, which carried this repository's own
    # planning state and its Lumen provenance into every product. The partition
    # below is the pre-migration truth for everything else; this one line is a
    # deliberate, argued change and is recorded as such.
    # 01-scaffold is 01-product since the one-landing bootstrap: the same
    # phase, first, now placing everything the phases after it placed too.
    "01-product": ["ai-deployment", "ai-operations", "github-workflows", "rebrand-values", "root-gitignore",
                    "root-intent", "root-package-json",
                    "root-pnpm-lock", "root-pnpm-workspace", "root-readme", "root-turbo",
                    "tooling-eslint", "tooling-tsconfig", "tooling-wire", "vscode"],
    "02-foundation": ["cli", "contracts", "contracts-tests", "db", "db-tests",
                      "notifications-client", "notifications-client-tests", "policy-engine",
                      "policy-engine-tests", "sdk", "shared", "testing", "webhook-verifier"],
    "03-infrastructure": ["cloudflare-d1", "cloudflare-kv"],
    "04-workers": ["db-migrate", "admin-worker", "admin-worker-tests", "billing-worker", "billing-worker-tests",
                   "config-worker", "config-worker-tests", "events-worker", "events-worker-tests",
                   "identity-worker", "identity-worker-tests", "integrations-worker",
                   "integrations-worker-tests", "membership-worker", "membership-worker-tests",
                   "metering-worker", "metering-worker-tests", "notifications-worker",
                   "notifications-worker-tests", "policy-worker", "policy-worker-tests",
                   "projects-worker", "projects-worker-tests", "webhooks-worker",
                   "webhooks-worker-tests"],
    "05-edge": ["api-edge", "api-edge-tests"],
    "06-console": ["web-console-next", "web-console-next-tests"],
    "07-domain": ["cloudflare-domain"],
}
# Declared since BE1 and placing nothing: their work is hooks. `discovery-roots`
# is likewise new — the empty apps/infra/packages/tests roots orun's repo-scale
# gate requires, which the scaffold flow used to create with a mkdir.
# `tooling-deploy` arrived with the one-landing bootstrap: policy-worker's
# pre-deploy runs tooling/deploy/fleet-stubs.mjs in the product's own CI.
#
# `root-agents` places the product's AGENTS.md (orun-cloud saas-build-panel
# BV4): a finished build hands the operator a prompt that ends "clone <repo>
# and start building on it", and that is the file the agent reads first.
ADDED = {"01-product": ["discovery-roots", "platform-limits-tests", "root-agents", "tooling-deploy"]}
# `platform-limits-tests` (orun-cloud saas-baselines-free-plan FP2) is new: the
# cron and account-budget guards, taken from lumen.
# REMOVED, deliberately, and argued here rather than by editing WAS. `vscode`
# shipped `.vscode/tasks.json`, this repository's own agent loop — it runs
# agents with their sandbox bypassed against `agents/orchestrator.md` and
# `ai/state.json`, which no product carries. testing/leak.test.sh keeps it out.
REMOVED = {"01-product": ["vscode"]}
# FOLDED, deliberately: a landing has a fixed cost, and since the one-landing
# bootstrap NOTHING between the scaffold and the custom domain is a landing of
# its own: the order those phases enforced (the data plane before the fleet,
# the fleet before its bindings) is carried by the plan — enforced dependsOn
# edges and policy-worker's binding placeholders (tooling/deploy/
# fleet-stubs.mjs). The modules move whole into 01-product — nothing is lost,
# and nothing else is allowed to move with them.
# 07-domain followed when the `domain` input went: its one component ships
# parked (it subscribes to no environment until an owner wires a zone), so a
# landing of its own deployed nothing, and an on/off switch for a component
# that is already off was one more question for nothing.
FOLDED = {"02-foundation": "01-product", "03-infrastructure": "01-product",
          "04-workers": "01-product", "05-edge": "01-product", "06-console": "01-product",
          "07-domain": "01-product"}
HOOK_ONLY = {"08-docs"}

by_name = {p["name"]: p for p in phases}
names = [p["name"] for p in phases]

# ── the order IS the execution order ──────────────────────────────────────
if names != sorted(names):
    bad(f"phases are not in execution order: {names}. The numbered name IS the "
        f"order; a phase out of sequence is a barrier in the wrong place.")

# ── the partition has not drifted ─────────────────────────────────────────
for gone, into in FOLDED.items():
    if gone in by_name:
        bad(f"phase {gone} is declared again, but it is folded into {into}")
for name, was in WAS.items():
    if name in FOLDED:
        continue
    if name not in by_name:
        bad(f"phase {name} is gone — the bootstrap ran it before BE1")
        continue
    now = sorted(by_name[name].get("modules") or [])
    folded_in = [m for gone, into in FOLDED.items() if into == name for m in WAS[gone]]
    gone_now = set(REMOVED.get(name, []))
    want = sorted(m for m in was + ADDED.get(name, []) + folded_in if m not in gone_now)
    if now != want:
        moved_in = sorted(set(now) - set(want))
        moved_out = sorted(set(want) - set(now))
        bad(f"phase {name} no longer places what it placed: "
            f"gained {moved_in or '[]'}, lost {moved_out or '[]'}")

for name in HOOK_ONLY:
    if name not in by_name:
        bad(f"phase {name} is missing")
    elif by_name[name].get("modules"):
        bad(f"phase {name} places modules — it is declared as hooks only")

# ── nothing may GATE on a phase the tree cannot answer for ────────────────
#
# A hook-only phase places no files, so orun derives it as `unknown` rather
# than `done` (orun BE-O10) — deliberately, because its work is a landing in
# the task plane and a live deployment, neither of which the product repo can
# be asked about. `requires.phases` fails closed on `unknown`. So a requirement
# naming one can NEVER be satisfied, and the phase declaring it refuses for the
# whole of a real bootstrap.
#
# BE1 shipped exactly that: `05-edge` required `04-workers-restore`, and the
# epic's own open question 7 said "nothing declares one on them" — true of the
# intent, false of the file, with nothing comparing the two. It surfaced only
# once orun BE-O12 made the phases before it pass:
#
#     ✕ phase "05-edge" requires 04-workers-restore (unknown)
#
# Naming the hook-only phase's own predecessor instead loses no ordering: phase
# order in this document is what sequences a run, and `requires` is the gate
# that catches a phase run against a tree where its predecessor never happened.
for p in phases:
    for need in ((p.get("requires") or {}).get("phases") or []):
        if need in HOOK_ONLY:
            bad(f"phase {p['name']} requires {need}, which places no files — orun "
                f"derives a hook-only phase as `unknown` and requires.phases "
                f"fails closed on it, so this gate can never pass. Require its "
                f"predecessor instead.")

# ── every phase says what it is and what to budget ────────────────────────
for p in phases:
    for field in ("title", "expectedMinutes"):
        if not p.get(field):
            bad(f"phase {p['name']} declares no {field} — an operator reads both")
    if not (p.get("hooks") or {}):
        bad(f"phase {p['name']} declares no hooks — a phase that only places "
            f"files still has to land them")

# ── every contract a hook names exists ────────────────────────────────────
def hooks_of(p):
    h = p.get("hooks") or {}
    if isinstance(h, list):
        return list(h)
    return [x for slot in ("pre", "post", "await") for x in (h.get(slot) or [])]

for p in phases:
    for h in hooks_of(p) + [x for x in ((p.get("requires") or {}).get("probe") or [])]:
        rel = (h.get("with") or {}).get("contract")
        if rel and not (root / rel).exists():
            bad(f"phase {p['name']} hook {h.get('id')} names contract {rel}, "
                f"which does not exist")

run_hooks = list((bp.get("hooks") or {}).get("preInstantiate") or [])

# ── the hooks run in the one-landing order ────────────────────────────────
# Each phase's pre, post and await hooks, in order. The brokered keys are one
# `secrets` reconcile (testing/manifest.test.sh holds them to the card). No
# phase has a `pre` hook: the task is found in `post`, just before the
# landing, so that everything before it runs beside the background task
# set-up. 08-docs awaits nothing: its render probes as it writes, and its
# landing redeploys nothing.
PRE = {"01-product": [], "08-docs": []}
POST = {
    "01-product": ["retouch", "git-init", "git-stage", "rebrand", "orun-workspace",
                   "promotion", "dev-lanes", "git-restage", "rebrand-verify",
                   "console-artifact", "restage-console-artifact",
                   "repo", "link", "secrets", "task", "land"],
    "08-docs": ["promotion", "dev-lanes", "render", "task", "land"],
}
AWAIT = {"01-product": ["converge", "verify"], "08-docs": []}
for name, want in PRE.items():
    got = [h.get("id") for h in ((by_name.get(name, {}).get("hooks") or {}).get("pre") or [])]
    if got != want:
        bad(f"phase {name}'s pre hooks are {got}; want {want} — a task found in `pre` waits "
            f"for the background task set-up before the phase has done anything")
for name, want in POST.items():
    got = [h.get("id") for h in ((by_name.get(name, {}).get("hooks") or {}).get("post") or [])]
    if got != want:
        bad(f"phase {name}'s post hooks are {got}; the one-landing order is {want}")
for name, want in AWAIT.items():
    got = [h.get("id") for h in ((by_name.get(name, {}).get("hooks") or {}).get("await") or [])]
    if got != want:
        bad(f"phase {name}'s await hooks are {got}; want {want}")
for p in phases:
    for h in hooks_of(p):
        if (h.get("uses") or "").startswith("orun.pr/land@") and \
                (h.get("with") or {}).get("task") != "{{ .phase.hooks.task.outputs.key }}":
            bad(f"phase {p['name']} lands without binding the PR to its task key")

# ── THE FAST SHAPE (orun >= v2.88.0) ──────────────────────────────────────
# The run-level list is the task set-up, all of it in the background: the
# first phase's provider check, placement, rebrand, console pin, repository,
# link and secrets run while it opens the epic, the milestones and the tasks.
for h in run_hooks:
    if not h.get("background"):
        bad(f"hooks.preInstantiate {h.get('id')} is not `background: true` — the first phase "
            f"waits for it before doing anything, though nothing before its landing reads it")
# No phase keeps a `pre` hook on the task plane: it would wait for the whole
# background before the phase has placed a file.
TASK_PLANE = ("orun.task/", "orun.pr/land@")
for p in phases:
    for h in ((p.get("hooks") or {}).get("pre") or []):
        if (h.get("uses") or "").startswith(TASK_PLANE):
            bad(f"phase {p['name']} pre hook {h.get('id')} uses {h['uses']} — it waits for "
                f"the background task set-up; find the task in `post`, just before the landing")
# Every landing checks its commit here and merges, instead of waiting for a
# runner to plan the tree this box just wrote.
for p in phases:
    for h in hooks_of(p):
        if (h.get("uses") or "").startswith("orun.pr/land@") and (h.get("with") or {}).get("checks") != "local":
            bad(f"phase {p['name']} lands with checks {(h.get('with') or {}).get('checks', 'ci')!r}, "
                f"not 'local' — it waits for a runner to plan a tree that is here")
# The convergence watch reads every few seconds, not the action's default 40.
for p in phases:
    for h in ((p.get("hooks") or {}).get("await") or []):
        if (h.get("uses") or "").startswith("orun.run/watch@"):
            every = (h.get("with") or {}).get("pollSeconds")
            if not isinstance(every, int) or every > 10:
                bad(f"phase {p['name']} watches its convergence every {every or 40} s; at most 10 — "
                    f"the build goes on that much after the run is green")

# ── THE WIRING IS PROVED BY ITS READERS ───────────────────────────────────
#
# Each infra apply lease-publishes a wiring document (`secretOutputs:
# "WIRING_X=wiring"`) to the project's stage and prod rungs. 01-product used
# to ask the platform afterwards whether they were there
# (`orun.secrets/exists@v1`). It no longer does, because components in the
# same convergence resolve them as their jobs start, from the `secretEnv`
# refs in their component.yaml — the place every later run reads them — and
# that resolution is fail-closed: a missing document fails the lane, so a
# green convergence has already said it is there.
#
# That holds only while every published document has such a reader on stage
# AND on prod: a `secretEnv` ref (an `optionalSecretEnv` one skips a missing
# key), in a component that runs in both environments on a merge to main and
# waits there for its publisher (`mode: enforced` on github-push-main — or it
# would start before the apply). A pull request deploys nothing, so on one
# nothing waits (advisory). A document nothing reads that way must be awaited
# again (orun.secrets/exists@v1, stage and prod), and is then exempt here.
intent = yaml.safe_load((root / "intent.yaml").read_text()) or {}
env_mode = {n: (e or {}).get("dependencyMode") for n, e in (intent.get("environments") or {}).items()}
comps = {}
for f in root.rglob("component.yaml"):
    if "node_modules" in f.parts or ".git" in f.parts:
        continue
    d = yaml.safe_load(f.read_text()) or {}
    comps[(d.get("metadata") or {}).get("name")] = (f.relative_to(root).as_posix(), d.get("spec") or {})

def subscribed(spec):
    return {s.get("name"): s for s in ((spec.get("subscribe") or {}).get("environments") or [])}

def edge_mode(spec, env, target, trigger):
    """A dependsOn edge's mode in one environment under one trigger, by orun's
    precedence: the edge's modeRules, its mode, then the lane's — the
    subscription's dependencyRules, its dependencyMode, the environment's
    dependencyMode, enforced."""
    edge = next((d for d in spec.get("dependsOn") or [] if d.get("component") == target), None)
    if edge is None:
        return None
    for r in edge.get("modeRules") or []:
        if (r.get("when") or {}).get("triggerRef") == trigger:
            return r.get("mode")
    if edge.get("mode"):
        return edge["mode"]
    sub = subscribed(spec).get(env) or {}
    for r in sub.get("dependencyRules") or []:
        if (r.get("when") or {}).get("triggerRef") == trigger:
            return r.get("mode")
    return sub.get("dependencyMode") or env_mode.get(env) or "enforced"

REF = re.compile(r"^secret://[^/]+/[^/]+/([^/]+)/([A-Za-z0-9_]+)$")
def resolves(spec, key):
    """The environments whose `key` document this component's jobs resolve, fail-closed."""
    envs = set()
    for ref in (spec.get("secretEnv") or {}).values():
        m = REF.match(str(ref).strip())
        if m and m.group(2) == key:
            envs |= set(subscribed(spec)) if m.group(1) == "{{ .environment }}" else {m.group(1)}
    return envs

publishes = {}
for name, (rel, spec) in comps.items():
    outs = str((spec.get("parameters") or {}).get("secretOutputs") or "")
    for pair in filter(None, (x.strip() for x in outs.split(","))):
        key = pair.split("=", 1)[0]
        if key.startswith("WIRING_"):
            publishes[key] = name
if not publishes:
    bad("no infra component lease-publishes a WIRING_* document — this check has gone blind")
awaited = {k for p in phases for h in ((p.get("hooks") or {}).get("await") or [])
           if (h.get("uses") or "").startswith("orun.secrets/exists@")
           and set((h.get("with") or {}).get("environments") or []) >= {"stage", "prod"}
           for k in ((h.get("with") or {}).get("keys") or [])}
module_of = {(m.get("from") or "").rstrip("/"): m for m in bp.get("modules") or []}
readers = {}
for key, pub in sorted(publishes.items()):
    seen = set()
    for name, (rel, spec) in sorted(comps.items()):
        envs = resolves(spec, key)
        if not envs or name == pub:
            continue
        readers.setdefault(key, []).append(name)
        for env in sorted({"stage", "prod"} & set(subscribed(spec))):
            if edge_mode(spec, env, pub, "github-push-main") != "enforced":
                bad(f"{rel} reads {key} and does not wait for {pub} on {env} on a merge to main — "
                    f"declare dependsOn {pub} with mode: enforced")
            if edge_mode(spec, env, pub, "github-pull-request") != "advisory":
                bad(f"{rel} waits for {pub} on {env} on a pull request, which deploys nothing — "
                    f"make the edge advisory on github-pull-request")
        if {"stage", "prod"} <= set(subscribed(spec)):
            seen |= envs
        mod = module_of.get(rel.rsplit("/", 1)[0])
        pub_mod = module_of.get(comps[pub][0].rsplit("/", 1)[0])
        if mod and pub_mod and pub_mod["name"] not in (mod.get("dependsOn") or []):
            bad(f"module {mod['name']} reads {key} and is not placed after {pub_mod['name']} (module dependsOn)")
    missing = {"stage", "prod"} - seen
    if missing and key not in awaited:
        bad(f"{key} ({pub}) is resolved on {sorted(missing)} by nothing in the convergence — a "
            f"green run no longer says it was published there; await it with "
            f"orun.secrets/exists@v1 on stage and prod")

# ── every phase has a documentation page, and every page a phase ──────────
# This replaces BE1's "every flows/phases folder has a phase declared here".
# The folders are gone (BE4), and the thing that can now drift out from under
# a reader is `docs/phases/`: a page for a phase nobody runs, or a phase
# nobody documented. A folded phase's page goes with it: its story is told on
# the page of the phase it was folded into.
DOC_SHARED = {}
docs_dir = root / "docs" / "phases"
pages = {f.stem for f in docs_dir.glob("*.md")} - {"README", "TIMINGS"}
for p in phases:
    want = DOC_SHARED.get(p["name"], p["name"])
    if want not in pages:
        bad(f"phase {p['name']} has no page at docs/phases/{want}.md")
for page in sorted(pages):
    if page not in by_name and page not in DOC_SHARED.values():
        bad(f"docs/phases/{page}.md documents a phase repo-blueprint.yaml "
            f"does not declare")

# ── narration: authored here, printed from state (BE2) ────────────────────
#
# The plan put these checks in manifest.test.sh. They are here instead, and
# the reason is the same one that makes the checks worth having: that test is
# about `blueprint.yaml`, the CONSOLE manifest, and what it promises an
# operator. Narration is a property of `repo-blueprint.yaml`, so putting the
# checks there would have meant reading a second file in a test named after
# the first.
#
# What orun's event stream actually carries, which is what a line may name.
META_AT = {
    # start/await/failed render against the phase's opening meta …
    "start": {"files", "expectedMinutes"},
    "await": {"files", "expectedMinutes"},
    "failed": {"files", "expectedMinutes"},
    # … and only `done` has run to a close, so only `done` knows how long it
    # took or what comes next. A `start` line naming `elapsed` would render
    # empty at the one moment it was written for.
    "done": {"files", "expectedMinutes", "elapsed", "next"},
}
STATE_WORDS = {"done", "failed", "complete", "completed", "succeeded", "skipped"}
PHASE_KEYS = {"name", "title"}
input_keys = set((bp.get("inputs") or {}).keys())

# THE WORKSPACE COMES FROM THE BUILD. A console build cannot send
# `orunWorkspace` (the manifest's input keys are lowercase, and the console
# holds only repository facts), so without `from: workspace` it is empty
# there, and phase 01 writes `workspace: ws_SET_ME` into the product, points
# every secret ref at the repository's name, and links with `--org ""`.
# orun >= v2.58.11 fills it from the workspace the build runs in.
ws_input = (bp.get("inputs") or {}).get("orunWorkspace") or {}
if ws_input.get("from") != "workspace":
    bad("inputs.orunWorkspace must declare `from: workspace` — a console build has no other way to say it")

def strip_expressions(line):
    out, rest = [], line
    while True:
        i = rest.find("{{")
        if i < 0:
            out.append(rest)
            return "".join(out)
        out.append(rest[:i])
        j = rest.find("}}", i)
        if j < 0:
            return "".join(out)
        rest = rest[j + 2:]

def refs(line):
    """Every `.a.b` path inside an expression."""
    found = []
    for expr in re.findall(r"\{\{(.*?)\}\}", line, re.S):
        found += re.findall(r"\.([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)", expr)
    return found

def check_line(where, line, slot, hook_ids):
    # Rule 2: prose may describe the world, never assert the run's state.
    prose = strip_expressions(line).lower()
    for w in STATE_WORDS:
        if re.search(rf"\b{w}\b", prose):
            bad(f"{where} asserts {w!r} — `state` is the truth and narration is "
                f"the caption. Describe the world, not the run.")
    # Rule 3: every reference resolves against what the engine actually emits.
    for ref in refs(line):
        parts = ref.split(".")
        root = parts[0]
        if root == "phase":
            if len(parts) != 2 or parts[1] not in PHASE_KEYS:
                bad(f"{where} names .{ref}; a phase carries {sorted(PHASE_KEYS)}")
        elif root == "inputs":
            if len(parts) != 2 or parts[1] not in input_keys:
                bad(f"{where} names .{ref}, which is not a declared input")
        elif root == "meta":
            allowed = META_AT.get(slot, META_AT["start"])
            if len(parts) != 2 or parts[1] not in allowed:
                bad(f"{where} names .{ref}; the {slot} event carries "
                    f"{sorted(allowed)}")
        elif root == "hooks":
            if len(parts) < 2 or parts[1] not in hook_ids:
                bad(f"{where} names .{ref}; this phase has no hook {parts[1] if len(parts)>1 else '?'!r}")
        else:
            bad(f"{where} names .{ref}; narration may reference phase, inputs, "
                f"meta and hooks")

for p in phases:
    n = p.get("narrate") or {}
    ids = {h.get("id") for h in hooks_of(p)}
    awaits = bool((p.get("hooks") or {}).get("await"))
    # A phase that awaits nothing never says its await line — except while
    # `requires.probe` waits for a provider, which is a waiting event too.
    if n.get("await") and not awaits and not (p.get("requires") or {}).get("probe"):
        bad(f"phase {p['name']} declares narrate.await and waits on nothing — "
            f"nobody would ever read it")
    for slot in ("start", "await", "done", "failed"):
        line = n.get(slot)
        # `await` IS OPTIONAL, and this baseline authors none (orun-cloud
        # saas-build-panel BV4). It captions a WAITING event, which is the
        # convergence or a provider connection `requires.probe` is still
        # asking for — one fixed sentence is false for one of them. Left
        # unauthored, orun generates "<title>: <reason>" from the engine's own
        # reason, which is true for both; a line naming `.meta.waitingOn` would
        # read "Waiting on waiting for…", because the reasons are whole clauses.
        # An authored one is still held to every rule below.
        if not line and slot == "await":
            continue
        if not line:
            bad(f"phase {p['name']} declares no narrate.{slot} — an operator sees "
                f"a generated line instead of the one this baseline meant")
            continue
        check_line(f"phase {p['name']} narrate.{slot}", line, slot, ids)

    # An `await` is the one place an operator is left waiting with nothing
    # happening on screen, so it is the one place a line is not optional.
    for h in ((p.get("hooks") or {}).get("await") or []):
        line = h.get("narrate")
        if not line:
            bad(f"phase {p['name']} await hook {h.get('id')} declares no narrate "
                f"— a wait with no words reads as a stalled build")
            continue
        check_line(f"phase {p['name']} hook {h.get('id')} narrate", line, "done", ids)

    for slot in ("pre", "post"):
        for h in ((p.get("hooks") or {}).get(slot) or []):
            if h.get("narrate"):
                check_line(f"phase {p['name']} hook {h.get('id')} narrate",
                           h["narrate"], "start", ids)

# ── what BE1 and BE4 deleted stays deleted ────────────────────────────────
if (root / "flows").exists():
    bad("flows/ is back — the bootstrap is the blueprint, and every mechanism "
        "that layer carried is a typed action in the orun binary (BE4)")
if (root / "tooling" / "blueprint" / "split-phases.py").exists():
    bad("split-phases.py is back — orun's phase overlay refuses the cross-phase "
        "edge the splitter used to prune")

if problems:
    print("FAIL: the blueprint's phases and the bootstrap disagree:", file=sys.stderr)
    for p in problems:
        print(f"  - {p}", file=sys.stderr)
    sys.exit(1)

placed = sum(len(p.get("modules") or []) for p in phases)
narrated = sum(len(p.get("narrate") or {}) for p in phases)
narrated += sum(1 for p in phases for h in hooks_of(p) if h.get("narrate"))
print(f"   {len(phases)} phases, {placed} modules, "
      f"{len(HOOK_ONLY)} hook-only — in execution order")
print(f"   hooks in the one-landing order; task set-up in the background, every landing checked here")
for key in sorted(publishes):
    print(f"   {key} ({publishes[key]}): resolved in the convergence by {len(readers.get(key, []))} "
          f"reader(s), each waiting for it on main{' — and awaited' if key in awaited else ''}")
print(f"   {narrated} authored narration lines, every reference resolving")
PY

echo "phases.test.sh: ok"
