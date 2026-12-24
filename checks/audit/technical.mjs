import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { auditConfig } from "../../bin/config.mjs";
import { checkKey, liveKeyProblem } from "../../assets/indexnow.mjs";
import { fetchRaw, follow } from "./fetch.mjs";
import { isNoindex, jsonLd, meta, parsePage, walkJson } from "./html.mjs";

export async function checkSoft404(ctx) {
  const probe = new URL(`/audit-missing-page-${Date.now()}/`, ctx.base).href;
  const res = await fetchRaw(probe);
  if (res.status !== 404) ctx.fail("tech/soft-404", probe, `A missing page returned ${res.status}, not 404.`);
}

export async function checkRobots(ctx) {
  const res = await fetchRaw(new URL("/robots.txt", ctx.base).href);
  if (res.status !== 200) return ctx.fail("tech/robots", "/robots.txt", `robots.txt returned ${res.status}.`);
  if (!/^sitemap:\s*\S+/im.test(res.body)) ctx.fail("tech/robots", "/robots.txt", "robots.txt has no Sitemap: line.");
  if (/^disallow:\s*\/\s*$/im.test(res.body)) ctx.fail("tech/robots", "/robots.txt", "robots.txt blocks the whole site.");
  return undefined;
}

const LOC = /<loc>\s*([^<\s]+)\s*<\/loc>/g;

export function locsOf(xml) {
  return [...xml.matchAll(LOC)].map((m) => m[1]);
}

async function loadChild(ctx, loc) {
  const { pathname, search } = new URL(loc);
  const res = await fetchRaw(new URL(pathname + search, ctx.base).href);
  if (res.status === 200) return locsOf(res.body);
  ctx.fail("tech/sitemap", loc, `Child sitemap ${loc} returned ${res.status}.`);
  return [];
}

export async function loadSitemap(ctx) {
  const res = await fetchRaw(new URL("/sitemap.xml", ctx.base).href);
  if (res.status !== 200) {
    ctx.fail("tech/sitemap", "/sitemap.xml", `sitemap.xml returned ${res.status}.`);
    return [];
  }
  if (!/<sitemapindex[\s>]/.test(res.body)) return locsOf(res.body);
  const children = [];
  for (const loc of locsOf(res.body)) children.push(...(await loadChild(ctx, loc)));
  return [...new Set(children)];
}

