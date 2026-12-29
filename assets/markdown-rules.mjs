import { parse } from "node-html-parser";

const INLINE = new Set(["A", "ABBR", "B", "CITE", "CODE", "EM", "I", "IMG", "KBD", "MARK", "S", "SMALL", "SPAN", "STRONG", "TIME", "U"]);
const HEADING = "h1, h2, h3, h4, h5, h6";
const NO_SPACE_TAGS = "pre, code, sup, sub";
const NO_GAP_BEFORE = /^(?:[\s.,;:?)]|!(?!\[))/;

function schemaNodes(value) {
  if (Array.isArray(value)) return value.flatMap(schemaNodes);
  if (value === null || typeof value !== "object") return [];
  return [value, ...schemaNodes(value["@graph"] ?? [])];
}

function readJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function breadcrumbUrls(root) {
  return root
    .querySelectorAll('script[type="application/ld+json"]')
    .flatMap((script) => schemaNodes(readJson(script.innerHTML)))
    .filter((node) => node["@type"] === "BreadcrumbList")
    .flatMap((node) => [node.itemListElement ?? []].flat())
    .map((entry) => (typeof entry.item === "string" ? entry.item : entry.item?.["@id"]))
    .filter((item) => typeof item === "string");
}

function resolved(value, url) {
  return URL.canParse(value, url) ? new URL(value, url).href : value;
}

export function absoluteLinks(main, url) {
  for (const node of main.querySelectorAll("a[href], img[src]")) {
    const key = node.tagName === "A" ? "href" : "src";
    const value = node.getAttribute(key);
    if (!/^[a-z][a-z\d+.-]*:/i.test(value)) node.setAttribute(key, resolved(value, url));
  }
}

// A page's own contents list and its breadcrumb say nothing the copy doesn't: a nav that leads anywhere else stays.
export function dropPageNavs(main, root, url) {
  const crumbs = new Set(breadcrumbUrls(root).map((item) => resolved(item, url)));
  for (const nav of main.querySelectorAll("nav")) {
    const links = nav.querySelectorAll("a[href]").map((link) => link.getAttribute("href"));
    const own = (href) => href.startsWith(`${url}#`);
    if (links.length > 0 && (links.every(own) || links.every((href) => crumbs.has(href)))) nav.remove();
  }
}

function bold(html) {
  return `<strong>${html.replace(/<\/?(?:strong|b)\b[^>]*>/g, "").trim()}</strong>`;
}

function definitionItems(list) {
  const items = [];
  for (const entry of list.querySelectorAll("dt, dd")) {
    if (entry.closest("dl") !== list) continue;
    const last = items.at(-1);
    if (entry.tagName === "DT" || last === undefined) items.push({ term: entry.tagName === "DT" ? entry.innerHTML.trim() : "", answers: [] });
    if (entry.tagName === "DD") items.at(-1).answers.push(entry.innerHTML.trim());
  }
  return items;
}

function definitionItem({ term, answers }) {
  const label = term === "" ? "" : bold(term);
  const answer = answers.filter((text) => text !== "").join("; ");
  return `<li>${[label, answer].filter((text) => text !== "").join(": ")}</li>`;
}

// Innermost lists first, so a list inside an answer is rewritten before the answer is copied.
export function definitionLists(main) {
  for (const list of main.querySelectorAll("dl").reverse()) {
    if (list.querySelector(HEADING) !== null) continue;
    list.replaceWith(`<ul>${definitionItems(list).map(definitionItem).join("")}</ul>`);
  }
}

export function questions(main) {
  for (const summary of main.querySelectorAll("summary")) {
    if (summary.querySelector(HEADING) === null) summary.replaceWith(`<p>${bold(summary.innerHTML)}</p>`);
  }
}

// CSS puts the space between two neighbouring elements on the page; the copy has no CSS.
export function gaps(html) {
  const main = parse(html, { blockTextElements: { pre: true } });
  for (const node of main.querySelectorAll("*")) {
    const next = node.nextSibling;
    const neighbours = next?.tagName !== undefined && (node.closest("a") !== null || (INLINE.has(node.tagName) && INLINE.has(next.tagName)));
    if (!neighbours || node.closest(NO_SPACE_TAGS) !== null || next.closest(NO_SPACE_TAGS) !== null || NO_GAP_BEFORE.test(next.text)) continue;
    node.insertAdjacentHTML("afterend", " ");
  }
  return main.innerHTML;
}
