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
  author: { name: "Tester", slug: "tester", jobTitle: "Founder", bio: "Tests things.", sameAs: [] },
  sameAs: [],
  launched: "2026-01-01",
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

const pair = { en: "/resize/", es: "/es/redimensionar/" } as const;
const pages = [
  page("/", { type: "home" }),
  page("/resize/", { alternates: pair, images: ["/img/a.webp", "/img/b.webp"] }),
  page("/es/redimensionar/", { locale: "es", alternates: pair }),
  page("/about/"),
];

describe("locale alternates", () => {
  const seo = createSeo(site, pages);

  it("gives a paired page hreflang links with x-default on the default locale, in order", () => {
    expect(seo.meta("/es/redimensionar/").alternates).toEqual([
      { hreflang: "en", href: "https://test.example/resize/" },
      { hreflang: "es", href: "https://test.example/es/redimensionar/" },
      { hreflang: "x-default", href: "https://test.example/resize/" },
    ]);
  });

  it("gives an unpaired page no alternates and the default locale", () => {
    const meta = seo.meta("/about/");
    expect(meta.alternates).toEqual([]);
    expect(meta.locale).toBe("en");
  });

  it("sets the WebPage inLanguage from the page's own locale", () => {
    const nodes = seo.graph("/es/redimensionar/")["@graph"] as { "@type": string; inLanguage?: string }[];
    expect(nodes.find((n) => n["@type"] === "WebPage")?.inLanguage).toBe("es");
  });

  it("writes hreflang and image entries into the sitemap only for pages that have them", () => {
    const xml = seo.sitemapXml();
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(xml).toContain('<xhtml:link rel="alternate" hreflang="es" href="https://test.example/es/redimensionar/"/>');
    expect(xml).toContain('<xhtml:link rel="alternate" hreflang="x-default" href="https://test.example/resize/"/>');
    expect(xml).toContain("<image:image><image:loc>https://test.example/img/b.webp</image:loc></image:image>");
    const about = xml.split("<url>").find((u) => u.includes("/about/")) ?? "";
    expect(about).not.toContain("xhtml:link");
  });

  it("keeps a sitemap without alternates or images byte-identical to before", () => {
    const plain = createSeo(site, [page("/", { type: "home" }), page("/about/")]).sitemapXml();
    expect(plain).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        "  <url>\n    <loc>https://test.example/</loc>\n    <lastmod>2026-11-22</lastmod>\n  </url>\n" +
        "  <url>\n    <loc>https://test.example/about/</loc>\n    <lastmod>2026-11-22</lastmod>\n  </url>\n</urlset>\n",
    );
  });

  it("passes a registry whose pairs link both ways", () => {
    expect(seo.problems()).toEqual([]);
  });

  it("reports a pair that isn't registered, doesn't link back, or leaves out the page itself", () => {
    const broken = createSeo(site, [
      page("/", { type: "home" }),
      page("/a/", { alternates: { en: "/a/", es: "/es/a/" } }),
      page("/b/", { alternates: { en: "/b/", es: "/es/b/" } }),
      page("/es/b/", { locale: "es", alternates: { es: "/es/b/" } }),
      page("/c/", { alternates: { en: "/x/", es: "/es/b/" } }),
    ]).problems();
    expect(broken).toContain("/a/: alternate es is /es/a/, which isn't registered");
    expect(broken).toContain("/b/: alternate /es/b/ doesn't list /b/ back under en");
    expect(broken).toContain("/c/: its alternates don't include the page itself under en");
  });

  it("reports a back-link under a different hreflang code than the page's own", () => {
    const mismatched = createSeo(site, [
      page("/", { type: "home" }),
      page("/a/", { alternates: { en: "/a/", es: "/es/a/" } }),
      page("/es/a/", { locale: "es", alternates: { fr: "/a/", es: "/es/a/" } }),
    ]).problems();
    expect(mismatched).toContain("/a/: alternate /es/a/ doesn't list /a/ back under en");
  });
});
