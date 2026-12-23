// docs/releases.json: the small release plan of a site with no docs/silo.json. Every address live when the file was
// made is release 1; each new page names its release. Same shape as the silo's pages and releases.
import { checkHomeFirst, checkNames, checkParentOrder, checkReleaseSize, checkReleases, checkTranslationOrder } from "./macro.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { HELD_FILE, addressKey, arr, isNextSite } from "./util.mjs";
import { readReleasePlan } from "./held-files.mjs";
import { lockAddresses } from "./held.mjs";

const FILE = "docs/releases.json";
const isPath = (p) => typeof p === "string" && /^\/([^\s?#]*\/)?$/.test(p);

function checkPage(ctx, page, seen) {
  if (!isPath(page.path)) ctx.fail("releases", FILE, `Page path "${page.path}" must start and end with / (no query or hash).`);
  if (seen.has(page.path)) ctx.fail("releases", FILE, `${page.path} is listed twice.`);
  seen.add(page.path);
  if (!Number.isInteger(page.release) || page.release < 1) ctx.fail("releases", FILE, `Page ${page.path}: release must be a whole number from 1.`);
  for (const t of arr(page.translations)) if (!isPath(t)) ctx.fail("releases", FILE, `Page ${page.path}: translation "${t}" must start and end with /.`);
}

export function checkReleasePlan(ctx, plan) {
  const seen = new Set();
  for (const page of arr(plan.pages)) checkPage(ctx, page, seen);
  checkReleases(ctx, plan, FILE);
  checkReleaseSize(ctx, arr(plan.pages), FILE);
  checkParentOrder(ctx, arr(plan.pages), FILE);
  checkTranslationOrder(ctx, arr(plan.pages), FILE);
  checkNames(ctx, arr(plan.pages), FILE);
  checkHomeFirst(ctx, arr(plan.pages), FILE);
}

const KEYS = {
  plan: new Set(["releaseEvery", "releases", "pages", "liveFrom", "source", "liveAddresses"]),
  page: new Set(["path", "release", "translations", "names", "files", "translationOf", "parent"]),
  entry: new Set(["n", "liveOn"]),
};

// docs/releases.json is strict: a misspelt key ("release" for "releases", "realease" for "release") would publish everything.
function checkShape(ctx, plan) {
  for (const key of Object.keys(plan)) if (!KEYS.plan.has(key)) ctx.fail("releases", FILE, `unknown key "${key}" (allowed: releaseEvery, releases, pages, liveFrom).`);
  for (const page of arr(plan.pages)) for (const key of Object.keys(page)) if (!KEYS.page.has(key)) ctx.fail("releases", FILE, `Page ${page.path}: unknown key "${key}" (allowed: ${[...KEYS.page].join(", ")}).`);
  for (const entry of arr(plan.releases)) for (const key of Object.keys(entry)) if (!KEYS.entry.has(key)) ctx.fail("releases", FILE, `A releases entry has the unknown key "${key}" (allowed: n, liveOn).`);
}

// An unreadable release plan or liveFrom list is a problem of the plan, not a crash of the check.
function readPlan(ctx) {
  try {
    return readReleasePlan(ctx.root);
  } catch (error) {
    ctx.fail("releases", "docs", error instanceof Error ? error.message : String(error));
    return null;
  }
}

/**
 * Everything that must hold for the release plan once a site has docs/releases.json or src/lib/seo/held.json. It fails closed: no plan,
 * two plans, no `releases` or a misspelt key would otherwise publish every held page with every check green. Returns the plan, or null.
 */
function gitIgnores(root, file) {
  const inside = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: root, stdio: "ignore", windowsHide: true });
  return inside.status === 0 && spawnSync("git", ["check-ignore", "-q", file], { cwd: root, stdio: "ignore", windowsHide: true }).status === 0;
}

