// site-kit batches: for every later release in turn, build the site as it will be on that day and check it, so a
// hard-coded page count or a wrong order shows up while someone is there. Per batch: build, audit, unit tests.
// Browser tests stay for the batch that ships next.
//
// Every state is built in a temporary copy of the project, never in the project: its dist, its held.json and its plan
// are not touched, so nothing that stops the run (Ctrl+C, a kill, a crash) can leave a simulated build or an invented date behind.
// One run at a time per project, through a lock that a dead run doesn't hold.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, constants, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { runAudit } from "./audit/index.mjs";
import { HELD_FILE, readReleasePlan, writeHeldFile } from "./plan/held-files.mjs";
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
  return path.join(os.tmpdir(), `site-kit-batches-${createHash("sha1").update(realpathSync(root)).digest("hex").slice(0, 12)}.lock`);
}

export const MARK_FILE = ".site-kit-batches-mark";

export const readLock = (file) => {
  try {
    const data = JSON.parse(readFileSync(file, "utf8"));
    return typeof data === "number" ? { pid: data } : data;
  } catch {
    return { pid: Number.NaN };
  }
};

// A copy this command made: a real folder (not a link) that is a direct child of the OS temp folder, named like one,
// and holding the mark the lock names. A lock that is half written, edited or points anywhere else proves nothing.
function ownedCopy(lock) {
  if (typeof lock?.tmp !== "string" || typeof lock.mark !== "string" || lock.mark.length < 16) return null;
  try {
    const stat = lstatSync(lock.tmp);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
    const real = realpathSync(lock.tmp);
    if (path.dirname(real) !== realpathSync(os.tmpdir()) || !path.basename(real).startsWith("site-kit-batches-")) return null;
    return readFileSync(path.join(real, MARK_FILE), "utf8") === lock.mark ? real : null;
  } catch {
    return null;
  }
}

const readOut = (command, args) => {
  const run = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  return run.status === 0 ? run.stdout : null;
};

// The working folder of a process, or null when it can't be read (no /proc, no lsof, no permission, gone).
function cwdOf(pid, platform) {
  if (platform === "linux") {
    try { return readlinkSync(`/proc/${pid}/cwd`); } catch { return null; }
  }
  const out = readOut("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
  return out?.split("\n").find((l) => l.startsWith("n"))?.slice(1) ?? null;
}

// How early ps may report a start. It cuts the time to the second, and on Linux it counts from a boot time that is cut to the second
// too: under 2 s in all. With 1500 ms, a run's own server was left running on GitHub's Linux runners (ps said up to 1871 ms early).
const PS_EARLY_MS = 2000;

/** Whether a pid from a dead run's lock is that run's own: its folder lies in the copy, or its program does, and it started no earlier than the run. */
function provedOwn(pid, copy, lock, platform) {
  if (platform === "win32") return { ok: false, why: "Windows: a process isn't stopped from an old lock" };
  const cwd = cwdOf(pid, platform);
  const command = readOut("ps", ["-o", "command=", "-p", String(pid)]);
  const startText = readOut("ps", ["-o", "lstart=", "-p", String(pid)]);
  if (cwd === null && command === null) return { ok: false, why: "it can't be read (gone, or not permitted)" };
  const inside = (value) => typeof value === "string" && (value === copy || value.startsWith(`${copy}${path.sep}`));
  if (!inside(cwd) && !inside(command?.trim())) return { ok: false, why: "its folder and command aren't in the dead run's copy" };
  const startedAt = startText ? new Date(startText.trim()).getTime() : Number.NaN;
  if (!(startedAt >= Number(lock.startedAt) - PS_EARLY_MS)) return { ok: false, why: "it started before the dead run, or its start can't be read" };
  return { ok: true };
}

/**
 * What a dead run left: its servers, stopped only when each is proved to be the run's own (a pid can be reused by anything), and its copy,
 * removed only when it is the copy this command made. What can't be proved is left alone and named with its pid.
 */
export function cleanDeadRun(lock, { log = (m) => process.stderr.write(`${m}\n`), platform = process.platform } = {}) {
  const copy = ownedCopy(lock);
  for (const pid of lock?.servers ?? []) {
    const proof = copy ? provedOwn(pid, copy, lock, platform) : { ok: false, why: "the lock names no copy this command made" };
    if (proof.ok) stopTree({ pid });
    else log(`site-kit batches: left running pid ${pid} from a dead run (${proof.why}). Stop it yourself if it is yours.`);
  }
  if (copy) rmSync(copy, { recursive: true, force: true });
}

/** Takes the project's lock. The lock of a dead run (a kill, a crash) is taken over and its leftovers removed; a live one is an error. */
function takeLock(root) {
  const file = lockFile(root);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      writeFileSync(file, JSON.stringify({ pid: process.pid, tmp: null, servers: [] }), { flag: "wx" });
      return file;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const lock = readLock(file);
      if (alive(lock.pid) && lock.pid !== process.pid) throw new Error(`Another site-kit batches run (pid ${lock.pid}) is working on this project. Wait for it to end; if it is gone, delete ${file}.`);
      cleanDeadRun(lock);
      rmSync(file, { force: true });
    }
  }
  throw new Error(`Couldn't take the lock ${file}.`);
}

/** Records in the lock what this run has started, so a later run can clean up after it if it is killed. */
function recordInLock(file, change) {
  const lock = readLock(file);
  writeFileSync(file, JSON.stringify(change(lock)));
}

// ---- the copy ---------------------------------------------------------------------------------------------------

