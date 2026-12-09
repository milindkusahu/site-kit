import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { androidBack, pinch, swipe } from "../src/playwright/gestures.ts";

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

const ZOOMABLE = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="margin:0"><p style="height:2000px">photo</p></body>`;
const scale = (): Promise<number> => page.evaluate(() => window.visualViewport?.scale ?? 1);

describe("pinch", () => {
  it("zooms the page in with two fingers spreading, by touch events alone", async () => {
    await page.setContent(ZOOMABLE);
    await pinch(page, { x: 195, y: 400 }, { from: 60, to: 260 });
    await expect.poll(scale, { timeout: 3000 }).toBeGreaterThan(1.5);
  }, 15_000);

  it("zooms back out with two fingers closing", async () => {
    await page.setContent(ZOOMABLE);
    await pinch(page, { x: 195, y: 400 }, { from: 60, to: 260 });
    await expect.poll(scale, { timeout: 3000 }).toBeGreaterThan(1.5);
    await pinch(page, { x: 195, y: 400 }, { from: 260, to: 60 });
    await expect.poll(scale, { timeout: 3000 }).toBeLessThan(1.2);
  }, 15_000);

  it("reaches a page's own two-finger handler with two touches", async () => {
    await page.setContent(
      `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><div id=c style="touch-action:none;width:390px;height:600px"></div><script>let most=0;c.addEventListener("touchmove",(e)=>{most=Math.max(most,e.touches.length);c.dataset.most=most;});</script>`,
    );
    await pinch(page, { x: 195, y: 300 }, { from: 60, to: 260 });
    expect(await page.locator("#c").getAttribute("data-most")).toBe("2");
    expect(await scale()).toBe(1);
  }, 15_000);
});

describe("androidBack", () => {
  const PAGE = `<!doctype html><dialog id=d>sheet</dialog><div id=p popover>menu</div><div id=m popover=manual>toast</div>`;

  it("closes an open modal dialog and stays on the same history entry", async () => {
    await page.goto("about:blank#start");
    await page.setContent(PAGE);
    await page.evaluate(() => history.pushState(null, "", "#tool"));
    await page.locator("#d").evaluate((d: HTMLDialogElement) => d.showModal());
    await androidBack(page);
    await expect.poll(() => page.locator("#d").evaluate((d: HTMLDialogElement) => d.open)).toBe(false);
    expect(await page.evaluate(() => location.hash)).toBe("#tool");
  }, 15_000);

  it("closes an auto popover", async () => {
    await page.setContent(PAGE);
    await page.locator("#p").evaluate((p: HTMLElement) => p.showPopover());
    await androidBack(page);
    await expect.poll(() => page.locator("#p").evaluate((p) => p.matches(":popover-open"))).toBe(false);
  }, 15_000);

  it("goes back in history when nothing that closes is open, even with a manual popover showing", async () => {
    await page.goto("about:blank");
    await page.setContent(PAGE);
    await page.evaluate(() => history.pushState(null, "", "#sheet"));
    await page.locator("#m").evaluate((p: HTMLElement) => p.showPopover());
    await androidBack(page);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
    expect(await page.locator("#m").evaluate((p) => p.matches(":popover-open"))).toBe(true);
  }, 15_000);
});
