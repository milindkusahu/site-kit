import { describe, expect, it } from "vitest";
import { makeMapper } from "../checks/audit/fetch.mjs";
import { parsePage } from "../checks/audit/html.mjs";
import { checkLinkGraph } from "../checks/audit/links.mjs";

const BASE = "https://example.com";
const mapper = makeMapper(BASE, null);
const a = (to, text) => `<a href="${to}">${text}</a>`;

function page(path, { main = "", nav = "", noindex = false, lang = "", type = "" } = {}) {
  const head = noindex ? '<meta name="robots" content="noindex">' : "";
  const attrs = (lang ? ` lang="${lang}"` : "");
  const typeAttr = type ? ` data-page-type="${type}"` : "";
  const html = `<html${attrs}><head>${head}</head><body><nav>${nav}</nav><main${typeAttr}>${main}</main><footer>${nav}</footer></body></html>`;
  return { url: BASE + path, ...parsePage(html) };
}

function run(pages, briefs = {}) {
  const problems = [];
  const ctx = { mapper, fail: (rule, url, message) => problems.push({ rule, url, message }) };
  checkLinkGraph(ctx, pages, new Map(Object.entries(briefs).map(([path, internalLinks]) => [path, { path, internalLinks }])));
  return problems;
}
const only = (problems, rule) => problems.filter((p) => p.rule === rule);

const hub = () => [
  page("/", { main: a("/a/", "page a") + a("/b/", "page b") }),
  page("/a/", { main: a("/b/", "page b") + a("/", "home") }),
  page("/b/", { main: a("/a/", "page a") }),
];

describe("links/contextual-inbound", () => {
  it("passes when each page has 2 inbound links from other pages' main", () => {
    expect(only(run(hub()), "links/contextual-inbound")).toHaveLength(0);
  });

  it("fails a page linked once, and ignores nav and footer links", () => {
    const pages = hub();
    pages.push(page("/c/", { main: "text" }));
    pages[0] = page("/", { main: a("/a/", "page a") + a("/b/", "page b") + a("/c/", "page c"), nav: a("/c/", "c") });
    const found = only(run(pages), "links/contextual-inbound");
    expect(found.map((p) => p.url)).toEqual([`${BASE}/c/`]);
    expect(found[0].message).toContain("1");
  });

  it("does not count self links, and skips noindex targets", () => {
    const pages = [page("/", { main: a("/n/", "n") }), page("/n/", { main: a("/n/", "me"), noindex: true })];
    expect(only(run(pages), "links/contextual-inbound")).toHaveLength(0);
  });
});

describe("links/depth", () => {
  const chain = (n) => Array.from({ length: n }, (_, i) => page(i === 0 ? "/" : `/p${i}/`, { main: i + 1 < n ? a(`/p${i + 1}/`, "next") : "" }));

  it("passes 3 clicks from home", () => {
    expect(only(run(chain(4)), "links/depth")).toHaveLength(0);
  });

  it("fails 4 clicks deep", () => {
    const found = only(run(chain(5)), "links/depth");
    expect(found.map((p) => p.url)).toEqual([`${BASE}/p4/`]);
  });

  it("counts nav links as crawl reach", () => {
    const pages = chain(5);
    pages[0] = page("/", { main: a("/p1/", "next"), nav: a("/p4/", "deep") });
    expect(only(run(pages), "links/depth")).toHaveLength(0);
  });

  it("fails a page nothing reaches", () => {
    const found = only(run([page("/", { main: "" }), page("/x/", { main: "" })]), "links/depth");
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain("No link path");
  });
});

describe("links/anchor-conflict", () => {
  it("fails one anchor pointing at two pages, ignoring case and spacing", () => {
    const pages = [page("/", { main: a("/a/", "Resize  Photo") + a("/b/", "resize photo") }), page("/a/"), page("/b/")];
    const found = only(run(pages), "links/anchor-conflict");
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain("resize photo");
  });

  it("allows the same anchor to the same page, and nav-only conflicts", () => {
    const pages = [page("/", { main: a("/a/", "resize") + a("/a/", "Resize"), nav: a("/b/", "resize") }), page("/a/"), page("/b/")];
    expect(only(run(pages), "links/anchor-conflict")).toHaveLength(0);
  });
});

