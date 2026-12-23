// Held pages (a page whose release has no liveOn yet, see checks/plan/held.mjs). The normal build must not contain
// one: plan/held-page-leak. The second build (held: "include") must contain every one, as noindex and outside the
// sitemap, and it then checks them like live pages: the audit treats them as indexable once that is proven.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { heldFiles, heldNames, releaseDates } from "../plan/held.mjs";
import { fetchRaw } from "./fetch.mjs";
import { jsonLd, walkJson } from "./html.mjs";
import { pathKey } from "./paths.mjs";

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether text names the address: "/a/" matches "/a", "/a/", "/a/." and "/a?x" but not "/a/b/", "/a-b" or "/a.png". */
export function mentions(text, heldPath) {
  const spellings = new Set([pathKey(heldPath), pathKey(encodeURI(heldPath)), pathKey(safeDecode(heldPath))]);
  return [...spellings].some((key) => new RegExp(`(?<![\\w/.%-])${escape(key)}(?:/(?![\\w%-])|(?![\\w/.%-]))`).test(text));
}

function safeDecode(value) {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

// Absolute links to this site (local and production origin) read as the path, so https://example.com/a/ names /a/.
const ownText = (ctx, text) => text.replaceAll(ctx.base.replace(/\/$/, ""), "").replaceAll(new URL(ctx.productionUrl(new URL("/", ctx.base).href)).origin, "");

const markdownTwin = (p) => (p.endsWith("/") ? `${p}index.md` : `${p}.md`);
const robotsMeta = (page) => page.root.querySelector('meta[name="robots"]');

async function servedProblems(ctx, held) {
  for (const p of held) {
    for (const [what, where] of [["page", p], ["Markdown copy", markdownTwin(p)]]) {
      const res = await fetchRaw(new URL(where, ctx.base).href);
      if (res.status === 200) ctx.fail("plan/held-page-leak", new URL(where, ctx.base).href, `The ${what} of held page ${p} is served. A held page returns 404 until its release has a liveOn.`);
    }
  }
}

async function listingProblems(ctx, held) {
  const llms = await fetchRaw(new URL("/llms.txt", ctx.base).href);
  const sitemapPaths = [...ctx.sitemapSet].map((u) => ctx.mapper.pathOf(u));
  for (const p of held) {
    if (sitemapPaths.some((s) => pathKey(s) === pathKey(p))) ctx.fail("plan/held-page-leak", p, `Held page ${p} is in the sitemap.`);
    if (llms.status === 200 && mentions(ownText(ctx, llms.body), p)) ctx.fail("plan/held-page-leak", "/llms.txt", `llms.txt lists held page ${p}.`);
  }
}

const URL_ATTRS = "[href], [src], [poster], [action], [data-src], [data-href], link[href], meta[content]";

// Where each address in an attribute points once resolved against the page and the site's origins ("held/", "../held/", "//host/held/").
function resolvedPaths(ctx, page) {
  const origins = new Set([new URL(ctx.base).origin, new URL(ctx.productionUrl(new URL("/", ctx.base).href)).origin]);
  const paths = new Set();
  for (const el of page.root.querySelectorAll(URL_ATTRS)) {
    for (const value of [el.getAttribute("href"), el.getAttribute("src"), el.getAttribute("poster"), el.getAttribute("action"), el.getAttribute("data-src"), el.getAttribute("data-href"), el.getAttribute("content")]) {
      if (!value || value.startsWith("#") || /^(mailto|tel|data|javascript):/i.test(value)) continue;
      try {
        const url = new URL(value.trim(), page.url);
        if (origins.has(url.origin)) paths.add(pathKey(safeDecode(url.pathname)));
      } catch { /* not an address */ }
    }
  }
  return paths;
}

function mentionProblems(ctx, pages, held) {
  for (const page of pages) {
    const resolved = resolvedPaths(ctx, page);
    for (const p of held) {
      if (resolved.has(pathKey(p)) && !mentions(ownText(ctx, page.html), p)) ctx.fail("plan/held-page-leak", page.url, `The page links to held address ${p} with a relative or protocol-relative address. Render the link as plain text until it is live.`);
    }
    for (const p of held) {
      if (mentions(ownText(ctx, page.html), p)) ctx.fail("plan/held-page-leak", page.url, `The page links or mentions held address ${p} (link, hreflang, schema or text). Render the link as plain text until it is live.`);
    }
  }
}

const TEXT_FILE = /\.(html?|m?js|cjs|json|txt|xml|md|css|map|svg|webmanifest|rss|atom|csv)$|(^|\/)(_redirects|_headers)$/;
const SKIP_DIRS = new Set(["node_modules", ".git"]);

function textFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : textFiles(full);
    return TEXT_FILE.test(entry.name) && statSync(full).size < 20_000_000 ? [full] : [];
  });
}

