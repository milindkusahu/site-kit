import { describe, expect, it } from "vitest";
import { createSeo } from "../src/seo/create-seo.ts";
import { applyHeld, heldMode, isLive, linkIfLive, liveCount, onlyLive } from "../src/seo/held.ts";
import type { SiteConfig, SitePage } from "../src/seo/types.ts";

const site: SiteConfig = {
  name: "Demo", domain: "demo.test", origin: "https://demo.test", contactEmail: "contact@demo.test", defaultLocale: "en",
  description: "Demo site", themeColor: "#fff", backgroundColor: "#fff",
  author: { name: "A", slug: "a", jobTitle: "J", bio: "B", sameAs: [] }, sameAs: [], launched: "2026-12-01",
};
const page = (path: string, extra: Partial<SitePage> = {}): SitePage => ({
  path, title: `Title of ${path} page for the demo`, description: `Description of the ${path} page, long enough to pass the length limits of a real registry.`, keywords: [], type: "explainer",
  breadcrumb: path, parent: path === "/" ? null : "/", lastUpdated: "2026-12-20", indexable: true, inNav: true, inFooter: false, ...extra,
});
const pages: SitePage[] = [
  page("/", { type: "home", alternates: { en: "/", es: "/es/" } }),
  page("/es/", { type: "home", locale: "es", parent: null, alternates: { en: "/", es: "/es/" } }),
  page("/a/", { alternates: { en: "/a/", es: "/es/a/" } }),
  page("/es/a/", { locale: "es", alternates: { en: "/a/", es: "/es/a/" } }),
  page("/b/"),
];
const held = ["/a/", "/es/a/"];

