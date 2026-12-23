import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";

const LONG = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
const page = (title, body, head = "") => `<!doctype html><html lang="en"><head><title>${title}</title>${head}</head><body><main data-page-type="explainer"><h1>${title}</h1><p>${LONG}</p>${body}</main></body></html>`;
let server;
let base;
let routes = {};
beforeAll(async () => {
  server = createServer((req, res) => {
    const hit = routes[req.url];
    if (!hit) return res.writeHead(404, { "content-type": "text/html" }).end("<html><body><main>Not found</main></body></html>");
    return res.writeHead(200, { "content-type": hit.type ?? "text/html" }).end(hit.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const sitemap = (...urls) => ({ type: "application/xml", body: `<urlset>${urls.map((u) => `<url><loc>${base}${u}</loc></url>`).join("")}</urlset>` });
const PLAN = { releases: [{ n: 1, liveOn: "2026-12-22" }], pages: [{ path: "/", release: 1 }, { path: "/dir/", release: 1 }, { path: "/live/", release: 1 }, { path: "/held-one/", release: 2, names: ["Held One Tool"] }] };
const run = async (options, plan = PLAN) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "review-"));
  mkdirSync(path.join(root, "docs"), { recursive: true });
  writeFileSync(path.join(root, "docs", "releases.json"), JSON.stringify(plan));
  mkdirSync(path.join(root, "src", "lib", "seo"), { recursive: true });
  writeFileSync(path.join(root, "src", "lib", "seo", "held.json"), '{ "held": [] }');
  return (await runAudit(base, { root, ...options })).problems;
};
const leaks = (problems) => problems.filter((p) => p.rule === "plan/held-page-leak");
const dist = (files) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dist-"));
  for (const [rel, body] of Object.entries({ "index.html": "x", "dir/index.html": "x", "live/index.html": "x", ...files })) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), body);
  }
  return dir;
};
const site = (livePage) => {
  routes = { "/": { body: page("Home", '<a href="/live/">l</a> <a href="/dir/">d</a>') }, "/dir/": { body: page("Dir", '<a href="/">h</a> <a href="/live/">l</a>') }, "/live/": { body: livePage }, "/sitemap.xml": sitemap("/", "/dir/", "/live/") };
};

describe("C: files that belong to a held page", () => {
  it("fails a share card and an image named after the held slug, and a file the plan declares", async () => {
    site(page("Live", '<a href="/">h</a>'));
    const dir = dist({ "og/held-one.png": "x", "images/held-one.webp": "x", "images/held-one-640.avif": "x", "downloads/card.pdf": "x", "images/other.png": "x" });
    const plan = { ...PLAN, pages: PLAN.pages.map((p) => (p.path === "/held-one/" ? { ...p, files: ["/downloads/card.pdf"] } : p)) };
    const where = leaks(await run({ dist: dir }, plan)).map((p) => p.url);
    expect(where).toEqual(expect.arrayContaining(["og/held-one.png", "images/held-one.webp", "images/held-one-640.avif", "downloads/card.pdf"]));
    expect(where).not.toContain("images/other.png");
  });

  it("lets a file stay when a live page also uses it", async () => {
    site(page("Live", '<a href="/">h</a><img src="/images/held-one.webp" alt="shared">'));
    const dir = dist({ "images/held-one.webp": "x", "og/held-one.png": "x" });
    expect(leaks(await run({ dist: dir })).map((p) => p.url)).toEqual(["og/held-one.png"]);
  });
});

describe("D: every way of writing a held address in a link", () => {
  const hrefs = { "/": ["held-one/", "./held-one/", "/held-one", "/held-one/?x=1#top", "/held-one#top"], "/dir/": ["../held-one/", "../held-one", "//127.0.0.1/held-one/"] };
  for (const [from, list] of Object.entries(hrefs)) {
    for (const href of list) {
      it(`finds ${href} on ${from}`, async () => {
        const body = `<a href="${href.replace("//127.0.0.1", base.replace("http:", ""))}">go</a>`;
        routes = { "/": { body: page("Home", `<a href="/live/">l</a> <a href="/dir/">d</a>${from === "/" ? body : ""}`) }, "/dir/": { body: page("Dir", `<a href="/">h</a> <a href="/live/">l</a>${from === "/dir/" ? body : ""}`) }, "/live/": { body: page("Live", '<a href="/">h</a>') }, "/sitemap.xml": sitemap("/", "/dir/", "/live/") };
        expect(leaks(await run({})).some((p) => p.url === `${base}${from}`)).toBe(true);
      });
    }
  }

  it("does not flag a relative link that points at a different page", async () => {
    routes = { "/": { body: page("Home", '<a href="/live/">l</a> <a href="/dir/">d</a>') }, "/dir/": { body: page("Dir", '<a href="/">h</a> <a href="held-one/">other</a>') }, "/dir/held-one/": { body: page("Other", '<a href="/">h</a>') }, "/live/": { body: page("Live", '<a href="/">h</a>') }, "/sitemap.xml": sitemap("/", "/dir/", "/live/") };
    expect(leaks(await run({}))).toEqual([]);
  });
});

describe("G: what counts as the name of a held page", () => {
  it("allows the name inside a sentence, as plain text", async () => {
    site(page("Live", '<p>Soon you can also try the Held One Tool for this, once it is ready.</p><ul><li>You can already use the Held One Tool for notes on your phone.</li></ul>'));
    expect(leaks(await run({}))).toEqual([]);
  });

  it("fails the name as a heading, a bare list item or card, a menu entry, the title, a meta tag or JSON-LD", async () => {
    for (const body of ["<h2>Held One Tool</h2>", "<ul><li>Held One Tool</li></ul>", "<nav><span>Held One Tool</span></nav>", '<div class="card"><a href="/live/">Held One Tool</a></div>', '<script type="application/ld+json">{"name":"Held One Tool"}</script>']) {
      site(page("Live", body));
      expect(leaks(await run({})).length, body).toBeGreaterThan(0);
    }
    site(page("Held One Tool guide", "")); 
    expect(leaks(await run({})).length).toBeGreaterThan(0);
    site(page("Live", "", '<meta name="description" content="Try the Held One Tool today">'));
    expect(leaks(await run({})).length).toBeGreaterThan(0);
  });
});
