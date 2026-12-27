import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";
import { cleanDeadRun, envValues, MARK_FILE, readLock } from "../checks/batches.mjs";
import { readReleasePlan } from "../checks/plan/held-files.mjs";
import { runPlanChecks } from "../checks/plan/index.mjs";
import { isAdopted } from "../checks/plan/util.mjs";
import { tmp } from "./tmp.mjs";

const bin = path.resolve("bin/site-kit.mjs");
const HELD = "src/lib/seo/held.json";
const project = (files) => {
  const dir = tmp("seventh-");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), typeof body === "string" ? body : JSON.stringify(body, null, 2));
  }
  return dir;
};
const cli = (cwd, args, env = {}) => new Promise((resolve) => execFile(process.execPath, [bin, ...args], { cwd, env: { ...process.env, ...env } }, (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout, stderr })));
const heldJson = (held = [], liveOn = {}) => `${JSON.stringify({ held, liveOn }, null, 2)}\n`;
const plan = (extra = {}) => ({ releaseEvery: 7, releases: [{ n: 1, liveOn: "2026-12-01" }], pages: [{ path: "/", release: 1 }, { path: "/a/", release: 2, names: ["Alpha tool"] }], ...extra });
const moved = () => plan({ pages: [{ path: "/", release: 1 }, { path: "/a/", release: 1 }] });
const git = (cwd, ...a) => spawnSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const gone = async (pid) => { for (let i = 0; i < 40 && alive(pid); i += 1) await new Promise((r) => setTimeout(r, 100)); return !alive(pid); };
const deadPid = () => spawnSync(process.execPath, ["-e", "0"]).pid;

// A copy as `site-kit batches` makes it: a direct child of the OS temp folder, with the mark it wrote.
const MARK = "0123456789abcdef0123456789abcdef";
const madeDirs = [];
const copy = (parent = os.tmpdir(), mark = MARK) => {
  const dir = mkdtempSync(path.join(parent, "site-kit-batches-"));
  madeDirs.push(dir);
  if (mark) writeFileSync(path.join(dir, MARK_FILE), mark);
  mkdirSync(path.join(dir, "project"));
  return dir;
};
const lockFor = (dir, extra = {}) => ({ pid: deadPid(), tmp: dir, mark: MARK, startedAt: Date.now() - 60_000, servers: [], ...extra });
const started = [];
const sleepIn = (cwd) => {
  const child = spawn("sleep", ["600"], { cwd, detached: true, stdio: "ignore" });
  started.push(child);
  return child;
};
afterEach(() => {
  for (const c of started.splice(0)) {
    try { process.kill(-c.pid, "SIGKILL"); } catch { c.kill("SIGKILL"); /* gone, or Windows, which has no process groups */ }
  }
  for (const d of madeDirs.splice(0)) spawnSync("rm", ["-rf", d]);
});
const quiet = () => { const lines = []; return { log: (m) => lines.push(m), lines }; };

