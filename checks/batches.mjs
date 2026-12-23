// site-kit batches: for every later release in turn, build the site as it will be on that day and check it, so a
// hard-coded page count or a wrong order shows up while someone is there. Per batch: build, audit, unit tests.
// Browser tests stay for the batch that ships next.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import net from "node:net";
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

/** The states the site passes through: one per release that isn't live yet, with it and every release before it live. */
export function batchStates(plan) {
  const every = Number.isInteger(plan?.releaseEvery) ? plan.releaseEvery : 7;
  const live = arr(plan?.releases).filter((r) => isDate(r.liveOn));
  const first = live.find((r) => r.n === 1);
  if (!first) return [];
  const real = new Map(live.map((r) => [r.n, r.liveOn]));
  const pending = [...new Set(arr(plan.pages).map((p) => p.release).filter((n) => Number.isInteger(n) && n > 1 && !real.has(n)))].sort((a, b) => a - b);
  return pending.map((n) => {
    // Release n goes live, with each release before it that isn't live yet; the real live ones (even later ones) stay live.
    const liveOn = new Map(real);
    for (let m = 2; m <= n; m += 1) if (!liveOn.has(m)) liveOn.set(m, addDays(liveOn.get(m - 1) ?? first.liveOn, every));
    const state = { ...plan, releases: [...liveOn].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ n: k, liveOn: v })) };
    return { n, plan: state, held: [...heldPaths(state)].sort() };
  });
}

const stop = (server) => {
  try { process.kill(-server.pid); } catch { /* already gone */ }
};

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

function shell(command, root, planFile) {
  const run = spawnSync(command, { cwd: root, shell: true, encoding: "utf8", env: { ...process.env, SITE_KIT_HELD: "", SITE_KIT_RELEASE_PLAN: planFile } });
  return run.status === 0 ? null : `${command} exited ${run.status}: ${(run.stderr || run.stdout).trim().split("\n").slice(-6).join(" | ")}`;
}

// The simulated plan goes in a file the build reads (SITE_KIT_RELEASE_PLAN), named so the reader knows its kind.
function writePlanFile(tmp, state) {
  const { source, liveAddresses: _live, ...data } = state.plan;
  const file = path.join(tmp, source === "silo" ? "silo.json" : "releases.json");
  writeFileSync(file, JSON.stringify(data));
  return file;
}

async function checkState(root, state, options) {
  const problems = [];
  const planFile = writePlanFile(options.tmp, state);
  process.env["SITE_KIT_RELEASE_PLAN"] = planFile;
  writeHeldFile(root, state.plan);
  const built = shell(options.build, root, planFile);
  if (built) return [{ rule: "batches/build", url: `release ${state.n}`, message: built }];
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(options.serve.replaceAll("{port}", String(port)), { cwd: root, shell: true, stdio: "ignore", detached: true, env: { ...process.env, SITE_KIT_RELEASE_PLAN: planFile } });
  options.servers.add(server);
  try {
    await waitFor(base, server, options.waitSeconds ?? 60);
    const audit = await runAudit(base, { root, releasePlan: state.plan, dist: path.join(root, options.dist ?? "dist") });
    problems.push(...audit.problems.map((p) => ({ ...p, message: `[release ${state.n}] ${p.message}` })));
  } finally {
    stop(server);
    options.servers.delete(server);
  }
  const tested = options.test ? shell(options.test, root, planFile) : null;
  if (tested) problems.push({ rule: "batches/test", url: `release ${state.n}`, message: tested });
  return problems;
}

const moveAside = (dist) => `${dist}.pre-batches`;

/** options: { build, serve ("... {port}"), test?, dist?, only?, waitSeconds? }. Afterwards held.json and dist are as they were, also after a failure or Ctrl+C. */
export async function runBatches(root, options) {
  const plan = readReleasePlan(root);
  const states = batchStates(plan).filter((s) => options.only === undefined || s.n === options.only);
  if (options.only !== undefined && states.length === 0) throw new Error(`Release ${options.only} isn't waiting (no page of it has a release with no liveOn).`);
  const file = path.join(root, HELD_FILE);
  const dist = path.join(root, options.dist ?? "dist");
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  const tmp = mkdtempSync(path.join(os.tmpdir(), "site-kit-batches-"));
  const servers = new Set();
  const envBefore = process.env["SITE_KIT_RELEASE_PLAN"];
  if (existsSync(dist)) renameSync(dist, moveAside(dist));
  const restore = () => {
    for (const server of servers) stop(server);
    rmSync(dist, { recursive: true, force: true });
    if (existsSync(moveAside(dist))) renameSync(moveAside(dist), dist);
    if (before === null) rmSync(file, { force: true });
    else {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, before);
    }
    rmSync(tmp, { recursive: true, force: true });
    if (envBefore === undefined) delete process.env["SITE_KIT_RELEASE_PLAN"];
    else process.env["SITE_KIT_RELEASE_PLAN"] = envBefore;
  };
  const interrupted = (signal) => () => {
    restore();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  const onInt = interrupted("SIGINT");
  const onTerm = interrupted("SIGTERM");
  process.once("SIGINT", onInt);
  process.once("SIGTERM", onTerm);
  const results = [];
  try {
    for (const state of states) results.push({ n: state.n, held: state.held.length, problems: await checkState(root, state, { ...options, tmp, servers }) });
  } finally {
    process.off("SIGINT", onInt);
    process.off("SIGTERM", onTerm);
    restore();
  }
  return results;
}
