import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unevenSiblings } from "../src/playwright/layout.ts";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
});

afterAll(async () => {
  await browser.close();
});

const block = (px: number) => `<div style="height:${px}px">content</div>`;

async function render(body: string) {
  await page.setContent(`<!doctype html><body style="margin:0">${body}</body>`);
}

const grid = (attrs: string, left: number, right: number) =>
  `<section id="row" ${attrs} style="display:grid;grid-template-columns:1fr 1fr;gap:24px"><div>${block(left)}</div><div>${block(right)}</div></section>`;

describe("unevenSiblings", () => {
  it("fails a stretched grid whose columns have 300 px and 824 px of content", async () => {
    await render(grid("", 300, 824));
    const problems = await unevenSiblings(page);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.selector).toContain("section#row");
    expect(problems[0]?.heights).toEqual([300, 824]);
  });

  it("fails when the shorter column is a stretched box that holds nothing", async () => {
    await render(`<section id="row" style="display:grid;grid-template-columns:1fr 1fr"><div></div><div>${block(600)}</div></section>`);
    expect(await unevenSiblings(page)).toHaveLength(1);
  });

  it("passes equal cards within the tolerance and fails them past it", async () => {
    await render(grid("", 300, 306));
    expect(await unevenSiblings(page)).toEqual([]);
    await render(grid("", 300, 312));
    expect(await unevenSiblings(page)).toHaveLength(1);
    expect(await unevenSiblings(page, { tolerance: 20 })).toEqual([]);
  });

  it("passes an uneven row marked data-uneven-ok, on itself or an ancestor", async () => {
    await render(grid("data-uneven-ok", 300, 824));
    expect(await unevenSiblings(page)).toEqual([]);
    await render(`<div data-uneven-ok>${grid("", 300, 824)}</div>`);
    expect(await unevenSiblings(page)).toEqual([]);
  });

  it("passes a wrapping row of pills", async () => {
    const pills = Array.from({ length: 30 }, (_, i) => `<span style="display:block;height:32px;width:${60 + (i % 5) * 40}px">p</span>`).join("");
    await render(`<div style="display:flex;flex-wrap:wrap;gap:8px">${pills}</div>`);
    expect(await unevenSiblings(page)).toEqual([]);
  });

  it("ignores rows inside nav, header and footer, and hidden children", async () => {
    await render(`<footer>${grid("", 300, 824)}</footer><nav>${grid("", 300, 824)}</nav>`);
    expect(await unevenSiblings(page)).toEqual([]);
    await render(`<section style="display:grid;grid-template-columns:1fr 1fr"><div>${block(300)}</div><div style="display:none">${block(824)}</div></section>`);
    expect(await unevenSiblings(page)).toEqual([]);
  });

  it("ignores columns stacked on a phone, because they are not side by side", async () => {
    await page.setViewportSize({ width: 390, height: 800 });
    await render(`<section style="display:grid;grid-template-columns:1fr"><div>${block(300)}</div><div>${block(824)}</div></section>`);
    expect(await unevenSiblings(page)).toEqual([]);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  it("measures flex rows in the row direction only", async () => {
    await render(`<section id="f" style="display:flex;gap:24px"><div style="flex:1">${block(300)}</div><div style="flex:1">${block(824)}</div></section>`);
    expect(await unevenSiblings(page)).toHaveLength(1);
    await render(`<section style="display:flex;flex-direction:column"><div>${block(300)}</div><div>${block(824)}</div></section>`);
    expect(await unevenSiblings(page)).toEqual([]);
  });

  it("compares only columns at least 160 px and a quarter of the row wide, so controls, avatars and icons beside text pass", async () => {
    await render(`<div style="display:flex;gap:12px;width:1000px"><div style="flex:1">${block(76)}</div><button style="width:120px;height:44px">Go</button></div>`);
    expect(await unevenSiblings(page)).toEqual([]);
    await render(`<aside style="display:flex;gap:16px;width:800px"><span style="width:40px;height:40px;display:block">A</span><div style="flex:1">${block(136)}</div></aside>`);
    expect(await unevenSiblings(page)).toEqual([]);
    await render(`<div style="display:flex;gap:12px;width:1296px"><div style="width:992px">${block(48)}</div><label style="width:240px;display:block">${block(120)}</label></div>`);
    expect(await unevenSiblings(page)).toEqual([]);
  });

  it("fails a 2fr 3fr row of two figures whose images differ in height", async () => {
    await render(`<div style="display:grid;grid-template-columns:2fr 3fr;gap:24px;width:1200px"><figure style="margin:0">${block(300)}</figure><figure style="margin:0">${block(824)}</figure></div>`);
    expect(await unevenSiblings(page)).toHaveLength(1);
  });

  it("skips a sticky sidebar beside the article", async () => {
    await render(`<div style="display:grid;grid-template-columns:2fr 1fr;gap:24px;width:1200px"><article>${block(1066)}</article><aside style="position:sticky;top:0">${block(350)}</aside></div>`);
    expect(await unevenSiblings(page)).toEqual([]);
  });
});
