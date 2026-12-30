import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../assets/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://site.example";

let lastBody = "";
let storedKeys = new Map();
let installed = () => undefined;

function worker(respond, { languages = "", open = [] } = {}) {
  const store = new Map();
  const key = (req) => { const url = new URL(typeof req === "string" ? req : req.url, ORIGIN); return url.pathname + url.search; };
  storedKeys = store;
  const cache = { put: async (req, res) => void store.set(key(req), res), add: async (path) => { const res = await respond({ url: `${ORIGIN}${path}` }); if (!res.ok) throw new TypeError("not ok"); store.set(key(path), res); } };
  const caches = { open: async () => cache, match: async (req) => store.get(key(req))?.clone(), keys: async () => [], delete: async () => true };
  const listeners = {};
  const self = { location: { origin: ORIGIN, href: `${ORIGIN}/sw.js${languages && `?languages=${languages}`}` }, addEventListener: (type, fn) => void (listeners[type] = fn), skipWaiting() {}, clients: { claim() {}, matchAll: async () => open.map((path) => ({ url: `${ORIGIN}${path}` })) } };
  vm.runInNewContext(source, { self, caches, fetch: async (req) => respond(req), URL, Response, Promise });
  installed = () => { let done; listeners.install({ waitUntil: (p) => void (done = p) }); return done; };
  return async (path, mode = "no-cors", referrer = "") => {
    let pending;
    const background = [];
    const request = { url: `${ORIGIN}${path}`, method: "GET", mode, referrer };
    listeners.fetch({ request, respondWith: (p) => void (pending = p), waitUntil: (p) => void background.push(p) });
    const res = await pending;
    await Promise.all(background);
    await new Promise((r) => setTimeout(r, 0));
    lastBody = await res.clone().text();
    return res.status;
  };
}

async function sendMessage(data, url, respond, scripts = {}) {
  const added = [];
  const saved = new Map();
  const cache = { put: async (key, res) => void saved.set(key, res), add: async (file) => void added.push(file), match: async (file) => new Response(scripts[file] ?? "") };
  const listeners = {};
  const self = { location: { origin: ORIGIN, href: `${ORIGIN}/sw.js` }, addEventListener: (type, fn) => void (listeners[type] = fn) };
  vm.runInNewContext(source, { self, caches: { open: async () => cache }, fetch: async (address) => respond(address), URL, Promise });
  let work = Promise.resolve();
  listeners.message?.({ data, source: { url }, waitUntil: (p) => void (work = p) });
  await work;
  return { added, saved: [...saved.keys()] };
}

async function activate(names) {
  const kept = new Set(names);
  const listeners = {};
  const caches = { keys: async () => [...kept], delete: async (name) => kept.delete(name) };
  const self = { location: { origin: ORIGIN, href: `${ORIGIN}/sw.js` }, addEventListener: (type, fn) => void (listeners[type] = fn), clients: { claim() {} } };
  vm.runInNewContext(source, { self, caches, URL, Promise });
  let work;
  listeners.activate({ waitUntil: (p) => void (work = p) });
  await work;
  return [...kept];
}

describe("a new version", () => {
  const own = /const VERSION = "(v\d+)"/.exec(source)[1];

  it("deletes its own older caches and keeps the ones the site made", async () => {
    const site = ["background-model", "pages-of-the-album", "my-assets-v1"];
    expect(await activate(["pages-v1", "assets-v2", `pages-${own}`, `assets-${own}`, ...site])).toEqual([`pages-${own}`, `assets-${own}`, ...site]);
  });
});

