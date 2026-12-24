// site-kit deploy-check: the built folder compared with the live site, inside the site's cf:deploy, after its build.
// Every deploy passes here: a session's, one by hand in a terminal, and the weekly publisher's.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { follow } from "../audit/fetch.mjs";
import { locsOf } from "../audit/technical.mjs";
import { readReleasePlan } from "../plan/held-files.mjs";
import { addressKey, isAdopted, isDate } from "../plan/util.mjs";
import { deployProblems, isLaunch, redirectTest, trackingCodes } from "./compare.mjs";
import { headProblems } from "./git.mjs";

const SITEMAPS = ["sitemap.xml", "sitemap-index.xml", "sitemap_index.xml"];
const TEXT_FILE = /\.(html|js|mjs|json|txt)$/;
const isIndex = (xml) => /<sitemapindex[\s>]/.test(xml);
const isSitemap = (xml) => isIndex(xml) || /<urlset[\s>]/.test(xml);
const bareHost = (url) => new URL(url).host.replace(/^www\./i, "").toLowerCase();

const sitemapIn = (dir) => SITEMAPS.map((name) => path.join(dir, name)).find((file) => existsSync(file));

/** The folder that gets deployed: the one given, else the first of dist, dist/client and out that holds a sitemap. */
export function buildFolder(root, dist) {
  if (dist) return path.resolve(root, dist);
  return ["dist", "dist/client", "out"].map((d) => path.join(root, d)).find((d) => sitemapIn(d)) ?? path.join(root, "dist");
}

/** The paths in the build's own sitemap (one level of index), read from its files. */
export function builtSitemap(dir) {
  const file = sitemapIn(dir);
  if (!file) throw new Error(`The build in ${dir} has no sitemap (${SITEMAPS.join(", ")}), so it can't be compared with the live site. Run the build first, or name its folder with --dist <folder>.`);
  const xml = readFileSync(file, "utf8");
  if (!isIndex(xml)) return locsOf(xml).map((loc) => new URL(loc).pathname);
  return locsOf(xml).flatMap((loc) => {
    const child = path.join(dir, decodeURIComponent(new URL(loc).pathname));
    if (!existsSync(child)) throw new Error(`The build's sitemap index names ${loc}, and ${child} doesn't exist.`);
    return locsOf(readFileSync(child, "utf8")).map((l) => new URL(l).pathname);
  });
}

function sitemapBody(res, url) {
  if (res.status !== 200) throw new Error(`${url} answered ${res.status === 0 ? "with too many redirects" : res.status}`);
  if (!isSitemap(res.body)) throw new Error(`${url} answered 200 with something that isn't a sitemap`);
  return res.body;
}

const gone = (res) => res.status === 404 || res.status === 410;

// A site that isn't on site-kit yet (WordPress before its move) may keep its sitemap elsewhere and answer /sitemap.xml with a
// 404 or a redirect to a page. robots.txt names the real one.
async function namedInRobots(origin) {
  const robots = await follow(`${origin}/robots.txt`);
  const named = robots.status === 200 ? /^sitemap:\s*(\S+)/im.exec(robots.body)?.[1] : undefined;
  return named && bareHost(named) === bareHost(origin) ? named : undefined;
}

async function firstSitemap(origin) {
  const url = `${origin}/sitemap.xml`;
  const first = await follow(url);
  if (first.status === 200 && isSitemap(first.body)) return first.body;
  const named = await namedInRobots(origin);
  if (named && named !== url) return sitemapBody(await follow(named), named);
  return gone(first) ? null : sitemapBody(first, url);
}

// A child the live index names that answers 404, or with a page instead of a sitemap (WordPress redirects a dead one to the home page),
// lists nothing: it is skipped and named in the result. One that fails (a 5xx, no answer) means the live site can't be read.
async function childUrls(loc, skipped) {
  const res = await follow(loc);
  if (res.status === 200 && isSitemap(res.body)) return locsOf(res.body);
  if (!gone(res) && res.status !== 200) throw new Error(`${loc} answered ${res.status === 0 ? "with too many redirects" : res.status}`);
  skipped.push(loc);
  return [];
}

/**
 * The live sitemap on this site (as the audit reads it: /sitemap.xml, one level of index): { paths, skipped }, or null when
 * the site answers with no sitemap. skipped: the child sitemaps its index names that aren't there.
 */
export async function liveSitemap(origin) {
  const xml = await firstSitemap(origin);
  if (xml === null) return null;
  const urls = [];
  const skipped = [];
  if (!isIndex(xml)) urls.push(...locsOf(xml));
  else for (const loc of locsOf(xml)) urls.push(...(await childUrls(loc, skipped)));
  return { paths: [...new Set(urls.filter((u) => bareHost(u) === bareHost(origin)).map((u) => new URL(u).pathname))], skipped };
}

async function liveHome(origin, launch) {
  const res = await follow(`${origin}/`);
  if (res.status === 200 && res.body.trim() !== "") return res.body;
  if (launch) return "";
  if (res.status === 200) throw new Error(`${origin}/ answered 200 with no readable page (content type "${res.type}"), so its Analytics and verification codes can't be read`);
  throw new Error(`${origin}/ answered ${res.status}, so its Analytics and verification codes can't be read`);
}

