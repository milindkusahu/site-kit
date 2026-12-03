import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsePage } from "../checks/audit/html.mjs";
import { checkFaviconIco, checkFaviconLinks } from "../checks/audit/technical.mjs";

let server;
let base;
let ico;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/favicon.ico" && ico) {
      res.writeHead(200, { "content-type": "image/x-icon" });
      return res.end(Buffer.from([0, 0, 1, 0]));
    }
    res.writeHead(404, { "content-type": "text/html" });
    return res.end("<html></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => server.close());

function collect() {
  const problems = [];
  return { problems, ctx: { base, fail: (rule, url, message) => problems.push({ rule, url, message }) } };
}

const head = (inner) => ({ url: "https://example.com/", ...parsePage(`<html lang="en"><head>${inner}</head><body></body></html>`) });
const FULL = '<link rel="icon" href="/icons/favicon-32.png" sizes="32x32"><link rel="icon" href="/icons/favicon-96.png" sizes="96x96"><meta name="apple-mobile-web-app-title" content="Example">';

describe("audit favicons", () => {
  it("passes a head with the 96 px favicon and the app title", () => {
    const { ctx, problems } = collect();
    checkFaviconLinks(ctx, head(FULL));
    expect(problems).toEqual([]);
  });

  it("fails a head without the 96 px link or the app title", () => {
    const { ctx, problems } = collect();
    checkFaviconLinks(ctx, head('<link rel="icon" href="/icons/favicon-32.png" sizes="32x32">'));
    expect(problems.map((p) => p.message)).toEqual([expect.stringContaining("96x96"), expect.stringContaining("apple-mobile-web-app-title")]);
  });

  it("fails a missing /favicon.ico and passes a served one", async () => {
    ico = false;
    const missing = collect();
    await checkFaviconIco(missing.ctx);
    expect(missing.problems).toHaveLength(1);
    expect(missing.problems[0].message).toContain("404");
    ico = true;
    const served = collect();
    await checkFaviconIco(served.ctx);
    expect(served.problems).toEqual([]);
  });
});
