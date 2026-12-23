import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";
import { batchStates, runBatches } from "../checks/batches.mjs";
import { mentions } from "../checks/audit/held.mjs";
import { readReleasePlan } from "../checks/plan/held-files.mjs";
import { heldPaths } from "../checks/plan/held.mjs";
import { runPlanChecks } from "../checks/plan/index.mjs";
import { tmp } from "./tmp.mjs";

// What was tried on each function: nothing, one, the last, the same twice, a wrong or missing file, two features at once.
const project = (files) => {
  const dir = tmp("edges-");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof body === "string" ? body : JSON.stringify(body));
  }
  return dir;
};
const bin = path.resolve("bin/site-kit.mjs");
const cli = (cwd, ...args) => new Promise((resolve) => execFile(process.execPath, [bin, ...args], { cwd }, (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout, stderr })));

describe("a plan file that can't be read is a problem, not a crash", () => {
  it("reports invalid JSON in the release plan and in a liveFrom list", () => {
    const bad = project({ "docs/releases.json": "{ not json" });
    expect(runPlanChecks(bad).problems.map((p) => p.message).join()).toMatch(/releases\.json/);
    const lock = project({ "docs/releases.json": { liveFrom: ["lock.json"], pages: [], releases: [] }, "lock.json": "oops" });
    expect(runPlanChecks(lock).problems.map((p) => p.message).join()).toMatch(/lock\.json/);
  });
});

describe("the home page is never held", () => {
  it("fails a plan that puts / in a later release", () => {
    const dir = project({ "docs/releases.json": { releases: [{ n: 1, liveOn: "2026-12-22" }], pages: [{ path: "/", release: 2, names: ["Home"] }] } });
    expect(runPlanChecks(dir).problems.map((p) => p.message).join()).toMatch(/The home page \/ is release 1/);
  });
});

describe("releases init", () => {
  let server;
  let body = "";
  beforeAll(async () => {
    server = createServer((_q, res) => res.writeHead(200, { "content-type": "application/xml" }).end(body));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterAll(() => server.close());
  const origin = () => `http://127.0.0.1:${server.address().port}`;

  it("writes slash-ended paths for a site without trailing slashes, once each", async () => {
    body = `<urlset><url><loc>${origin()}/a</loc></url><url><loc>${origin()}/a/</loc></url><url><loc>${origin()}/</loc></url><url><loc>${origin()}/b?x=1</loc></url></urlset>`;
    const dir = project({});
    expect((await cli(dir, "releases", "init", origin())).code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, "docs/releases.json"), "utf8")).pages.map((p) => p.path)).toEqual(["/", "/a/", "/b/"]);
    expect(runPlanChecks(dir).problems).toEqual([]);
  }, 30_000);

  it("refuses an empty sitemap instead of writing a plan with no pages", async () => {
    body = "<urlset></urlset>";
    const dir = project({});
    const result = await cli(dir, "releases", "init", origin());
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/lists no pages/);
  }, 30_000);
});

describe("batchStates with a gap", () => {
  it("makes a release live even when a later one already is", () => {
    const plan = { releases: [{ n: 1, liveOn: "2026-12-01" }, { n: 3, liveOn: "2026-12-20" }], pages: [{ path: "/", release: 1 }, { path: "/two/", release: 2 }, { path: "/three/", release: 3 }, { path: "/four/", release: 4 }] };
    const states = batchStates(plan);
    expect(states.map((s) => s.n)).toEqual([2, 4]);
    expect(states[0].held).toEqual(["/four/"]); // release 3 stays live, 2 goes live, 4 is the one still held
    expect([...heldPaths(states[0].plan)]).toEqual(["/four/"]);
    expect(states[1].held).toEqual([]);
  });

  it("fails a --only for a release that isn't waiting", async () => {
    const dir = project({ "docs/releases.json": { releases: [{ n: 1, liveOn: "2026-12-01" }], pages: [{ path: "/", release: 1 }] } });
    await expect(runBatches(dir, { build: "node -e 0", serve: "node -e 0", only: 9 })).rejects.toThrow(/Release 9 isn't waiting/);
  });
});

describe("a leak check that can't look at the build says so", () => {
  let server;
  let base;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/sitemap.xml") return res.writeHead(200, { "content-type": "application/xml" }).end(`<urlset><url><loc>${base}/</loc></url></urlset>`);
      return res.writeHead(req.url === "/" ? 200 : 404, { "content-type": "text/html" }).end("<html><head><title>Home</title></head><body><main data-page-type=\"explainer\">Home</main></body></html>");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => server.close());
  const plan = { releases: [{ n: 1, liveOn: "2026-12-22" }], pages: [{ path: "/", release: 1 }, { path: "/held/", release: 2, names: ["Held tool"] }] };

  it("fails when held pages exist and the dist folder isn't there", async () => {
    const root = project({ "docs/releases.json": plan, "src/lib/seo/held.json": "{}" });
    const { problems } = await runAudit(base, { root, dist: path.join(root, "nowhere") });
    expect(problems.filter((p) => p.rule === "plan/held-dist-missing")).toHaveLength(1);
  });

  it("does not ask for a dist when nothing is held", async () => {
    const root = project({ "docs/releases.json": { ...plan, releases: [...plan.releases, { n: 2, liveOn: "2026-12-22" }] }, "src/lib/seo/held.json": "{}" });
    const { problems } = await runAudit(base, { root, dist: path.join(root, "nowhere") });
    expect(problems.filter((p) => p.rule === "plan/held-dist-missing")).toEqual([]);
  });

  it("copes with a release plan that has no liveAddresses (a caller's own object)", async () => {
    const root = project({});
    const { problems } = await runAudit(base, { root, releasePlan: { source: "releases", ...plan } });
    expect(problems.filter((p) => p.rule === "plan/unplanned-page")).toEqual([]);
  });
});

describe("addresses with accents or symbols", () => {
  it("finds /café/ written as /caf%C3%A9/, and /c++/", () => {
    expect(mentions('<a href="/caf%C3%A9/">x</a>', "/café/")).toBe(true);
    expect(mentions('<a href="/café/">x</a>', "/café/")).toBe(true);
    expect(mentions('<a href="/c++/">x</a>', "/c++/")).toBe(true);
    expect(mentions('<a href="/cafe/">x</a>', "/café/")).toBe(false);
  });
});

describe("heldPaths on odd input", () => {
  it("copes with no pages, a release written as text, a bad date and the same page twice", () => {
    expect(heldPaths({ releases: [] }).size).toBe(0);
    expect(heldPaths({ releases: [], pages: [{ path: "/a/", release: "2" }] }).size).toBe(0);
    expect([...heldPaths({ releases: [{ n: 2, liveOn: "tomorrow" }], pages: [{ path: "/a/", release: 2 }] })]).toEqual(["/a/"]);
    expect([...heldPaths({ releases: [], pages: [{ path: "/a/", release: 2 }, { path: "/a/", release: 2 }] })]).toEqual(["/a/"]);
  });
});

describe("readReleasePlan with the real files", () => {
  it("returns null for a site with no plan, and never reads held.json as a plan", () => {
    expect(readReleasePlan(project({ "src/lib/seo/held.json": { held: ["/x/"] } }))).toBeNull();
  });
});