describe("held pages in the normal build", () => {
  const live = applyHeld(pages, { held }, "live");
  const seo = createSeo(site, live);

  it("drops a held page and its translation from the registry", () => {
    expect(live.map((p) => p.path)).toEqual(["/", "/es/", "/b/"]);
  });

  it("is absent from the sitemap, llms.txt and every hreflang", () => {
    for (const text of [seo.sitemapXml(), seo.llmsTxt()]) expect(text).not.toMatch(/\/a\/|\/es\/a\//);
    expect(seo.sitemapXml()).toContain("hreflang=\"es\"");
  });

  it("keeps the registry valid and the schema free of the held address", () => {
    expect(seo.problems()).toEqual([]);
    expect(JSON.stringify(seo.graph("/b/"))).not.toContain("/a/");
  });

  it("renders a link to a held page as plain text, and a live one as a link", () => {
    expect(linkIfLive(live, "the guide", "/a/")).toBe("the guide");
    expect(linkIfLive(live, "the guide", "/a/#top")).toBe("the guide");
    expect(linkIfLive(live, "page b", "/b/")).toEqual({ text: "page b", href: "/b/" });
    expect(linkIfLive(live, "elsewhere", "https://example.com/a/")).toEqual({ text: "elsewhere", href: "https://example.com/a/" });
  });
});

describe("held pages in the second build", () => {
  const preview = applyHeld(pages, { held }, "preview");
  const seo = createSeo(site, preview);

  it("keeps the pages, as noindex, so they get every check", () => {
    expect(preview.filter((p) => !p.indexable).map((p) => p.path)).toEqual(["/a/", "/es/a/"]);
    expect(seo.meta("/a/").robots).toBe("noindex, follow");
  });

  it("keeps them out of the sitemap and llms.txt", () => {
    for (const text of [seo.sitemapXml(), seo.llmsTxt()]) expect(text).not.toMatch(/\/a\/|\/es\/a\//);
  });

  it("links to them", () => {
    expect(linkIfLive(preview, "the guide", "/a/")).toEqual({ text: "the guide", href: "/a/" });
  });
});

describe("heldMode", () => {
  it("is preview only when SITE_KIT_HELD is include", () => {
    expect(heldMode({ SITE_KIT_HELD: "include" })).toBe("preview");
    expect(heldMode({})).toBe("live");
    expect(heldMode({ SITE_KIT_HELD: "no" })).toBe("live");
  });
});

describe("links follow their target", () => {
  const related = [{ label: "Guide A", href: "/a/" }, { label: "Page B", href: "/b/" }, { label: "Elsewhere", href: "https://example.com/a/" }];

  it("leaves a card, button or related row out whole while its page is held", () => {
    const live = applyHeld(pages, { held }, "live");
    expect(onlyLive(live, related, (r) => r.href).map((r) => r.label)).toEqual(["Page B", "Elsewhere"]);
    expect(isLive(live, "/a/")).toBe(false);
  });

  it("shows them again, with no edit and no new lastUpdated, once the release has a liveOn", () => {
    const before = applyHeld(pages, { held }, "live");
    const after = applyHeld(pages, { held: [] }, "live");
    expect(onlyLive(after, related, (r) => r.href)).toHaveLength(3);
    expect(linkIfLive(after, "the guide", "/a/")).toEqual({ text: "the guide", href: "/a/" });
    const b = (list: readonly SitePage[]) => list.find((p) => p.path === "/b/");
    expect(b(after)?.lastUpdated).toBe(b(before)?.lastUpdated);
    const lastmod = (xml: string) => /<loc>https:\/\/demo.test\/b\/<\/loc>\s*<lastmod>([^<]+)/.exec(xml)?.[1];
    expect(lastmod(createSeo(site, after).sitemapXml())).toBe(lastmod(createSeo(site, before).sitemapXml()));
  });
});

describe("what else a held page must not leave behind", () => {
  it("dates a page that goes live by its liveOn, never the build date", () => {
    const built = applyHeld(pages, { held: [], liveOn: { "/a/": "2026-12-29" } }, "live").find((p) => p.path === "/a/");
    expect(built?.published).toBe("2026-12-29");
    expect(built?.lastUpdated).toBe("2026-12-29");
    const edited = applyHeld([page("/a/", { lastUpdated: "2027-01-05" })], { held: [], liveOn: { "/a/": "2026-12-29" } }, "live")[0];
    expect([edited?.published, edited?.lastUpdated]).toEqual(["2026-12-29", "2027-01-05"]);
    expect(createSeo(site, applyHeld(pages, { held: [], liveOn: { "/a/": "2026-12-29" } }, "live")).problems()).toEqual([]);
  });

  it("counts a claim from the live list", () => {
    const tools = pages.map((p) => ({ ...p, type: "tool" as const }));
    expect(liveCount(applyHeld(tools, { held }, "live"), (p) => p.type === "tool")).toBe(3);
    expect(liveCount(applyHeld(tools, { held: [] }, "live"), (p) => p.type === "tool")).toBe(5);
  });

  it("keeps a redirect to a held page until the page is live", () => {
    const redirects = [{ from: "/old-a/", to: "/a/" }, { from: "/old-b/", to: "/b/" }];
    expect(onlyLive(applyHeld(pages, { held }, "live"), redirects, (r) => r.to)).toEqual([redirects[1]]);
    expect(onlyLive(applyHeld(pages, { held: [] }, "live"), redirects, (r) => r.to)).toEqual(redirects);
  });
});

describe("a site without trailing slashes", () => {
  it("holds /a when the plan says /a/", () => {
    const bare = [page("/", { type: "home" }), page("/a", { alternates: { en: "/a", es: "/es/a" } }), page("/es/a", { locale: "es", alternates: { en: "/a", es: "/es/a" } }), page("/b")];
    const live = applyHeld(bare, { held: ["/a/", "/es/a/"] }, "live");
    expect(live.map((p) => p.path)).toEqual(["/", "/b"]);
    expect(isLive(live, "/a")).toBe(false);
    expect(isLive(live, "/b/")).toBe(true);
    expect(applyHeld(bare, { held: ["/a/"] }, "preview").find((p) => p.path === "/a")?.indexable).toBe(false);
  });
});
