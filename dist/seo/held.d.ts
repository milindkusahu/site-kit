import type { SitePage } from "./types.ts";
/** "live" leaves held pages out. "preview" keeps them, noindex, for the checks, the reviewers and a preview. */
export type HeldMode = "live" | "preview";
/** The mode a build runs in: SITE_KIT_HELD=include builds the second (preview) version. */
export declare function heldMode(env: Readonly<Record<string, string | undefined>>): HeldMode;
/** src/lib/seo/held.json, written by `site-kit held`. liveOn: the day each later-release page went live. */
export type HeldFile = {
    readonly held: readonly string[];
    readonly liveOn?: Readonly<Record<string, string>>;
};
/**
 * The registry a build uses, from every registered page and held.json's list. Everything the site derives from the
 * registry (routes, sitemap, llms.txt, Markdown copies, feeds, menus, related links, schema, hreflang) follows.
 */
export declare function applyHeld(pages: readonly SitePage[], file: HeldFile, mode: HeldMode): readonly SitePage[];
/**
 * The live count for a claim in the text ("all 12 tools"): count from the live registry, never a typed number.
 * `matches` picks the pages the claim is about.
 */
export declare function liveCount(pages: readonly SitePage[], matches: (page: SitePage) => boolean): number;
export type LinkPart = string | {
    readonly text: string;
    readonly href: string;
};
/** Whether a site address is in the registry. An address on another site always is. */
export declare function isLive(pages: readonly SitePage[], href: string): boolean;
/**
 * Case 1, a link inside a sentence: plain text while its page is held, so the sentence still reads and no address leaks.
 * Pass the registry the build uses.
 */
export declare function linkIfLive(pages: readonly SitePage[], text: string, href: string): LinkPart;
/**
 * Case 2, anything that exists only to send the visitor to a page (a sentence, card, button, menu entry, related row):
 * left out whole while the page is held, never shown dead. `hrefOf` names the address each item points to.
 */
export declare function onlyLive<T>(pages: readonly SitePage[], items: readonly T[], hrefOf: (item: T) => string): readonly T[];
