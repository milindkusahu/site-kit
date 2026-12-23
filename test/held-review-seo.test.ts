import { describe, expect, it } from "vitest";
import { createSeo } from "../src/seo/create-seo.ts";
import { pageAlternates } from "../src/seo/alternates.ts";
import { applyHeld, isLive, linkIfLive, onlyLive } from "../src/seo/held.ts";
import type { SiteConfig, SitePage } from "../src/seo/types.ts";

const site: SiteConfig = {
  name: "Demo", domain: "demo.test", origin: "https://demo.test", contactEmail: "contact@demo.test", defaultLocale: "en",
  description: "Demo site", themeColor: "#fff", backgroundColor: "#fff",
  author: { name: "A", slug: "a", jobTitle: "J", bio: "B", sameAs: [] }, sameAs: [], launched: "2026-12-01",
};
const page = (path: string, extra: Partial<SitePage> = {}): SitePage => ({
  path, title: `Title of ${path} page for the demo`, description: `Description of the ${path} page, long enough to pass the length limits of a real registry.`,
  keywords: [], type: "explainer", breadcrumb: path, parent: path === "/" ? null : "/", lastUpdated: "2026-12-20", indexable: true, inNav: true, inFooter: false, ...extra,
});
const live = [page("/", { type: "home" }), page("/dir/x/"), page("/b/")];
const file = { held: ["/held/"] };
const registry = applyHeld([...live, page("/held/")], file, "live");
const here = { from: "/", origin: "https://demo.test" };

describe("isLive resolves an address the way the browser does", () => {
  it("treats every way of writing a held address as held", () => {
    for (const href of ["/held/", "/held", "/held/#top", "/held?x=1", "/held/?x=1#y", "held/", "./held/", "https://demo.test/held/", "https://demo.test/held?a=1", "//demo.test/held/"]) {
      expect(isLive(registry, href, here), href).toBe(false);
    }
    expect(isLive(registry, "../held/", { ...here, from: "/dir/x/" })).toBe(false);
    expect(isLive(registry, "../../held/", { ...here, from: "/dir/x/" })).toBe(false);
  });

  it("keeps a live page, another site and non-page links live", () => {
    for (const href of ["/b/", "/b", "b/", "./b/", "https://demo.test/b/", "https://other.test/held/", "mailto:a@b.test", "tel:123", "#top", "/b/?x=1#y"]) {
      expect(isLive(registry, href, here), href).toBe(true);
    }
    expect(isLive(registry, "held/", { ...here, from: "/dir/x/" })).toBe(false); // /dir/x/held/ is a page nobody registered: plain text, never a dead link
    expect(isLive(registry, "x/", { ...here, from: "/dir/" })).toBe(true);
  });

  it("passes the same resolution to linkIfLive and onlyLive", () => {
    expect(linkIfLive(registry, "the guide", "./held/", here)).toBe("the guide");
    expect(linkIfLive(registry, "the guide", "https://demo.test/held/", here)).toBe("the guide");
    expect(linkIfLive(registry, "page b", "./b/", here)).toEqual({ text: "page b", href: "./b/" });
    expect(onlyLive(registry, ["held/", "b/"], (h) => h, here)).toEqual(["b/"]);
  });
});

describe("an English page that is live while its translation is held in a later batch", () => {
  const trio = [
    page("/", { type: "home", alternates: { en: "/", es: "/es/", fr: "/fr/" } }),
    page("/es/", { type: "home", locale: "es", parent: null, alternates: { en: "/", es: "/es/", fr: "/fr/" } }),
    page("/fr/", { type: "home", locale: "fr", parent: null, alternates: { en: "/", es: "/es/", fr: "/fr/" } }),
    page("/tool/", { alternates: { en: "/tool/", es: "/es/tool/" } }),
    page("/es/tool/", { locale: "es", alternates: { en: "/tool/", es: "/es/tool/" } }),
  ];
  const held = ["/es/", "/es/tool/"];
  const seo = createSeo(site, applyHeld(trio, { held }, "live"));
  const sitemap = seo.sitemapXml();

  it("names no held version in hreflang, the sitemap or llms.txt", () => {
    expect(sitemap).not.toContain("/es/");
    expect(seo.llmsTxt()).not.toContain("/es/");
    expect(sitemap).toContain('hreflang="fr"');
    expect(sitemap).toContain('hreflang="x-default"');
  });

  it("drops the pair to nothing when one language is left, and keeps the rest", () => {
    expect(pageAlternates(site, seo.page("/tool/"))).toEqual([]);
    expect(pageAlternates(site, seo.page("/")).map((a) => a.hreflang).sort()).toEqual(["en", "fr", "x-default"]);
    expect(seo.problems()).toEqual([]);
  });

  it("leaves no held address in the page's schema, and the language list can be built from the live registry", () => {
    expect(JSON.stringify(seo.graph("/tool/"))).not.toContain("/es/");
    const languages = seo.pages.filter((p) => p.alternates?.["en"] === "/").map((p) => p.locale ?? "en");
    expect(languages.sort()).toEqual(["en", "fr"]);
  });

  it("keeps every alternate in the preview build", () => {
    const preview = createSeo(site, applyHeld(trio, { held }, "preview"));
    expect(preview.sitemapXml()).toContain('hreflang="fr"');
    expect(preview.page("/tool/").alternates).toEqual({ en: "/tool/", es: "/es/tool/" });
  });
});
