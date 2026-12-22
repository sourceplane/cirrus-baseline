// The console's page cache (orun-cloud saas-baselines-free-plan, risk FP-D).
//
// Every console route renders on the server for each request, at 10-50 ms of
// CPU. Workers Free allows 10 ms: it tolerates a few overruns, then answers
// error 1102, and a burst of ~30 requests a second kept the console failing
// for minutes. The rendered page is the same for every visitor — the session
// lives in the browser, and the server reads only the host and the Worker's
// `vars` — so it is rendered once and served from here.
//
// WHAT MAKES THIS SAFE, and must stay true: no server code reads a cookie, a
// session or anything else about the visitor. The guard is
// tests/web-console-next/src/page-cache.test.ts, which fails when server code
// starts to. A page that must read one has to be excluded here first.
//
// - Keyed by host, path, the headers Next varies a page on, and the deployed
//   version: a deploy (code or `vars`) never serves an older deploy's page.
//   With no version id nothing is cached.
// - A request with a query (other than Next's own `_rsc`) passes through: it
//   can carry a sign-in code, and the page may render it.
// - A response that sets a cookie is never stored.
// - Two layers: this isolate's memory, then Cloudflare's cache for the data
//   centre. A cache that fails is skipped; the page is rendered as before.
// - The browser still gets the app's own `cache-control` (no-store).

export const TTL_SECONDS = 3600;
export const MAX_ENTRIES = 200;
export const MAX_BODY_BYTES = 512 * 1024;

const VARY = ["rsc", "next-router-state-tree", "next-router-prefetch", "next-router-segment-prefetch", "next-url"];
const STATUSES = new Set([200, 307, 308, 404]);
const TYPES = /^(text\/html|text\/x-component|application\/manifest\+json)/;
const KEPT_CONTROL = "x-console-cache-control";

/** May this request be answered from the cache? */
export function cacheable(request, version) {
  if (!version || request.method !== "GET" || request.headers.has("authorization")) return false;
  const { pathname, searchParams } = new URL(request.url);
  if (pathname.startsWith("/_next/") || pathname.startsWith("/cdn-cgi/") || pathname.startsWith("/api/")) return false;
  return [...searchParams.keys()].every((k) => k === "_rsc");
}

/** May this response be stored? */
export function storable(response) {
  if (!STATUSES.has(response.status) || response.headers.has("set-cookie")) return false;
  return response.status === 307 || response.status === 308
    ? response.headers.has("location")
    : TYPES.test(response.headers.get("content-type") ?? "");
}

async function keyOf(request, version) {
  const url = new URL(request.url);
  const parts = [version, url.host, url.pathname, ...VARY.map((h) => request.headers.get(h) ?? "")];
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts)));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${url.origin}/__console-page-cache/${hex}`;
}

function answer(entry, from) {
  const headers = new Headers(entry.headers);
  headers.set("x-console-cache", from);
  return new Response(entry.body, { status: entry.status, headers });
}

/**
 * The console Worker with its page cache. `loadApp` imports OpenNext's worker
 * only when a page has to be rendered, so a cached page never starts Next.
 */
export function withPageCache(loadApp, { now = Date.now, store = () => globalThis.caches?.default } = {}) {
  const memory = new Map();
  const remember = (key, entry) => {
    if (memory.size >= MAX_ENTRIES) memory.delete(memory.keys().next().value);
    memory.set(key, { ...entry, until: now() + TTL_SECONDS * 1000 });
  };

  return {
    async fetch(request, env, ctx) {
      const render = async () => (await loadApp()).default.fetch(request, env, ctx);
      const version = env?.CF_VERSION_METADATA?.id;
      if (!cacheable(request, version)) return render();

      const key = await keyOf(request, version);
      const held = memory.get(key);
      if (held && held.until > now()) return answer(held, "memory");

      const edge = store();
      const found = await edge?.match(key).catch(() => undefined);
      if (found) {
        const headers = new Headers(found.headers);
        const control = headers.get(KEPT_CONTROL);
        headers.delete(KEPT_CONTROL);
        headers.delete("age");
        headers.delete("cf-cache-status");
        if (control) headers.set("cache-control", control);
        else headers.delete("cache-control");
        // Cloudflare's cache stores no redirect as such; the status is kept beside it.
        const status = Number(headers.get("x-console-cache-status") ?? found.status);
        headers.delete("x-console-cache-status");
        const vary = headers.get("x-console-cache-vary");
        headers.delete("x-console-cache-vary");
        if (vary) headers.set("vary", vary);
        const entry = { status, headers: [...headers], body: await found.arrayBuffer() };
        remember(key, entry);
        return answer(entry, "edge");
      }

      const response = await render();
      if (!storable(response)) return response;
      const entry = { status: response.status, headers: [...response.headers], body: await response.arrayBuffer() };
      if (entry.body.byteLength > MAX_BODY_BYTES) return answer(entry, "skip");
      remember(key, entry);
      if (edge) {
        const headers = new Headers(entry.headers);
        const control = headers.get("cache-control");
        if (control) headers.set(KEPT_CONTROL, control);
        headers.set("cache-control", `public, max-age=${TTL_SECONDS}`);
        // `Vary` is already in the key, and Cloudflare's cache would refuse some values of it.
        const vary = headers.get("vary");
        headers.delete("vary");
        if (vary) headers.set("x-console-cache-vary", vary);
        headers.set("x-console-cache-status", String(entry.status));
        ctx.waitUntil(edge.put(key, new Response(entry.body, { status: 200, headers })).catch(() => undefined));
      }
      return answer(entry, "miss");
    },
  };
}
