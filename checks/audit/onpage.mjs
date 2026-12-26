import { DEFAULTS, lengthLimits, paragraphLimits } from "../../bin/config.mjs";
import { headings, mainText, meta, NOT_PROSE, paragraphElements, paragraphs, wordCount } from "./html.mjs";
import { languageWords } from "./language.mjs";

export const STOCK_PHRASES = [
  "in today's digital world",
  "in today's fast-paced",
  "in today's world",
  "in the digital age",
  "dive into",
  "deep dive",
  "delve",
  "unlock the power",
  "unleash",
  "harness the power",
  "game-changer",
  "game changer",
  "look no further",
  "whether you're a",
  "in conclusion",
  "it's important to note",
  "it is important to note",
  "navigate the complexities",
  "elevate your",
  "ever-evolving",
  "ever evolving",
  "a testament to",
  "plays a crucial role",
  "at the end of the day",
  "seamlessly",
  "embark on",
  "the world of",
  "comprehensive guide",
  "without further ado",
];

export function checkTitleAndDescription(ctx, page, limits = lengthLimits(DEFAULTS)) {
  const title = page.root.querySelector("title")?.text.trim() ?? "";
  const description = meta(page.root, 'meta[name="description"]') ?? "";
  const { title: t, description: d } = limits;
  if (title.length < t.min || title.length > t.max) ctx.fail("onpage/title", page.url, `Title is ${title.length} characters (${t.min} to ${t.max}): "${title}"`);
  if (description.length < d.min || description.length > d.max) ctx.fail("onpage/description", page.url, `Description is ${description.length} characters (${d.min} to ${d.max}).`);
  return { title, description };
}

export function checkDuplicates(ctx, pages, key, rule) {
  const seen = new Map();
  for (const p of pages) {
    const value = p[key];
    if (!value) continue;
    if (seen.has(value)) ctx.fail(rule, p.url, `Same ${key} as ${seen.get(value)}: "${value}"`);
    else seen.set(value, p.url);
  }
}

const STOP_WORDS = new Set(["a", "an", "the", "and", "or", "of", "for", "in", "on", "with", "your", "is", "how", "online", "free", "to", "vs", "versus", "into"]);
// "png to jpg" and "jpg to png" are different searches, so word order is dropped except for direction:
// the words either side of a to/vs/into are kept as "from>to". Everything else is a sorted set.
const DIRECTION = new Set(["to", "vs", "versus", "into", "a", "para"]); // "a" is Spanish (png a jpg), "para" Portuguese (png para jpg)
const BRAND_SEPARATOR = /\s+[|\u00b7\u2013-]\s+(?=[^|\u00b7\u2013-]+$)/;

function titleWords(title) {
  return title.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
}

// "a" stays an operand so "A vs B" keeps its direction; every other stop word and question word is not.
const isContent = (w, local) => Boolean(w) && (w === "a" || !(STOP_WORDS.has(w) || local.stop.has(w) || ["como", "cómo"].includes(w)));

/**
 * The last direction word with a content word on both sides, as "from>to". A leading "how to" or
 * "cómo" has a question word beside it, so it is skipped: "how to convert png to jpg" reads png>jpg.
 */
function directionOf(words, local) {
  for (let i = words.length - 2; i > 0; i -= 1) {
    if ((DIRECTION.has(words[i]) || local.direction.has(words[i])) && isContent(words[i - 1], local) && isContent(words[i + 1], local)) return `${words[i - 1]}>${words[i + 1]}`;
  }
  return "";
}

export function titleKey(title, lang = "") {
  const local = languageWords(lang);
  const words = titleWords(title);
  const set = [...new Set(words.filter((w) => !STOP_WORDS.has(w) && !local.stop.has(w)))].sort();
  return `${set.join(" ")}|${directionOf(words, local)}`;
}

/** The trailing " | Brand" segment shared by at least two titles and half of them, or "". */
function sharedBrand(titles) {
  const counts = new Map();
  for (const t of titles) {
    const brand = t.split(BRAND_SEPARATOR)[1];
    if (brand) counts.set(brand.trim().toLowerCase(), (counts.get(brand.trim().toLowerCase()) ?? 0) + 1);
  }
  const [top = ["", 0]] = [...counts].sort((a, b) => b[1] - a[1]);
  return top[1] >= 2 && top[1] * 2 >= titles.length ? top[0] : "";
}

function withoutBrand(title, brand) {
  const [head, tail] = title.split(BRAND_SEPARATOR);
  return brand && tail?.trim().toLowerCase() === brand ? head : title;
}

/** Titles that differ only in word order, case, punctuation or stop words. Exact repeats stay with onpage/duplicate-title. */
export function checkNearDuplicateTitles(ctx, pages) {
  const titled = pages.filter((p) => p.title);
  const brand = sharedBrand(titled.map((p) => p.title));
  const seen = new Map();
  for (const p of titled) {
    const key = titleKey(withoutBrand(p.title, brand), p.lang);
    const first = seen.get(key);
    if (!first) seen.set(key, p);
    else if (first.title !== p.title) ctx.fail("onpage/near-duplicate-title", p.url, `Title has the same words as ${first.url}: "${p.title}" and "${first.title}". Give each page its own search intent.`);
  }
}

