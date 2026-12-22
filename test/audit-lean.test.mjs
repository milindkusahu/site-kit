import { describe, expect, it } from "vitest";
import { parsePage } from "../checks/audit/html.mjs";
import { checkLeanContent, TOOL_MAX_WORDS } from "../checks/audit/lean.mjs";
import { CONTENT_TYPES } from "../checks/audit/page-types.mjs";
import { mainText, wordCount } from "../checks/audit/html.mjs";

const PROD = "https://example.com";
const SENT = (n, topic) => Array.from({ length: n }, (_, i) => `This sentence number ${i} explains how ${topic} works in a careful and specific way here.`).join(" ");

function page(path, { type = "tool", main = "", lang = "en", head = "" } = {}) {
  const attr = type === null ? "" : ` data-page-type="${type}"`;
  const parsed = parsePage(`<!doctype html><html lang="${lang}"><head>${head}</head><body><main${attr}>${main}</main></body></html>`);
  const text = mainText(parsed.main);
  return { url: `${PROD}${path}`, ...parsed, type: type ?? "unknown", isContent: CONTENT_TYPES.has(type), copy: { text, words: wordCount(text) } };
}

function run(pages, briefs = new Map()) {
  const problems = [];
  const ctx = { fail: (rule, url, message) => problems.push({ rule, url, message }), mapper: { pathOf: (u) => new URL(u).pathname, isInternal: (u) => new URL(u, PROD).origin === PROD } };
  checkLeanContent(ctx, pages, briefs);
  return problems;
}
const rules = (problems, rule) => problems.filter((p) => p.rule === rule);

describe("content/page-type: the gate fails closed", () => {
  it("fails an indexable page with no data-page-type, or an unknown one", () => {
    const problems = rules(run([page("/a/", { type: null }), page("/b/", { type: "blogpost" })]), "content/page-type");
    expect(problems.map((p) => p.url)).toEqual([`${PROD}/a/`, `${PROD}/b/`]);
  });

  it("passes content and trust types, and skips noindex pages", () => {
    const noindex = page("/c/", { type: null, head: '<meta name="robots" content="noindex">' });
    expect(rules(run([page("/a/", { type: "howto", main: '<img src="/x.webp" alt="Step one screen">' }), page("/b/", { type: "legal" }), noindex]), "content/page-type")).toEqual([]);
  });
});

describe("content/own-image: every content page shows something of its own", () => {
  const author = '<img src="/author.webp" alt="Photo of the author">';

  it("fails pages whose only images are shared with other pages", () => {
    const pages = [page("/a/", { main: author + '<img src="/shared.webp" alt="Shared illustration">' }), page("/b/", { main: author + '<img src="/shared.webp" alt="Shared illustration">' })];
    expect(rules(run(pages), "content/own-image").map((p) => p.url)).toEqual([`${PROD}/a/`, `${PROD}/b/`]);
  });

  it("passes a page with an image no other page uses, and a demo video", () => {
    const pages = [page("/a/", { main: author + '<img src="/a-result.webp" alt="The cut video result">' }), page("/b/", { main: `${author}<video src="/b-demo.mp4"></video>` })];
    expect(rules(run(pages), "content/own-image")).toEqual([]);
  });

  it("tells Next.js optimized images apart by their url parameter", () => {
    const next = (file) => `<img src="/_next/image?url=%2Fimages%2F${file}&amp;w=1080&amp;q=75" alt="Result of this page's tool">`;
    expect(rules(run([page("/a/", { main: next("a.webp") }), page("/b/", { main: next("b.webp") })]), "content/own-image")).toEqual([]);
    expect(rules(run([page("/a/", { main: next("same.webp") }), page("/b/", { main: next("same.webp") })]), "content/own-image")).toHaveLength(2);
  });

  it("needs two own images on a how-to", () => {
    const one = page("/how/", { type: "howto", main: '<img src="/how-1.webp" alt="First step screen">' });
    expect(rules(run([one]), "content/own-image")).toHaveLength(1);
    const two = page("/how/", { type: "howto", main: '<img src="/how-1.webp" alt="First step screen"><img src="/how-2.webp" alt="Second step screen">' });
    expect(rules(run([two]), "content/own-image")).toEqual([]);
  });

  it("lets a translation reuse its page's screenshot, and skips hubs and trust pages", () => {
    const shot = '<img src="/shot.webp" alt="The tool result">';
    const pages = [page("/a/", { main: shot }), page("/es/a/", { main: shot, lang: "es" }), page("/blog/", { type: "hub", main: shot }), page("/about/", { type: "about" })];
    expect(rules(run(pages), "content/own-image").map((p) => p.url)).toEqual([`${PROD}/a/`]);
  });
});