describe("the first page of a first visit", () => {
  const html = '<link href="/_astro/a.css"><img src="/i/b.webp" srcset="/i/b-640.webp 640w, /i/b.webp 1120w"><meta content="https://site.example/og/c.png"><a href="/kontak/">';

  it("is saved with its own files, under its path without the query, when it asks", async () => {
    const { added, saved } = await sendMessage("save-page", `${ORIGIN}/tool/?text=secret`, () => new Response(html));
    expect(saved).toEqual([`${ORIGIN}/tool/`]);
    expect(added).toEqual(["/_astro/a.css", "/i/b.webp", "/i/b-640.webp"]);
  });

  it("is saved with the scripts its scripts import, each once, and without the ones they only load when asked", async () => {
    const page = '<script type="module" src="/_astro/app.1-a.js"></script><script type="module" src="/_astro/menu.js"></script>';
    const scripts = {
      "/_astro/app.1-a.js": 'import{a as b}from"./units.B_x4-.js";import"./side.js";import x from \'/_astro/deep/x.js\';const heavy=()=>import("./heavy.js");',
      "/_astro/menu.js": 'import{c}from"./units.B_x4-.js";',
      "/_astro/units.B_x4-.js": 'import{d}from"./app.1-a.js";export{d}from"./last.js";',
      "/_astro/deep/x.js": 'import"../up.js";import"/engine/glue.mjs";',
    };
    const { added } = await sendMessage("save-page", `${ORIGIN}/tool/`, () => new Response(page), scripts);
    expect(added.toSorted()).toEqual(["app.1-a.js", "deep/x.js", "last.js", "menu.js", "side.js", "units.B_x4-.js", "up.js"].map((file) => `/_astro/${file}`).concat("/engine/glue.mjs"));
  });

  it("isn't saved when it is an error page, the network fails or the message is another one", async () => {
    const answers = [
      await sendMessage("save-page", `${ORIGIN}/gone/`, () => new Response(html, { status: 404 })),
      await sendMessage("save-page", `${ORIGIN}/tool/`, () => Promise.reject(new TypeError("offline"))),
      await sendMessage("hello", `${ORIGIN}/tool/`, () => new Response(html)),
    ];
    expect(answers).toEqual(answers.map(() => ({ added: [], saved: [] })));
  });
});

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

  it("keeps a module named .mjs, so a tool's engine loads offline too", async () => {
    let online = true;
    const get = worker(() => (online ? new Response("export {}") : Promise.reject(new TypeError("offline"))));
    await get("/engine/runtime.min.mjs");
    online = false;
    expect(await get("/engine/runtime.min.mjs")).toBe(200);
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

  describe("offline page per language", () => {
    const site = (state) => (req) => {
      const { pathname } = new URL(req.url);
      state.asked?.push(pathname);
      if (!state.up) return Promise.reject(new TypeError("offline"));
      return new Response(pathname, { status: pathname.startsWith("/fr/offline") ? 404 : 200 });
    };

    it("keeps the language of the page that was open at install, and shows it without a line", async () => {
      const state = { up: true };
      const get = worker(site(state), { languages: "de,ar,zh-CN", open: ["/zh-CN/tool/"] });
      await installed();
      expect([...storedKeys.keys()].sort()).toEqual(["/offline/", "/zh-CN/offline/"]);
      state.up = false;
      await get("/zh-CN/never-opened/", "navigate");
      expect(lastBody).toBe("/zh-CN/offline/");
    });

    it("keeps a second language when a page in it opens later", async () => {
      const state = { up: true };
      const get = worker(site(state), { languages: "de,ar", open: ["/de/"] });
      await installed();
      await get("/ar/", "navigate");
      state.up = false;
      await get("/ar/never-opened/", "navigate");
      expect(lastBody).toBe("/ar/offline/");
    });

    it("shows /offline/ for the main language, an unknown one and a language whose page is missing", async () => {
      const state = { up: true };
      const get = worker(site(state), { languages: "de,fr", open: ["/fr/"] });
      await installed();
      await get("/fr/", "navigate");
      state.up = false;
      for (const path of ["/tool/", "/es/tool/", "/fr/tool/", "/"]) {
        await get(path, "navigate");
        expect(lastBody, path).toBe("/offline/");
      }
    });

    it("answers in the language the visitor came from when the new one was never opened", async () => {
      const state = { up: true };
      const get = worker(site(state), { languages: "de,ar", open: ["/de/"] });
      await installed();
      state.up = false;
      for (const [from, shown] of [["/de/tool/?a=b", "/de/offline/"], ["/tool/", "/offline/"], ["", "/offline/"]]) {
        await get("/ar/", "navigate", from && `${ORIGIN}${from}`);
        expect(lastBody, from).toBe(shown);
      }
      await get("/ar/", "navigate", "https://other.example/de/");
      expect(lastBody).toBe("/offline/");
    });

    it("shows the main language's page when that is what the visitor picked", async () => {
      const state = { up: true };
      const get = worker(site(state), { languages: "de,ar", open: ["/de/"] });
      await installed();
      state.up = false;
      await get("/tool/", "navigate", `${ORIGIN}/de/tool/`);
      expect(lastBody).toBe("/offline/");
    });

    it("asks for no language page on a site that lists none", async () => {
      const state = { up: true, asked: [] };
      const get = worker(site(state), { open: ["/de/"] });
      await installed();
      await get("/de/", "navigate");
      expect(state.asked).toEqual(["/offline/", "/de/"]);
    });
  });
});
