// The console's page cache (apps/web-console-next/worker/page-cache.mjs):
// every visitor is served one rendering of a page, so what may be cached, for
// how long, and that no server code reads the visitor are all pinned here.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const APP = resolve(here, "../../../apps/web-console-next");
const MODULE = join(APP, "worker/page-cache.mjs");

interface Env { CF_VERSION_METADATA?: { id: string } }
interface Ctx { waitUntil(p: Promise<unknown>): void }
type Handler = { fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> };
interface PageCache {
  TTL_SECONDS: number;
  MAX_ENTRIES: number;
  withPageCache(load: () => Promise<{ default: Handler }>, opts?: { now?: () => number; store?: () => unknown }): Handler;
}
const load = async (): Promise<PageCache> => (await import(MODULE)) as PageCache;

/** A stand-in for Cloudflare's cache: whole responses by key. */
function edgeCache() {
  const held = new Map<string, { body: ArrayBuffer; headers: [string, string][]; status: number }>();
  return {
    held,
    async match(key: string) {
      const e = held.get(key);
      return e ? new Response(e.body, { status: e.status, headers: e.headers }) : undefined;
    },
    async put(key: string, r: Response) {
      const headers: [string, string][] = [];
      r.headers.forEach((v, k) => headers.push([k, v]));
      held.set(key, { body: await r.arrayBuffer(), headers, status: r.status });
    },
  };
}

