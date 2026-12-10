import { describe, expect, it } from "vitest";
import { parsePage } from "../checks/audit/html.mjs";
import { checkSchemaProps } from "../checks/audit/schema-props.mjs";

function run(graph, launch = false) {
  const html = `<html><head><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph })}</script></head><body></body></html>`;
  const found = [];
  checkSchemaProps({ launch, fail: (rule, url, message) => found.push([rule, message]) }, { url: "https://example.com/a/", ...parsePage(html) });
  return found;
}

const author = { "@type": "Person", name: "A", url: "https://example.com/a" };
const article = { "@type": "Article", image: "https://example.com/i.png", author, datePublished: "2026-01-01", dateModified: "2026-02-01" };

describe("audit schema props", () => {
  it("passes a complete Article and VideoObject", () => {
    expect(run([article, { "@type": "VideoObject", name: "v", thumbnailUrl: "x", uploadDate: "2026-01-01" }])).toEqual([]);
  });

  it("names what a VideoObject lacks", () => {
    expect(run([{ "@type": "VideoObject", name: "v" }])).toEqual([["tech/schema-props", "VideoObject has no thumbnailUrl, uploadDate."]]);
  });

  it("asks an Article for an image and an author with a url, also when nested or a BlogPosting", () => {
    const found = run([{ "@type": "WebPage", mainEntity: { "@type": "BlogPosting", author: { "@type": "Person", name: "A" } } }]);
    expect(found).toEqual([["tech/schema-props", "BlogPosting has no image."], ["tech/schema-props", "BlogPosting author has no url."]]);
    expect(run([{ "@type": "Article", image: "x" }])).toEqual([["tech/schema-props", "Article has no author."]]);
  });

  it("fails dateModified before datePublished", () => {
    expect(run([{ "@type": "WebPage", datePublished: "2026-03-01", dateModified: "2026-02-01" }])).toEqual([["tech/schema-props", "dateModified 2026-02-01 is before datePublished 2026-03-01."]]);
  });

  it("asks for sameAs on the author and publisher only with --launch", () => {
    const graph = [{ ...article, author: { ...author } }, { "@type": "Organization", "@id": "https://example.com/#org", name: "O" }, { "@type": "WebSite", publisher: { "@id": "https://example.com/#org" } }];
    expect(run(graph)).toEqual([]);
    expect(run(graph, true)).toEqual([["tech/schema-sameas", expect.stringContaining("The author A has no sameAs")], ["tech/schema-sameas", expect.stringContaining("The publisher O has no sameAs")]]);
    expect(run([{ ...article, author: { ...author, sameAs: ["https://x.com/a"] } }], true)).toEqual([]);
  });

  it("treats a date-only datePublished as the whole day", () => {
    expect(run([{ "@type": "WebPage", datePublished: "2026-12-10", dateModified: "2026-12-10T02:00:00+05:30" }])).toEqual([]);
  });

  it("asks a string author for a Person with a url, and resolves typed references", () => {
    expect(run([{ "@type": "Article", image: "x", author: "Jane" }])).toEqual([["tech/schema-props", "Article author has no url. Give the author as a Person with a url."]]);
    const ref = { "@type": "Person", "@id": "https://example.com/#a" };
    expect(run([{ ...article, author: ref }, { ...author, "@id": "https://example.com/#a" }])).toEqual([]);
    expect(run([{ ...article, author: [author, { "@type": "Person", name: "B" }] }])).toEqual([["tech/schema-props", "Article author has no url."]]);
  });

  it("resolves a VideoObject reference and never checks it alone", () => {
    const full = { "@type": "VideoObject", "@id": "https://example.com/#v", name: "v", thumbnailUrl: "x", uploadDate: "2026-01-01" };
    expect(run([{ "@type": "WebPage", video: { "@type": "VideoObject", "@id": "https://example.com/#v" } }, full])).toEqual([]);
  });

  it("reports each sameAs entity once per audit run", () => {
    const found = [];
    const ctx = { launch: true, fail: (rule, url, message) => found.push([rule, message]) };
    const html = `<script type="application/ld+json">${JSON.stringify({ "@graph": [{ ...article, author: { ...author } }] })}</script>`;
    for (const u of ["/a/", "/b/"]) checkSchemaProps(ctx, { url: u, ...parsePage(html) });
    expect(found).toHaveLength(1);
  });
});
