// The files side of held pages: where the release plan lives, and src/lib/seo/held.json, the list a site's build reads.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { heldPaths, lockAddresses, releaseDates } from "./held.mjs";
import { HELD_FILE, RELEASES_FILE, addressKey, arr, isAdopted } from "./util.mjs";

export { HELD_FILE, RELEASES_FILE, isAdopted };

function parseFile(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} isn't valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readJson(root, rel) {
  const file = path.join(root, rel);
  return existsSync(file) ? parseFile(file) : null;
}

// liveFrom: the site's own lists of what was live before (a migrated site's url-lock.json), never edited here.
function withLive(root, plan) {
  const live = (Array.isArray(plan.liveFrom) ? plan.liveFrom : []).flatMap((rel) => lockAddresses(readJson(root, rel)));
  return { ...plan, liveAddresses: [...new Set(live)].sort() };
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// SITE_KIT_RELEASE_PLAN counts only inside a `site-kit batches` run: the lock that run holds (SITE_KIT_BATCHES_LOCK) must name a live
// process, and the plan file must lie inside the copy that lock names. A variable left in a shell can't swap a site's plan.
function batchPlanFile() {
  const { SITE_KIT_BATCHES: marker, SITE_KIT_RELEASE_PLAN: file, SITE_KIT_BATCHES_LOCK: lockPath } = process.env;
  if (marker !== "1" || !file || !lockPath) return undefined;
  try {
    const lock = JSON.parse(readFileSync(lockPath, "utf8"));
    const rel = path.relative(lock.tmp, path.resolve(file));
    return alive(lock.pid) && rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel) ? file : undefined;
  } catch {
    return undefined;
  }
}

export const usingBatchPlan = () => batchPlanFile() !== undefined;

/**
 * The site's release plan: docs/silo.json when it exists, else docs/releases.json, else null. `file` (a path) reads that
 * one file instead (or the file SITE_KIT_RELEASE_PLAN names), as a silo.json when it is named so: the weekly publisher takes the release data from `main` and
 * everything else from the last deployed commit. liveFrom lists are read from root.
 */
export function readReleasePlan(root, { file = batchPlanFile() } = {}) {
  // SITE_KIT_RELEASE_PLAN: `site-kit batches` points a build at its simulated plan, so a build that runs `site-kit held` keeps it.
  if (file) {
    const data = parseFile(file);
    return withLive(root, { source: path.basename(file) === "silo.json" ? "silo" : "releases", ...data });
  }
  const silo = readJson(root, "docs/silo.json");
  if (silo) return withLive(root, { source: "silo", ...silo });
  const releases = readJson(root, RELEASES_FILE);
  return releases ? withLive(root, { source: "releases", ...releases }) : null;
}

const contents = (plan) => ({ held: [...heldPaths(plan)].sort(), liveOn: releaseDates(plan) });
const serialize = (file) => `${JSON.stringify(file, null, 2)}\n`;
const inPlan = (plan) => new Set(arr(plan?.pages).flatMap((p) => [p.path, ...arr(p.translations)]).map(addressKey));

const REBUILD = "The plan is the source of truth: run `site-kit held --rebuild` to rebuild held.json from it; it prints the pages that become public.";

const git = (root, ...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true });

/** The last committed held list: the newest commit that still has the file, found from the site's own folder (a subfolder of its repo works). */
function committedHeld(root) {
  const log = git(root, "log", "--format=%H", "--", `./${HELD_FILE}`);
  if (log.status !== 0) return undefined;
  for (const hash of log.stdout.split("\n").filter(Boolean)) {
    const shown = git(root, "show", `${hash}:./${HELD_FILE}`);
    if (shown.status !== 0) continue;
    try {
      return arr(JSON.parse(shown.stdout).held);
    } catch { /* an unreadable old version: try an older one */ }
  }
  return undefined;
}

/**
 * The held list as it was before this run: the file, else the newest committed version in git's history. Returns undefined when it
 * can't be found (no git, never committed, ignored): the caller must not take that for "nothing was held". Throws on a file it can't read.
 */
export function previousHeld(root) {
  const file = path.join(root, HELD_FILE);
  if (!existsSync(file)) return committedHeld(root);
  try {
    return arr(JSON.parse(readFileSync(file, "utf8")).held);
  } catch {
    throw new Error(`${HELD_FILE} isn't valid JSON (a merge conflict?). ${REBUILD}`);
  }
}

/**
 * A held list may only shrink for a reason the plan gives: its release has a liveOn, or the page left the plan. Anything
 * else (a deleted line, a deleted file git still has, a page moved to release 1, a misspelt key) would publish pages nobody released.
 */
export function shrinkProblems(root, plan) {
  const before = previousHeld(root);
  if (before === undefined) return [`${HELD_FILE} is missing and no earlier version of it could be found (no git, or it was never committed), so a shorter list can't be ruled out. If this site is being adopted, run \`site-kit releases init https://<domain>\` (a live site) or \`site-kit held --rebuild\` and read the pages it lists; otherwise restore the file. ${REBUILD}`];
  const now = new Set(contents(plan).held.map(addressKey));
  const released = new Set(Object.keys(releaseDates(plan)).map(addressKey));
  const planned = inPlan(plan);
  return before.filter((p) => !now.has(addressKey(p)) && !released.has(addressKey(p)) && planned.has(addressKey(p))).map((p) => `${p} was held and no longer is, but its release has no liveOn and the page is still in the plan. Give the release a liveOn, or remove the page from the plan. If the page is live on purpose, run \`site-kit held --rebuild\`: it rewrites held.json from the plan and lists the pages that become public.`);
}

function writeAtomic(root, written) {
  const file = path.join(root, HELD_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, serialize(written));
  renameSync(temp, file);
}

const noPlan = () => new Error("There is no release plan (docs/silo.json or docs/releases.json), so what is held can't be known. Run `site-kit releases init https://<domain>` for a site that is live, or restore the plan.");

/** Writes src/lib/seo/held.json from the plan, or throws and leaves it as it was. */
export function writeHeldFile(root, plan = readReleasePlan(root), { shrink = true } = {}) {
  if (!plan) throw noPlan();
  const problems = shrink ? shrinkProblems(root, plan) : [];
  if (problems.length > 0) throw new Error(problems.join("\n"));
  const written = contents(plan);
  writeAtomic(root, written);
  return written.held;
}

/** Rebuilds held.json from the plan whatever it said before. Returns the held list and the pages that become public (null when what was held can't be known). */
export function rebuildHeldFile(root, plan = readReleasePlan(root)) {
  if (!plan) throw noPlan();
  let before;
  try {
    before = previousHeld(root);
  } catch {
    before = committedHeld(root);
  }
  const written = contents(plan);
  writeAtomic(root, written);
  const now = new Set(written.held.map(addressKey));
  return { held: written.held, becomePublic: before === undefined ? null : before.filter((p) => !now.has(addressKey(p))) };
}

/** Why the committed held.json is stale, or null. A site with no held.json hasn't adopted held pages, and passes. */
export function heldFileProblem(root) {
  const file = path.join(root, HELD_FILE);
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8") === serialize(contents(readReleasePlan(root))) ? null : `${HELD_FILE} doesn't match the release plan. Run \`site-kit held\` and commit it. ${REBUILD}`;
}
