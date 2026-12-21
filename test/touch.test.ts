import { readFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { touchTargets } from "../src/playwright/touch.ts";

let browser: Browser;
let page: Page;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

beforeAll(async () => {
  browser = await chromium.launch();
});

beforeEach(async () => {
  const context = await browser.newContext({ viewport: { width: 360, height: 663 }, hasTouch: true, isMobile: true });
  page = await context.newPage();
});

afterAll(async () => {
  await browser.close();
});

describe("touchTargets at 360 x 663", () => {
  it("fails a squeezed slider, 32 px chips and a label whose icon wraps above its words", async () => {
    await page.setContent(fixture("touch-bad.html"));
    const problems = await touchTargets(page);
    const rules = [...new Set(problems.map((p) => p.rule))].sort();
    expect(rules).toEqual(["crowded", "icon-wraps", "slider", "small"]);
    expect(problems.find((p) => p.rule === "crowded")?.detail).toMatch(/20 KB .* and 50 KB .* are 4 px apart/);
    expect(problems.find((p) => p.rule === "slider")?.detail).toMatch(/Zoom \(\d+ x 44 px\)/);
    expect(problems.filter((p) => p.rule === "small").map((p) => p.detail)).toEqual([expect.stringMatching(/^20 KB \(\d+ x 3\d px\)/), expect.stringMatching(/^50 KB \(\d+ x 3\d px\)/)]);
    expect(problems.find((p) => p.rule === "icon-wraps")?.detail).toMatch(/Width in pixels/);
  }, 15_000);

  it("passes the fixed page: a full-width slider, 44 px chips 8 px apart, icon beside its label, a stacked tab bar and a link in text", async () => {
    await page.setContent(fixture("touch-good.html"));
    expect(await touchTargets(page)).toEqual([]);
  }, 15_000);

  it("fails a small target closer than 8 px to another, and lets two thumb-sized targets touch", async () => {
    await page.setContent(`<main><button style="height:44px;width:80px">Copy</button><button style="height:44px;width:80px;margin-left:2px">Share</button></main>`);
    expect(await touchTargets(page)).toEqual([]);
    await page.setContent(`<main><button style="height:44px;width:80px">Copy</button><button style="height:40px;width:80px;margin-left:4px">Share</button></main>`);
    expect((await touchTargets(page)).map((p) => p.rule).sort()).toEqual(["crowded", "small"]);
  }, 15_000);

  it("leaves a link in running text alone, even when its icon wraps with the sentence", async () => {
    await page.setContent(`<main><p style="width:200px">From the <a href="#n">IBPS CRP PO notification<svg width="16" height="16" viewBox="0 0 24 24"><path d="M15 3h6v6"/></svg></a>, read 15 Dec 2026.</p></main>`);
    expect(await touchTargets(page)).toEqual([]);
  }, 15_000);

  it("looks only inside the scope, main by default", async () => {
    await page.setContent(`<header><a href="/" style="display:inline-block;height:20px">Home</a></header><main style="margin-top:48px"><button style="height:44px;width:80px">Copy</button></main>`);
    expect(await touchTargets(page)).toEqual([]);
    expect((await touchTargets(page, { scope: "body" })).map((p) => p.rule)).toEqual(["small"]);
  }, 15_000);
});
