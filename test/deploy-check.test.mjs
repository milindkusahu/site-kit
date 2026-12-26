import { execFile, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { readChecked } from "../checks/deploy/git.mjs";
import { runDeployCheck } from "../checks/deploy/check.mjs";
import { deployProblems, noSitemapProblems, redirectTest, trackingCodes } from "../checks/deploy/compare.mjs";
import { RELEASE_CAP } from "../checks/plan/macro.mjs";
import { build, closeServers, GIT_ENV, git, live, liveSite, page, site, urlset, write } from "./deploy-fixtures.mjs";

Object.assign(process.env, GIT_ENV);
afterAll(closeServers);

const bin = path.resolve("bin/site-kit.mjs");
const cli = (cwd, args, env = {}) => new Promise((resolve) => execFile(process.execPath, [bin, ...args], { cwd, env: { ...process.env, ...env } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));
const many = (n, prefix = "new") => Array.from({ length: n }, (_, i) => `/${prefix}-${i + 1}/`);
const LIVE = ["/", "/a/", "/b/"];
const livePlan = (extra = {}) => ({ releaseEvery: 7, releases: [{ n: 1, liveOn: "2026-12-01" }], pages: LIVE.map((p) => ({ path: p, release: 1 })), ...extra });
const HELD_JSON = { "src/lib/seo/held.json": { held: [], liveOn: {} } };

describe("rule 1: a deploy adds at most a batch", () => {
  it("passes a batch of RELEASE_CAP and refuses one more, with the count and the addresses", () => {
    expect(deployProblems({ live: LIVE, built: [...LIVE, ...many(RELEASE_CAP)] }).problems).toEqual([]);
    const { added, problems } = deployProblems({ live: LIVE, built: [...LIVE, ...many(RELEASE_CAP + 1)] });
    expect(added).toHaveLength(RELEASE_CAP + 1);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`adds ${RELEASE_CAP + 1} addresses`);
    expect(problems[0]).toContain("/new-1/");
  });

  it("exempts the launch: a live site with no sitemap, or a plan whose release 1 has no liveOn", () => {
    expect(deployProblems({ live: null, built: many(40) }).problems).toEqual([]);
    expect(deployProblems({ live: ["/"], built: ["/", ...many(40)], plan: { releases: [], pages: [] } }).problems).toEqual([]);
    expect(deployProblems({ live: ["/"], built: ["/", ...many(40)], plan: { releases: [{ n: 1, liveOn: "2026-12-01" }], pages: [] } }).problems).toHaveLength(1);
  });

  it("counts every translation: one page in 7 languages is 7 addresses", () => {
    const built = [...LIVE, "/tool/", ...["es", "de", "fr", "it", "pt", "ja"].map((l) => `/${l}/tool/`)];
    expect(deployProblems({ live: LIVE, built }).problems[0]).toContain("adds 7 addresses");
  });

  it("never counts an address that was live before the move (liveFrom), however many there are", () => {
    const moved = many(700, "old");
    const plan = livePlan({ liveAddresses: moved });
    const { added, problems } = deployProblems({ live: [], built: [...LIVE, ...moved, "/about/"], plan, isBuilt: () => true });
    expect(problems).toEqual([]);
    expect(added).toEqual(["/", "/a/", "/about/", "/b/"]);
    const onLive = deployProblems({ live: LIVE, built: [...LIVE, ...moved, ...many(RELEASE_CAP)], plan });
    expect(onLive.problems).toEqual([]);
    expect(deployProblems({ live: LIVE, built: [...LIVE, ...moved, ...many(RELEASE_CAP + 1)], plan }).problems).toHaveLength(1);
  });
});

describe("rule 2: a new address is in a release that is live", () => {
  const plan = livePlan({ pages: [...LIVE.map((p) => ({ path: p, release: 1 })), { path: "/held/", release: 2, translations: ["/es/held/"] }, { path: "/due/", release: 3 }], releases: [{ n: 1, liveOn: "2026-12-01" }, { n: 3, liveOn: "2026-12-20" }] });

  it("refuses a held page that got out, and its translation, each by name", () => {
    const { problems } = deployProblems({ live: LIVE, built: [...LIVE, "/held/", "/es/held/"], plan, adopted: true });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^\/es\/held\/ is new in the build, but its release 2 has no liveOn/);
    expect(problems[1]).toMatch(/^\/held\/ is new in the build/);
  });

  it("refuses a page no release names, and passes one whose release has a liveOn", () => {
    expect(deployProblems({ live: LIVE, built: [...LIVE, "/due/"], plan, adopted: true }).problems).toEqual([]);
    const { problems } = deployProblems({ live: LIVE, built: [...LIVE, "/stray/"], plan, adopted: true });
    expect(problems).toEqual([expect.stringContaining("/stray/ is new in the build and isn't in the release plan")]);
  });

  it("is skipped on a site without a release plan: not adopted, no plan, or a silo with no releases array", () => {
    const built = [...LIVE, "/held/", "/stray/"];
    expect(deployProblems({ live: LIVE, built, plan, adopted: false }).problems).toEqual([]);
    expect(deployProblems({ live: LIVE, built, plan: null, adopted: true }).problems).toEqual([]);
    expect(deployProblems({ live: LIVE, built, plan: { pages: plan.pages }, adopted: true }).problems).toEqual([]);
  });
});

