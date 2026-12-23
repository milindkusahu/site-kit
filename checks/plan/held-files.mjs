// The files side of held pages: where the release plan lives, and src/lib/seo/held.json, the list a site's build reads.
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

// SITE_KIT_RELEASE_PLAN counts only while `site-kit batches` runs (it sets SITE_KIT_BATCHES=1 beside it): a variable left in a shell must not swap a site's plan.
const batchPlanFile = () => (process.env["SITE_KIT_BATCHES"] === "1" ? process.env["SITE_KIT_RELEASE_PLAN"] : undefined);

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

/**
 * A held list may only shrink for a reason the plan gives: its release has a liveOn, or the page left the plan. Anything
 * else (a deleted line, a page moved to release 1, a misspelt key) would publish pages nobody released.
 */
export function shrinkProblems(root, plan) {
  const file = path.join(root, HELD_FILE);
  if (!existsSync(file)) return [];
  const before = parseFile(file);
  const now = new Set(contents(plan).held.map(addressKey));
  const released = new Set(Object.keys(releaseDates(plan)).map(addressKey));
  const planned = inPlan(plan);
  return arr(before.held).filter((p) => !now.has(addressKey(p)) && !released.has(addressKey(p)) && planned.has(addressKey(p))).map((p) => `${p} was held and no longer is, but its release has no liveOn and the page is still in the plan. Give the release a liveOn, or remove the page from the plan.`);
}

/** Writes src/lib/seo/held.json from the plan, or throws and leaves it as it was. */
export function writeHeldFile(root, plan = readReleasePlan(root), { shrink = true } = {}) {
  if (!plan) throw new Error("There is no release plan (docs/silo.json or docs/releases.json), so what is held can't be known. Run `site-kit releases init https://<domain>` for a site that is live, or restore the plan.");
  const problems = shrink ? shrinkProblems(root, plan) : [];
  if (problems.length > 0) throw new Error(problems.join("\n"));
  const file = path.join(root, HELD_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  const written = contents(plan);
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, serialize(written));
  renameSync(temp, file);
  return written.held;
}

/** Why the committed held.json is stale, or null. A site with no held.json hasn't adopted held pages, and passes. */
export function heldFileProblem(root) {
  const file = path.join(root, HELD_FILE);
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8") === serialize(contents(readReleasePlan(root))) ? null : `${HELD_FILE} doesn't match the release plan. Run \`site-kit held\` and commit it.`;
}