describe("1: a dead run's lock stops only a process that is proved to be its own", () => {
  it("stops a server whose folder lies in the copy the lock names, and leaves one that doesn't alone, saying its pid", async () => {
    const dir = copy();
    const mine = sleepIn(path.join(dir, "project"));
    const stranger = sleepIn(os.tmpdir());
    await new Promise((r) => setTimeout(r, 400));
    const out = quiet();
    cleanDeadRun(lockFor(dir, { servers: [mine.pid, stranger.pid] }), out);
    expect(await gone(mine.pid)).toBe(true);
    expect(alive(stranger.pid)).toBe(true);
    expect(out.lines.join("\n")).toContain(`pid ${stranger.pid}`);
    expect(out.lines.join("\n")).toMatch(/left running/);
  });

  it("leaves a process that started before the dead run, though its folder is in the copy", async () => {
    const dir = copy();
    const older = sleepIn(path.join(dir, "project"));
    await new Promise((r) => setTimeout(r, 400));
    const out = quiet();
    cleanDeadRun(lockFor(dir, { startedAt: Date.now() + 3_600_000, servers: [older.pid] }), out);
    expect(alive(older.pid)).toBe(true);
    expect(out.lines.join("\n")).toContain(`pid ${older.pid}`);
  });

  // On Linux, ps counts a start from a boot time that is cut to the second, and cuts the result to the second again: up to 2 s early.
  // Measured on GitHub's runners (2026-12-26): up to 1871 ms before the real start, and a 1500 ms allowance left the run's own server running.
  it("stops its own server when ps reports the start up to 2 s early, as ps on Linux does, and still leaves one that is older than that", async () => {
    const reportedStart = (pid) => new Date(spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim()).getTime();
    // A run that began this long after the start ps reports for its server.
    const lockAfter = (dir, proc, ms) => lockFor(dir, { startedAt: reportedStart(proc.pid) + ms, servers: [proc.pid] });
    const [first, second] = [copy(), copy()];
    const own = sleepIn(path.join(first, "project"));
    const older = sleepIn(path.join(second, "project"));
    await new Promise((r) => setTimeout(r, 400));
    const out = quiet();
    cleanDeadRun(lockAfter(first, own, 1871), out);
    expect(out.lines).toEqual([]);
    expect(await gone(own.pid)).toBe(true);
    cleanDeadRun(lockAfter(second, older, 2100), out);
    expect(alive(older.pid)).toBe(true);
    expect(out.lines.join("\n")).toContain(`pid ${older.pid}`);
  });

  it("leaves everything alone when the lock names no valid copy (no mark, or a mark that doesn't match)", async () => {
    const dir = copy();
    const proc = sleepIn(path.join(dir, "project"));
    await new Promise((r) => setTimeout(r, 400));
    const out = quiet();
    cleanDeadRun(lockFor(dir, { mark: undefined, servers: [proc.pid] }), out);
    cleanDeadRun(lockFor(dir, { mark: "ffffffffffffffffffffffffffffffff", servers: [proc.pid] }), out);
    expect(alive(proc.pid)).toBe(true);
    expect(existsSync(dir)).toBe(true);
  });

  it("leaves a process whose folder only starts with the copy's name, and one that only names a file in the copy", async () => {
    const dir = copy();
    const twin = `${dir}-twin`;
    mkdirSync(twin);
    madeDirs.push(twin);
    const beside = sleepIn(twin);
    const reader = spawn("tail", ["-f", path.join(realpathSync(dir), MARK_FILE)], { cwd: os.tmpdir(), detached: true, stdio: "ignore" });
    started.push(reader);
    await new Promise((r) => setTimeout(r, 400));
    const out = quiet();
    cleanDeadRun(lockFor(dir, { servers: [beside.pid, reader.pid] }), out);
    await new Promise((r) => setTimeout(r, 300));
    expect([alive(beside.pid), alive(reader.pid)]).toEqual([true, true]);
    expect(out.lines.join("\n")).toContain(`pid ${beside.pid}`);
    expect(out.lines.join("\n")).toContain(`pid ${reader.pid}`);
  });

  it("never kills from an old lock on Windows: it prints the pid", async () => {
    const dir = copy();
    const proc = sleepIn(path.join(dir, "project"));
    await new Promise((r) => setTimeout(r, 400));
    const out = quiet();
    cleanDeadRun(lockFor(dir, { servers: [proc.pid] }), { ...out, platform: "win32" });
    expect(alive(proc.pid)).toBe(true);
    expect(out.lines.join("\n")).toContain(`pid ${proc.pid}`);
  });

  it("says so about a pid it can't read (a process that is gone) and still removes the copy", () => {
    const dir = copy();
    const out = quiet();
    const gonePid = deadPid();
    cleanDeadRun(lockFor(dir, { servers: [gonePid] }), out);
    expect(out.lines.join("\n")).toContain(`pid ${gonePid}`);
    expect(existsSync(dir)).toBe(false);
  });
});

