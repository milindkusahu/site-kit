import { contentImageElements, contentImages, unescapeXml } from "../../assets/sitemap-images.mjs";
import { themePairs } from "./theme-pairs.mjs";
import { fetchRaw } from "./fetch.mjs";
import { isNoindex } from "./html.mjs";

const MAX_INTRINSIC = 800;
const LOC = /<loc>\s*([^<\s]+)\s*<\/loc>/;
const IMAGE_LOC = /<image:loc>\s*([^<]*?)\s*<\/image:loc>/g;
const keyOf = (href) => {
  const url = new URL(href);
  return url.pathname + url.search;
};

function hasSrcset(img) {
  const sources = img.parentNode?.tagName === "PICTURE" ? img.parentNode.querySelectorAll("source") : [];
  return [img, ...sources].map((el) => ({ srcset: el.getAttribute("srcset") ?? "", sizes: el.getAttribute("sizes") ?? img.getAttribute("sizes") ?? "" })).filter((s) => s.srcset !== "");
}

function srcsetProblem(img) {
  const sets = hasSrcset(img);
  if (sets.length === 0) return "has no srcset";
  const needsSizes = sets.some((s) => /\s\d+w\b/.test(s.srcset) && s.sizes === "");
  return needsSizes ? "has srcset with width descriptors but no sizes" : null;
}

/** onpage/img-srcset: a content image over 800 px wide needs srcset (and sizes), so phones don't download the full file. */
export function checkImageSrcset(ctx, page) {
  if (isNoindex(page)) return;
  for (const img of contentImageElements(page.main)) {
    if (!(Number.parseInt(img.getAttribute("width") ?? "", 10) > MAX_INTRINSIC)) continue;
    const problem = srcsetProblem(img);
    if (problem) ctx.fail("onpage/img-srcset", page.url, `Image ${img.getAttribute("width")} px wide ${problem}: ${img.getAttribute("src")}. Add srcset with a 400 to 800 px copy and sizes.`);
  }
}

/** onpage/theme-pair: light and dark copies of one image, one hidden by CSS, belong in one <picture> or the hidden twin must be aria-hidden with alt="". */
export function checkThemePairs(ctx, page) {
  if (isNoindex(page)) return;
  for (const [a, b] of themePairs(contentImageElements(page.main), page.root)) {
    ctx.fail("onpage/theme-pair", page.url, `${a.getAttribute("src")} and ${b.getAttribute("src")} look like a light and dark pair hidden with CSS, so the page ships and lists two described copies of one image. Either use one <picture> with <source media="(prefers-color-scheme: dark)">, or, for a manual theme toggle, mark the dark twin aria-hidden="true" with alt="".`);
  }
}

async function readChildren(ctx, xml) {
  if (!/<sitemapindex[\s>]/.test(xml)) return [xml];
  const bodies = [];
  for (const loc of [...xml.matchAll(new RegExp(LOC, "g"))].map((m) => m[1])) {
    const res = await fetchRaw(new URL(new URL(loc).pathname, ctx.base).href);
    if (res.status === 200) bodies.push(res.body);
  }
  return bodies;
}

/** The sitemap's image locs per page: Map of page path to a Set of image path+query. */
export async function loadSitemapImages(ctx) {
  const res = await fetchRaw(new URL("/sitemap.xml", ctx.base).href);
  const entries = new Map();
  if (res.status !== 200) return entries;
  for (const body of await readChildren(ctx, res.body)) {
    for (const block of body.match(/<url>[\s\S]*?<\/url>/g) ?? []) {
      const loc = LOC.exec(block)?.[1];
      if (loc) entries.set(new URL(loc).pathname, new Set([...block.matchAll(IMAGE_LOC)].map((m) => keyOf(unescapeXml(m[1])))));
    }
  }
  return entries;
}

/** tech/sitemap-images: an indexable page with content images must list at least one of them in its sitemap entry. */
export async function checkSitemapImages(ctx, pages) {
  const entries = await loadSitemapImages(ctx);
  for (const page of pages) {
    const listed = entries.get(new URL(page.url).pathname);
    if (!listed || isNoindex(page) || !ctx.sitemapSet.has(page.url)) continue;
    const images = contentImages(page.main, page.url, page.root).map(keyOf);
    if (images.length > 0 && !images.some((k) => listed.has(k))) ctx.fail("tech/sitemap-images", page.url, `${images.length} content image(s) but none in the sitemap entry. Run site-kit sitemap-images after the build.`);
  }
}

export async function checkImageRules(ctx, pages) {
  for (const page of pages) {
    checkImageSrcset(ctx, page);
    checkThemePairs(ctx, page);
  }
  await checkSitemapImages(ctx, pages);
}
