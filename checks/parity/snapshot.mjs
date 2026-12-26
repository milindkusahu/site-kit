// The old site as it is today: every address it names in public, and the facts of each page. Read logged out.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fetchRaw } from "../audit/fetch.mjs";
import { factsOf, feedItems, feedOf, isNewSite } from "./extract.mjs";

export const SNAPSHOT_FILE = "docs/parity-snapshot.json";
const REST_LISTS = ["pages", "posts", "categories", "tags"];
const FIRST_SITEMAPS = ["sitemap_index.xml", "sitemap.xml", "wp-sitemap.xml", "sitemap-index.xml"];
const TIMEOUT_MS = 30_000;
const TRIES = 4;
const PRIVATE = /[?&](?:p|page_id|preview|preview_id|preview_nonce)=|\/wp-(?:admin|login)/;

export const bareHost = (url) => new URL(url).host.replace(/^www\./, "");
const say = (line) => process.stdout.write(`${line}\n`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Only what the site shows everybody: a draft, a private or password page, or a preview address is never read. */
export function isPublic(item) {
  if (item.status !== undefined && item.status !== "publish") return false;
  if (item.content?.protected || item.excerpt?.protected) return false;
  return typeof item.link === "string" && !PRIVATE.test(item.link);
}

/** `run` over every item, `width` at a time, with a line of progress every 10 seconds. */
export async function pooled(items, width, run, label) {
  let next = 0;
  let said = Date.now();
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await run(item);
      if (label && Date.now() - said > 10_000) {
        said = Date.now();
        say(`${label}: ${next} of ${items.length}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
}

/** One answer of the old site. A slow or busy server gets three more tries, further apart each time. */
async function read(url, { retryMs = 1500 } = {}) {
  let last;
  for (let i = 0; i < TRIES; i += 1) {
    if (i > 0) await wait(retryMs * 2 ** (i - 1));
    try {
      const res = await fetchRaw(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status !== 429 && res.status < 500) return res;
      last = new Error(`${url} answered ${res.status}`);
    } catch (error) {
      last = error.name === "TimeoutError" ? new Error(`${url} didn't answer in ${TIMEOUT_MS / 1000} s`) : error;
    }
  }
  throw last;
}

const ENTRY = /<(?:url|sitemap)>[\s\S]*?<\/(?:url|sitemap)>/g;
const tag = (xml, name) => new RegExp(`<${name}>\\s*(?:<!\\[CDATA\\[)?\\s*([^<\\]\\s]+)`).exec(xml)?.[1]?.replaceAll("&amp;", "&") ?? null;
/** [{ loc, lastmod }] of a sitemap or an index. */
export const entriesOf = (xml) => (xml.match(ENTRY) ?? []).map((e) => ({ loc: tag(e, "loc"), lastmod: tag(e, "lastmod") })).filter((e) => e.loc);
export const isSitemapIndex = (xml) => /<sitemapindex[\s>]/.test(xml);
const isSitemap = (res) => res.status === 200 && /<(?:urlset|sitemapindex)[\s>]/.test(res.body);

async function startSitemap(site) {
  const robots = await site.read(`${site.origin}/robots.txt`);
  const named = robots.status === 200 ? [...robots.body.matchAll(/^sitemap:\s*(\S+)/gim)].map((m) => m[1]) : [];
  for (const url of [...named, ...FIRST_SITEMAPS.map((f) => `${site.origin}/${f}`)]) {
    if (!site.owns(url)) continue;
    const res = await site.read(url);
    if (isSitemap(res)) return { url, res };
  }
  return null;
}

/** Every page address in the site's sitemaps with its lastmod, and the addresses of the sitemaps. */
async function readSitemaps(site) {
  const start = await startSitemap(site);
  const found = { files: [], pages: new Map() };
  const queue = start ? [start] : [];
  while (queue.length > 0) {
    const { url, res = await site.read(url) } = queue.shift();
    if (!isSitemap(res)) continue;
    found.files.push(url);
    for (const { loc, lastmod } of entriesOf(res.body)) {
      if (!site.owns(loc) || found.files.includes(loc)) continue;
      if (isSitemapIndex(res.body)) queue.push({ url: loc });
      else found.pages.set(loc, lastmod);
    }
  }
  return found;
}

/** The addresses in WordPress's public REST lists. A site without them answers 404, and that is no fault. */
async function readRest(site) {
  const links = [];
  for (const kind of REST_LISTS) {
    for (let page = 1, last = 1; page <= last; page += 1) {
      const res = await site.read(`${site.origin}/wp-json/wp/v2/${kind}?per_page=100&page=${page}&_fields=link,status,content.protected`);
      if (res.status !== 200 || !res.type.includes("json")) break;
      last = Number(res.headers.get("x-wp-totalpages") ?? 1);
      links.push(...JSON.parse(res.body).filter(isPublic).map((item) => item.link));
      if (page % 10 === 0) say(`Old site: ${kind}, list ${page} of ${last}`);
    }
  }
  return links.filter((link) => site.owns(link));
}

async function readFeed(site, home) {
  const url = feedOf(home.body, `${site.origin}/`) ?? `${site.origin}/feed/`;
  if (!site.owns(url)) return null;
  const res = await site.read(url);
  const items = res.status === 200 ? feedItems(res.body) : 0;
  return items > 0 ? { path: site.pathOf(url), items } : null;
}

const byKey = (map) => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)));

