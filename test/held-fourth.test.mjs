import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";
import { createSeo } from "../src/seo/create-seo.ts";
import { applyHeld, isLive, liveCount } from "../src/seo/held.ts";

const LONG = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
const page = (title, body = "", head = "") => `<!doctype html><html lang="en"><head><title>${title}</title>${head}</head><body><main data-page-type="explainer"><h1>${title}</h1><p>${LONG}</p>${body}</main></body></html>`;
let server;
let base;
let routes = {};
beforeAll(async () => {
  server = createServer((req, res) => {
    const hit = routes[req.url];
    if (!hit) return res.writeHead(404, { "content-type": "text/html" }).end("<html><body><main>Not found</main></body></html>");
    if (hit.redirect) return res.writeHead(301, { location: hit.redirect }).end();
    return res.writeHead(200, { "content-type": hit.type ?? "text/html" }).end(hit.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());

const sitemap = (...urls) => ({ type: "application/xml", body: `<urlset>${urls.map((u) => `<url><loc>${u.startsWith("http") ? u : base + u}</loc></url>`).join("")}</urlset>` });
const PLAN = { releases: [{ n: 1, liveOn: "2026-12-22" }], pages: [{ path: "/", release: 1 }, { path: "/about/", release: 1 }, { path: "/held-one/", release: 2, names: ["Held One Tool"] }, { path: "/es/about/", release: 2, names: ["Acerca de nosotros"] }] };
const tree = (files) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dist4-"));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), body);
  }
  return dir;
};
const run = async (options = {}, plan = PLAN) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "root4-"));
  mkdirSync(path.join(root, "docs"), { recursive: true });
  mkdirSync(path.join(root, "src", "lib", "seo"), { recursive: true });
  writeFileSync(path.join(root, "docs", "releases.json"), JSON.stringify(plan));
  writeFileSync(path.join(root, "src", "lib", "seo", "held.json"), "{}");
  return runAudit(base, { root, ...options });
};
const leaks = (r) => r.problems.filter((p) => p.rule === "plan/held-page-leak");
const where = (r) => leaks(r).map((p) => p.url.replace(base, ""));
const live = () => {
  routes = { "/": { body: page("Home", '<a href="/about/">a</a>') }, "/about/": { body: page("About", '<a href="/">h</a>') }, "/sitemap.xml": sitemap("/", "/about/") };
};

describe("2: a held translation does not fail the live page it translates", () => {
  it("reports the held page's own files, never the live page's twin", async () => {
    live();
    const dir = tree({ "about/index.html": "<html></html>", "about/index.md": "# About", "index.html": "<html></html>", "es/about/index.md": "# Acerca", "og/es-about.png": "x", "og/about.png": "x", "images/es_about@2x.webp": "x" });
    const found = where(await run({ dist: dir }));
    expect(found).toEqual(expect.arrayContaining(["es/about/index.md", "og/es-about.png", "images/es_about@2x.webp"]));
    expect(found).not.toContain("about/index.md");
    expect(found).not.toContain("og/about.png");
    expect(found).not.toContain("about/index.html");
  });
});

describe("5: a check that had nothing to read says so", () => {
  const withDist = async (files, options = {}) => { live(); return run({ dist: tree(files), ...options }); };

  it("fails an empty dist, and a dist that doesn't hold the crawled pages", async () => {
    expect((await withDist({})).problems.some((p) => p.rule === "plan/held-dist-wrong")).toBe(true);
    expect((await withDist({ "unrelated.txt": "x" })).problems.some((p) => p.rule === "plan/held-dist-wrong")).toBe(true);
    expect((await withDist({ "index.html": "<html></html>", "about/index.html": "<html></html>" })).problems.some((p) => p.rule === "plan/held-dist-wrong")).toBe(false);
  });

  it("reads extensionless, .rsc, .yaml, .xsl and gzipped files", async () => {
    const base2 = { "index.html": "x", "about/index.html": "x" };
    const found = where(await withDist({ ...base2, "route-manifest": '{"/held-one/":1}', "page.rsc": "0:[\"/held-one/\"]", "feed.yaml": "- /held-one/", "style.xsl": "<a href='/held-one/'/>", "search.json.gz": gzipSync('{"u":"/held-one/"}') }));
    for (const f of ["route-manifest", "page.rsc", "feed.yaml", "style.xsl", "search.json.gz"]) expect(found, f).toContain(f);
  });

  it("fails a file it can't read (too large) and counts the binary files it skipped", async () => {
    const result = await withDist({ "index.html": "x", "about/index.html": "x", "big.js": "x".repeat(5000), "font.woff2": Buffer.from([0, 1, 2, 3, 0]).toString("latin1"), "blob.bin": "\u0000\u0000binary\u0000" }, { maxFileBytes: 1000 });
    expect(result.problems.some((p) => p.rule === "plan/held-file-unread" && p.url === "big.js")).toBe(true);
    expect(result.notes.join("\n")).toMatch(/2 binary file\(s\) not read for addresses/);
  });
});

