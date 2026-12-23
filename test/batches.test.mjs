import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { batchStates, runBatches } from "../checks/batches.mjs";
import { HELD_FILE, readReleasePlan } from "../checks/plan/held-files.mjs";
import { tmp } from "./tmp.mjs";

const bin = path.resolve("bin/site-kit.mjs");
const plan = {
  releaseEvery: 7,
  releases: [{ n: 1, liveOn: "2026-12-22" }],
  pages: [{ path: "/", release: 1 }, { path: "/p2/", release: 2, names: ["Page two"] }, { path: "/p3/", release: 3, names: ["Page three"] }, { path: "/p3b/", release: 3, names: ["Page three b"] }],
};

describe("batchStates: the site as it is on each later release's day", () => {
  it("makes one state per release not live yet, with every release before it live", () => {
    const states = batchStates(plan);
    expect(states.map((s) => s.n)).toEqual([2, 3]);
    expect(states[0].held).toEqual(["/p3/", "/p3b/"]);
    expect(states[1].held).toEqual([]);
    expect(states[1].plan.releases).toEqual([{ n: 1, liveOn: "2026-12-22" }, { n: 2, liveOn: "2026-12-29" }, { n: 3, liveOn: "2027-01-05" }]);
  });

  it("skips a live release, and checks a site whose release 1 isn't live yet as if it were", () => {
    expect(batchStates({ ...plan, releases: [...plan.releases, { n: 2, liveOn: "2026-12-29" }] }).map((s) => s.n)).toEqual([3]);
    const prelaunch = batchStates({ ...plan, releases: [] });
    expect(prelaunch.map((s) => s.n)).toEqual([2, 3]);
    expect(prelaunch[0].held).toEqual(["/p3/", "/p3b/"]);
    expect(batchStates(null)).toEqual([]);
  });
});

