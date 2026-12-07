import http from "node:http";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GENERIC_MARKER, brandImages, faviconSvg, initialSvg } from "../assets/icons.mjs";
import { checkBrandHead, checkShareImages, checkSvgFavicon } from "../checks/audit/brand.mjs";
import { parsePage } from "../checks/audit/html.mjs";
import { makeMapper } from "../checks/audit/fetch.mjs";

const SITE = { name: "Example", domain: "example.com", description: "A short description of the example site.", themeColor: "#112233", backgroundColor: "#112233" };
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="#ff0000"/></svg>`;
const MARK16 = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges"><rect width="16" height="16" fill="#0000ff"/></svg>`;
const CARD = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#00ff00"/></svg>`;

let server;
let base;
const files = new Map();

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const file = files.get(req.url);
    if (!file) {
      res.writeHead(404, { "content-type": "text/html" });
      return res.end("");
    }
    res.writeHead(200, { "content-type": file.type });
    return res.end(file.data);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => server.close());

function collect(launch = true) {
  const problems = [];
  return { problems, ctx: { base, launch, mapper: makeMapper(base, null), fail: (rule, url, message) => problems.push({ rule, url, message }) } };
}

const TAGS = ["og:title", "og:description", "og:url", "og:image", "og:image:alt", "og:image:width", "og:image:height", "og:logo"];
const head = (inner, path = "/") => ({ url: `https://example.com${path}`, ...parsePage(`<html lang="en"><head>${inner}</head><body></body></html>`) });
const ogHead = (image, path) => head(`<meta property="og:image" content="${image}">`, path);
const png = (svg) => sharp(Buffer.from(svg)).png().toBuffer();

describe("audit brand images", { timeout: 20_000 }, () => {
  it("fails a head without the SVG favicon link or a share tag, and passes a full one", () => {
    const empty = collect();
    checkBrandHead(empty.ctx, head(""));
    expect(empty.problems.map((p) => p.rule)).toEqual(["tech/favicon", ...TAGS.map(() => "brand/og-tags")]);
    expect(empty.problems.find((p) => p.message.includes("og:logo"))).toBeTruthy();
    const full = collect();
    checkBrandHead(full.ctx, head(`<link rel="icon" href="/favicon.svg" type="image/svg+xml">${TAGS.map((t) => `<meta property="${t}" content="x">`).join("")}`));
    expect(full.problems).toEqual([]);
  });

  it("fails a missing or placeholder favicon.svg and passes a designed one", async () => {
    files.delete("/favicon.svg");
    const missing = collect();
    await checkSvgFavicon(missing.ctx);
    expect(missing.problems.map((p) => p.rule)).toEqual(["tech/favicon"]);
    files.set("/favicon.svg", { type: "image/svg+xml", data: initialSvg(SITE, 64, 0) });
    const generic = collect();
    await checkSvgFavicon(generic.ctx);
    expect(generic.problems.map((p) => p.rule)).toEqual(["brand/generic-icon"]);
    files.set("/favicon.svg", { type: "image/svg+xml", data: faviconSvg(MARK, MARK16) });
    const designed = collect();
    await checkSvgFavicon(designed.ctx);
    expect(designed.problems).toEqual([]);
  });

  it("fails the kit's placeholder card, a wrong size and one card shared by pages", async () => {
    const generic = (await brandImages(SITE, { mark: MARK })).find((f) => f.file === "public/og/default.png").data;
    expect(generic.includes(GENERIC_MARKER)).toBe(true);
    files.set("/og/default.png", { type: "image/png", data: generic });
    files.set("/og/small.png", { type: "image/png", data: await png(MARK) });
    const { ctx, problems } = collect();
    await checkShareImages(ctx, [ogHead(`${base}/og/default.png`, "/"), ogHead(`${base}/og/default.png`, "/a/"), ogHead(`${base}/og/small.png`, "/b/")]);
    expect(problems.map((p) => p.rule).sort()).toEqual(["brand/og-generic", "brand/og-image", "brand/og-shared"]);
  });

  it("leaves the placeholders to --launch, as with [Replace: text, but checks the size always", async () => {
    const building = collect(false);
    await checkShareImages(building.ctx, [ogHead(`${base}/og/default.png`, "/"), ogHead(`${base}/og/default.png`, "/a/"), ogHead(`${base}/og/small.png`, "/b/")]);
    expect(building.problems.map((p) => p.rule)).toEqual(["brand/og-image"]);
    files.set("/favicon.svg", { type: "image/svg+xml", data: initialSvg(SITE, 64, 0) });
    const icon = collect(false);
    await checkSvgFavicon(icon.ctx);
    expect(icon.problems).toEqual([]);
  });

  it("passes one designed 1200 x 630 card per page", async () => {
    const designed = (await brandImages(SITE, { mark: MARK, ogCard: CARD })).find((f) => f.file === "public/og/default.png").data;
    expect(designed.includes(GENERIC_MARKER)).toBe(false);
    files.set("/og/home.png", { type: "image/png", data: designed });
    files.set("/og/a.png", { type: "image/png", data: designed });
    const { ctx, problems } = collect();
    await checkShareImages(ctx, [ogHead(`${base}/og/home.png`, "/"), ogHead(`${base}/og/a.png`, "/a/")]);
    expect(problems).toEqual([]);
  });

  it("puts the 16 px cut inside favicon.svg behind a size query", () => {
    const svg = faviconSvg(MARK, MARK16);
    expect(svg).toContain("@media (max-width:24px)");
    expect(svg).toContain('class="s" width="64" height="64" viewBox="0 0 16 16" shape-rendering="crispEdges"');
    expect(svg).toContain('class="l" width="64" height="64" viewBox="0 0 64 64"');
    expect(faviconSvg(MARK, null)).toBe(MARK);
  });
});
