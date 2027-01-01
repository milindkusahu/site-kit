import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { brands, checkAiInputs } from "./ai-inputs.mjs";
import { checkBrief, checkEntitySchema, checkExternalLinks, checkInternalLinkNearTop, checkMedia, checkSemantics } from "./content.mjs";
import { fetchRaw, follow, isPreviewHost, makeMapper } from "./fetch.mjs";
import { isNoindex, langOf, parsePage } from "./html.mjs";
import { checkImageRules } from "./images.mjs";
import { checkAds, checkCopy, checkDuplicates, checkHeadings, checkImages, checkLinks, checkNearDuplicateTitles, checkParagraphs, checkPlaceholders, checkTitleAndDescription } from "./onpage.mjs";
import { auditConfig, lengthLimits, paragraphLimits } from "../../bin/config.mjs";
import { headerProblems } from "../../headers/security.mjs";
import { checkLeanContent } from "./lean.mjs";
import { markPlanned, withoutMovedSkips } from "./moved.mjs";
import { byPath, pathKey } from "./paths.mjs";
import { checkLinkGraph } from "./links.mjs";
import { CONTENT_TYPES } from "./page-types.mjs";
import { movedPages, runParity } from "../parity/index.mjs";
import { RANK_RECORDS_FILE } from "./rank-records.mjs";
import { checkSimilarity } from "./similarity.mjs";
import { heldPaths } from "../plan/held.mjs";
import { readReleasePlan } from "../plan/held-files.mjs";
import { releaseTooEarly } from "../plan/macro.mjs";
import { checkAdoptedPlan } from "../plan/release-plan.mjs";
import { TEXT_LIMITS_FILE } from "../plan/text-limits.mjs";
import { arr, createContext, isAdopted } from "../plan/util.mjs";
import { checkHeldLeaks, checkHeldOrphans, heldSeeds, prepareHeldPages } from "./held.mjs";
import { checkBrandHead, checkShareImages, checkSvgFavicon } from "./brand.mjs";
import { checkSchemaProps } from "./schema-props.mjs";
import { checkAgentReadiness, checkFaviconIco, checkHead, checkHreflang, checkIndexNowKey, checkManifest, checkQueryCanonical, checkRobots, checkSoft404, checkStructuredData, loadSitemap } from "./technical.mjs";

export { CONTENT_TYPES };
const MAX_PAGES = 1000;

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function loadPlan(root, override) {
  const siloFile = path.join(root, "docs", "silo.json");
  const briefsDir = path.join(root, "docs", "briefs");
  const silo = existsSync(siloFile) ? readJson(siloFile) : null;
  const briefs = new Map();
  if (existsSync(briefsDir)) {
    for (const f of readdirSync(briefsDir).filter((x) => x.endsWith(".json"))) {
      const brief = readJson(path.join(briefsDir, f));
      briefs.set(brief.path, brief);
    }
  }
  const decisionsFile = path.join(root, "docs", "research", "serp-decisions.json");
  const decisions = existsSync(decisionsFile) ? readJson(decisionsFile) : {};
  const adopted = isAdopted(root);
  const release = override ?? (adopted || existsSync(path.join(root, "docs", "releases.json")) ? readReleasePlan(root) : null);
  return { silo, briefs, decisions, release, held: heldPaths(release), adopted };
}

// The word limits of pages without a brief, and the proof that a page may stay over its limit (3.9.0).
function loadText(root) {
  const read = (file) => (existsSync(path.join(root, file)) ? readJson(path.join(root, file)) : {});
  const places = read(RANK_RECORDS_FILE);
  return { limits: arr(read(TEXT_LIMITS_FILE).pages), records: arr(places.records), unranked: arr(places.unranked), today: new Date().toISOString().slice(0, 10) };
}

function linksOf(page, mapper) {
  return page.root
    .querySelectorAll("a[href]")
    .map((a) => a.getAttribute("href") ?? "")
    .filter((h) => h && !h.startsWith("#") && !h.startsWith("mailto:") && !h.startsWith("tel:") && mapper.isInternal(h))
    .map((h) => {
      const u = new URL(mapper.toLocal(h));
      u.hash = "";
      u.search = "";
      return u.href;
    });
}