describe("2: only a copy this command made is deleted", () => {
  it("deletes a direct child of the temp folder that holds the mark the lock names", () => {
    const dir = copy();
    cleanDeadRun(lockFor(dir), quiet());
    expect(existsSync(dir)).toBe(false);
  });

  it("deletes nothing outside the temp folder's direct children", () => {
    const parent = tmp("outer-");
    const inner = copy(parent);
    cleanDeadRun(lockFor(inner), quiet());
    expect(existsSync(inner)).toBe(true);
    const elsewhere = project({ [MARK_FILE]: MARK, "keep.txt": "x" });
    cleanDeadRun(lockFor(elsewhere), quiet());
    expect(existsSync(path.join(elsewhere, "keep.txt"))).toBe(true);
  });

  it("deletes nothing through a link, and keeps the folder the link points to", () => {
    const target = copy();
    const link = path.join(os.tmpdir(), `site-kit-batches-link-${process.pid}`);
    // A junction, because Windows lets only an administrator make a symbolic link. Other systems ignore the word.
    symlinkSync(target, link, "junction");
    madeDirs.push(link);
    cleanDeadRun(lockFor(link), quiet());
    expect(existsSync(path.join(target, MARK_FILE))).toBe(true);
  });

  it("deletes nothing when the mark is missing, doesn't match, or the lock is half written", () => {
    const noMark = copy(os.tmpdir(), "");
    cleanDeadRun(lockFor(noMark), quiet());
    expect(existsSync(noMark)).toBe(true);
    const wrong = copy(os.tmpdir(), "a-different-mark-0123456789abcdef");
    cleanDeadRun(lockFor(wrong), quiet());
    expect(existsSync(wrong)).toBe(true);
    const lockFile = path.join(project({ "x.lock": '{"pid": 12, "tmp": "' }), "x.lock");
    const dir = copy();
    cleanDeadRun(readLock(lockFile), quiet());
    expect(existsSync(dir)).toBe(true);
  });
});

describe("a batch plan file outside the run's copy is not accepted", () => {
  it("is ignored when the lock is alive and names a copy, but the plan file lies elsewhere", () => {
    const dir = copy();
    const lockPath = path.join(project({}), "run.lock");
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, tmp: dir, mark: MARK, servers: [] }));
    const stray = path.join(project({ "releases.json": plan({ pages: [{ path: "/", release: 1 }] }) }), "releases.json");
    const site = project({ "docs/releases.json": plan() });
    const keep = { ...process.env };
    Object.assign(process.env, { SITE_KIT_BATCHES: "1", SITE_KIT_RELEASE_PLAN: stray, SITE_KIT_BATCHES_LOCK: lockPath });
    try {
      expect(readReleasePlan(site).pages).toHaveLength(2);
      process.env.SITE_KIT_RELEASE_PLAN = path.join(dir, "..", path.basename(path.dirname(stray)), "releases.json");
      expect(readReleasePlan(site).pages).toHaveLength(2); // a path that climbs out of the copy
    } finally {
      for (const k of ["SITE_KIT_BATCHES", "SITE_KIT_RELEASE_PLAN", "SITE_KIT_BATCHES_LOCK"]) if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k];
    }
  });
});

