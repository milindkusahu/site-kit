import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsePage } from "../checks/audit/html.mjs";
import { checkSecurityHeaders } from "../checks/audit/index.mjs";
import { securityHeaders } from "../headers/security.mjs";

const TOOL = "<main><div data-tool></div></main>";
const TEXT = "<main><p>Text</p></main>";
let server;
let base;
let home;

const headersOf = (isolated) => ({ ...Object.fromEntries(securityHeaders().map((h) => [h.key, h.value])), ...(isolated ? { "Cross-Origin-Embedder-Policy": "require-corp" } : {}) });

beforeAll(async () => {
  server = http.createServer((req, res) => {
    res.writeHead(200, { ...headersOf(home.isolated), "content-type": "text/html" });
    res.end(home.html);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => server.close());

async function run(homePage, others = {}) {
  home = homePage;
  const problems = [];
  const pages = Object.entries({ "/": homePage, ...others }).map(([p, { html, isolated }]) => ({ url: `${base}${p}`, headers: new Headers(headersOf(isolated)), ...parsePage(html) }));
  await checkSecurityHeaders({ base, fail: (rule, url, message) => problems.push(`${rule} ${new URL(url).pathname} ${message}`) }, pages);
  return problems;
}

describe("tech/security-headers: the embedder policy", () => {
  it("passes on pages that hold the tool", async () => {
    expect(await run({ html: TOOL, isolated: true }, { "/logo/": { html: TOOL, isolated: true }, "/guide/": { html: TEXT, isolated: false } })).toEqual([]);
  });

  it("fails a home page without the tool, once", async () => {
    const problems = await run({ html: TEXT, isolated: true });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^tech\/security-headers \/ Cross-Origin-Embedder-Policy/);
  });

  it("still catches a site-wide header when the home page is the tool", async () => {
    const problems = await run({ html: TOOL, isolated: true }, { "/guide/": { html: TEXT, isolated: true }, "/privacy/": { html: TEXT, isolated: true } });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^tech\/security-headers \/guide\/ .* 2 page\(s\)/);
  });
});
