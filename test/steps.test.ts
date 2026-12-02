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
