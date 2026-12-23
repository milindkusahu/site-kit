import type { SitePage } from "./types.ts";

/** "live" leaves held pages out. "preview" keeps them, noindex, for the checks, the reviewers and a preview. */
export type HeldMode = "live" | "preview";

/** The mode a build runs in: SITE_KIT_HELD=include builds the second (preview) version. */
export function heldMode(env: Readonly<Record<string, string | undefined>>): HeldMode {
  return env["SITE_KIT_HELD"] === "include" ? "preview" : "live";
}

/** src/lib/seo/held.json, written by `site-kit held`. liveOn: the day each later-release page went live. */
export type HeldFile = { readonly held: readonly string[]; readonly liveOn?: Readonly<Record<string, string>> };

// One key per address: "/a", "/a/" and an accented "/caf%C3%A9/" and "/café/" each name one page. (checks/plan/util.mjs addressKey is the same function.)
function keyOf(value: string): string {
  let text = value.split(/[?#]/)[0] ?? "";
  try {
    text = decodeURI(text);
  } catch {
    // keep it as written
  }
  text = `/${text.replace(/^\/+/, "")}`.replace(/\/{2,}/g, "/");
  return text.length > 1 ? text.replace(/\/+$/, "") : text;
}

function withoutHeldAlternates(page: SitePage, held: ReadonlySet<string>): SitePage {
  if (!page.alternates) return page;
  const kept = Object.fromEntries(Object.entries(page.alternates).filter(([, path]) => !held.has(keyOf(path))));
  if (Object.keys(kept).length === Object.keys(page.alternates).length) return page;
  const { alternates: _dropped, ...rest } = page;
  return Object.keys(kept).length > 1 ? { ...rest, alternates: kept } : rest;
}

/**
 * The registry a build uses, from every registered page and held.json's list. Everything the site derives from the
 * registry (routes, sitemap, llms.txt, Markdown copies, feeds, menus, related links, schema, hreflang) follows.
 */
export function applyHeld(pages: readonly SitePage[], file: HeldFile, mode: HeldMode): readonly SitePage[] {
  const set = new Set(file.held.map(keyOf));
  if (mode === "preview") return pages.map((p) => (set.has(keyOf(p.path)) ? { ...p, indexable: false } : p));
  return pages.filter((p) => !set.has(keyOf(p.path))).map((p) => withLiveOn(withoutHeldAlternates(p, set), liveOnOf(file, p.path)));
}

function liveOnOf(file: HeldFile, path: string): string | undefined {
  const entry = Object.entries(file.liveOn ?? {}).find(([p]) => keyOf(p) === keyOf(path));
  return entry?.[1];
}

/** A page's "published" date is the day its release went live, not the day it was built; lastUpdated is never earlier. */
function withLiveOn(page: SitePage, liveOn: string | undefined): SitePage {
  if (liveOn === undefined) return page;
  return { ...page, published: liveOn, lastUpdated: page.lastUpdated > liveOn ? page.lastUpdated : liveOn };
}

/**
 * The live count for a claim in the text ("all 12 tools"): count from the live registry, never a typed number.
 * `matches` picks the pages the claim is about.
 */
export function liveCount(pages: readonly SitePage[], matches: (page: SitePage) => boolean): number {
  return pages.filter((p) => p.indexable && matches(p)).length;
}

export type LinkPart = string | { readonly text: string; readonly href: string };

/** Where an address is read from: the page's own address (default "/") and the site's origin, so "held/", "../held/" and "https://<origin>/held/" resolve like a browser does. */
export type LinkBase = { readonly from?: string; readonly origin?: string };

const PLACEHOLDER = "https://registry.invalid";

// The path an address points to on this site, or null for another site or a non-page link (mailto:, #top).
function sitePathOf(href: string, base: LinkBase): string | null {
  if (href.startsWith("#")) return null;
  const origin = base.origin ?? PLACEHOLDER;
  let url: URL;
  try {
    url = new URL(href, new URL(base.from ?? "/", origin));
  } catch {
    return null;
  }
  return url.origin === new URL(origin).origin ? url.pathname : null;
}

/** Whether an address is live: it isn't a page of this site, or the registry has it. A held page is the only page that isn't. */
export function isLive(pages: readonly SitePage[], href: string, base: LinkBase = {}): boolean {
  const path = sitePathOf(href, base);
  return path === null || pages.some((p) => keyOf(p.path) === keyOf(path));
}

/**
 * Case 1, a link inside a sentence: plain text while its page is held, so the sentence still reads and no address leaks.
 * Pass the registry the build uses, and the page's own path and the site origin (`base`) when the href may be relative or absolute.
 */
export function linkIfLive(pages: readonly SitePage[], text: string, href: string, base: LinkBase = {}): LinkPart {
  return isLive(pages, href, base) ? { text, href } : text;
}

/**
 * Case 2, anything that exists only to send the visitor to a page (a sentence, card, button, menu entry, related row):
 * left out whole while the page is held, never shown dead. `hrefOf` names the address each item points to.
 */
export function onlyLive<T>(pages: readonly SitePage[], items: readonly T[], hrefOf: (item: T) => string, base: LinkBase = {}): readonly T[] {
  return items.filter((item) => isLive(pages, hrefOf(item), base));
}