describe("7: leaks the audit used to miss", () => {
  const setup = (extra = {}) => {
    routes = { "/": { body: page("Home", '<a href="/about/">a</a>') }, "/about/": { body: page("About", '<a href="/">h</a>') }, "/sitemap.xml": sitemap("https://example.com/", "https://example.com/about/"), ...extra };
  };

  it("finds a link written with www or http", async () => {
    setup({ "/about/": { body: page("About", '<a href="/">h</a><a href="http://www.example.com/held-one/">x</a><a href="HTTPS://EXAMPLE.COM/Held-One/">y</a>') } });
    const found = where(await run({ dist: tree({ "index.html": "x", "about/index.html": "x" }) }));
    expect(found).toContain("/about/");
  });

  it("finds the page served as /index.md, /index.html, in other casing, or without its slash", async () => {
    for (const url of ["/held-one/index.md", "/held-one/index.html", "/HELD-ONE/", "/held-one", "/HELD-ONE/index.html"]) {
      setup({ [url]: { body: "# held" } });
      const found = where(await run({ dist: tree({ "index.html": "x", "about/index.html": "x" }) }));
      expect(found.some((u) => u.toLowerCase().startsWith("/held-one")), url).toBe(true);
    }
  });

  it("does not report the slashed form that only redirects to a 404", async () => {
    setup({ "/held-one": { redirect: "/held-one/" } });
    expect(where(await run({ dist: tree({ "index.html": "x", "about/index.html": "x" }) }))).toEqual([]);
  });

  it("finds the slug alone in a search index, an underscore file name, and the name in alt, aria-label and title", async () => {
    setup({ "/about/": { body: page("About", '<a href="/">h</a><img src="/x.png" alt="Held One Tool preview"><button aria-label="Open the held one tool">go</button><span title="Held One Tool">?</span>') } });
    const found = where(await run({ dist: tree({ "index.html": "x", "about/index.html": "x", "assets/search-index.json": '[{"s":"held-one","t":"A tool"}]', "og/held_one.png": "x" }) }));
    for (const f of ["/about/", "assets/search-index.json", "og/held_one.png"]) expect(found, f).toContain(f);
    const aboutLeak = leaks(await run({ dist: tree({ "index.html": "x", "about/index.html": "x" }) })).find((p) => p.url.endsWith("/about/"));
    expect(aboutLeak.message).toMatch(/alt, aria-label or title attribute/);
  });
});

describe("8: isLive and accents", () => {
  const site = { name: "Demo", domain: "demo.test", origin: "https://demo.test", contactEmail: "contact@demo.test", defaultLocale: "en", description: "Demo", themeColor: "#fff", backgroundColor: "#fff", author: { name: "A", slug: "a", jobTitle: "J", bio: "B", sameAs: [] }, sameAs: [], launched: "2026-12-01" };
  const mk = (p, extra = {}) => ({ path: p, title: `T ${p}`, description: `D ${p}`, keywords: [], type: "explainer", breadcrumb: p, parent: null, lastUpdated: "2026-12-20", indexable: true, inNav: true, inFooter: false, ...extra });
  const registry = applyHeld([mk("/"), mk("/café/"), mk("/ü/")], { held: ["/ü/"] }, "live");
  it("treats /café/ and /caf%C3%A9/ as one live page, and the held /ü/ as held either way", () => {
    expect(isLive(registry, "/caf%C3%A9/")).toBe(true);
    expect(isLive(registry, "/café/")).toBe(true);
    expect(isLive(registry, "/%C3%BC/")).toBe(false);
    expect(isLive(registry, "/ü/")).toBe(false);
  });
  it("holds an accented page given either way in the held list", () => {
    expect(applyHeld([mk("/café/")], { held: ["/caf%C3%A9/"] }, "live")).toEqual([]);
  });
  it("liveCount counts only indexable pages: the held pages of a preview build are noindex", () => {
    const preview = applyHeld([mk("/"), mk("/a/"), mk("/b/")], { held: ["/b/"] }, "preview");
    expect(liveCount(preview, () => true)).toBe(2);
    expect(createSeo(site, preview).indexable()).toHaveLength(2);
  });
});

describe("releases init records only this site's pages", () => {
  let sm;
  let body = "";
  beforeAll(async () => {
    sm = createServer((_q, res) => res.writeHead(200, { "content-type": "application/xml" }).end(body));
    await new Promise((resolve) => sm.listen(0, "127.0.0.1", resolve));
  });
  afterAll(() => sm.close());
  it("drops other hosts and decodes percent-encoded paths", async () => {
    const o = `http://127.0.0.1:${sm.address().port}`;
    body = `<urlset><url><loc>${o}/caf%C3%A9/</loc></url><url><loc>https://other.test/x/</loc></url><url><loc>${o}/</loc></url><url><loc>${o}/a%20b/</loc></url></urlset>`;
    const dir = mkdtempSync(path.join(os.tmpdir(), "init4-"));
    await new Promise((resolve) => execFile(process.execPath, [path.resolve("bin/site-kit.mjs"), "releases", "init", o], { cwd: dir }, () => resolve()));
    const plan = JSON.parse((await import("node:fs")).readFileSync(path.join(dir, "docs/releases.json"), "utf8"));
    expect(plan.pages.map((p) => p.path)).toEqual(["/", "/a b/", "/café/"]);
  }, 30_000);
});
