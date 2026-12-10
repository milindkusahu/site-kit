import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeSitemapImages } from "../assets/sitemap-images.mjs";

const PROD = "https://example.com";
const NS = "http://www.google.com/schemas/sitemap-image/1.1";
let dir = "";

function file(rel, body) {
  const full = path.join(dir, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, body);
}

const page = (main, extra = "") => `<!doctype html><html><body><header><img src="/logo.webp" alt="Logo" width="400" height="100"></header><main>${main}</main>${extra}</body></html>`;
const urlset = (...paths) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `  <url>\n    <loc>${PROD}${p}</loc>\n    <lastmod>2026-12-01</lastmod>\n  </url>`).join("\n")}\n</urlset>\n`;
const read = (rel = "sitemap.xml") => readFileSync(path.join(dir, rel), "utf8");
const locs = (xml) => [...xml.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)].map((m) => m[1]);

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "kit-sitemap-images-"));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("site-kit sitemap-images", () => {
  it("adds the content images of each built page as absolute image:image entries and declares the namespace", () => {
    file("index.html", page('<img src="/img/hero.webp" alt="Hero" width="1200" height="600"><img src="shots/one.png" alt="One" width="600" height="400">'));
    file("guide/index.html", page('<img src="/img/guide.webp" alt="Guide" width="600" height="400">'));
    file("sitemap.xml", urlset("/", "/guide/"));
    const result = writeSitemapImages(dir);
    const xml = read();
    expect(xml).toContain(`xmlns:image="${NS}"`);
    expect(locs(xml)).toEqual([`${PROD}/img/hero.webp`, `${PROD}/shots/one.png`, `${PROD}/img/guide.webp`]);
    expect(result.added).toBe(3);
  });

  it("skips chrome, decorative, tiny, empty-alt, data: and svg images", () => {
    file("index.html", page([
      '<img src="/a-hidden.webp" alt="x" aria-hidden="true" width="600" height="400">',
      '<div aria-hidden="true"><img src="/b-nested.webp" alt="x" width="600" height="400"></div>',
      '<img src="/c-presentation.webp" alt="x" role="presentation" width="600" height="400">',
      '<img src="/d-empty.webp" alt="" width="600" height="400">',
      '<img src="data:image/gif;base64,AAAA" alt="x" width="600" height="400">',
      '<img src="/e-icon.svg" alt="Icon" width="600" height="400">',
      '<img src="/f-tiny.webp" alt="Tiny" width="24" height="24">',
      '<nav><img src="/g-nav.webp" alt="Nav" width="600" height="400"></nav>',
      '<img src="https://cdn.other.com/h.webp" alt="Other" width="600" height="400">',
      '<img src="/keep.webp" alt="Keep" width="600" height="400">',
    ].join("")));
    file("sitemap.xml", urlset("/"));
    writeSitemapImages(dir);
    expect(locs(read())).toEqual([`${PROD}/keep.webp`]);
  });

  it("is idempotent and keeps hand-listed entries without duplicating them", () => {
    file("index.html", page('<img src="/img/hero.webp" alt="Hero" width="1200" height="600"><img src="/img/two.webp" alt="Two" width="600" height="400">'));
    file("sitemap.xml", urlset("/").replace("</url>", `  <image:image><image:loc>${PROD}/img/hero.webp</image:loc></image:image>\n  </url>`));
    writeSitemapImages(dir);
    const once = read();
    expect(locs(once)).toEqual([`${PROD}/img/hero.webp`, `${PROD}/img/two.webp`]);
    expect(writeSitemapImages(dir).added).toBe(0);
    expect(read()).toBe(once);
    expect(once.match(/xmlns:image=/g)).toHaveLength(1);
  });

  it("finds file-style pages and fills the child sitemaps of a sitemap index", () => {
    file("about.html", page('<img src="/about.webp" alt="About" width="600" height="400">'));
    file("sitemap-0.xml", urlset("/about"));
    file("sitemap.xml", `<?xml version="1.0"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <sitemap><loc>${PROD}/sitemap-0.xml</loc></sitemap>\n</sitemapindex>\n`);
    writeSitemapImages(dir);
    expect(locs(read("sitemap-0.xml"))).toEqual([`${PROD}/about.webp`]);
    expect(read()).not.toContain("image:image");
  });

  it("leaves pages without images or without a built file untouched, and says when there is no sitemap", () => {
    file("index.html", page("<p>Text only</p>"));
    file("sitemap.xml", urlset("/", "/gone/"));
    const before = read();
    expect(writeSitemapImages(dir).added).toBe(0);
    expect(read()).toBe(before);
    rmSync(path.join(dir, "sitemap.xml"));
    expect(() => writeSitemapImages(dir)).toThrow(/sitemap\.xml/);
  });

  it("escapes & in image URLs", () => {
    file("index.html", page('<img src="/i.webp?a=1&amp;b=2" alt="Q" width="600" height="400">'));
    file("sitemap.xml", urlset("/"));
    writeSitemapImages(dir);
    expect(read()).toContain("<image:loc>https://example.com/i.webp?a=1&amp;b=2</image:loc>");
  });
});
