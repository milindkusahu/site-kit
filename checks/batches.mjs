// site-kit batches: for every later release in turn, build the site as it will be on that day and check it, so a
// hard-coded page count or a wrong order shows up while someone is there. Per batch: build, audit, unit tests.
// Browser tests stay for the batch that ships next.
//
// Every state is built in a temporary copy of the project, never in the project: its dist, its held.json and its plan
// are not touched, so nothing that stops the run (Ctrl+C, a kill, a crash) can leave a simulated build or an invented date behind.
// One run at a time per project, through a lock that a dead run doesn't hold.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, realpathSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { runAudit } from "./audit/index.mjs";
import { readReleasePlan, writeHeldFile } from "./plan/held-files.mjs";
import { heldPaths } from "./plan/held.mjs";
import { arr, isDate } from "./plan/util.mjs";

const addDays = (date, days) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * The states the site passes through: one per release that isn't live yet, with it and every release before it live,
 * and every release that is really live staying live. A site whose release 1 isn't live yet is checked as if it went live today.
 */
export function batchStates(plan) {
  const every = Number.isInteger(plan?.releaseEvery) ? plan.releaseEvery : 7;
  const real = new Map(arr(plan?.releases).filter((r) => isDate(r.liveOn)).map((r) => [r.n, r.liveOn]));
  const pending = [...new Set(arr(plan?.pages).map((p) => p.release).filter((n) => Number.isInteger(n) && n > 1 && !real.has(n)))].sort((a, b) => a - b);
  const first = real.get(1) ?? new Date().toISOString().slice(0, 10);
  return pending.map((n) => {
    const liveOn = new Map(real).set(1, first);
    for (let m = 2; m <= n; m += 1) if (!liveOn.has(m)) liveOn.set(m, addDays(liveOn.get(m - 1) ?? first, every));
    const state = { ...plan, releases: [...liveOn].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ n: k, liveOn: v })) };
    return { n, plan: state, held: [...heldPaths(state)].sort() };
  });
}

// ---- processes -------------------------------------------------------------------------------------------------

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Stops a started command and everything it started: a process group on POSIX, taskkill /T on Windows. */
function stopTree(child) {
  if (child.pid === undefined) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else {
    try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
  }
}

