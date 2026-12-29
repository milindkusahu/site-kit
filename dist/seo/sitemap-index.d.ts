import type { SiteConfig, SitePage } from "./types.ts";
export declare const SITEMAP_INDEX = "/sitemap_index.xml";
/**
 * For a site with translations or more than about 200 pages: one `/<name>-sitemap.xml` per group and an index at
 * /sitemap_index.xml. Serve the same index at /sitemap.xml, where the audit and the deploy check start.
 */
export declare function createSitemapIndex(site: SiteConfig, pages: readonly SitePage[], nameOf: (page: SitePage) => string): {
    names: () => readonly string[];
    child: (name: string) => string;
    index: () => string;
    robots: () => string;
};
