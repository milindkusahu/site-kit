import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runStep } from "../src/playwright/steps.ts";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
});

afterAll(async () => {
  await browser.close();
});

describe("runStep expectText", () => {
  it("passes when a hidden copy of the text comes before the visible one (a phone-hidden preview card)", async () => {
    await page.setContent(`<!doctype html><body><span style="display:none">Maya</span><ul><li>Maya</li></ul></body>`);
    await runStep(page, { expectText: "Maya" });
  }, 15_000);

  it("still fails when every copy of the text is hidden", async () => {
    await page.setContent(`<!doctype html><body><span style="display:none">Maya</span></body>`);
    await expect(runStep(page, { expectText: "Maya" })).rejects.toThrow();
  }, 15_000);
});

describe("runStep click", () => {
  it("clicks the visible control when a closed menu before it has the same words", async () => {
    await page.setContent(`<!doctype html><body><nav style="display:none"><a href="#menu">Samsung</a></nav><button onclick="document.title='picked'">Samsung</button></body>`);
    page.setDefaultTimeout(2_000);
    await runStep(page, { click: "Samsung" });
    expect(await page.title()).toBe("picked");
  }, 15_000);

  it("still fails when the only control is hidden", async () => {
    await page.setContent(`<!doctype html><body><button style="display:none">Samsung</button></body>`);
    page.setDefaultTimeout(1_000);
    await expect(runStep(page, { click: "Samsung" })).rejects.toThrow();
  }, 15_000);
});
