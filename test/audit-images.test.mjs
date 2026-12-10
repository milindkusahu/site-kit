import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsePage } from "../checks/audit/html.mjs";
import { checkImageSrcset, checkSitemapImages, checkThemePairs } from "../checks/audit/images.mjs";

const PROD = "https://example.com";
const make = (url, main, head = "") => ({ url, ...parsePage(`<!doctype html><html><head>${head}</head><body><main>${main}</main></body></html>`) });
const run = (check, ...args) => {
  const problems = [];
  const ctx = { fail: (rule, url, message) => problems.push({ rule, url, message }) };
  return Promise.resolve(check(ctx, ...args)).then(() => problems);
};

describe("onpage/img-srcset", () => {
  const big = (attrs = "") => make(`${PROD}/p/`, `<img src="/a.webp" alt="A" width="1200" height="600" ${attrs}>`);

  it("fails an image wider than 800 px without srcset", async () => {
    const problems = await run(checkImageSrcset, big());
    expect(problems.map((p) => p.rule)).toEqual(["onpage/img-srcset"]);
    expect(problems[0].message).toContain("/a.webp");
  });

  it("fails srcset with width descriptors but no sizes", async () => {
    expect(await run(checkImageSrcset, big('srcset="/a-800.webp 800w, /a.webp 1200w"'))).toHaveLength(1);
  });

  it("passes srcset plus sizes, and a picture whose source has both", async () => {
    expect(await run(checkImageSrcset, big('srcset="/a-800.webp 800w, /a.webp 1200w" sizes="100vw"'))).toEqual([]);
    const picture = make(`${PROD}/p/`, '<picture><source srcset="/a-800.avif 800w, /a.avif 1200w" sizes="100vw"><img src="/a.webp" alt="A" width="1200" height="600"></picture>');
    expect(await run(checkImageSrcset, picture)).toEqual([]);
  });

  it("passes pixel-density srcset without sizes", async () => {
    expect(await run(checkImageSrcset, big('srcset="/a.webp 1x, /a@2x.webp 2x"'))).toEqual([]);
  });

  it("ignores images at 800 px or less, without width, decorative, svg and outside main", async () => {
    const page = make(`${PROD}/p/`, '<img src="/a.webp" alt="A" width="800" height="400"><img src="/b.webp" alt="B"><img src="/c.webp" alt="" aria-hidden="true" width="1600" height="900"><img src="/d.svg" alt="D" width="1600" height="900">');
    expect(await run(checkImageSrcset, page)).toEqual([]);
    const outside = { url: `${PROD}/p/`, ...parsePage('<html><body><header><img src="/h.webp" alt="H" width="1600" height="900"></header><main><p>x</p></main></body></html>') };
    expect(await run(checkImageSrcset, outside)).toEqual([]);
  });

  it("skips noindex pages", async () => {
    const page = make(`${PROD}/p/`, '<img src="/a.webp" alt="A" width="1200" height="600">', '<meta name="robots" content="noindex">');
    expect(await run(checkImageSrcset, page)).toEqual([]);
  });
});