export function checkHead(ctx, page) {
  const { root, url } = page;
  const canonical = meta(root, 'link[rel="canonical"]', "href");
  // A noindex page may point its canonical at the page it duplicates (pagination page 2+).
  const expected = isNoindex(page) ? null : ctx.productionUrl(url);
  if (!canonical) ctx.fail("tech/canonical", url, "No canonical link.");
  else if (!/^https:\/\//.test(canonical) || canonical.includes("?")) ctx.fail("tech/canonical", url, `Canonical must be absolute https with no query: ${canonical}`);
  else if (expected && canonical !== expected) ctx.fail("tech/canonical", url, `Canonical ${canonical} isn't this page (${expected}).`);
  if (!root.querySelector("html")?.getAttribute("lang")) ctx.fail("tech/lang", url, "<html> has no lang attribute.");
  if (!meta(root, 'meta[name="viewport"]')) ctx.fail("tech/viewport", url, "No viewport meta tag.");
  if (!meta(root, 'meta[property="og:image"]')) ctx.fail("tech/og", url, "No og:image.");
  if (!meta(root, 'meta[name="twitter:card"]')) ctx.fail("tech/og", url, "No twitter:card.");
  if (!root.querySelector('link[rel="manifest"]')) ctx.fail("tech/pwa", url, "No web app manifest link.");
  checkFaviconLinks(ctx, page);
  return canonical;
}

export function checkFaviconLinks(ctx, { root, url }) {
  if (!root.querySelector('link[rel~="icon"]')) return ctx.fail("tech/favicon", url, "No favicon link.");
  if (!root.querySelector('link[rel~="icon"][sizes="96x96"]')) ctx.fail("tech/favicon", url, 'No 96x96 PNG favicon link (Google Search shows favicons at multiples of 48 px). Link /icons/favicon-96.png, which `site-kit assets` writes.');
  if (!meta(root, 'meta[name="apple-mobile-web-app-title"]')) ctx.fail("tech/favicon", url, "No apple-mobile-web-app-title meta (the name under the icon on an iPhone home screen).");
  return undefined;
}

export async function checkFaviconIco(ctx) {
  const res = await fetchRaw(new URL("/favicon.ico", ctx.base).href);
  const { type } = res;
  if (res.status !== 200 || !/image\//.test(type)) ctx.fail("tech/favicon", "/favicon.ico", `/favicon.ico returned ${res.status} ${type}. Browsers and crawlers request it without a link; \`site-kit assets\` writes public/favicon.ico.`);
}

/** The IndexNow key: site-kit.config.json `indexnow.key`, else a public/<key>.txt that holds its own name. */
function findIndexNowKey(root) {
  const configured = auditConfig(root).indexnow?.key;
  if (configured) return checkKey(configured);
  const dir = path.join(root, "public");
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const bare = names.map((n) => n.replace(/\.txt$/, "")).find((n) => n !== "robots" && /^[A-Za-z0-9-]{8,128}$/.test(n) && names.includes(`${n}.txt`) && readFileSync(path.join(dir, `${n}.txt`), "utf8").trim() === n);
  return bare ?? null;
}

export async function checkIndexNowKey(ctx, root) {
  let key;
  try {
    key = findIndexNowKey(root);
  } catch (error) {
    return ctx.fail("tech/indexnow-key", "/", error.message);
  }
  if (!key) return ctx.fail("tech/indexnow-key", "/", 'No IndexNow key. Add "indexnow": { "key": "..." } to site-kit.config.json (or a public/<key>.txt holding the key), then run site-kit indexnow key after the build.');
  const problem = await liveKeyProblem({ origin: ctx.base, key });
  if (problem) ctx.fail("tech/indexnow-key", `/${key}.txt`, problem);
  return undefined;
}

// The root, or a locale home: a page whose x-default alternate is the root ("/es" on a site with "/" in English).
function isHomePage(page) {
  if (new URL(page.url).pathname === "/") return true;
  const fallback = page.root.querySelector('link[rel="alternate"][hreflang="x-default"]')?.getAttribute("href");
  return fallback ? new URL(fallback, page.url).pathname === "/" : false;
}

export function checkStructuredData(ctx, page) {
  const blocks = jsonLd(page.root);
  if (blocks.length === 0) return ctx.fail("tech/schema", page.url, "No JSON-LD on the page.");
  const defined = new Set();
  const referenced = new Set();
  const types = new Set();
  for (const block of blocks) {
    if (!block.ok) ctx.fail("tech/schema", page.url, `JSON-LD doesn't parse: ${block.error}`);
    else walkJson(block.value, (node) => collect(node, { defined, referenced, types }));
  }
  for (const ref of referenced) if (!defined.has(ref)) ctx.fail("tech/schema", page.url, `JSON-LD references ${ref}, which isn't defined on the page.`);
  if (!isHomePage(page) && !types.has("BreadcrumbList")) ctx.fail("tech/schema", page.url, "No BreadcrumbList schema.");
  if (![...types].some((t) => /Page$/.test(t))) ctx.fail("tech/schema", page.url, "No WebPage-type node.");
  return types;
}

function collect(node, sets) {
  const keys = Object.keys(node);
  const id = node["@id"];
  if (typeof id === "string") (keys.length === 1 ? sets.referenced : sets.defined).add(id);
  const type = node["@type"];
  for (const t of Array.isArray(type) ? type : [type]) if (typeof t === "string") sets.types.add(t);
}

export async function checkQueryCanonical(ctx, page, canonical) {
  if (!canonical) return;
  const variant = new URL(page.url);
  variant.searchParams.set("utm_source", "audit");
  const res = await follow(variant.href);
  const match = res.body.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/);
  if (res.status !== 200 || !match || match[1] !== canonical) ctx.fail("tech/query-canonical", variant.href, "A query-string variant doesn't canonicalize to the clean URL.");
}

function hreflangLinks(root) {
  return root.querySelectorAll('link[rel="alternate"][hreflang]').map((l) => ({ lang: l.getAttribute("hreflang"), href: l.getAttribute("href") }));
}

// An alternate the crawl never reached (a sitemap that lists only the default locale, with no <a> to the others) is fetched, so a page that does link back isn't reported.
async function addUncrawled(ctx, map) {
  const missing = new Set([...map.values()].flat().map((a) => a.href).filter((href) => !map.has(href)));
  for (const href of missing) {
    const res = await follow(ctx.mapper.toLocal(href));
    if (res.status === 200 && res.type.includes("html")) map.set(href, hreflangLinks(parsePage(res.body).root));
  }
}

export async function checkHreflang(ctx, pages) {
  const map = new Map();
  for (const p of pages) {
    const alts = hreflangLinks(p.root);
    if (alts.length > 0) map.set(ctx.productionUrl(p.url), alts);
  }
  const crawled = [...map.entries()];
  await addUncrawled(ctx, map);
  for (const [url, alts] of crawled) {
    if (!alts.some((a) => a.lang === "x-default")) ctx.fail("tech/hreflang", url, "hreflang set has no x-default.");
    for (const alt of alts) {
      const back = map.get(alt.href);
      if (alt.href !== url && !(back ?? []).some((b) => b.href === url)) ctx.fail("tech/hreflang", url, `${alt.href} doesn't link back with hreflang.`);
    }
  }
}

export async function checkManifest(ctx) {
  const res = await fetchRaw(new URL("/manifest.webmanifest", ctx.base).href);
  if (res.status !== 200) return ctx.fail("tech/pwa", "/manifest.webmanifest", `Manifest returned ${res.status}.`);
  const sizes = (JSON.parse(res.body).icons ?? []).map((i) => i.sizes);
  for (const size of ["192x192", "512x512"]) if (!sizes.includes(size)) ctx.fail("tech/pwa", "/manifest.webmanifest", `Manifest has no ${size} icon.`);
  const sw = await fetchRaw(new URL("/sw.js", ctx.base).href);
  if (sw.status !== 200) ctx.fail("tech/pwa", "/sw.js", "No service worker at /sw.js.");
  return undefined;
}

function linkTargets(header, rel) {
  return header
    .split(/,(?=\s*<)/)
    .filter((part) => (/;\s*rel="?([^";]+)"?/i.exec(part)?.[1] ?? "").toLowerCase().split(/\s+/).includes(rel))
    .map((part) => /<([^>]*)>/.exec(part)?.[1])
    .filter(Boolean);
}

export async function checkAgentReadiness(ctx, { markdown = false } = {}) {
  const robots = await fetchRaw(new URL("/robots.txt", ctx.base).href);
  if (!/^content-signal:[ \t]*\S/im.test(robots.body)) ctx.fail("agent/content-signals", "/robots.txt", "robots.txt has no Content-Signal line. site-kit's robotsTxt() writes one; set contentSignal in SITE to change the values.");
  const home = new URL("/", ctx.base).href;
  const res = await follow(home);
  const [described] = linkTargets(res.headers.get("link") ?? "", "describedby");
  if (!described) ctx.fail("agent/link-header", home, 'No Link header with rel="describedby" on the homepage (agents use it to find llms.txt). site-kit\'s securityHeaders() sends one.');
  else if ((await follow(new URL(described, res.url).href)).status !== 200) ctx.fail("agent/link-header", home, `The Link header's describedby target ${described} doesn't return 200.`);
  if (!markdown) return;
  const md = await fetch(home, { headers: { Accept: "text/markdown", "Cache-Control": "no-cache", "User-Agent": "workflow-site-audit" } });
  if (!(md.headers.get("content-type") ?? "").includes("text/markdown")) ctx.fail("agent/markdown", home, "Asking for Accept: text/markdown didn't return markdown. Serve it with site-kit's Worker: run `site-kit markdown` after the build and set wrangler's main to node_modules/@milindkusahu/site-kit/dist/agent/worker.js (see the site-kit README, \"Markdown for agents\"). No Cloudflare Pro plan needed.");
}
