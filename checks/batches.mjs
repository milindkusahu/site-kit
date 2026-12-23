// site-kit batches: for every later release in turn, build the site as it will be on that day and check it, so a
// hard-coded page count or a wrong order shows up while someone is there. Per batch: build, audit, unit tests.
// Browser tests stay for the batch that ships next.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  const pending = [...new Set(arr(plan.pages).map((p) => p.release).filter((n) => Number.isInteger(n) && n > 1 && !live.some((r) => r.n === n)))].sort((a, b) => a - b);
  const liveOn = new Map(live.map((r) => [r.n, r.liveOn]));
  let last = Math.max(...live.map((r) => r.n));
  return pending.map((n) => {
    for (let m = last + 1; m <= n; m += 1) liveOn.set(m, addDays(liveOn.get(m - 1) ?? first.liveOn, every));
    last = Math.max(last, n);
    const state = { ...plan, releases: [...liveOn].map(([k, v]) => ({ n: k, liveOn: v })).filter(({ n: k }) => k <= n) };
    return { n, plan: state, held: [...heldPaths(state)].sort() };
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

function shell(command, root) {
  const run = spawnSync(command, { cwd: root, shell: true, encoding: "utf8", env: { ...process.env, SITE_KIT_HELD: "" } });
  return run.status === 0 ? null : `${command} exited ${run.status}: ${(run.stderr || run.stdout).trim().split("\n").slice(-6).join(" | ")}`;
}

async function checkState(root, state, options) {
  const problems = [];
  writeHeldFile(root, state.plan);
  const built = shell(options.build, root);
  if (built) return [{ rule: "batches/build", url: `release ${state.n}`, message: built }];
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(options.serve.replaceAll("{port}", String(port)), { cwd: root, shell: true, stdio: "ignore", detached: true });
  try {
    await waitFor(base, server, options.waitSeconds ?? 60);
    const audit = await runAudit(base, { root, releasePlan: state.plan, dist: path.join(root, options.dist ?? "dist") });
    problems.push(...audit.problems.map((p) => ({ ...p, message: `[release ${state.n}] ${p.message}` })));
  } finally {
    try { process.kill(-server.pid); } catch { /* already gone */ }
  }
  const tested = options.test ? shell(options.test, root) : null;
  if (tested) problems.push({ rule: "batches/test", url: `release ${state.n}`, message: tested });
  return problems;
}

/** options: { build, serve ("... {port}"), test?, dist?, only?, waitSeconds? }. Restores held.json afterwards. */
export async function runBatches(root, options) {
  const plan = readReleasePlan(root);
  const states = batchStates(plan).filter((s) => options.only === undefined || s.n === options.only);
  const file = path.join(root, HELD_FILE);
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  const results = [];
  try {
    for (const state of states) results.push({ n: state.n, held: state.held.length, problems: await checkState(root, state, options) });
  } finally {
    if (before === null) rmSync(file, { force: true });
    else {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, before);
    }
  }
  return results;
}
