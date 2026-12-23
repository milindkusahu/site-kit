import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { batchStates, runBatches } from "../checks/batches.mjs";
import { HELD_FILE, readReleasePlan } from "../checks/plan/held-files.mjs";

const plan = {
  releaseEvery: 7,
  releases: [{ n: 1, liveOn: "2026-12-22" }],
  pages: [{ path: "/", release: 1 }, { path: "/p2/", release: 2 }, { path: "/p3/", release: 3 }, { path: "/p3b/", release: 3 }],
};

describe("batchStates: the site as it is on each later release's day", () => {
  it("makes one state per release not live yet, with every release before it live", () => {
    const states = batchStates(plan);
    expect(states.map((s) => s.n)).toEqual([2, 3]);
    expect(states[0].held).toEqual(["/p3/", "/p3b/"]);
    expect(states[1].held).toEqual([]);
    expect(states[1].plan.releases).toEqual([{ n: 1, liveOn: "2026-12-22" }, { n: 2, liveOn: "2026-12-29" }, { n: 3, liveOn: "2027-01-05" }]);
  });

  it("skips a live release, and a site whose release 1 isn't live", () => {
    expect(batchStates({ ...plan, releases: [...plan.releases, { n: 2, liveOn: "2026-12-29" }] }).map((s) => s.n)).toEqual([3]);
    expect(batchStates({ ...plan, releases: [] })).toEqual([]);
    expect(batchStates(null)).toEqual([]);
  });
});

describe("the release plan reader takes the release data from a path", () => {
  it("reads another file for the release data, and keeps liveFrom lists from root", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "reader-"));
    mkdirSync(path.join(root, "docs"), { recursive: true });
    writeFileSync(path.join(root, "docs", "releases.json"), JSON.stringify({ pages: [{ path: "/old/", release: 1 }] }));
    writeFileSync(path.join(root, "lock.json"), JSON.stringify({ paths: ["/live/"] }));
    const elsewhere = path.join(root, "from-main.json");
    writeFileSync(elsewhere, JSON.stringify({ liveFrom: ["lock.json"], pages: [{ path: "/new/", release: 2 }], releases: [{ n: 1, liveOn: "2026-12-22" }] }));
    const read = readReleasePlan(root, { file: elsewhere });
    expect(read.pages[0].path).toBe("/new/");
    expect(read.liveAddresses).toEqual(["/live/"]);
    expect(readReleasePlan(root).pages[0].path).toBe("/old/");
  });
});

describe("site-kit batches", () => {
  // A stand-in site: the "build" logs the held list it was given, the "server" serves every page of the plan that isn't held,
  // plus /p3/ always (a hard-coded page), so release 2's day leaks it and release 3's day doesn't.
  const root = mkdtempSync(path.join(os.tmpdir(), "batches-"));
  mkdirSync(path.join(root, "docs"), { recursive: true });
  mkdirSync(path.join(root, "dist"), { recursive: true });
  writeFileSync(path.join(root, "docs", "releases.json"), JSON.stringify(plan));
  writeFileSync(path.join(root, "build.mjs"), `import { appendFileSync, readFileSync } from "node:fs";\nappendFileSync("build.log", JSON.stringify(JSON.parse(readFileSync("${HELD_FILE}", "utf8")).held) + "\\n");\n`);
  writeFileSync(path.join(root, "serve.mjs"), `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const page = (t) => '<!doctype html><html lang="en"><head><title>' + t + '</title></head><body><main><h1>' + t + '</h1></main></body></html>';
createServer((req, res) => {
  const held = JSON.parse(readFileSync("${HELD_FILE}", "utf8")).held;
  const served = ["/", "/p2/", "/p3b/", "/p3/"].filter((p) => p === "/p3/" || !held.includes(p));
  if (req.url === "/sitemap.xml") return res.writeHead(200, { "content-type": "application/xml" }).end("<urlset>" + served.map((p) => "<url><loc>http://127.0.0.1:" + process.argv[2] + p + "</loc></url>").join("") + "</urlset>");
  if (served.includes(req.url)) return res.writeHead(200, { "content-type": "text/html" }).end(page(req.url));
  res.writeHead(404, { "content-type": "text/html" }).end(page("Not found"));
}).listen(Number(process.argv[2]), "127.0.0.1");
`);

  it("builds and audits each later release, finds the leak on the day it would ship, and restores held.json", async () => {
    mkdirSync(path.join(root, "src/lib/seo"), { recursive: true });
    writeFileSync(path.join(root, HELD_FILE), '{ "held": ["/keep/"] }\n');
    const results = await runBatches(root, { build: "node build.mjs", serve: "node serve.mjs {port}", test: "node -e \"0\"" });
    expect(results.map((r) => r.n)).toEqual([2, 3]);
    expect(readFileSync(path.join(root, "build.log"), "utf8").trim().split("\n")).toEqual(['["/p3/","/p3b/"]', "[]"]);
    const leaks = (r) => r.problems.filter((p) => p.rule === "plan/held-page-leak").map((p) => p.url);
    expect(leaks(results[0]).length).toBeGreaterThan(0);
    expect(leaks(results[1])).toEqual([]);
    expect(readFileSync(path.join(root, HELD_FILE), "utf8")).toBe('{ "held": ["/keep/"] }\n');
  }, 60_000);

  it("reports a failing build or unit test as a problem of that batch", async () => {
    const bad = await runBatches(root, { build: "node -e \"process.exit(3)\"", serve: "node serve.mjs {port}", only: 2 });
    expect(bad[0].problems[0].rule).toBe("batches/build");
    const failedTests = await runBatches(root, { build: "node build.mjs", serve: "node serve.mjs {port}", test: "node -e \"process.exit(1)\"", only: 3 });
    expect(failedTests[0].problems.some((p) => p.rule === "batches/test")).toBe(true);
  }, 60_000);
});
