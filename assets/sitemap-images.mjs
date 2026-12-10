import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parsePage } from "../checks/audit/html.mjs";

// Google reads at most 1,000 images per <url>.
export const MAX_IMAGES = 1000;
const TINY = 100;
const CHROME = "nav, header, footer, aside, [data-ad-slot], [aria-hidden=true]";

/** The pictures a visitor reads as content: not chrome, decorative, tiny, inline data or an svg icon. */
export function isContentImage(img) {
  const src = img.getAttribute("src") ?? "";
  if (src === "" || src.startsWith("data:") || /\.svg(\?|#|$)/i.test(src)) return false;
  if (["presentation", "none"].includes(img.getAttribute("role") ?? "")) return false;
  if ((img.getAttribute("alt") ?? "").trim() === "" || img.closest(CHROME)) return false;
  const sides = [img.getAttribute("width"), img.getAttribute("height")].map(Number).filter((n) => n > 0);
  return !(sides.length > 0 && Math.max(...sides) < TINY);
}

export function contentImageElements(main) {
  return main.querySelectorAll("img").filter(isContentImage);
}

function resolve(src, pageUrl) {
  try {
    const url = new URL(src, pageUrl);
    url.hash = "";
    return url.origin === new URL(pageUrl).origin ? url.href : null;
  } catch {
    return null;
  }
}

/** Absolute URLs, on the page's own origin, of the content images in its <main>. */
export function contentImages(main, pageUrl) {
  const urls = contentImageElements(main).map((img) => resolve(img.getAttribute("src") ?? "", pageUrl));
  return [...new Set(urls.filter((u) => u !== null))];
}

const escapeXml = (v) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unescapeXml = (v) => v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const LOC = /<loc>\s*([^<\s]+)\s*<\/loc>/g;
const IMAGE_LOC = /<image:loc>\s*([^<]*?)\s*<\/image:loc>/g;

function locsOf(xml) {
  return [...xml.matchAll(LOC)].map((m) => unescapeXml(m[1] ?? ""));
}

function pageFile(dir, loc) {
  const pathname = decodeURIComponent(new URL(loc).pathname).replace(/^\/+/, "");
  const candidates = pathname === "" || pathname.endsWith("/") ? [`${pathname}index.html`] : [`${pathname}.html`, `${pathname}/index.html`, pathname];
  return candidates.map((c) => path.join(dir, c)).find((f) => f.endsWith(".html") && existsSync(f));
}

function newImages(block, dir) {
  const loc = LOC.exec(block)?.[1];
  LOC.lastIndex = 0;
  const file = loc ? pageFile(dir, unescapeXml(loc)) : undefined;
  if (!file) return [];
  const listed = [...block.matchAll(IMAGE_LOC)].map((m) => unescapeXml(m[1] ?? ""));
  const found = contentImages(parsePage(readFileSync(file, "utf8")).main, unescapeXml(loc));
  return found.filter((u) => !listed.includes(u)).slice(0, Math.max(0, MAX_IMAGES - listed.length));
}

function withImages(block, dir) {
  const fresh = newImages(block, dir);
  const lines = fresh.map((u) => `\n    <image:image><image:loc>${escapeXml(u)}</image:loc></image:image>`).join("");
  return { block: fresh.length > 0 ? block.replace(/(\s*)<\/url>$/, `${lines}$1</url>`) : block, added: fresh.length };
}

function declareNamespace(xml) {
  if (xml.includes("xmlns:image=")) return xml;
  return xml.replace(/<urlset\b/, '<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
}

/** Adds the missing <image:image> entries to one urlset, from the built pages in dir. */
export function addImagesToSitemap(xml, dir) {
  let added = 0;
  const out = xml.replace(/<url>[\s\S]*?<\/url>/g, (block) => {
    const result = withImages(block, dir);
    added += result.added;
    return result.block;
  });
  return { xml: added > 0 ? declareNamespace(out) : xml, added };
}

function sitemapFiles(dir, xml) {
  if (!/<sitemapindex[\s>]/.test(xml)) return [path.join(dir, "sitemap.xml")];
  return locsOf(xml).map((loc) => path.join(dir, new URL(loc).pathname));
}

/** Writes the content images of every built page into dist/sitemap.xml, or into the child sitemaps of its index. */
export function writeSitemapImages(dir) {
  const main = path.join(dir, "sitemap.xml");
  if (!existsSync(main)) throw new Error(`${main} not found. Run the build first, then site-kit sitemap-images.`);
  let added = 0;
  const files = sitemapFiles(dir, readFileSync(main, "utf8"));
  for (const file of files) {
    if (!existsSync(file)) throw new Error(`${file} is listed in sitemap.xml but isn't in the build.`);
    const result = addImagesToSitemap(readFileSync(file, "utf8"), dir);
    if (result.added > 0) writeFileSync(file, result.xml);
    added += result.added;
  }
  return { files, added };
}
