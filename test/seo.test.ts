import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSeo } from "../src/seo/create-seo.ts";
import type { SiteConfig, SitePage } from "../src/seo/types.ts";
import { organizationNode } from "../src/seo/structured-data.ts";
import { withTrailingSlash } from "../src/seo/url.ts";

// fast-check takes up to a second to build this the first time. Built here, that isn't counted against a test's time limit.
const WEB_PATH = fc.webPath();
fc.sample(WEB_PATH, 1);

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

describe("createSeo", () => {
  it("uses a page's own share card in the head tags and the schema graph", () => {
    const seo = createSeo(site, [page("/", { type: "home" }), page("/tool/", { ogImage: "/og/pages/tool.png" }), page("/guide/", { type: "howto", ogImage: "/og/pages/guide.png" })]);
    expect(seo.meta("/tool/").ogImage).toBe("https://test.example/og/pages/tool.png");
    expect(seo.meta("/").ogImage).toBe("https://test.example/og/default.png");
    expect(JSON.stringify(seo.article("/guide/"))).toContain("https://test.example/og/pages/guide.png");
    expect(seo.meta("/tool/", { ogImage: "/og/other.png" }).ogImage).toBe("https://test.example/og/other.png");
  });

  it("gives the manifest a stable id", () => {
    expect(JSON.parse(createSeo(site, [page("/", { type: "home" })]).webManifest())).toMatchObject({ id: "/", start_url: "/" });
  });

  it("adds a When to use section to llms.txt only when the site gives one", () => {
    const pages = [page("/", { type: "home" })];
    expect(createSeo(site, pages).llmsTxt()).not.toContain("## When to use");
    const withUses = createSeo({ ...site, whenToUse: ["Joining photos into one image"] }, pages).llmsTxt();
    expect(withUses).toContain("## When to use\n\n- Joining photos into one image\n\n## Pages");
  });

  it("adds Notes for agents after When to use only when the site gives them", () => {
    const pages = [page("/", { type: "home" })];
    expect(createSeo(site, pages).llmsTxt()).not.toContain("## Notes for agents");
    const withNotes = createSeo({ ...site, whenToUse: ["Resizing a photo"], agentNotes: ["There is no API."] }, pages).llmsTxt();
    expect(withNotes).toContain("## When to use\n\n- Resizing a photo\n\n## Notes for agents\n\n- There is no API.\n\n## Pages");
  });

  it("passes a valid registry", () => {
    const seo = createSeo(site, [page("/", { type: "home" }), page("/a/", { type: "howto" }), page("/b/", { type: "about" })]);
    expect(seo.problems()).toEqual([]);
  });

  it("reports lengths, duplicates, slashes and missing parents", () => {
    const seo = createSeo(site, [page("/", { type: "home" }), page("/x", { title: "A title that runs far past the fifty five character ceiling for titles", parent: "/missing/" }), page("/y/", { description: "too short" }), page("/z/", { title: "Title for the /y/ page here" })]);
    const problems = seo.problems().join("\n");
    expect(problems).toContain("title is");
    expect(problems).toContain("must end in a slash");
    expect(problems).toContain("parent /missing/");
    expect(problems).toContain("description is");
    expect(problems).toContain("Duplicate title");
  });

  it("takes datePublished from published, and from lastUpdated when published is absent", () => {
    const seo = createSeo(site, [page("/", { type: "home" }), page("/g/", { type: "howto", published: "2026-01-05" }), page("/h/", { type: "howto" })]);
    expect(seo.article("/g/")).toMatchObject({ datePublished: "2026-01-05", dateModified: "2026-11-22" });
    expect(seo.article("/h/")).toMatchObject({ datePublished: "2026-11-22", dateModified: "2026-11-22" });
  });

  it("gives the schema's dates a time and the site's offset only when the site names one", () => {
    const pages = [page("/", { type: "home" }), page("/g/", { type: "howto", published: "2026-01-05" })];
    const dated = createSeo({ ...site, utcOffset: "+05:30" }, pages);
    expect(dated.article("/g/")).toMatchObject({ datePublished: "2026-01-05T00:00:00+05:30", dateModified: "2026-11-22T00:00:00+05:30" });
    const graph = JSON.stringify(dated.graph("/g/"));
    expect(graph).toContain('"dateModified":"2026-11-22T00:00:00+05:30"');
  });

  it("reports a published date that is malformed or after lastUpdated", () => {
    const seo = createSeo(site, [page("/", { type: "home" }), page("/a/", { published: "5 Jan 2026" }), page("/b/", { published: "2027-01-01" }), page("/c/", { published: "2026-02-31" }), page("/d/", { published: "2026-13-01" })]);
    const problems = seo.problems().join("\n");
    expect(problems).toContain('/a/: published "5 Jan 2026" must be YYYY-MM-DD');
    expect(problems).toContain("/b/: published 2027-01-01 is after lastUpdated 2026-11-22");
    expect(problems).toContain('/c/: published "2026-02-31" must be YYYY-MM-DD');
    expect(problems).toContain('/d/: published "2026-13-01" must be YYYY-MM-DD');
  });

  it("reports a parent loop instead of hanging", () => {
    const seo = createSeo(site, [page("/", { type: "home", parent: "/" }), page("/a/", { parent: "/b/" }), page("/b/", { parent: "/a/" })]);
    const problems = seo.problems().join("\n");
    expect(problems).toContain("/: parent loop");
    expect(problems).toContain("/a/: parent loop");
    expect(() => seo.trail("/a/")).toThrow("Parent loop");
  });

  it("reports a missing ancestor further up instead of throwing", () => {
    const seo = createSeo(site, [page("/", { type: "home" }), page("/c/", { parent: "/a/" }), page("/a/", { parent: "/missing/" })]);
    const problems = seo.problems().join("\n");
    expect(problems).toContain("/a/: parent /missing/ isn't registered");
    expect(problems).toContain("/c/: ancestor /a/ has parent /missing/, which isn't registered");
  });

  it("names the loop when a page sits below one but isn't in it", () => {
    const seo = createSeo(site, [page("/", { type: "home" }), page("/c/", { parent: "/a/" }), page("/a/", { parent: "/b/" }), page("/b/", { parent: "/a/" })]);
    const problems = seo.problems();
    expect(problems).toContain("/a/: parent loop, the page is its own ancestor");
    expect(problems).toContain("/c/: its ancestors loop at /a/");
  });

  it("builds canonicals, trails and a sitemap of indexable pages only", () => {
    const seo = createSeo(site, [page("/", { type: "home" }), page("/a/"), page("/hidden/", { indexable: false })]);
    expect(seo.meta("/a/").canonical).toBe("https://test.example/a/");
    expect(seo.trail("/a/").map((c) => c.path)).toEqual(["/", "/a/"]);
    expect(seo.sitemapXml()).toContain("https://test.example/a/");
    expect(seo.sitemapXml()).not.toContain("/hidden/");
    expect(seo.meta("/hidden/").robots).toContain("noindex");
  });

  it("declares Content Signals inside the User-agent: * group of robots.txt", () => {
    const robots = createSeo(site, [page("/", { type: "home" })]).robotsTxt();
    const group = robots.split("\n\n")[0] ?? "";
    expect(group.startsWith("User-agent: *\n")).toBe(true);
    expect(group).toContain("\nContent-Signal: search=yes, ai-input=yes, ai-train=yes");
    const custom = createSeo({ ...site, contentSignal: "search=yes, ai-input=yes, ai-train=no" }, [page("/", { type: "home" })]).robotsTxt();
    expect(custom).toContain("Content-Signal: search=yes, ai-input=yes, ai-train=no\n");
  });

  it("falls back to the default Content Signals when contentSignal is blank", () => {
    for (const blank of ["", "   "]) {
      const robots = createSeo({ ...site, contentSignal: blank }, [page("/", { type: "home" })]).robotsTxt();
      expect(robots).toContain("Content-Signal: search=yes, ai-input=yes, ai-train=yes\n");
    }
  });

  it("title building is idempotent", () => {
    const seo = createSeo(site, [page("/", { type: "home" })]);
    fc.assert(fc.property(fc.string(), (t) => { expect(seo.title(seo.title(t))).toBe(seo.title(t)); }));
  });

  it("withTrailingSlash is idempotent and strips queries", () => {
    fc.assert(fc.property(WEB_PATH, (p) => {
      const once = withTrailingSlash(p);
      expect(withTrailingSlash(once)).toBe(once);
      expect(once.includes("?")).toBe(false);
    }));
  });
});

describe("organizationNode", () => {
  it("has a contact point from the contact email", () => {
    expect(organizationNode(site)["contactPoint"]).toEqual({ "@type": "ContactPoint", contactType: "customer support", email: "contact@test.example", availableLanguage: "en" });
  });

  it("adds a country-only address only when the site sets a country", () => {
    expect(organizationNode(site)["address"]).toBeUndefined();
    expect(organizationNode({ ...site, country: "IN" })["address"]).toEqual({ "@type": "PostalAddress", addressCountry: "IN" });
  });
});
