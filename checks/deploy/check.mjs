// site-kit deploy-check: the built folder compared with the live site, inside the site's cf:deploy, after its build.
// Every deploy passes here: a session's, one by hand in a terminal, and the weekly publisher's.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { follow as followUrl } from "../audit/fetch.mjs";
import { locsOf } from "../audit/technical.mjs";
import { readReleasePlan } from "../plan/held-files.mjs";
import { addressKey, isAdopted, isDate } from "../plan/util.mjs";
import { deployProblems, isLaunch, noSitemapProblems, redirectTest, trackingCodes } from "./compare.mjs";
import { cutoverProblem } from "../parity/index.mjs";
import { forgetChecked, headProblems, noteChecked, recordedLive } from "./git.mjs";

const SITEMAPS = ["sitemap.xml", "sitemap-index.xml", "sitemap_index.xml"];
const TEXT_FILE = /\.(html|js|mjs|json|txt)$/;
const isIndex = (xml) => /<sitemapindex[\s>]/.test(xml);
const isSitemap = (xml) => isIndex(xml) || /<urlset[\s>]/.test(xml);
const bareHost = (url) => new URL(url).host.replace(/^www\./i, "").toLowerCase();

const REQUEST_MS = 30_000;
let requestMs = REQUEST_MS;

// A live site that never answers, or never finishes, must end in a refusal and a closed connection, not in a terminal that sits there.
async function follow(url) {
  const signal = AbortSignal.timeout(requestMs);
  try {
    return await followUrl(url, 5, { signal });
  } catch (error) {
    if (signal.aborted) throw new Error(`${url} didn't answer in ${requestMs / 1000} s`, { cause: error });
    throw error;
  }
}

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

