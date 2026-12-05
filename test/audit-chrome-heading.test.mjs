import { describe, expect, it } from "vitest";
import { parsePage } from "../checks/audit/html.mjs";
import { checkHeadings } from "../checks/audit/onpage.mjs";

function chromeHeadings(body) {
  const problems = [];
  const ctx = { fail: (rule, url, message) => problems.push({ rule, message }) };
  checkHeadings(ctx, { url: "http://x/", root: parsePage(`<html><body>${body}</body></html>`).root });
  return problems.filter((p) => p.rule === "onpage/chrome-heading").map((p) => p.message);
}

describe("audit chrome headings", () => {
  it("fails a heading in the site header, footer or nav", () => {
    expect(chromeHeadings(`<header><h2>Site</h2></header><main><h1>Page</h1></main>`)).toEqual(["A heading inside <header>."]);
    expect(chromeHeadings(`<main><h1>Page</h1></main><footer><h3>Links</h3></footer>`)).toEqual(["A heading inside <footer>."]);
    expect(chromeHeadings(`<nav><h2>Menu</h2></nav><main><h1>Page</h1></main>`)).toEqual(["A heading inside <nav>."]);
  });

  it("passes a page intro header or an article footer inside the content", () => {
    expect(chromeHeadings(`<header></header><main><header class="intro"><h1>Page</h1></header></main>`)).toEqual([]);
    expect(chromeHeadings(`<main><h1>Page</h1><article><header><h2>Post</h2></header><footer><h3>Tags</h3></footer></article></main>`)).toEqual([]);
    expect(chromeHeadings(`<main><h1>Page</h1><section><header><h2>Part</h2></header></section><aside><header><h2>Aside</h2></header></aside></main>`)).toEqual([]);
  });

  it("still fails a nav with a heading inside the content", () => {
    expect(chromeHeadings(`<main><h1>Page</h1><nav><h2>On this page</h2></nav></main>`)).toEqual(["A heading inside <nav>."]);
  });
});
