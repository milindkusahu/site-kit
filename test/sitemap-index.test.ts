import { describe, expect, it } from "vitest";
import { createSitemapIndex } from "../src/seo/sitemap-index.ts";
import type { SiteConfig, SitePage } from "../src/seo/types.ts";

const site: SiteConfig = {
  name: "Test Site",
  domain: "test.example",
  origin: "https://test.example",
  contactEmail: "contact@test.example",
  defaultLocale: "en",
  description: "A test site.",
  themeColor: "#7c3aed",
  backgroundColor: "#0b0d12",
  author: { name: "Tester", slug: "tester", jobTitle: "Founder", bio: "Tests things.", sameAs: [] },
  sameAs: [],
  launched: "2026-01-01",
};

const page = (path: string, extra: Partial<SitePage> = {}): SitePage => ({
  path,
  title: path,
  description: path,
  keywords: [],
  type: "tool",
  breadcrumb: path,
  parent: null,
  lastUpdated: "2026-11-22",
  indexable: true,
  inNav: false,
  inFooter: false,
  ...extra,
});

const pair = { en: "/", pt: "/pt/" } as const;
const pages = [
  page("/", { alternates: pair }),
  page("/pt/", { locale: "pt", alternates: pair, lastUpdated: "2026-12-29" }),
  page("/about/", { lastUpdated: "2026-12-01" }),
  page("/404/", { indexable: false, locale: "es", lastUpdated: "2027-01-01" }),
];
const byLanguage = ({ locale }: SitePage): string => locale ?? site.defaultLocale;
const maps = createSitemapIndex(site, pages, byLanguage);

describe("sitemap index", () => {
  it("lists one sitemap a group, dated by its newest page, and none for a group with nothing to index", () => {
    expect(maps.names()).toEqual(["en", "pt"]);
    const xml = maps.index();
    expect([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, loc]) => loc)).toEqual(["https://test.example/en-sitemap.xml", "https://test.example/pt-sitemap.xml"]);
    expect([...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map(([, date]) => date)).toEqual(["2026-12-01", "2026-12-29"]);
  });

  it("puts every page in exactly one child, with its hreflang links", () => {
    expect(maps.child("en")).toContain("<loc>https://test.example/about/</loc>");
    expect(maps.child("en")).not.toContain("<loc>https://test.example/pt/</loc>");
    expect(maps.child("pt")).toContain("<loc>https://test.example/pt/</loc>");
    expect(maps.child("pt")).toContain('hreflang="x-default" href="https://test.example/"');
  });

  it("names the index in robots.txt, and nothing else there changes", () => {
    expect(maps.robots()).toContain("Sitemap: https://test.example/sitemap_index.xml\n");
    expect(maps.robots()).not.toContain("/sitemap.xml");
    expect(maps.robots()).toContain("Content-Signal:");
  });

  it("refuses a name that can't be an address, and a sitemap it doesn't have", () => {
    expect(() => createSitemapIndex(site, pages, () => "Página 1")).toThrow(/can't name a sitemap/);
    expect(() => maps.child("de")).toThrow(/No sitemap is called "de"/);
  });
});