// /sitemap.xml first, as the audit reads it; then the two other names a build may use, then the one robots.txt names.
async function firstSitemap(origin) {
  const answers = [];
  for (const name of SITEMAPS) {
    const res = await follow(`${origin}/${name}`);
    if (res.status === 200 && isSitemap(res.body)) return res.body;
    answers.push(res);
  }
  const named = await namedInRobots(origin);
  if (named) return sitemapBody(await follow(named), named);
  return gone(answers[0]) ? null : sitemapBody(answers[0], `${origin}/sitemap.xml`);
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

function homeBody(res, origin, launch) {
  if (res.status === 200 && res.body.trim() !== "") return res.body;
  if (launch) return "";
  if (res.status === 200) throw new Error(`${origin}/ answered 200 with no readable page (content type "${res.type}"), so its Analytics and verification codes can't be read`);
  throw new Error(`${origin}/ answered ${res.status}, so its Analytics and verification codes can't be read`);
}

// Is this site's own home page at the address? Its canonical link names the address (quoted or not); a parked domain's page doesn't.
function isOwn(res, origin) {
  const canonical = /<link[^>]+rel=["']?canonical["']?[^>]*>/i.exec(res.body ?? "")?.[0] ?? "";
  const href = /href=["']?([^"'\s>]+)/i.exec(canonical)?.[1];
  return res.status === 200 && Boolean(href) && URL.canParse(href) && bareHost(href) === bareHost(origin);
}

const why = (error) => (error instanceof Error ? error.message : String(error));

/**
 * What is live: { sitemap, skipped, home, answers }, or { unread: why, answers } when the site can't be read. answers: its own home
 * page is at the address. The sitemap and the home page are asked at the same time, so a site that hangs costs one time limit.
 */
async function readLive(origin, plan, recorded) {
  const [read, page] = await Promise.allSettled([liveSitemap(origin), follow(`${origin}/`)]);
  const answers = page.status === "fulfilled" && isOwn(page.value, origin);
  if (read.status === "rejected") return { unread: why(read.reason), answers };
  if (page.status === "rejected") return { unread: why(page.reason), answers };
  const sitemap = read.value?.paths ?? null;
  try {
    return { sitemap, skipped: read.value?.skipped ?? [], home: homeBody(page.value, origin, isLaunch(sitemap, plan, recorded)), answers };
  } catch (error) {
    return { unread: why(error), answers };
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
function firstDeployProblems(live, plan, origin, recorded) {
  if (recorded) return ["--first-deploy is for the launch only, and a deploy of this site was already recorded (the git tag live). Remove the flag."];
  if (Array.isArray(plan?.releases) && plan.releases.some((r) => r.n === 1 && isDate(r.liveOn))) return ["--first-deploy is for the launch only, and the release plan says release 1 is live (it has a liveOn). Remove the flag."];
  if (live.answers && !(live.sitemap?.length > 0)) return [`--first-deploy is for the launch only, and ${origin} answers with this site's own home page. Remove the flag.`];
  if (live.sitemap?.length > 0) return [`--first-deploy is for the launch only, and ${origin} is live with ${live.sitemap.length} address(es) in its sitemap. Remove the flag.`];
  return [];
}

function unreadProblems(live, origin, firstDeploy, recorded) {
  if (!live.unread || firstDeploy) return [];
  const launch = live.answers || recorded ? "" : ` Only the launch of a site that was never live goes without the comparison: run the steps of the deploy script one by one, with \`bunx site-kit deploy-check ${origin} --first-deploy\` as the check (the flag never goes in the script: it is refused once the site is live).`;
  return [`The live site can't be read (${live.unread}), so this build can't be compared with it. Try again when ${origin} serves its sitemap and home page.${launch}`];
}

// A site that is live with no sitemap and nothing recorded (every site's first deploy through this check) isn't the launch either:
// its own home page answers, so pages are live that the build can't be compared with.
function ownNoSitemapProblems(live, plan, recorded) {
  if (live.sitemap !== null || !live.answers || noSitemapProblems(null, plan, recorded).length > 0) return [];
  return [`${live.origin} answers with this site's own home page (its canonical link names the address) and with no sitemap (/sitemap.xml, /sitemap-index.xml, /sitemap_index.xml, or one named in robots.txt), so this isn't the launch, and the pages this build drops can't be found. Put a sitemap that lists the live pages at /sitemap.xml first, the way the live site was uploaded.`];
}

function compare({ live, dir, plan, root, recorded }) {
  const built = builtSitemap(dir);
  const redirects = path.join(dir, "_redirects");
  const redirected = redirectTest(existsSync(redirects) ? readFileSync(redirects, "utf8") : "");
  const sitemap = live.unread ? null : live.sitemap;
  const { added, problems } = deployProblems({ live: sitemap, built, isBuilt: servedBy(dir, built), redirected, plan, adopted: isAdopted(root), recorded });
  if (!live.unread) problems.unshift(...noSitemapProblems(sitemap, plan, recorded), ...ownNoSitemapProblems(live, plan, recorded));
  const codes = trackingCodes(live.home ?? "");
  const lacking = missingCodes(live.home ?? "", dir);
  if (lacking.length > 0) problems.push(`The live home page has Analytics, ads or verification code(s) the build doesn't: ${lacking.join(", ")}. This deploy would remove them. The build reads them from .env.production, which this folder may lack: restore it, then build again.`);
  const liveLine = live.unread ? "the live site didn't answer (the launch, --first-deploy)" : sitemap === null ? "the live site has no sitemap (the launch)" : isLaunch(sitemap, plan, recorded) ? `all ${sitemap.length} live address(es) are built or redirected, and the batch rule is off (the launch: the plan's release 1 has no liveOn)` : `all ${sitemap.length} live address(es) are built or redirected`;
  const codeLine = codes.length === 0 ? "the live home page has no Analytics or verification code to compare" : `all ${codes.length} live code(s) are in the build`;
  const summary = `the build has ${new Set(built.map(addressKey)).size} address(es), ${added.length} new${added.length ? ` (${added.join(", ")})` : ""}; ${liveLine}; ${codeLine}${live.skipped?.length ? `; ${live.skipped.length} child sitemap(s) the live index names aren't there and list nothing (${live.skipped.join(", ")})` : ""}`;
  return { problems, summary };
}

/**
 * Compares the built folder with the live site. Returns { problems, summary }: the deploy goes on only when problems is empty.
 * env.SITE_KIT_PUBLISHER=1 (the weekly publisher's checkout, a detached HEAD with docs/ from main) skips the question whether HEAD is what gets deployed.
 */
export async function runDeployCheck(origin, { root = process.cwd(), dist, firstDeploy = false, env = process.env, timeoutMs = REQUEST_MS } = {}) {
  requestMs = timeoutMs;
  const base = new URL(origin).origin;
  const publisher = env.SITE_KIT_PUBLISHER === "1";
  // A check that refuses, or breaks off (no build), approves nothing: an older note must not let the next deploy-record through.
  if (!publisher) forgetChecked(root);
  const plan = readReleasePlan(root);
  const { recorded, unasked } = recordedLive(root);
  const live = { ...(await readLive(base, plan, recorded)), origin: base };
  const asking = unasked === null ? [] : [`origin can't be asked whether a deploy of this site was recorded (git ls-remote: ${unasked}), so a first deploy can't be told from a later one, and deploy-record couldn't push the live tag. Try again when origin answers (\`git ls-remote origin\`).`];
  const before = [...asking, ...unreadProblems(live, base, firstDeploy, recorded), ...(firstDeploy ? firstDeployProblems(live, plan, base, recorded) : [])];
  const head = publisher ? [] : headProblems(root).map((p) => `${p} Commit and push, then deploy again: the deploy is recorded as this commit.`);
  // Until the first recorded deploy the old site is what is live: the cutover waits for a parity pass against it.
  const cutover = recorded ? null : cutoverProblem(root);
  const compared = compare({ live, dir: buildFolder(root, dist), plan, root, recorded });
  const problems = [...before, ...head, ...(cutover ? [cutover] : []), ...compared.problems];
  // deploy-record tags the commit that passed here, so a later run of it can't record whatever HEAD has become.
  if (!publisher && problems.length === 0) noteChecked(root);
  return { problems, summary: compared.summary };
}
