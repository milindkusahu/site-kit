import { contentImageElements, contentImages } from "../../assets/sitemap-images.mjs";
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

const SWITCH_CLASS = /(^|\s)(dark:(hidden|block|inline|inline-block|flex|grid)|(light|dark)-(only|mode|theme|img|image)|(only|show|hide)-(light|dark))(\s|$)/;

function schemeClasses(root) {
  const names = new Set();
  for (const style of root.querySelectorAll("style")) {
    for (const block of schemeBlocks(style.textContent)) for (const m of block.matchAll(/\.([\w-]+)/g)) names.add(m[1]);
  }
  return names;
}

function schemeBlocks(css) {
  const blocks = [];
  for (const start of css.matchAll(/@media[^{]*prefers-color-scheme[^{]*\{/g)) {
    let depth = 1;
    let i = start.index + start[0].length;
    for (; i < css.length && depth > 0; i += 1) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    blocks.push(css.slice(start.index + start[0].length, i));
  }
  return blocks;
}

const sourceKey = (img) => {
  const src = (img.getAttribute("src") ?? "").split(/[?#]/)[0].toLowerCase();
  return src.replace(/(^|[-_./@])(light|dark)(?=$|[-_./])/g, "$1");
};

// A plain class such as ti-dark or img-light (a Tailwind variant like dark:invert doesn't count).
function hasThemeToken(classes) {
  const tokens = classes.split(/\s+/).filter((c) => !c.includes(":")).flatMap((c) => c.split(/[-_]/));
  return tokens.includes("dark") || tokens.includes("light");
}

function isSwitched(img, hidingClasses) {
  const classes = img.getAttribute("class") ?? "";
  const inDarkPicture = img.parentNode?.querySelector?.("source[media*=prefers-color-scheme]");
  return !inDarkPicture && (SWITCH_CLASS.test(classes) || hasThemeToken(classes) || classes.split(/\s+/).some((c) => hidingClasses.has(c)));
}

function isPair(a, b) {
  const alt = (a.getAttribute("alt") ?? "").trim().toLowerCase();
  const sameAlt = alt !== "" && alt === (b.getAttribute("alt") ?? "").trim().toLowerCase();
  const nameKey = sourceKey(a);
  const namePair = nameKey !== "" && nameKey === sourceKey(b) && a.getAttribute("src") !== b.getAttribute("src");
  return sameAlt || namePair;
}

/** onpage/theme-pair: light and dark copies of one image, one hidden by CSS, belong in one <picture>. */
export function checkThemePairs(ctx, page) {
  if (isNoindex(page)) return;
  const hiding = schemeClasses(page.root);
  const imgs = contentImageElements(page.main);
  const switched = new Set(imgs.filter((img) => isSwitched(img, hiding)));
  for (const [i, a] of imgs.entries()) {
    const b = imgs.slice(i + 1).find((other) => (switched.has(a) || switched.has(other)) && isPair(a, other));
    if (b) ctx.fail("onpage/theme-pair", page.url, `${a.getAttribute("src")} and ${b.getAttribute("src")} look like a light and dark pair hidden with CSS. Use one <picture> with <source media="(prefers-color-scheme: dark)"> so the page ships and lists one image.`);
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
      if (loc) entries.set(new URL(loc).pathname, new Set([...block.matchAll(IMAGE_LOC)].map((m) => keyOf(m[1]))));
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
    const images = contentImages(page.main, page.url).map(keyOf);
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