describe("content/shared-text: a page is mostly its own words", () => {
  it("fails a page when over 30% of its sentences are on another page in its language", () => {
    const shared = SENT(4, "compression");
    const a = page("/a/", { main: `<p>${shared} ${SENT(4, "cutting")}</p><img src="/a.webp" alt="Result of tool a">` });
    const b = page("/b/", { main: `<p>${shared} ${SENT(4, "splitting")}</p><img src="/b.webp" alt="Result of tool b">` });
    expect(rules(run([a, b]), "content/shared-text").map((p) => p.url)).toEqual([`${PROD}/a/`, `${PROD}/b/`]);
  });

  it("passes pages that share one sentence, and ignores pages with under 5 sentences", () => {
    const one = SENT(1, "privacy");
    const a = page("/a/", { main: `<p>${one} ${SENT(6, "cutting")}</p>` });
    const b = page("/b/", { main: `<p>${one} ${SENT(6, "splitting")}</p>` });
    const tiny = page("/c/", { main: `<p>${one}</p>` });
    expect(rules(run([a, b, tiny]), "content/shared-text")).toEqual([]);
  });
});

describe("content/tool-length: a tool page stays short", () => {
  const long = (n) => `<p>${Array.from({ length: n }, (_, i) => `word${i}`).join(" ")}</p>`;

  it(`fails a tool page over ${TOOL_MAX_WORDS} words with no brief, and over the brief's maxWords`, () => {
    expect(rules(run([page("/t/", { main: long(TOOL_MAX_WORDS + 50) })]), "content/tool-length")).toHaveLength(1);
    const briefs = new Map([["/t/", { path: "/t/", type: "tool", maxWords: 300 }]]);
    expect(rules(run([page("/t/", { main: long(400) })], briefs), "content/tool-length")[0].message).toContain("300");
  });

  it("does not count the tool's own UI, and checks the home page only against a brief", () => {
    const tool = page("/t/", { main: `<div data-tool>${long(2000)}</div>${long(200)}` });
    expect(rules(run([tool, page("/", { type: "home", main: long(1500) })]), "content/tool-length")).toEqual([]);
    const briefs = new Map([["/", { path: "/", type: "home", maxWords: 900 }]]);
    expect(rules(run([page("/", { type: "home", main: long(1500) })], briefs), "content/tool-length")).toHaveLength(1);
  });
});

describe("content/tool-length: a table of files isn't copy", () => {
  const row = (i, href) => `<tr><th scope="row">Port ${i}</th><td>Android 11 and newer phones</td><td><a href="${href}" aria-label="Download port ${i}">Download</a></td></tr>`;
  const table = (href) => `<table><thead><tr><th>Name</th><th>Link</th></tr></thead><tbody>${Array.from({ length: 200 }, (_, i) => row(i, href(i))).join("")}</tbody></table>`;
  const count = (main) => rules(run([page("/t/", { main })]), "content/tool-length").length;

  it("leaves out a table whose every row downloads a file", () => {
    expect(count(table((i) => `https://dl.example.net/port/${i}/`))).toBe(0);
    expect(count(table((i) => `/files/port-${i}.apk`))).toBe(0);
  });

  it("reads a link's file type, so a translated label counts too", () => {
    const german = (type) => table((i) => `https://dl.example.net/port/${i}/"${type} data-n="${i}`).replaceAll("Download", "Herunterladen");
    expect(count(german(' type="application/vnd.android.package-archive"'))).toBe(0);
    expect(count(german(""))).toBe(1);
  });

  it("counts a table with a row that has no file, and one that links to this site's own pages", () => {
    const broken = table((i) => `https://dl.example.net/port/${i}/`).replace("<tbody>", "<tbody><tr><td>Just words</td></tr>");
    expect(count(broken)).toBe(1);
    expect(count(table((i) => `${PROD}/download/${i}/`))).toBe(1);
  });
});

describe("content/serves-tool: a guide links to its tool near the top", () => {
  const briefs = new Map([["/guides/trim/", { path: "/guides/trim/", type: "howto", servesTool: "/trim-video/" }]]);
  const imgs = '<img src="/g1.webp" alt="Trim step one"><img src="/g2.webp" alt="Trim step two">';

  it("fails when the link comes after the second h2 or is missing", () => {
    const late = page("/guides/trim/", { type: "howto", main: `<h2>One</h2><p>x</p><h2>Two</h2><a href="/trim-video/">open the video trimmer</a>${imgs}` });
    expect(rules(run([late], briefs), "content/serves-tool")).toHaveLength(1);
  });

  it("passes a link before the second h2, with or without the trailing slash", () => {
    const early = page("/guides/trim/", { type: "howto", main: `<p><a href="${PROD}/trim-video">open the video trimmer</a></p><h2>One</h2><h2>Two</h2>${imgs}` });
    expect(rules(run([early], briefs), "content/serves-tool")).toEqual([]);
  });
});

// 2026-12-13, mergeimagesonline.com: a site whose URLs have no trailing slash never matched its briefs, because
// site-kit plan requires brief paths to end in / and the audit looked them up exactly.
describe("briefs match pages with or without a trailing slash", () => {
  it("applies the brief's maxWords to /a when the brief's path is /a/", () => {
    const tool = page("/a", { main: `<p>${SENT(2, "cropping")}</p>` });
    const problems = rules(run([tool], new Map([["/a/", { path: "/a/", maxWords: 5 }]])), "content/tool-length");
    expect(problems.map((p) => p.message)).toEqual([expect.stringContaining("the limit is 5")]);
  });
});