async function crawl(ctx, seeds) {
  const queue = [...new Set(seeds)];
  const seen = new Set(queue);
  const pages = [];
  const processed = new Set();
  const inbound = new Map();
  while (queue.length > 0 && pages.length < MAX_PAGES) {
    const url = queue.shift();
    const res = await follow(url);
    if (res.hops.length > 0) ctx.fail(res.hops.length > 1 ? "tech/redirect-chain" : "tech/link-to-redirect", url, `Redirects ${res.hops.map((h) => `${h.status} to ${h.to}`).join(", then ")}. Link to the final URL.`);
    if (res.status !== 200) {
      ctx.fail("tech/broken", url, `Returned ${res.status}. Linked from ${[...(inbound.get(url) ?? ["the sitemap"])].slice(0, 3).join(", ")}.`);
      continue;
    }
    if (!res.type.includes("html") || processed.has(res.url)) continue;
    processed.add(res.url);
    const { root, main } = parsePage(res.body);
    const page = { url: res.url, html: res.body, headers: res.headers, root, main, lang: langOf({ root }) };
    pages.push(page);
    for (const link of linksOf(page, ctx.mapper)) {
      if (link !== page.url) inbound.set(link, new Set([...(inbound.get(link) ?? []), page.url]));
      if (!seen.has(link)) {
        seen.add(link);
        queue.push(link);
      }
    }
  }
  return { pages, inbound };
}

function pageType(page) {
  return page.root.querySelector("main")?.getAttribute("data-page-type") ?? "unknown";
}

async function checkPage(ctx, page, plan) {
  const type = pageType(page);
  const brief = byPath(plan.briefs, ctx.mapper.pathOf(page.url));
  const canonical = checkHead(ctx, page);
  checkBrandHead(ctx, page);
  checkStructuredData(ctx, page);
  checkSchemaProps(ctx, page);
  Object.assign(page, checkTitleAndDescription(ctx, page, ctx.lengthLimits));
  page.h1 = checkHeadings(ctx, page);
  checkImages(ctx, page);
  checkLinks(ctx, page);
  page.copy = checkCopy(ctx, page);
  page.type = type;
  page.isContent = CONTENT_TYPES.has(type) && !isNoindex(page);
  page.primaryQuery = brief?.primaryQuery ?? "";
  if (!isNoindex(page)) checkParagraphs(ctx, page, type, ctx.paragraphLimits);
  if (page.root.querySelector("body")?.getAttribute("data-ads") !== "off") checkAds(ctx, page, ctx.adAboveTool);
  if (ctx.launch) checkPlaceholders(ctx, page, page.html);
  if (ctx.sitemapSet.has(page.url)) await checkQueryCanonical(ctx, page, canonical);
  checkPlanned(ctx, page, plan, brief);
}

function sameSitePath(ctx, base, href) {
  const url = new URL(href, base);
  return url.origin === new URL(base).origin ? ctx.mapper.pathOf(url.href) : "";
}

// A site with no silo.json plans its pages in docs/releases.json: every address live when it was made is release 1.
function checkInReleasePlan(ctx, page, release) {
  if (!page.isContent) return;
  const listed = new Set([...(release.pages ?? []).flatMap((p) => [p.path, ...(p.translations ?? [])]), ...(release.liveAddresses ?? [])].map(pathKey));
  const path = ctx.mapper.pathOf(page.url);
  if (!listed.has(pathKey(path)) && !listed.has(pathKey(page.plannedPath))) ctx.fail("plan/unplanned-page", page.url, "Page isn't in docs/releases.json. Add it with the release it ships in (release 1 is only for what is already live).");
}

