import { indexable } from "./pages.ts";
import { robotsTxt, sitemapXml } from "./sitemap.ts";
import type { SiteConfig, SitePage } from "./types.ts";
import { siteUrl } from "./url.ts";

export const SITEMAP_INDEX = "/sitemap_index.xml";

const SAFE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const newest = (pages: readonly SitePage[]): string =>
  pages.map(({ lastUpdated }) => lastUpdated).reduce((best, date) => (Date.parse(date) > Date.parse(best) ? date : best));

function grouped(pages: readonly SitePage[], nameOf: (page: SitePage) => string): ReadonlyMap<string, readonly SitePage[]> {
  const groups = new Map<string, SitePage[]>();
  for (const page of indexable(pages)) {
    const name = nameOf(page);
    if (!SAFE_NAME.test(name)) throw new Error(`${page.path}: "${name}" can't name a sitemap. Use lower-case letters, digits and single dashes.`);
    groups.set(name, [...(groups.get(name) ?? []), page]);
  }
  return groups;
}

/**
 * For a site with translations or more than about 200 pages: one `/<name>-sitemap.xml` per group and an index at
 * /sitemap_index.xml. Serve the same index at /sitemap.xml, where the audit and the deploy check start.
 */
export function createSitemapIndex(site: SiteConfig, pages: readonly SitePage[], nameOf: (page: SitePage) => string) {
  const groups = grouped(pages, nameOf);
  return {
    names: (): readonly string[] => [...groups.keys()],
    child: (name: string): string => {
      const listed = groups.get(name);
      if (listed === undefined) throw new Error(`No sitemap is called "${name}". There are: ${[...groups.keys()].join(", ")}.`);
      return sitemapXml(site, listed);
    },
    index: (): string => {
      const children = [...groups].map(
        ([name, listed]) => `  <sitemap>\n    <loc>${siteUrl(site, `/${name}-sitemap.xml`)}</loc>\n    <lastmod>${newest(listed)}</lastmod>\n  </sitemap>`,
      );
      return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${children.join("\n")}\n</sitemapindex>\n`;
    },
    robots: (): string => robotsTxt(site).replace(siteUrl(site, "/sitemap.xml"), siteUrl(site, SITEMAP_INDEX)),
  };
}
