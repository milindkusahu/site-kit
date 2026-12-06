import { describe, expect, it } from "vitest";
import { parsePage } from "../checks/audit/html.mjs";
import { checkCopy, checkImages } from "../checks/audit/onpage.mjs";

function page(body) {
  const parsed = parsePage(`<html><body><main>${body}</main></body></html>`);
  return { url: "http://x/", root: parsed.root, main: parsed.main };
}

function problems(check, body) {
  const found = [];
  check({ fail: (rule, _url, message) => found.push(`${rule}: ${message}`) }, page(body));
  return found;
}

describe("content/em-dash skips keys and code", () => {
  it("passes an em dash that is a key in <code> or <kbd>", () => {
    expect(problems(checkCopy, `<p>Press <kbd>—</kbd> for a bud.</p><table><tr><th><code>—</code></th></tr></table>`)).toEqual([]);
  });

  it("still fails an em dash in the prose around a key", () => {
    expect(problems(checkCopy, `<p>Press <code>a</code> — then copy.</p>`)).toEqual(["content/em-dash: Em dash in the page copy."]);
  });
});

describe("onpage/img-alt skips aria-hidden images", () => {
  const img = (attrs) => `<img src="/a.webp" width="10" height="10" ${attrs}>`;

  it("passes an empty alt on an aria-hidden twin", () => {
    expect(problems(checkImages, img(`alt="Chart"`) + img(`alt="" aria-hidden="true"`))).toEqual([]);
  });

  it("passes an empty alt inside an aria-hidden container", () => {
    expect(problems(checkImages, `<div aria-hidden="true">${img(`alt=""`)}</div>`)).toEqual([]);
  });

  it("still fails an empty alt on a visible content image", () => {
    expect(problems(checkImages, img(`alt=""`))).toEqual(["onpage/img-alt: Content image with empty alt: /a.webp"]);
  });

  it("still fails a missing alt and missing size on an aria-hidden image", () => {
    expect(problems(checkImages, `<img src="/a.webp" aria-hidden="true">`)).toEqual([
      "onpage/img-alt: Image without alt: /a.webp",
      "onpage/img-size: Image without width and height (layout shift): /a.webp",
    ]);
  });
});
