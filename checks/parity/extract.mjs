// The facts of one page that a move must not lose, read the same way from the old site and from the build.
import { jsonLd, meta, parsePage, wordCount } from "../audit/html.mjs";

const NOT_TEXT = "nav, header, footer, aside, form, script, style, noscript, template, iframe, #comments, .comments-area, [aria-hidden=true]";
const CONTROLS = ["button", "input", "select", "textarea", "dialog", "details", "canvas", "video", "audio", "iframe", "[role=button]"];
const RESTRICTS = ["noindex", "nofollow", "nosnippet", "noarchive", "noimageindex"];
/** The fields of a schema node that a search result shows. A nested node counts by its name, address or value. Names,
 * headlines and descriptions repeat the page's own title and description, which are compared as such. */
export const FIELDS = ["datePublished", "dateModified", "author", "operatingSystem", "applicationCategory", "softwareVersion", "offers", "aggregateRating", "uploadDate", "embedUrl", "contentUrl", "duration"];

export const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (value === undefined || value === null ? [] : [value].flat());

/** A same-site address as its path, so the old host and the build's host compare as one; another site's stays whole. */
export function pathOn(hosts, href, base) {
  if (!href || !URL.canParse(href, base)) return null;
  const url = new URL(href, base);
  return hosts.has(url.host.replace(/^www\./, "")) ? url.pathname + url.search : url.href;
}

/** The protocol and host of an address on this site, or null: http or www in a canonical is another address. */
const originOn = (hosts, href) => (href && URL.canParse(href) && hosts.has(new URL(href).host.replace(/^www\./, "")) ? new URL(href).origin : null);

function valueOf(value, toPath) {
  if (Array.isArray(value)) return value.map((v) => valueOf(v, toPath)).join(", ");
  if (value && typeof value === "object") return clean(value.name ?? value.price ?? value.ratingValue ?? value.url ?? value["@id"] ?? "");
  const text = clean(value);
  return /^https?:\/\//.test(text) ? toPath(text) : text;
}

/** The top nodes of each JSON-LD block: a @graph's members, or the block itself. */
const topNodes = (root) => jsonLd(root).filter((b) => b.ok).flatMap((b) => list(b.value)).flatMap((n) => (Array.isArray(n?.["@graph"]) ? n["@graph"] : [n])).filter((n) => n && typeof n === "object");

const questions = (node) => list(node.mainEntity).map((q) => clean(q?.name)).filter(Boolean);

/** { Article: { headline: ["..."], ... } }: each type with every value its nodes give a field. */
function schemaOf(root, toPath) {
  const byId = new Map(topNodes(root).filter((n) => n["@id"]).map((n) => [n["@id"], n]));
  const whole = (value) => (Array.isArray(value) ? value.map(whole) : value?.["@id"] && !value.name ? byId.get(value["@id"]) ?? value : value);
  const out = {};
  for (const node of topNodes(root)) {
    for (const type of list(node["@type"])) {
      const fields = (out[type] ??= {});
      const add = (field, value) => value && (fields[field] = [...new Set([...(fields[field] ?? []), value])]);
      for (const field of FIELDS) if (node[field] !== undefined) add(field, valueOf(whole(node[field]), toPath));
      if (type === "FAQPage") for (const q of questions(node)) add("questions", q);
    }
  }
  return out;
}

const first = (schema, field) => Object.values(schema).map((f) => f[field]?.[0]).find(Boolean) ?? null;

function robotsOf(root, header) {
  const said = `${meta(root, 'meta[name="robots"]') ?? ""},${header ?? ""}`.toLowerCase();
  const all = /\bnone\b/.test(said.replace(/[\w-]+:none/g, "")) ? `${said},noindex,nofollow` : said;
  return RESTRICTS.filter((word) => new RegExp(`(^|[\\s,:])${word}\\b`).test(all)).join(", ");
}

const imageUrls = (main, root) => [...main.querySelectorAll("img").flatMap((i) => [i.getAttribute("data-src") ?? i.getAttribute("data-lazy-src") ?? i.getAttribute("src")]), meta(root, 'meta[property="og:image"]')].filter((src) => src && !src.startsWith("data:"));

function mainOf(root) {
  return root.querySelector(".entry-content") ?? root.querySelector("main") ?? root.querySelector("article") ?? root.querySelector("body") ?? root;
}

function wordsOf(main) {
  const copy = main.clone();
  for (const el of copy.querySelectorAll(NOT_TEXT)) el.remove();
  return wordCount(copy.structuredText);
}

/**
 * The facts of a page. `hosts`: the hosts that count as this site (without www). `url`: where the page was read.
 * `robotsHeader`: its X-Robots-Tag.
 */
export function factsOf(html, { url, hosts, robotsHeader }) {
  const { root } = parsePage(html);
  const main = mainOf(root);
  const toPath = (href) => pathOn(hosts, href, url);
  const schema = schemaOf(root, toPath);
  const alternates = root.querySelectorAll('link[rel="alternate"][hreflang]').map((l) => [l.getAttribute("hreflang"), toPath(l.getAttribute("href"))]);
  return {
    title: clean(root.querySelector("title")?.text),
    description: clean(meta(root, 'meta[name="description"]')),
    canonical: toPath(meta(root, 'link[rel="canonical"]', "href")),
    canonicalOrigin: originOn(hosts, meta(root, 'link[rel="canonical"]', "href")),
    robots: robotsOf(root, robotsHeader),
    h1: root.querySelectorAll("h1").map((h) => clean(h.text)).filter(Boolean),
    hreflang: Object.fromEntries(alternates),
    published: meta(root, 'meta[property="article:published_time"]') ?? first(schema, "datePublished"),
    modified: meta(root, 'meta[property="article:modified_time"]') ?? meta(root, 'meta[property="og:updated_time"]') ?? first(schema, "dateModified"),
    schema,
    words: wordsOf(main),
    images: [...new Set(imageUrls(main, root).map(toPath).filter((p) => p?.startsWith("/")))],
    controls: Object.fromEntries(CONTROLS.map((tag) => [tag, root.querySelectorAll(tag).filter((el) => el.getAttribute("type") !== "hidden").length]).filter(([, n]) => n > 0)),
  };
}

/** The new site's own templates mark their pages, so a snapshot can tell that the old site is gone. */
export const isNewSite = (html) => Boolean(parsePage(html).root.querySelector("main[data-page-type]"));

/** The feed a home page names, as an address on the site. */
export const feedOf = (html, url) => {
  const href = parsePage(html).root.querySelectorAll('link[type="application/rss+xml"], link[type="application/atom+xml"]').map((l) => l.getAttribute("href")).find((h) => h && !/comments/.test(h));
  return href ? new URL(href, url).href : null;
};
export const feedItems = (xml) => (xml.match(/<(?:item|entry)[\s>]/g) ?? []).length;
