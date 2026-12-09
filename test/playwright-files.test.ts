import { chromium, type Browser } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeFile, saved } from "../src/playwright/files.ts";
import { zipStore } from "../src/image/zip.ts";
import { jpegHeader, pngHeader } from "./image-bytes.ts";

describe("describeFile", () => {
  it("reads an image's format and stored size from its bytes", () => {
    expect(describeFile("a.png", pngHeader(1080, 1080))).toEqual({ name: "a.png", format: "png", width: 1080, height: 1080 });
    expect(describeFile("b.jpg", jpegHeader(1600, 900))).toEqual({ name: "b.jpg", format: "jpeg", width: 1600, height: 900 });
  });

  it("counts the files in a ZIP", () => {
    const bytes = zipStore([1, 2, 3].map((n) => ({ name: `${n}.png`, data: pngHeader(n, n) })));
    expect(describeFile("photos.zip", bytes)).toEqual({ name: "photos.zip", format: "zip", entries: 3 });
  });

  it("trusts the bytes, not the name", () => {
    expect(describeFile("photo.jpg", pngHeader(10, 20)).format).toBe("png");
    expect(describeFile("photo.jpg", new TextEncoder().encode("<html>"))).toEqual({ name: "photo.jpg", format: null });
  });
});

describe("saved", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser.close();
  });

  it("describes the file a click downloads", async () => {
    const page = await browser.newPage();
    const png = Array.from(pngHeader(512, 256));
    await page.setContent(
      `<button>Save</button><script>document.querySelector("button").onclick=()=>{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([new Uint8Array(${JSON.stringify(png)})],{type:"image/png"}));a.download="square.png";a.click();};</script>`,
    );
    const file = await saved(page, () => page.getByRole("button", { name: "Save" }).click());
    expect(file).toEqual({ name: "square.png", format: "png", width: 512, height: 256 });
  }, 15_000);
});
