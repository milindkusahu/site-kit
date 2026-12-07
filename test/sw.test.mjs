import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../assets/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://site.example";

let lastBody = "";
let storedKeys = new Map();

function worker(respond) {
  const store = new Map();
  const key = (req) => { const url = new URL(typeof req === "string" ? req : req.url, ORIGIN); return url.pathname + url.search; };
  storedKeys = store;
  const cache = { put: async (req, res) => void store.set(key(req), res), add: async () => undefined };
  const caches = { open: async () => cache, match: async (req) => store.get(key(req))?.clone(), keys: async () => [], delete: async () => true };
  const listeners = {};
  const self = { location: { origin: ORIGIN }, addEventListener: (type, fn) => void (listeners[type] = fn), skipWaiting() {}, clients: { claim() {} } };
  vm.runInNewContext(source, { self, caches, fetch: async (req) => respond(req), URL, Response, Promise });
  return async (path, mode = "no-cors") => {
    let pending;
    const background = [];
    const request = { url: `${ORIGIN}${path}`, method: "GET", mode };
    listeners.fetch({ request, respondWith: (p) => void (pending = p), waitUntil: (p) => void background.push(p) });
    const res = await pending;
    await Promise.all(background);
    await new Promise((r) => setTimeout(r, 0));
    lastBody = await res.clone().text();
    return res.status;
  };
}

describe("service worker", () => {
  it("doesn't keep serving an asset error after the origin recovers", async () => {
    let up = false;
    const get = worker(() => new Response(up ? "ok" : "down", { status: up ? 200 : 503 }));
    expect(await get("/_astro/app.js")).toBe(503);
    up = true;
    expect(await get("/_astro/app.js")).toBe(200);
  });

  it("caches a good asset and serves it when the network fails", async () => {
    let up = true;
    const get = worker(() => (up ? new Response("ok", { status: 200 }) : Promise.reject(new TypeError("offline"))));
    expect(await get("/_astro/app.js")).toBe(200);
    up = false;
    expect(await get("/_astro/app.js")).toBe(200);
  });

  it("falls back to the last good page, not a cached error page, when offline", async () => {
    let status = 200;
    const get = worker(() => (status === 0 ? Promise.reject(new TypeError("offline")) : new Response("page", { status })));
    expect(await get("/guide/", "navigate")).toBe(200);
    status = 500;
    await get("/guide/", "navigate");
    status = 0;
    expect(await get("/guide/", "navigate")).toBe(200);
  });

  it("serves the last good page when the origin returns a server error", async () => {
    let status = 200;
    const get = worker(() => new Response("page", { status }));
    expect(await get("/tool/", "navigate")).toBe(200);
    status = 503;
    expect(await get("/tool/", "navigate")).toBe(200);
  });

  it("passes a server error through for a page it has never cached, and a 404 always", async () => {
    let status = 503;
    const get = worker(() => new Response("page", { status }));
    expect(await get("/new/", "navigate")).toBe(503);
    status = 200;
    expect(await get("/gone/", "navigate")).toBe(200);
    status = 404;
    expect(await get("/gone/", "navigate")).toBe(404);
  });

  it("refreshes a cached asset rebuilt at the same URL, one view later", async () => {
    let version = "v1";
    const get = worker(() => new Response(version, { status: 200 }));
    await get("/images/feature.webp");
    expect(lastBody).toBe("v1");
    version = "v2";
    await get("/images/feature.webp");
    expect(lastBody).toBe("v1");
    await get("/images/feature.webp");
    expect(lastBody).toBe("v2");
  });

  it("keeps the cached asset when the background refresh fails", async () => {
    let up = true;
    const get = worker(() => (up ? new Response("ok", { status: 200 }) : Promise.reject(new TypeError("offline"))));
    await get("/fonts/a.woff2");
    up = false;
    expect(await get("/fonts/a.woff2")).toBe(200);
    expect(lastBody).toBe("ok");
  });

  it("keeps a page under its path, never the query a share link carries", async () => {
    let up = true;
    const get = worker(() => (up ? new Response("tool", { status: 200 }) : Promise.reject(new TypeError("offline"))));
    expect(await get("/?text=my+secret&font=wingdings", "navigate")).toBe(200);
    expect([...storedKeys.keys()]).toEqual(["/"]);
    up = false;
    expect(await get("/?text=never+seen", "navigate")).toBe(200);
    expect(lastBody).toBe("tool");
  });
});
