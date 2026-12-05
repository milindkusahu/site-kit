import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeMapper } from "../checks/audit/fetch.mjs";
import { parsePage } from "../checks/audit/html.mjs";
import { checkHreflang } from "../checks/audit/technical.mjs";

const PROD = "https://example.com";
const alternates = (backTo) =>
  [`<link rel="alternate" hrefLang="en" href="${PROD}/about">`, backTo ? `<link rel="alternate" hrefLang="es" href="${PROD}/es/about">` : "", `<link rel="alternate" hrefLang="x-default" href="${PROD}/about">`].join("");

let server;
let base;
let esLinksBack = true;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/es/about") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<html lang="es"><head>${esLinksBack ? alternates(true) : ""}</head><body></body></html>`);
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
  const ctx = {
    base,
    mapper: makeMapper(base, PROD),
    productionUrl: (local) => new URL(new URL(local).pathname, PROD).href,
    fail: (rule, url, message) => problems.push({ rule, url, message }),
  };
  return { ctx, problems };
}

const crawled = { url: () => `${base}/about`, ...parsePage(`<html lang="en"><head>${alternates(true)}</head><body></body></html>`) };

describe("audit hreflang", () => {
  it("fetches an alternate the crawl didn't reach and passes when it links back", async () => {
    esLinksBack = true;
    const { ctx, problems } = collect();
    await checkHreflang(ctx, [{ ...crawled, url: `${base}/about` }]);
    expect(problems).toEqual([]);
  });

  it("fails an uncrawled alternate that doesn't link back", async () => {
    esLinksBack = false;
    const { ctx, problems } = collect();
    await checkHreflang(ctx, [{ ...crawled, url: `${base}/about` }]);
    expect(problems.map((p) => p.message)).toEqual([`${PROD}/es/about doesn't link back with hreflang.`]);
  });
});