describe("3: a shrunk held list can't be written when the old one can't be found", () => {
  const adopted = (p) => ({ "docs/releases.json": p, "package.json": { dependencies: { astro: "^7" } } });

  it("stops and names --rebuild when held.json is missing and there is no git", async () => {
    const result = await cli(project(adopted(plan())), ["held"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/site-kit held --rebuild/);
  });

  it("stops when git exists but never had held.json", async () => {
    const dir = project(adopted(plan()));
    git(dir, "init", "-q"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "x");
    const result = await cli(dir, ["held"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/site-kit held --rebuild/);
  });

  it("finds the last committed held.json in the history, though a later commit deleted it", async () => {
    const dir = project({ ...adopted(moved()), [HELD]: heldJson(["/a/"]) });
    git(dir, "init", "-q"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "with held");
    git(dir, "rm", "-q", HELD); git(dir, "commit", "-qm", "delete it");
    const result = await cli(dir, ["held"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/\/a\/ was held and no longer is/);
  });

  it("finds it when the site is a subfolder of its repository", async () => {
    const repo = project({ "sub/docs/releases.json": moved(), "sub/package.json": { dependencies: { astro: "^7" } }, [`sub/${HELD}`]: heldJson(["/a/"]) });
    git(repo, "init", "-q"); git(repo, "add", "-A"); git(repo, "commit", "-qm", "x");
    spawnSync("rm", [path.join(repo, "sub", HELD)]);
    const result = await cli(path.join(repo, "sub"), ["held"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/\/a\/ was held and no longer is/);
  });

  it("lets --rebuild make it for a first adoption", async () => {
    const dir = project(adopted(plan()));
    expect((await cli(dir, ["held", "--rebuild"])).code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, HELD), "utf8")).held).toEqual(["/a/"]);
  });

  it("says there is no release plan, and claims no held.json, on a site that has neither", async () => {
    const result = await cli(project({ "package.json": { name: "x" } }), ["held"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/no release plan.*releases init/);
    expect(result.stderr).not.toMatch(/The site has src\/lib\/seo\/held\.json/);
  });

  it("fails `site-kit plan` when held.json is git-ignored", () => {
    const dir = project({ ...adopted(plan()), [HELD]: heldJson(["/a/"]), ".gitignore": "src/lib/seo/held.json\n" });
    git(dir, "init", "-q");
    expect(runPlanChecks(dir).problems.map((p) => p.message).join("\n")).toMatch(/held\.json is git-ignored/);
  });
});

describe("4: --rebuild is for a person at a keyboard", () => {
  it("fails plan for a package.json script that runs it", () => {
    const dir = project({ "package.json": { scripts: { build: "site-kit held --rebuild && astro build" } }, "docs/releases.json": plan(), [HELD]: heldJson(["/a/"]) });
    expect(runPlanChecks(dir).problems.map((p) => p.message).join("\n")).toMatch(/held --rebuild.*never in a script/);
  });

  it("refuses to run when CI is set", async () => {
    const dir = project({ "docs/releases.json": plan(), [HELD]: heldJson(["/a/"]) });
    const result = await cli(dir, ["held", "--rebuild"], { CI: "true" });
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/CI is set/);
    expect((await cli(dir, ["held", "--rebuild"], { CI: "" })).code).toBe(0);
  });
});

describe("5: .env values are read as the build reads them", () => {
  const ENV = 'A=1 # comment\nB="x y" # c\nC=$A-x\nD="line1\nline2"\nE=\'single # kept\'\nF=\\$literal\nG=${A}y\nH=${NOPE_PLEASE:-dflt}\n';
  const WANT = { A: "1", B: "x y", C: "1-x", D: "line1\nline2", E: "single # kept", F: "$literal", G: "1y", H: "dflt" };
  const pick = (all) => Object.fromEntries(Object.keys(WANT).map((k) => [k, all[k]]));

  it("reads them like Node's parser with expansion when the site has no Vite", () => {
    expect(pick(envValues(project({ ".env": ENV })))).toEqual(WANT);
  });

  it("reads them through the site's own Vite loadEnv when it has one, with the same result", () => {
    const dir = project({ ".env": ENV, "package.json": { dependencies: { vite: "*" } } });
    mkdirSync(path.join(dir, "node_modules"));
    symlinkSync(realpathSync("node_modules/vite"), path.join(dir, "node_modules", "vite"), "junction");
    expect(pick(envValues(dir))).toEqual(WANT);
  });

  it("asks the site's own Vite when there is one, not the kit's reading of the files", () => {
    const dir = project({
      ".env": "A=from the file\n",
      "package.json": {},
      "node_modules/vite/package.json": { name: "vite", main: "index.js" },
      "node_modules/vite/index.js": "exports.loadEnv = (mode, root, prefix) => ({ A: [mode, root === process.env.WANT_ROOT, prefix].join('|') });",
    });
    process.env.WANT_ROOT = dir;
    try {
      expect(envValues(dir)).toEqual({ A: "production|true|" });
    } finally {
      delete process.env.WANT_ROOT;
    }
  });

  it("lets a later file override an earlier one", () => {
    const dir = project({ ".env": "K=base\nL=base\n", ".env.production": "K=prod\n", ".env.production.local": "L=local\n" });
    const env = envValues(dir);
    expect([env.K, env.L]).toEqual(["prod", "local"]);
  });
});

describe("6: what counts as adoption", () => {
  const silo = { pages: [{ path: "/", type: "home", release: 1 }], releases: [{ n: 1, liveOn: "2026-12-01" }] };

  it("is not a Markdown file, a comment or a string that only mentions held.json", () => {
    const dir = project({ "docs/silo.json": silo, "README.md": "We use src/lib/seo/held.json and applyHeld.", "src/notes.ts": '// import held from "./held.json"; applyHeld(pages)\n/* applyHeld(x) */\nexport const s = "see held.json";\n', "src/page.astro": "<!-- applyHeld(a) -->\n<p>held.json</p>" });
    expect(isAdopted(dir)).toBe(false);
  });

  it("is a file that only passes the kit's held helpers on", () => {
    expect(isAdopted(project({ "docs/silo.json": silo, "lib/held.ts": 'export { applyHeld } from "@milindkusahu/site-kit/seo/held";\n' }))).toBe(true);
    expect(isAdopted(project({ "docs/silo.json": silo, "lib/held.ts": 'export * from "@milindkusahu/site-kit/seo/held";\n' }))).toBe(true);
    expect(isAdopted(project({ "docs/silo.json": silo, "lib/other.ts": 'export { a } from "./seo/other";\nexport const b = 1;\n' }))).toBe(false);
  });

  it("is not code kept in docs, research or public", () => {
    for (const folder of ["docs", "research", "public"]) {
      expect(isAdopted(project({ "docs/silo.json": silo, [`${folder}/example.ts`]: "export const live = applyHeld(pages, held);\n" }))).toBe(false);
    }
  });

  it("is an import or a call in code, also outside src/", () => {
    expect(isAdopted(project({ "docs/silo.json": silo, "src/p.ts": 'import held from "./seo/held.json";\n' }))).toBe(true);
    expect(isAdopted(project({ "docs/silo.json": silo, "lib/pages.ts": "export const pages = applyHeld(all, held, 'live');\n" }))).toBe(true);
    expect(isAdopted(project({ "docs/silo.json": silo, "astro.config.mjs": 'import held from "./src/lib/seo/held.json" with { type: "json" };\n' }))).toBe(true);
    expect(isAdopted(project({ "docs/silo.json": silo, "src/x.js": 'const h = require("./held.json");\n' }))).toBe(true);
  });
});

describe("7: a slug in a JavaScript route list or search index", () => {
  const LONG = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
  const page = (t) => `<!doctype html><html lang="en"><head><title>${t}</title></head><body><main data-page-type="explainer"><h1>${t}</h1><p>${LONG}</p><a href="/">h</a><a href="/contact/">c</a></main></body></html>`;
  let server;
  let base;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/sitemap.xml") return res.writeHead(200, { "content-type": "application/xml" }).end(`<urlset><url><loc>${base}/</loc></url><url><loc>${base}/contact/</loc></url></urlset>`);
      return ["/", "/contact/"].includes(req.url) ? res.writeHead(200, { "content-type": "text/html" }).end(page(req.url)) : res.writeHead(404, { "content-type": "text/html" }).end("<html><body><main>no</main></body></html>");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => server.close());
  const run = async (files) => {
    const root = project({ "docs/releases.json": plan({ pages: [{ path: "/", release: 1 }, { path: "/contact/", release: 1 }, ...["community", "guide", "about", "color"].map((w) => ({ path: `/${w}/`, release: 2, names: [`The ${w} tool kit`] }))] }), [HELD]: heldJson(["/community/", "/guide/", "/about/", "/color/"]) });
    const dist = project({ "index.html": "x", "contact/index.html": "x", ...files });
    return (await runAudit(base, { root, dist })).problems.filter((p) => p.rule === "plan/held-page-leak").map((p) => p.url);
  };

  it("finds a held slug beside live pages' slugs in an array or object of addresses", async () => {
    const found = await run({ "assets/routes.js": 'export const ROUTES = ["", "contact", "community"];', "assets/index.js": 'const idx = {"contact": 1, "guide": 2};' });
    expect(found).toEqual(expect.arrayContaining(["assets/routes.js", "assets/index.js"]));
  });

  it("leaves common words in word lists and sentences alone", async () => {
    const found = await run({ "assets/app.js": 'const words = ["community", "guide", "about", "color"]; const t = "Our community of users"; render("guide");' });
    expect(found).toEqual([]);
  });
});
