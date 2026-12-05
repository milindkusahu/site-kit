import { describe, expect, it } from "vitest";
import { createSeo } from "../src/seo/create-seo.ts";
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
  author: { name: "Tester", slug: "tester", jobTitle: "Founder", bio: "Tests things.", sameAs: [], profilePath: "/about" },
  sameAs: [],
  launched: "2026-01-01",
  trailingSlash: false,
};

const page = (path: string, extra: Partial<SitePage> = {}): SitePage => ({
  path,
  title: `Title for the ${path} page here`,
  description: `A description for ${path} that is comfortably longer than seventy characters in total length.`,
  keywords: ["k"],
  type: "tool",
  breadcrumb: path,
  parent: path === "/" ? null : "/",
  lastUpdated: "2026-11-22",
  indexable: true,
  inNav: false,
  inFooter: false,
  ...extra,
});

const pair = { en: "/about", es: "/es/about" } as const;
const pages = [page("/", { type: "home" }), page("/about", { type: "about", alternates: pair }), page("/es/about", { type: "about", locale: "es", alternates: pair })];

describe("a site without trailing slashes", () => {
  const seo = createSeo(site, pages);

  it("keeps canonicals and hreflang slash-less, the home URL as the bare origin", () => {
    expect(seo.meta("/").canonical).toBe("https://test.example/");
    const meta = seo.meta("/es/about");
    expect(meta.canonical).toBe("https://test.example/es/about");
    expect(meta.alternates.map((a) => a.href)).toEqual(["https://test.example/about", "https://test.example/es/about", "https://test.example/about"]);
  });

  it("writes slash-less sitemap, llms.txt and breadcrumb URLs", () => {
    expect(seo.sitemapXml()).toContain("<loc>https://test.example/es/about</loc>");
    expect(seo.sitemapXml()).not.toContain("/about/");
    expect(seo.llmsTxt()).toContain("(https://test.example/about)");
    const crumbs = (seo.graph("/about")["@graph"] as { "@type": string; itemListElement?: { item: string }[] }[]).find((n) => n["@type"] === "BreadcrumbList");
    expect(crumbs?.itemListElement?.map((i) => i.item)).toEqual(["https://test.example/", "https://test.example/about"]);
  });

  it("asks for slash-less paths in the registry", () => {
    expect(seo.problems()).toEqual([]);
    const bad = createSeo(site, [...pages, page("/faq/")]);
    expect(bad.problems()).toContain("/faq/: path must not end in a slash");
  });

  it("leaves the default (trailing slashes) unchanged", () => {
    const { trailingSlash: _omit, ...slashedSite } = site;
    const slashed = createSeo(slashedSite, [page("/", { type: "home" }), page("/about/")]);
    expect(slashed.meta("/about/").canonical).toBe("https://test.example/about/");
    expect(createSeo(slashedSite, [page("/", { type: "home" }), page("/faq")]).problems()).toContain("/faq: path must end in a slash");
  });
});