function start(command, { cwd, env }) {
  return spawn(command, { cwd, env, shell: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
}

/** Runs a command to its end. Resolves { status, tail } and never rejects. */
function exec(command, { cwd, env }, run) {
  return new Promise((resolve) => {
    const child = start(command, { cwd, env });
    run.children.add(child);
    let tail = "";
    const keep = (chunk) => { tail = (tail + chunk).slice(-1500); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("close", (status) => {
      run.children.delete(child);
      resolve({ status, tail: tail.trim().split("\n").slice(-6).join(" | ") });
    });
  });
}

const freePort = () => new Promise((resolve) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

async function waitFor(base, child, seconds) {
  for (let i = 0; i < seconds * 4; i += 1) {
    if (child.exitCode !== null) throw new Error("the serve command exited before it answered");
    try {
      if ((await fetch(base)).status > 0) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the serve command didn't answer at ${base} in ${seconds} s`);
}

// ---- one run at a time ------------------------------------------------------------------------------------------

function lockFile(root) {
  return path.join(os.tmpdir(), `site-kit-batches-${createHash("sha1").update(path.resolve(root)).digest("hex").slice(0, 12)}.lock`);
}

/** Takes the project's lock. A lock whose run is dead (a kill, a crash) is taken over; a live one is an error. */
function takeLock(root) {
  const file = lockFile(root);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      writeFileSync(file, String(process.pid), { flag: "wx" });
      return file;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const pid = Number(readFileSync(file, "utf8"));
      if (alive(pid) && pid !== process.pid) throw new Error(`Another site-kit batches run (pid ${pid}) is working on this project. Wait for it to end; if it is gone, delete ${file}.`);
      rmSync(file, { force: true });
    }
  }
  throw new Error(`Couldn't take the lock ${file}.`);
}

// ---- the copy ---------------------------------------------------------------------------------------------------

// What a copy leaves out: build output, caches and things as big as the world (a Rust target folder). node_modules is linked, not copied.
const LEAVE_OUT = new Set(["node_modules", "dist", "dist-held", ".git", "target", "coverage", "test-results", ".next", ".astro", ".wrangler", ".turbo", ".cache", ".vercel"]);

function copyProject(root, to) {
  const top = (src) => path.relative(root, src).split(path.sep)[0];
  cpSync(root, to, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (src) => src === root || !LEAVE_OUT.has(top(src)) });
  if (existsSync(path.join(root, "node_modules"))) symlinkSync(realpathSync(path.join(root, "node_modules")), path.join(to, "node_modules"), "junction");
}

// ---- a state ----------------------------------------------------------------------------------------------------

function writePlanFile(tmp, state) {
  const { source, liveAddresses: _live, ...data } = state.plan;
  const file = path.join(tmp, source === "silo" ? "silo.json" : "releases.json");
  writeFileSync(file, JSON.stringify(data));
  return file;
}

const problem = (rule, n, message) => [{ rule, url: `release ${n}`, message }];

async function auditServed(ctx, state) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = start(ctx.options.serve.replaceAll("{port}", String(port)), { cwd: ctx.dir, env: ctx.env });
  ctx.run.children.add(server);
  try {
    await waitFor(base, server, ctx.options.waitSeconds ?? 60);
    const audit = await runAudit(base, { root: ctx.dir, releasePlan: state.plan, dist: path.join(ctx.dir, ctx.options.dist ?? "dist") });
    return audit.problems.map((p) => ({ ...p, message: `[release ${state.n}] ${p.message}` }));
  } finally {
    stopTree(server);
    ctx.run.children.delete(server);
  }
}

async function checkState(ctx, state) {
  rmSync(path.join(ctx.dir, ctx.options.dist ?? "dist"), { recursive: true, force: true });
  writeHeldFile(ctx.dir, state.plan, { shrink: false });
  const built = await exec(ctx.options.build, { cwd: ctx.dir, env: ctx.env }, ctx.run);
  if (built.status !== 0) return problem("batches/build", state.n, `${ctx.options.build} exited ${built.status}: ${built.tail}`);
  const problems = await auditServed(ctx, state);
  if (!ctx.options.test) return problems;
  const tested = await exec(ctx.options.test, { cwd: ctx.dir, env: ctx.env }, ctx.run);
  return tested.status === 0 ? problems : [...problems, ...problem("batches/test", state.n, `${ctx.options.test} exited ${tested.status}: ${tested.tail}`)];
}

// ---- the run ----------------------------------------------------------------------------------------------------

/**
 * options: { build, serve ("... {port}"), test?, dist?, only?, waitSeconds? }. The project itself is read, never written.
 * Whatever stops the run, the temporary copy is removed, the server and builds it started are killed and the lock is released
 * (SIGKILL can't be caught: it leaves the temp folder and possibly the server behind, but never the project in a bad state).
 */
export async function runBatches(root, options) {
  const plan = readReleasePlan(root, { file: undefined });
  if (!plan) throw new Error("There is no release plan (docs/silo.json or docs/releases.json), so there are no later releases to check.");
  const states = batchStates(plan).filter((s) => options.only === undefined || s.n === options.only);
  if (options.only !== undefined && states.length === 0) throw new Error(`Release ${options.only} isn't waiting (no page of it has a release with no liveOn).`);
  const lock = takeLock(root);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "site-kit-batches-"));
  const run = { children: new Set() };
  const cleanup = () => {
    for (const child of run.children) stopTree(child);
    rmSync(tmp, { recursive: true, force: true });
    rmSync(lock, { force: true });
  };
  const onSignal = (signal, code) => () => {
    cleanup();
    setTimeout(() => process.exit(code), 300);
    process.removeListener(signal, handlers[signal]);
  };
  const handlers = { SIGINT: onSignal("SIGINT", 130), SIGTERM: onSignal("SIGTERM", 143), SIGHUP: onSignal("SIGHUP", 129) };
  for (const [signal, handler] of Object.entries(handlers)) process.on(signal, handler);
  process.on("exit", cleanup);
  try {
    return await checkStates({ root, tmp, run, options }, states);
  } finally {
    for (const [signal, handler] of Object.entries(handlers)) process.removeListener(signal, handler);
    process.removeListener("exit", cleanup);
    cleanup();
  }
}

async function checkStates({ root, tmp, run, options }, states) {
  const dir = path.join(tmp, "project");
  if (states.length > 0) copyProject(root, dir);
  const results = [];
  for (const state of states) {
    const env = { ...process.env, SITE_KIT_HELD: "", SITE_KIT_BATCHES: "1", SITE_KIT_RELEASE_PLAN: writePlanFile(tmp, state) };
    results.push({ n: state.n, held: state.held.length, problems: await checkState({ dir, env, run, options }, state) });
  }
  return results;
}
