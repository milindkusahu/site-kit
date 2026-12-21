import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAudit } from "../checks/audit/index.mjs";

// 2026-12-13, mergeimagesonline.com: on a site whose URLs have no trailing slash, a planned page with a brief failed
// plan/unplanned-page and plan/brief-missing, because site-kit plan requires silo and brief paths to end in /
// and the audit looked them up exactly.
const html = `<!doctype html><html lang="en"><head><title>Merge photo and signature</title></head>
  <body><main data-page-type="tool"><h1>Merge photo and signature</h1><p>Drop both files.</p></main></body></html>`;
let server;
let base;
const root = mkdtempSync(path.join(os.tmpdir(), "slashless-"));

beforeAll(async () => {
  mkdirSync(path.join(root, "docs", "briefs"), { recursive: true });
  writeFileSync(path.join(root, "docs", "silo.json"), JSON.stringify({ pages: [{ path: "/merge-photo-and-signature/", type: "tool" }] }));
  writeFileSync(path.join(root, "docs", "briefs", "merge.json"), JSON.stringify({ path: "/merge-photo-and-signature/", type: "tool" }));
  server = createServer((req, res) => {
    if (req.url === "/sitemap.xml") return res.end(`<urlset><url><loc>${base}/merge-photo-and-signature</loc></url></urlset>`);
    if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><html lang="en"><head><title>Home</title></head><body><main><a href="/merge-photo-and-signature">Merge</a></main></body></html>');
    if (req.url === "/merge-photo-and-signature") return res.writeHead(200, { "content-type": "text/html" }).end(html);
    res.writeHead(404, { "content-type": "text/html" }).end("<html><body><main>Not found</main></body></html>");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());

describe("a site without trailing slashes", () => {
  it("finds the planned page and its brief", async () => {
    const { problems } = await runAudit(base, { root });
    const mine = problems.filter((p) => p.url.includes("merge-photo-and-signature")).map((p) => p.rule);
    expect(mine).not.toContain("plan/unplanned-page");
    expect(mine).not.toContain("plan/brief-missing");
  });
});
