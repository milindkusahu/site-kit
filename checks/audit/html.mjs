import { parse } from "node-html-parser";

export function parsePage(html) {
  const root = parse(html, { comment: false, blockTextElements: { script: true, style: true } });
  const main = root.querySelector("main") ?? root.querySelector("body") ?? root;
  return { root, main };
}

export function meta(root, selector, attr = "content") {
  return root.querySelector(selector)?.getAttribute(attr) ?? null;
}

export function isNoindex(page) {
  return (meta(page.root, 'meta[name="robots"]') ?? "").includes("noindex");
}

export const NOT_CONTENT = "nav, aside, footer, header, script, style, noscript, template, [data-tool], [data-ad-slot], [aria-hidden=true]";

export function mainText(main, skip = NOT_CONTENT) {
  const clone = main.clone();
  for (const el of clone.querySelectorAll(skip)) el.remove();
  return clone.structuredText.replace(/[ \t]+/g, " ").trim();
}

/** Keys and code are data a visitor types, not prose: an em dash key isn't punctuation. */
export const NOT_PROSE = `${NOT_CONTENT}, code, kbd`;

export function wordCount(text) {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Words of copy in a page's main content, counted the way content/tool-length counts the site's own pages. With the page's own origin, a link to the site itself is not a file. */
export function copyWords(html, origin) {
  const isInternal = (href) => Boolean(origin) && new URL(href, origin).origin === origin;
  return wordCount(toolCopy(parsePage(html).main, isInternal));
}

const FILE_HREF = /\.(apk|apkm|xapk|zip|7z|rar|exe|msi|dmg|pkg|deb|rpm|appimage|xml|json|csv|pdf|iso|img)$/i;
const FILE_TYPE = /^application\/(?!xhtml)/i;
const isAbsolute = (href) => /^https?:/i.test(href);

function isFileLink(a, isInternal) {
  const href = a.getAttribute("href") ?? "";
  if (a.hasAttribute("download") || FILE_TYPE.test(a.getAttribute("type") ?? "") || FILE_HREF.test(href.split(/[?#]/)[0])) return true;
  const label = (a.getAttribute("aria-label") ?? a.text).trim();
  return /^download\b/i.test(label) && isAbsolute(href) && !isInternal(href);
}

/** The copy content/tool-length counts: a table of files, where every row has its own download link, is the tool's data, not text around it. */
export function toolCopy(main, isInternal = () => false) {
  const clone = main.clone();
  for (const table of clone.querySelectorAll("table")) {
    const rows = table.querySelectorAll("tr").filter((tr) => tr.querySelector("td"));
    if (rows.length > 0 && rows.every((tr) => tr.querySelectorAll("a[href]").some((a) => isFileLink(a, isInternal)))) table.remove();
  }
  return mainText(clone);
}

/**
 * The written language of a page: es and es-ES are one, zh-CN and zh-TW are two, because readers of one script don't
 * read the other (gcamapk.io, 2026-12-23: 25 links from Traditional pages were compared with Simplified ones).
 */
export function langOf(page) {
  const tag = page.root.querySelector("html")?.getAttribute("lang") ?? "";
  try {
    const { language, script } = new Intl.Locale(tag).maximize();
    return `${language}-${script ?? ""}`;
  } catch {
    return tag.split("-")[0].toLowerCase();
  }
}

export function headings(main) {
  return main.querySelectorAll("h1, h2, h3, h4, h5, h6").map((h) => ({ level: Number(h.tagName.slice(1)), text: h.text.trim(), el: h }));
}

export function paragraphElements(main) {
  const clone = main.clone();
  for (const el of clone.querySelectorAll(NOT_CONTENT)) el.remove();
  return clone.querySelectorAll("p").map((el) => ({ el, text: el.text.replace(/\s+/g, " ").trim() })).filter((p) => p.text);
}

export function paragraphs(main) {
  return paragraphElements(main).map((p) => p.text);
}

export function jsonLd(root) {
  return root.querySelectorAll('script[type="application/ld+json"]').map((s) => {
    try {
      return { ok: true, value: JSON.parse(s.textContent) };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  });
}

export function walkJson(value, visit) {
  if (Array.isArray(value)) {
    for (const v of value) walkJson(v, visit);
    return;
  }
  if (value && typeof value === "object") {
    visit(value);
    for (const v of Object.values(value)) walkJson(v, visit);
  }
}

export function sentences(text) {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.split(" ").length >= 12);
}
