import { describe, expect, it } from "vitest";
import { detectBlocks } from "../checks/audit/blocks.mjs";
import { checkSemantics } from "../checks/audit/content.mjs";
import { parsePage } from "../checks/audit/html.mjs";

const brief = {
  path: "/cursive-font-generator/",
  semantics: { terms: ["cursive font", "unicode"], entities: ["Instagram"], headings: ["How to use the cursive font generator"], blocks: ["faq", "tabs"] },
};

function run(html, waived) {
  const { root, main } = parsePage(`<html><body><main>${html}</main></body></html>`);
  const failures = [];
  const ctx = { fail: (rule, url, message) => failures.push({ rule, message }) };
  checkSemantics(ctx, { url: "https://x.test/cursive-font-generator/", root, main }, brief, waived);
  return failures;
}

const full = `
  <h1>Cursive font generator</h1>
  <div role="tablist"><button role="tab">Script</button><button role="tab">Bold</button></div>
  <p>Each cursive font here is made of Unicode letters, so it pastes into your Instagram bio.</p>
  <h2>How to use this cursive font generator</h2><p>Type, then copy.</p>
  <h2>FAQ</h2><details><summary>Q</summary><p>A</p></details>`;

describe("serp semantics in the audit", () => {
  it("passes a page that has every shared term, entity, heading and block", () => {
    expect(run(full)).toEqual([]);
  });

  it("fails each dropped item with its own rule", () => {
    const failures = run("<h2>Other</h2><p>Nothing shared here.</p>");
    expect(failures.map((f) => f.rule).sort()).toEqual(["content/serp-block", "content/serp-block", "content/serp-entity", "content/serp-heading", "content/serp-term", "content/serp-term"]);
    expect(failures.find((f) => f.rule === "content/serp-block").message).toMatch(/FAQ|tab gallery/);
  });

  it("ignores terms that only appear in navigation or the footer", () => {
    const failures = run(full.replace("made of Unicode letters", "made of letters") + "<footer>Unicode</footer>");
    expect(failures.map((f) => f.message)).toEqual(['Term "unicode" is on 3+ of the top 5 pages and missing from this one.']);
  });

  it("lets a difference pass only when serp-decisions.json waives it", () => {
    const failures = run(full.replace("<div role=\"tablist\"><button role=\"tab\">Script</button><button role=\"tab\">Bold</button></div>", ""), { "semantics.block.tabs": "Milind 2026-12-07: one style list instead" });
    expect(failures).toEqual([]);
  });

  it("does nothing for a brief without semantics", () => {
    const { root, main } = parsePage("<main><p>x</p></main>");
    const failures = [];
    checkSemantics({ fail: () => failures.push(1) }, { url: "u", root, main }, { path: "/" });
    expect(failures).toEqual([]);
  });

  it("detects block kinds from headings and from counts", () => {
    expect(detectBlocks({ headings: ["Frequently asked questions", "Cursive vs script"], counts: { table: 1, tabs: 0 } })).toEqual(["faq", "comparison", "table"]);
    expect(detectBlocks({ headings: [], counts: { faq: 2 } })).toEqual([]);
  });
});

describe("serp semantics through the whole audit", () => {
  it("reads the brief and serp-decisions.json from the project and reports only unwaived differences", async () => {
    const { createServer } = await import("node:http");
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { runAudit } = await import("../checks/audit/index.mjs");
    const root = mkdtempSync(path.join(os.tmpdir(), "serp-sem-"));
    mkdirSync(path.join(root, "docs", "briefs"), { recursive: true });
    mkdirSync(path.join(root, "docs", "research"), { recursive: true });
    writeFileSync(path.join(root, "docs", "silo.json"), JSON.stringify({ pages: [{ path: "/", type: "home" }, { path: "/cursive/", type: "tool" }] }));
    writeFileSync(path.join(root, "docs", "briefs", "cursive.json"), JSON.stringify({ path: "/cursive/", type: "tool", semantics: { terms: ["handwriting", "script"], entities: [], headings: [], blocks: ["faq"] } }));
    writeFileSync(path.join(root, "docs", "research", "serp-decisions.json"), JSON.stringify({ "/cursive/": { "semantics.block.faq": "Milind 2026-12-07" } }));
    const page = (type, body) => `<!doctype html><html lang="en"><head><title>Cursive font generator page</title></head><body><main data-page-type="${type}">${body}</main></body></html>`;
    const server = createServer((req, res) => {
      if (req.url === "/sitemap.xml") return res.writeHead(200, { "content-type": "application/xml" }).end(`<urlset><url><loc>http://127.0.0.1:${server.address().port}/cursive/</loc></url></urlset>`);
      if (req.url === "/cursive/") return res.writeHead(200, { "content-type": "text/html" }).end(page("tool", "<h1>Cursive</h1><p>Every letter here is script.</p>"));
      if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end(page("home", '<h1>Home</h1><a href="/cursive/">Cursive</a>'));
      return res.writeHead(404).end("no");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { problems } = await runAudit(`http://127.0.0.1:${server.address().port}/`, { root });
      expect(problems.filter((p) => p.rule.startsWith("content/serp-")).map((p) => p.message)).toEqual(['Term "handwriting" is on 3+ of the top 5 pages and missing from this one.']);
    } finally {
      server.close();
    }
  });
});
