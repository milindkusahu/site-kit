import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";

const LONG = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
const page = (title, body, robots = "index, follow") =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="robots" content="${robots}"></head><body><main data-page-type="explainer"><h1>${title}</h1><p>${LONG}</p>${body}</main></body></html>`;

let server;
let base;
let routes = {};
const rulesFor = async (options, release, briefs = []) => {
  const dist = options.dist;
  const root = mkdtempSync(path.join(os.tmpdir(), "audit-held-"));
  mkdirSync(path.join(root, "docs"), { recursive: true });
  writeFileSync(path.join(root, "docs", "releases.json"), JSON.stringify(release));
  mkdirSync(path.join(root, "src", "lib", "seo"), { recursive: true });
  writeFileSync(path.join(root, "src", "lib", "seo", "held.json"), '{ "held": [] }');
  mkdirSync(path.join(root, "docs", "briefs"), { recursive: true });
  for (const [i, b] of briefs.entries()) writeFileSync(path.join(root, "docs", "briefs", `b${i}.json`), JSON.stringify(b));
  const { problems } = await runAudit(base, { root, ...options });
  return problems;
};
const of = (problems, rule) => problems.filter((p) => p.rule === rule);

const RELEASE = { releases: [{ n: 1, liveOn: "2026-12-22" }], pages: [{ path: "/", release: 1 }, { path: "/live/", release: 1 }, { path: "/held-guide/", release: 2, translations: ["/es/held-guide/"] }] };

beforeAll(async () => {
  server = createServer((req, res) => {
    const hit = routes[req.url];
    if (hit === undefined) return res.writeHead(404, { "content-type": "text/html" }).end("<html><body><main>Not found</main></body></html>");
    return res.writeHead(200, { "content-type": hit.type ?? "text/html" }).end(hit.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const sitemap = (...urls) => ({ type: "application/xml", body: `<urlset>${urls.map((u) => `<url><loc>${base}${u}</loc></url>`).join("")}</urlset>` });

describe("plan/held-page-leak (normal build)", () => {
  it("passes when a held page is absent everywhere", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">live</a>') }, "/live/": { body: page("Live", '<a href="/">home</a>') }, "/sitemap.xml": sitemap("/", "/live/"), "/llms.txt": { type: "text/plain", body: `- ${base}/\n- ${base}/live/` } };
    expect(of(await rulesFor({}, RELEASE), "plan/held-page-leak")).toEqual([]);
  });

  it("fails a held page that is served, in the sitemap, in llms.txt, linked, or mentioned in a hreflang", async () => {
    routes = {
      "/": { body: page("Home", '<a href="/live/">live</a> <a href="/held-guide/">guide</a>') },
      "/live/": { body: page("Live", '<link rel="alternate" hreflang="es" href="/es/held-guide/">') },
      "/held-guide/": { body: page("Held", "") },
      "/held-guide/index.md": { type: "text/markdown", body: "# Held" },
      "/sitemap.xml": sitemap("/", "/live/", "/held-guide/"),
      "/llms.txt": { type: "text/plain", body: `- [Guide](${base}/held-guide/)` },
    };
    const leaks = of(await rulesFor({}, RELEASE), "plan/held-page-leak");
    const where = leaks.map((p) => p.message).join("\n");
    for (const needle of ["served", "sitemap", "llms.txt", "Markdown copy", "links or mentions"]) expect(where).toContain(needle);
    expect(leaks.some((p) => p.url.endsWith("/live/") && p.message.includes("/es/held-guide/"))).toBe(true);
  });

  it("does not mistake a longer address for the held one", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">live</a> <a href="/held-guide-extras/">x</a> /held-guide.png') }, "/live/": { body: page("Live", '<a href="/">home</a>') }, "/held-guide-extras/": { body: page("Extras", '<a href="/">home</a>') }, "/sitemap.xml": sitemap("/", "/live/", "/held-guide-extras/") };
    expect(of(await rulesFor({}, RELEASE), "plan/held-page-leak")).toEqual([]);
  });

  it("treats a page whose release has a liveOn as normal", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">live</a> <a href="/held-guide/">g</a>') }, "/live/": { body: page("Live", '<a href="/">h</a>') }, "/held-guide/": { body: page("Guide", '<a href="/">h</a>') }, "/sitemap.xml": sitemap("/", "/live/", "/held-guide/") };
    const live = { ...RELEASE, releases: [...RELEASE.releases, { n: 2, liveOn: "2026-12-29" }] };
    const problems = await rulesFor({}, live);
    expect(of(problems, "plan/held-page-leak")).toEqual([]);
    expect(of(problems, "plan/unplanned-page")).toEqual([]);
  });
});

describe("second build (held: include)", () => {
  const withHeld = (robots) => ({
    "/": { body: page("Home", '<a href="/live/">live</a> <a href="/held-guide/">guide</a>') },
    "/live/": { body: page("Live", '<a href="/">home</a>') },
    "/held-guide/": { body: page("Held", '<a href="/">home</a>', robots) },
    "/sitemap.xml": sitemap("/", "/live/"),
  });

  it("accepts a held page that is noindex and checks it like a live page", async () => {
    routes = withHeld("noindex, follow");
    const problems = await rulesFor({ held: "include" }, RELEASE);
    expect(of(problems, "plan/held-page-leak")).toEqual([]);
    expect(of(problems, "plan/held-page-indexable")).toEqual([]);
    // Checks that skip noindex pages reach it: share tags are required of it, as of the live page.
    expect(problems.filter((p) => p.rule === "brand/og-tags").map((p) => p.url.replace(base, ""))).toContain("/held-guide/");
  });

  it("fails a held page that is indexable, or missing from the build", async () => {
    routes = withHeld("index, follow");
    expect(of(await rulesFor({ held: "include" }, RELEASE), "plan/held-page-indexable")).toHaveLength(1);
    routes = { ...withHeld("noindex, follow"), "/held-guide/": undefined };
    expect(of(await rulesFor({ held: "include" }, RELEASE), "plan/held-page-missing").map((p) => p.url)).toContain("/held-guide/");
  });

  it("fails a held page listed in the sitemap", async () => {
    routes = { ...withHeld("noindex, follow"), "/sitemap.xml": sitemap("/", "/live/", "/held-guide/") };
    expect(of(await rulesFor({ held: "include" }, RELEASE), "plan/held-page-indexable").length).toBeGreaterThan(0);
  });
});

describe("a site with only docs/releases.json", () => {
  it("fails a new page that no release names", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">l</a> <a href="/new/">n</a>') }, "/live/": { body: page("Live", "") }, "/new/": { body: page("New", "") }, "/sitemap.xml": sitemap("/", "/live/", "/new/") };
    const unplanned = of(await rulesFor({}, RELEASE), "plan/unplanned-page");
    expect(unplanned.map((p) => p.url)).toEqual([`${base}/new/`]);
  });

  it("changes nothing for a site with no plan files", async () => {
    routes = { "/": { body: page("Home", '<a href="/new/">n</a>') }, "/new/": { body: page("New", "") }, "/sitemap.xml": sitemap("/", "/new/") };
    const root = mkdtempSync(path.join(os.tmpdir(), "audit-noplan-"));
    const { problems } = await runAudit(base, { root });
    expect(problems.filter((p) => p.rule.startsWith("plan/"))).toEqual([]);
  });
});

describe("internal links follow their target", () => {
  const brief = { path: "/live/", type: "explainer", internalLinks: [{ to: "/held-guide/", anchor: "the guide" }] };
  const live = (text) => ({ body: page("Live", `<p>${text}</p>`) });
  const held = { body: page("Held", '<a href="/">home</a>', "noindex, follow") };

  it("counts a planned link to a held page only in the build with held pages", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">live</a>') }, "/live/": live("Read the guide for more."), "/sitemap.xml": sitemap("/", "/live/") };
    expect(of(await rulesFor({}, RELEASE, [brief]), "links/brief-anchor")).toEqual([]);
    routes = { ...routes, "/held-guide/": held };
    expect(of(await rulesFor({ held: "include" }, RELEASE, [brief]), "links/brief-anchor")).toHaveLength(1);
    routes = { ...routes, "/live/": live('Read <a href="/held-guide/">the guide</a> for more.') };
    expect(of(await rulesFor({ held: "include" }, RELEASE, [brief]), "links/brief-anchor")).toEqual([]);
  });

  it("passes a held page that a live page links to inside a sentence", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">live</a>') }, "/live/": live('Read <a href="/held-guide/">the guide</a>.'), "/held-guide/": held, "/es/held-guide/": { body: page("Held es", '<a href="/">h</a>', "noindex, follow") }, "/sitemap.xml": sitemap("/", "/live/") };
    expect(of(await rulesFor({ held: "include" }, RELEASE), "plan/held-page-orphan").map((p) => p.url)).toEqual([]);
  });

  it("fails an orphan: only a menu link, or only a link from its own batch", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">live</a><nav><a href="/held-guide/">guide</a></nav>') }, "/live/": live("Nothing here."), "/held-guide/": held, "/sitemap.xml": sitemap("/", "/live/") };
    const orphans = of(await rulesFor({ held: "include" }, { ...RELEASE, pages: [...RELEASE.pages, { path: "/same-batch/", release: 2 }] }), "plan/held-page-orphan").map((p) => p.url);
    expect(orphans).toContain("/held-guide/");
    routes = { ...routes, "/same-batch/": { body: page("Same", '<p><a href="/held-guide/">guide</a></p>', "noindex, follow") } };
    const again = of(await rulesFor({ held: "include" }, { ...RELEASE, pages: [...RELEASE.pages, { path: "/same-batch/", release: 2 }] }), "plan/held-page-orphan").map((p) => p.url);
    expect(again).toContain("/held-guide/");
  });
});

describe("every built text file, names, and dates", () => {
  const release = { ...RELEASE, pages: [{ path: "/", release: 1 }, { path: "/live/", release: 1 }, { path: "/held-guide/", release: 2, names: ["Held Guide Tool"] }] };
  const site = () => {
    routes = { "/": { body: page("Home", '<a href="/live/">live</a>') }, "/live/": { body: page("Live", '<a href="/">h</a>') }, "/sitemap.xml": sitemap("/", "/live/") };
  };
  const dist = (files) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dist-"));
    for (const [rel, body] of Object.entries({ "index.html": "x", "live/index.html": "x", ...files })) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      writeFileSync(path.join(dir, rel), body);
    }
    return dir;
  };

  it("finds the address or name of a held page in a script, JSON, the service worker, a redirect file or a sitemap", async () => {
    site();
    const dir = dist({
      "_astro/search.abc.js": 'export default [{"url":"/held-guide/","t":"x"}]',
      "sw.js": 'precache(["/", "/held-guide/"])',
      "other.js": 'fetch("https://example.com/held-guide/")',
      "data/tools.json": '{"count":3,"names":["held guide tool"]}',
      "_redirects": "/old-guide/ /held-guide/ 301",
      "image-sitemap.xml": `<loc>${base}/held-guide/</loc>`,
      "ok.js": "var a = '/held-guide-extras/';",
    });
    const leaks = of(await rulesFor({ dist: dir }, release), "plan/held-page-leak").map((p) => p.url);
    for (const file of ["_astro/search.abc.js", "sw.js", "data/tools.json", "_redirects", "image-sitemap.xml"]) expect(leaks).toContain(file);
    expect(leaks).not.toContain("ok.js");
    expect(leaks).not.toContain("other.js"); // another site's /held-guide/ is not this site's address
  });

  it("finds a held page's name as a list entry on a live page", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">live</a>') }, "/live/": { body: page("Live", "<ul><li>held  guide TOOL</li></ul><p>All 12 tools.</p>") }, "/sitemap.xml": sitemap("/", "/live/") };
    expect(of(await rulesFor({}, release), "plan/held-page-leak").map((p) => p.message).join()).toMatch(/names held page \/held-guide\/ \("Held Guide Tool"\)/);
  });

  it("fails a published date that is the build date, passes the liveOn", async () => {
    const ld = (d) => `<script type="application/ld+json">{"@type":"Article","datePublished":"${d}","dateModified":"2026-12-29"}</script>`;
    const live2 = { ...release, releases: [{ n: 1, liveOn: "2026-12-22" }, { n: 2, liveOn: "2026-12-29" }] };
    const run = async (d) => {
      routes = { "/": { body: page("Home", '<a href="/held-guide/">g</a>') }, "/held-guide/": { body: page("Guide", ld(d)) }, "/sitemap.xml": sitemap("/", "/held-guide/") };
      return of(await rulesFor({}, live2), "plan/published-date");
    };
    expect(await run("2026-12-24")).toHaveLength(1);
    expect(await run("2026-12-29")).toEqual([]);
    // published = liveOn with a dateModified of the same day is whole: nothing says the page was modified before it was published
    expect((await rulesFor({}, live2)).filter((p) => /is before datePublished/.test(p.message))).toEqual([]);
  });
});

describe("a translation is not an orphan for want of a sentence link", () => {
  it("exempts a translation entry from the sentence-link rule", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">l</a>') }, "/live/": { body: page("Live", '<p>Read <a href="/held-guide/">g</a>.</p>') }, "/held-guide/": { body: page("H", "<p>x</p>", "noindex, follow") }, "/es/held-guide/": { body: page("H es", "<p>x</p>", "noindex, follow") }, "/sitemap.xml": sitemap("/", "/live/") };
    const plan = { ...RELEASE, pages: [{ path: "/", release: 1 }, { path: "/live/", release: 1 }, { path: "/held-guide/", release: 2 }, { path: "/es/held-guide/", release: 3, translationOf: "/held-guide/" }] };
    expect(of(await rulesFor({ held: "include" }, plan), "plan/held-page-orphan")).toEqual([]);
  });
});

describe("a migrated site's old addresses", () => {
  it("are not unplanned and not held, though no release lists them", async () => {
    routes = { "/": { body: page("Home", '<a href="/es/old/">es</a> <a href="/old/">o</a> <a href="/new/">n</a>') }, "/old/": { body: page("Old", "") }, "/es/old/": { body: page("Old es", "") }, "/new/": { body: page("New", "") }, "/sitemap.xml": sitemap("/", "/old/") };
    const root = mkdtempSync(path.join(os.tmpdir(), "audit-lock-"));
    mkdirSync(path.join(root, "docs", "research"), { recursive: true });
    writeFileSync(path.join(root, "docs", "research", "url-lock.json"), JSON.stringify({ languages: ["es"], keep: [{ path: "/old/" }] }));
    writeFileSync(path.join(root, "docs", "releases.json"), JSON.stringify({ liveFrom: ["docs/research/url-lock.json"], releases: [{ n: 1, liveOn: "2026-12-30" }], pages: [{ path: "/", release: 1 }, { path: "/new/", release: 1 }] }));
    const { problems } = await runAudit(base, { root });
    expect(of(problems, "plan/unplanned-page")).toEqual([]);
    expect(of(problems, "plan/held-page-leak")).toEqual([]);
  });
});
