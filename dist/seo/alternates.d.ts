import type { SiteConfig, SitePage } from "./types.ts";
export type Alternate = {
    readonly hreflang: string;
    readonly href: string;
};
export declare function pageLocale(site: SiteConfig, page: SitePage): string;
export declare function pageAlternates(site: SiteConfig, page: SitePage): readonly Alternate[];
export declare function alternateProblems(site: SiteConfig, pages: readonly SitePage[], page: SitePage): readonly string[];
