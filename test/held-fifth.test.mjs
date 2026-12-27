import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";
import { runBatches } from "../checks/batches.mjs";
import { readReleasePlan, writeHeldFile } from "../checks/plan/held-files.mjs";
import { runPlanChecks } from "../checks/plan/index.mjs";
import { distFor } from "../bin/args.mjs";
import { tmp } from "./tmp.mjs";

// Second look at every function for two mistakes: a check that says "fine" when it had nothing to look at, and a state left behind.
const bin = path.resolve("bin/site-kit.mjs");
const project = (files) => {
  const dir = tmp("fifth-");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof body === "string" ? body : JSON.stringify(body, null, 2));
  }
  return dir;
};
const cli = (cwd, args, env = {}) => new Promise((resolve) => execFile(process.execPath, [bin, ...args], { cwd, env: { ...process.env, ...env } }, (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout, stderr })));
const PLAN = { releaseEvery: 7, releases: [{ n: 1, liveOn: "2026-12-01" }], pages: [{ path: "/", release: 1 }, { path: "/a/", release: 2, names: ["Alpha tool"] }] };
const HELD = "src/lib/seo/held.json";
const messages = (dir) => runPlanChecks(dir).problems.map((p) => p.message).join("\n");
const adopted = (plan) => ({ "docs/releases.json": plan, [HELD]: `${JSON.stringify({ held: ["/a/"], liveOn: {} }, null, 2)}\n` });

describe("a plan that says nothing is not a plan", () => {
  it("fails an adopted plan with no pages, or with pages that isn't a list", () => {
    expect(messages(project(adopted({ ...PLAN, pages: [] })))).toMatch(/pages is required/);
    expect(messages(project(adopted({ ...PLAN, pages: "oops" })))).toMatch(/pages is required/);
  });

  it("fails a liveFrom that isn't a list, and a list that names no address", () => {
    expect(messages(project(adopted({ ...PLAN, liveFrom: "docs/research/url-lock.json" })))).toMatch(/liveFrom must be a list of files/);
    const empty = project({ ...adopted({ ...PLAN, liveFrom: ["lock.json"] }), "lock.json": { kepe: [{ path: "/x/" }] } });
    expect(messages(empty)).toMatch(/lock\.json names no address/);
  });
});

describe("a plan file named by an environment variable", () => {
  it("is ignored without a live batches lock that names its folder, so a variable left in a shell can't swap the plan", () => {
    const dir = project(adopted(PLAN));
    const other = path.join(project({ "releases.json": { ...PLAN, pages: [{ path: "/", release: 1 }] } }), "releases.json");
    const keep = { ...process.env };
    process.env.SITE_KIT_RELEASE_PLAN = other;
    try {
      expect(readReleasePlan(dir).pages).toHaveLength(2);
      process.env.SITE_KIT_BATCHES = "1";
      expect(readReleasePlan(dir).pages).toHaveLength(2);
    } finally {
      for (const k of ["SITE_KIT_BATCHES", "SITE_KIT_RELEASE_PLAN"]) if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k];
    }
  });
});

describe("held.json is written whole or not at all", () => {
  it("leaves the old file and no temp file behind when the plan is refused", () => {
    const dir = project(adopted(PLAN));
    const moved = { ...PLAN, pages: [{ path: "/", release: 1 }, { path: "/a/", release: 1 }] };
    expect(() => writeHeldFile(dir, { source: "releases", ...moved })).toThrow(/was held and no longer is/);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).held).toEqual(["/a/"]);
    expect(readdirSync(path.join(dir, "src/lib/seo"))).toEqual(["held.json"]);
  });
});

describe("site-kit held and --dist reject what they don't understand", () => {
  it("fails on an unknown flag instead of ignoring it", async () => {
    const dir = project(adopted(PLAN));
    const result = await cli(dir, ["held", "--incude"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/Unknown option --incude/);
  });
  it("fails on --dist with no folder", () => {
    expect(() => distFor(["http://x", "--dist"])).toThrow(/--dist needs a folder/);
  });
});

describe("batches with no plan", () => {
  it("fails instead of saying no release is waiting", async () => {
    await expect(runBatches(project({}), { build: "node -e 0", serve: "node -e 0" })).rejects.toThrow(/no release plan/i);
  });
});

describe("an audit that crawled nothing", () => {
  let server;
  let base;
  beforeAll(async () => {
    server = createServer((_q, res) => res.writeHead(500).end("down"));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => server.close());

  it("fails a held-page check that found no page to look at", async () => {
    const root = project(adopted(PLAN));
    const { problems } = await runAudit(base, { root, dist: path.join(root, "dist") });
    expect(problems.some((p) => p.rule === "plan/held-page-leak" && /no page was crawled/i.test(p.message))).toBe(true);
  });

  it("reports an unreadable file (a broken link in the build folder) instead of crashing", async () => {
    const root = project(adopted(PLAN));
    const dist = path.join(root, "dist");
    mkdirSync(dist, { recursive: true });
    // A junction, because Windows lets only an administrator make a symbolic link. Other systems ignore the word.
    symlinkSync(path.join(dist, "missing.txt"), path.join(dist, "broken.txt"), "junction");
    const { problems } = await runAudit(base, { root, dist });
    expect(existsSync(dist)).toBe(true);
    expect(problems.some((p) => p.rule === "plan/held-file-unread" && p.url === "broken.txt") || problems.some((p) => p.rule === "plan/held-page-leak")).toBe(true);
  });
});