/** Reads the old site. Throws when it is gone, is the new site already, or an address stays unreadable. */
export async function readOldSite(from, { width = 4, retryMs, today = new Date().toLocaleDateString("en-CA") } = {}) {
  const origin = new URL(from).origin;
  const hosts = new Set([bareHost(origin)]);
  const site = { origin, read: (url) => read(url, { retryMs }), owns: (url) => URL.canParse(url) && hosts.has(bareHost(url)), pathOf: (url) => new URL(url).pathname + new URL(url).search };
  const home = await site.read(`${origin}/`);
  if (home.status === 200 && isNewSite(home.body)) throw new Error(`${origin} answers with the new site, so the old one can't be read there any more. The saved snapshot stays as it is.`);
  if (home.status !== 200) throw new Error(`${origin}/ answered ${home.status}, so the old site can't be read`);
  const sitemaps = await readSitemaps(site);
  const rest = await readRest(site);
  say(`Old site: ${sitemaps.pages.size} address(es) in ${sitemaps.files.length} sitemap(s), ${rest.length} in its public lists`);
  const pages = new Map();
  const others = new Map();
  const failed = [];
  const seen = new Set();
  const visit = async (url) => {
    const at = site.pathOf(url);
    try {
      const res = await site.read(url);
      if (res.status >= 300 && res.status < 400 && res.location) return others.set(at, site.owns(res.location) ? site.pathOf(res.location) : res.location);
      if (res.status !== 200) return undefined;
      if (!res.type.includes("html")) return others.set(at, 200);
      return pages.set(at, { ...factsOf(res.body, { url, hosts, robotsHeader: res.headers.get("x-robots-tag") }), lastmod: sitemaps.pages.get(url) ?? null });
    } catch (error) {
      return failed.push(error.message);
    }
  };
  // The translations are named by the pages themselves, so each round adds the ones not read yet.
  let round = [`${origin}/`, ...sitemaps.pages.keys(), ...rest, ...sitemaps.files];
  while (round.length > 0) {
    const fresh = [...new Set(round)].filter((url) => !PRIVATE.test(url) && !seen.has(site.pathOf(url)) && seen.add(site.pathOf(url)));
    await pooled(fresh, width, visit, "Old site");
    round = [...pages.values()].flatMap((p) => Object.values(p.hreflang)).filter((p) => p?.startsWith("/") && !seen.has(p)).map((p) => origin + p);
  }
  if (failed.length > 0) throw new Error(`${failed.length} address(es) of the old site couldn't be read, so this isn't the whole site: ${failed.slice(0, 5).join("; ")}`);
  return { from: origin, takenOn: today, feed: await readFeed(site, home), pages: byKey(pages), others: byKey(others) };
}

/** One line an address, so a later read of the old site shows what changed there. */
export function writeSnapshot(root, snapshot) {
  const file = path.join(root, SNAPSHOT_FILE);
  const lines = (map) => Object.entries(map).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n");
  const { pages, others, ...head } = snapshot;
  const top = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join("\n");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, `{\n${top}\n  "pages": {\n${lines(pages)}\n  },\n  "others": {\n${lines(others)}\n  }\n}\n`);
  renameSync(`${file}.new`, file);
}

export function readSnapshot(root) {
  const file = path.join(root, SNAPSHOT_FILE);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}
