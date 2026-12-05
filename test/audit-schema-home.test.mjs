import { describe, expect, it } from "vitest";
import { parsePage } from "../checks/audit/html.mjs";
import { checkStructuredData } from "../checks/audit/technical.mjs";

const LD = '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"}]}</script>';
const alt = (lang, href) => `<link rel="alternate" hreflang="${lang}" href="${href}">`;

function run(url, head) {
  const problems = [];
  checkStructuredData({ fail: (rule, u, message) => problems.push(message) }, { url, ...parsePage(`<html><head>${head}${LD}</head><body></body></html>`) });
  return problems;
}

describe("audit schema: homes need no breadcrumb", () => {
  it("treats a locale home (x-default on the root) as a home", () => {
    expect(run("https://example.com/es", alt("en", "https://example.com/") + alt("es", "https://example.com/es") + alt("x-default", "https://example.com/"))).toEqual([]);
  });

  it("still asks a locale inner page for a breadcrumb", () => {
    expect(run("https://example.com/es/about", alt("en", "https://example.com/about") + alt("x-default", "https://example.com/about"))).toEqual(["No BreadcrumbList schema."]);
  });

  it("still asks a page with no hreflang for a breadcrumb", () => {
    expect(run("https://example.com/es", "")).toEqual(["No BreadcrumbList schema."]);
  });
});