/** Whether text holds the held page's name as a whole phrase, ignoring case and runs of spaces. */
export function namesIn(text, name) {
  const phrase = escape(name.trim()).replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

const isHtml = (rel) => /\.html?$/.test(rel);

function allFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : allFiles(full);
    return [full];
  });
}

const slugOf = (p) => pathKey(p).split("/").filter(Boolean).at(-1) ?? "";

// A file whose name carries a held slug, or that the held page declares (files), is public while the page is 404.
// It stays when a live page uses it.
function ownedFileProblems(ctx, dir, owners, pages) {
  const used = (rel) => pages.some((p) => p.html.includes(`/${rel}`) || p.html.includes(`"${rel}"`));
  for (const full of allFiles(dir)) {
    const rel = path.relative(dir, full).split(path.sep).join("/");
    const hit = owners.find((o) => (o.file ? pathKey(`/${rel}`) === pathKey(o.file) : slugOf(o.path).length >= 4 && !isHtml(rel) && new RegExp(`(?<![a-z0-9])${escape(slugOf(o.path))}(?![a-z0-9])`, "i").test(rel)));
    if (hit && !used(rel)) ctx.fail("plan/held-page-leak", rel, `Built file ${rel} belongs to held page ${hit.path} (its name carries the slug, or the plan lists it) and no live page uses it. Leave it out of the normal build.`);
  }
}

/** Every built file: text files for addresses and names (scripts, JSON, search index, service worker, sitemaps, _redirects), and every file by its name. */
function builtFileProblems(ctx, built, held, release) {
  const { dir, pages } = built;
  if (!dir) return ctx.fail("plan/held-dist-missing", "dist", "Held pages exist, but no build folder was given, so no built file was checked. Pass dist to runAudit (or --dist <folder> to site-kit audit).");
  if (!existsSync(dir)) return ctx.fail("plan/held-dist-missing", dir, `Held pages exist, but the build folder ${dir} isn't there, so no built file was checked. Pass --dist <folder> (the folder the audited build was written to).`);
  const names = heldNames(release);
  for (const file of textFiles(dir)) {
    const text = readFileSync(file, "utf8");
    const rel = path.relative(dir, file).split(path.sep).join("/");
    for (const p of held) if (mentions(ownText(ctx, text), p)) ctx.fail("plan/held-page-leak", rel, `Built file ${rel} holds the address of held page ${p} (script, data, redirect, search index, service worker or sitemap). Leave it out of the normal build.`);
    if (isHtml(rel)) continue;
    for (const { path: p, name } of names) if (namesIn(text, name)) ctx.fail("plan/held-page-leak", rel, `Built file ${rel} names held page ${p} ("${name}"). A count or claim must come from the live list.`);
  }
  const owners = [...held].map((p) => ({ path: p })).concat(heldFiles(release).map((f) => ({ path: f.path, file: f.file })));
  ownedFileProblems(ctx, dir, owners, pages);
}

// Where a held page's name is a leak: a heading, the title, a meta tag, JSON-LD, menus and footers, and a bare list item,
// card or link (the element's text is little more than the name). Naming a tool inside a sentence before it is live is normal.
const ALWAYS = "title, meta[content], script[type='application/ld+json'], h1, h2, h3, h4, h5, h6, nav, header, footer, aside";
const BARE = "li, dd, dt, td, th, a, button, summary, figcaption, option, label";
const BARE_MAX_WORDS = 4;

function nameLeak(page, name) {
  const textOf = (el) => el.getAttribute?.("content") ?? el.textContent;
  if (page.root.querySelectorAll(ALWAYS).some((el) => namesIn(textOf(el), name))) return "a heading, title, meta tag, JSON-LD, menu or footer";
  const extra = (el) => el.textContent.replace(new RegExp(escape(name.trim()).replace(/\s+/g, "\\s+"), "giu"), " ").split(/\s+/).filter(Boolean).length;
  const bare = page.root.querySelectorAll(BARE).find((el) => namesIn(el.textContent, name) && extra(el) < BARE_MAX_WORDS);
  return bare ? "a bare list item, card or link" : null;
}

function nameProblems(ctx, pages, names) {
  for (const page of pages) {
    for (const { path: p, name } of names) {
      const where = nameLeak(page, name);
      if (where) ctx.fail("plan/held-page-leak", page.url, `The page names held page ${p} ("${name}") in ${where}. A sentence may name it; a list, count or menu comes from the live list.`);
    }
  }
}