function checkPlanned(ctx, page, plan, brief) {
  if (plan.release?.source === "releases") checkInReleasePlan(ctx, page, plan.release);
  if (!plan.silo || !page.isContent) return;
  const planned = new Map((plan.silo.pages ?? []).map((p) => [p.path, p.path]));
  const p = byPath(planned, page.plannedPath) ?? page.plannedPath;
  if (!planned.has(p)) ctx.fail("plan/unplanned-page", page.url, "Content page isn't in docs/silo.json. Add it to the silo plan first.");
  // Until a site has src/lib/seo/held.json the audit keeps the rule it always had.
  if (!ctx.adopted) {
    const early = releaseTooEarly(plan.silo, p, ctx.today);
    if (early) ctx.fail("plan/release-early", page.url, `${early} Build it when its release is due.`);
  }
  const planBrief = brief ?? byPath(plan.briefs, page.plannedPath);
  if (!planBrief) return ctx.fail("plan/brief-missing", page.url, `No brief in docs/briefs/ for ${p}.`);
  if (page.isTranslation) {
    checkMedia(ctx, page, planBrief);
    checkEntitySchema(ctx, page, planBrief);
    checkExternalLinks(ctx, page, planBrief);
    if (page.type !== "home") checkInternalLinkNearTop(ctx, page);
    return undefined;
  }
  checkBrief(ctx, page, brief);
  const waived = { ...plan.decisions["*"], ...plan.decisions[p] };
  checkSemantics(ctx, page, brief, waived);
  plan.brands ??= brands(plan.briefs.values());
  checkAiInputs(ctx, page, brief, { silo: plan.silo, waived, brand: plan.brands, pathOf: (href) => sameSitePath(ctx, page.url, href) });
  checkExternalLinks(ctx, page, brief);
  if (page.type !== "home") checkInternalLinkNearTop(ctx, page);
  return undefined;
}

function checkSitemapAndOrphans(ctx, pages, inbound) {
  const byUrl = new Map(pages.map((p) => [p.url, p]));
  for (const url of ctx.sitemapSet) {
    const page = byUrl.get(url);
    if (page && isNoindex(page)) ctx.fail("tech/sitemap-noindex", url, "In the sitemap but set to noindex.");
    if (new URL(url).pathname !== "/" && (inbound.get(url)?.size ?? 0) === 0) ctx.fail("tech/orphan", url, "No internal link points to this page.");
  }
  for (const page of pages) {
    if (!isNoindex(page) && !ctx.sitemapSet.has(page.url)) ctx.fail("tech/not-in-sitemap", page.url, "Indexable page missing from sitemap.xml.");
  }
}

// Threaded WebAssembly runs only on a page that sends COEP, so a page that holds the tool may (Milind, 2026-12-29, bgremoverbulk.com: two photos take 8.5 s with it and 31.5 s without).
// Every other page is looked at too: the home page is often the tool, and would no longer give a site-wide header away.
export async function checkSecurityHeaders(ctx, pages) {
  const home = new URL("/", ctx.base).href;
  const res = await fetchRaw(home);
  const holdsTool = (root) => root.querySelector("[data-tool]") !== null;
  for (const message of headerProblems(res.headers, { holdsTool: holdsTool(parsePage(res.body).root) })) ctx.fail("tech/security-headers", home, message);
  const isolated = pages.filter((p) => p.url !== home && p.headers.get("cross-origin-embedder-policy") && !holdsTool(p.root));
  if (isolated.length > 0) ctx.fail("tech/security-headers", isolated[0].url, `Cross-Origin-Embedder-Policy is set on ${isolated.length} page(s) without the tool; it blocks ad iframes. Set it only on pages that hold the tool ([data-tool]).`);
}

async function checkLaunchFiles(ctx, pages) {
  const adsOn = pages.some((p) => p.root.querySelector("body")?.getAttribute("data-ads") !== "off");
  if (!adsOn) return;
  const res = await fetchRaw(new URL("/ads.txt", ctx.base).href);
  if (res.status !== 200 || !res.body.trim()) ctx.fail("ads/ads-txt", "/ads.txt", "Ads are on but ads.txt is empty or missing.");
}

// An adopted site's release plan must be whole before its held pages mean anything: no plan, two plans, no `releases` or a misspelt key fail here.
function releasePlanProblems(ctx, root) {
  const planCtx = createContext(root);
  checkAdoptedPlan(planCtx);
  for (const p of planCtx.problems) ctx.fail("plan/release-plan", p.file, p.message);
}

// Held pages: the normal build must not hold one, the second build must hold every one. Nothing here runs before a site adopts them.
async function heldChecks(ctx, pages, plan, options) {
  if (!ctx.adopted) {
    if (options.include) ctx.fail("plan/release-plan", "src/lib/seo/held.json", "--held audits the build with held pages, but this site hasn't adopted them (no src/lib/seo/held.json).");
    return;
  }
  if (options.include) {
    prepareHeldPages(ctx, pages, plan.held);
    if (plan.release) checkHeldOrphans(ctx, pages, plan.release, plan.held);
    return;
  }
  await checkHeldLeaks(ctx, pages, plan.held, { dist: options.dist ?? path.join(options.root, "dist"), release: plan.release });
}

