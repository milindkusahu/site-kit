import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";
import { MOVED_SKIPS } from "../checks/audit/moved.mjs";
import { movedProblem } from "../checks/plan/silo.mjs";
import { createContext } from "../checks/plan/util.mjs";

// 2026-12-23, gcamapk.io: a WordPress site moved as it is. 1,240 of its audit failures said a translation of a planned
// page was unplanned, and most of the rest asked a moved page for text and pictures the live site never had.
const LONG = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
const PAGES = {
  "/moved-guide/": ["/moved-guide/", "/es/moved-guide/"],
  "/new-guide/": ["/new-guide/", "/es/new-guide/"],
  "/unplanned/": ["/unplanned/", "/es/unplanned/"],
};
const brief = (p) => ({
  path: p,
  type: "howto",
  minWords: 900,
  mainEntity: "GCam",
  questions: [{ q: "Which folder holds the settings?" }],
  images: [{ src: "/planned.webp" }],
  entities: [{ name: "Camera2", sameAs: "https://en.wikipedia.org/wiki/Android" }],
  steps: ["Open the file"],
  semantics: { terms: ["watermark"] },
});

function html(base, url, group) {
  const lang = url.startsWith("/es/") ? "es" : "en";
  const links = group.map((p) => `<link rel="alternate" hreflang="${p.startsWith("/es/") ? "es" : "en"}" href="${base}${p}">`).join("");
  return `<!doctype html><html lang="${lang}"><head><title>${lang} page ${url}</title>${links}<link rel="alternate" hreflang="x-default" href="${base}${group[0]}"></head>
  <body><main data-page-type="howto"><h1>Guide ${url}</h1><p>Short lede.</p><h2>One</h2><p>${LONG}</p><ol><li data-step>Open it</li></ol><a href="https://elsewhere.example/">elsewhere</a></main></body></html>`;
}

let server;
let base;
let problems;
const root = mkdtempSync(path.join(os.tmpdir(), "moved-"));
const rulesOf = (url) => new Set(problems.filter((p) => p.url === `${base}${url}`).map((p) => p.rule));

beforeAll(async () => {
  mkdirSync(path.join(root, "docs", "briefs"), { recursive: true });
  const pages = [{ path: "/moved-guide/", type: "howto", moved: { from: "saved/moved-guide.html", on: "2026-12-22" } }, { path: "/new-guide/", type: "howto" }];
  writeFileSync(path.join(root, "docs", "silo.json"), JSON.stringify({ pages }));
  for (const p of pages) writeFileSync(path.join(root, "docs", "briefs", `${p.path.replaceAll("/", "")}.json`), JSON.stringify(brief(p.path)));
  const bodies = () => new Map([
    ...Object.values(PAGES).flatMap((group) => group.map((url) => [url, html(base, url, group)])),
    ["/es/borrowed/", html(base, "/es/borrowed/", ["/moved-guide/", "/es/borrowed/"])],
  ]);
  server = createServer((req, res) => {
    const all = bodies();
    if (req.url === "/sitemap.xml") return res.writeHead(200, { "content-type": "application/xml" }).end(`<urlset>${[...all.keys()].map((u) => `<url><loc>${base}${u}</loc></url>`).join("")}</urlset>`);
    if (all.has(req.url)) return res.writeHead(200, { "content-type": "text/html" }).end(all.get(req.url));
    return res.writeHead(req.url === "/" ? 200 : 404, { "content-type": "text/html" }).end("<html><head><title>Home</title></head><body><main>Home</main></body></html>");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  ({ problems } = await runAudit(base, { root }));
});
afterAll(() => server.close());

describe("translations of planned pages", () => {
  it("count as planned, through their own hreflang", () => {
    for (const url of ["/es/moved-guide/", "/es/new-guide/"]) {
      expect(rulesOf(url)).not.toContain("plan/unplanned-page");
      expect(rulesOf(url)).not.toContain("plan/brief-missing");
    }
  });

  it("still fail when the English page is unplanned, or doesn't list them back", () => {
    for (const url of ["/unplanned/", "/es/unplanned/", "/es/borrowed/"]) expect(rulesOf(url)).toContain("plan/unplanned-page");
  });

  it("run the brief rules that don't read English words, and none that do", () => {
    const rules = rulesOf("/es/new-guide/");
    for (const rule of ["content/images", "content/howto-image", "content/entity-schema", "content/external-link", "content/internal-link"]) expect(rules).toContain(rule);
    for (const rule of ["content/question", "content/entity", "content/main-subject", "content/serp-term", "content/depth"]) expect(rules).not.toContain(rule);
  });
});

describe("moved pages", () => {
  it("skip the rules that need new text or pictures, translations included", () => {
    for (const url of ["/moved-guide/", "/es/moved-guide/"]) for (const rule of MOVED_SKIPS) expect(rulesOf(url)).not.toContain(rule);
  });

  it("keep every other rule", () => {
    for (const rule of ["content/internal-link", "tech/canonical"]) expect(rulesOf("/moved-guide/")).toContain(rule);
  });

  it("leave a page without moved as it was", () => {
    for (const rule of ["content/question", "content/howto-image", "content/images", "content/own-image", "content/original-data", "content/entity", "content/main-subject", "content/depth", "content/paragraph-length", "content/serp-term", "content/external-link", "content/entity-schema"]) {
      expect(rulesOf("/new-guide/")).toContain(rule);
    }
  });
});

describe("site-kit plan proves the saved page", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "moved-plan-"));
  writeFileSync(path.join(dir, "en.json.gz"), gzipSync(JSON.stringify([{ page: "old-guide", h1: "Links to new-tool" }])));
  writeFileSync(path.join(dir, "old-guide.html"), "<h1>Old</h1>");
  const problem = (p, from, on = "2026-12-22") => movedProblem(createContext(dir), { path: p, moved: { from, on } });

  it("accepts a saved file, or a page inside an archive", () => {
    expect(problem("/old-guide/", "old-guide.html")).toBeNull();
    expect(problem("/old-guide/", "en.json.gz#old-guide")).toBeNull();
  });

  it("fails a new page, a missing file and a missing date", () => {
    expect(problem("/new-tool/", "en.json.gz#new-tool")).toContain("isn't in en.json.gz");
    expect(problem("/new-tool/", "en.json.gz#old-guide")).toContain("doesn't name this page");
    expect(problem("/new-tool/", "en.json.gz")).toContain("doesn't name this page");
    expect(problem("/old-guide/", "gone/old-guide.html")).toContain("doesn't exist");
    expect(problem("/old-guide/", "old-guide.html", "soon")).toContain("YYYY-MM-DD");
  });
});