describe("onpage/theme-pair", () => {
  const pair = (a, b) => make(`${PROD}/p/`, `${a}${b}`);

  it("fails a light and dark screenshot pair switched by dark: classes", async () => {
    const page = pair('<img class="dark:hidden" src="/ui-light.webp" alt="The editor" width="600" height="400">', '<img class="hidden dark:block" src="/ui-dark.webp" alt="The editor" width="600" height="400">');
    const problems = await run(checkThemePairs, page);
    expect(problems.map((p) => p.rule)).toEqual(["onpage/theme-pair"]);
    expect(problems[0].message).toContain("prefers-color-scheme");
  });

  it("fails sources that differ only by light/dark when one is hidden by a prefers-color-scheme rule in a style tag", async () => {
    const page = make(`${PROD}/p/`, '<img class="shot-dark" src="/shot-dark.png" alt="Shot" width="600" height="400"><img class="shot-light" src="/shot-light.png" alt="Shot" width="600" height="400">', "<style>@media (prefers-color-scheme: light) { .shot-dark { display: none } } @media (prefers-color-scheme: dark) { .shot-light { display: none } }</style>");
    expect(await run(checkThemePairs, page)).toHaveLength(1);
  });

  it("fails a pair marked with plain theme classes such as ti-light and ti-dark", async () => {
    const page = pair('<img class="ti-light" src="/flow.webp" alt="Flow" width="600" height="400">', '<img class="ti-dark" src="/flow-dark.webp" alt="Flow" width="600" height="400">');
    expect(await run(checkThemePairs, page)).toHaveLength(1);
  });

  it("names both fixes in the message", async () => {
    const page = pair('<img class="dark:hidden" src="/ui-light.webp" alt="The editor" width="600" height="400">', '<img class="hidden dark:block" src="/ui-dark.webp" alt="The editor" width="600" height="400">');
    const [problem] = await run(checkThemePairs, page);
    expect(problem.message).toContain('aria-hidden="true"');
    expect(problem.message).toContain('alt=""');
  });

  it("passes a pair whose dark twin is aria-hidden with an empty alt, on it or on an ancestor", async () => {
    const light = '<img class="dark:hidden" src="/ui-light.webp" alt="The editor" width="600" height="400">';
    expect(await run(checkThemePairs, pair(light, '<img class="hidden dark:block" src="/ui-dark.webp" alt="" aria-hidden="true" width="600" height="400">'))).toEqual([]);
    expect(await run(checkThemePairs, pair(light, '<div aria-hidden="true"><img class="hidden dark:block" src="/ui-dark.webp" alt="" width="600" height="400"></div>'))).toEqual([]);
  });

  it("passes one picture with a dark source", async () => {
    const page = make(`${PROD}/p/`, '<picture><source media="(prefers-color-scheme: dark)" srcset="/ui-dark.webp"><img src="/ui-light.webp" alt="The editor" width="600" height="400"></picture>');
    expect(await run(checkThemePairs, page)).toEqual([]);
  });

  it("does not flag two images that only share alt text or only have light/dark in the name, with nothing hiding either", async () => {
    expect(await run(checkThemePairs, pair('<img src="/a.webp" alt="Same" width="600" height="400">', '<img src="/b.webp" alt="Same" width="600" height="400">'))).toEqual([]);
    expect(await run(checkThemePairs, pair('<img src="/ui-light.webp" alt="Light mode" width="600" height="400">', '<img src="/ui-dark.webp" alt="Dark mode" width="600" height="400">'))).toEqual([]);
  });

  it("does not flag two unrelated images that both carry a dark: class", async () => {
    expect(await run(checkThemePairs, pair('<img class="dark:invert" src="/logo-a.webp" alt="A" width="600" height="400">', '<img class="dark:invert" src="/logo-b.webp" alt="B" width="600" height="400">'))).toEqual([]);
  });
});

describe("tech/sitemap-images", () => {
  let server;
  let base;
  let sitemap = "";

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      res.writeHead(req.url === "/sitemap.xml" ? 200 : 404, { "content-type": "application/xml" });
      res.end(req.url === "/sitemap.xml" ? sitemap : "");
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(() => server.close());

  const entry = (imgs) => `<urlset><url><loc>${PROD}/p/</loc>${imgs.map((i) => `<image:image><image:loc>${PROD}${i}</image:loc></image:image>`).join("")}</url></urlset>`;
  const check = (main, head = "") => {
    const page = make(`${base}/p/`, main, head);
    const problems = [];
    const ctx = { base, fail: (rule, url, message) => problems.push({ rule, url, message }), sitemapSet: new Set([page.url]) };
    return checkSitemapImages(ctx, [page]).then(() => problems);
  };
  const img = '<img src="/a.webp" alt="A" width="600" height="400">';

  it("fails an indexable page whose sitemap entry lists none of its content images", async () => {
    sitemap = entry([]);
    const problems = await check(img);
    expect(problems.map((p) => p.rule)).toEqual(["tech/sitemap-images"]);
    expect(problems[0].message).toContain("site-kit sitemap-images");
  });

  it("passes when at least one content image is listed, matching by path across origins", async () => {
    sitemap = entry(["/a.webp"]);
    expect(await check(img)).toEqual([]);
  });

  it("matches an image URL with & written as &amp; in the sitemap", async () => {
    sitemap = entry(["/_image?href=x&amp;w=800"]);
    expect(await check('<img src="/_image?href=x&amp;w=800" alt="A" width="600" height="400">')).toEqual([]);
  });

  it("passes pages without content images and skips noindex pages", async () => {
    sitemap = entry([]);
    expect(await check("<p>text</p>")).toEqual([]);
    expect(await check(img, '<meta name="robots" content="noindex">')).toEqual([]);
  });
});
