// Held pages (a page whose release has no liveOn yet, see checks/plan/held.mjs). The normal build must not contain
// one: plan/held-page-leak. The second build (held: "include") must contain every one, as noindex and outside the
// sitemap, and it then checks them like live pages: the audit treats them as indexable once that is proven.
// A check here that has nothing to read says so (plan/held-dist-wrong, plan/held-file-unread, the notes), never "fine".
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { heldFiles, heldNames, releaseDates } from "../plan/held.mjs";
import { addressKey } from "../plan/util.mjs";
import { fetchRaw, follow } from "./fetch.mjs";
import { jsonLd, walkJson } from "./html.mjs";

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function safeDecode(value) {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

/** Whether text names the address: "/a/" matches "/a", "/A/", "/a/", "/a/." and "/a?x" but not "/a/b/", "/a-b" or "/a.png". Percent-encoded spellings count. */
export function mentions(text, heldPath) {
  const key = addressKey(heldPath);
  const spellings = new Set([key, encodeURI(key)]);
  return [...spellings].some((spelling) => new RegExp(`(?<![\\w/.%-])${escape(spelling)}(?:/index\\.(?:html?|md)(?![\\w-])|\\.(?:html?|md)(?![\\w-])|/(?![\\w%-])|(?![\\w/.%-]))`, "i").test(text));
}

// Every way a link to this site is written: http or https, with or without www, in the local and the production origin.
function siteHosts(ctx) {
  const bare = (origin) => new URL(origin).host.replace(/^www\./i, "").toLowerCase();
  return new Set([bare(ctx.base), bare(ctx.productionUrl(new URL("/", ctx.base).href))]);
}

const ownOrigin = (ctx) => new RegExp(`(?:https?:)?//(?:www\\.)?(?:${[...siteHosts(ctx)].map(escape).join("|")})(?=[/?#"'\\s)>]|$)`, "gi");
// Absolute links to this site read as the path, so HTTP://WWW.example.com/a/ names /a/.
const ownText = (ctx, text) => text.replace(ownOrigin(ctx), "");

const robotsMeta = (page) => page.root.querySelector('meta[name="robots"]');

// Where a held page could answer: the page, its Markdown and HTML twins, with and without the slash, in other casing.
function variantsOf(heldPath) {
  const key = addressKey(heldPath);
  const dir = key === "/" ? "/" : `${key}/`;
  return [dir, key, `${dir}index.md`, `${dir}index.html`, `${key}.md`, `${key}.html`, dir.toUpperCase(), `${dir.toUpperCase()}index.html`].filter((v, i, all) => all.indexOf(v) === i);
}

async function servedProblems(ctx, held) {
  for (const p of held) {
    for (const where of variantsOf(p)) {
      const res = await follow(new URL(encodeURI(where), ctx.base).href);
      if (res.status === 200) ctx.fail("plan/held-page-leak", new URL(where, ctx.base).href, `The ${where.endsWith(".md") ? "Markdown copy" : "page"} ${where} of held page ${p} is served (${res.hops.length ? "after a redirect" : "200"}). A held page returns 404 until its release has a liveOn.`);
    }
  }
}

async function listingProblems(ctx, held) {
  const llms = await fetchRaw(new URL("/llms.txt", ctx.base).href);
  const sitemapKeys = [...ctx.sitemapSet].map((u) => addressKey(ctx.mapper.pathOf(u)));
  for (const p of held) {
    if (sitemapKeys.includes(addressKey(p))) ctx.fail("plan/held-page-leak", p, `Held page ${p} is in the sitemap.`);
    if (llms.status === 200 && mentions(ownText(ctx, llms.body), p)) ctx.fail("plan/held-page-leak", "/llms.txt", `llms.txt lists held page ${p}.`);
  }
}

const URL_ATTRS = "[href], [src], [poster], [action], [data-src], [data-href], link[href], meta[content]";
const URL_VALUES = ["href", "src", "poster", "action", "data-src", "data-href", "content"];

// Where each address in an attribute points once resolved against the page ("held/", "../held/", "//host/held/", "http://www.host/held/").
function resolvedPaths(ctx, page) {
  const hosts = siteHosts(ctx);
  const paths = new Set();
  for (const el of page.root.querySelectorAll(URL_ATTRS)) {
    for (const value of URL_VALUES.map((name) => el.getAttribute(name))) {
      if (!value || value.startsWith("#") || /^(mailto|tel|data|javascript):/i.test(value)) continue;
      try {
        const url = new URL(value.trim(), page.url);
        if (hosts.has(url.host.replace(/^www\./i, "").toLowerCase())) paths.add(addressKey(url.pathname));
      } catch { /* not an address */ }
    }
  }
  return paths;
}

function mentionProblems(ctx, pages, held) {
  for (const page of pages) {
    const resolved = resolvedPaths(ctx, page);
    const text = ownText(ctx, page.html);
    for (const p of held) {
      if (mentions(text, p)) ctx.fail("plan/held-page-leak", page.url, `The page links or mentions held address ${p} (link, hreflang, schema or text). Render the link as plain text until it is live.`);
      else if (resolved.has(addressKey(p))) ctx.fail("plan/held-page-leak", page.url, `The page links to held address ${p} with a relative, protocol-relative or other-host address. Render the link as plain text until it is live.`);
    }
  }
}

const BINARY_EXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|woff2?|ttf|otf|eot|mp[34]|webm|mov|ogg|wav|wasm|pdf|zip|br|7z|rar|bin|psd)$/i;
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const MAX_FILE_BYTES = 50_000_000;

function allFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : allFiles(full);
    return [full];
  });
}

/** Whether text holds the held page's name as a whole phrase, ignoring case and runs of spaces. */
export function namesIn(text, name) {
  const phrase = escape(name.trim()).replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

// The text of a built file: read as text unless it is a known binary type or holds NUL bytes; .gz is unzipped first.
// Returns { text } or { skipped: "binary" | "unreadable" }.
function readBuilt(file, maxBytes) {
  let size;
  try {
    size = statSync(file).size;
  } catch (error) {
    return { skipped: "unreadable", why: error.code ?? "can't be read" };
  }
  if (size > maxBytes) return { skipped: "unreadable", why: `larger than ${maxBytes} bytes` };
  const gz = /\.gz$/i.test(file);
  if (!gz && BINARY_EXT.test(file)) return { skipped: "binary" };
  let bytes = readFileSync(file);
  if (gz) {
    try {
      bytes = gunzipSync(bytes);
    } catch {
      return { skipped: "unreadable", why: "not valid gzip" };
    }
  }
  return bytes.subarray(0, 8000).includes(0) ? { skipped: "binary" } : { text: bytes.toString("utf8") };
}


// The slug alone ("community", "guide") is an ordinary word in prose and scripts. It counts only as a whole value in a JSON data file or search index.
const isDataFile = (rel) => /\.(json|jsonl|ndjson)$/i.test(rel);

function jsonHasValue(text, slug) {
  const same = (value) => typeof value === "string" && value.trim().toLowerCase().replace(/[_ ]/g, "-") === slug;
  const values = (node) => (Array.isArray(node) ? node.flatMap(values) : node && typeof node === "object" ? Object.values(node).flatMap(values) : [node]);
  const docs = [];
  try {
    docs.push(JSON.parse(text));
  } catch {
    for (const line of text.split("\n")) {
      try {
        docs.push(JSON.parse(line));
      } catch { /* not a record */ }
    }
  }
  return docs.some((doc) => values(doc).some(same));
}

// A held slug is a leak in a script only where it sits in an array or object beside slugs or addresses of pages that ARE live: a route list or
// a search index. A word list or a sentence holds the same word without leaking anything, so it is left alone. (A heuristic: strings are
// found by quotes and groups by brackets, so a bracket inside a string can confuse it, and a route list built in pieces isn't seen.)
const SCRIPT_FILE = /\.(m?js|cjs)$/i;
const normalizeSlug = (value) => value.trim().replace(/^\/+|\/+$/g, "").toLowerCase().replace(/[_ ]/g, "-");

function groupAround(text, index) {
  const open = { "[": "]", "{": "}" };
  let depth = 0;
  let start = -1;
  for (let i = index - 1; i >= Math.max(0, index - 3000); i -= 1) {
    if (text[i] === "]" || text[i] === "}") depth += 1;
    else if (text[i] === "[" || text[i] === "{") {
      if (depth === 0) { start = i; break; }
      depth -= 1;
    }
  }
  if (start < 0) return null;
  depth = 0;
  for (let i = index; i < Math.min(text.length, index + 3000); i += 1) {
    if (text[i] === open[text[start]]  && depth === 0) return [start, i];
    if (text[i] === "[" || text[i] === "{") depth += 1;
    else if ((text[i] === "]" || text[i] === "}") && depth > 0) depth -= 1;
  }
  return null;
}

function scriptListHas(text, slug, live) {
  const literals = [...text.matchAll(/(["'])((?:(?!\1)[^\\\n]){0,80})\1/g)].map((m) => ({ value: normalizeSlug(m[2]), at: m.index }));
  return literals.filter((l) => l.value === slug).some((l) => {
    const group = groupAround(text, l.at);
    return group !== null && literals.some((o) => o !== l && o.at > group[0] && o.at < group[1] && o.value !== "" && o.value !== slug && live.has(o.value));
  });
}

// The slugs and paths of the pages the audit crawled, as a script's route list would write them ("contact", "tools/es-about").
function liveNames(ctx, pages) {
  const names = new Set();
  for (const p of pages) {
    const key = addressKey(ctx.mapper.pathOf(p.url)).replace(/^\//, "").toLowerCase();
    if (key) { names.add(key); names.add(key.split("/").at(-1)); }
  }
  return names;
}

const isHtml = (rel) => /\.html?$/i.test(rel);
const tokenOf = (segments) => segments.map((s) => escape(s).replace(/[-_ ]/g, "[-_ ]")).join("[-_/ ]");

// Words that name a held page in a file's name or contents: its full path as "es[-_/ ]about" (never "about" alone for a nested page),
// and for a top-level page also the slug alone ("held-one").
function ownersOf(held) {
  return [...held].map((p) => {
    const segments = addressKey(p).split("/").filter(Boolean);
    const token = tokenOf(segments);
    return { path: p, full: segments.length > 0 ? new RegExp(`(?<![a-z0-9])${token}(?![a-z0-9])`, "i") : null, alone: segments.length === 1 && segments[0].length >= 5 ? segments[0].toLowerCase().replace(/[_ ]/g, "-") : null };
  }).filter((o) => o.full && addressKey(o.path).replace(/\//g, "").length >= 4);
}

// A file that is a live page's own copy (about/index.md for the live /about/) belongs to that page.
const pageCopyOf = (rel, pages, ctx) => {
  const key = addressKey(`/${rel.replace(/(^|\/)index\.(html?|md)$/i, "$1").replace(/\.(html?|md)$/i, "")}`);
  return pages.some((p) => addressKey(ctx.mapper.pathOf(p.url)) === key);
};

function ownedFileProblems(ctx, files, owners, pages) {
  const used = (rel) => pages.some((p) => p.html.includes(`/${rel}`) || p.html.includes(`"${rel}"`));
  for (const rel of files) {
    if (pageCopyOf(rel, pages, ctx) || used(rel)) continue;
    const hit = owners.find((o) => (o.file ? addressKey(`/${rel}`) === addressKey(o.file) : !isHtml(rel) && o.full.test(rel)));
    if (hit) ctx.fail("plan/held-page-leak", rel, `Built file ${rel} belongs to held page ${hit.path} (its name carries the page's path, or the plan lists it) and no live page uses it. Leave it out of the normal build.`);
  }
}

function contentProblems(ctx, built, held, release) {
  const owners = ownersOf(held);
  const names = heldNames(release);
  const live = liveNames(ctx, built.pages);
  const skipped = { binary: 0 };
  for (const rel of built.files) {
    const read = readBuilt(path.join(built.dir, rel), ctx.maxFileBytes);
    if (read.skipped === "binary") skipped.binary += 1;
    if (read.skipped === "unreadable") ctx.fail("plan/held-file-unread", rel, `Built file ${rel} wasn't read (${read.why}), so it wasn't checked for held pages. Raise maxFileBytes or leave the file out of the build.`);
    if (read.text === undefined) continue;
    const text = ownText(ctx, read.text);
    for (const p of held) if (mentions(text, p)) ctx.fail("plan/held-page-leak", rel, `Built file ${rel} holds the address of held page ${p} (script, data, redirect, search index, service worker or sitemap). Leave it out of the normal build.`);
    if (isHtml(rel)) continue;
    for (const o of owners.filter((x) => x.alone)) if (isDataFile(rel) && jsonHasValue(text, o.alone) && !mentions(text, o.path)) ctx.fail("plan/held-page-leak", rel, `Built file ${rel} holds the slug of held page ${o.path} (a search index or data file). Leave it out of the normal build.`);
    if (SCRIPT_FILE.test(rel)) for (const o of owners.filter((x) => x.alone)) if (scriptListHas(text, o.alone, live)) ctx.fail("plan/held-page-leak", rel, `Built file ${rel} lists the slug of held page ${o.path} beside live pages' slugs (a route list or search index). Leave it out of the normal build.`);
    for (const { path: p, name } of names) if (namesIn(text, name)) ctx.fail("plan/held-page-leak", rel, `Built file ${rel} names held page ${p} ("${name}"). A count or claim must come from the live list.`);
  }
  if (skipped.binary > 0) ctx.notes.push(`${skipped.binary} binary file(s) not read for addresses (their names were checked).`);
}

// The built folder must hold what was crawled: an empty or wrong folder reads nothing, and "nothing found" would be a pass.
function distProblems(ctx, built) {
  const have = new Set(built.files.map((f) => addressKey(`/${f}`)));
  const expected = built.pages.map((p) => addressKey(ctx.mapper.pathOf(p.url)));
  const missing = expected.filter((k) => !(have.has(k === "/" ? "/index.html" : `${k}/index.html`) || have.has(`${k}.html`)));
  if (expected.length > 0 && (missing.includes("/") || missing.length * 2 > expected.length)) {
    ctx.fail("plan/held-dist-wrong", built.dir, `${built.dir} doesn't hold the pages the audit crawled (${missing.length} of ${expected.length} have no HTML file there, e.g. ${missing.slice(0, 3).join(", ")}). Pass the folder this build was written to: --dist <folder>.`);
    return false;
  }
  return true;
}

function builtFileProblems(ctx, built, held, release) {
  if (!existsSync(built.dir)) return ctx.fail("plan/held-dist-missing", built.dir, `Held pages exist, but the build folder ${built.dir} isn't there, so no built file was checked. Pass --dist <folder> (the folder the audited build was written to).`);
  built.files = allFiles(built.dir).map((f) => path.relative(built.dir, f).split(path.sep).join("/"));
  if (!distProblems(ctx, built)) return undefined;
  contentProblems(ctx, built, held, release);
  ownedFileProblems(ctx, built.files, [...ownersOf(held), ...heldFiles(release).map((f) => ({ path: f.path, file: f.file }))], built.pages);
  return undefined;
}

// Where a held page's name is a leak: a heading, the title, a meta tag, JSON-LD, menus and footers, an attribute (alt, aria-label, title),
// and a bare list item, card or link (the element's text is little more than the name). Naming a tool inside a sentence before it is live is normal.
const ALWAYS = "title, meta[content], script[type='application/ld+json'], h1, h2, h3, h4, h5, h6, nav, header, footer, aside";
const BARE = "li, dd, dt, td, th, a, button, summary, figcaption, option, label";
const ATTRS = ["alt", "aria-label", "title"];
const BARE_MAX_WORDS = 4;

function nameLeak(page, name) {
  const textOf = (el) => el.getAttribute?.("content") ?? el.textContent;
  if (page.root.querySelectorAll(ALWAYS).some((el) => namesIn(textOf(el), name))) return "a heading, title, meta tag, JSON-LD, menu or footer";
  if (page.root.querySelectorAll("[alt], [aria-label], [title]").some((el) => ATTRS.some((a) => namesIn(el.getAttribute(a) ?? "", name)))) return "an alt, aria-label or title attribute";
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
  const dates = new Map(Object.entries(releaseDates(release)).map(([p, d]) => [addressKey(p), d]));
  for (const page of pages) {
    const liveOn = dates.get(addressKey(ctx.mapper.pathOf(page.url)));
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
  if (options.release) publishedProblems(ctx, pages, options.release);
  if (held.size === 0) return;
  if (pages.length === 0) return ctx.fail("plan/held-page-leak", ctx.base, "No page was crawled, so nothing was checked for held pages. Is the server up, and does the sitemap list pages?");
  await servedProblems(ctx, [...held]);
  await listingProblems(ctx, [...held]);
  mentionProblems(ctx, pages, [...held]);
  nameProblems(ctx, pages, heldNames(options.release));
  builtFileProblems(ctx, { dir: options.dist, pages }, held, options.release);
}

/** The urls the second build crawls even when nothing links to them. */
export const heldSeeds = (ctx, held) => [...held].map((p) => new URL(p, ctx.base).href);

/**
 * The second build. Proves each held page is built, noindex and not in the sitemap, then lets the page count as
 * indexable for every other check, and as in the sitemap (the real sitemap was just proven not to hold it).
 */
export function prepareHeldPages(ctx, pages, held) {
  const byPath = new Map(pages.map((p) => [addressKey(ctx.mapper.pathOf(p.url)), p]));
  const sitemapPaths = new Set([...ctx.sitemapSet].map((u) => addressKey(ctx.mapper.pathOf(u))));
  for (const p of held) {
    const page = byPath.get(addressKey(p));
    if (!page) {
      ctx.fail("plan/held-page-missing", p, `Held page ${p} isn't in this build. The second build (SITE_KIT_HELD=include) must contain every held page.`);
      continue;
    }
    const robots = robotsMeta(page);
    if (!(robots?.getAttribute("content") ?? "").includes("noindex")) ctx.fail("plan/held-page-indexable", page.url, `Held page ${p} isn't noindex in the second build.`);
    if (sitemapPaths.has(addressKey(p))) ctx.fail("plan/held-page-indexable", page.url, `Held page ${p} is in the sitemap.`);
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
  return new Set(page.main.querySelectorAll("a[href]").filter(inSentence).map((a) => a.getAttribute("href") ?? "").filter((h) => h && !h.startsWith("#") && ctx.mapper.isInternal(h)).map((h) => addressKey(ctx.mapper.pathOf(ctx.mapper.toLocal(h)))));
}

/**
 * No orphans: on its day, each page of a held batch needs a link inside a sentence from a page of an earlier release,
 * which is live by then. Run on the second build, where every page exists, so a wrong order is found when it is built.
 */
export function checkHeldOrphans(ctx, pages, release, held) {
  const releaseOf = new Map();
  for (const p of release.pages ?? []) for (const path of [p.path, ...(p.translations ?? [])]) releaseOf.set(addressKey(path), p.release ?? 1);
  const rel = (path) => releaseOf.get(addressKey(path)) ?? 1;
  // A translation is reached by its language link and hreflang, not by a sentence in another page.
  const translations = new Set((release.pages ?? []).flatMap((p) => [...(p.translations ?? []), ...(p.translationOf ? [p.path] : [])]).map(addressKey));
  const links = pages.map((page) => ({ path: addressKey(ctx.mapper.pathOf(page.url)), to: proseLinksTo(ctx, page) }));
  for (const p of [...held].filter((h) => !translations.has(addressKey(h)))) {
    const earlier = links.filter((l) => rel(l.path) < rel(p) && l.to.has(addressKey(p)));
    if (earlier.length === 0) ctx.fail("plan/held-page-orphan", p, `Held page ${p} (release ${rel(p)}) has no link inside a sentence from a page of an earlier release. It would go live as an orphan: link to it from a page that is live before it.`);
  }
}
