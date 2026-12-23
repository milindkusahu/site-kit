// The files side of held pages: where the release plan lives, and src/lib/seo/held.json, the list a site's build reads.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { heldPaths, lockAddresses, releaseDates } from "./held.mjs";

export const HELD_FILE = "src/lib/seo/held.json";
export const RELEASES_FILE = "docs/releases.json";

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

/**
 * The site's release plan: docs/silo.json when it exists, else docs/releases.json, else null. `file` (a path) reads that
 * one file instead (or the file SITE_KIT_RELEASE_PLAN names), as a silo.json when it is named so: the weekly publisher takes the release data from `main` and
 * everything else from the last deployed commit. liveFrom lists are read from root.
 */
export function readReleasePlan(root, { file = process.env["SITE_KIT_RELEASE_PLAN"] } = {}) {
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

const contents = (root, plan = readReleasePlan(root)) => {
  return { held: [...heldPaths(plan)].sort(), liveOn: releaseDates(plan) };
};
const serialize = (file) => `${JSON.stringify(file, null, 2)}\n`;

export function writeHeldFile(root, plan = readReleasePlan(root)) {
  const file = path.join(root, HELD_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  const written = contents(root, plan);
  writeFileSync(file, serialize(written));
  return written.held;
}

/** Why the committed held.json is stale, or null. A site with no held.json hasn't adopted held pages, and passes. */
export function heldFileProblem(root) {
  const file = path.join(root, HELD_FILE);
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8") === serialize(contents(root)) ? null : `${HELD_FILE} doesn't match the release plan. Run \`site-kit held\` and commit it.`;
}
