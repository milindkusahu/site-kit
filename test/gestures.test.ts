import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { swipe } from "../src/playwright/gestures.ts";

let browser: Browser;
let page: Page;

const ROW = (overflow: string): string =>
  `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="margin:0"><div id=r style="overflow-x:${overflow};white-space:nowrap;margin-top:100px">${"<span style='display:inline-block;width:120px;height:40px'>x</span>".repeat(20)}</div><div style="height:5000px"></div></body>`;

beforeAll(async () => {
  browser = await chromium.launch();
});

beforeEach(async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2.625 });
  page = await context.newPage();
});

afterAll(async () => {
  await browser.close();
});

const settled = (read: () => Promise<number>): Promise<void> => expect.poll(read, { timeout: 3000 }).toBeGreaterThan(50);

describe("swipe", () => {
  it("scrolls the page with an upward swipe, by touch events alone", async () => {
    await page.setContent(ROW("auto"));
    await swipe(page, { x: 200, y: 600 }, { x: 0, y: -300 });
    await settled(() => page.evaluate(() => window.scrollY));
  }, 15_000);

  it("scrolls a sideways row with a left swipe", async () => {
    await page.setContent(ROW("auto"));
    await swipe(page, { x: 300, y: 120 }, { x: -160, y: 0 });
    await settled(() => page.locator("#r").evaluate((el) => el.scrollLeft));
  }, 15_000);

  it("does not move a row that cannot scroll, so a passing test means the page really scrolled", async () => {
    await page.setContent(ROW("hidden"));
    await swipe(page, { x: 300, y: 120 }, { x: -160, y: 0 });
    await page.waitForTimeout(500);
    expect(await page.locator("#r").evaluate((el) => el.scrollLeft)).toBe(0);
  }, 15_000);
});
