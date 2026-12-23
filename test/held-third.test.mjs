import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";
import { runPlanChecks } from "../checks/plan/index.mjs";
import { releaseTooEarly } from "../checks/plan/macro.mjs";
import { heldPaths } from "../checks/plan/held.mjs";
import { distFor } from "../bin/args.mjs";
import { tmp } from "./tmp.mjs";

const bin = path.resolve("bin/site-kit.mjs");
const project = (files) => {
  const dir = tmp("third-");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof body === "string" ? body : JSON.stringify(body, null, 2));
  }
  return dir;
};
const cli = (cwd, args, env = {}) => new Promise((resolve) => execFile(process.execPath, [bin, ...args], { cwd, env: { ...process.env, ...env } }, (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout, stderr })));
const HELD = "src/lib/seo/held.json";
const heldJson = (held = [], liveOn = {}) => `${JSON.stringify({ held, liveOn }, null, 2)}\n`;
const plan = (extra = {}) => ({ releaseEvery: 7, releases: [{ n: 1, liveOn: "2026-12-01" }], pages: [{ path: "/", release: 1 }, { path: "/a/", release: 2, names: ["Alpha tool"] }], ...extra });
// Everything the held-pages work added to `site-kit plan`: none of it may show on a site without src/lib/seo/held.json.
const NEW = /names is required|is in the future|later release than its original|The home page|its parent .* is in release|releases is required|unknown key|both exist|no release plan|doesn't match the release plan|was live before/;
const messages = (dir) => runPlanChecks(dir).problems.map((p) => p.message).join("\n");

describe("1: a site that has not adopted held pages sees what it saw before", () => {
  // The shape of the real silos: version 2, a waiting release, `releases` missing, empty or filled.
  const silo = (releases, page = {}) => ({ version: 2, pages: [{ path: "/", type: "home", release: 1 }, { path: "/guide/", type: "explainer", release: 2, parent: "/", ...page }], ...(releases === undefined ? {} : { releases }) });
  for (const releases of [undefined, null, [], [{ n: 1, liveOn: "2026-12-01" }]]) {
    it(`reports nothing new for releases ${JSON.stringify(releases)}`, () => {
      const dir = project({ "docs/silo.json": silo(releases) });
      const found = runPlanChecks(dir).problems.map((p) => `${p.stage} ${p.message}`).join("\n");
      expect(found).not.toMatch(NEW);
    });
  }

  it("does not require names, parent order or a past liveOn on a silo with no held.json", () => {
    const dir = project({ "docs/silo.json": silo([{ n: 1, liveOn: "2027-06-01" }, { n: 2, liveOn: "2027-06-08" }], { parent: "/later/" }) });
    const found = messages(dir);
    expect(found).not.toMatch(NEW);
  });

  it("asks for names once the site has a held.json", () => {
    const dir = project({ "docs/silo.json": silo([{ n: 1, liveOn: "2026-12-01" }]), [HELD]: heldJson(["/guide/"]) });
    expect(messages(dir)).toMatch(/names is required/);
  });

  describe("the audit", () => {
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
    afterAll(() => server.close());
    const page = (t) => `<!doctype html><html lang="en"><head><title>${t}</title></head><body><main data-page-type="explainer"><h1>${t}</h1><a href="/">h</a></main></body></html>`;

    it("does not ask for a dist or look at files, and still applies the old release-early rule", async () => {
      routes = { "/": { body: page("Home") }, "/guide/": { body: page("Guide") }, "/sitemap.xml": { type: "application/xml", body: `<urlset><url><loc>${base}/</loc></url><url><loc>${base}/guide/</loc></url></urlset>` } };
      const root = project({ "docs/silo.json": { pages: [{ path: "/", type: "home", release: 1 }, { path: "/guide/", type: "explainer", release: 2 }], releases: [{ n: 1, liveOn: new Date().toISOString().slice(0, 10) }] } });
      const { problems } = await runAudit(base, { root });
      const rules = new Set(problems.map((p) => p.rule));
      expect(rules.has("plan/held-dist-missing")).toBe(false);
      expect(rules.has("plan/held-page-leak")).toBe(false);
      expect(rules.has("plan/release-early")).toBe(true);
    });

    it("does not check published dates on a site that hasn't adopted", async () => {
      const ld = '<script type="application/ld+json">{"@type":"Article","datePublished":"2020-01-01"}</script>';
      routes = { "/": { body: page("Home") }, "/guide/": { body: page("Guide").replace("</main>", `${ld}</main>`) }, "/sitemap.xml": { type: "application/xml", body: `<urlset><url><loc>${base}/</loc></url><url><loc>${base}/guide/</loc></url></urlset>` } };
      const root = project({ "docs/silo.json": { pages: [{ path: "/", type: "home", release: 1 }, { path: "/guide/", type: "explainer", release: 2 }], releases: [{ n: 1, liveOn: "2020-01-01" }, { n: 2, liveOn: "2020-01-08" }] } });
      const { problems } = await runAudit(base, { root });
      expect(problems.some((p) => p.rule === "plan/published-date")).toBe(false);
    });

    it("looks in <root>/dist when a site that has adopted calls runAudit without dist", async () => {
      routes = { "/": { body: page("Home") }, "/sitemap.xml": { type: "application/xml", body: `<urlset><url><loc>${base}/</loc></url></urlset>` } };
      const root = project({ "docs/releases.json": plan(), [HELD]: heldJson(["/a/"]), "dist/index.html": "<html></html>", "dist/search.json": '{"u":"/a/"}' });
      const { problems } = await runAudit(base, { root });
      expect(problems.some((p) => p.rule === "plan/held-page-leak" && p.url === "search.json")).toBe(true);
      expect(problems.some((p) => p.rule === "plan/held-dist-missing")).toBe(false);
    });
  });
});