// The parity check is part of the audit, so no site that replaces another can leave it out (3.8.0). The held build and the
// builds on invented dates (site-kit batches) are the same pages again.
async function checkParity(ctx, root, options, pages) {
  if (options.held === "include" || options.releasePlan) return;
  const crawled = new Map(pages.map((p) => [new URL(p.url).pathname, { status: 200, body: p.html, headers: p.headers }]));
  const parity = await runParity(ctx.base, { root, crawled });
  ctx.notes.push(...(parity ? [parity.summary] : []));
  for (const p of parity?.problems ?? []) ctx.fail(`parity/${p.kind}`, p.page, p.message);
}

export async function runAudit(base, options = {}) {
  const problems = [];
  const ctx = { base, launch: options.launch === true, notes: [], maxFileBytes: options.maxFileBytes ?? 50_000_000, fail: (rule, url, message) => problems.push({ rule, url, message }) };
  const root = options.root ?? process.cwd();
  const plan = loadPlan(root, options.releasePlan);
  ctx.adopted = plan.adopted;
  if (plan.adopted && !options.releasePlan) releasePlanProblems(ctx, root);
  const config = auditConfig(root);
  ctx.paragraphLimits = paragraphLimits(config);
  ctx.adAboveTool = config.adAboveTool === true;
  ctx.lengthLimits = lengthLimits(config);
  const sitemap = await loadSitemap(ctx);
  const productionOrigin = sitemap[0] ? new URL(sitemap[0]).origin : null;
  ctx.mapper = makeMapper(base, productionOrigin);
  ctx.productionUrl = (local) => (productionOrigin ? new URL(new URL(local).pathname, productionOrigin).href : local);
  ctx.sitemapSet = new Set(sitemap.map((u) => ctx.mapper.toLocal(u)));
  const include = options.held === "include";
  const seeds = include && ctx.adopted ? heldSeeds(ctx, plan.held) : [];
  const { pages, inbound } = await crawl(ctx, [new URL("/", base).href, ...ctx.sitemapSet, ...seeds]);
  await heldChecks(ctx, pages, plan, { ...options, root, include });
  markPlanned(ctx, pages, plan.silo, movedPages(root));
  for (const page of pages) await checkPage(ctx, page, plan);
  checkDuplicates(ctx, pages.filter((p) => !isNoindex(p)), "title", "onpage/duplicate-title");
  checkNearDuplicateTitles(ctx, pages.filter((p) => !isNoindex(p)));
  checkDuplicates(ctx, pages.filter((p) => !isNoindex(p)), "description", "onpage/duplicate-description");
  checkSitemapAndOrphans(ctx, pages, inbound);
  checkLinkGraph(ctx, pages, plan.briefs);
  await checkHreflang(ctx, pages);
  await checkImageRules(ctx, pages);
  checkSimilarity(ctx, pages);
  checkLeanContent(ctx, pages, plan.briefs, loadText(root));
  await checkSoft404(ctx);
  await checkRobots(ctx);
  await checkManifest(ctx);
  await checkFaviconIco(ctx);
  await checkSvgFavicon(ctx);
  await checkShareImages(ctx, pages);
  await checkSecurityHeaders(ctx, pages);
  if (ctx.launch) {
    await checkLaunchFiles(ctx, pages);
    await checkIndexNowKey(ctx, root);
    await checkAgentReadiness(ctx, { markdown: !isPreviewHost(base) });
  }
  await checkParity(ctx, root, options, pages);
  return { problems: withoutMovedSkips(problems, pages), pages: pages.length, notes: ctx.notes };
}

export function formatProblems(problems) {
  const byRule = new Map();
  for (const p of problems) byRule.set(p.rule, [...(byRule.get(p.rule) ?? []), p]);
  return [...byRule]
    .map(([rule, list]) => `${rule} (${list.length})\n${list.map((p) => `  ${p.url}  ${p.message}`).join("\n")}`)
    .join("\n\n");
}