/** What is live: { sitemap, home }, or { unread: why } when the site can't be read at all. */
async function readLive(origin, plan) {
  try {
    const read = await liveSitemap(origin);
    const sitemap = read?.paths ?? null;
    return { sitemap, skipped: read?.skipped ?? [], home: await liveHome(origin, isLaunch(sitemap, plan)) };
  } catch (error) {
    return { unread: error instanceof Error ? error.message : String(error) };
  }
}

function textFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && TEXT_FILE.test(e.name))
    .map((e) => path.join(e.parentPath ?? e.path, e.name));
}

/** The codes the live home page has and no built text file does. A build into dist/client keeps its server code beside it, so that is read too. */
export function missingCodes(home, dir) {
  const wanted = new Set(trackingCodes(home));
  const folders = path.basename(dir) === "client" ? [path.dirname(dir)] : [dir];
  for (const file of folders.flatMap(textFiles)) {
    if (wanted.size === 0) break;
    const text = readFileSync(file, "utf8");
    for (const code of wanted) if (text.includes(code)) wanted.delete(code);
  }
  return [...wanted];
}

const isFile = (file) => statSync(file, { throwIfNoEntry: false })?.isFile() === true;

/**
 * Does the build serve this address? In a static build the files decide: /page/index.html, /page.html, or the file itself (a PDF the
 * sitemap lists). A sitemap entry with no file behind it would be a 404. Where a Worker renders pages (no index.html at all, or
 * the adapter's _worker.js), there is no file to find, so the build's sitemap decides.
 */
export function servedBy(dir, built) {
  const rendered = !existsSync(path.join(dir, "index.html")) || existsSync(path.join(dir, "_worker.js"));
  const listed = new Set(built.map(addressKey));
  return (key) => {
    const rel = key.replace(/^\//, "");
    const file = isFile(path.join(dir, rel, "index.html")) || (rel !== "" && (isFile(path.join(dir, `${rel}.html`)) || isFile(path.join(dir, rel))));
    return file || (rendered && listed.has(key));
  };
}

// --first-deploy is for the launch only: a site the plan calls live, or one with a sitemap to compare with, never takes it.
function firstDeployProblems(live, plan, origin) {
  if (Array.isArray(plan?.releases) && plan.releases.some((r) => r.n === 1 && isDate(r.liveOn))) return ["--first-deploy is for the launch only, and the release plan says release 1 is live (it has a liveOn). Remove the flag."];
  if (live.sitemap?.length > 0) return [`--first-deploy is for the launch only, and ${origin} is live with ${live.sitemap.length} address(es) in its sitemap. Remove the flag.`];
  return [];
}

function unreadProblems(live, origin, firstDeploy) {
  if (!live.unread || firstDeploy) return [];
  return [`The live site can't be read (${live.unread}), so this build can't be compared with it. Try again when ${origin} answers. Only the very first deploy of a site that was never live takes --first-deploy.`];
}

function compare({ live, dir, plan, root }) {
  const built = builtSitemap(dir);
  const redirects = path.join(dir, "_redirects");
  const redirected = redirectTest(existsSync(redirects) ? readFileSync(redirects, "utf8") : "");
  const sitemap = live.unread ? null : live.sitemap;
  const { added, problems } = deployProblems({ live: sitemap, built, isBuilt: servedBy(dir, built), redirected, plan, adopted: isAdopted(root) });
  const codes = trackingCodes(live.home ?? "");
  const lacking = missingCodes(live.home ?? "", dir);
  if (lacking.length > 0) problems.push(`The live home page has Analytics, ads or verification code(s) the build doesn't: ${lacking.join(", ")}. This deploy would remove them. The build reads them from .env.production, which this folder may lack: restore it, then build again.`);
  const summary = `the build has ${new Set(built.map(addressKey)).size} address(es), ${added.length} new${added.length ? ` (${added.join(", ")})` : ""}; ${sitemap === null ? "the live site has no sitemap (the launch)" : `all ${sitemap.length} live address(es) are built or redirected`}; ${codes.length} live code(s) are in the build${live.skipped?.length ? `; ${live.skipped.length} child sitemap(s) the live index names aren't there and list nothing (${live.skipped.join(", ")})` : ""}`;
  return { problems, summary };
}

/**
 * Compares the built folder with the live site. Returns { problems, summary }: the deploy goes on only when problems is empty.
 * env.SITE_KIT_PUBLISHER=1 (the weekly publisher's checkout, a detached HEAD with docs/ from main) skips the question whether HEAD is what gets deployed.
 */
export async function runDeployCheck(origin, { root = process.cwd(), dist, firstDeploy = false, env = process.env } = {}) {
  const base = new URL(origin).origin;
  const plan = readReleasePlan(root);
  const live = await readLive(base, plan);
  const before = [...unreadProblems(live, base, firstDeploy), ...(firstDeploy ? firstDeployProblems(live, plan, base) : [])];
  const head = env.SITE_KIT_PUBLISHER === "1" ? [] : headProblems(root).map((p) => `${p} Commit and push, then deploy again: the deploy is recorded as this commit.`);
  const { problems, summary } = compare({ live, dir: buildFolder(root, dist), plan, root });
  return { problems: [...before, ...head, ...problems], summary };
}