describe("6: a live address is the same address with or without its slash", () => {
  it("never holds /old-live/ when the lock says /old-live, and the plan says so", () => {
    const dir = project({ "docs/research/url-lock.json": { paths: ["/old-live"] }, "docs/releases.json": plan({ liveFrom: ["docs/research/url-lock.json"], pages: [{ path: "/", release: 1 }, { path: "/old-live/", release: 2, names: ["Old live"] }] }), [HELD]: heldJson() });
    expect(messages(dir)).toMatch(/\/old-live\/ is in release 2, but it was live before/);
  });
  it("heldPaths skips it", () => {
    expect(heldPaths({ releases: [{ n: 1, liveOn: "2026-12-01" }], liveAddresses: ["/old-live"], pages: [{ path: "/old-live/", release: 2 }, { path: "/ü/", release: 2 }] }).size).toBe(1);
    expect(heldPaths({ releases: [{ n: 1, liveOn: "2026-12-01" }], liveAddresses: ["/%C3%BC"], pages: [{ path: "/ü/", release: 2 }] }).size).toBe(0);
  });
});

describe("4: a missing or misspelt plan fails closed", () => {
  it("fails site-kit held when the plan of an adopted site is gone", async () => {
    const dir = project({ [HELD]: heldJson(["/a/"]) });
    const result = await cli(dir, ["held"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/no release plan/);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).held).toEqual(["/a/"]);
    expect(messages(dir)).toMatch(/no release plan/);
  });

  it("fails on `release` for `releases`, and on an unknown key anywhere in docs/releases.json", async () => {
    const { releases, ...rest } = plan();
    const misspelt = project({ "docs/releases.json": { ...rest, release: releases }, [HELD]: heldJson() });
    expect(messages(misspelt)).toMatch(/unknown key "release"/);
    expect(messages(misspelt)).toMatch(/releases is required/);
    expect((await cli(misspelt, ["held"])).code).toBe(1);
    const pageTypo = project({ "docs/releases.json": plan({ pages: [{ path: "/", release: 1 }, { path: "/a/", realease: 2, names: ["Alpha"] }] }), [HELD]: heldJson() });
    expect(messages(pageTypo)).toMatch(/Page \/a\/: unknown key "realease"/);
    expect(messages(pageTypo)).toMatch(/release must be a whole number/);
  });

  it("fails a silo of an adopted site that has later pages and no releases array", () => {
    const dir = project({ "docs/silo.json": { pages: [{ path: "/", type: "home", release: 1 }, { path: "/a/", type: "explainer", release: 2, names: ["A"] }] }, [HELD]: heldJson() });
    expect(messages(dir)).toMatch(/releases is required/);
  });

  it("refuses to shrink the held list unless a liveOn or a removed page says why", async () => {
    const moved = plan({ pages: [{ path: "/", release: 1 }, { path: "/a/", release: 2, names: ["Alpha tool"] }, { path: "/b/", release: 1 }] });
    const dir = project({ "docs/releases.json": moved, [HELD]: heldJson(["/a/", "/b/"]) });
    const refused = await cli(dir, ["held"]);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toMatch(/\/b\/ was held and no longer is/);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).held).toEqual(["/a/", "/b/"]);
    writeFileSync(path.join(dir, "docs/releases.json"), JSON.stringify(plan())); // /b/ left the plan: a reason
    expect((await cli(dir, ["held"])).code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).held).toEqual(["/a/"]);
    writeFileSync(path.join(dir, "docs/releases.json"), JSON.stringify(plan({ releases: [{ n: 1, liveOn: "2026-12-01" }, { n: 2, liveOn: "2026-12-08" }] })));
    writeFileSync(path.join(dir, HELD), heldJson(["/a/"]));
    const live = await cli(dir, ["held"]);
    expect(live.code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8"))).toEqual({ held: [], liveOn: { "/a/": "2026-12-08" } });
  });

  it("writes liveOn for a release that has gone live", async () => {
    const dir = project({ "docs/releases.json": plan({ releases: [{ n: 1, liveOn: "2026-12-01" }, { n: 2, liveOn: "2026-12-08" }] }), [HELD]: heldJson(["/a/"]) });
    expect((await cli(dir, ["held"])).code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).liveOn).toEqual({ "/a/": "2026-12-08" });
  });

  it("fails when docs/silo.json and docs/releases.json both exist", async () => {
    const dir = project({ "docs/silo.json": { pages: [] }, "docs/releases.json": plan(), [HELD]: heldJson(["/a/"]) });
    expect(messages(dir)).toMatch(/both exist/);
    expect((await cli(dir, ["held"])).code).toBe(1);
  });

  it("refuses to start with no plan at all, instead of writing an empty list", async () => {
    const dir = project({});
    expect((await cli(dir, ["held"])).code).toBe(1);
    expect(existsSync(path.join(dir, HELD))).toBe(false);
  });
});

