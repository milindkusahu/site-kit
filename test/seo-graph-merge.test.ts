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

const seo = createSeo(site, [page("/", { type: "home" }), page("/post/", { type: "explainer" }), page("/tool/")]);
const nodes = (g: unknown) => (g as { "@graph": Record<string, unknown>[] })["@graph"];

describe("graph merge", () => {
  it("keeps the graph byte-identical without merge, or with an empty one", () => {
    const before = JSON.stringify(seo.graph("/post/"));
    expect(JSON.stringify(seo.graph("/post/", { merge: {} }))).toBe(before);
    expect(JSON.stringify(seo.graph("/post/", { merge: { page: {}, article: {} } }))).toBe(before);
  });

  it("adds new properties and overrides kit ones in place, keeping key order", () => {
    const g = nodes(
      seo.graph("/tool/", {
        merge: {
          page: { "@type": "ProfilePage", citation: ["https://source.example/"] },
          organization: { founder: { "@id": "https://test.example/about/#author" } },
          author: { knowsAbout: ["Photos"] },
          website: { description: "A test site." },
        },
      }),
    );
    const pageNode = g.find((n) => n["@id"] === "https://test.example/tool/#webpage")!;
    expect(pageNode["@type"]).toBe("ProfilePage");
    expect(Object.keys(pageNode)[0]).toBe("@type");
    expect(pageNode["citation"]).toEqual(["https://source.example/"]);
    expect(g.find((n) => n["@type"] === "Organization")!["founder"]).toEqual({ "@id": "https://test.example/about/#author" });
    expect(g.find((n) => n["@type"] === "Person")!["knowsAbout"]).toEqual(["Photos"]);
    expect(g.find((n) => n["@type"] === "WebSite")!["description"]).toBe("A test site.");
  });

  it("merges into the Article of an article page, and adds none to a page without one", () => {
    const merge = { article: { "@type": "BlogPosting", datePublished: "2026-01-02", wordCount: 400 } };
    const post = nodes(seo.graph("/post/", { merge }));
    expect(post.find((n) => n["@type"] === "BlogPosting")).toMatchObject({ datePublished: "2026-01-02", wordCount: 400, dateModified: "2026-11-22" });
    expect(post.some((n) => n["@type"] === "Article")).toBe(false);
    const tool = nodes(seo.graph("/tool/", { merge }));
    expect(tool.some((n) => n["@type"] === "BlogPosting" || n["@type"] === "Article")).toBe(false);
  });
});