// What a copy leaves out: build output, caches, .env files (their values go through the environment) and things as big as the world
// (a Rust target folder). node_modules is cloned separately.
const LEAVE_OUT = new Set(["node_modules", "dist", "dist-held", ".git", "target", "coverage", "test-results", ".next", ".astro", ".wrangler", ".turbo", ".cache", ".vercel"]);
const leaveOut = (name) => LEAVE_OUT.has(name) || name.startsWith(".env");

/** The copy's own node_modules: a clone-on-write copy where the file system has it, else an install from the lockfile, else a plain copy. */
function giveNodeModules(root, to) {
  const from = path.join(root, "node_modules");
  if (!existsSync(from)) return;
  const clone = process.platform === "darwin" ? ["-cR"] : process.platform === "win32" ? null : ["-R", "--reflink=auto"];
  if (clone && spawnSync("cp", [...clone, from, path.join(to, "node_modules")], { stdio: "ignore" }).status === 0) return;
  rmSync(path.join(to, "node_modules"), { recursive: true, force: true });
  const lockfile = existsSync(path.join(root, "bun.lock")) || existsSync(path.join(root, "bun.lockb"));
  if (lockfile && spawnSync("bun", ["install", "--frozen-lockfile"], { cwd: to, stdio: "ignore", shell: process.platform === "win32" }).status === 0) return;
  cpSync(from, path.join(to, "node_modules"), { recursive: true, mode: constants.COPYFILE_FICLONE });
}

function copyProject(root, to) {
  const top = (src) => path.relative(root, src).split(path.sep)[0];
  cpSync(root, to, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (src) => src === root || !leaveOut(top(src)) });
  giveNodeModules(root, to);
}

const ENV_FILES = [".env", ".env.local", ".env.production", ".env.production.local"];

// `$NAME`, `${NAME}` and `${NAME:-default}` as dotenv-expand reads them (Vite's loader), `\$` a literal dollar.
function expand(value, known) {
  return value.replace(/\\\$|\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (all, braced, fallback, bare) => {
    if (all === "\\$") return "$";
    const found = known[braced ?? bare] ?? process.env[braced ?? bare];
    return found ? found : (fallback ?? "");
  });
}

/** Node's parser (comments, quotes, multi-line values) plus expansion, for a site that has no Vite. Later files override earlier ones. */
function nodeEnvValues(root) {
  const values = {};
  for (const name of ENV_FILES) if (existsSync(path.join(root, name))) Object.assign(values, parseEnv(readFileSync(path.join(root, name), "utf8")));
  const out = {};
  for (const [key, value] of Object.entries(values)) out[key] = expand(value, { ...values, ...out });
  return out;
}

/**
 * The values of the project's .env files, which the copy doesn't hold, for the build's environment. The site's own Vite
 * (loadEnv("production", root, ""), which Astro builds with) reads them when the site has it; otherwise Node's parser does.
 */
export function envValues(root) {
  try {
    const { loadEnv } = createRequire(path.join(root, "package.json"))("vite");
    if (typeof loadEnv === "function") return loadEnv("production", root, "");
  } catch { /* no Vite here: Node's parser reads them */ }
  return nodeEnvValues(root);
}

// What a build must not change in the real project, whatever path it writes by: dist, held.json and the plan files.
const WATCHED = ["dist", HELD_FILE, "docs/releases.json", "docs/silo.json"];

function fingerprint(root) {
  const walk = (rel) => {
    const full = path.join(root, rel);
    if (!existsSync(full)) return [`${rel} (absent)`];
    const stat = statSync(full);
    return stat.isDirectory() ? readdirSync(full).sort().flatMap((n) => walk(`${rel}/${n}`)) : [`${rel} ${stat.size} ${Math.floor(stat.mtimeMs)}`];
  };
  return WATCHED.flatMap(walk);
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
  recordInLock(ctx.run.lock, (l) => ({ ...l, servers: [...(l.servers ?? []), server.pid] }));
  try {
    await waitFor(base, server, ctx.options.waitSeconds ?? 60);
    const audit = await runAudit(base, { root: ctx.dir, releasePlan: state.plan, dist: path.join(ctx.dir, ctx.options.dist ?? "dist") });
    return audit.problems.map((p) => ({ ...p, message: `[release ${state.n}] ${p.message}` }));
  } finally {
    stopTree(server);
    ctx.run.children.delete(server);
    recordInLock(ctx.run.lock, (l) => ({ ...l, servers: (l.servers ?? []).filter((p) => p !== server.pid) }));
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
  const run = { children: new Set(), lock };
  const mark = randomBytes(16).toString("hex");
  writeFileSync(path.join(tmp, MARK_FILE), mark);
  recordInLock(lock, (l) => ({ ...l, tmp, mark, startedAt: Date.now() }));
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
  const fromEnvFiles = envValues(root);
  const results = [];
  for (const state of states) {
    const env = { ...fromEnvFiles, ...process.env, SITE_KIT_HELD: "", SITE_KIT_BATCHES: "1", SITE_KIT_BATCHES_LOCK: run.lock, SITE_KIT_RELEASE_PLAN: writePlanFile(tmp, state) };
    const before = fingerprint(root);
    const problems = await checkState({ dir, env, run, options }, state);
    const changed = fingerprint(root).filter((line) => !before.includes(line));
    if (changed.length > 0) problems.push(...problem("batches/real-project-changed", state.n, `A build or test changed the real project, not its copy (it must write relative to its own folder): ${changed.slice(0, 5).join(" | ")}. Look for an absolute path in the build. Build again before any deploy: dist may now hold a simulated batch.`));
    results.push({ n: state.n, held: state.held.length, problems });
  }
  return results;
}