describe("suspected: SITE_KIT_HELD left set in a shell", () => {
  it("a normal `site-kit held` refuses it, and --include needs it", async () => {
    const dir = project({ "docs/releases.json": plan(), [HELD]: heldJson(["/a/"]) });
    const normal = await cli(dir, ["held"], { SITE_KIT_HELD: "include" });
    expect(normal.code).toBe(1);
    expect(normal.stderr).toMatch(/SITE_KIT_HELD=include is set/);
    expect((await cli(dir, ["held", "--include"])).code).toBe(1);
    expect((await cli(dir, ["held", "--include"], { SITE_KIT_HELD: "include" })).code).toBe(0);
    expect((await cli(dir, ["held"], { SITE_KIT_HELD: "" })).code).toBe(0);
  });
});

describe("the audit's dist default", () => {
  it("--held defaults to dist-held, a normal audit to dist, --dist wins", () => {
    expect(distFor(["http://x", "--held"])).toBe("dist-held");
    expect(distFor(["http://x"])).toBe("dist");
    expect(distFor(["http://x", "--held", "--dist", "out"])).toBe("out");
    expect(distFor(["--dist", "out", "http://x"])).toBe("out");
  });
});

describe("old release-early rule is kept for a site that has not adopted", () => {
  it("is the same function as on main", () => {
    const silo = { pages: [{ path: "/a/", release: 1 }, { path: "/b/", release: 2 }], releases: [{ n: 1, liveOn: "2026-12-10" }] };
    expect(releaseTooEarly(silo, "/b/", new Date("2026-12-16T12:00:00Z"))).toMatch(/due 2026-12-17/);
    expect(releaseTooEarly({ pages: silo.pages }, "/b/")).toBeNull();
  });
});