describe("links/brief-anchor", () => {
  const planned = { "/a/": [{ to: "/b/", anchor: "Convert PNG" }] };

  it("passes when the planned link and anchor are in main", () => {
    const pages = [page("/a/", { main: `Try to ${a("/b/", "convert  png")} now`}), page("/b/")];
    expect(only(run(pages, planned), "links/brief-anchor")).toHaveLength(0);
  });

  it("fails a missing link", () => {
    const found = only(run([page("/a/", { main: "" }), page("/b/")], planned), "links/brief-anchor");
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain("/b/");
  });

  it("fails a link only in the nav, or with another anchor", () => {
    const nav = run([page("/a/", { nav: a("/b/", "Convert PNG") }), page("/b/")], planned);
    const other = run([page("/a/", { main: a("/b/", "click here") }), page("/b/")], planned);
    expect(only(nav, "links/brief-anchor")).toHaveLength(1);
    expect(only(other, "links/brief-anchor")[0].message).toContain("click here");
  });
});

describe("links/brief-anchor containment", () => {
  it("accepts a longer link text that contains the planned anchor", () => {
    const planned = { "/a/": [{ to: "/b/", anchor: "Convert PNG" }] };
    const pages = [page("/a/", { main: a("/b/", "Convert PNG to WebP, free") }), page("/b/")];
    expect(only(run(pages, planned), "links/brief-anchor")).toHaveLength(0);
  });
});

describe("links/anchor-conflict targets", () => {
  it("ignores links to files that are not crawled pages", () => {
    const pages = [page("/", { main: a("/a.pdf", "download") + a("/b.pdf", "download") })];
    expect(only(run(pages), "links/anchor-conflict")).toHaveLength(0);
  });
});

describe("links/brief-anchor and pages not built yet", () => {
  it("skips a planned link to a page the crawl didn't find (a later release adds it)", () => {
    const planned = { "/a/": [{ to: "/later/", anchor: "a later page" }, { to: "/b/", anchor: "page b" }] };
    expect(only(run(hub(), planned), "links/brief-anchor")).toHaveLength(0);
  });
});

describe("links/contextual-inbound page types", () => {
  const withType = (type) => [page("/", { main: a("/x/", "x") }), page("/x/", { main: "text", type })];
  const flagged = (type) => only(run(withType(type)), "links/contextual-inbound").some((p) => p.url === `${BASE}/x/`);

  it("exempts trust and utility pages", () => {
    for (const type of ["legal", "contact", "changelog", "about", "author", "utility"]) expect(flagged(type)).toBe(false);
  });

  it("still checks content pages, and pages with no or an unknown type", () => {
    for (const type of ["tool", "howto", "hub", "", "mystery"]) expect([type, flagged(type)]).toEqual([type, true]);
  });
});

describe("links/anchor-conflict languages", () => {
  const two = (langA, langB) => [
    page("/", { main: a("/en-50/", "50 kb"), lang: langA }),
    page("/es/", { main: a("/es-50/", "50 kb"), lang: langB }),
    page("/en-50/"),
    page("/es-50/"),
  ];

  it("does not compare anchors across languages", () => {
    expect(only(run(two("en", "es-ES")), "links/anchor-conflict")).toHaveLength(0);
  });

  it("still fails within one language, with a full page URL", () => {
    const found = only(run(two("es", "es-ES")), "links/anchor-conflict");
    expect(found).toHaveLength(1);
    expect(found[0].url.startsWith(BASE)).toBe(true);
  });

  it("tells Simplified and Traditional Chinese apart", () => {
    expect(only(run(two("zh-CN", "zh-TW")), "links/anchor-conflict")).toHaveLength(0);
  });

  it("groups pages with no lang together", () => {
    expect(only(run(two("", "")), "links/anchor-conflict")).toHaveLength(1);
  });
});

describe("anchor text", () => {
  it("separates child elements with a space", () => {
    const pages = [
      page("/", { main: a("/b/", "<span>add a watermark</span><span>to a photo</span>") }),
      page("/b/"),
    ];
    const found = run(pages, { "/": [{ to: "/b/", anchor: "add a watermark to a photo" }] });
    expect(only(found, "links/brief-anchor")).toHaveLength(0);
  });
});

describe("anchor text reads like the page", () => {
  it("keeps a word split by inline tags whole, and decodes entities", () => {
    const pages = [...hub(), page("/c/", { main: a("/a/", "Re<b>size</b> &amp; crop") })];
    const found = only(run(pages, { "/c/": [{ to: "/a/", anchor: "resize & crop" }] }), "links/brief-anchor");
    expect(found).toHaveLength(0);
  });
});

describe("links/anchor-conflict and pagination", () => {
  it("lets one 'older' anchor point to each next page of a paginated series", () => {
    const pages = [
      ...hub(),
      page("/log/", { main: a("/log/page/2/", "See older changes") }),
      page("/log/page/2/", { main: a("/log/page/3/", "See older changes") + a("/log/", "See newer changes") }),
      page("/log/page/3/", { main: a("/log/page/2/", "See newer changes") }),
    ];
    expect(only(run(pages), "links/anchor-conflict")).toHaveLength(0);
  });
});