describe("rule 3: no live address is dropped", () => {
  it("refuses a build that lacks a live address, and names it and the way out (a redirect, never a flag)", () => {
    const { problems } = deployProblems({ live: LIVE, built: ["/", "/a/"] });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^\/b\/ is in the live sitemap and missing from the build, with no redirect/);
    expect(problems[0]).toContain("_redirects");
    expect(problems[0]).not.toContain("--");
  });

  it("passes when _redirects sends it elsewhere: an exact rule, a splat, a placeholder, a full URL", () => {
    const built = ["/"];
    for (const rule of ["/b /a/ 301", "/b/ /a/ 301", "/b/* /a/ 301", "/:slug /a/ 301", "https://example.com/b/ /a/ 301"]) {
      expect(deployProblems({ live: ["/", "/b/"], built, redirected: redirectTest(`# moved\n${rule}\n`) }).problems, rule).toEqual([]);
    }
  });

  it("doesn't take a rule from an address to itself for a redirect away, written as a pattern or with another host", () => {
    for (const rules of ["/* /:splat/ 301", "/:page /:page/ 301\n/blog/:slug /blog/:slug/ 301", "https://www.example.com/* https://example.com/:splat 301", "https://www.example.com/b/ https://example.com/b/ 301"]) {
      expect(deployProblems({ live: ["/", "/b/", "/blog/one/"], built: ["/"], redirected: redirectTest(rules) }).problems, rules).toEqual([expect.stringContaining("2 addresses are in the live sitemap")]);
    }
  });

  it("names every dropped address in one problem, with the way out once", () => {
    const { problems } = deployProblems({ live: ["/", ...many(40, "page")], built: ["/"] });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^40 addresses are in the live sitemap and missing from the build, with no redirect \(\/page-1\/, .*\/page-30\/ and 10 more\): this deploy would turn them into 404s\./);
    expect(problems[0].match(/_redirects/g)).toHaveLength(1);
  });

  it("a site its plan calls live that answers with no sitemap isn't the launch", () => {
    expect(noSitemapProblems(null, livePlan())).toEqual([expect.stringContaining("The release plan says this site is live")]);
    expect(noSitemapProblems(null, { releases: [], pages: [] })).toEqual([]);
    expect(noSitemapProblems(null, null)).toEqual([]);
    expect(noSitemapProblems([], livePlan())).toEqual([]);
  });

  it("doesn't take a page's own trailing-slash rule for a redirect away", () => {
    const redirected = redirectTest("/b /b/ 301\n/b/index.html /b/ 301\n");
    expect(redirected("/b/")).toBe(false);
    expect(deployProblems({ live: LIVE, built: ["/", "/a/"], redirected }).problems).toHaveLength(1);
  });

  it("asks isBuilt, not the sitemap, when it is given: a page served but unlisted passes, one listed but not served fails", () => {
    expect(deployProblems({ live: LIVE, built: ["/", "/a/"], isBuilt: () => true }).problems).toEqual([]);
    expect(deployProblems({ live: LIVE, built: LIVE, isBuilt: (key) => key !== "/b" }).problems).toEqual([expect.stringMatching(/^\/b\/ is in the live sitemap/)]);
  });

  it("treats /café/ and /caf%C3%A9/, with and without the last slash, as one address", () => {
    expect(deployProblems({ live: ["/", "/caf%C3%A9/"], built: ["/", "/café"] })).toEqual({ added: [], problems: [] });
  });

  it("refuses the cutover while a locked address is neither built nor redirected", () => {
    const plan = livePlan({ liveAddresses: ["/old-1/", "/old-2/", "/old-3/"] });
    const { problems } = deployProblems({ live: [], built: [...LIVE, "/old-1/"], plan, redirected: redirectTest("/old-2/ /a/ 301") });
    expect(problems).toEqual([expect.stringMatching(/^\/old-3\/ is in the plan's liveFrom list \(live before the move\) and neither built nor redirected\./)]);
  });
});

describe("rule 4: the live Analytics and verification codes", () => {
  it("reads GTM, GA4, AdSense and the five verification tags, each once", () => {
    const html = page(`<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script><script>gtag("config","G-ABCDEF1234");gtag("config","G-ABCDEF1234")</script>
      <script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1234567890123456"></script>
      <meta name="google-site-verification" content="goog-token"><meta content="bing-token" name="msvalidate.01"><meta name='yandex-verification' content='ya-token'>
      <meta name="p:domain_verify" content="pin-token"><meta name="facebook-domain-verification" content="fb-token"><meta name="description" content="not a code">`);
    expect(trackingCodes(html).sort()).toEqual(["G-ABCDEF1234", "GTM-ABC1234", "bing-token", "ca-pub-1234567890123456", "fb-token", "goog-token", "pin-token", "ya-token"]);
  });
});

describe("site-kit deploy-check against a live site", () => {
  const HEAD = '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script><meta name="google-site-verification" content="goog-token">';

  it("passes a build that changes nothing, and says what it compared", async () => {
    const origin = await liveSite(LIVE, { head: HEAD });
    const { dir } = site({}, build(LIVE, { head: HEAD }));
    const r = await cli(dir, ["deploy-check", origin]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(`Deploy check: reading ${origin} and the build ...\nDeploy check: the build has 3 address(es), 0 new; all 3 live address(es) are built or redirected; all 2 live code(s) are in the build.\n`);
  });

  it("refuses (exit 1) a build with one page deleted, and names the page", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({}, build(["/", "/a/"]));
    const r = await cli(dir, ["deploy-check", origin]);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^Deploy refused: 1 problem\(s\)\. Nothing was deployed\.\n {2}\/b\/ is in the live sitemap and missing from the build/);
  });

  it("refuses a page whose folder was deleted from dist while the build's sitemap still lists it", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({}, { ...build(LIVE), "dist/_redirects": "/b /b/ 301\n/b/index.html /b/ 301\n" });
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([]);
    rmSync(path.join(dir, "dist/b"), { recursive: true });
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([expect.stringMatching(/^\/b\/ is in the live sitemap and missing from the build/)]);
  });

  it("passes a live page the build still has as a file (index.html, .html or the file itself) but left out of its sitemap", async () => {
    const origin = await liveSite([...LIVE, "/flat", "/guide.pdf"]);
    const { dir } = site({}, { ...build(["/"]), "dist/a/index.html": page(), "dist/b/index.html": page(), "dist/flat.html": page(), "dist/guide.pdf": "%PDF" });
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([]);
  });

  it("trusts the build's sitemap where a Worker renders the pages: no index.html, or the adapter's _worker.js", async () => {
    const origin = await liveSite(LIVE);
    const rendered = site({}, { "dist/sitemap.xml": urlset("https://example.com", LIVE) });
    expect((await runDeployCheck(origin, { root: rendered.dir })).problems).toEqual([]);
    const hybrid = site({}, { ...build(["/"]), "dist/sitemap.xml": urlset("https://example.com", LIVE), "dist/_worker.js/index.js": "export default {}" });
    expect((await runDeployCheck(origin, { root: hybrid.dir })).problems).toEqual([]);
    rmSync(path.join(hybrid.dir, "dist/_worker.js"), { recursive: true });
    expect((await runDeployCheck(origin, { root: hybrid.dir })).problems).toEqual([expect.stringMatching(/^2 addresses are in the live sitemap and missing from the build, with no redirect \(\/a\/, \/b\/\)/)]);
  });

  it("passes that build once _redirects sends the page elsewhere", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({}, { ...build(["/", "/a/"]), "dist/_redirects": "/b/ /a/ 301\n" });
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([]);
  });

  it("refuses a build that lacks the live codes (no .env.production in this folder), naming each", async () => {
    const origin = await liveSite(LIVE, { head: HEAD });
    const { dir } = site({}, build(LIVE));
    const { problems } = await runDeployCheck(origin, { root: dir });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("GTM-ABC1234, goog-token");
    expect(problems[0]).toContain(".env.production");
  });

  it("finds a code in any built text file, and beside dist/client in the server code", async () => {
    const origin = await liveSite(LIVE, { head: HEAD });
    const inScript = site({}, { ...build(LIVE), "dist/_astro/gtm.js": 'load("GTM-ABC1234")', "dist/verify.json": '{"google":"goog-token"}' });
    expect((await runDeployCheck(origin, { root: inScript.dir })).problems).toEqual([]);
    const client = Object.fromEntries(Object.entries(build(LIVE)).map(([k, v]) => [k.replace("dist/", "dist/client/"), v]));
    const ssr = site({}, { ...client, "dist/server/chunk.mjs": 'const head = "GTM-ABC1234 goog-token";' });
    expect((await runDeployCheck(origin, { root: ssr.dir })).problems).toEqual([]);
  });

  it("refuses more than a batch on a live site and passes the same build at the launch (no live sitemap)", async () => {
    const built = build([...LIVE, ...many(RELEASE_CAP + 1)]);
    const { problems } = await runDeployCheck(await liveSite(LIVE), { root: site({}, built).dir });
    expect(problems).toEqual([expect.stringContaining(`adds ${RELEASE_CAP + 1} addresses`)]);
    const parked = await live({ "/": page() });
    expect((await runDeployCheck(parked, { root: site({}, built).dir })).problems).toEqual([]);
  });

  it("refuses a held page in the build of a site that has adopted held pages, from its own plan and held.json", async () => {
    const plan = livePlan({ pages: [...LIVE.map((p) => ({ path: p, release: 1 })), { path: "/held/", release: 2, names: ["Held tool"] }] });
    const origin = await liveSite(LIVE);
    const { dir } = site({ "docs/releases.json": plan, ...HELD_JSON }, build([...LIVE, "/held/"]));
    const { problems } = await runDeployCheck(origin, { root: dir });
    expect(problems).toEqual([expect.stringContaining("/held/ is new in the build, but its release 2 has no liveOn")]);
    write(dir, { "docs/releases.json": { ...plan, releases: [...plan.releases, { n: 2, liveOn: "2026-12-20" }] } });
    git(dir, "commit", "-am", "release 2 is live");
    git(dir, "push");
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([]);
  });

  it("reads a live sitemap index, a sitemap behind a redirect, and only this site's addresses", async () => {
    const origin = await liveSite([], {
      routes: (o) => ({
        "/sitemap.xml": { status: 301, location: `${o}/sitemap_index.xml` },
        "/sitemap_index.xml": `<?xml version="1.0"?><sitemapindex><sitemap><loc>${o}/pages.xml</loc></sitemap><sitemap><loc>${o}/es.xml</loc></sitemap></sitemapindex>`,
        "/pages.xml": urlset(o, ["/", "/a/"]),
        "/es.xml": `${urlset(o, ["/es/a/"])}${urlset("https://other.example", ["/elsewhere/"])}`,
      }),
    });
    const { problems } = await runDeployCheck(origin, { root: site({}, build(["/", "/a/"])).dir });
    expect(problems).toEqual([expect.stringMatching(/^\/es\/a\/ is in the live sitemap/)]);
  });

  it("finds the sitemap robots.txt names when /sitemap.xml is a 404 or redirects to a page (a WordPress site before its move)", async () => {
    const elsewhere = (first) => liveSite([], {
      routes: (o) => ({ "/sitemap.xml": first(o), "/robots.txt": { body: `User-agent: *\nSitemap: ${o}/sitemap_index.xml\n`, type: "text/plain" }, "/sitemap_index.xml": urlset(o, LIVE) }),
    });
    const { dir } = site({}, build(["/", "/a/"]));
    for (const first of [(o) => ({ status: 301, location: `${o}/` }), () => ({ status: 404 })]) {
      expect((await runDeployCheck(await elsewhere(first), { root: dir })).problems).toEqual([expect.stringMatching(/^\/b\/ is in the live sitemap/)]);
    }
    const another = await liveSite([], { routes: () => ({ "/sitemap.xml": { status: 404 }, "/robots.txt": { body: "Sitemap: https://other.example/sitemap.xml\n", type: "text/plain" } }) });
    expect((await runDeployCheck(another, { root: site({}, build([...LIVE, ...many(20)])).dir })).problems).toEqual([]);
  });

  it("skips a child sitemap that isn't there (a 404, a redirect to the home page) and says so; a child that fails stops the check", async () => {
    const index = (o) => `<?xml version="1.0"?><sitemapindex>${["pages", "dead", "moved"].map((n) => `<sitemap><loc>${o}/${n}.xml</loc></sitemap>`).join("")}</sitemapindex>`;
    const origin = await liveSite([], { routes: (o) => ({ "/sitemap.xml": index(o), "/pages.xml": urlset(o, LIVE), "/moved.xml": { status: 301, location: `${o}/` } }) });
    const { dir } = site({}, build(LIVE));
    const { problems, summary } = await runDeployCheck(origin, { root: dir });
    expect(problems).toEqual([]);
    expect(summary).toContain(`2 child sitemap(s) the live index names aren't there and list nothing (${origin}/dead.xml, ${origin}/moved.xml)`);
    const failing = await liveSite([], { routes: (o) => ({ "/sitemap.xml": index(o), "/pages.xml": urlset(o, LIVE), "/dead.xml": { status: 503 } }) });
    expect((await runDeployCheck(failing, { root: dir })).problems).toEqual([expect.stringContaining("/dead.xml answered 503")]);
  });

  it("refuses a build that drops pages of a site whose plan says it is live, when the live sitemap answers 404", async () => {
    const origin = await live({ "/": page() });
    const { dir } = site({ "docs/releases.json": livePlan(), ...HELD_JSON }, build(["/"]));
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([expect.stringContaining("The release plan says this site is live")]);
  });

  it("finds a live sitemap that is only at /sitemap-index.xml, with no robots.txt", async () => {
    const origin = await liveSite([], { routes: (o) => ({ "/sitemap.xml": { status: 404 }, "/sitemap-index.xml": urlset(o, LIVE) }) });
    expect((await runDeployCheck(origin, { root: site({}, build(["/", "/a/"])).dir })).problems).toEqual([expect.stringMatching(/^\/b\/ is in the live sitemap/)]);
  });

  it("reads the build's own sitemap index", async () => {
    const origin = await liveSite(["/", "/a/", "/es/a/"]);
    const index = `<?xml version="1.0"?><sitemapindex><sitemap><loc>https://example.com/sitemap-pages.xml</loc></sitemap><sitemap><loc>https://example.com/sitemap-es.xml</loc></sitemap></sitemapindex>`;
    const { dir } = site({}, { "dist/sitemap.xml": index, "dist/sitemap-pages.xml": urlset("https://example.com", ["/", "/a/"]), "dist/sitemap-es.xml": urlset("https://example.com", ["/es/a/"]) });
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([]);
    rmSync(path.join(dir, "dist/sitemap-es.xml"));
    await expect(runDeployCheck(origin, { root: dir })).rejects.toThrow(/sitemap-es\.xml doesn't exist/);
  });

  it("stops (exit 1) when the build has no sitemap, and reads another folder with --dist", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({}, Object.fromEntries(Object.entries(build(LIVE)).map(([k, v]) => [k.replace("dist/", "out-site/"), v])));
    write(dir, { ".gitignore": "dist\nnode_modules\nout-site\n" });
    git(dir, "commit", "-am", "ignore");
    git(dir, "push");
    const none = await cli(dir, ["deploy-check", origin]);
    expect(none.code).toBe(1);
    expect(none.stderr).toContain("has no sitemap");
    expect((await cli(dir, ["deploy-check", origin, "--dist", "out-site"])).code).toBe(0);
    expect((await cli(dir, ["deploy-check", origin, "--dist"])).stderr).toContain("--dist needs a folder");
  });
});

