// Pages moved as they are from a live site, and translations of planned pages (3.4.0). The rules below ask for new
// text or pictures, which a moved page doesn't get, so they are left out for a silo page that carries
// "moved": { "from": "<saved page>", "on": "YYYY-MM-DD" } and for its translations. site-kit plan proves the saved page.
// On a site with "migration" in its config, every page the old site's snapshot holds is a moved page too (3.8.0).
import { byPath, pathKey } from "./paths.mjs";

export const MOVED_SKIPS = new Set([
  "content/question",
  "content/howto-image",
  "content/images",
  "content/own-image",
  "content/original-data",
  "content/entity",
  "content/entity-depth",
  "content/main-subject",
  "content/depth",
  "content/stock-phrase",
  "content/paragraph-length",
  // Search terms, AI questions, word limits and brief coverage (Milind, 2026-12-26: "yes to all three lighter checks on moved pages").
  "content/serp-term",
  "content/serp-entity",
  "content/serp-heading",
  "content/serp-block",
  "content/ai-fanout",
  "content/ai-keyword",
  "content/tool-length",
  "content/external-link",
  "content/entity-schema",
  "content/howto-steps",
  "plan/brief-missing",
]);

const alternates = (page) => page.root.querySelectorAll('link[rel="alternate"][hreflang]').map((l) => ({ lang: l.getAttribute("hreflang"), href: l.getAttribute("href") ?? "" }));

/**
 * The planned path a page stands for: its own, or for a translation the path of the page its x-default hreflang names.
 * That page must be crawled and list the translation back, so a page can't borrow a plan by pointing at it.
 */
export function plannedPath(ctx, page, pagesByPath) {
  const own = ctx.mapper.pathOf(page.url);
  const source = alternates(page).find((a) => a.lang === "x-default");
  if (!source || !ctx.mapper.isInternal(source.href)) return own;
  const path = ctx.mapper.pathOf(source.href);
  const original = pagesByPath.get(pathKey(path));
  const listsBack = original && alternates(original).some((a) => ctx.mapper.isInternal(a.href) && pathKey(ctx.mapper.pathOf(a.href)) === pathKey(own));
  return listsBack ? path : own;
}

/** Sets page.plannedPath, page.isTranslation and page.isMoved on every crawled page. */
export function markPlanned(ctx, pages, silo, old = new Set()) {
  const oldPages = new Set([...old].map(pathKey));
  const pagesByPath = new Map(pages.map((p) => [pathKey(ctx.mapper.pathOf(p.url)), p]));
  const planned = new Map((silo?.pages ?? []).map((p) => [p.path, p]));
  for (const page of pages) {
    page.plannedPath = plannedPath(ctx, page, pagesByPath);
    page.isTranslation = pathKey(page.plannedPath) !== pathKey(ctx.mapper.pathOf(page.url));
    page.isMoved = Boolean(byPath(planned, page.plannedPath)?.moved) || oldPages.has(pathKey(ctx.mapper.pathOf(page.url)));
  }
}

/** Drops the skipped rules of moved pages from a list of problems. */
export function withoutMovedSkips(problems, pages) {
  const moved = new Set(pages.filter((p) => p.isMoved).map((p) => p.url));
  return problems.filter((p) => !(moved.has(p.url) && MOVED_SKIPS.has(p.rule)));
}