describe("the release plan reader takes the release data from a path", () => {
  it("reads another file for the release data, and keeps liveFrom lists from root", () => {
    const root = tmp("reader-");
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

// A stand-in site. Its "build" logs where it ran and the held list it was given into BATCH_LOG, and writes a dist of its own;
// its "server" serves every page of the plan that isn't held, plus /p3/ always (a hard-coded page), and records its pid.
function site({ slowBuild = false } = {}) {
  const root = tmp("batches-site-");
  const out = tmp("batches-out-");
  mkdirSync(path.join(root, "docs"), { recursive: true });
  mkdirSync(path.join(root, "dist"), { recursive: true });
  mkdirSync(path.join(root, "target"), { recursive: true });
  mkdirSync(path.join(root, "node_modules", "pkg"), { recursive: true });
  writeFileSync(path.join(root, "node_modules", "pkg", "index.js"), "module.exports = 1;");
  writeFileSync(path.join(root, "target", "huge.bin"), "not copied");
  writeFileSync(path.join(root, ".env"), "SECRET_X=abc\n");
  writeFileSync(path.join(root, ".env.production"), "# a comment\nPUBLIC_GTM_ID=\"GTM-TEST\"\n");
  writeFileSync(path.join(root, "dist", "real.html"), "the real build");
  mkdirSync(path.join(root, "src", "lib", "seo"), { recursive: true });
  writeFileSync(path.join(root, HELD_FILE), `${JSON.stringify({ held: ["/p2/", "/p3/", "/p3b/"], liveOn: {} }, null, 2)}\n`);
  writeFileSync(path.join(root, "docs", "releases.json"), JSON.stringify(plan));
  writeFileSync(path.join(root, "build.mjs"), `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
${slowBuild ? 'await new Promise((r) => setTimeout(r, 3000));\n' : ""}appendFileSync(process.env.BATCH_LOG, JSON.stringify({ cwd: process.cwd(), held: JSON.parse(readFileSync("${HELD_FILE}", "utf8")).held, target: existsSync("target"), pkg: existsSync("node_modules/pkg/index.js"), dotenv: existsSync(".env") || existsSync(".env.production"), secret: process.env.SECRET_X ?? null, heldEnv: process.env.SITE_KIT_HELD ?? null }) + "\\n");
if (process.env.BATCH_WRITE_PKG) writeFileSync("node_modules/pkg/index.js", "changed by the build");
if (process.env.BATCH_REAL_DIST) writeFileSync(process.env.BATCH_REAL_DIST + "/oops.html", "written by absolute path");
mkdirSync("dist", { recursive: true });
writeFileSync("dist/simulated.html", "held pages are in here");
writeFileSync("dist/index.html", "x");
`);
  writeFileSync(path.join(root, "serve.mjs"), `import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
const page = (t) => '<!doctype html><html lang="en"><head><title>' + t + '</title></head><body><main><h1>' + t + '</h1></main></body></html>';
createServer((req, res) => {
  const held = JSON.parse(readFileSync("${HELD_FILE}", "utf8")).held;
  const served = ["/", "/p2/", "/p3b/", "/p3/"].filter((p) => p === "/p3/" || !held.includes(p));
  if (req.url === "/sitemap.xml") return res.writeHead(200, { "content-type": "application/xml" }).end("<urlset>" + served.map((p) => "<url><loc>http://127.0.0.1:" + process.argv[2] + p + "</loc></url>").join("") + "</urlset>");
  if (served.includes(req.url)) return res.writeHead(200, { "content-type": "text/html" }).end(page(req.url));
  res.writeHead(404, { "content-type": "text/html" }).end(page("Not found"));
}).listen(Number(process.argv[2]), "127.0.0.1", () => writeFileSync(process.env.BATCH_PID, String(process.pid)));
`);
  return { root, log: path.join(out, "build.log"), pid: path.join(out, "server.pid"), env: { BATCH_LOG: path.join(out, "build.log"), BATCH_PID: path.join(out, "server.pid") } };
}
const options = (s, extra = {}) => ({ build: "node build.mjs", serve: "node serve.mjs {port}", ...extra });
const withEnv = async (env, fn) => {
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
};
const dist = (root) => (existsSync(path.join(root, "dist")) ? readdirSync(path.join(root, "dist")).sort() : null);
const gone = async (pid) => {
  for (let i = 0; i < 40 && alive(pid); i += 1) await new Promise((r) => setTimeout(r, 100));
  return !alive(pid);
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const lockOf = (root) => path.join(os.tmpdir(), `site-kit-batches-${createHash("sha1").update(realpathSync(root)).digest("hex").slice(0, 12)}.lock`);
const lines = (file) => readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));

describe("site-kit batches builds in a copy and never touches the project", () => {
  it("audits each release, finds the leak on the day it would ship, and leaves dist and held.json as they were", async () => {
    const s = site();
    const heldBefore = readFileSync(path.join(s.root, HELD_FILE), "utf8");
    const results = await withEnv(s.env, () => runBatches(s.root, options(s, { test: 'node -e "0"' })));
    expect(results.map((r) => r.n)).toEqual([2, 3]);
    const log = lines(s.log);
    expect(log.map((l) => l.held)).toEqual([["/p3/", "/p3b/"], []]);
    expect(log.every((l) => l.cwd !== s.root && !l.cwd.startsWith(`${s.root}${path.sep}`))).toBe(true);
    expect(log.every((l) => l.target === false && l.pkg === true)).toBe(true); // a copy without target/, with node_modules linked
    const leaks = (r) => r.problems.filter((p) => p.rule === "plan/held-page-leak");
    expect(leaks(results[0]).length).toBeGreaterThan(0);
    expect(leaks(results[1])).toEqual([]);
    expect(dist(s.root)).toEqual(["real.html"]);
    expect(readFileSync(path.join(s.root, HELD_FILE), "utf8")).toBe(heldBefore);
    expect(existsSync(path.join(s.root, "build.log"))).toBe(false);
  }, 60_000);

  it("gives a build that runs `site-kit held` the simulated state, not the real plan", async () => {
    const s = site();
    await withEnv(s.env, () => runBatches(s.root, options(s, { build: `node ${bin} held && node build.mjs` })));
    expect(lines(s.log).map((l) => l.held)).toEqual([["/p3/", "/p3b/"], []]);
  }, 60_000);

  it("stops the server it started, and leaves no dist in a project that had none", async () => {
    const s = site();
    await withEnv(s.env, () => runBatches(s.root, options(s)));
    expect(await gone(Number(readFileSync(s.pid, "utf8")))).toBe(true);
    const bare = site();
    rmSync(path.join(bare.root, "dist"), { recursive: true });
    await withEnv(bare.env, () => runBatches(bare.root, options(bare)));
    expect(dist(bare.root)).toBeNull();
  }, 60_000);

  it("reports a failing build or unit test as a problem of that batch", async () => {
    const s = site();
    const bad = await withEnv(s.env, () => runBatches(s.root, options(s, { build: 'node -e "process.exit(3)"', only: 2 })));
    expect(bad[0].problems[0].rule).toBe("batches/build");
    const failed = await withEnv(s.env, () => runBatches(s.root, options(s, { test: 'node -e "process.exit(1)"', only: 3 })));
    expect(failed[0].problems.some((p) => p.rule === "batches/test")).toBe(true);
    expect(dist(s.root)).toEqual(["real.html"]);
  }, 60_000);

  it("fails a --only for a release that isn't waiting", async () => {
    const s = site();
    await expect(runBatches(s.root, options(s, { only: 9 }))).rejects.toThrow(/Release 9 isn't waiting/);
  });
});

describe("the copy is its own project", () => {
  it("has its own node_modules: a build that writes into it leaves the real one alone", async () => {
    const s = site();
    await withEnv({ ...s.env, BATCH_WRITE_PKG: "1" }, () => runBatches(s.root, options(s)));
    expect(readFileSync(path.join(s.root, "node_modules", "pkg", "index.js"), "utf8")).toBe("module.exports = 1;");
  }, 60_000);

  it("copies no .env file, and gives the build its values through the environment", async () => {
    const s = site();
    await withEnv(s.env, () => runBatches(s.root, options(s)));
    const log = lines(s.log);
    expect(log.every((l) => l.dotenv === false && l.secret === "abc")).toBe(true);
  }, 60_000);

  it("clears SITE_KIT_HELD for its builds, whatever the shell had", async () => {
    const s = site();
    await withEnv({ ...s.env, SITE_KIT_HELD: "include" }, () => runBatches(s.root, options(s)));
    expect(lines(s.log).every((l) => l.heldEnv === "")).toBe(true);
  }, 60_000);

  it("fails loudly when a build writes into the real dist by an absolute path", async () => {
    const s = site();
    const results = await withEnv({ ...s.env, BATCH_REAL_DIST: path.join(s.root, "dist") }, () => runBatches(s.root, options(s, { only: 2 })));
    expect(results[0].problems.some((p) => p.rule === "batches/real-project-changed" && /oops\.html|dist/.test(p.message) && /build again before any deploy/i.test(p.message))).toBe(true);
  }, 60_000);
});

describe("a run that is killed", () => {
  const cli = (s, extra = {}) => spawn(process.execPath, [bin, "batches"], { cwd: s.root, stdio: "pipe", env: { ...process.env, ...s.env, ...extra } });
  const config = (s) => writeFileSync(path.join(s.root, "site-kit.config.json"), JSON.stringify({ batches: { build: "node build.mjs", serve: "node serve.mjs {port}" } }));
  const waitFor = async (file) => {
    for (let i = 0; i < 300 && !existsSync(file); i += 1) await new Promise((r) => setTimeout(r, 100));
    expect(existsSync(file)).toBe(true);
  };
  const exited = (child) => new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    it(`puts nothing right on ${signal}: the project was never touched, the server stops, the next run works`, async () => {
      const s = site();
      config(s);
      const child = cli(s);
      const done = exited(child);
      await waitFor(s.pid);
      const serverPid = Number(readFileSync(s.pid, "utf8"));
      child.kill(signal);
      await done;
      expect(await gone(serverPid)).toBe(true);
      expect(dist(s.root)).toEqual(["real.html"]);
      expect(readFileSync(path.join(s.root, HELD_FILE), "utf8")).toContain('"/p2/"');
      const again = cli(s);
      const result = await exited(again);
      expect(result.code).toBe(1); // the leak of release 2 is a finding, not a lock problem
    }, 60_000);
  }

  it("leaves the project untouched on SIGKILL, and the next run isn't blocked by the dead run's lock", async () => {
    const s = site();
    config(s);
    const child = cli(s);
    const done = exited(child);
    await waitFor(s.pid);
    const orphan = Number(readFileSync(s.pid, "utf8"));
    const lock = lockOf(s.root);
    const leftBehind = JSON.parse(readFileSync(lock, "utf8"));
    child.kill("SIGKILL");
    await done;
    expect(alive(orphan)).toBe(true); // SIGKILL can't be caught: the server and the copy are still there
    expect(existsSync(leftBehind.tmp)).toBe(true);
    expect(dist(s.root)).toEqual(["real.html"]);
    expect(readFileSync(path.join(s.root, HELD_FILE), "utf8")).toContain('"/p2/"');
    rmSync(s.pid, { force: true });
    const again = cli(s);
    let out = "";
    again.stdout.on("data", (d) => { out += d; });
    again.stderr.on("data", (d) => { out += d; });
    const result = await exited(again);
    expect(out).not.toMatch(/another/i);
    expect(result.code).toBe(1);
    expect(await gone(orphan)).toBe(true); // the next run stopped the dead run's server by the pid in its lock
    expect(existsSync(leftBehind.tmp)).toBe(false); // and removed its copy
  }, 60_000);

  it("refuses a second run at the same time, and leaves the real dist alone", async () => {
    const s = site({ slowBuild: true });
    config(s);
    const first = cli(s);
    const firstDone = exited(first);
    await new Promise((r) => setTimeout(r, 1200));
    const second = cli(s);
    let err = "";
    second.stderr.on("data", (d) => { err += d; });
    const result = await exited(second);
    expect(result.code).toBe(1);
    expect(err).toMatch(/another site-kit batches run/i);
    expect(dist(s.root)).toEqual(["real.html"]);
    await firstDone;
    expect(dist(s.root)).toEqual(["real.html"]);
  }, 90_000);
});
