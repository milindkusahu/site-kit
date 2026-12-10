import { isNoindex } from "./html.mjs";
import { TRUST_TYPES } from "./page-types.mjs";

const MIN_INBOUND = 2;
const MAX_DEPTH = 3;

const normalize = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();
const pathKey = (path) => (path.length > 1 ? path.replace(/\/+$/, "") : path);

// Text of a node as a reader sees it, with a space between two sibling elements, so a responsive
// "<span>long</span><span>short</span>" label reads "long short", while "Re<b>size</b>" stays "Resize".
// Text nodes are decoded (&amp; reads "&").
function spacedText(node) {
  if (node.nodeType === 3) return node.text;
  const kids = node.childNodes ?? [];
  const gap = (k, i) => (i > 0 && k.nodeType === 1 && kids[i - 1].nodeType === 1 ? " " : "");
  return kids.map((k, i) => gap(k, i) + spacedText(k)).join("");
}

function linksIn(ctx, page, scope) {
  return scope
    .querySelectorAll("a[href]")
    .filter((a) => {
      const href = a.getAttribute("href") ?? "";
      return href && !/^(#|mailto:|tel:)/.test(href) && ctx.mapper.isInternal(href);
    })
    .map((a) => {
      const to = new URL(ctx.mapper.toLocal(a.getAttribute("href")), page.url);
      return { to: pathKey(to.pathname), anchor: normalize(spacedText(a)) };
    });
}

const langOf = (page) => (page.root.querySelector("html")?.getAttribute("lang") ?? "").split("-")[0].toLowerCase();

// Trust and utility pages (TRUST_TYPES) are exempt. A content, missing or unknown type is still checked.
function isExempt(page) {
  const type = page.root.querySelector("main")?.getAttribute("data-page-type");
  return TRUST_TYPES.has(type);
}

function indexGraph(ctx, pages) {
  return pages.map((page) => {
    const own = pathKey(new URL(page.url).pathname);
    const main = linksIn(ctx, page, page.main).filter((l) => l.to !== own);
    const all = linksIn(ctx, page, page.root).filter((l) => l.to !== own);
    return { page, path: own, main, all };
  });
}

// Only links inside <main> count as inbound links: a footer or nav link is on every page, so it says nothing about this page.
function checkContextualInbound(ctx, nodes) {
  const inbound = new Map();
  for (const node of nodes) {
    for (const to of new Set(node.main.map((l) => l.to))) inbound.set(to, (inbound.get(to) ?? 0) + 1);
  }
  for (const { page, path } of nodes) {
    if (path === "/" || isNoindex(page) || isExempt(page)) continue;
    const count = inbound.get(path) ?? 0;
    if (count < MIN_INBOUND) ctx.fail("links/contextual-inbound", page.url, `${count} other pages link here from their main content, you need ${MIN_INBOUND} or more. Add a link in the body of a related page.`);
  }
}

function depths(nodes) {
  const byPath = new Map(nodes.map((n) => [n.path, n]));
  const depth = new Map([["/", 0]]);
  const queue = ["/"];
  while (queue.length > 0) {
    const path = queue.shift();
    for (const link of byPath.get(path)?.all ?? []) {
      if (depth.has(link.to) || !byPath.has(link.to)) continue;
      depth.set(link.to, depth.get(path) + 1);
      queue.push(link.to);
    }
  }
  return depth;
}

// Depth is about how far a crawler has to walk, so it follows every internal link, nav and footer included.
function checkDepth(ctx, nodes) {
  const depth = depths(nodes);
  for (const { page, path } of nodes) {
    if (isNoindex(page)) continue;
    const d = depth.get(path);
    if (d === undefined) ctx.fail("links/depth", page.url, "No link path leads here from the home page.");
    else if (d > MAX_DEPTH) ctx.fail("links/depth", page.url, `${d} clicks from the home page, the limit is ${MAX_DEPTH}. Link it from a page closer to home.`);
  }
}

// The paginated series a path belongs to: "/log/page/3" and "/log" are both "/log".
const seriesOf = (path) => path.replace(/\/page\/\d+$/, "") || "/";

// Locale alternates use different anchors for the same thing, so anchors are compared within one language only.
// Pagination ("See older changes" from each page of a series to the next) reuses one anchor by design, so a link
// between two pages of the same series doesn't count.
function checkAnchorConflict(ctx, nodes) {
  const known = new Map(nodes.map((n) => [n.path, n.page.url]));
  const groups = new Map();
  for (const { page, path, main } of nodes) {
    const targets = groups.get(langOf(page)) ?? new Map();
    const counted = main.filter((l) => l.anchor && known.has(l.to) && seriesOf(l.to) !== seriesOf(path));
    for (const { anchor, to } of counted) targets.set(anchor, new Set([...(targets.get(anchor) ?? []), to]));
    groups.set(langOf(page), targets);
  }
  for (const targets of groups.values()) reportConflicts(ctx, targets, known);
}

function reportConflicts(ctx, targets, known) {
  for (const [anchor, set] of targets) {
    if (set.size > 1) ctx.fail("links/anchor-conflict", known.get([...set][0]), `The anchor "${anchor}" points to ${set.size} different pages (${[...set].slice(0, 3).join(", ")}). Give each page its own anchor text.`);
  }
}

// A planned link to a page the crawl didn't find is skipped: that page ships in a later release, and the
// step that builds it adds the link (the workflow's BUILD_STEPS rule).
function checkBriefAnchors(ctx, nodes, briefs) {
  const built = new Set(nodes.map((n) => n.path));
  for (const { page, path, main } of nodes) {
    const brief = [...briefs.values()].find((b) => pathKey(b.path) === path);
    for (const planned of (brief?.internalLinks ?? []).filter((l) => built.has(pathKey(l.to)))) {
      const to = pathKey(planned.to);
      const found = main.filter((l) => l.to === to);
      if (found.length === 0) ctx.fail("links/brief-anchor", page.url, `The brief plans a link to ${planned.to} with the anchor "${planned.anchor}", but the main content has none.`);
      else if (!found.some((l) => l.anchor.includes(normalize(planned.anchor)))) ctx.fail("links/brief-anchor", page.url, `The link to ${planned.to} says "${found[0].anchor}", the brief plans "${planned.anchor}".`);
    }
  }
}

export function checkLinkGraph(ctx, pages, briefs) {
  const nodes = indexGraph(ctx, pages);
  checkContextualInbound(ctx, nodes);
  checkDepth(ctx, nodes);
  checkAnchorConflict(ctx, nodes);
  checkBriefAnchors(ctx, nodes, briefs);
}
