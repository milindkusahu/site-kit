import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { brandImages, icoFile, ogSvg } from "../assets/icons.mjs";

const SITE = { name: "Example", domain: "example.com", description: "A short description of the example site.", themeColor: "#112233", backgroundColor: "#112233" };
const RED = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="#ff0000"/></svg>`;
const BLUE = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="#0000ff"/></svg>`;

const byFile = (images) => Object.fromEntries(images.map(({ file, data }) => [file, data]));

async function pixel(data, x, y) {
  const { data: raw, info } = await sharp(data).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return { size: [info.width, info.height], rgb: [raw[i], raw[i + 1], raw[i + 2]] };
}

// Renders PNGs with sharp: about 3 s alone, past the 5 s default when the whole suite runs in parallel.
describe("site-kit brand images", { timeout: 20_000 }, () => {
  it("draws every icon from the project's own mark, at its real size", async () => {
    const files = byFile(await brandImages(SITE, { mark: RED }));
    expect(await pixel(files["public/icons/icon-512.png"], 256, 256)).toEqual({ size: [512, 512], rgb: [255, 0, 0] });
    expect(await pixel(files["public/icons/favicon-32.png"], 16, 16)).toEqual({ size: [32, 32], rgb: [255, 0, 0] });
    expect(files["public/favicon.svg"].toString()).toBe(RED);
    expect(files["public/favicon.svg"].toString()).not.toContain("site-kit-generic");
  });

  it("pads the maskable icon with the theme colour so the mark survives the mask", async () => {
    const files = byFile(await brandImages(SITE, { mark: RED }));
    expect((await pixel(files["public/icons/icon-maskable-512.png"], 8, 8)).rgb).toEqual([0x11, 0x22, 0x33]);
    expect((await pixel(files["public/icons/icon-maskable-512.png"], 256, 256)).rgb).toEqual([255, 0, 0]);
  });

  it("uses the separate 16 px cut for favicon-16 when one is given", async () => {
    const files = byFile(await brandImages(SITE, { mark: RED, mark16: BLUE }));
    expect(await pixel(files["public/icons/favicon-16.png"], 8, 8)).toEqual({ size: [16, 16], rgb: [0, 0, 255] });
    expect((await pixel(files["public/icons/favicon-32.png"], 16, 16)).rgb).toEqual([255, 0, 0]);
  });

  it("draws the home-screen and manifest icons from the app icon when one is given, and keeps the mark for favicons", async () => {
    const GREEN = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="#00ff00"/></svg>`;
    const files = byFile(await brandImages(SITE, { mark: RED, mark16: BLUE, iconApp: GREEN }));
    for (const [file, size] of [["public/icons/apple-touch-icon.png", 180], ["public/icons/icon-192.png", 192], ["public/icons/icon-512.png", 512]]) {
      expect(await pixel(files[file], 2, 2)).toEqual({ size: [size, size], rgb: [0, 255, 0] });
    }
    expect((await pixel(files["public/icons/icon-maskable-512.png"], 8, 8)).rgb).toEqual([0, 255, 0]);
    expect((await pixel(files["public/icons/favicon-96.png"], 48, 48)).rgb).toEqual([255, 0, 0]);
    expect((await pixel(files["public/icons/favicon-32.png"], 16, 16)).rgb).toEqual([255, 0, 0]);
    expect(files["public/favicon.svg"].toString()).toContain("#ff0000");
  });

  it("falls back to the name's initial without a mark", async () => {
    const files = byFile(await brandImages(SITE));
    expect(files["public/favicon.svg"].toString()).toContain(">E</text>");
    expect(Object.keys(files)).toContain("public/icons/favicon-16.png");
  });

  it("paints the share card in one flat colour, with no gradient", () => {
    expect(ogSvg(SITE)).not.toMatch(/Gradient/);
    expect(ogSvg(SITE)).toContain('fill="#112233"');
  });

  it("writes a 96 px PNG favicon and a favicon.ico with 16, 32 and 48 px images", async () => {
    const files = byFile(await brandImages(SITE, { mark: RED, mark16: BLUE }));
    expect(await pixel(files["public/icons/favicon-96.png"], 48, 48)).toEqual({ size: [96, 96], rgb: [255, 0, 0] });
    const ico = files["public/favicon.ico"];
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 3]);
    const entries = [0, 1, 2].map((i) => ({ size: ico.readUInt8(6 + i * 16), length: ico.readUInt32LE(14 + i * 16), offset: ico.readUInt32LE(18 + i * 16) }));
    expect(entries.map((e) => e.size)).toEqual([16, 32, 48]);
    const first = ico.subarray(entries[0].offset, entries[0].offset + entries[0].length);
    expect(await pixel(first, 8, 8)).toEqual({ size: [16, 16], rgb: [0, 0, 255] });
    const last = ico.subarray(entries[2].offset, entries[2].offset + entries[2].length);
    expect(await pixel(last, 24, 24)).toEqual({ size: [48, 48], rgb: [255, 0, 0] });
  });

  it("writes a favicon.ico without a mark too", async () => {
    const files = byFile(await brandImages(SITE));
    expect(files["public/favicon.ico"].readUInt16LE(4)).toBe(3);
    expect(icoFile([]).length).toBe(6);
  });
});