/** A page of a live later release is published on its release's liveOn, not on the day it was built. */
function publishedProblems(ctx, pages, release) {
  const dates = releaseDates(release);
  for (const page of pages) {
    const liveOn = dates[ctx.mapper.pathOf(page.url)];
    if (!liveOn) continue;
    for (const block of jsonLd(page.root)) {
      if (!block.ok) continue;
      walkJson(block.value, (node) => {
        if (typeof node.datePublished === "string" && node.datePublished.slice(0, 10) !== liveOn) ctx.fail("plan/published-date", page.url, `datePublished is ${node.datePublished}, but its release went live on ${liveOn}. "Published" is the liveOn, not the build date.`);
      });
    }
  }
}

/** Normal build. options: { dist: folder of the built files, release: the release plan }. */
export async function checkHeldLeaks(ctx, pages, held, options = {}) {
  const names = heldNames(options.release);
  if (options.release) publishedProblems(ctx, pages, options.release);
  if (held.size === 0) return;
  await servedProblems(ctx, [...held]);
  await listingProblems(ctx, [...held]);
  mentionProblems(ctx, pages, [...held]);
  nameProblems(ctx, pages, names);
  builtFileProblems(ctx, { dir: options.dist, pages }, held, options.release);
}

/** The urls the second build crawls even when nothing links to them. */
export const heldSeeds = (ctx, held) => [...held].map((p) => new URL(p, ctx.base).href);

/**
 * The second build. Proves each held page is built, noindex and not in the sitemap, then lets the page count as
 * indexable for every other check, and as in the sitemap (the real sitemap was just proven not to hold it).
 */
export function prepareHeldPages(ctx, pages, held) {
  const byPath = new Map(pages.map((p) => [pathKey(ctx.mapper.pathOf(p.url)), p]));
  const sitemapPaths = new Set([...ctx.sitemapSet].map((u) => pathKey(ctx.mapper.pathOf(u))));
  for (const p of held) {
    const page = byPath.get(pathKey(p));
    if (!page) {
      ctx.fail("plan/held-page-missing", p, `Held page ${p} isn't in this build. The second build (SITE_KIT_HELD=include) must contain every held page.`);
      continue;
    }
    const robots = robotsMeta(page);
    if (!(robots?.getAttribute("content") ?? "").includes("noindex")) ctx.fail("plan/held-page-indexable", page.url, `Held page ${p} isn't noindex in the second build.`);
    if (sitemapPaths.has(pathKey(p))) ctx.fail("plan/held-page-indexable", page.url, `Held page ${p} is in the sitemap.`);
    robots?.setAttribute("content", "index, follow");
    page.isHeld = true;
    ctx.sitemapSet.add(page.url);
  }
}

const inSentence = (a) => {
  for (let node = a.parentNode; node; node = node.parentNode) if (node.rawTagName?.toLowerCase() === "p") return true;
  return false;
};

function proseLinksTo(ctx, page) {
  return new Set(page.main.querySelectorAll("a[href]").filter(inSentence).map((a) => a.getAttribute("href") ?? "").filter((h) => h && !h.startsWith("#") && ctx.mapper.isInternal(h)).map((h) => pathKey(ctx.mapper.pathOf(ctx.mapper.toLocal(h)))));
}

/**
 * No orphans: on its day, each page of a held batch needs a link inside a sentence from a page of an earlier release,
 * which is live by then. Run on the second build, where every page exists, so a wrong order is found when it is built.
 */
export function checkHeldOrphans(ctx, pages, release, held) {
  const releaseOf = new Map();
  for (const p of release.pages ?? []) for (const path of [p.path, ...(p.translations ?? [])]) releaseOf.set(pathKey(path), p.release ?? 1);
  const rel = (path) => releaseOf.get(pathKey(path)) ?? 1;
  // A translation is reached by its language link and hreflang, not by a sentence in another page.
  const translations = new Set((release.pages ?? []).flatMap((p) => [...(p.translations ?? []), ...(p.translationOf ? [p.path] : [])]).map(pathKey));
  const links = pages.map((page) => ({ path: pathKey(ctx.mapper.pathOf(page.url)), to: proseLinksTo(ctx, page) }));
  for (const p of [...held].filter((h) => !translations.has(pathKey(h)))) {
    const earlier = links.filter((l) => rel(l.path) < rel(p) && l.to.has(pathKey(p)));
    if (earlier.length === 0) ctx.fail("plan/held-page-orphan", p, `Held page ${p} (release ${rel(p)}) has no link inside a sentence from a page of an earlier release. It would go live as an orphan: link to it from a page that is live before it.`);
  }
}