const HTML = { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", vary: "RSC" };

async function harness(opts: { respond?: (r: Request) => Response; edge?: ReturnType<typeof edgeCache> } = {}) {
  const { withPageCache, ...rest } = await load();
  let renders = 0;
  let clock = 1_000;
  const pending: Promise<unknown>[] = [];
  const app: Handler = {
    fetch: async (r) => {
      renders += 1;
      return opts.respond ? opts.respond(r) : new Response(`page ${renders} ${new URL(r.url).pathname}`, { headers: HTML });
    },
  };
  const isolate = () => withPageCache(async () => ({ default: app }), { now: () => clock, store: () => opts.edge });
  const get = async (h: Handler, url: string, init: RequestInit = {}, version: string | null = "v1") => {
    const res = await h.fetch(new Request(`https://console-stage.acme.workers.dev${url}`, init), version ? { CF_VERSION_METADATA: { id: version } } : {}, { waitUntil: (p) => void pending.push(p) });
    await Promise.all(pending);
    return { status: res.status, body: await res.text(), headers: res.headers };
  };
  return { ...rest, isolate, get, renders: () => renders, advance: (ms: number) => void (clock += ms) };
}

describe("the console's page cache", () => {
  it("renders a page once and serves it again as the app sent it", async () => {
    const h = await harness();
    const c = h.isolate();
    const first = await h.get(c, "/login");
    const second = await h.get(c, "/login");
    expect(h.renders()).toBe(1);
    expect(second.body).toBe(first.body);
    expect(second.headers.get("cache-control")).toBe("private, no-store");
    expect(second.headers.get("vary")).toBe("RSC");
    expect([first, second].map((r) => r.headers.get("x-console-cache"))).toEqual(["miss", "memory"]);
  });

  it("a new isolate takes the page from the data centre's cache, unchanged", async () => {
    const edge = edgeCache();
    const h = await harness({ edge });
    const first = await h.get(h.isolate(), "/orgs");
    const other = await h.get(h.isolate(), "/orgs");
    expect(h.renders()).toBe(1);
    expect(other.body).toBe(first.body);
    expect(other.headers.get("x-console-cache")).toBe("edge");
    expect(other.headers.get("cache-control")).toBe("private, no-store");
    expect(other.headers.get("vary")).toBe("RSC");
    expect([...edge.held.values()][0]!.headers).toContainEqual(["cache-control", `public, max-age=${h.TTL_SECONDS}`]);
  });

  it("keeps a redirect's status and target through both layers", async () => {
    const h = await harness({ edge: edgeCache(), respond: () => new Response(null, { status: 307, headers: { location: "/orgs/acme/settings" } }) });
    await h.get(h.isolate(), "/orgs/acme/members");
    const r = await h.get(h.isolate(), "/orgs/acme/members");
    expect([r.status, r.headers.get("location"), h.renders()]).toEqual([307, "/orgs/acme/settings", 1]);
  });

  it("never serves another deploy's page, and caches nothing without a version", async () => {
    const h = await harness({ edge: edgeCache() });
    const c = h.isolate();
    await h.get(c, "/login", {}, "v1");
    expect((await h.get(c, "/login", {}, "v2")).headers.get("x-console-cache")).toBe("miss");
    await h.get(c, "/login", {}, null);
    await h.get(c, "/login", {}, null);
    expect(h.renders()).toBe(4);
  });

  it("keeps apart what Next varies a page on: the document and its RSC payloads", async () => {
    const h = await harness();
    const c = h.isolate();
    await h.get(c, "/orgs");
    await h.get(c, "/orgs?_rsc=abc", { headers: { rsc: "1", "next-router-state-tree": "a" } });
    await h.get(c, "/orgs?_rsc=def", { headers: { rsc: "1", "next-router-state-tree": "b" } });
    expect(h.renders()).toBe(3);
  });

  it.each([
    ["a sign-in code in the query", "/auth/callback?code=secret", {}],
    ["any other query", "/login?next=/orgs", {}],
    ["a write", "/login", { method: "POST" }],
    ["a request with credentials", "/orgs", { headers: { authorization: "Bearer x" } }],
  ])("passes %s through, every time", async (_what, url, init) => {
    const edge = edgeCache();
    const h = await harness({ edge });
    const c = h.isolate();
    await h.get(c, url, init);
    await h.get(c, url, init);
    expect(h.renders()).toBe(2);
    expect(edge.held.size).toBe(0);
  });

  it.each([
    ["sets a cookie", () => new Response("x", { headers: { ...HTML, "set-cookie": "a=1" } })],
    ["failed", () => new Response("x", { status: 500, headers: HTML })],
    ["is not a page", () => new Response("{}", { headers: { "content-type": "application/json" } })],
  ])("never stores a response that %s", async (_what, respond) => {
    const h = await harness({ edge: edgeCache(), respond });
    const c = h.isolate();
    await h.get(c, "/login");
    await h.get(c, "/login");
    expect(h.renders()).toBe(2);
  });

  it("renders again after the TTL, and stays bounded", async () => {
    const h = await harness();
    const c = h.isolate();
    await h.get(c, "/login");
    h.advance(h.TTL_SECONDS * 1000 + 1);
    await h.get(c, "/login");
    expect(h.renders()).toBe(2);
    for (let i = 0; i < h.MAX_ENTRIES; i++) await h.get(c, `/orgs/o${i}`);
    const before = h.renders();
    await h.get(c, "/login");
    expect(h.renders()).toBe(before + 1);
  });

  it("a cache that throws is a page rendered as before", async () => {
    const { withPageCache } = await load();
    const broken = { match: async () => { throw new Error("down"); }, put: async () => { throw new Error("down"); } };
    const c = withPageCache(async () => ({ default: { fetch: async () => new Response("ok", { headers: HTML }) } }), { store: () => broken });
    const res = await c.fetch(new Request("https://x.dev/login"), { CF_VERSION_METADATA: { id: "v" } }, { waitUntil: () => undefined });
    expect(await res.text()).toBe("ok");
  });
});

describe("why one rendering can serve everyone", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
  const sources = files(join(APP, "src")).map((f) => ({ file: relative(APP, f), text: readFileSync(f, "utf8") }));

  it("only the root layout reads request headers, and only the host", () => {
    expect(sources.filter((s) => /from ["']next\/headers["']/.test(s.text)).map((s) => s.file)).toEqual(["src/app/layout.tsx"]);
    const layout = sources.find((s) => s.file === "src/app/layout.tsx")!.text;
    expect(layout).toMatch(/import \{ headers \} from "next\/headers"/);
    expect(layout.match(/headers\(\)/g)).toHaveLength(1);
    expect(layout).toContain('(await headers()).get("host")');
  });

  it("no server action, middleware or Worker binding gives the server a visitor to read", () => {
    expect(sources.filter((s) => /^\s*["']use server["']/m.test(s.text) || /getCloudflareContext|(^|\/)middleware\.ts$/.test(`${s.text}\n${s.file}`)).map((s) => s.file)).toEqual([]);
  });
});

describe("the deploy carries the cache", () => {
  it("the build installs it, and the version that keys it is bound", () => {
    expect(JSON.parse(readFileSync(join(APP, "package.json"), "utf8")).scripts.build).toMatch(/&& node scripts\/install-page-cache\.mjs$/);
    const wrangler = readFileSync(join(APP, "wrangler.jsonc"), "utf8");
    expect(wrangler).toContain('"version_metadata": { "binding": "CF_VERSION_METADATA" }');
    expect(wrangler).toContain('"main": ".open-next/worker.js"');
  });
});