describe("a live site that can't be read", () => {
  const down = "http://127.0.0.1:9"; // the discard port: nothing answers

  it("refuses, and says so", async () => {
    const { problems } = await runDeployCheck(down, { root: site({}, build(LIVE)).dir });
    expect(problems).toEqual([expect.stringContaining("The live site can't be read")]);
  });

  it("refuses when the sitemap answers 500, or 200 with a page that isn't a sitemap", async () => {
    const { dir } = site({}, build(LIVE));
    const broken = await live({ "/": page(), "/sitemap.xml": { status: 500 } });
    expect((await runDeployCheck(broken, { root: dir })).problems[0]).toContain("/sitemap.xml answered 500");
    const soft = await live({ "/": page(), "/sitemap.xml": page() });
    expect((await runDeployCheck(soft, { root: dir })).problems[0]).toContain("isn't a sitemap");
  });

  it("refuses when the home page of a live site doesn't answer 200: its codes can't be compared", async () => {
    const origin = await liveSite(LIVE, { routes: () => ({ "/": { status: 503 } }) });
    expect((await runDeployCheck(origin, { root: site({}, build(LIVE)).dir })).problems[0]).toContain("answered 503");
  });

  it("refuses when the live home page answers 200 with nothing readable (no text content type): no codes found must not mean none are there", async () => {
    const origin = await liveSite(LIVE, { routes: () => ({ "/": { body: page('<meta name="google-site-verification" content="goog-token">'), type: "application/octet-stream" } }) });
    expect((await runDeployCheck(origin, { root: site({}, build(LIVE)).dir })).problems).toEqual([expect.stringContaining("answered 200 with no readable page")]);
  });

  it("--first-deploy lets the launch through, and the refusal without it says how the launch is run", async () => {
    const { dir } = site({}, build([...LIVE, ...many(20)]));
    expect((await runDeployCheck(down, { root: dir })).problems[0]).toContain(`run the steps of the deploy script one by one, with \`bunx site-kit deploy-check ${down} --first-deploy\``);
    const r = await cli(dir, ["deploy-check", down, "--first-deploy"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("the live site didn't answer (the launch, --first-deploy); the live home page has no Analytics or verification code to compare");
  });

  it("--first-deploy is refused on a site that is live, and on one whose plan says release 1 is live", async () => {
    const origin = await liveSite(LIVE);
    const onLive = await runDeployCheck(origin, { root: site({}, build(LIVE)).dir, firstDeploy: true });
    expect(onLive.problems).toEqual([expect.stringContaining("is live with 3 address(es) in its sitemap")]);
    const launched = site({ "docs/releases.json": livePlan(), ...HELD_JSON }, build(LIVE));
    const planned = await runDeployCheck(down, { root: launched.dir, firstDeploy: true });
    expect(planned.problems).toEqual([expect.stringContaining("the release plan says release 1 is live")]);
  });

  it("--first-deploy is refused on a site that answers with its own home page while its sitemap fails, and that refusal doesn't offer the flag", async () => {
    const table = { "/sitemap.xml": { status: 503 } };
    const origin = await live(table);
    table["/"] = page(`<link rel="canonical" href="${origin}/">`);
    const { dir } = site({}, build(["/"]));
    const plain = await runDeployCheck(origin, { root: dir });
    expect(plain.problems).toEqual([expect.stringContaining("/sitemap.xml answered 503")]);
    expect(plain.problems[0]).not.toContain("--first-deploy");
    const flagged = await runDeployCheck(origin, { root: dir, firstDeploy: true });
    expect(flagged.problems).toEqual([expect.stringContaining(`--first-deploy is for the launch only, and ${origin} answers with this site's own home page`)]);
  });

  it("lets the launch through on a parked domain, where every address answers 200 with the parking page", async () => {
    const parked = createServer((req, res) => res.writeHead(200, { "content-type": "text/html" }).end(page('<title>This domain is parked</title><link rel="canonical" href="https://parking.example/">')));
    await new Promise((resolve) => parked.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${parked.address().port}`;
      const { dir } = site({}, build([...LIVE, ...many(20)]));
      expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([expect.stringContaining("--first-deploy")]);
      expect((await runDeployCheck(origin, { root: dir, firstDeploy: true })).problems).toEqual([]);
    } finally {
      parked.close();
    }
  });

  it("a site with a recorded deploy (the live tag on origin) is never the launch", async () => {
    const tagged = (files, built) => {
      const made = site(files, built);
      git(made.dir, "tag", "-a", "live", "-m", "live");
      git(made.dir, "push", "origin", "refs/tags/live");
      return made.dir;
    };
    const noSitemap = await runDeployCheck(await live({ "/": page() }), { root: tagged({}, build(["/"])) });
    expect(noSitemap.problems).toEqual([expect.stringContaining("A deploy of this site was recorded (the git tag live), and the live site answers with no sitemap")]);
    const flagged = await runDeployCheck(down, { root: tagged({}, build(LIVE)), firstDeploy: true });
    expect(flagged.problems).toEqual([expect.stringContaining("a deploy of this site was already recorded")]);
    const unread = await runDeployCheck(down, { root: tagged({}, build(LIVE)) });
    expect(unread.problems[0]).not.toContain("--first-deploy");
    const neverFilled = { "docs/releases.json": { releaseEvery: 7, releases: [], pages: [...LIVE, ...many(10)].map((p) => ({ path: p, release: 1 })) }, ...HELD_JSON };
    const origin = await liveSite(LIVE);
    expect((await runDeployCheck(origin, { root: tagged(neverFilled, build([...LIVE, ...many(10)])) })).problems).toEqual([expect.stringContaining("adds 10 addresses")]);
    const launching = await runDeployCheck(origin, { root: site(neverFilled, build([...LIVE, ...many(10)])).dir });
    expect(launching.problems).toEqual([]);
    expect(launching.summary).toContain("the batch rule is off (the launch: the plan's release 1 has no liveOn)");
    // Five sites with their own git repos: about 3 s alone, over 5 s on a busy machine (Milind allowed 15 s, 2026-12-27).
  }, 15_000);

  it("a recorded site is never the launch when origin can't be asked: the live tag in this folder counts, and the check refuses with git's reason", async () => {
    const tagged = () => {
      const made = site({}, build(["/", "/a/"]));
      git(made.dir, "tag", "-a", "live", "-m", "live");
      return made;
    };
    const noSitemap = await live({ "/": page() });
    const gone = tagged();
    git(gone.dir, "push", "origin", "refs/tags/live");
    git(gone.dir, "remote", "set-url", "origin", path.join(gone.remote, "no-such-repo"));
    const unasked = await runDeployCheck(noSitemap, { root: gone.dir });
    expect(unasked.problems).toEqual([expect.stringContaining("origin can't be asked whether a deploy of this site was recorded (git ls-remote: "), expect.stringContaining("A deploy of this site was recorded (the git tag live), and the live site answers with no sitemap")]);
    const flagged = await runDeployCheck(down, { root: gone.dir, firstDeploy: true });
    expect(flagged.problems).toEqual([expect.stringContaining("origin can't be asked"), expect.stringContaining("a deploy of this site was already recorded")]);
    // The tag was written here and its push failed: origin answers without it, and the site is recorded all the same.
    const unpushed = await runDeployCheck(noSitemap, { root: tagged().dir });
    expect(unpushed.problems).toEqual([expect.stringContaining("A deploy of this site was recorded (the git tag live)")]);
    // No tag anywhere and origin can't be asked: unknown is not "never deployed".
    const unknown = site({}, build(["/", "/a/"]));
    git(unknown.dir, "remote", "set-url", "origin", path.join(unknown.remote, "no-such-repo"));
    expect((await runDeployCheck(noSitemap, { root: unknown.dir })).problems).toEqual([expect.stringContaining("origin can't be asked")]);
  });

  it("an origin that never answers is refused when git's time is over, and the refusal says how long it waited", async () => {
    const silent = createServer(() => {});
    await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const { dir } = site({}, build(LIVE));
    git(dir, "remote", "set-url", "origin", `http://127.0.0.1:${silent.address().port}/site.git`);
    process.env.SITE_KIT_GIT_MS = "1500";
    try {
      const { problems } = await runDeployCheck(await liveSite(LIVE), { root: dir });
      expect(problems).toEqual([expect.stringContaining("origin can't be asked whether a deploy of this site was recorded (git ls-remote: no answer in 1.5 s)")]);
    } finally {
      delete process.env.SITE_KIT_GIT_MS;
      silent.closeAllConnections();
      silent.close();
    }
  }, 20_000);

  it("a site that answers with its own home page and no sitemap isn't the launch, with or without --first-deploy, also with no recorded deploy", async () => {
    const own = async (link) => {
      const table = {};
      const origin = await live(table);
      table["/"] = page(link(origin));
      return origin;
    };
    const { dir } = site({}, build(["/", "/a/"]));
    const quoted = await own((origin) => `<link rel="canonical" href="${origin}/">`);
    const plain = await runDeployCheck(quoted, { root: dir });
    expect(plain.problems).toEqual([expect.stringContaining(`${quoted} answers with this site's own home page (its canonical link names the address) and with no sitemap`)]);
    expect(plain.problems[0]).toContain("Put a sitemap that lists the live pages at /sitemap.xml first");
    expect(plain.problems[0]).not.toContain("--first-deploy");
    const flagged = await runDeployCheck(quoted, { root: dir, firstDeploy: true });
    expect(flagged.problems).toEqual([expect.stringContaining("--first-deploy is for the launch only"), expect.stringContaining("and with no sitemap")]);
    // A minifier strips the quotes: the same page, the same answer.
    const bare = await own((origin) => `<link rel=canonical href=${origin}/>`);
    expect((await runDeployCheck(bare, { root: dir })).problems).toEqual([expect.stringContaining("and with no sitemap")]);
    // A page whose canonical link names another site (a parked domain) is still the launch.
    const parked = await own(() => '<link rel="canonical" href="https://parking.example/">');
    expect((await runDeployCheck(parked, { root: dir })).problems).toEqual([]);
  });

  it("an unknown option is an error, never ignored", async () => {
    const r = await cli(site({}, build(LIVE)).dir, ["deploy-check", down, "--no-codes"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Unknown option --no-codes");
    const bare = await cli(site().dir, ["deploy-check", "example.com"]);
    expect(bare.stderr).toContain('Write the site\'s address with https:// (got "example.com")');
    expect((await cli(site().dir, ["deploy-check", "https://a.example", "https://b.example"])).stderr).toContain("One site at a time");
    const help = await cli(site().dir, ["deploy-check", "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("Usage: site-kit deploy-check");
    expect((await cli(site().dir, ["deploy-check", "-h"])).code).toBe(0);
    expect((await cli(site().dir, ["deploy-check", "https://"])).stderr).toContain("Write the site's address with https://");
    expect((await cli(site().dir, ["deploy-check"])).stderr).toContain("Usage: site-kit deploy-check");
  });
});

describe("a live site that never answers, or never finishes", () => {
  // The connections a request came on. After a request that was ended, Node 22's fetch opens a new connection that no request ever
  // comes on and keeps it for 3 to 4 s (verify/evidence/2026-12-26-ci-red-node22.md), so every open connection isn't the measure.
  const requestsOf = (server) => {
    const carried = new Set();
    const open = new Set();
    server.on("request", (req) => {
      carried.add(req.socket);
      open.add(req.socket);
      req.socket.once("close", () => open.delete(req.socket));
    });
    return { carried, open };
  };
  const ended = async ({ open }) => { for (let i = 0; i < 50 && open.size > 0; i += 1) await new Promise((r) => setTimeout(r, 20)); return open.size; };
  const stalled = (req, res) => {
    res.writeHead(200, { "content-type": "application/xml" });
    res.write('<?xml version="1.0"?><urlset><url><loc>http://x/</loc></url>');
  };
  // The check in a process of its own, as the command runs it: nothing calls process.exit, so the process ends only when nothing is left open.
  const CHECK_AND_SAY = `const { runDeployCheck } = await import(process.env.CHECK_FILE); const { problems } = await runDeployCheck(process.env.CHECK_ORIGIN, { root: process.env.CHECK_ROOT, timeoutMs: 300 }); process.stdout.write(problems.join(" | "));`;
  const checkInItsOwnProcess = (origin, root) => new Promise((resolve) => {
    const env = { ...process.env, CHECK_FILE: pathToFileURL(path.resolve("checks/deploy/check.mjs")).href, CHECK_ORIGIN: origin, CHECK_ROOT: root };
    const child = spawn(process.execPath, ["--input-type=module", "-e", CHECK_AND_SAY], { env, stdio: ["ignore", "pipe", "inherit"] });
    let said = "";
    let saidAt = null;
    child.stdout.on("data", (chunk) => { said += chunk; saidAt ??= Date.now(); });
    const giveUp = setTimeout(() => child.kill("SIGKILL"), 8000);
    child.on("exit", (code) => { clearTimeout(giveUp); resolve({ code, said, endedAfter: saidAt === null ? null : Date.now() - saidAt }); });
  });

  for (const [kind, answer] of [["never answers", () => {}], ["starts a sitemap and never finishes it", stalled]]) {
    it(`the process that ran the check ends by itself right after the refusal, when the site ${kind}`, async () => {
      const silent = createServer(answer);
      await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
      try {
        const result = await checkInItsOwnProcess(`http://127.0.0.1:${silent.address().port}`, site({}, build(LIVE)).dir);
        expect(result.said).toContain("didn't answer in 0.3 s");
        expect(result.code).toBe(0);
        // Well under the 3 s an idle connection is kept: a connection that held the process open would show here.
        expect(result.endedAfter).toBeLessThan(2000);
      } finally {
        silent.closeAllConnections();
        silent.close();
      }
    }, 20_000);
  }

  it("is refused when the time limit of a request is over, and the request is ended, so the command can end", async () => {
    const hanging = createServer(() => {});
    const requests = requestsOf(hanging);
    await new Promise((resolve) => hanging.listen(0, "127.0.0.1", resolve));
    try {
      const { problems } = await runDeployCheck(`http://127.0.0.1:${hanging.address().port}`, { root: site({}, build(LIVE)).dir, timeoutMs: 300 });
      expect(problems).toEqual([expect.stringContaining("/sitemap.xml didn't answer in 0.3 s")]);
      expect(requests.carried.size).toBe(2);
      expect(await ended(requests)).toBe(0);
    } finally {
      hanging.closeAllConnections();
      hanging.close();
    }
  });

  it("asks the home page and the sitemap at the same time: a site that hangs everywhere costs one time limit, not two", async () => {
    const asked = [];
    const hanging = createServer((req) => asked.push(req.url));
    const requests = requestsOf(hanging);
    await new Promise((resolve) => hanging.listen(0, "127.0.0.1", resolve));
    try {
      const root = site({}, build(LIVE)).dir;
      const started = Date.now();
      const { problems } = await runDeployCheck(`http://127.0.0.1:${hanging.address().port}`, { root, timeoutMs: 1000 });
      const took = Date.now() - started;
      expect(problems).toEqual([expect.stringContaining("/sitemap.xml didn't answer in 1 s")]);
      expect(asked.sort()).toEqual(["/", "/sitemap.xml"]);
      // Two limits one after the other are 2000 ms or more (Milind allowed 1950 on 2026-12-27; it was 1700).
      expect(took).toBeLessThan(1950);
      expect(await ended(requests)).toBe(0);
    } finally {
      hanging.closeAllConnections();
      hanging.close();
    }
  });

  it("is refused when a sitemap starts and never finishes", async () => {
    const stalling = createServer(stalled);
    const requests = requestsOf(stalling);
    await new Promise((resolve) => stalling.listen(0, "127.0.0.1", resolve));
    try {
      const { problems } = await runDeployCheck(`http://127.0.0.1:${stalling.address().port}`, { root: site({}, build(LIVE)).dir, timeoutMs: 300 });
      expect(problems).toEqual([expect.stringContaining("didn't answer in 0.3 s")]);
      expect(requests.carried.size).toBe(2);
      expect(await ended(requests)).toBe(0);
    } finally {
      stalling.closeAllConnections();
      stalling.close();
    }
  });
});

describe("the commit that passed is noted for deploy-record", () => {
  it("notes HEAD when the check passes, and forgets it when a later check refuses", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({ "a.txt": "1" }, build(LIVE));
    expect(readChecked(dir)).toBe(null);
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([]);
    expect(readChecked(dir).commit).toBe(git(dir, "rev-parse", "HEAD"));
    expect(git(dir, "status", "--porcelain")).toBe("");
    write(dir, { "a.txt": "2" });
    expect((await runDeployCheck(origin, { root: dir })).problems).toHaveLength(1);
    expect(readChecked(dir)).toBe(null);
  });

  it("forgets an older note when the check breaks off: no build to compare", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({}, build(LIVE));
    await runDeployCheck(origin, { root: dir });
    expect(readChecked(dir)).not.toBe(null);
    rmSync(path.join(dir, "dist"), { recursive: true });
    await expect(runDeployCheck(origin, { root: dir })).rejects.toThrow(/has no sitemap/);
    expect(readChecked(dir)).toBe(null);
  });

  it("notes nothing in the publisher's checkout", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({}, build(LIVE));
    expect((await runDeployCheck(origin, { root: dir, env: { SITE_KIT_PUBLISHER: "1" } })).problems).toEqual([]);
    expect(readChecked(dir)).toBe(null);
  });
});

describe("HEAD is what gets deployed", () => {
  it("refuses a folder with uncommitted changes, before anything is deployed", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({ "src/page.txt": "one" }, build(LIVE));
    write(dir, { "src/page.txt": "two", "src/new.txt": "untracked" });
    const { problems } = await runDeployCheck(origin, { root: dir });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("2 uncommitted change(s) (src/page.txt, src/new.txt)");
    expect(problems[0]).toContain("Commit and push");
  });

  it("refuses a commit that isn't pushed", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({ "src/page.txt": "one" }, build(LIVE));
    write(dir, { "src/page.txt": "two" });
    git(dir, "commit", "-am", "ahead of origin/main");
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([expect.stringContaining("HEAD isn't pushed")]);
    git(dir, "push");
    expect((await runDeployCheck(origin, { root: dir })).problems).toEqual([]);
  });

  it("doesn't ask in the publisher's checkout (SITE_KIT_PUBLISHER=1): a detached HEAD with docs/ from main", async () => {
    const origin = await liveSite(LIVE);
    const { dir } = site({ "docs/releases.json": livePlan(), ...HELD_JSON }, build(LIVE));
    git(dir, "checkout", "--detach");
    write(dir, { "docs/releases.json": livePlan({ releaseEvery: 14 }) });
    expect((await runDeployCheck(origin, { root: dir, env: {} })).problems).toHaveLength(1);
    expect((await runDeployCheck(origin, { root: dir, env: { SITE_KIT_PUBLISHER: "1" } })).problems).toEqual([]);
    expect((await cli(dir, ["deploy-check", origin], { SITE_KIT_PUBLISHER: "1" })).code).toBe(0);
  });
});