export function checkHeadings(ctx, page) {
  const all = headings(page.root);
  const h1s = all.filter((h) => h.level === 1);
  if (h1s.length !== 1) ctx.fail("onpage/h1", page.url, `${h1s.length} h1 elements (exactly 1).`);
  for (let i = 1; i < all.length; i += 1) {
    const prev = all[i - 1];
    const curr = all[i];
    if (prev && curr && curr.level > prev.level + 1) ctx.fail("onpage/heading-skip", page.url, `h${prev.level} followed by h${curr.level} ("${curr.text}").`);
  }
  for (const chrome of siteChrome(page.root)) {
    if (chrome.querySelector("h1, h2, h3, h4, h5, h6")) ctx.fail("onpage/chrome-heading", page.url, `A heading inside <${chrome.tagName.toLowerCase()}>.`);
  }
  return h1s[0]?.text ?? "";
}

const SECTIONING = "main, article, section, aside";

function siteChrome(root) {
  const scoped = (el) => el.tagName !== "NAV" && el.parentNode?.closest?.(SECTIONING);
  return root.querySelectorAll("header, footer, nav").filter((el) => !scoped(el));
}

const CONTENT_IMAGE = /\.(webp|avif|svg)(\?|$)/i;

/** Hidden from assistive tech (a theme twin of a described image), so an empty alt is right. */
function isDecorative(img) {
  return img.getAttribute("role") === "presentation" || Boolean(img.closest("[aria-hidden=true]"));
}

export function checkImages(ctx, page) {
  for (const img of page.root.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    const alt = img.getAttribute("alt");
    const inMain = page.main.querySelectorAll("img").includes(img);
    if (alt === undefined || alt === null) ctx.fail("onpage/img-alt", page.url, `Image without alt: ${src}`);
    else if (inMain && alt.trim() === "" && !isDecorative(img)) ctx.fail("onpage/img-alt", page.url, `Content image with empty alt: ${src}`);
    if (!img.getAttribute("width") || !img.getAttribute("height")) ctx.fail("onpage/img-size", page.url, `Image without width and height (layout shift): ${src}`);
    if (inMain && !CONTENT_IMAGE.test(src) && !src.startsWith("data:")) ctx.fail("onpage/img-format", page.url, `Content image isn't WebP, AVIF or SVG: ${src}`);
  }
}

export function checkLinks(ctx, page) {
  for (const a of page.root.querySelectorAll("a[target=_blank]")) {
    const rel = a.getAttribute("rel") ?? "";
    if (!rel.includes("noopener")) ctx.fail("onpage/link-rel", page.url, `target=_blank without rel=noopener: ${a.getAttribute("href")}`);
  }
}

export function checkCopy(ctx, page) {
  const text = mainText(page.main);
  if (mainText(page.main, NOT_PROSE).includes("—")) ctx.fail("content/em-dash", page.url, "Em dash in the page copy.");
  const lower = text.toLowerCase();
  for (const phrase of STOCK_PHRASES) if (lower.includes(phrase)) ctx.fail("content/stock-phrase", page.url, `Stock AI phrase: "${phrase}"`);
  return { text, words: wordCount(text), paragraphs: paragraphs(page.main) };
}

const TOOL_HERO_WORDS = 25;
const KIND_LABEL = { hero: "Hero tagline", lede: "Lede", answer: "Answer", paragraph: "Paragraph" };

function paragraphKind(el, i, isTool) {
  if (i === 0 && isTool) return "hero";
  if (i === 0 || el.classList.contains("lede")) return "lede";
  if (el.closest("details, [data-answer]")) return "answer";
  return "paragraph";
}

export function checkParagraphs(ctx, page, type, limits = paragraphLimits(DEFAULTS)) {
  const isTool = type === "home" || type === "tool";
  paragraphElements(page.main).forEach(({ el, text }, i) => {
    const words = text.split(/\s+/).length;
    const kind = paragraphKind(el, i, isTool);
    const limit = kind === "hero" ? TOOL_HERO_WORDS : limits[kind];
    if (words > limit) ctx.fail("content/paragraph-length", page.url, `${KIND_LABEL[kind]} has ${words} words (max ${limit}): "${text.slice(0, 60)}..."`);
  });
}

export function checkPlaceholders(ctx, page, html) {
  for (const marker of ["[Replace:", "__SITE_NAME__", "__DOMAIN__", "__AUTHOR_NAME__", "__domain__"]) {
    if (html.includes(marker)) ctx.fail("launch/placeholder", page.url, `Placeholder left on the page: ${marker}`);
  }
}

export function checkAds(ctx, page, adAboveTool = false) {
  const tool = page.root.querySelector("[data-tool]");
  for (const slot of page.root.querySelectorAll("[data-ad-slot]")) {
    if (!/--ad-min-mobile/.test(slot.getAttribute("style") ?? "")) ctx.fail("ads/reserve", page.url, `Ad slot ${slot.getAttribute("data-ad-slot")} reserves no height.`);
    if (tool && tool.querySelector("[data-ad-slot]")) ctx.fail("ads/placement", page.url, "An ad slot is inside the tool.");
  }
  if (tool && !adAboveTool) {
    const html = page.root.toString();
    const toolAt = html.indexOf("data-tool");
    const firstAd = html.indexOf("data-ad-slot");
    if (firstAd !== -1 && firstAd < toolAt) ctx.fail("ads/placement", page.url, "An ad slot comes before the tool.");
  }
}
