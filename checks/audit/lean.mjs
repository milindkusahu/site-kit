// The lean-content gate (3.0.0). A tool site's pages exist to give the visitor a tool, so the audit
// fails pages Google is likely to crawl and not index: a page the audit can't classify (every content
// check used to skip it silently), a page with no image of its own, a page made mostly of sentences
// from other pages, a tool page buried under text, and a guide that doesn't lead to its tool.
// Evidence: quickvideocutter.com had 2 of 124 URLs indexed on 2026-12-14 with all of these.
import { contentImages } from "../../assets/sitemap-images.mjs";
import { isNoindex, langOf, sentences, toolCopy, wordCount } from "./html.mjs";
import { CONTENT_TYPES, TRUST_TYPES } from "./page-types.mjs";
import { byPath, pathKey } from "./paths.mjs";
import { lengthRefusal } from "./rank-records.mjs";

/** Words of copy (outside the [data-tool] UI) a tool page may carry without a brief's maxWords. Competitor tool pages measured in 2026-12 had a median near 690 words and a 75th percentile of 1,045 to 1,267. */
export const TOOL_MAX_WORDS = 1000;
const SHARED_TEXT_MAX = 0.3;
const MIN_SENTENCES = 5;
const OWN_IMAGES = { howto: 2 };
const NO_OWN_IMAGE = new Set(["hub"]);
const GUIDE_TYPES = new Set(["howto", "comparison", "explainer"]);

const trimSlash = (p) => (p.length > 1 ? p.replace(/\/+$/, "") : p);

// One image, one key: the query is dropped, except an image optimizer's (Next.js /_next/image?url=...), whose url parameter is the image.
function mediaKey(href) {
  const u = new URL(href);
  const inner = u.searchParams.get("url");
  return inner ? new URL(inner, u.origin).href : `${u.origin}${u.pathname}`;
}

function ownMedia(page) {
  const videos = page.main.querySelectorAll("video").flatMap((v) => [v.getAttribute("src"), v.getAttribute("poster"), ...v.querySelectorAll("source").map((s) => s.getAttribute("src"))]);
  const resolved = videos.filter(Boolean).map((src) => new URL(src, page.url).href);
  return [...new Set([...contentImages(page.main, page.url, page.root), ...resolved].map(mediaKey))];
}

function checkPageTypes(ctx, pages) {
  for (const page of pages) {
    if (CONTENT_TYPES.has(page.type) || TRUST_TYPES.has(page.type)) continue;
    ctx.fail("content/page-type", page.url, `<main data-page-type> is "${page.type}". Set one of ${[...CONTENT_TYPES, ...TRUST_TYPES].join(", ")}: without it no content check runs on this page.`);
  }
}

function usesByLang(pages, of) {
  const uses = new Map();
  for (const page of pages) for (const key of of(page)) uses.set(`${langOf(page)} ${key}`, (uses.get(`${langOf(page)} ${key}`) ?? 0) + 1);
  return uses;
}

function checkOwnImages(ctx, pages) {
  const media = new Map(pages.map((p) => [p, ownMedia(p)]));
  const uses = usesByLang(pages, (p) => media.get(p));
  for (const page of pages.filter((p) => p.isContent && !NO_OWN_IMAGE.has(p.type))) {
    const own = media.get(page).filter((u) => uses.get(`${langOf(page)} ${u}`) === 1);
    const need = OWN_IMAGES[page.type] ?? 1;
    if (own.length < need) ctx.fail("content/own-image", page.url, `${own.length} image(s) used only on this page, ${need} needed. Author photos and shared illustrations don't count: show this page's own screenshot, result or step.`);
  }
}

function checkSharedText(ctx, pages) {
  const content = pages.filter((p) => p.isContent);
  const sents = new Map(content.map((p) => [p, [...new Set(sentences(p.copy.text).map((s) => s.toLowerCase()))]]));
  const uses = usesByLang(content, (p) => sents.get(p));
  for (const page of content) {
    const own = sents.get(page);
    if (own.length < MIN_SENTENCES) continue;
    const shared = own.filter((s) => uses.get(`${langOf(page)} ${s}`) > 1).length / own.length;
    if (shared > SHARED_TEXT_MAX) ctx.fail("content/shared-text", page.url, `${Math.round(shared * 100)}% of its sentences also appear on other pages (limit ${SHARED_TEXT_MAX * 100}%). Write what is true for this page, or merge it into the page it repeats.`);
  }
}

function checkToolLength(ctx, page, brief, { limits, records, unranked, today }) {
  const path = ctx.mapper.pathOf(page.url);
  const entry = limits?.find((l) => pathKey(String(l?.path ?? "")) === pathKey(path));
  const limit = brief?.maxWords ?? entry?.maxWords ?? (page.type === "tool" ? TOOL_MAX_WORDS : null);
  if (typeof limit !== "number") return;
  const count = wordCount(toolCopy(page.main, ctx.mapper.isInternal));
  if (count <= limit) return;
  const refusal = lengthRefusal({ records, unranked }, { path, query: brief?.primaryQuery ?? entry?.query, count, today });
  if (refusal === "") return;
  ctx.fail("content/tool-length", page.url, `${count} words of copy around the tool, the limit is ${limit}. ${refusal ?? "The visitor came for the tool: cut what doesn't help them use it."}`);
}

function checkServesTool(ctx, page, brief) {
  const h2s = page.main.querySelectorAll("h2");
  const html = page.main.toString();
  const cut = h2s[1] ? html.indexOf(h2s[1].toString()) : -1;
  const top = cut === -1 ? html : html.slice(0, cut);
  const target = trimSlash(brief.servesTool);
  const hrefs = [...top.matchAll(/<a\s[^>]*href="([^"]+)"/g)].map((m) => trimSlash(new URL(m[1], page.url).pathname));
  if (!hrefs.includes(target)) ctx.fail("content/serves-tool", page.url, `No link to ${brief.servesTool}, the tool this guide serves, before the second h2.`);
}

/** The lean-content gate over every crawled page. briefs maps a path to its brief; text holds the limits of pages without one, the rank records, and today (UTC). */
export function checkLeanContent(ctx, pages, briefs, text = {}) {
  const indexable = pages.filter((p) => !isNoindex(p));
  checkPageTypes(ctx, indexable);
  checkOwnImages(ctx, indexable);
  checkSharedText(ctx, indexable);
  for (const page of indexable.filter((p) => p.isContent)) {
    const brief = byPath(briefs, ctx.mapper.pathOf(page.url));
    if (page.type === "tool" || page.type === "home") checkToolLength(ctx, page, brief, text);
    if (GUIDE_TYPES.has(page.type) && brief?.servesTool) checkServesTool(ctx, page, brief);
  }
}
