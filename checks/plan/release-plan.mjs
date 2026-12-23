// docs/releases.json: the small release plan of a site with no docs/silo.json. Every address live when the file was
// made is release 1; each new page names its release. Same shape as the silo's pages and releases.
import { checkHomeFirst, checkNames, checkParentOrder, checkReleaseSize, checkReleases, checkTranslationOrder } from "./macro.mjs";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { arr } from "./util.mjs";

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

/** Runs for a site that has docs/releases.json. docs/silo.json, when it exists, is the release plan instead. */
export function checkReleaseFile(ctx) {
  const plan = ctx.json(FILE);
  if (!plan) return;
  if (ctx.exists("docs/silo.json")) return ctx.fail("releases", FILE, "docs/silo.json is this site's release plan (pages' release, releases). Delete docs/releases.json.");
  checkReleasePlan(ctx, plan);
  return undefined;
}

/** An address live before the plan (liveFrom) is release 1: a later release would hold a live page down. */
export function checkLiveAddresses(ctx, plan, file) {
  const live = new Set(arr(plan?.liveAddresses));
  for (const f of arr(plan?.liveFrom)) if (!ctx.exists(f)) ctx.fail("releases", file, `liveFrom: ${f} doesn't exist.`);
  for (const page of arr(plan?.pages)) {
    if (!Number.isInteger(page.release) || page.release < 2) continue;
    for (const path of [page.path, ...arr(page.translations)]) if (live.has(path)) ctx.fail("releases", file, `${path} is in release ${page.release}, but it was live before (liveFrom). A live address is release 1 and is never held.`);
  }
}

/** The build with held pages writes to dist-held, never dist, so it can never be deployed by mistake. */
export function checkHeldBuild(ctx) {
  const file = path.join(ctx.root, "package.json");
  if (!existsSync(file)) return;
  const scripts = JSON.parse(readFileSync(file, "utf8")).scripts ?? {};
  for (const [name, command] of Object.entries(scripts)) {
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
