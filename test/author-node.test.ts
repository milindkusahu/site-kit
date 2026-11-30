import { describe, expect, it } from "vitest";
import { authorNode } from "../src/seo/structured-data.ts";
import type { SiteConfig } from "../src/seo/types.ts";

const base: SiteConfig = {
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

describe("authorNode", () => {
  it("points the Person url at /about/ by default", () => {
    expect(authorNode(base)).toMatchObject({ "@id": "https://test.example/about/#author", url: "https://test.example/about/" });
  });

  it("points the Person url at the author's own page when the site has one, keeping the @id", () => {
    const site = { ...base, author: { ...base.author, profilePath: "/authors/tester/" } };
    expect(authorNode(site)).toMatchObject({ "@id": "https://test.example/about/#author", url: "https://test.example/authors/tester/" });
  });
});