export function checkAdoptedPlan(ctx) {
  const both = ctx.exists("docs/silo.json") && ctx.exists(FILE);
  if (both) ctx.fail("releases", FILE, "docs/silo.json and docs/releases.json both exist. silo.json is the release plan: delete docs/releases.json (or move its pages into the silo).");
  if (!ctx.adopted && !ctx.exists(FILE)) return null;
  if (isNextSite(ctx.root)) ctx.fail("held", "package.json", "Held pages on a Next.js site are not supported yet (dynamicParams = false fails with cacheComponents, and notFound() answers 200 on a held address's first request). Adopt them on an Astro site.");
  if (!ctx.exists(HELD_FILE) && !ctx.creating) ctx.fail("held", HELD_FILE, "src/lib/seo/held.json is missing, but the site has a release plan for held pages or its source uses held.json. Run `site-kit held` and commit it: without it nothing is held and every later page is public.");
  if (gitIgnores(ctx.root, HELD_FILE)) ctx.fail("held", HELD_FILE, "src/lib/seo/held.json is git-ignored. It must be committed: a clean checkout (the weekly publisher's, CI's) would have no held list and publish every later page.");
  const plan = readPlan(ctx);
  if (!plan) {
    if (ctx.adopted) ctx.fail("releases", HELD_FILE, `${ctx.exists(HELD_FILE) ? "The site has src/lib/seo/held.json but no release plan" : "The site has no release plan"} (docs/silo.json or docs/releases.json), so what is held can't be known. Restore the plan, or make one with \`site-kit releases init https://<domain>\`.`);
    return null;
  }
  const file = plan.source === "silo" ? "docs/silo.json" : FILE;
  if (!Array.isArray(plan.releases)) ctx.fail("releases", file, "releases is required: an array of { n, liveOn }, [] while only release 1 is waiting. Without it nothing is held.");
  if (!Array.isArray(plan.pages) || plan.pages.length === 0) ctx.fail("releases", file, "pages is required: the list of the site's pages, each with its release. A plan with no pages holds nothing.");
  if (plan.liveFrom !== undefined && !(Array.isArray(plan.liveFrom) && plan.liveFrom.every((f) => typeof f === "string"))) ctx.fail("releases", file, "liveFrom must be a list of files (\"liveFrom\": [\"docs/research/url-lock.json\"]).");
  if (plan.source === "releases") {
    checkShape(ctx, plan);
    checkReleasePlan(ctx, plan);
  }
  checkLiveAddresses(ctx, plan, file);
  return plan;
}

/** An address live before the plan (liveFrom) is release 1: a later release would hold a live page down. */
export function checkLiveAddresses(ctx, plan, file) {
  const live = new Set(arr(plan?.liveAddresses).map(addressKey));
  for (const f of arr(plan?.liveFrom)) {
    if (!ctx.exists(f)) ctx.fail("releases", file, `liveFrom: ${f} doesn't exist.`);
    else if (!(lockAddresses(ctx.json(f)).length > 0)) ctx.fail("releases", file, `liveFrom: ${f} names no address (expected keep, paths or otherClickedPaths), so it would protect nothing.`);
  }
  for (const page of arr(plan?.pages)) {
    if (!Number.isInteger(page.release) || page.release < 2) continue;
    for (const path of [page.path, ...arr(page.translations)]) if (live.has(addressKey(path))) ctx.fail("releases", file, `${path} is in release ${page.release}, but it was live before (liveFrom). A live address is release 1 and is never held.`);
  }
}

/** The build with held pages writes to dist-held, never dist, so it can never be deployed by mistake. */
export function checkHeldBuild(ctx) {
  const file = path.join(ctx.root, "package.json");
  if (!existsSync(file)) return;
  const scripts = JSON.parse(readFileSync(file, "utf8")).scripts ?? {};
  for (const [name, command] of Object.entries(scripts)) {
    if (/\bheld\s+(?:--include\s+)?--rebuild\b/.test(String(command))) ctx.fail("held", "package.json", `Script "${name}" runs \`site-kit held --rebuild\`, which switches the shrink guard off. It is for a person who has read the list of pages that become public, never in a script.`);
    if (String(command).includes("SITE_KIT_HELD") && !String(command).includes("dist-held")) ctx.fail("held", "package.json", `Script "${name}" builds with held pages but doesn't write to dist-held. That build must never land in dist, which is what gets deployed.`);
  }
}

/** The registry has two names: ALL_PAGES (every page, only site-pages.ts reads it) and SITE_PAGES (filtered). A route, menu or related row that reads ALL_PAGES shows held pages. */
export function checkRegistryUse(ctx) {
  if (!ctx.exists("src/lib/seo/held.json")) return;
  const walk = (dir) => (existsSync(path.join(ctx.root, dir)) ? readdirSync(path.join(ctx.root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`])) : []);
  for (const rel of walk("src")) {
    if (rel === "src/lib/seo/site-pages.ts" || !/\.(m?[jt]sx?|astro|mdx?)$/.test(rel)) continue;
    if (/\bALL_PAGES\b/.test(readFileSync(path.join(ctx.root, rel), "utf8"))) ctx.fail("held", rel, `${rel} reads ALL_PAGES, which still has the held pages. Read SITE_PAGES (the filtered list) so a held page gets no route, menu entry or related link.`);
  }
}
